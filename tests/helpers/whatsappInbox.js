import { buildConversations } from '../../src/lib/whatsappInboxData.js'
import { trustedGroupName } from '../../src/lib/whatsappChatProfiles.js'

// Responde como o banco: whatsapp_inbox() com o resumo de cada conversa e a
// tabela de mensagens com os filtros que a tela usa.
export function inboxPage(messages) {
  return buildConversations({ messages, summaries:new Map(), states:new Map() }).map(conversation => {
    const rows = [...conversation.items].sort((a, b) => b.created_at.localeCompare(a.created_at)), first = test => rows.find(test)
    const picked = [rows[0], first(row => row.direction === 'inbound'), first(row => row.chat_name), first(row => row.patient_id), first(row => row.contact_id)].filter(Boolean)
    const answered = first(row => row.direction === 'outbound')?.created_at || ''
    return {
      key:conversation.key, chat_lid:conversation.chatLid, contact_phone:conversation.contactPhone, messages:[...new Set(picked)],
      group_name:conversation.isGroup ? trustedGroupName(rows) : null,
      members:conversation.isGroup ? [...new Set(rows.filter(row => row.direction === 'inbound').map(row => row.sender_name).filter(Boolean))] : null,
      unread:rows.filter(row => row.direction === 'inbound' && row.status !== 'read' && row.created_at > answered && !row.reaction_target_provider_message_id).map(({ id, created_at }) => ({ id, created_at })),
    }
  })
}

export function filterMessages(messages, search) {
  const query = new URLSearchParams(search), value = name => query.get(name) || ''
  let rows = [...messages].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const ids = value('id').match(/^in\.\((.*)\)$/)?.[1].split(',').map(id => id.replaceAll('"', ''))
  if (ids) rows = rows.filter(row => ids.includes(row.id))
  if (value('whatsapp_number_id').startsWith('eq.')) rows = rows.filter(row => row.whatsapp_number_id === value('whatsapp_number_id').slice(3))
  if (value('whatsapp_number_id') === 'is.null') rows = rows.filter(row => !row.whatsapp_number_id)
  if (value('phone').startsWith('eq.')) rows = rows.filter(row => row.phone === value('phone').slice(3))
  if (value('provider_message_id').startsWith('eq.')) rows = rows.filter(row => row.provider_message_id === value('provider_message_id').slice(3))
  if (/^\((chat_lid|contact_phone|phone)\.eq/.test(value('or'))) {
    const pairs = [...value('or').matchAll(/(chat_lid|contact_phone|phone)\.eq\."([^"]*)"/g)]
    rows = rows.filter(row => pairs.some(([, column, wanted]) => row[column] === wanted))
  }
  if (value('body').startsWith('ilike.')) { const wanted = value('body').slice(6).replaceAll('%', '').toLowerCase(); rows = rows.filter(row => String(row.body || '').toLowerCase().includes(wanted)) }
  if (value('created_at').startsWith('lte.')) rows = rows.filter(row => Date.parse(row.created_at) <= Date.parse(value('created_at').slice(4)))
  return rows.slice(0, Number(value('limit')) || 1000)
}

// Passe uma função para mudar as mensagens no meio do teste.
export async function mockWhatsApp(page, source, { requests = [] } = {}) {
  const messages = () => typeof source === 'function' ? source() : source
  await page.route('**/rest/v1/rpc/whatsapp_inbox*', route => {
    const { p_limit:limit, p_offset:offset } = route.request().postDataJSON()
    requests.push(`inbox:${offset}`)
    return route.fulfill({ json:inboxPage(messages()).slice(offset, offset + limit) })
  })
  await page.route('**/rest/v1/whatsapp_messages*', route => {
    const url = new URL(route.request().url())
    requests.push(url.search)
    return route.fulfill({ json:filterMessages(messages(), url.search) })
  })
}
