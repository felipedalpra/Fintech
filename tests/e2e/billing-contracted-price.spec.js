import { expect, test } from '@playwright/test'

// Regressão: a tela de assinatura da clínica (/app/billing) mostrava sempre o preço
// padrão do plano, mesmo quando a Zentri Tech tinha ajustado um valor contratado
// diferente para aquela clínica em /zentri-admin (api/_lib/platformAdmin.js).

test('mostra o preço combinado quando a clínica tem valor contratado diferente do padrão', async ({ page }) => {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('surgimetrics_e2e_contracted_cents', '35000')
  })
  await page.goto('/app/billing')
  await expect(page.getByText('R$ 350,00')).toBeVisible()
  await expect(page.getByText('Preço combinado para esta clínica')).toBeVisible()
})

test('mostra o preço padrão quando a clínica não tem valor contratado', async ({ page }) => {
  await page.goto('/app/billing')
  await expect(page.getByText('R$ 500').first()).toBeVisible()
  await expect(page.getByText('Preço combinado para esta clínica')).toHaveCount(0)
})
