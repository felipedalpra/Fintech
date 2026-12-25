import { expect, test } from '@playwright/test'
import { groupMembersLabel, photoExpiresAt, profileIsStale, profileKey, profileRequests, trustedGroupName } from '../../src/lib/whatsappChatProfiles.js'
import { normalizeProfileAddresses, refreshChatProfiles, safePhotoUrl } from '../../api/_lib/whatsappChatProfiles.js'
import { getEvolutionContactPhoto, getEvolutionGroupProfile } from '../../api/_lib/evolutionClient.js'
import { parseEvolutionIncomingMessage } from '../../api/_lib/whatsapp.js'

const realFetch = globalThis.fetch
test.beforeEach(() => { process.env.EVOLUTION_API_BASE_URL = 'https://evo.example'; process.env.EVOLUTION_API_KEY = 'k' })
test.afterEach(() => { globalThis.fetch = realFetch })

const NOW = Date.parse('2026-12-25T12:00:00Z'), HOUR = 3_600_000
const GROUP = '120363019502650977-group', PHONE = '5561988887777'

test('mensagem de grupo não vira nome do grupo', () => {
  const parsed = parseEvolutionIncomingMessage({ event:'messages.upsert', data:{
    key:{ id:'G1', fromMe:false, remoteJid:'120363019502650977@g.us', participant:'5561988887777@s.whatsapp.net' },
    pushName:'Integrante', message:{ conversation:'oi' },
  } })
  expect(parsed).toMatchObject({ isGroup:true, chatName:'', senderName:'Integrante' })
})

test('nome antigo do grupo só vale se não for de um participante', () => {
  const polluted = [{ chat_name:'Bia Souza', sender_name:'Bia Souza', direction:'inbound' }, { chat_name:'Bia Souza', sender_name:'Caio Lima', direction:'inbound' }]
  expect(trustedGroupName(polluted)).toBeNull()
  expect(trustedGroupName([...polluted, { chat_name:'Equipe cirúrgica', sender_name:'Bia Souza' }])).toBe('Equipe cirúrgica')
  expect(groupMembersLabel(polluted)).toBe('Grupo com Bia e Caio')
  expect(groupMembersLabel([...polluted, { sender_name:'Davi', direction:'inbound' }])).toBe('Grupo com Bia, Caio e mais 1')
  expect(groupMembersLabel([])).toBeNull()
})

test('foto é renovada antes de o endereço expirar', () => {
  const url = ms => `https://pps.whatsapp.net/v/a.jpg?oe=${Math.floor(ms / 1000).toString(16).toUpperCase()}`
  expect(photoExpiresAt(url(NOW))).toBe(NOW)
  const row = (photo_url, hours) => ({ photo_url, checked_at:new Date(NOW - hours * HOUR).toISOString() })
  expect(profileIsStale(null, NOW)).toBe(true)
  expect(profileIsStale(row(url(NOW + 48 * HOUR), 5), NOW)).toBe(false)
  expect(profileIsStale(row(url(NOW + 0.5 * HOUR), 5), NOW)).toBe(true)
  expect(profileIsStale(row(null, 5), NOW)).toBe(false)
  expect(profileIsStale(row(null, 25), NOW)).toBe(true)
})

test('pede em lotes por número, sem repetir', () => {
  const targets = Array.from({ length:15 }, (_, index) => ({ numberId:'n1', address:`55619${index}` })).concat({ numberId:'n1', address:'556190' }, { numberId:'n2', address:GROUP })
  const batches = profileRequests(targets, new Map(), { requested:new Set([profileKey('n1', '5561914')]), now:NOW })
  expect(batches.map(batch => [batch.whatsappNumberId, batch.addresses.length])).toEqual([['n1', 12], ['n1', 2], ['n2', 1]])
})

