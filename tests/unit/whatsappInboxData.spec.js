import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { buildConversations, conversationMatches, loadedThread, mergeLoadedRows, pendingOutbox, reactionsByTarget, readInboxPage } from '../../src/lib/whatsappInboxData.js'
import { isBigEmoji, previewText, styledParts, visibleBody } from '../../src/lib/whatsappInboxFormat.js'
import { parseEvolutionIncomingMessage, parseEvolutionMessageChange } from '../../api/_lib/whatsapp.js'

const row = (id, minute, extra = {}) => ({ id, phone:'5561988887777', contact_phone:'5561988887777', direction:'inbound', body:id, status:'delivered', msg_type:'text', created_at:new Date(Date.UTC(2026, 11, 1, 12, minute)).toISOString(), whatsapp_number_id:'n1', ...extra })
const build = (messages, extra = {}) => buildConversations({ messages, summaries:new Map(), states:new Map(), ...extra })

test('telefone e código privado da mesma pessoa viram uma conversa só, sem misturar números', () => {
  const lid = '999@lid'
  const list = build([row('a', 1), row('b', 2, { chat_lid:lid }), row('c', 3, { phone:lid, contact_phone:null, chat_lid:lid }), row('d', 4, { whatsapp_number_id:'n2' })])
  expect(list.map(item => item.items.length).sort()).toEqual([1, 3])
  expect(list.find(item => item.items.length === 3)).toMatchObject({ chatLid:lid, contactPhone:'5561988887777' })
})

test('não lidas somam o resumo do banco com o que chegou depois, sem contar duas vezes', () => {
  const { summaries, rows } = readInboxPage([{ key:'n1:contato:5561988887777', messages:[row('c', 3)], unread:[{ id:'a', created_at:row('a', 1).created_at }, { id:'c', created_at:row('c', 3).created_at }] }])
  const count = (messages, states = new Map()) => build(messages, { summaries, states })[0].unreadCount
  expect(count(rows)).toBe(2)
  expect(count([...rows, row('d', 4)])).toBe(3)
  expect(count([...rows, row('r', 5, { reaction_emoji:'👍', reaction_target_provider_message_id:'X' }), row('x', 6, { deleted_at:'2026-12-01T13:00:00Z' })])).toBe(2)
  expect(count([...rows, row('e', 7, { direction:'outbound' })])).toBe(0)
  expect(count(rows, new Map([['n1:contato:5561988887777', { last_read_at:row('c', 3).created_at }]]))).toBe(0)
})

test('nome do grupo vem do histórico inteiro, e não da última mensagem', () => {
  const group = row('g', 1, { phone:'120363-group', is_group:true, chat_name:'Maria', sender_name:'João' })
  const page = { key:'n1:grupo:120363-group', messages:[group], unread:[] }
  const name = extra => { const { summaries, rows } = readInboxPage([{ ...page, ...extra }]); return build(rows, { summaries })[0].name }
  expect(name({ group_name:null, members:['João', 'Maria'] })).toBe('Grupo com João e Maria')
  expect(name({ group_name:'Centro cirúrgico', members:['João'] })).toBe('Centro cirúrgico')
})

test('resposta lenta do banco não desfaz o que chegou ao vivo', () => {
  const current = [row('a', 1, { status:'read' })], changed = new Map([['a', 5]])
  expect(mergeLoadedRows(current, [row('a', 1, { status:'sent' })], changed, 4)[0].status).toBe('read')
  expect(mergeLoadedRows(current, [row('a', 1, { status:'sent' })], changed, 5)[0].status).toBe('sent')
})

test('a conversa só mostra o trecho contínuo já carregado', () => {
  expect(loadedThread([row('novo', 9), row('velho', 1), row('meio', 5)], row('x', 5).created_at).map(item => item.id)).toEqual(['meio', 'novo'])
})

test('cada pessoa tem uma reação por mensagem e pode retirá-la', () => {
  const react = (id, minute, emoji, author) => row(id, minute, { reaction_emoji:emoji, reaction_target_provider_message_id:'M', ...(author === 'me' ? { direction:'outbound' } : { sender_phone:author }) })
  const result = reactionsByTarget([react('1', 1, '👍', 'ana'), react('2', 2, '❤️', 'ana'), react('3', 3, '❤️', 'me')])
  expect(result.get('M')).toEqual({ emojis:['❤️'], total:2, mine:'❤️' })
  expect(reactionsByTarget([react('1', 1, '👍', 'ana'), react('2', 2, null, 'ana')]).size).toBe(0)
})

