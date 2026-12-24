import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { getBillingCycle } from '../billing/plans.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useBilling } from '../context/BillingContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { startCardTrial, syncCardTrial } from '../lib/billingClient.js'
import { lookupCep } from '../lib/cepLookup.js'
import { FIELD_STANDARDS, isValidCep } from '../lib/formFieldStandards.js'
import { CONTACT_LINK } from './LegalPage.jsx'
import '../pages/LoginPage.css'

const BLOCKED = ['card_required', 'payment_required', 'subscription_ended']
const GRACE_DAYS = 7
const formatDate = key => (key ? String(key).slice(0, 10).split('-').reverse().join('/') : '')
const addDays = (key, days) => {
  const date = new Date(`${key}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone:'America/Sao_Paulo' }).format(new Date())

// Contas antigas têm regra 'livre' e nunca chegam aqui. Sem resposta do servidor, libera.
export function SubscriptionGate({ children }) {
  const { access } = useBilling()
  const { cardRequired } = useUserRole()
  const state = cardRequired ? 'card_required' : access?.state
  if (BLOCKED.includes(state)) return <BlockedScreen state={state} access={access} />
  return <>{children}{access?.policy === 'cartao' && access.manager && access.status === 'past_due' && <PastDueNotice access={access} />}</>
}

function PastDueNotice({ access }) {
  const [hidden, setHidden] = useState(false)
  if (hidden) return null
  return (
    <div className="gate-notice" role="status">
      <span>Não conseguimos cobrar o cartão da assinatura. Regularize até {formatDate(addDays(access.nextDueDate, GRACE_DAYS))} para não perder o acesso.</span>
      <a href="/app/billing">Ver assinatura</a>
      <button type="button" onClick={() => setHidden(true)} aria-label="Fechar aviso">×</button>
    </div>
  )
}

function BlockedScreen({ state, access }) {
  const { user, signOut } = useAuth()
  const { billing } = useBilling()
  const [form, setForm] = useState({ name:'', document:'', email:'', phone:'', zip:'', street:'', number:'', district:'' })
  const [cepNote, setCepNote] = useState('')
  const lastCep = useRef('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [invoiceUrl, setInvoiceUrl] = useState('')
  const checked = useRef(false)
  const result = new URLSearchParams(window.location.search).get('cartao')
  const manager = state === 'card_required' || access?.manager
  const cents = billing?.contracted_monthly_value_cents ?? getBillingCycle('mensal').chargeAmountCents
  const price = (cents / 100).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })
  const trialUsed = Boolean(access?.trialUsed)

  useEffect(() => {
    setForm(current => ({
      ...current,
      name:current.name || billing?.billing_contact_name || user?.user_metadata?.name || '',
      document:current.document || billing?.billing_contact_document || '',
      email:current.email || billing?.billing_contact_email || user?.email || '',
      phone:current.phone || billing?.billing_contact_phone || '',
    }))
  }, [billing, user])

  const check = useCallback(async (attempts = 1) => {
    setBusy('check')
    setError('')
    try {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const payload = await syncCardTrial()
        setInvoiceUrl(payload.invoiceUrl || '')
        if (payload.registered && ['trialing', 'active'].includes(payload.status)) {
          window.location.replace('/app/dashboard')
          return
        }
        if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, 3000))
      }
      if (attempts > 1) setError('O Asaas ainda não confirmou o cartão. Aguarde um minuto e clique em “Já cadastrei, verificar”.')
    } catch (nextError) {
      setError(nextError.message || 'Não foi possível consultar a assinatura.')
    }
    setBusy('')
  }, [])

  // Voltou do Asaas, ou fechou a aba antes de voltar: confere sozinho.
  useEffect(() => {
    if (checked.current || !manager) return
    if (result === 'ok') { checked.current = true; check(6) }
    else if (access?.checkoutStarted || (access && state !== 'card_required')) { checked.current = true; check() }
  }, [access, check, manager, result, state])

  const changeZip = async zip => {
    setForm(current => ({ ...current, zip }))
    const digits = zip.replace(/\D/g, '')
    if (digits === lastCep.current) return
    lastCep.current = digits
    setCepNote('')
    if (digits.length !== 8) return
    try {
      const found = await lookupCep(digits)
      if (lastCep.current !== digits) return
      if (!found) { setCepNote('CEP não encontrado. Confira os números.'); return }
      setForm(current => ({ ...current, street:found.street || current.street, district:found.district || current.district }))
      setCepNote(found.city)
    } catch { if (lastCep.current === digits) setCepNote('Não conseguimos buscar o CEP. Preencha a rua e o bairro.') }
  }

  const start = async event => {
    event.preventDefault()
    if (busy) return
    const invalid = !form.name.trim() ? 'Informe o responsável pelo pagamento.' : !form.document ? 'Informe o CPF ou CNPJ.' : !form.email ? 'Informe o e-mail de cobrança.'
      : ['cpfCnpj', 'email', 'phone'].map(key => FIELD_STANDARDS[key].validate(form[key === 'cpfCnpj' ? 'document' : key])).find(item => typeof item === 'string')
      || (!isValidCep(form.zip) ? 'Informe o CEP com 8 números.' : !form.street.trim() ? 'Informe a rua.' : !form.number.trim() ? 'Informe o número do endereço.' : !form.district.trim() ? 'Informe o bairro.' : '')
    if (invalid) { setError(invalid); return }
    setBusy('start')
    setError('')
    try {
      const payload = await startCardTrial(form)
      if (payload.registered) window.location.replace('/app/dashboard')
      else window.location.assign(payload.url)
    } catch (nextError) {
      setError(nextError.message || 'Não foi possível abrir a página do cartão.')
      setBusy('')
    }
  }

  const field = (key, props) => <GateField value={form[key]} onChange={value => setForm(current => ({ ...current, [key]:value }))} {...props} />
  const firstCharge = formatDate(addDays(today(), 30))
  const copy = {
    card_required:['Comece seus 30 dias grátis', `Cadastre o cartão agora e não pague nada hoje. A primeira cobrança, de ${price}, é em ${firstCharge}. Cancele antes disso e nada é cobrado.`],
    payment_required:['Pagamento pendente', 'Não conseguimos cobrar a assinatura no cartão. Seus dados continuam guardados; regularize para voltar a usar.'],
    subscription_ended:['Assinatura encerrada', `Seus dados continuam guardados. Para voltar, cadastre o cartão: ${price} por mês, com a primeira cobrança amanhã.`],
  }[state]
  const showForm = manager && state !== 'payment_required'

  return (
    <div className="login-page">
      <div className="login-stage">
        <section className="login-brand" aria-label="SurgiMetrics">
          <div>
            <div className="login-brand__logo">
              <img src="/assets/brand/surgimetrics-horizontal-off-white.svg" alt="SurgiMetrics" />
              <img className="login-brand__symbol" src="/assets/brand/surgimetrics-simbolo-lima.svg" alt="" aria-hidden="true" />
            </div>
            <p className="login-brand__descriptor">Gestão para clínicas de cirurgia plástica</p>
          </div>
          <div className="login-brand__tagline"><span aria-hidden="true" /><p>A mesma precisão, <br />fora do centro cirúrgico.</p></div>
        </section>
        <main className="login-card">
          <h1>{copy[0]}</h1>
          <p className="login-card__subtitle">{manager ? copy[1] : 'A assinatura da clínica precisa ser regularizada. Peça ao responsável pela conta para acessar o SurgiMetrics.'}</p>
          {result === 'cancelado' && !error && <div className="login-note is-info">Cadastro do cartão cancelado. Nada foi cobrado.</div>}
          {error && <div className="login-note is-error" role="alert">{error}</div>}
          {showForm && (
            <form className="login-form" onSubmit={start} noValidate>
              {field('name', { label:'Responsável pelo pagamento', autoComplete:'name' })}
              {field('document', { label:'CPF ou CNPJ', standard:'cpfCnpj' })}
              {field('email', { label:'E-mail de cobrança', type:'email', autoComplete:'email', standard:'email' })}
              {field('phone', { label:'Telefone', autoComplete:'tel', standard:'phone' })}
              <div className="gate-address">
                {field('zip', { label:'CEP', autoComplete:'postal-code', standard:'cep', onChange:changeZip })}
                {field('number', { label:'Número', autoComplete:'off', maxLength:20 })}
              </div>
              {cepNote && <p className="gate-hint is-left" role="status">{cepNote}</p>}
              {field('street', { label:'Rua', autoComplete:'address-line1', maxLength:160 })}
              {field('district', { label:'Bairro', autoComplete:'address-level3', maxLength:80 })}
              <button type="submit" className="login-submit" disabled={Boolean(busy)}>{busy === 'start' ? 'Abrindo página segura...' : busy === 'check' ? 'Conferindo cartão...' : 'Continuar para o cartão'}</button>
              <p className="gate-hint">O cartão é digitado na página segura do Asaas. O SurgiMetrics não recebe nem guarda o número.</p>
            </form>
          )}
          {manager && state === 'payment_required' && (
            <div className="login-form">
              {invoiceUrl && <a className="login-submit gate-pay" href={invoiceUrl}>Pagar agora</a>}
              {!invoiceUrl && !busy && <a className="login-submit gate-pay" href={CONTACT_LINK} target="_blank" rel="noreferrer">Falar com a gente</a>}
            </div>
          )}
          <div className="gate-links">
            {manager && (access?.checkoutStarted || state !== 'card_required') && <button type="button" className="login-link" disabled={Boolean(busy)} onClick={() => check()}>{state === 'card_required' ? 'Já cadastrei, verificar' : 'Já regularizei, verificar'}</button>}
            <button type="button" className="login-link is-quiet" onClick={() => signOut()}>Sair</button>
          </div>
          <p className="login-card__footer">
            {state === 'card_required' && !trialUsed
              ? <>Trabalha em uma clínica que já usa o SurgiMetrics? Peça para adicionarem {user?.email || 'seu e-mail'} à equipe e entre de novo. Você não precisa de cartão.</>
              : <>Precisa de ajuda? <a href={CONTACT_LINK} target="_blank" rel="noreferrer">Fale com a gente</a></>}
          </p>
        </main>
      </div>
    </div>
  )
}

function GateField({ label, value, onChange, standard, ...props }) {
  const id = useId()
  const rule = FIELD_STANDARDS[standard] || {}
  const shown = rule.format ? rule.format(value) : value
  return (
    <div className="login-field">
      <label htmlFor={id}>{label}</label>
      <div><input id={id} value={shown} onChange={event => onChange(rule.format ? rule.format(event.target.value) : event.target.value)} maxLength={rule.maxLength} inputMode={rule.inputMode} {...props} /></div>
    </div>
  )
}
