// Textos e formatos da caixa de entrada do WhatsApp. Só apresentação.
const mediaLabel = type => ({ image:'Foto', audio:'Áudio', video:'Vídeo', document:'Documento' }[type] || '')
// Reações chegam como mensagem própria ("Reação: 👍"); na lista viram uma frase.
export const previewText = message => message.reaction_emoji
  ? `${message.direction === 'outbound' ? 'reagiu' : 'Reagiu'} com ${message.reaction_emoji}`
  : message.msg_type && message.msg_type !== 'text' ? `${mediaLabel(message.msg_type)}${message.body ? `: ${message.body}` : ''}` : message.body
export const fmtTime = timestamp => { try { return new Date(timestamp).toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' }) } catch { return '' } }
export function fmtConversationTime(timestamp) {
  try {
    const date = new Date(timestamp); const today = new Date(); const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
    if (date.toDateString() === today.toDateString()) return fmtTime(timestamp)
    if (date.toDateString() === yesterday.toDateString()) return 'Ontem'
    return date.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit' })
  } catch { return '' }
}
export const dateKey = timestamp => { try { return new Date(timestamp).toDateString() } catch { return '' } }
export function dateLabel(timestamp) {
  try {
    const date = new Date(timestamp); const today = new Date(); const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
    if (date.toDateString() === today.toDateString()) return 'Hoje'
    if (date.toDateString() === yesterday.toDateString()) return 'Ontem'
    return date.toLocaleDateString('pt-BR', { day:'numeric', month:'long', ...(date.getFullYear() === today.getFullYear() ? {} : { year:'numeric' }) })
  } catch { return '' }
}
export function formatPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '')
  if (digits.length === 13 && digits.startsWith('55')) return `+55 (${digits.slice(2,4)}) ${digits.slice(4,9)}-${digits.slice(9)}`
  if (digits.length === 12 && digits.startsWith('55')) return `+55 (${digits.slice(2,4)}) ${digits.slice(4,8)}-${digits.slice(8)}`
  return phone || ''
}
function formatPrivateParticipantId(lid) {
  const digits = String(lid || '').replace(/\D/g, '')
  return digits ? `Participante • ID ${digits.slice(-6)}` : ''
}
export function participantIdentity(message) {
  const primary = message.direction === 'outbound'
    ? 'Você'
    : (message.sender_name || formatPhone(message.sender_phone) || formatPrivateParticipantId(message.sender_lid) || 'Participante')
  const secondary = message.direction === 'outbound' || !message.sender_name
    ? null
    : (formatPhone(message.sender_phone) || formatPrivateParticipantId(message.sender_lid) || null)
  return { primary, secondary }
}
// Só letras: número de telefone não vira inicial (o avatar mostra um ícone).
export function initials(name) {
  const parts = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(part => /^\p{L}/u.test(part))
  if (parts.length) return `${parts[0][0]}${parts.length > 1 ? parts.at(-1)[0] : ''}`.toUpperCase()
  return ''
}
export function isGroupPhone(phone) {
  const value = String(phone || '')
  if (/@lid$/i.test(value)) return false
  return /(?:-group|@g\.us)$/i.test(value) || value.replace(/\D/g, '').length > 15
}

export const reactionTargetId = message => message?.reaction_target_provider_message_id || ''

export function conversationTitle(conversation) {
  return conversation.name || (conversation.isGroup ? 'Grupo do WhatsApp' : (conversation.contactPhone ? formatPhone(conversation.contactPhone) : 'Contato do WhatsApp'))
}

// Separa links do texto. Só http(s) vira link; a pontuação final fica de fora.
export function messageParts(text) {
  return String(text || '').split(/(https?:\/\/[^\s<>"]+)/gi).filter(Boolean).flatMap(part => {
    if (!/^https?:\/\//i.test(part)) return [{ text:part }]
    const href = part.replace(/[.,;:!?)\]]+$/, '')
    return part.length > href.length ? [{ text:href, href }, { text:part.slice(href.length) }] : [{ text:href, href }]
  })
}

const CHAIN_WINDOW_MS = 5 * 60_000
// Mensagens seguidas da mesma pessoa ficam agrupadas.
export function continuesPrevious(previous, message) {
  if (!previous || previous.direction !== message.direction || dateKey(previous.created_at) !== dateKey(message.created_at)) return false
  if ((previous.sender_phone || previous.sender_lid || '') !== (message.sender_phone || message.sender_lid || '')) return false
  return Date.parse(message.created_at) - Date.parse(previous.created_at) <= CHAIN_WINDOW_MS
}
