import { expect, test } from '@playwright/test'
import handler from '../../api/financial-assistant.js'

const CONVERSATION = '99999999-9999-4999-8999-999999999999'
const USER = '11111111-1111-4111-8111-111111111111'
const ENV = { OPENAI_API_KEY:'k', SUPABASE_URL:'http://db.test', VITE_SUPABASE_URL:'http://db.test', SUPABASE_ANON_KEY:'k', VITE_SUPABASE_ANON_KEY:'k', OPENAI_MODEL:'m' }

async function ask(question, history) {
  const previous = { fetch:globalThis.fetch, env:{ ...process.env } }
  Object.assign(process.env, ENV)
  const sent = []
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers:{ 'content-type':'application/json' } })
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url || input)
    if (url.includes('api.openai.com')) { sent.push(JSON.parse(init.body)); return json({ id:'r', output_text:'Semana de 2026-12-28 livre.', output:[{ type:'message', content:[{ type:'output_text', text:'Semana de 2026-12-28 livre.' }] }] }) }
    if (url.includes('/auth/v1/user')) return json({ id:USER, aud:'authenticated', email:'teste@exemplo.com' })
    if (url.includes('ai_assistant_conversations')) return json({ id:CONVERSATION, title:'Agenda', is_pinned:false })
    if (url.includes('ai_assistant_messages')) return json(url.includes('select=id') ? { id:'m1' } : [...history].reverse())
    if (url.includes('/rpc/')) return json([{ allowed:true, remaining:10 }])
    return json([])
  }
  const result = {}
  const res = { setHeader() {}, status(code) { result.status = code; return res }, json(body) { result.body = body; return res } }
  try { await handler({ method:'POST', headers:{ authorization:'Bearer t' }, body:{ question, conversationId:CONVERSATION, history:[] } }, res) }
  finally { globalThis.fetch = previous.fetch; for (const key of Object.keys(ENV)) { if (previous.env[key] === undefined) delete process.env[key]; else process.env[key] = previous.env[key] } }
  return { ...result, sent }
}

const HISTORY = [
  { role:'user', content:'O que tenho na agenda esta semana?' },
  { role:'assistant', content:'Não encontrei registros. Se quiser, também posso verificar a próxima semana.' },
]

test('“verifique” chega à IA com a oferta anterior no histórico', async () => {
  const { status, body, sent } = await ask('verifique', HISTORY)
  expect(status, JSON.stringify(body)).toBe(200)
  expect(sent).toHaveLength(1)
  expect(sent[0].input.slice(1)).toEqual([...HISTORY, { role:'user', content:'verifique' }])
  expect(body).toMatchObject({ source:'openai', answer:'Semana de 28/12/2026 livre.' })
})

test('pedido de programação continua barrado sem chamar a IA', async () => {
  const { body, sent } = await ask('faça uma função em python', HISTORY)
  expect(sent).toHaveLength(0)
  expect(body.mode).toBe('scope_refused')
})
