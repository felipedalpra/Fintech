// Regras puras da caixa de entrada: a que conversa cada mensagem pertence, o que
// está sem ler, reações e envios em andamento. Sem rede e sem React.
import { operationalConversationKey, unreadCountForConversation } from './operationalWorkspacePure.js'
import { conversationKind } from './crmContact.js'
import { isGroupPhone } from './whatsappInboxFormat.js'
import { conversationAddress, groupMembersLabel, profileKey, trustedGroupName } from './whatsappChatProfiles.js'

const time = value => Date.parse(value) || 0
export const newestFirst = (left, right) => time(right.created_at) - time(left.created_at) || (left.id < right.id ? 1 : -1)
const aliasKey = (numberId, phone) => `${numberId}|${phone}`

// Quem aparece ora pelo telefone, ora pelo código privado do WhatsApp (LID), é
// a mesma pessoa. O vínculo só existe se uma mensagem trouxe os dois juntos.
export function conversationAliases(messages, summaries) {
  const aliases = new Map()
  for (const summary of summaries?.values() || []) if (summary.chatLid && summary.contactPhone && summary.numberId) aliases.set(aliasKey(summary.numberId, summary.contactPhone), summary.chatLid)
  for (const message of messages) if (message.chat_lid && message.contact_phone && message.whatsapp_number_id) {
    const key = aliasKey(message.whatsapp_number_id, message.contact_phone)
    if (!aliases.has(key)) aliases.set(key, message.chat_lid)
  }
  return aliases
}

export function messageConversationKey(message, aliases) {
  if (message.chat_lid || !message.whatsapp_number_id) return operationalConversationKey(message)
  const lid = aliases?.get(aliasKey(message.whatsapp_number_id, message.contact_phone || message.phone))
  return operationalConversationKey(lid ? { ...message, chat_lid:lid } : message)
}

// Uma página de whatsapp_inbox() vira mensagens + o resumo de cada conversa.
export function readInboxPage(page) {
  const summaries = new Map(), rows = []
  for (const item of page || []) {
    const messages = item.messages || []
    rows.push(...messages)
    summaries.set(item.key, { chatLid:item.chat_lid || null, contactPhone:item.contact_phone || null, numberId:messages[0]?.whatsapp_number_id || null, unread:item.unread || [], groupName:item.group_name || null, members:item.members || null })
  }
  return { summaries, rows }
}

// Uma resposta lenta nunca desfaz o que chegou ao vivo enquanto ela viajava.
export function mergeLoadedRows(current, rows, changedVersions, versionAtStart) {
  const merged = new Map((current || []).map(row => [row.id, row]))
  for (const row of rows || []) {
    if (!row?.id || (changedVersions?.get(row.id) || 0) > versionAtStart) continue
    merged.set(row.id, { ...(merged.get(row.id) || {}), ...row })
  }
  return [...merged.values()].sort(newestFirst)
}

export function unreadMessages(items, summary) {
  const known = new Set(items.map(item => item.id))
  const stubs = (summary?.unread || []).filter(stub => !known.has(stub.id)).map(stub => ({ ...stub, direction:'inbound', status:'delivered' }))
  return stubs.length ? [...items, ...stubs] : items
}

