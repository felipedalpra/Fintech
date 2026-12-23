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

test('Editar na lista Pendente da ficha do paciente abre a cirurgia direto no Financeiro', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/google/calendar?action=status', route => route.fulfill({ json:{ configured:false, connected:false } }))
  await page.route('**/rest/v1/**', route => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ status:200, contentType:'application/json', headers:{ 'content-range':'0-0/0' }, body:'[]' })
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
      const posted = route.request().postDataJSON()
      const rows = Array.isArray(posted) ? posted : [posted]
      return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(rows.map(row => ({ id:row.id }))) })
    }
    return route.fulfill({ status:200, contentType:'application/json', headers:{ 'content-range':'0-0/1' }, body:JSON.stringify([openSurgeryRow]) })
  })

  await page.goto('/app/patients')
  await page.getByText('Ana Teste').first().click()
  await page.getByRole('main').getByRole('button', { name:'Financeiro' }).click()

  const pendingRow = page.getByText('Vencimento 10/10/2026').locator('../..')
  await expect(pendingRow).toBeVisible()
  await pendingRow.getByRole('button', { name:'Editar' }).click()

  await expect(page).toHaveURL(/\/app\/finance/)
  await expect(page.getByRole('heading', { name:'Editar cirurgia' })).toBeVisible()
  await expect(page.getByLabel('Paciente', { exact:true })).toHaveValue('Ana Teste')
  await expect(page.url()).not.toContain('editSource')
})
