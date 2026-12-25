// Nome de grupo e fotos na caixa de entrada: o que mostrar e quando renovar.
const HOUR = 3_600_000
export const PROFILE_BATCH = 12
export const profileKey = (numberId, address) => `${numberId}|${address}`
export const conversationAddress = conversation => conversation.isGroup
  ? conversation.phone
  : (String(conversation.contactPhone || '').replace(/\D/g, '') || conversation.chatLid || conversation.phone)
export const participantAddress = message => message.sender_phone || message.sender_lid || ''

// O endereço da foto traz a validade em "oe" (segundos, em hexadecimal).
export function photoExpiresAt(url) {
  try { const seconds = parseInt(new URL(url).searchParams.get('oe') || '', 16); return Number.isFinite(seconds) ? seconds * 1000 : null } catch { return null }
}
export function profileIsStale(profile, now = Date.now()) {
  if (!profile) return true
  const age = now - Date.parse(profile.checked_at)
  // Sem foto pode ser privacidade ou uma consulta que falhou: tenta de novo no mesmo dia.
  if (!profile.photo_url) return age > 3 * HOUR
  const expires = photoExpiresAt(profile.photo_url)
  return age > 7 * 24 * HOUR || (expires != null && now > expires - HOUR)
}

// O histórico guardou o nome de quem enviou como nome do grupo. Só vale um nome
// que não seja de nenhum participante.
export function trustedGroupName(messages) {
  const senders = new Set(messages.map(message => message.sender_name).filter(Boolean))
  return messages.find(message => message.chat_name && !senders.has(message.chat_name))?.chat_name || null
}

// Sem o nome verdadeiro, diz quem participa em vez de fingir um nome.
export function groupMembersLabel(messages) {
  const names = [...new Set(messages.filter(message => message.direction === 'inbound').map(message => String(message.sender_name || '').trim().split(/\s+/)[0]).filter(Boolean))]
  if (!names.length) return null
  if (names.length <= 2) return `Grupo com ${names.join(' e ')}`
  return `Grupo com ${names[0]}, ${names[1]} e mais ${names.length - 2}`
}

// Agrupa por número, em lotes, o que falta buscar (sem repetir na mesma visita).
export function profileRequests(targets, profiles, { requested = new Set(), refreshedAfter = 0, now = Date.now() } = {}) {
  const byNumber = new Map()
  for (const { numberId, address } of targets) {
    if (!numberId || !address) continue
    const key = profileKey(numberId, address)
    const profile = profiles.get(key)
    const old = profile && Date.parse(profile.checked_at) < refreshedAfter
    if (requested.has(key) || (!old && !profileIsStale(profile, now))) continue
    if (!byNumber.has(numberId)) byNumber.set(numberId, new Set())
    byNumber.get(numberId).add(address)
  }
  return [...byNumber].flatMap(([whatsappNumberId, set]) => {
    const list = [...set]
    return Array.from({ length:Math.ceil(list.length / PROFILE_BATCH) }, (_, index) => ({ whatsappNumberId, addresses:list.slice(index * PROFILE_BATCH, (index + 1) * PROFILE_BATCH) }))
  })
}
