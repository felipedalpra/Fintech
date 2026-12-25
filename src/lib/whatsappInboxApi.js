import { supabase } from './supabase.js'

const E2E_BYPASS_AUTH = import.meta.env.VITE_E2E_BYPASS_AUTH === 'true'
export const THREAD_PAGE_SIZE = 60

const BASE_COLUMNS = 'id, phone, direction, body, status, created_at, patient_id, contact_id, whatsapp_number_id, provider_message_id, client_request_id, msg_type, media_url, media_mime, reaction_emoji, reaction_target_provider_message_id, is_group, chat_name, chat_photo, sender_name, sender_phone, sender_lid, sender_photo, chat_lid, contact_phone, patients(full_name), crm_contacts(id, full_name, phone, status, patient_id)'
// O segundo conjunto atende enquanto whatsapp_inbox.sql não foi aplicada no banco.
const COLUMN_SETS = [`${BASE_COLUMNS}, deleted_at, edited_at, quoted_provider_message_id, quoted_text`, BASE_COLUMNS]
let columnSet = 0

export async function selectWhatsAppMessages(configureQuery) {
  const result = await configureQuery(supabase.from('whatsapp_messages').select(COLUMN_SETS[columnSet]))
  if (columnSet === 0 && ['PGRST204', '42703'].includes(result.error?.code)) {
    columnSet = 1
    return selectWhatsAppMessages(configureQuery)
  }
  return result
}

export async function loadInboxPage(limit, offset) {
  const { data, error } = await supabase.rpc('whatsapp_inbox', { p_limit:limit, p_offset:offset })
  if (['PGRST202', '42883'].includes(error?.code)) return { missing:true, data:[] }
  return { data:data || [], error }
}

// Sem a função no banco, mostra as conversas das mensagens mais recentes.
export async function loadRecentMessages(numbers) {
  const results = await Promise.all([...numbers.map(number => number.id), null].map(id => selectWhatsAppMessages(query => (
    (id ? query.eq('whatsapp_number_id', id) : query.is('whatsapp_number_id', null)).order('created_at', { ascending:false }).limit(id ? 300 : 50)
  ))))
  return { data:results.flatMap(result => result.data || []), error:results.find(result => result.error)?.error || null }
}

const quoted = value => `"${String(value).replace(/["\\]/g, '')}"`

export function loadThreadPage(conversation, { before = null, limit = THREAD_PAGE_SIZE } = {}) {
  return selectWhatsAppMessages(query => {
    let scoped = conversation.numberId ? query.eq('whatsapp_number_id', conversation.numberId) : query.is('whatsapp_number_id', null)
    if (conversation.isGroup) scoped = scoped.eq('phone', conversation.phone)
    else {
      const { chatLid, contactPhone, phone } = conversation
      scoped = scoped.or([
        chatLid && `chat_lid.eq.${quoted(chatLid)}`, chatLid && `phone.eq.${quoted(chatLid)}`,
        contactPhone && `contact_phone.eq.${quoted(contactPhone)}`, contactPhone && `phone.eq.${quoted(contactPhone)}`,
        !chatLid && !contactPhone && `phone.eq.${quoted(phone)}`,
      ].filter(Boolean).join(','))
    }
    // "Até", e não "antes de": várias mensagens podem ter o mesmo segundo.
    if (before) scoped = scoped.lte('created_at', before)
    return scoped.order('created_at', { ascending:false }).order('id', { ascending:false }).limit(limit)
  })
}

export function searchWhatsAppMessages(text, limit = 40) {
  const pattern = `%${text.trim().replace(/[\\%_]/g, character => `\\${character}`)}%`
  return selectWhatsAppMessages(query => query.ilike('body', pattern).is('reaction_target_provider_message_id', null).order('created_at', { ascending:false }).limit(limit))
}

async function accessToken() {
  if (E2E_BYPASS_AUTH) return 'e2e-token'
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token || ''
}

// Erros do servidor vêm com `status`; sem `status`, a internet caiu no caminho.
export async function whatsappRequest(action, { method = 'POST', body } = {}) {
  const token = await accessToken()
  if (!token) throw Object.assign(new Error('Sua sessão expirou. Entre novamente.'), { status:401 })
  const response = await fetch(`/api/whatsapp?action=${action}`, {
    method,
    headers:{ Authorization:`Bearer ${token}`, ...(body ? { 'Content-Type':'application/json' } : {}) },
    ...(body ? { body:JSON.stringify(body) } : {}),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(json.error || `O servidor respondeu com erro ${response.status}.`), { status:response.status, body:json })
  return json
}

// Telefones e códigos privados por onde o paciente já conversou, por número da clínica.
export async function patientAddresses(patientId) {
  const { data, error } = await supabase.from('whatsapp_messages').select('whatsapp_number_id, chat_lid, contact_phone, phone')
    .eq('patient_id', patientId).or('is_group.is.null,is_group.eq.false').order('created_at', { ascending:false }).limit(300)
  const found = new Map()
  for (const row of data || []) {
    if (!row.whatsapp_number_id) continue
    const lid = row.chat_lid || (/@lid$/i.test(row.phone || '') ? row.phone : null), phone = row.contact_phone || (/@lid$/i.test(row.phone || '') ? null : row.phone)
    if (lid || phone) found.set(`${row.whatsapp_number_id}|${lid}|${phone}`, { numberId:row.whatsapp_number_id, lid:lid || null, phone:phone || null })
  }
  return { data:[...found.values()].slice(0, 12), error }
}

// Mensagens ligadas ao paciente e também as da mesma conversa que chegaram antes
// do vínculo. As que pertencem a outro paciente (telefone da família) ficam fora.
export function loadPatientPage(patientId, addresses, { before = null, limit = THREAD_PAGE_SIZE } = {}) {
  const unlinked = (addresses || []).map(({ numberId, lid, phone }) => `and(whatsapp_number_id.eq.${numberId},or(${[
    lid && `chat_lid.eq.${quoted(lid)}`, lid && `phone.eq.${quoted(lid)}`, phone && `contact_phone.eq.${quoted(phone)}`, phone && `phone.eq.${quoted(phone)}`,
  ].filter(Boolean).join(',')}))`)
  return selectWhatsAppMessages(query => {
    let scoped = query.or([`patient_id.eq.${patientId}`, unlinked.length && `and(patient_id.is.null,or(${unlinked.join(',')}))`].filter(Boolean).join(',')).or('is_group.is.null,is_group.eq.false')
    if (before) scoped = scoped.lte('created_at', before)
    return scoped.order('created_at', { ascending:false }).order('id', { ascending:false }).limit(limit)
  })
}
