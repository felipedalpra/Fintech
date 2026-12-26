import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('surgimetrics_e2e_signed_out', 'true'))
})

test('login no computador segue as medidas do desenho', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 })
  await page.goto('/login')
  const box = await page.locator('.login-card').boundingBox()
  expect(Math.abs(box.width - 460)).toBeLessThanOrEqual(2)
  expect(Math.abs(box.x - 840)).toBeLessThanOrEqual(3)
  expect(Math.abs(box.height - 482)).toBeLessThanOrEqual(6)
  await page.getByLabel('E-mail').fill('pessoa@clinica.com.br')
  await page.getByLabel('E-mail').press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Informe sua senha.')
  await page.getByLabel('Senha', { exact:true }).fill('Teste@123')
  await page.getByRole('button', { name:'Mostrar senha' }).click()
  await expect(page.getByLabel('Senha', { exact:true })).toHaveAttribute('type', 'text')
  await expect(page.getByRole('link', { name:'Fale com a gente' })).toHaveAttribute('href', /wa\.me/)
})

test('landing apresenta as áreas e os exemplos respondem', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { level:1 })).toHaveText('A mesma precisão, fora do centro cirúrgico.')
  for (const [tab, item] of [['Atendimentos', 'Sincronização com o Google Agenda'], ['Clínico', 'Anamnese enviada por link'], ['Financeiro', 'DRE, fluxo de caixa e balanço']]) {
    await page.getByRole('tab', { name:tab }).click()
    await expect(page.getByRole('tabpanel').getByText(item)).toBeVisible()
  }
  await page.getByRole('button', { name:'Marque a avaliação da Aline na terça às 15h' }).click()
  await page.getByRole('button', { name:'Confirmar', exact:true }).click()
  await expect(page.getByRole('button', { name:'Agendado' })).toBeDisabled()
  const result = page.locator('.lp-sim__result > strong')
  await expect(result).toContainText('12.200')
  await page.locator('.lp-ruler input').first().press('ArrowRight')
  await expect(result).not.toContainText('12.200')
  await expect(page.getByText('Cada pessoa vê o que precisa')).toHaveCount(0)
  await expect(page.getByText('Um produto com assinatura Zentri Tech')).toBeVisible()
  await expect(page.getByRole('link', { name:'Zentri Tech' })).toHaveAttribute('href', 'https://zentritechoficial.com.br')
  expect(errors).toEqual([])
})

test('landing no celular não sobra para o lado e mantém a ficha alinhada', async ({ page }) => {
  await page.setViewportSize({ width:390, height:844 })
  await page.goto('/')
  await page.getByRole('button', { name:'Abrir menu' }).click()
  await page.getByRole('link', { name:'Recursos' }).click()
  await expect(page.getByRole('button', { name:'Abrir menu' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  for (const panel of await page.locator('.lp-journey__inline .jp').all()) expect(await panel.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1)
  const record = page.locator('.lp-journey__inline .jp-record')
  await record.scrollIntoViewIfNeeded()
  expect(await record.locator('li').first().evaluate(node => getComputedStyle(node).flexDirection)).toBe('row')
})

test('Íris busca a pergunta, aponta a resposta e comemora o agendamento', async ({ page }) => {
  await page.setViewportSize({ width:1440, height:900 })
  await page.goto('/')
  const iris = page.locator('.lp-iris')
  const beak = () => iris.locator('.lp-iris__drop').evaluate(drop => { const box = drop.getBoundingClientRect(); return box.x + box.width / 2 })
  await expect(page.getByRole('heading', { name:'Conheça a Íris' })).toBeVisible()
  const question = page.getByRole('button', { name:'Marque a avaliação da Aline na terça às 15h' })
  await question.click()
  await expect(iris).toHaveClass(/is-pick/)
  const button = await question.boundingBox()
  await expect.poll(async () => Math.abs(await beak() - button.x - button.width)).toBeLessThan(24)
  await expect(iris).toHaveClass(/is-point/, { timeout:9000 })
  const chat = await page.locator('.lp-ai__window').boundingBox()
  await expect.poll(async () => Math.abs(await beak() - chat.x)).toBeLessThan(40)
  await page.getByRole('button', { name:'Confirmar', exact:true }).click()
  await expect(iris).toHaveClass(/is-cheer/)
  await expect(iris).toHaveClass(/is-point/)
})

test('com menos movimento a resposta da Íris aparece pronta', async ({ page }) => {
  await page.emulateMedia({ reducedMotion:'reduce' })
  await page.setViewportSize({ width:390, height:844 })
  await page.goto('/')
  await page.getByRole('button', { name:'Quem ainda precisa pagar este mês?' }).click()
  await expect(page.locator('.lp-ai__due li')).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
