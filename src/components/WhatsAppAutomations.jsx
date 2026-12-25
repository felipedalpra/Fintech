import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { Btn } from './UI.jsx'
import { resolveWhatsAppNumberSelection } from '../lib/whatsappNumberAvailability.js'
import './WhatsAppSettings.css'

const Field = ({ label, value, onChange, options, placeholder }) => <label className="wa-set-field">{label}{options
  ? <select value={value} onChange={event => onChange(event.target.value)}>{options.map(option => <option key={option.v} value={option.v}>{option.l}</option>)}</select>
  : <input value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder}/>}</label>

// Config (admin) das automações de saída de WhatsApp: lembrete e follow-up.
// O disparo roda no servidor (cron horário); aqui só administramos toggles, templates e timing.
const DEFAULTS = {
  whatsapp_number_id: '',
  reminder_enabled: false,
  reminder_offset_minutes: 1440,
  reminder_days_before: 1,
  reminder_template: 'Olá {patient_name}! Passando para lembrar do seu atendimento no dia {date}. Qualquer dúvida, é só chamar por aqui. 😊',
  followup_enabled: false,
  followup_days_after: 2,
  followup_template: 'Olá {patient_name}! Como você está depois da sua consulta? Se tiver qualquer dúvida, estamos à disposição. 🌿',
  payment_enabled: false,
  payment_offset_days: 0,
  payment_template: 'Olá {patient_name}! Sua cobrança de {value} vence em {date}. Pague por aqui: {payment_link}',
  anamnese_enabled: false,
  anamnese_days_before: 2,
  anamnese_link: '',
  anamnese_template: 'Olá {patient_name}! Antes da sua consulta no dia {date}, por favor preencha sua ficha de anamnese: {link}',
}

