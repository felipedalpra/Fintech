import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { WhatsAppThread } from './WhatsAppThread.jsx'
import { WhatsAppComposer } from './WhatsAppComposer.jsx'
import { useWhatsAppOutbox } from './useWhatsAppOutbox.js'
import { createSavedReply, loadSavedReplies } from '../lib/operationalWorkspace.js'
import { isWhatsAppNumberAvailable, latestAvailableWhatsAppNumberId } from '../lib/whatsappNumberAvailability.js'
import { newestFirst, pendingOutbox } from '../lib/whatsappInboxData.js'
import { loadPatientPage, patientAddresses, selectWhatsAppMessages, THREAD_PAGE_SIZE, whatsappRequest } from '../lib/whatsappInboxApi.js'
import './WhatsAppInbox.css'

// Conversas do paciente dentro da ficha: as mesmas mensagens da caixa de entrada.
export function WhatsAppChat({ patient }) {
  const { ownerId } = useUserRole()
  const [messages, setMessages] = useState([]), [history, setHistory] = useState({}), [addresses, setAddresses] = useState(null), [error, setError] = useState(null)
  const [numbers, setNumbers] = useState([]), [numberId, setNumberId] = useState(''), [replies, setReplies] = useState([]), [quote, setQuote] = useState(null), [jump, setJump] = useState(null)
  const patientRef = useRef(null)
  patientRef.current = patient?.id
  const phone = (patient?.phone || '').replace(/\D/g, '')

  const merge = useCallback(rows => setMessages(current => {
    const byId = new Map(current.map(row => [row.id, row]))
    for (const row of rows || []) byId.set(row.id, row)
    return [...byId.values()].sort((left, right) => -newestFirst(left, right))
  }), [])

  const loadPage = useCallback(async (known, before, size = THREAD_PAGE_SIZE) => {
    const id = patientRef.current
    setHistory(current => ({ ...current, loading:true, error:null }))
    const { data, error:nextError } = await loadPatientPage(id, known, { before, limit:size })
    if (id !== patientRef.current) return
    if (nextError) { setHistory(current => ({ ...current, loading:false, error:nextError.message })); return }
    merge(data)
    const oldest = data.at(-1)?.created_at || before
    const floor = before && oldest && Date.parse(oldest) >= Date.parse(before) && data.length === size ? new Date(Date.parse(before) - 1).toISOString() : oldest
    setHistory({ loaded:true, loading:false, floor, done:data.length < size })
  }, [merge])

  const start = useCallback(async () => {
    const id = patientRef.current
    setHistory({ loading:true })
    const { data, error:nextError } = await patientAddresses(id)
    if (id !== patientRef.current) return
    if (nextError) { setHistory({ error:nextError.message }); return }
    setAddresses(data); await loadPage(data, null)
  }, [loadPage])

  useEffect(() => {
    setMessages([]); setNumberId(''); setQuote(null); setError(null); setAddresses(null); setJump(null)
    if (patient?.id && phone) start()
  }, [patient?.id, phone, start])
  useEffect(() => {
    let active = true
    supabase.from('whatsapp_numbers').select('id, label, phone, active, provider, connection_state, archived_at').order('created_at', { ascending:true })
      .then(({ data, error:nextError }) => { if (active) nextError ? setError(nextError.message) : setNumbers(data || []) })
    if (ownerId) loadSavedReplies(ownerId).then(({ data }) => { if (active) setReplies(data || []) })
    return () => { active = false }
  }, [ownerId])

  const refreshIds = useCallback(async ids => {
    const id = patientRef.current, { data } = await selectWhatsAppMessages(query => query.in('id', ids))
    if (id === patientRef.current) merge((data || []).filter(row => !row.patient_id || row.patient_id === id))
  }, [merge])
  useEffect(() => {
    if (!ownerId || !patient?.id || !addresses) return undefined
    const mine = row => row.patient_id ? row.patient_id === patient.id : addresses.some(item => item.numberId === row.whatsapp_number_id && [row.chat_lid, row.contact_phone, row.phone].some(value => value && (value === item.lid || value === item.phone)))
    let dropped = false
    const channel = supabase.channel(`whatsapp-patient-${patient.id}`)
      .on('postgres_changes', { event:'*', schema:'public', table:'whatsapp_messages', filter:`user_id=eq.${ownerId}` }, ({ eventType, new:row }) => { if (eventType !== 'DELETE' && row?.id && !row.is_group && mine(row)) void refreshIds([row.id]) })
      .subscribe(status => {
        if (['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) dropped = true
        if (status === 'SUBSCRIBED' && dropped) { dropped = false; void loadPatientPage(patient.id, addresses, { limit:200 }).then(({ data }) => { if (patient.id === patientRef.current) merge(data) }) }
      })
    return () => { supabase.removeChannel(channel) }
  }, [ownerId, patient?.id, addresses, refreshIds, merge])

  const available = useMemo(() => numbers.filter(isWhatsAppNumberAvailable), [numbers])
  useEffect(() => {
    if (!history.loaded || numberId && available.some(number => number.id === numberId)) return
    setNumberId(latestAvailableWhatsAppNumberId(messages, numbers) || (available.length === 1 ? available[0].id : ''))
  }, [messages, numbers, numberId, available, history.loaded])

  const outbox = useWhatsAppOutbox(ownerId, useCallback(id => id ? refreshIds([id]) : null, [refreshIds]))
  const visible = useMemo(() => {
    const shown = numberId ? messages.filter(message => !message.whatsapp_number_id || message.whatsapp_number_id === numberId) : messages
    return [...shown, ...pendingOutbox(outbox.outbox, messages, `${patient?.id}|${numberId}`)]
  }, [messages, numberId, outbox.outbox, patient?.id])
  const label = useMemo(() => new Map(numbers.map(number => [number.id, number.label])), [numbers])

  const send = payload => {
    if (!numberId) { setError('Escolha por qual número esta conversa deve começar.'); return }
    const reference = messages.filter(message => message.whatsapp_number_id === numberId).at(-1)
    outbox.send({ ...payload, key:`${patient.id}|${numberId}`, numberId, target:{ patientId:patient.id, phone:reference?.phone || phone, chatLid:reference?.chat_lid || undefined, contactPhone:reference?.contact_phone || undefined, conversationMessageId:reference?.id } })
  }
  const actions = useMemo(() => ({
    onReply:numberId ? setQuote : null,
    onReact:numberId ? async (message, emoji) => {
      try { const { messageId } = await whatsappRequest('react', { body:{ messageId:message.id, emoji } }); if (messageId) await refreshIds([messageId]) } catch (nextError) { setError(`A reação não foi enviada: ${nextError.message}`) }
    } : null,
    onRetry:message => message.local ? outbox.retry(message) : setError('Copie o texto e envie de novo.'),
    onDiscard:outbox.discard,
    onFindQuote:() => setError('A mensagem respondida é mais antiga. Role para cima para encontrá-la.'),
  }), [numberId, outbox.retry, outbox.discard, refreshIds])

  if (!phone) return <p style={{ color:'var(--text-2)', fontSize:14, textAlign:'center', padding:'32px 16px' }}>Cadastre um telefone do paciente (aba Dados) para conversar pelo WhatsApp.</p>

  return <div className="wa-inbox wa-embedded">
    {error && <div className="wa-error" role="alert"><p>{error}</p><button type="button" className="is-icon" onClick={() => setError(null)} aria-label="Fechar erro">×</button></div>}
    <WhatsAppThread key={`${patient.id}|${numberId}`} title={patient.full_name} messages={visible} history={history} jump={jump} actions={actions}
      onLoadOlder={() => history.loaded ? loadPage(addresses, history.floor) : start()} numberLabel={numberId ? undefined : message => label.get(message.whatsapp_number_id) || (message.whatsapp_number_id ? 'Número removido' : 'Histórico antigo')}/>
    {available.length ? <WhatsAppComposer key={`composer-${patient.id}`} placeholder="Mensagem..." onSend={send} onError={setError} quote={quote} onCancelQuote={() => setQuote(null)} savedReplies={replies}
      onSaveReply={async (title, body) => { const { data, error:nextError } = await createSavedReply(ownerId, title, body); nextError ? setError(`A resposta rápida não foi salva: ${nextError.message}`) : setReplies(items => [...items, data]) }}
      footer={<label className="wa-from"><span>Enviar por:</span><select value={numberId} onChange={event => { setNumberId(event.target.value); setQuote(null) }}><option value="">Escolha um número conectado…</option>{available.map(number => <option key={number.id} value={number.id}>{number.label}</option>)}</select></label>}/>
      : <div className="wa-composer"><div className="wa-reply-unavailable"><p><strong>Nenhum número conectado.</strong> Peça a um administrador para revisar em Configurações, na aba WhatsApp.</p></div></div>}
  </div>
}
