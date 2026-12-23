import { expect, test } from '@playwright/test'

// O banco recusa nome de procedimento acima de 160 caracteres. O formulário precisa avisar antes
// e continuar aberto, sem criar um registro que só existe na tela.
const draft = {
  procedures:[], surgeries:[{
    id:'surgery-long-name', patient:'Paciente Nome Longo', totalValue:300,
    date:'2026-12-02', competenceDate:'2026-12-02', paymentStatus:'pendente',
    customProcedureName:'Mastopexia sem prótese',
  }], consultations:[], products:[], productSales:[], productPurchases:[],
  extraRevenues:[], expenses:[], assets:[], liabilities:[], goals:[],
}

test('nome de procedimento longo demais é avisado antes de salvar', async ({ page }) => {
  await page.addInitScript(value => {
    window.localStorage.setItem('surgimetrics_onboarded', 'true')
    window.sessionStorage.setItem('surgimetrics_workspace_draft_e2e-user-id', value)
  }, JSON.stringify(draft))
  await page.goto('/app/sales')
  await page.getByRole('row').filter({ hasText:'Paciente Nome Longo' }).getByRole('button', { name:/Editar/ }).click({ timeout:8000 })

  const name = page.getByLabel(/Nome do procedimento/)
  const save = page.getByRole('button', { name:'Salvar cirurgia' })
  await name.fill('a'.repeat(161))
  await save.click({ timeout:8000 })
  await expect(page.getByText(/161 caracteres; o máximo é 160/).first()).toBeVisible()
  await expect(name).toBeVisible()

  await name.fill('Mastopexia + Lipoescultura')
  await save.click({ timeout:8000 })
  await expect(name).toHaveCount(0)
  await expect(page.getByText('Mastopexia + Lipoescultura').first()).toBeVisible()
})
