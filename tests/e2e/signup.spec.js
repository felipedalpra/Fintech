import { expect, test } from '@playwright/test'

const user = { id:'11111111-1111-4111-8111-111111111111', aud:'authenticated', role:'authenticated', email:'nova@clinica.com.br', user_metadata:{}, app_metadata:{}, created_at:'2026-12-24T19:00:00Z' }

async function fillSignup(page) {
  await page.addInitScript(() => localStorage.setItem('surgimetrics_e2e_signed_out', 'true'))
  await page.goto('/signup?cycle=mensal')
  await page.getByLabel('Nome').fill('Pessoa Teste')
  await page.getByLabel('E-mail').fill(user.email)
  await page.getByLabel('Senha', { exact:true }).fill('Teste@123')
  await page.getByRole('button', { name:'Criar conta' }).click()
}

test('criar conta entra direto, sem confirmar o e-mail', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('surgimetrics_e2e_billing_access', JSON.stringify({ state:'card_required', policy:'cartao', manager:true })))
  await page.route('**/auth/v1/signup**', route => route.fulfill({ json:{ access_token:'e2e', token_type:'bearer', expires_in:3600, expires_at:Math.floor(Date.now() / 1000) + 3600, refresh_token:'e2e', user:{ ...user, email_confirmed_at:user.created_at } } }))
  await fillSignup(page)
  await expect(page.getByRole('heading', { name:'Comece seus 30 dias grátis' })).toBeVisible()
})

test('com a confirmação ligada, a conta nova volta ao login', async ({ page }) => {
  await page.route('**/auth/v1/signup**', route => route.fulfill({ json:user }))
  await fillSignup(page)
  await page.waitForURL('**/login?cycle=mensal')
  await expect(page.getByRole('heading', { name:'Entrar' })).toBeVisible()
})

test('falha no envio do e-mail aparece em português', async ({ page }) => {
  await page.route('**/auth/v1/signup**', route => route.fulfill({ status:500, json:{ code:'unexpected_failure', msg:'Error sending confirmation email' } }))
  await fillSignup(page)
  await expect(page.getByRole('alert')).toContainText('Não conseguimos enviar o e-mail')
})
