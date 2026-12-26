import { expect, test } from '@playwright/test'
import { adInteractions, adsSeries, audienceView, groupAds, leadJourney, totalAds } from '../../src/lib/adsResults.js'
import { FINANCIAL_ASSISTANT_TOOLS, executeAdsTool, summarizeAds } from '../../api/_lib/financialAssistant.js'
import { fetchMetaAudience, parseAudienceRows } from '../../api/_lib/metaInsights.js'
import { answerFinancialQuestion } from '../../src/ai/financialBrain.js'

const TALK = 'onsite_conversion.messaging_conversation_started_7d'
const row = (extra = {}) => ({ ref_id:'C1', campaign_id:'C1', date:'2026-10-01', spend:100, impressions:2000, clicks:40, leads:2, actions:[{ action_type:TALK, value:'8' }, { action_type:'lead', value:'2' }], ...extra })

test('contato soma conversa iniciada e cadastro, uma vez cada', () => {
  const total = totalAds([row(), row({ date:'2026-10-02' })])
  expect(total).toMatchObject({ spend:200, conversations:16, leads:4, contacts:20, costPerContact:10, ctr:2, cpc:2.5, missingDetail:0 })
})

test('sem contato o custo é indefinido, e linha antiga sem detalhe é sinalizada', () => {
  const total = totalAds([row({ leads:0, actions:null })])
  expect(total.contacts).toBe(0)
  expect(total.costPerContact).toBeNull()
  expect(total.missingDetail).toBe(1)
  expect(totalAds([]).ctr).toBeNull()
})

test('a soma das campanhas e a da série diária batem com o total', () => {
  const rows = [row(), row({ ref_id:'C2', campaign_id:'C2', spend:33.33, date:'2026-10-05' }), row({ date:'2026-12-20', spend:7 })]
  const total = totalAds(rows)
  for (const until of ['2026-12-20', '2027-03-31']) {
    const { points } = adsSeries(rows, '2026-10-01', until)
    for (const key of ['spend', 'contacts', 'clicks']) {
      expect(points.reduce((sum, point) => sum + point[key], 0)).toBeCloseTo(total[key], 6)
      expect(groupAds(rows).reduce((sum, item) => sum + item[key], 0)).toBeCloseTo(total[key], 6)
    }
  }
  expect(adsSeries(rows, '2026-10-01', '2026-12-20').unit).toBe('day')
  expect(adsSeries(rows, '2026-10-01', '2027-03-31').unit).toBe('week')
  expect(adsSeries(rows, '2026-10-05', '2026-10-01').points).toEqual([])
})

test('engajamento agregado da Meta não aparece somado com o que ele já contém', () => {
  const list = adInteractions([row({ actions:[{ action_type:'post_engagement', value:'90' }, { action_type:'page_engagement', value:'95' }, { action_type:'post_reaction', value:'9' }, { action_type:'link_click', value:'20' }] })])
  expect(list.map(item => [item.type, item.value])).toEqual([['link_click', 20], ['post_reaction', 9]])
})

test('jornada só conta atendimento depois do cadastro e ignora cancelado', () => {
  const lead = (patient_id, first_response_at = null) => ({ patient_id, first_response_at, created_at:'2026-10-10T15:00:00Z' })
  const result = leadJourney({
    leads:[lead('a', '2026-10-10T16:00:00Z'), lead('b'), lead('c'), lead('d')], today:'2026-11-01',
    consultations:[{ patient_id:'a', date:'2026-10-12' }, { patient_id:'a', date:'2026-10-20' }, { patient_id:'b', date:'2026-01-01' }],
    surgeries:[{ patient_id:'a', date:'2026-10-25' }, { patient_id:'c', date:'2026-12-01' }, { patient_id:'d', date:'2026-10-20', payment_status:'cancelado' }],
  })
  expect(result).toEqual({ leads:4, answered:1, consulted:1, booked:1, operated:1 })
})