export function buildConversations({ messages, summaries, states, profiles, aliases = conversationAliases(messages, summaries) }) {
  const grouped = new Map()
  for (const message of messages) {
    const key = messageConversationKey(message, aliases)
    const isGroup = message.is_group === true || isGroupPhone(message.phone)
    const contact = message.crm_contacts || null
    let conversation = grouped.get(key)
    if (!conversation) {
      const summary = summaries?.get(key)
      conversation = { key, isGroup, numberId:message.whatsapp_number_id, chatLid:isGroup ? null : summary?.chatLid || null, contactPhone:isGroup ? null : summary?.contactPhone || null, last:message, name:null, photo:null, patientId:null, contactId:null, contactStatus:null, items:[] }
      grouped.set(key, conversation)
    }
    if (time(message.created_at) > time(conversation.last.created_at)) conversation.last = message
    if (!isGroup) {
      conversation.chatLid ||= message.chat_lid || null
      conversation.contactPhone ||= message.contact_phone || (/@lid$/i.test(String(message.phone || '')) ? null : message.phone)
      conversation.registeredName ||= message.patients?.full_name || contact?.full_name || null
      conversation.chatName ||= message.chat_name || null
      conversation.patientId ||= message.patient_id || contact?.patient_id || null
      conversation.contactId ||= message.contact_id || contact?.id || null
      conversation.contactStatus ||= contact?.status || null
    }
    conversation.photo ||= message.chat_photo || (!isGroup ? message.sender_photo : null) || null
    conversation.items.push(message)
  }
  return [...grouped.values()].map(conversation => {
    const { isGroup, items } = conversation, state = states?.get(conversation.key)
    conversation.phone = isGroup ? items[0].phone : conversation.chatLid || conversation.contactPhone || items[0].phone
    const profile = profiles?.get(profileKey(conversation.numberId, conversationAddress(conversation)))
    const summary = summaries?.get(conversation.key)
    // Com o resumo do banco, que olhou a conversa inteira; sem ele, só com o que foi baixado.
    const groupName = isGroup ? profile?.name || (summary ? summary.groupName : trustedGroupName(items)) : null
    const personName = conversation.registeredName || conversation.chatName || null
    return {
      ...conversation,
      name:isGroup ? groupName || groupMembersLabel(summary?.members ? summary.members.map(sender_name => ({ direction:'inbound', sender_name })) : items) : personName,
      avatarName:isGroup ? groupName : personName,
      photo:profile ? profile.photo_url : conversation.photo,
      kind:conversationKind({ isGroup, patientId:conversation.patientId, contactStatus:conversation.contactStatus }),
      assignedUserId:state?.assigned_user_id || null,
      unreadCount:unreadCountForConversation(unreadMessages(items, summaries?.get(conversation.key)), state),
      archived:Boolean(state?.archived_at),
    }
  }).sort((left, right) => newestFirst(left.last, right.last))
}

// O que já está carregado de uma conversa, sem buracos: só daqui para frente.
export function loadedThread(items, floor) {
  return items.filter(item => !floor || time(item.created_at) >= time(floor)).sort((left, right) => -newestFirst(left, right))
}

// Cada pessoa tem uma reação por mensagem; reagir de novo troca e vazio remove.
export function reactionsByTarget(messages) {
  const byTarget = new Map()
  for (const message of [...messages].sort((left, right) => -newestFirst(left, right))) {
    const target = message.reaction_target_provider_message_id
    if (!target) continue
    if (!byTarget.has(target)) byTarget.set(target, new Map())
    const author = message.direction === 'outbound' ? 'me' : message.sender_lid || message.sender_phone || 'contact'
    byTarget.get(target).set(author, message.reaction_emoji || null)
  }
  return new Map([...byTarget].map(([target, authors]) => {
    const emojis = [...authors.values()].filter(Boolean)
    return [target, { emojis:[...new Set(emojis)], total:emojis.length, mine:authors.get('me') || null }]
  }).filter(([, value]) => value.total))
}

// O envio em andamento some assim que a mensagem gravada chega, por qualquer caminho.
export function pendingOutbox(outbox, messages, key) {
  const saved = new Set(messages.map(message => message.client_request_id).filter(Boolean))
  return outbox.filter(item => item.key === key && !saved.has(item.requestId))
}

const plain = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR')
export function conversationMatches(conversation, query) {
  const wanted = plain(query).trim()
  if (!wanted) return true
  const digits = wanted.replace(/\D/g, '')
  if (digits.length >= 4 && /^[\d\s()+-]+$/.test(wanted) && String(conversation.contactPhone || '').includes(digits)) return true
  return plain([conversation.name, conversation.chatName, conversation.contactPhone, ...conversation.items.slice(0, 40).map(item => `${item.sender_name || ''} ${item.sender_phone || ''}`)].join(' ')).includes(wanted)
}