test('envio em andamento some quando a mensagem gravada chega', () => {
  const sending = [{ key:'k', requestId:'r1' }, { key:'k', requestId:'r2' }, { key:'outra', requestId:'r3' }]
  expect(pendingOutbox(sending, [row('a', 1, { client_request_id:'r1' })], 'k').map(item => item.requestId)).toEqual(['r2'])
})

test('busca ignora acentos e aceita telefone com pontuação', () => {
  const conversation = { name:'Cláudia Souza', contactPhone:'5561988887777', items:[] }
  expect(conversationMatches(conversation, 'claudia')).toBe(true)
  expect(conversationMatches(conversation, '(61) 98888-7777')).toBe(true)
  expect(conversationMatches(conversation, 'pedro')).toBe(false)
})

test('textos do sistema não aparecem como se a pessoa tivesse escrito', () => {
  expect(previewText(row('x', 1, { msg_type:'audio', body:'[Áudio]' }))).toBe('Áudio')
  expect(previewText(row('x', 1, { msg_type:'image', body:'[Figurinha]' }))).toBe('Figurinha')
  expect(previewText(row('x', 1, { deleted_at:'2026-12-01T00:00:00Z' }))).toBe('Mensagem apagada')
  expect(visibleBody({ body:'Exame [Imagem] em anexo' })).toBe('Exame [Imagem] em anexo')
})

test('formatação do WhatsApp só vale com a marca encostada no texto', () => {
  expect(styledParts('Oi *Ana*, tudo?')).toEqual([{ text:'Oi ' }, { style:'strong', children:[{ text:'Ana' }] }, { text:', tudo?' }])
  expect(styledParts('2 * 3 * 4')).toEqual([{ text:'2 * 3 * 4' }])
  expect(styledParts('arquivo_final_v2')).toEqual([{ text:'arquivo_final_v2' }])
  expect(isBigEmoji('👍🏽')).toBe(true)
  expect(isBigEmoji('Oi 👍')).toBe(false)
  expect(isBigEmoji('123')).toBe(false)
})

const incoming = (message, extra = {}) => parseEvolutionIncomingMessage({ event:'messages.upsert', instance:'i', data:{ key:{ id:'M1', remoteJid:'5561988887777@s.whatsapp.net', fromMe:false }, message, messageTimestamp:1796000000, ...extra } })
test('lê localização, modelo, resposta citada, apagada e editada', () => {
  expect(incoming({ locationMessage:{ degreesLatitude:-15.7, degreesLongitude:-47.9, name:'Clínica' } }).text).toContain('https://www.google.com/maps?q=-15.7,-47.9')
  expect(incoming({ templateMessage:{ hydratedTemplate:{ hydratedContentText:'Seu pedido saiu' } } }).text).toBe('Seu pedido saiu')
  expect(incoming({ conversation:'Sim' }, { contextInfo:{ stanzaId:'Q1', quotedMessage:{ conversation:'Pode vir?' } } })).toMatchObject({ quotedProviderMessageId:'Q1', quotedText:'Pode vir?' })
  expect(parseEvolutionMessageChange({ event:'messages.delete', data:{ key:{ id:'D1' } } })).toMatchObject({ kind:'deleted', providerMessageIds:['D1'] })
  expect(parseEvolutionMessageChange({ event:'messages.upsert', data:{ key:{ id:'z' }, message:{ secretEncryptedMessage:{ secretEncType:2, targetMessageKey:{ id:'E1' } } } } })).toMatchObject({ kind:'edited', providerMessageIds:['E1'] })
})

test('scripts do banco respeitam o acesso e não apagam nada; microfone liberado para o próprio site', () => {
  const sql = readFileSync('supabase/whatsapp_inbox.sql', 'utf8'), history = readFileSync('supabase/whatsapp_history_backfill.sql', 'utf8')
  expect(sql).toMatch(/security invoker/)
  expect(sql).toMatch(/revoke all on function public\.whatsapp_inbox\(integer, integer\) from public, anon/)
  for (const text of [sql, history]) expect(text).not.toMatch(/\b(delete from|drop table|truncate)\b/i)
  expect(readFileSync('vercel.json', 'utf8')).toContain('microphone=(self)')
})
