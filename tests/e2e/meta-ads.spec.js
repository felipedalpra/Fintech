import { expect, test } from '@playwright/test'

const dia = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)
const TALK = 'onsite_conversion.messaging_conversation_started_7d'
const insight = (level, ref_id, campaign_id, n, extra) => ({ level, ref_id, campaign_id, date:dia(n), spend:100, impressions:2000, clicks:50, leads:0, actions:[], updated_at:new Date().toISOString(), ...extra })

// Conta: R$ 300, 5 conversas + 1 cadastro = 6 contatos, R$ 50 por contato.
const INSIGHTS = [
  insight('campaign', 'C1', 'C1', 1, { leads:1, actions:[{ action_type:TALK, value:'5' }, { action_type:'lead', value:'1' }, { action_type:'link_click', value:'40' }, { action_type:'post_engagement', value:'90' }] }),
  insight('campaign', 'C2', 'C2', 2, { spend:200 }),
  insight('adset', 'AS1', 'C1', 1, { actions:[{ action_type:TALK, value:'5' }] }),
  insight('adset', 'AS2', 'C2', 2, { spend:200 }),
  insight('ad', 'A1', 'C1', 1, { actions:[{ action_type:TALK, value:'5' }] }),
]
const TABLES = {
  meta_campaigns:[{ campaign_id:'C1', name:'Rinoplastia', status:'ACTIVE', objective:'OUTCOME_LEADS' }, { campaign_id:'C2', name:'Mamoplastia', status:'PAUSED', objective:'OUTCOME_TRAFFIC' }],
  meta_adsets:[{ adset_id:'AS1', campaign_id:'C1', name:'Conjunto Reels', status:'ACTIVE' }, { adset_id:'AS2', campaign_id:'C2', name:'Conjunto Feed', status:'PAUSED' }],
  meta_ads:[{ ad_id:'A1', adset_id:'AS1', campaign_id:'C1', name:'Vídeo da consulta', status:'ACTIVE' }],
  meta_reach:[{ level:'account', ref_id:'account', reach:101200, frequency:3.18 }, { level:'campaign', ref_id:'C1', reach:42300, frequency:3.05 }],
  meta_connections:{ status:'conectado', ad_account_id:'act_1', updated_at:new Date().toISOString() },
  meta_sync_runs:{ started_at:new Date().toISOString(), finished_at:new Date().toISOString(), ok:true },
}

async function abrir(page, { tables = {}, insights = INSIGHTS, role = 'admin', api } = {}) {
  const data = { ...TABLES, ...tables }
  await page.addInitScript(value => { localStorage.setItem('surgimetrics_onboarded', 'true'); localStorage.setItem('surgimetrics_e2e_role', value) }, role)
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    const body = api?.(url, route.request()) ?? (url.search.includes('meta-audience') ? { connected:true, age:[{ age:'35-44', gender:'female', clicks:9, actions:[{ action_type:TALK, value:'5' }] }], platform:[{ publisher_platform:'instagram', clicks:9, actions:[{ action_type:TALK, value:'5' }] }], region:null } : { ok:true })
    return route.fulfill({ status:body.status || 200, contentType:'application/json', body:JSON.stringify(body) })
  })
  await page.route('**/rest/v1/**', route => {
    const url = new URL(route.request().url())
    const table = url.pathname.split('/').pop()
    let body = data[table] ?? []
    if (table === 'meta_insights') {
      const level = url.searchParams.get('level')?.replace('eq.', '')
      const [from, to] = ['gte.', 'lte.'].map(op => url.searchParams.getAll('date').find(value => value.startsWith(op))?.slice(4))
      body = insights.filter(row => row.level === level && (!from || row.date >= from) && (!to || row.date <= to))
      if (url.searchParams.has('spend')) body = insights.filter(row => row.spend > 0).sort((a, b) => b.date.localeCompare(a.date))[0] || null
    }
    return route.fulfill({ status:200, contentType:'application/json', headers:{ 'content-range':'0-0/1' }, body:JSON.stringify(body) })
  })
  await page.goto('/app/ads')
}

