import { expect, test } from '@playwright/test'

// Regressão: uma conta que não é admin de plataforma (toda conta em modo E2E_BYPASS_AUTH
// cai nesse caso) não pode ficar presa em /zentri-admin — precisa ser mandada de volta
// para o app da clínica, nunca ver a tela de preço da Zentri Tech.
test('conta sem acesso de admin de plataforma e redirecionada de /zentri-admin para o app', async ({ page }) => {
  await page.goto('/zentri-admin')
  await expect(page).toHaveURL(/\/app/)
  await expect(page.getByText('Preço contratado por clínica')).toHaveCount(0)
})