export function WhatsAppAutomations() {
  const { user } = useAuth()
  const { ownerId } = useUserRole()
  const effectiveUserId = ownerId || user?.id

  const [cfg, setCfg] = useState(null)
  const [numbers, setNumbers] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)
  const [unavailableNumber, setUnavailableNumber] = useState(null)
  const [runningNow, setRunningNow] = useState(false)
  const [runResult, setRunResult] = useState(null)

  async function load() {
    setLoading(true); setError(null)
    const [aRes, nRes] = await Promise.all([
      supabase.from('whatsapp_automations')
        .select('whatsapp_number_id, reminder_enabled, reminder_offset_minutes, reminder_days_before, reminder_template, followup_enabled, followup_days_after, followup_template, payment_enabled, payment_offset_days, payment_template, anamnese_enabled, anamnese_days_before, anamnese_link, anamnese_template')
        .maybeSingle(),
      supabase.from('whatsapp_numbers').select('id, label, phone, active, provider, connection_state, archived_at').order('created_at', { ascending: true }),
    ])
    if (aRes.error || nRes.error) { setError(aRes.error?.message || nRes.error.message); setLoading(false); return }
    const selection = resolveWhatsAppNumberSelection(aRes.data?.whatsapp_number_id, nRes.data)
    setUnavailableNumber(selection.configuredNumber && !selection.configuredAvailable ? selection.configuredNumber : null)
    setCfg({ ...DEFAULTS, ...(aRes.data || {}), whatsapp_number_id:selection.selectedId })
    setNumbers(selection.availableNumbers)
    setLoading(false)
  }
  useEffect(() => { if (effectiveUserId) load() }, [effectiveUserId])

  const set = (field, value) => {
    setCfg(c => ({ ...c, [field]: value }))
    if (field === 'whatsapp_number_id' && value !== unavailableNumber?.id) setUnavailableNumber(null)
    setSavedAt(null)
  }

  async function save() {
    if (saving) return
    setSaving(true); setError(null)
    const { error: err } = await supabase.from('whatsapp_automations').upsert({
      user_id: effectiveUserId,
      whatsapp_number_id: cfg.whatsapp_number_id || null,
      reminder_enabled: !!cfg.reminder_enabled,
      reminder_offset_minutes: Math.max(60, Number(cfg.reminder_offset_minutes) || 1440),
      reminder_days_before: Number(cfg.reminder_days_before) || 0,
      reminder_template: cfg.reminder_template,
      followup_enabled: !!cfg.followup_enabled,
      followup_days_after: Number(cfg.followup_days_after) || 0,
      followup_template: cfg.followup_template,
      payment_enabled: !!cfg.payment_enabled,
      payment_offset_days: Number(cfg.payment_offset_days) || 0,
      payment_template: cfg.payment_template,
      anamnese_enabled: !!cfg.anamnese_enabled,
      anamnese_days_before: Number(cfg.anamnese_days_before) || 0,
      anamnese_link: (cfg.anamnese_link || '').trim(),
      anamnese_template: cfg.anamnese_template,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    setSaving(false)
    if (err) { setError(err.message); return }
    setSavedAt(Date.now())
  }

  async function runNow() {
    if (runningNow) return
    setRunningNow(true); setRunResult(null); setError(null)
    try {
      const session = (await supabase.auth.getSession()).data?.session
      const response = await fetch('/api/whatsapp?action=process-automations', { headers:{ Authorization:`Bearer ${session?.access_token || ''}` } })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Não foi possível executar as automações.')
      setRunResult(payload)
    } catch (nextError) {
      setError(nextError.message || 'Não foi possível executar as automações.')
    } finally { setRunningNow(false) }
  }

  if (loading) return <div className="wa-set wa-set-soft">Carregando automações…</div>

  const numberOptions = [
    { v: '', l: numbers.length ? 'Escolha um número…' : unavailableNumber ? 'Remover número configurado' : 'Nenhum número conectado' },
    ...(unavailableNumber ? [{ v:unavailableNumber.id, l:`${unavailableNumber.label || unavailableNumber.phone || 'Número configurado'} (indisponível — mantido)` }] : []),
    ...numbers.map(n => ({ v: n.id, l: n.label ? `${n.label} (${n.phone || 's/ número'})` : (n.phone || n.id) })),
  ]
  const hasNumber = !!cfg.whatsapp_number_id

  const days = (first, last, one, many) => Array.from({ length:last - first + 1 }, (_, index) => ({ v:String(first + index), l:first + index === 0 ? 'No mesmo dia' : first + index === 1 ? one : many.replace('#', first + index) }))
  // Mantém na lista um valor já salvo que esteja fora das opções comuns.
  const withCurrent = (options, value, text) => options.some(option => option.v === String(value)) ? options : [...options, { v:String(value), l:text.replace('#', value) }]
  const card = ({ name, description, enabled, template, variables, note, children }) => <section className="wa-set-item">
    <div className="wa-set-head"><div><h4>{name}</h4><p className="wa-set-soft">{description}</p></div>
      <label className="wa-set-switch">{cfg[enabled] ? 'Ligada' : 'Desligada'}<input type="checkbox" checked={cfg[enabled]} onChange={event => set(enabled, event.target.checked)} aria-label={name}/><span/></label></div>
    {cfg[enabled] && <div className="wa-set-fields">{children}
      <label className="wa-set-field">Mensagem<textarea rows={3} value={cfg[template]} onChange={event => set(template, event.target.value)}/></label>
      <p className="wa-set-soft">Trocados no envio: {variables.join(', ')}.{note && ` ${note}`}</p></div>}
  </section>

  return (
    <div className="wa-set">
      <h3>Mensagens automáticas</h3>
      <p className="wa-set-intro">Escolha o número que envia, ligue o que quiser usar e ajuste o texto.</p>
      {error && <p className="wa-set-message is-error" role="alert">{error}</p>}

      <div className="wa-set-fields" style={{ marginBottom:22 }}>
        <Field label="Número de envio" value={cfg.whatsapp_number_id} onChange={v => set('whatsapp_number_id', v)} options={numberOptions} />
        {unavailableNumber && <p className="wa-set-message is-error">“{unavailableNumber.label || unavailableNumber.phone}” está desconectado. As mensagens automáticas estão pausadas e voltam quando ele reconectar.</p>}
        {!hasNumber && <p className="wa-set-soft">Sem um número escolhido, nada é enviado. Conecte números em Configurações, na aba WhatsApp.</p>}
      </div>

      {card({ name:'Lembrete de consulta/cirurgia', description:'Enviado antes de consultas e cirurgias.', enabled:'reminder_enabled', template:'reminder_template', variables:['{patient_name}', '{date}', '{time}'],
        children:<Field label="Quando enviar" value={String(cfg.reminder_offset_minutes)} onChange={v => set('reminder_offset_minutes', Number(v))}
          options={withCurrent([{ v:'60', l:'1 hora antes' }, { v:'120', l:'2 horas antes' }, { v:'180', l:'3 horas antes' }, { v:'360', l:'6 horas antes' }, { v:'720', l:'12 horas antes' }, { v:'1440', l:'1 dia antes' }, { v:'2880', l:'2 dias antes' }, { v:'10080', l:'1 semana antes' }], cfg.reminder_offset_minutes, '# minutos antes')} /> })}
      {card({ name:'Follow-up pós-consulta', description:'Para saber como a pessoa está depois da consulta.', enabled:'followup_enabled', template:'followup_template', variables:['{patient_name}', '{date}'],
        children:<Field label="Quando enviar" value={String(cfg.followup_days_after)} onChange={v => set('followup_days_after', Number(v))} options={withCurrent(days(0, 30, '1 dia depois', '# dias depois'), cfg.followup_days_after, '# dias depois')} /> })}
      {card({ name:'Cobrança de pagamento', description:'Segue o vencimento da conta a receber. Quem já pagou não recebe.', enabled:'payment_enabled', template:'payment_template', variables:['{patient_name}', '{value}', '{date}', '{payment_link}', '{pix_code}', '{payment_type}'], note:'A data é a do vencimento.',
        children:<Field label="Quando enviar" value={String(cfg.payment_offset_days)} onChange={v => set('payment_offset_days', Number(v))} options={withCurrent(days(0, 30, '1 dia após o vencimento', '# dias após o vencimento').map(option => option.v === '0' ? { ...option, l:'No dia do vencimento' } : option), cfg.payment_offset_days, '# dias após o vencimento')} /> })}
      {card({ name:'Link de anamnese', description:'Convida a preencher a ficha antes da consulta.', enabled:'anamnese_enabled', template:'anamnese_template', variables:['{patient_name}', '{date}', '{link}'],
        children:<><Field label="Quando enviar" value={String(cfg.anamnese_days_before)} onChange={v => set('anamnese_days_before', Number(v))} options={withCurrent(days(0, 30, '1 dia antes', '# dias antes'), cfg.anamnese_days_before, '# dias antes')} />
          <Field label="Link do formulário de anamnese" value={cfg.anamnese_link} onChange={v => set('anamnese_link', v)} placeholder="https://…" />
          {!cfg.anamnese_link?.trim() && <p className="wa-set-soft">Sem o link, esta mensagem não é enviada.</p>}</> })}

      <div className="wa-set-row" style={{ marginTop:22 }}>
        <Btn onClick={save} disabled={saving}>{saving ? 'Salvando…' : 'Salvar automações'}</Btn>
        <Btn variant="ghost" onClick={runNow} disabled={runningNow}>{runningNow ? 'Processando…' : 'Executar automações agora'}</Btn>
        <span className="wa-set-soft" role="status">{savedAt ? 'Alterações salvas.' : ''}{runResult ? ` Enviadas: ${runResult.sent || 0}. Falhas: ${runResult.failed || 0}.` : ''}</span>
      </div>
    </div>
  )
}
