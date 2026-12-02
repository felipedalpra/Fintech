import { expect, test } from '@playwright/test'
import { encodePaymentMethod } from '../../src/lib/paymentMethodCodec.js'

const twoInstallments = encodePaymentMethod({ payments:[
  { date:'2026-10-10', amount:4000, method:'pix' },
  { date:'2026-11-10', amount:6000, method:'boleto' },
] })

const openSurgeryRow = {
  id:'surgery-1', patient:'Ana Teste', patient_id:'patient-1', total_value:10000,
  date:'2026-10-01', competence_date:'2026-10-01', payment_method:twoInstallments, payment_status:'pendente',
}

test('dar baixa pela ficha do paciente persiste e propaga para Contas a Receber em Finance.jsx', async ({ page }) => {
  let paid = false

  await page.addInitScript(() => localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/google/calendar?action=status', route => route.fulfill({ json:{ configured:false, connected:false } }))
  await page.route('**/rest/v1/**', route => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ status:200, contentType:'application/json', headers:{ 'content-range':'0-0/0' }, body:'[]' })
    // Echo de volta as linhas enviadas (com id) pra satisfazer os read-backs de blindagem
    // (surgeries, financial_entries, financial_installments) sem precisar mockar cada tabela.
    const posted = request.postDataJSON()
    const rows = (Array.isArray(posted) ? posted : [posted]).map(row => ({ ...row, id:row?.id || `generated-${Math.random().toString(36).slice(2)}` }))
    return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(rows) })
  })
  await page.route('**/rest/v1/patients*', route => route.fulfill({
    status:200, contentType:'application/json',
    body:JSON.stringify([{ id:'patient-1', full_name:'Ana Teste', active:true }]),
  }))
  await page.route('**/rest/v1/surgeries*', route => {
    if (route.request().method() !== 'GET') {
      paid = true
      const posted = route.request().postDataJSON()
      const rows = Array.isArray(posted) ? posted : [posted]
      return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(rows.map(row => ({ id:row.id }))) })
    }
    const row = paid
      ? { ...openSurgeryRow, receipt_settlements:{ '1':{ receivedDate:'2026-12-02', amount:4000, method:'pix' } } }
      : openSurgeryRow
    return route.fulfill({ status:200, contentType:'application/json', headers:{ 'content-range':'0-0/1' }, body:JSON.stringify([row]) })
  })

  await page.goto('/app/patients')
  await page.getByText('Ana Teste').first().click()
  await page.getByRole('main').getByRole('button', { name:'Financeiro' }).click()

  await expect(page.getByText('Nenhum pagamento registrado ainda.')).toBeVisible()
  await expect(page.getByText('Vencimento 10/10/2026')).toBeVisible()

  await page.getByRole('button', { name:'Marcar como pago' }).first().click()
  await page.getByLabel('Forma de pagamento').selectOption('pix')
  await page.getByRole('button', { name:'Confirmar recebimento' }).click()

  await expect(page.getByText('Vencimento 10/10/2026')).toHaveCount(0)

  // espera o autosave (debounce de 800ms) confirmar antes de navegar com reload completo
  await expect(page.getByText(/Salvo \d{2}:\d{2}|Sincronizado/)).toBeVisible({ timeout:10_000 })

  await page.goto('/app/finance')
  await page.getByRole('button', { name:'Este ano', exact:true }).click()
  await page.getByRole('button', { name:'A receber', exact:true }).click()
  await expect(page.getByRole('cell', { name:'10/10/2026', exact:true })).toHaveCount(0)
  await expect(page.getByRole('cell', { name:'10/11/2026', exact:true })).toBeVisible()
})
