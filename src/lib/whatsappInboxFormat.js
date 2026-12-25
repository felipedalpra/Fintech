// Textos e formatos da caixa de entrada do WhatsApp. Só apresentação.
const mediaLabel = type => ({ image:'Foto', audio:'Áudio', video:'Vídeo', document:'Documento' }[type] || '')
// Reações chegam como mensagem própria ("Reação: 👍"); na lista viram uma frase.
export function previewText(message) {
  if (message.deleted_at) return 'Mensagem apagada'
  if (message.reaction_emoji) return `${message.direction === 'outbound' ? 'reagiu' : 'Reagiu'} com ${message.reaction_emoji}`
  if (message.reaction_target_provider_message_id) return `${message.direction === 'outbound' ? 'removeu' : 'Removeu'} uma reação`
  const text = visibleBody(message)
  if (isSticker(message)) return 'Figurinha'
  return message.msg_type && message.msg_type !== 'text' ? `${mediaLabel(message.msg_type)}${text ? `: ${text}` : ''}` : text
}

// "[Imagem]", "[Áudio]"… são marcas do sistema, e não algo que a pessoa escreveu.
const PLACEHOLDER = /^\[(Imagem|Áudio|Vídeo|Documento|Figurinha)\]$/
export const visibleBody = message => PLACEHOLDER.test(message?.body || '') ? '' : ({ '[Figurinha recebida]':'Figurinha', '[Álbum recebido]':'Álbum de fotos', '[Contato compartilhado]':'Contato compartilhado' }[message?.body] || message?.body || '')
export const isSticker = message => message?.msg_type === 'image' && message.body === '[Figurinha]'
export const quotedLabel = text => ({ '[Imagem]':'Foto', '[Áudio]':'Áudio', '[Vídeo]':'Vídeo', '[Documento]':'Documento', '[Figurinha]':'Figurinha' }[text] || text || 'Mensagem')
// Só emojis, até três: aparecem grandes, como no WhatsApp.
export const isBigEmoji = text => /^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*\s*){1,3}$/u.test(String(text || '').trim())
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
  return conversation.name || (conversation.isGroup ? 'Grupo sem nome' : (conversation.contactPhone ? formatPhone(conversation.contactPhone) : 'Contato do WhatsApp'))
}

// Separa links do texto. Só http(s) vira link; a pontuação final fica de fora.
export function messageParts(text) {
  return String(text || '').split(/(https?:\/\/[^\s<>"]+)/gi).filter(Boolean).flatMap(part => {
    if (!/^https?:\/\//i.test(part)) return [{ text:part }]
    const href = part.replace(/[.,;:!?)\]]+$/, '')
    return part.length > href.length ? [{ text:href, href }, { text:part.slice(href.length) }] : [{ text:href, href }]
  })
}

// *negrito*, _itálico_, ~riscado~ e ```código```, com as mesmas regras do WhatsApp:
// a marca precisa encostar no texto e não pode estar no meio de uma palavra.
const STYLES = [['```', 'code'], ['*', 'strong'], ['_', 'em'], ['~', 's']]
export function styledParts(text) {
  const value = String(text || ''), parts = []
  let plain = ''
  for (let index = 0; index < value.length;) {
    const [mark, style] = STYLES.find(([candidate]) => value.startsWith(candidate, index)) || []
    const start = index + (mark?.length || 0)
    const end = mark && !/[\p{L}\p{N}]/u.test(value[index - 1] || '') && /\S/.test(value[start] || '') ? closingMark(value, mark, start) : -1
    if (end < 0) { plain += value[index]; index += 1; continue }
    if (plain) parts.push({ text:plain })
    plain = ''
    const inner = value.slice(start, end)
    parts.push(style === 'code' ? { style, text:inner } : { style, children:styledParts(inner) })
    index = end + mark.length
  }
  if (plain) parts.push({ text:plain })
  return parts
}
function closingMark(value, mark, start) {
  for (let end = value.indexOf(mark, start + 1); end > 0; end = value.indexOf(mark, end + 1)) {
    if (mark !== '```' && value.slice(start, end).includes('\n')) return -1
    if (/\S/.test(value[end - 1]) && !/[\p{L}\p{N}]/u.test(value[end + mark.length] || '')) return end
  }
  return -1
}

const CHAIN_WINDOW_MS = 5 * 60_000
// Mensagens seguidas da mesma pessoa ficam agrupadas.
export function continuesPrevious(previous, message) {
  if (!previous || previous.direction !== message.direction || dateKey(previous.created_at) !== dateKey(message.created_at)) return false
  if ((previous.sender_phone || previous.sender_lid || '') !== (message.sender_phone || message.sender_lid || '')) return false
  return Date.parse(message.created_at) - Date.parse(previous.created_at) <= CHAIN_WINDOW_MS
}
