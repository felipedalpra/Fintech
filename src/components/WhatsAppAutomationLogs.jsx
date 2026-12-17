import { useEffect, useMemo, useState } from 'react'
import { C } from '../theme.js'
import { supabase } from '../lib/supabase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { Btn } from './UI.jsx'

const TYPE_LABELS = {
  reminder:'Lembrete', followup:'Follow-up', payment:'Cobrança', anamnese:'Anamnese', manual_reminder:'Lembrete manual', message:'Mensagem',
}
const STATUS_LABELS = { sent:'Enviado', accepted:'Aceito pelo WhatsApp', pending:'Pendente', failed:'Falhou' }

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
        .select('id, direction, phone, body, status, provider_message_id, created_at, patient_id, whatsapp_number_id, patients(full_name)')
        .eq('user_id', effectiveUserId).eq('direction', 'outbound').order('created_at', { ascending:false }).limit(200),
    ])
    if (automationResult.error && messageResult.error) {
      setError(automationResult.error.message || messageResult.error.message); setLoading(false); return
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
      ...row, kind:'message', type:'message', target_date:null, attempts:1, last_attempt_at:row.created_at, body:row.body,
      patient:row.patients?.full_name || 'Contato', number:numbersById.get(row.whatsapp_number_id)?.label || numbersById.get(row.whatsapp_number_id)?.phone || '—',
    }))
    setRows([...automation, ...messages].sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)))
    setLoading(false)
  }

  useEffect(() => { load() }, [effectiveUserId])

  const filtered = useMemo(() => filter === 'all' ? rows : rows.filter(row => row.type === filter), [filter, rows])
  const counts = useMemo(() => ({ total:rows.length, sent:rows.filter(row => row.status === 'sent').length, failed:rows.filter(row => row.status === 'failed').length, pending:rows.filter(row => ['pending', 'accepted'].includes(row.status)).length }), [rows])

  const s = {
    muted:{ color:C.textSub, fontSize:12 },
    card:{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:12, padding:16, marginBottom:14 },
    select:{ background:C.bg, color:C.text, border:`1px solid ${C.border}`, borderRadius:8, padding:'8px 10px', fontFamily:'inherit' },
  }

  return <div>
    <div style={{ marginBottom:16 }}>
      <div style={{ fontSize:11, color:C.textSub, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.08em', marginBottom:8 }}>Operação WhatsApp</div>
      <h3 style={{ margin:'0 0 8px', fontSize:22, color:C.text }}>Histórico de envios</h3>
      <p style={{ margin:0, ...s.muted }}>Acompanhe mensagens automáticas, lembretes, follow-ups, cobranças e mensagens enviadas manualmente.</p>
    </div>
    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))', gap:10, marginBottom:14 }}>
      {[['Total', counts.total], ['Enviados', counts.sent], ['Pendentes', counts.pending], ['Falhas', counts.failed]].map(([label, value]) => <div key={label} style={s.card}><div style={s.muted}>{label}</div><strong style={{ color:C.text, fontSize:22 }}>{value}</strong></div>)}
    </div>
    <div style={{ ...s.card, display:'flex', gap:10, alignItems:'center', flexWrap:'wrap' }}>
      <select aria-label="Filtrar tipo de envio" value={filter} onChange={event => setFilter(event.target.value)} style={s.select}>
        <option value="all">Todos os envios</option>
        {Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <Btn variant="ghost" onClick={load} disabled={loading}>{loading ? 'Atualizando…' : 'Atualizar histórico'}</Btn>
      <span style={{ ...s.muted, marginLeft:'auto' }}>Últimos 200 registros</span>
    </div>
    {error && <div style={{ ...s.card, color:C.red }}>{error}</div>}
    {loading ? <div style={s.muted}>Carregando histórico…</div> : !filtered.length ? <div style={{ ...s.card, ...s.muted }}>Nenhum envio registrado ainda. Use “Executar automações agora” na aba Automações para testar o processamento.</div> : <div style={{ display:'grid', gap:10 }}>
      {filtered.map(row => <div key={`${row.kind}-${row.id}`} style={{ ...s.card, marginBottom:0 }}>
        <div style={{ display:'flex', justifyContent:'space-between', gap:12, flexWrap:'wrap' }}>
          <div><strong style={{ color:C.text }}>{TYPE_LABELS[row.type] || 'Envio WhatsApp'}</strong><div style={s.muted}>{row.patient} · {row.phone || 'sem telefone'} · {row.number}</div></div>
          <div style={{ textAlign:'right' }}><strong style={{ color:row.status === 'failed' ? C.red : row.status === 'sent' ? C.green : C.yellow }}>{STATUS_LABELS[row.status] || row.status}</strong><div style={s.muted}>{formatDate(row.created_at)}</div></div>
        </div>
        <div style={{ color:C.textSub, fontSize:12.5, lineHeight:1.5, marginTop:10, whiteSpace:'pre-wrap' }}>{row.body || 'Sem conteúdo registrado.'}</div>
        {row.error_message && <div style={{ color:C.red, fontSize:12, marginTop:8 }}>Erro: {row.error_message}</div>}
        <div style={{ ...s.muted, marginTop:8 }}>{row.target_date ? `Data do atendimento: ${row.target_date}` : ''}{row.attempts > 1 ? ` · ${row.attempts} tentativas` : ''}</div>
      </div>)}
    </div>}
  </div>
}