test('consulta grupo e pessoa nas rotas certas da Evolution', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push([String(url), options.method, options.body])
    return new Response(JSON.stringify(String(url).includes('/group/') ? { subject:'Equipe', pictureUrl:'https://pps.whatsapp.net/g' } : { profilePictureUrl:null }), { status:200 })
  }
  expect(await getEvolutionGroupProfile('inst_1', GROUP)).toEqual({ name:'Equipe', photo:'https://pps.whatsapp.net/g' })
  expect(await getEvolutionContactPhoto('inst_1', PHONE)).toEqual({ name:null, photo:null })
  expect(calls).toEqual([
    ['https://evo.example/group/findGroupInfos/inst_1?groupJid=120363019502650977%40g.us', 'GET', undefined],
    ['https://evo.example/chat/fetchProfilePictureUrl/inst_1', 'POST', JSON.stringify({ number:PHONE })],
  ])
  globalThis.fetch = async () => new Response('{}', { status:404 })
  expect(await getEvolutionGroupProfile('inst_1', GROUP)).toEqual({ name:null, photo:null })
  globalThis.fetch = async () => new Response('{}', { status:500 })
  await expect(getEvolutionGroupProfile('inst_1', GROUP)).rejects.toThrow()
})

function fakeDb({ stored = [], talked = true }) {
  const saved = [], filters = []
  const from = table => {
    const query = {
      select:() => query, eq:() => query, in:() => query, or:value => { filters.push(value); return query },
      limit:async () => ({ data:talked ? [{ id:1 }] : [], error:null }),
      upsert:async rows => { saved.push(...rows); return { error:null } },
      then:resolve => resolve({ data:table === 'whatsapp_chat_profiles' ? stored : [], error:null }),
    }
    return query
  }
  return { from, saved, filters }
}
const number = { id:'n1' }

test('só consulta quem já conversou com o número e só aceita endereço válido', async () => {
  let asked = 0
  const db = fakeDb({ talked:false })
  expect(await refreshChatProfiles({ supabase:db, ownerId:'o', number, addresses:[PHONE], fetchProfile:async () => { asked += 1 }, now:NOW })).toEqual([])
  expect(asked).toBe(0)
  expect(db.saved).toEqual([])
  expect(normalizeProfileAddresses(['x"),id.gt.0', PHONE, PHONE, '123456@lid', GROUP, null])).toEqual([PHONE, '123456@lid', GROUP])
})

test('guarda nome só de grupo, foto só do WhatsApp, e uma falha não apaga o que havia', async () => {
  const db = fakeDb({})
  await refreshChatProfiles({ supabase:db, ownerId:'o', number, addresses:[GROUP, PHONE], now:NOW, fetchProfile:async (_, address, isGroup) => ({ name:isGroup ? 'Equipe' : 'Outro', photo:isGroup ? 'https://pps.whatsapp.net/g.jpg' : 'https://evil.example/whatsapp.net' }) })
  expect(db.saved.map(row => [row.address, row.user_id, row.name, row.photo_url])).toEqual([[GROUP, 'o', 'Equipe', 'https://pps.whatsapp.net/g.jpg'], [PHONE, 'o', null, null]])
  expect(safePhotoUrl('http://pps.whatsapp.net/a')).toBeNull()

  const before = { whatsapp_number_id:'n1', address:GROUP, name:'Equipe', photo_url:null, checked_at:new Date(NOW - 30 * HOUR).toISOString() }
  const failing = fakeDb({ stored:[before] })
  expect(await refreshChatProfiles({ supabase:failing, ownerId:'o', number, addresses:[GROUP], now:NOW, fetchProfile:async () => { throw new Error('rede') } })).toEqual([before])
  expect(failing.saved).toEqual([])
  const left = fakeDb({ stored:[before] })
  expect((await refreshChatProfiles({ supabase:left, ownerId:'o', number, addresses:[GROUP], now:NOW, fetchProfile:async () => ({ name:null, photo:null }) }))[0].name).toBe('Equipe')
})
