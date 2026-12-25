import { expect, test } from '@playwright/test'

const json = (body, status = 200) => ({ status, contentType:'application/json', headers:{ 'content-range':'0-0/0' }, body:JSON.stringify(body) })

// Banco simulado: guarda o progresso da pessoa e o que a clínica já tem configurado.
async function open(page, { created = '2026-12-26T10:00:00Z', role = 'admin', saved = null, path = '/app/dashboard', loadFails = false, loadDelay = 0 } = {}) {
  const db = { onboarding:saved, whatsapp:0, team:0, google:false, saves:[] }
  await page.addInitScript(([date, who]) => {
    window.localStorage.setItem('surgimetrics_e2e_created_at', date)
    window.localStorage.setItem('surgimetrics_e2e_role', who)
  }, [created, role])
  await page.route('**/api/**', route => {
    const url = route.request().url()
    if (url.includes('google/calendar') && url.includes('action=status')) return route.fulfill(json({ configured:true, connected:db.google, canManage:true }))
    return route.fulfill(json({}))
  })
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), table = new URL(request.url()).pathname.split('/').pop()
    if (table === 'workspace_preferences') {
      if (request.method() === 'GET' && loadDelay) await new Promise(resolve => setTimeout(resolve, loadDelay))
      if (request.method() === 'GET') return loadFails ? route.fulfill(json({ message:'fora do ar' }, 500)) : route.fulfill(json(db.onboarding ? [{ onboarding:db.onboarding }] : []))
      const body = request.postDataJSON()
      if (body.onboarding) { db.onboarding = body.onboarding; db.saves.push(body.onboarding) }
      return route.fulfill(json([], 201))
    }
    const count = { whatsapp_numbers:db.whatsapp, clinic_members:db.team }[table]
    if (request.method() === 'HEAD' && count !== undefined) return route.fulfill({ status:200, headers:{ 'content-range':`*/${count}`, 'access-control-expose-headers':'content-range' } })
    return route.fulfill(json([]))
  })
  await page.goto(path)
  return db
}

const stage = page => page.getByTestId('iris-show')
const scene = (page, id) => expect(page.locator(`[data-testid=iris-show][data-scene=${id}]`)).toBeVisible()
const click = (page, name) => page.getByRole('button', { name, exact:true }).click()

test('primeiro acesso do dono: prepara, confere no sistema e segue o show', async ({ page }) => {
  const db = await open(page)
  await scene(page, 'abertura')
  await click(page, 'Abrir as cortinas')
  await scene(page, 'perfil')
  await expect(page).toHaveURL(/settings\?tab=perfil/)
  await click(page, 'Deixar para depois')
  await scene(page, 'whatsapp')
  await click(page, 'Fazer agora')
  const helper = page.getByTestId('iris-helper')
  await expect(stage(page)).toHaveCount(0)
  await expect(helper).toContainText('QR Code')
  // Só vira "Pronto" quando o número existe de verdade.
  db.whatsapp = 1
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(helper).toContainText('Pronto!')
  await click(page, 'Continuar o show')
  await scene(page, 'google')
  await expect.poll(() => db.onboarding).toMatchObject({ status:'running', scene:'google' })
})

test('volta do Google continua no mesmo passo, já conferido', async ({ page }) => {
  const saved = { status:'running', scene:'google', mode:'work' }
  const db = await open(page, { saved, path:'/app/calendar?google=connected' })
  await expect(page.getByTestId('iris-helper')).toContainText('Google Agenda')
  db.google = true
  await page.reload()
  await expect(page.getByTestId('iris-helper')).toContainText('Pronto!')
})

