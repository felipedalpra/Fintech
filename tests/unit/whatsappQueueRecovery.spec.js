import { expect, test } from '@playwright/test'
import { processWhatsAppMediaQueue } from '../../api/whatsapp.js'

// Banco em memória que responde como o PostgREST, só com os filtros usados aqui.
function fakeDatabase(tables) {
  const parse = value => value === 'null' ? null : value
  const matches = (row, column, expression) => {
    if (['select', 'order', 'limit', 'on_conflict', 'columns', 'or', 'offset'].includes(column)) return true
    const [, operator, raw] = expression.match(/^(eq|is|lt|gte|in|neq)\.(.*)$/s) || []
    const current = row[column] ?? null
    if (operator === 'eq') return String(current) === raw
    if (operator === 'neq') return String(current) !== raw
    if (operator === 'is') return current === parse(raw)
    if (operator === 'lt') return typeof current === 'number' ? current < Number(raw) : String(current) < raw
    if (operator === 'gte') return String(current) >= raw
    if (operator === 'in') return raw.slice(1, -1).split(',').map(item => item.replaceAll('"', '')).includes(String(current))
    return true
  }
  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url), method = init.method || 'GET', headers = new Headers(init.headers)
    const reply = (rows, status = 200) => {
      const single = (headers.get('accept') || '').includes('pgrst.object')
      if (single && rows.length !== 1) return new Response(JSON.stringify({ code:'PGRST116', details:`The result contains ${rows.length} rows`, message:'' }), { status:406 })
      return new Response(JSON.stringify(single ? rows[0] : rows), { status, headers:{ 'content-type':'application/json' } })
    }
    if (url.pathname.includes('/rpc/')) return new Response('null', { status:200, headers:{ 'content-type':'application/json' } })
    const rows = tables[url.pathname.split('/').pop()] ||= []
    const selected = rows.filter(row => [...url.searchParams].every(([column, value]) => matches(row, column, value)))
    if (method === 'PATCH') { selected.forEach(row => Object.assign(row, JSON.parse(init.body))); return reply(selected.map(row => ({ ...row }))) }
    if (method === 'POST') {
      const row = [JSON.parse(init.body)].flat()[0]
      if (row.provider_message_id && rows.some(item => item.provider_message_id === row.provider_message_id)) return new Response(JSON.stringify({ code:'23505', message:'duplicate' }), { status:409 })
      rows.push({ id:`novo-${rows.length}`, ...row }); return reply([rows.at(-1)], 201)
    }
    selected.sort((a, b) => String(a.received_at || '').localeCompare(String(b.received_at || '')))
    return reply(selected.slice(0, Number(url.searchParams.get('limit')) || 1000))
  }
}

const NUMBER = { id:'n1', user_id:'clinica', provider:'evolution', provider_instance_name:'inst', webhook_secret:'segredo', active:true, last_webhook_at:'2026-12-20T00:00:00.000Z' }
const received = (index, extra = {}) => ({
  id:`e${index}`, user_id:'clinica', whatsapp_number_id:'n1', provider:'evolution', processing_status:'received', attempts:1, error_message:null, event_type:'messages.upsert',
  received_at:new Date(Date.UTC(2026, 10, 18, 10, index)).toISOString(),
  payload:{ event:'messages.upsert', instance:'inst', data:{ key:{ id:`M${index}`, remoteJid:`55619888877${String(index).padStart(2, '0')}@s.whatsapp.net`, fromMe:false }, pushName:'Pessoa', messageType:'conversation', message:{ conversation:`Mensagem ${index}` }, messageTimestamp:Date.UTC(2026, 10, 18, 10, index) / 1000 } },
  ...extra,
})

test.describe.configure({ mode:'serial' })
const original = { fetch:globalThis.fetch, url:process.env.SUPABASE_URL, key:process.env.SUPABASE_SERVICE_ROLE_KEY }
test.beforeEach(() => { process.env.SUPABASE_URL = 'http://banco.teste'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'chave' })
test.afterEach(() => {
  globalThis.fetch = original.fetch
  for (const [name, value] of [['SUPABASE_URL', original.url], ['SUPABASE_SERVICE_ROLE_KEY', original.key]]) value === undefined ? delete process.env[name] : process.env[name] = value
})

test('mensagens que ficaram paradas entram no histórico, mesmo atrás de outras sem solução', async () => {
  const stuck = Array.from({ length:25 }, (_, index) => received(index, { attempts:5 }))
  const lost = Array.from({ length:3 }, (_, index) => received(30 + index))
  const tables = { whatsapp_numbers:[{ ...NUMBER }], whatsapp_webhook_events:[...stuck, ...lost], whatsapp_messages:[] }
  globalThis.fetch = fakeDatabase(tables)
  const summary = await processWhatsAppMediaQueue({ limit:20 })
  expect(summary).toMatchObject({ recovered:3, failed:0 })
  expect(tables.whatsapp_messages.map(row => row.body)).toEqual(['Mensagem 30', 'Mensagem 31', 'Mensagem 32'])
  // Entram com o horário em que foram enviadas, e não com o da recuperação.
  expect(tables.whatsapp_messages[0].created_at).toBe('2026-11-18T10:30:00.000Z')
  expect(lost.map(event => event.processing_status)).toEqual(['processed', 'processed', 'processed'])
  expect(tables.whatsapp_numbers[0].last_webhook_at).toBe(NUMBER.last_webhook_at)
  // Rodar de novo não duplica.
  expect((await processWhatsAppMediaQueue({ limit:20 })).recovered).toBe(0)
  expect(tables.whatsapp_messages).toHaveLength(3)
})

test('mensagem que já está no histórico não é gravada duas vezes', async () => {
  const tables = { whatsapp_numbers:[{ ...NUMBER }], whatsapp_webhook_events:[received(1)], whatsapp_messages:[{ id:'ja', user_id:'clinica', whatsapp_number_id:'n1', provider_message_id:'M1', body:'Mensagem 1' }] }
  globalThis.fetch = fakeDatabase(tables)
  await processWhatsAppMediaQueue()
  expect(tables.whatsapp_messages).toHaveLength(1)
  expect(tables.whatsapp_webhook_events[0].processing_status).not.toBe('received')
})