test('o destaque conta conversas e cadastros, e o total é o da conta inteira', async ({ page }) => {
  await abrir(page)
  const hero = page.getByTestId('ads-hero')
  await expect(hero.getByRole('heading')).toHaveText('6 contatos vieram dos anúncios')
  await expect(hero.getByText('R$ 300,00')).toBeVisible()
  await expect(hero.getByText('R$ 50,00')).toBeVisible()
  await expect(hero.getByText('101.200', { exact:false })).toBeVisible()
  // Buscar na lista não pode mudar o total do topo.
  await page.getByTestId('ads-search').fill('mamo')
  await expect(page.locator('table').getByText('Rinoplastia')).toHaveCount(0)
  await expect(hero.getByText('R$ 300,00')).toBeVisible()
})

test('a lista mostra custo por contato e abre conjuntos e anúncios da campanha', async ({ page }) => {
  await abrir(page)
  const table = page.locator('table')
  const rino = table.getByRole('row').filter({ hasText:'Rinoplastia' })
  await expect(rino.getByText('R$ 16,67')).toBeVisible()
  await expect(rino.getByText('Ativo', { exact:true })).toBeVisible()
  await expect(rino.getByText('Cadastros')).toBeVisible()
  // Sem contato, o custo é indefinido, não zero.
  await expect(table.getByRole('row').filter({ hasText:'Mamoplastia' }).locator('[data-label="Custo por contato"]')).toHaveText('—')

  await rino.getByRole('button').click()
  await expect(table.getByText('Conjunto Reels')).toBeVisible()
  await expect(table.getByText('Conjunto Feed')).toHaveCount(0)
  await table.getByRole('button', { name:'Conjunto Reels' }).click()
  await expect(table.getByText('Vídeo da consulta')).toBeVisible()
  await expect(page.getByTestId('drill-crumb')).toContainText('Rinoplastia')
  await page.getByTestId('drill-clear').click()
  await expect(page.getByTestId('drill-crumb')).toHaveCount(0)
  await expect(table.getByText('Mamoplastia')).toBeVisible()
})

test('a leitura da Íris abre o chat com a pergunta e o período', async ({ page }) => {
  let asked = ''
  await abrir(page, { api:(url, request) => {
    if (!url.pathname.endsWith('/financial-assistant') || request.method() !== 'POST') return null
    const body = request.postDataJSON()
    if (body.action === 'create-conversation') return { conversation:{ id:'11111111-1111-4111-8111-111111111111', title:'Nova conversa' } }
    asked = body.question
    return { answer:'Rinoplastia tem o contato mais barato.', source:'openai', mode:'tool_assisted', evidence:[] }
  } })
  await expect(page.getByTestId('rule-findings')).toContainText('Mamoplastia investiu R$ 200,00 e não registrou nenhum contato')
  await page.getByRole('button', { name:'Onde vale investir mais?' }).click()
  const chat = page.getByRole('dialog', { name:'Conversa com a Íris' })
  await expect(chat.getByText('Rinoplastia tem o contato mais barato.')).toBeVisible()
  expect(asked).toMatch(/^Nos anúncios do Meta de \d{2}\/\d{2}\/\d{4} a \d{2}\/\d{2}\/\d{4}, onde vale investir mais\?$/)
  await expect(page.getByText('Análises', { exact:true })).toHaveCount(0)
})

test('sem conta conectada a página convida a conectar, sem números zerados', async ({ page }) => {
  const vazio = { meta_connections:null, meta_campaigns:[], meta_adsets:[], meta_ads:[], meta_reach:[], meta_sync_runs:null }
  await abrir(page, { tables:vazio, insights:[] })
  const connect = page.getByTestId('ads-connect')
  await expect(connect.getByRole('link', { name:'Conectar o Meta' })).toHaveAttribute('href', '/app/settings?tab=meta')
  await expect(page.getByRole('main').getByText('R$ 0,00')).toHaveCount(0)
})

test('a gestão, que não conecta, é orientada a pedir ao administrador', async ({ page }) => {
  await abrir(page, { role:'gestao', tables:{ meta_connections:null, meta_campaigns:[], meta_sync_runs:null }, insights:[] })
  await expect(page.getByTestId('ads-connect')).toContainText('Peça a um administrador')
  await expect(page.getByRole('link', { name:'Conectar o Meta' })).toHaveCount(0)
})