test('equipe faz o tour do que pode abrir, até o fim, e não vê de novo', async ({ page }) => {
  const db = await open(page, { role:'equipe' })
  await click(page, 'Abrir as cortinas')
  const seen = []
  for (let step = 0; step < 14; step += 1) {
    await expect(stage(page)).toBeVisible()
    const id = await stage(page).getAttribute('data-scene')
    if (id === 'final') break
    seen.push(id)
    await click(page, 'Próxima cena')
    await expect(stage(page)).not.toHaveAttribute('data-scene', id)
  }
  expect(seen).toContain('crm')
  expect(seen).not.toContain('numeros')
  expect(seen).not.toContain('perfil')
  await click(page, 'Entrar na clínica')
  await expect(stage(page)).toHaveCount(0)
  await expect.poll(() => db.onboarding?.status).toBe('finished')
  await page.reload()
  await expect(page.locator('.surgi-main')).toBeVisible()
  await page.waitForTimeout(600)
  await expect(stage(page)).toHaveCount(0)
})

test('fechar no meio oferece continuar; pular deixa as pendências em Hoje', async ({ page }) => {
  const db = await open(page, { saved:{ status:'running', scene:'crm', mode:'show' } })
  await expect(stage(page)).toContainText('Voltamos do intervalo')
  await click(page, 'Continuar')
  await scene(page, 'crm')
  await click(page, 'Pular apresentação')
  await expect.poll(() => db.onboarding?.status).toBe('skipped')
  await page.goto('/app/dashboard')
  const card = page.getByTestId('iris-home-card')
  await expect(card).toContainText('Falta pouco')
  await card.getByRole('button', { name:'WhatsApp da clínica' }).click()
  await expect(page.getByTestId('iris-helper')).toContainText('WhatsApp da clínica')
  await expect(page).toHaveURL(/tab=whatsapp/)
  await click(page, 'Deixar para depois')
  await expect(page).toHaveURL(/dashboard/)
  await expect(card).toBeVisible()
})

test('quem já usava recebe só um convite, e pode rever em Configurações', async ({ page }) => {
  const db = await open(page, { created:'2026-05-01T10:00:00Z' })
  const card = page.getByTestId('iris-home-card')
  await expect(card).toContainText('A Íris preparou uma apresentação')
  await expect(stage(page)).toHaveCount(0)
  await card.getByRole('button', { name:'Agora não' }).click()
  await expect(card).toHaveCount(0)
  await expect.poll(() => db.onboarding?.invite_dismissed).toBe(true)
  await page.goto('/app/settings')
  await click(page, 'Rever apresentação')
  await scene(page, 'abertura')
})

test('com internet lenta, rever a apresentação não se fecha sozinha', async ({ page }) => {
  await open(page, { created:'2026-05-01T10:00:00Z', path:'/app/settings', loadDelay:1500 })
  await click(page, 'Rever apresentação')
  await scene(page, 'abertura')
  await page.waitForTimeout(1800)
  await scene(page, 'abertura')
})

test('sem conseguir ler o progresso, o show não interrompe', async ({ page }) => {
  await open(page, { loadFails:true })
  await expect(page.locator('.surgi-main')).toBeVisible()
  await page.waitForTimeout(800)
  await expect(stage(page)).toHaveCount(0)
})

test('perguntar à Íris abre o chat e guarda o lugar', async ({ page }) => {
  await open(page, { saved:{ status:'running', scene:'iris', mode:'show' } })
  await scene(page, 'iris')
  await click(page, 'Perguntar à Íris')
  await expect(stage(page)).toHaveCount(0)
  await expect(page.getByPlaceholder('Pergunte ou peça algo à Íris')).toBeVisible()
  await click(page, 'Voltar para a apresentação')
  await scene(page, 'iris')
  await expect(page.getByPlaceholder('Pergunte ou peça algo à Íris')).toHaveCount(0)
})

test('no celular o destaque cai na barra de baixo e nada sai da tela', async ({ page }) => {
  await page.setViewportSize({ width:390, height:844 })
  await open(page, { saved:{ status:'running', scene:'crm', mode:'show' }, path:'/app/funnel' })
  await scene(page, 'crm')
  await expect.poll(() => page.locator('.iris-flight img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true)
  await expect.poll(() => page.locator('.iris-spot').evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThan(700)
  await expect.poll(async () => {
    const speech = await page.locator('.iris-speech').boundingBox(), spot = await page.locator('.iris-spot').boundingBox()
    return speech.y >= 0 && (speech.y + speech.height <= spot.y + 1 || speech.y >= spot.y + spot.height)
  }).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
