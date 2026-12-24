import { expect, test } from '@playwright/test'

const access = (page, value) => page.addInitScript(item => localStorage.setItem('surgimetrics_e2e_billing_access', JSON.stringify(item)), value)
const api = '**/api/financial/analysis?action=saas-billing-'

test('conta nova cadastra o cartão antes de entrar', async ({ page }) => {
  await access(page, { state:'card_required', policy:'cartao', manager:true, checkoutStarted:false, trialUsed:false })
  let sent
  await page.route(`${api}start-trial`, route => { sent = route.request().postDataJSON(); return route.fulfill({ json:{ registered:false, url:'/termos?checkout=asaas' } }) })
  await page.goto('/app/dashboard')
  await expect(page.getByRole('heading', { name:'Comece seus 30 dias grátis' })).toBeVisible()
  await page.getByLabel('Responsável pelo pagamento').fill('Pessoa Teste')
  await page.getByLabel('E-mail de cobrança').fill('pessoa@clinica.com.br')
  await page.getByLabel('CPF ou CNPJ').fill('111.111.111-11')
  await page.getByRole('button', { name:'Continuar para o cartão' }).click()
  await expect(page.getByRole('alert')).toContainText('inválido')
  await page.getByLabel('CPF ou CNPJ').fill('529.982.247-25')
  await page.getByRole('button', { name:'Continuar para o cartão' }).click()
  await expect(page.getByRole('alert')).toHaveText('Informe o CEP com 8 números.')
  await page.route('https://viacep.com.br/**', route => route.fulfill({ json:{ logradouro:'Rua das Flores', bairro:'Centro', localidade:'Goiânia', uf:'GO' } }))
  await page.getByLabel('CEP').fill('74000-000')
  await expect(page.getByLabel('Rua')).toHaveValue('Rua das Flores')
  await expect(page.getByLabel('Bairro')).toHaveValue('Centro')
  await page.getByLabel('Número').fill('10')
  await page.getByRole('button', { name:'Continuar para o cartão' }).click()
  await page.waitForURL('**/termos?checkout=asaas')
  expect(sent).toMatchObject({ name:'Pessoa Teste', email:'pessoa@clinica.com.br', zip:'74000-000', street:'Rua das Flores', number:'10', district:'Centro' })
})

test('volta do Asaas confere o cartão e libera', async ({ page }) => {
  await access(page, { state:'card_required', policy:'cartao', manager:true, checkoutStarted:true })
  await page.route(`${api}sync`, async route => {
    await page.evaluate(() => { window.name = 'conferido' })
    await route.fulfill({ json:{ registered:true, status:'trialing' } })
  })
  await page.goto('/app/dashboard?cartao=ok')
  await page.waitForURL(url => !url.search.includes('cartao'))
  expect(await page.evaluate(() => window.name)).toBe('conferido')
})

test('pagamento atrasado: gestor paga, equipe é orientada', async ({ page }) => {
  await page.route(`${api}sync`, route => route.fulfill({ json:{ registered:true, status:'past_due', invoiceUrl:'https://asaas.test/i/1' } }))
  await access(page, { state:'payment_required', policy:'cartao', manager:true, status:'past_due', nextDueDate:'2026-12-01' })
  await page.goto('/app/dashboard')
  await expect(page.getByRole('link', { name:'Pagar agora' })).toHaveAttribute('href', 'https://asaas.test/i/1')
  await access(page, { state:'payment_required', policy:'cartao', manager:false, status:'past_due' })
  await page.reload()
  await expect(page.getByText('Peça ao responsável pela conta')).toBeVisible()
  await expect(page.getByRole('link', { name:'Pagar agora' })).toHaveCount(0)
})

test('conta livre entra direto, sem aviso', async ({ page }) => {
  await access(page, { state:'ok', policy:'livre', manager:true, status:'past_due' })
  await page.goto('/app/dashboard')
  await expect(page.getByRole('navigation').first()).toBeVisible()
  await expect(page.locator('.gate-notice, .login-card')).toHaveCount(0)
})

const live = { registered:true, status:'active', nextDueDate:'2099-03-23', monthlyValueCents:50000, invoiceUrl:null, cardChangePending:false }

test('responsável troca o cartão e cancela a assinatura sozinho', async ({ page }) => {
  await access(page, { state:'ok', policy:'cartao', manager:true, status:'active', nextDueDate:'2099-03-23' })
  let canceled = 0
  await page.route(`${api}sync`, route => route.fulfill({ json:live }))
  await page.route(`${api}cancel`, route => { canceled += 1; return route.fulfill({ json:{ ...live, status:'canceled' } }) })
  await page.route(`${api}change-card`, route => route.fulfill({ json:{ url:'/termos?checkout=troca' } }))
  await page.goto('/app/billing')
  await expect(page.getByText('23/03/2099')).toBeVisible()
  await page.getByRole('button', { name:'Cancelar assinatura' }).click()
  await expect(page.getByText('A equipe continua usando até 23/03/2099')).toBeVisible()
  await page.getByRole('button', { name:'Manter assinatura' }).click()
  expect(canceled).toBe(0)
  await page.getByRole('button', { name:'Cancelar assinatura' }).click()
  await page.getByRole('button', { name:'Confirmar cancelamento' }).click()
  await expect(page.getByRole('status').filter({ hasText:'Não haverá novas cobranças' })).toBeVisible()
  await expect(page.getByRole('button', { name:'Reativar assinatura' })).toBeVisible()
  expect(canceled).toBe(1)
  await page.reload()
  await page.getByRole('button', { name:'Trocar cartão' }).click()
  await page.waitForURL('**/termos?checkout=troca')
})

test('falha ao cancelar não finge sucesso, e quem não administra não vê as ações', async ({ page }) => {
  await access(page, { state:'ok', policy:'cartao', manager:true, status:'active' })
  await page.route(`${api}sync`, route => route.fulfill({ json:live }))
  await page.route(`${api}cancel`, route => route.fulfill({ status:400, json:{ error:'Asaas: indisponível' } }))
  await page.goto('/app/billing')
  await page.getByRole('button', { name:'Cancelar assinatura' }).click()
  await page.getByRole('button', { name:'Confirmar cancelamento' }).click()
  await expect(page.getByRole('alert')).toContainText('indisponível')
  await expect(page.getByText('Assinatura ativa')).toBeVisible()
  await access(page, { state:'ok', policy:'cartao', manager:false, status:'active' })
  await page.reload()
  await expect(page.getByText('administrada pelo responsável')).toBeVisible()
  await expect(page.getByRole('button', { name:'Trocar cartão' })).toHaveCount(0)
})
