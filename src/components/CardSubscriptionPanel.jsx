import { useCallback, useEffect, useRef, useState } from 'react'
import { C } from '../theme.js'
import { useBilling } from '../context/BillingContext.jsx'
import { cancelSubscription, changeSubscriptionCard, startCardTrial, syncCardTrial } from '../lib/billingClient.js'
import { CONTACT_LINK } from './LegalPage.jsx'
import { Badge, Btn, Card } from './UI.jsx'

const formatDate = key => (key ? String(key).slice(0, 10).split('-').reverse().join('/') : 'A definir')
const isPast = key => String(key || '') < new Intl.DateTimeFormat('en-CA', { timeZone:'America/Sao_Paulo' }).format(new Date())

export function CardSubscriptionPanel() {
  const { access, refreshAccess } = useBilling()
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState('load')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirming, setConfirming] = useState(false)
  const started = useRef(false)

  const load = useCallback(async () => {
    setError('')
    const result = new URLSearchParams(window.location.search).get('cartao')
    const attempts = result === 'ok' ? 6 : 1
    try {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const next = await syncCardTrial()
        setData(next)
        if (result === 'ok' && !next.cardChangePending) { setNotice('Assinatura conferida. Está tudo certo com o seu cartão.'); break }
        if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, 3000))
        else if (result === 'ok') setNotice('O Asaas ainda está confirmando o novo cartão. Até lá, o cartão anterior continua valendo.')
      }
      if (result === 'cancelado') setNotice('Troca cancelada. O cartão anterior continua valendo.')
    } catch (nextError) {
      setError(nextError.message || 'Não foi possível consultar a assinatura.')
    }
    if (result) window.history.replaceState(window.history.state, '', window.location.pathname)
    setBusy('')
  }, [])

  useEffect(() => { if (access?.manager && !started.current) { started.current = true; load() } }, [access?.manager, load])

  const openAsaas = async (key, request) => {
    setBusy(key); setError(''); setNotice('')
    try {
      const payload = await request()
      if (payload.url) window.location.assign(payload.url)
      else { await load(); setBusy('') }
    } catch (nextError) {
      setError(nextError.message || 'Não foi possível abrir a página do cartão.')
      setBusy('')
    }
  }
  const cancel = async () => {
    setBusy('cancel'); setError(''); setNotice('')
    try {
      setData(await cancelSubscription())
      setConfirming(false)
      setNotice('Assinatura cancelada. Não haverá novas cobranças.')
      refreshAccess().catch(() => {})
    } catch (nextError) {
      setError(nextError.message || 'Não foi possível cancelar. Nada foi alterado.')
    }
    setBusy('')
  }

  if (!access?.manager) return <Card><div style={{ color:C.textSub }}>A assinatura é administrada pelo responsável da clínica.</div></Card>

  const view = data && ({
    trialing:[data.inTrial ? 'Período grátis' : 'Assinatura ativa', C.green, 'Próxima cobrança', 'Cobrança automática no cartão cadastrado'],
    active:['Assinatura ativa', C.green, 'Próxima cobrança', 'Cobrança automática no cartão cadastrado'],
    past_due:['Pagamento pendente', C.red, 'Venceu em', 'O acesso continua por 7 dias após o vencimento'],
    canceled:['Assinatura cancelada', C.yellow, 'Acesso até', 'Não haverá novas cobranças'],
  }[data.status] || ['Em conferência', C.yellow, 'Próxima cobrança', 'Aguardando o Asaas'])
  const price = data && (data.monthlyValueCents / 100).toLocaleString('pt-BR', { style:'currency', currency:'BRL' })
  const live = data && ['trialing', 'active', 'past_due'].includes(data.status)
  const message = (color, text, role) => <div role={role} style={{ marginTop:16, padding:'12px 14px', borderRadius:12, border:`1px solid ${color}33`, background:`${color}14`, color, fontSize:14, lineHeight:1.5 }}>{text}</div>
  const stat = (label, value, sub) => (
    <div style={{ padding:16, borderRadius:14, border:`1px solid ${C.border}`, background:C.surface }}>
      <div style={{ color:C.textDim, fontSize:13 }}>{label}</div>
      <div style={{ margin:'4px 0', color:C.text, fontSize:22, fontWeight:700 }}>{value}</div>
      <div style={{ color:C.textSub, fontSize:13, lineHeight:1.5 }}>{sub}</div>
    </div>
  )

  return (
    <Card style={{ padding:'22px 24px' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:16, flexWrap:'wrap' }}>
        <h2 style={{ margin:0, color:C.text, fontSize:26 }}>Assinatura SurgiMetrics</h2>
        {view && <Badge color={view[1]}>{view[0]}</Badge>}
      </div>
      {!data && !error && <p style={{ color:C.textSub }}>Consultando assinatura...</p>}
      {notice && message(C.green, notice, 'status')}
      {error && message(C.red, error, 'alert')}
      {data && (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(220px, 1fr))', gap:14, margin:'20px 0' }}>
          {stat('Mensalidade', price, 'Cobrança mensal no cartão')}
          {stat(view[2], formatDate(data.nextDueDate), view[3])}
        </div>
      )}
      {live && !confirming && (
        <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
          {data.status === 'past_due' && data.invoiceUrl && <Btn onClick={() => window.location.assign(data.invoiceUrl)} disabled={Boolean(busy)}>Pagar agora</Btn>}
          <Btn variant={data.status === 'past_due' ? 'ghost' : 'primary'} onClick={() => openAsaas('card', changeSubscriptionCard)} disabled={Boolean(busy)}>{busy === 'card' ? 'Abrindo página segura...' : 'Trocar cartão'}</Btn>
          <Btn variant="ghost" onClick={() => { setNotice(''); setConfirming(true) }} disabled={Boolean(busy)}>Cancelar assinatura</Btn>
        </div>
      )}
      {live && confirming && (
        <div role="group" aria-label="Confirmar cancelamento" style={{ padding:18, borderRadius:14, border:`1px solid ${C.red}55` }}>
          <strong style={{ color:C.text }}>Cancelar a assinatura?</strong>
          <p style={{ margin:'8px 0 16px', color:C.textSub, fontSize:14, lineHeight:1.6 }}>
            {isPast(data.nextDueDate) ? 'O acesso da equipe termina agora, porque há um pagamento pendente.' : `A equipe continua usando até ${formatDate(data.nextDueDate)} e não haverá novas cobranças.`} Os dados da clínica não são apagados.
          </p>
          <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
            <Btn variant="ghost" onClick={() => setConfirming(false)} disabled={Boolean(busy)}>Manter assinatura</Btn>
            <Btn variant="ghost" style={{ color:C.red, borderColor:`${C.red}66` }} onClick={cancel} disabled={Boolean(busy)}>{busy === 'cancel' ? 'Cancelando...' : 'Confirmar cancelamento'}</Btn>
          </div>
        </div>
      )}
      {data?.status === 'canceled' && <Btn onClick={() => openAsaas('restart', () => startCardTrial({}))} disabled={Boolean(busy)}>{busy === 'restart' ? 'Abrindo página segura...' : 'Reativar assinatura'}</Btn>}
      <p style={{ margin:'18px 0 0', color:C.textDim, fontSize:13, lineHeight:1.6 }}>
        O cartão é digitado na página segura do Asaas. O cartão atual só é substituído depois que o novo for aceito. Dúvidas? <a href={CONTACT_LINK} target="_blank" rel="noreferrer" style={{ color:C.accentLight }}>Fale com a gente</a>.
      </p>
    </Card>
  )
}
