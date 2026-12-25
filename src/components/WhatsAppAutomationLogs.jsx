import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { Btn } from './UI.jsx'
import { formatPhone, previewText } from '../lib/whatsappInboxFormat.js'
import './WhatsAppSettings.css'

const TYPE_LABELS = {
  reminder:'Lembrete', followup:'Follow-up', payment:'Cobrança', anamnese:'Anamnese', manual_reminder:'Lembrete manual', message:'Mensagem',
}
const STATUS_LABELS = { sent:'Enviado', delivered:'Entregue', read:'Lido', accepted:'Aceito pelo WhatsApp', pending:'Pendente', failed:'Falhou' }
const SENT = ['sent', 'delivered', 'read'] // entregue e lido também foram enviados

function formatDate(value) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('pt-BR', { dateStyle:'short', timeStyle:'short' }).format(new Date(value))
}

export function WhatsAppAutomationLogs() {
  const { user } = useAuth()
  const { ownerId } = useUserRole()
  const effectiveUserId = ownerId || user?.id
  const [rows, setRows] = useState([])
  const [filter, setFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function load() {
    if (!effectiveUserId) return
    setLoading(true); setError('')
    const [automationResult, messageResult] = await Promise.all([
      supabase.from('whatsapp_automation_log')
        // Não embutir whatsapp_numbers aqui: a base pode ter mais de uma FK
        // histórica entre as tabelas e o PostgREST rejeita a relação ambígua.
        .select('id, automation_type, ref_type, ref_id, target_date, phone, message_body, status, attempts, last_attempt_at, provider_message_id, error_message, created_at, patient_id, whatsapp_number_id, patients(full_name)')
        .eq('user_id', effectiveUserId).order('created_at', { ascending:false }).limit(200),
      supabase.from('whatsapp_messages')
        .select('id, direction, phone, contact_phone, body, status, msg_type, reaction_emoji, reaction_target_provider_message_id, provider_message_id, created_at, patient_id, whatsapp_number_id, patients(full_name)')
        .eq('user_id', effectiveUserId).eq('direction', 'outbound').is('reaction_target_provider_message_id', null).order('created_at', { ascending:false }).limit(200),
    ])
    if (automationResult.error || messageResult.error) {
      setError(`Não foi possível carregar o histórico: ${(automationResult.error || messageResult.error).message}`); setLoading(false); return
    }
    const numberIds = [...new Set([...(automationResult.data || []), ...(messageResult.data || [])].map(row => row.whatsapp_number_id).filter(Boolean))]
    const numbersResult = numberIds.length
      ? await supabase.from('whatsapp_numbers').select('id, label, phone').eq('user_id', effectiveUserId).in('id', numberIds)
      : { data:[], error:null }
    if (numbersResult.error && !automationResult.error && !messageResult.error) {
      setError(numbersResult.error.message); setLoading(false); return
    }
    const numbersById = new Map((numbersResult.data || []).map(number => [number.id, number]))
    const automation = (automationResult.data || []).map(row => ({
      ...row, kind:'automation', type:row.automation_type, body:row.message_body, patient:row.patients?.full_name || 'Paciente',
      number:numbersById.get(row.whatsapp_number_id)?.label || numbersById.get(row.whatsapp_number_id)?.phone || '—',
    }))
    const knownProviderIds = new Set(automation.map(row => row.provider_message_id).filter(Boolean))
    const messages = (messageResult.data || []).filter(row => !knownProviderIds.has(row.provider_message_id)).map(row => ({
      ...row, kind:'message', type:'message', target_date:null, attempts:1, last_attempt_at:row.created_at, body:previewText(row), phone:row.contact_phone || (/@lid$/i.test(row.phone || '') ? null : row.phone),
      patient:row.patients?.full_name || 'Contato', number:numbersById.get(row.whatsapp_number_id)?.label || numbersById.get(row.whatsapp_number_id)?.phone || '—',
    }))
    setRows([...automation, ...messages].sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)))
    setLoading(false)
  }

  useEffect(() => { load() }, [effectiveUserId])

  const filtered = useMemo(() => filter === 'all' ? rows : rows.filter(row => row.type === filter), [filter, rows])
  const counts = useMemo(() => ({ total:rows.length, sent:rows.filter(row => SENT.includes(row.status)).length, failed:rows.filter(row => row.status === 'failed').length, pending:rows.filter(row => ['pending', 'accepted'].includes(row.status)).length }), [rows])

  return <div className="wa-set">
    <h3>Histórico de envios</h3>
    <p className="wa-set-intro">Mensagens automáticas e as que a equipe enviou. Mostra as 200 mais recentes de cada tipo.</p>
    <div className="wa-set-totals">{[['Total', counts.total], ['Enviadas', counts.sent], ['Pendentes', counts.pending], ['Falhas', counts.failed]].map(([label, value]) => <span key={label}><strong>{value}</strong>{label}</span>)}</div>
    <div className="wa-set-row" style={{ marginBottom:16 }}>
      <label className="wa-set-field"><select aria-label="Filtrar tipo de envio" value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="all">Todos os envios</option>{Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <Btn variant="ghost" onClick={load} disabled={loading}>{loading ? 'Atualizando…' : 'Atualizar histórico'}</Btn>
    </div>
    {error && <p className="wa-set-message is-error" role="alert">{error}</p>}
    {loading && !rows.length ? <p className="wa-set-soft">Carregando histórico…</p> : !filtered.length ? !error && <p className="wa-set-soft">Nenhum envio deste tipo ainda.</p> : filtered.map(row => <article key={`${row.kind}-${row.id}`} className="wa-set-log">
      <div className="wa-set-head"><div><strong>{row.patient}</strong><p className="wa-set-soft">{[TYPE_LABELS[row.type] || 'Envio', row.phone && formatPhone(row.phone), row.number !== '—' && `por ${row.number}`].filter(Boolean).join(', ')}</p></div>
        <div><strong className={row.status === 'failed' ? 'is-failed' : ''}>{STATUS_LABELS[row.status] || 'Pendente'}</strong> <time>{formatDate(row.created_at)}</time></div></div>
      <p>{row.body || 'Sem texto registrado.'}</p>
      {row.error_message && <p className="is-failed">{row.error_message}</p>}
      {(row.target_date || row.attempts > 1) && <p className="wa-set-soft">{[row.target_date && `Atendimento em ${row.target_date.split('-').reverse().join('/')}`, row.attempts > 1 && `${row.attempts} tentativas`].filter(Boolean).join(', ')}</p>}
    </article>)}
  </div>
}