test('público usa contatos e, sem contato nenhum, cliques', () => {
  const age = parseAudienceRows([
    { age:'35-44', gender:'female', clicks:'30', actions:[{ action_type:TALK, value:'6' }] },
    { age:'35-44', gender:'male', clicks:'10', actions:[{ action_type:TALK, value:'2' }] },
    { age:'65+', gender:'unknown', clicks:'4' },
  ])
  const view = audienceView({ age, platform:parseAudienceRows([{ publisher_platform:'instagram', actions:[{ action_type:TALK, value:'8' }] }]), region:null })
  expect(view.metric).toBe('contacts')
  expect(view.ages[0]).toMatchObject({ name:'35 a 44', women:6, men:2, value:8 })
  expect(view.platforms).toEqual([{ name:'Instagram', value:8, share:1 }])
  expect(view.regions).toBeNull()
  expect(audienceView({ age:parseAudienceRows([{ age:'18-24', gender:'female', clicks:'3' }]) })).toMatchObject({ metric:'clicks', ages:[{ women:3 }] })
})

test('público sem conexão não consulta a Meta', async () => {
  const before = process.env.META_GRAPH_VERSION
  process.env.META_GRAPH_VERSION = 'v23.0'
  const chain = { select:() => chain, eq:() => chain, in:() => chain, maybeSingle:async () => ({ data:null, error:null }) }
  expect(await fetchMetaAudience({ from:() => chain }, 'dono', { since:'2026-10-01', until:'2026-10-31' })).toEqual({ connected:false })
  if (before === undefined) delete process.env.META_GRAPH_VERSION; else process.env.META_GRAPH_VERSION = before
})

test('a Íris recebe os mesmos números da tela, com comparação e aviso', () => {
  const current = [row(), row({ ref_id:'C2', spend:50, leads:0, actions:[] })]
  const result = summarizeAds({ current, previous:[row({ spend:200 })], names:[{ campaign_id:'C1', name:'Rinoplastia', status:'ACTIVE', objective:'OUTCOME_LEADS' }], idColumn:'campaign_id', level:'campaign',
    range:{ startDate:'2026-10-01', endDate:'2026-10-31' }, before:{ start:'2026-08-31', end:'2026-09-30' }, connected:false })
  expect(result.totals).toMatchObject({ spend:150, contacts:totalAds(current).contacts, costPerContact:15 })
  expect(result.changePercent).toMatchObject({ spend:-25, contacts:0, costPerContact:-25 })
  expect(result.items[0]).toMatchObject({ name:'Rinoplastia', status:'Ativo', objective:'Cadastros' })
  expect(result.items[1]).toMatchObject({ name:'Sem nome', costPerContact:null, changePercent:null })
  expect(result.warnings.join()).toContain('não tem conta do Meta conectada')
  expect(FINANCIAL_ASSISTANT_TOOLS.some(item => item.name === 'get_ads_performance')).toBe(true)
})

test('a consulta da Íris pagina, usa os dois períodos e recusa data inválida', async () => {
  const ranges = []
  const client = { from:table => {
    const filters = {}
    const chain = { select:() => chain, eq:() => chain, order:() => chain, gte:(_, v) => { filters.from = v; return chain }, lte:(_, v) => { filters.to = v; return chain },
      range:async from => { ranges.push([filters.from, filters.to, from]); return { data:filters.from === '2026-10-01' ? (from === 0 ? Array.from({ length:1000 }, () => row({ spend:1, leads:0, actions:[] })) : [row({ spend:5 })]) : [] } },
      maybeSingle:async () => ({ data:{ status:'conectado' } }), then:resolve => resolve({ data:table === 'meta_campaigns' ? [{ campaign_id:'C1', name:'Mama' }] : [] }) }
    return chain
  } }
  const result = await executeAdsTool(client, { start_date:'2026-10-01', end_date:'2026-10-31', level:'campaign' })
  expect(result.totals.spend).toBe(1005)
  expect(result.metaConnected).toBe(true)
  expect(ranges).toContainEqual(['2026-08-31', '2026-09-30', 0])
  await expect(executeAdsTool(client, { start_date:'x', end_date:'2026-10-31' })).rejects.toThrow('datas válidas')
})

test('sem a IA, pergunta de anúncio não recebe resposta de metas do financeiro', () => {
  expect(answerFinancialQuestion('Nos anúncios do Meta, o que devo pausar?', {})).toContain('Não consegui consultar os anúncios')
})
