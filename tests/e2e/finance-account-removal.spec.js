import { expect, test } from '@playwright/test'

const DRAFT_KEY = 'surgimetrics_workspace_draft_e2e-user-id'

const draft = {
  procedures:[], surgeries:[{
    id:'surgery-account-removal', patient:'Paciente Cirurgia', totalValue:300,
    date:'2026-12-02', competenceDate:'2026-12-02', paymentStatus:'pendente',
    customProcedureName:'Cirurgia teste', materialCost:50,
    costSettlements:{ material_cost:{ status:'pendente', supplier:'Fornecedor cirúrgico' } },
  }, {
    id:'surgery-cost-removal', patient:'Paciente Custo', totalValue:0,
    date:'2026-12-02', competenceDate:'2026-12-02', paymentStatus:'pendente',
    customProcedureName:'Cirurgia custo teste', materialCost:50,
    costSettlements:{ material_cost:{ status:'pendente', supplier:'Fornecedor cirúrgico' } },
  }], consultations:[{
    id:'consultation-account-removal', patient:'Paciente Teste', value:150,
    date:'2026-12-01', competenceDate:'2026-12-01', paymentStatus:'pendente',
  }], products:[], productSales:[], productPurchases:[],
  extraRevenues:[{
    id:'extra-account-removal', description:'Receita extra teste', category:'outras_receitas',
    value:200, date:'2026-12-02', competenceDate:'2026-12-02', dueDate:'2026-12-02',
    status:'pendente', originLabel:'Teste',
  }],
  expenses:[{
    id:'expense-account-removal', description:'Despesa teste', category:'outros', value:80,
    dueDate:'2026-12-03', competenceDate:'2026-12-03', status:'aberto', supplier:'Fornecedor teste',
  }],
  assets:[], liabilities:[], goals:[],
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(([draftKey, draftValue]) => {
    window.localStorage.setItem('surgimetrics_onboarded', 'true')
    window.sessionStorage.setItem(draftKey, draftValue)
  }, [DRAFT_KEY, JSON.stringify(draft)])
})

test('remove contas a receber e a pagar pela própria listagem', async ({ page }) => {
  await page.goto('/app/finance')
  await page.getByRole('button', { name:'A receber', exact:true }).click()

  const consultationRow = page.getByRole('row').filter({ hasText:'Paciente Teste' })
  await expect(consultationRow).toBeVisible()
  await consultationRow.getByRole('button', { name:'Cancelar', exact:true }).click()
  await expect(page.getByRole('heading', { name:'Cancelar conta a receber' })).toBeVisible()
  await page.getByRole('button', { name:'Cancelar conta', exact:true }).click()
  await expect(page.getByRole('row').filter({ hasText:'Paciente Teste' })).toHaveCount(0)

  const extraRow = page.getByRole('row').filter({ hasText:'Receita extra teste' })
  await expect(extraRow).toBeVisible()
  await extraRow.getByRole('button', { name:'Excluir', exact:true }).click()
  await expect(page.getByRole('heading', { name:'Excluir receita' })).toBeVisible()
  await page.getByRole('button', { name:'Excluir', exact:true }).last().click()
  await expect(page.getByRole('row').filter({ hasText:'Receita extra teste' })).toHaveCount(0)

  const surgeryRow = page.getByRole('row').filter({ hasText:'Paciente Cirurgia' })
  await expect(surgeryRow).toBeVisible()
  await surgeryRow.getByRole('button', { name:'Cancelar', exact:true }).click()
  await expect(page.getByRole('heading', { name:'Cancelar conta a receber' })).toBeVisible()
  await page.getByRole('button', { name:'Cancelar conta', exact:true }).click()
  await expect(page.getByRole('row').filter({ hasText:'Paciente Cirurgia' })).toHaveCount(0)

  await page.getByRole('button', { name:'A pagar', exact:true }).click()
  const surgeryCostRow = page.getByRole('row').filter({ hasText:'Fornecedor cirúrgico' })
  await expect(surgeryCostRow).toBeVisible()
  await surgeryCostRow.getByRole('button', { name:'Cancelar', exact:true }).click()
  await expect(page.getByRole('heading', { name:'Cancelar custo' })).toBeVisible()
  await page.getByRole('button', { name:'Cancelar custo', exact:true }).click()
  await expect(page.getByRole('row').filter({ hasText:'Fornecedor cirúrgico' })).toHaveCount(0)

  const expenseRow = page.getByRole('row').filter({ hasText:'Despesa teste' })
  await expect(expenseRow).toBeVisible()
  await expenseRow.getByRole('button', { name:'Excluir', exact:true }).click()
  await expect(page.getByRole('heading', { name:'Excluir conta a pagar' })).toBeVisible()
  await page.getByRole('button', { name:'Excluir', exact:true }).last().click()
  await expect(page.getByRole('row').filter({ hasText:'Despesa teste' })).toHaveCount(0)
})