test('período sem anúncio aponta o último em que houve e leva até ele', async ({ page }) => {
  await abrir(page, { insights:[insight('campaign', 'C1', 'C1', 200, { leads:3 })] })
  await expect(page.getByTestId('ads-nothing-ran')).toContainText(dia(200).split('-').reverse().join('/'))
  await page.getByRole('button', { name:'Ver os últimos 30 dias com anúncio' }).click()
  await expect(page.getByTestId('ads-hero').getByRole('heading')).toHaveText('3 contatos vieram dos anúncios')
})

test('público e interações mostram o que a Meta detalhou, sem o engajamento somado', async ({ page }) => {
  await abrir(page)
  await expect(page.getByTestId('ads-audience')).toContainText('35 a 44')
  await expect(page.getByTestId('ads-audience')).toContainText('Instagram')
  await expect(page.getByTestId('ads-interactions')).toContainText('Clicaram no link do anúncio')
  await expect(page.getByTestId('ads-interactions').getByText('90')).toHaveCount(0)
})

test('falha ao buscar o público não derruba a página', async ({ page }) => {
  await abrir(page, { api:url => (url.search.includes('meta-audience') ? { status:502, error:'x' } : null) })
  await expect(page.getByTestId('ads-audience')).toContainText('não foram afetados')
  await expect(page.getByTestId('ads-hero')).toBeVisible()
})

test('cadastros do Meta são seguidos até a consulta e a cirurgia', async ({ page }) => {
  await abrir(page, { tables:{
    opportunities:[{ id:'o1', patient_id:'p1', created_at:`${dia(5)}T12:00:00Z`, first_response_at:`${dia(5)}T13:00:00Z` }, { id:'o2', patient_id:'p2', created_at:`${dia(5)}T12:00:00Z`, first_response_at:null }],
    consultations:[{ id:'k1', patient_id:'p1', date:dia(3), payment_status:'pago' }],
  } })
  const journey = page.getByTestId('ads-journey')
  await expect(journey.locator('dl > div')).toHaveText(['Chegaram2', 'Tiveram resposta1', 'Consultaram1', 'Operaram ou têm data0'])
})

test('a atualização manual consulta o Meta no período da tela', async ({ page }) => {
  let called = null
  await abrir(page, { api:(url, request) => { if (url.search.includes('meta-sync-range')) called = request.postDataJSON(); return null } })
  await page.getByTestId('refresh-now').click()
  await expect.poll(() => called).toEqual({ since:dia(29), until:dia(0) })
})

for (const [code, text] of [['rate_limit', 'A Meta limitou as consultas'], ['auth', 'Reconecte em Configurações']]) {
  test(`falha de atualização (${code}) é explicada e não se diz atualizada`, async ({ page }) => {
    await abrir(page, { tables:{ meta_sync_runs:{ started_at:new Date().toISOString(), finished_at:new Date().toISOString(), ok:false, error_code:code, error_text:'x' } } })
    const bar = page.getByTestId('sync-status')
    await expect(bar).toContainText(text)
    await expect(bar).toContainText('Dados de')
    await expect(bar).not.toContainText('Atualizado com o Meta')
  })
}

test('gráfico cabe no cartão com um ano de dados, no computador e no celular', async ({ page }) => {
  await abrir(page, { insights:Array.from({ length:365 }, (_, n) => insight('campaign', 'C1', 'C1', n, { leads:n % 7 ? 0 : 2 })) })
  await page.getByRole('button', { name:'Escolher datas' }).click()
  await page.locator('input[type="date"]').first().fill(dia(364))
  const card = page.getByTestId('chart-daily')
  await expect(card.getByRole('heading', { name:'Semana a semana' })).toBeVisible()
  for (const size of [{ width:1440, height:1000 }, { width:390, height:844 }]) {
    await page.setViewportSize(size)
    const box = await card.boundingBox()
    const last = await card.locator('.ads-bars button').last().boundingBox()
    expect(last.x + last.width).toBeLessThanOrEqual(box.x + box.width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  }
})
