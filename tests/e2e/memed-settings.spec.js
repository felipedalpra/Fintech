import { expect, test } from '@playwright/test'

test('conta Memed não encontrada orienta a cadastrar e a ligar a conta antiga', async ({ page }) => {
  const json = (body, status = 200) => ({ status, contentType:'application/json', body:JSON.stringify(body) })
  let linked = false
  await page.addInitScript(() => window.localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/rest/v1/**', route => route.fulfill(json([])))
  await page.route('**/api/secure-profile?action=get', route => route.fulfill(json({ profile:{} })))
  await page.route('**/api/secure-profile?action=memed', route => {
    const { mode } = route.request().postDataJSON()
    if (mode === 'link') return route.fulfill(json({ error:'Não achamos esse profissional entre as contas ligadas ao SurgiMetrics.', code:'MEMED_PRESCRIBER_NOT_REGISTERED' }, 422))
    if (mode === 'register') linked = true
    return route.fulfill(json({ integration:{ available:true, environment:'producao', scriptUrl:'/m.js' }, linked }))
  })
  await page.goto('/app/settings?tab=memed')
  await expect(page.getByRole('heading', { name:'O profissional já tem conta na Memed?' })).toBeVisible()
  await expect(page.getByText('Conecte ou cadastre o profissional no campo acima.')).toBeVisible()
  await page.getByLabel('CPF ou CRM com UF').fill('CRM-GO 12345')
  await page.getByRole('button', { name:'Conectar profissional' }).click()
  await expect(page.getByRole('status').filter({ hasText:'Não achamos esse profissional' })).toBeVisible()
  if (process.env.SHOT) await page.screenshot({ path:`${process.env.SHOT}/mm-1.png`, fullPage:true })
  await page.getByRole('button', { name:'Cadastrar e vincular pelos dados do Perfil' }).click()
  await expect(page.getByText('Conecte ou cadastre o profissional no campo acima.')).toHaveCount(0)
  await expect(page.getByRole('button', { name:'Verificar histórico' })).toBeVisible()
  await expect(page.getByText('Não exclua nenhuma das contas:')).toBeVisible()
  await page.setViewportSize({ width:390, height:844 })
  const history = page.getByRole('heading', { name:'Importar histórico da Memed' }).locator('..')
  await expect.poll(async () => { const box = await history.boundingBox(); return box.x + box.width }).toBeLessThanOrEqual(374)
  if (process.env.SHOT) { await page.waitForTimeout(600); await page.screenshot({ path:`${process.env.SHOT}/mm-3.png`, fullPage:true }) }
})
