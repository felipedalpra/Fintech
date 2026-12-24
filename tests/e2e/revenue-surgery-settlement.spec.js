import { expect, test } from '@playwright/test'

const patient = { id:'a0000000-0000-4000-8000-000000000001', full_name:'Beatriz Moreira Rodrigues', active:true }
const surgeryId = 'c0000000-0000-4000-8000-000000000001'
const surgery = { id:surgeryId, patient:patient.full_name, patient_id:patient.id, custom_procedure_name:'Abdominoplastia', total_value:25000, signal_amount:0, date:'2026-12-01', competence_date:'2026-12-01', due_date:'2026-12-01', duration_minutes:180, payment_method:'pix', payment_status:'pendente', receipt_settlements:{} }
const revenue = { id:'b0000000-0000-4000-8000-000000000001', description:'PIX Beatriz Moreira Rodrigues', value:5000, category:'4.01.99', date:'2026-11-20', received_date:'2026-11-20', competence_date:'2026-11-20', due_date:'2026-11-20', status:'recebido', is_financial_import:true, patient_id:patient.id }
const json = (route, body, status = 200) => route.fulfill({ status, contentType:'application/json', headers:{ 'content-range':'0-0/0' }, body:JSON.stringify(body) })

async function mockDatabase(page, { surgeries = [surgery], reject = false } = {}) {
  const state = { surgeries:structuredClone(surgeries), revenues:[structuredClone(revenue)] }
  let sequence = 0
  await page.addInitScript(() => localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/google/calendar?action=status', route => json(route, { connected:false }))
  await page.route('**/rest/v1/**', route => {
    const request = route.request()
    const table = new URL(request.url()).pathname.split('/rest/v1/')[1]
    const stored = { surgeries:state.surgeries, extra_revenues:state.revenues, patients:[patient] }[table]
    if (request.method() === 'GET') return json(route, stored || [])
    const posted = request.postDataJSON() || {}
    const rows = Array.isArray(posted) ? posted : [posted]
    if (table === 'extra_revenues' && reject && rows.some(row => row.receipt_match)) return json(route, { code:'55000', message:'Esta cirurgia tem conciliacao bancaria' }, 400)
    if (stored) rows.forEach(row => { const saved = stored.find(item => item.id === row.id); if (saved) Object.assign(saved, row) })
    return json(route, rows.map(row => ({ ...row, id:row?.id || `generated-${sequence += 1}` })))
  })
  return state
}
const openSheet = (page, tab = 'financeiro') => page.goto(`/app/patients?patient=${patient.id}&tab=${tab}`)

for (const viewport of [{ width:1440, height:900 }, { width:390, height:844 }]) {
  test(`abate a entrada da cirurgia e desfaz (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const state = await mockDatabase(page)
    await openSheet(page, 'resumo')
    await expect(page.getByTestId(`surgery-money-${surgeryId}`)).toContainText(/Valor R\$\s25\.000,00\s*Pago R\$\s0,00\s*Falta R\$\s25\.000,00/)
    await page.screenshot({ path:test.info().outputPath('resumo.png') })

    await openSheet(page)
    const list = page.getByTestId('patient-linked-revenues')
    await list.getByRole('button', { name:'Abater de uma cirurgia' }).click()
    const option = page.getByTestId(`settle-surgery-${surgeryId}`)
    await expect(option).toContainText(/Abdominoplastia.*Depois de abater: R\$\s20\.000,00/)
    await page.screenshot({ path:test.info().outputPath('escolha.png') })
    await option.getByRole('button', { name:'Abater' }).click()
    await expect(list).toContainText('Abatido da cirurgia. Conta uma vez só.')
    await expect.poll(() => state.revenues[0].receipt_match).toEqual({ status:'same', sourceType:'surgery', sourceId:surgeryId, createdReceipt:true })

    await expect.poll(() => state.surgeries[0].payment_method).toContain('pagamentos:')
    await openSheet(page)
    await expect(page.getByTestId(`surgery-money-${surgeryId}`)).toContainText(/Pago R\$\s5\.000,00\s*Falta R\$\s20\.000,00/)
    await list.scrollIntoViewIfNeeded()
    await page.screenshot({ path:test.info().outputPath('abatido.png') })
    await list.getByRole('button', { name:'Desfazer abatimento' }).click()
    await expect(page.getByTestId(`surgery-money-${surgeryId}`)).toContainText(/Falta R\$\s25\.000,00/)
    await expect.poll(() => state.revenues[0].receipt_match).toBeNull()
    await expect.poll(() => state.surgeries[0]).toMatchObject({ payment_method:'pix', payment_status:'pendente', receipt_settlements:{} })
  })
}

test('recusa do banco não deixa a cirurgia abatida', async ({ page }) => {
  const state = await mockDatabase(page, { reject:true })
  await openSheet(page)
  await page.getByRole('button', { name:'Abater de uma cirurgia' }).click()
  await page.getByTestId(`settle-surgery-${surgeryId}`).getByRole('button', { name:'Abater' }).click()
  await expect(page.getByRole('alert').filter({ hasText:'Nada foi alterado' })).toBeVisible()
  expect(state.surgeries[0].receipt_settlements).toEqual({})
  await expect(page.getByTestId(`surgery-money-${surgeryId}`)).toContainText(/Falta R\$\s25\.000,00/)
})

test('pagamentos sem cirurgia levam ao cadastro com a paciente', async ({ page }) => {
  await mockDatabase(page, { surgeries:[] })
  await openSheet(page)
  const notice = page.getByTestId('patient-missing-surgery')
  await expect(notice).toContainText('nenhuma cirurgia registrada')
  await page.screenshot({ path:test.info().outputPath('sem-cirurgia.png') })
  await notice.getByRole('button', { name:'Registrar cirurgia', exact:true }).click()
  await expect(page).toHaveURL(/\/app\/sales/)
  await expect(page.getByRole('button', { name:'Salvar cirurgia' })).toBeEnabled()
  await expect(page.getByLabel('Identificador interno (opcional)')).toHaveValue(patient.full_name)
})

for (const viewport of [{ width:1440, height:900 }, { width:390, height:844 }]) {
  test(`ajuda explica o que acontece ao registrar a cirurgia (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await mockDatabase(page, { surgeries:[] })
    await openSheet(page)
    await page.getByRole('button', { name:'Como funciona registrar cirurgia' }).click()
    const help = page.getByTestId('surgery-registration-help')
    await expect(help).toContainText(/R\$\s5\.000,00 já recebidos não entram sozinhos/)
    await expect(help).toContainText('Abater de uma cirurgia')
    await page.screenshot({ path:test.info().outputPath('ajuda.png') })
    await help.getByRole('button', { name:'Entendi' }).click()
    await expect(help).toBeHidden()
    await expect(page.getByTestId('patient-missing-surgery')).toBeVisible()
  })
}

test('cirurgia abatida aceita mudar o local sem perder o pagamento', async ({ page }) => {
  const state = await mockDatabase(page)
  await openSheet(page)
  await page.getByRole('button', { name:'Abater de uma cirurgia' }).click()
  await page.getByTestId(`settle-surgery-${surgeryId}`).getByRole('button', { name:'Abater' }).click()
  await expect.poll(() => state.surgeries[0].payment_method).toContain('pagamentos:')
  const paid = structuredClone(state.surgeries[0].receipt_settlements)
  await page.goto('/app/sales')
  await page.getByRole('button', { name:/^Editar/ }).first().click()
  await page.getByLabel('Local/hospital').fill('Hospital Teste')
  await page.getByRole('button', { name:'Salvar cirurgia' }).click()
  await expect.poll(() => state.surgeries[0].location_detail).toBe('Hospital Teste')
  expect(state.surgeries[0].receipt_settlements).toEqual(paid)
})

for (const allowed of [true, false]) {
  test(`perfil Equipe ${allowed ? 'liberado abate' : 'sem liberação não abate'}`, async ({ page }) => {
    const state = await mockDatabase(page)
    await page.addInitScript(value => {
      localStorage.setItem('surgimetrics_e2e_role', 'equipe')
      localStorage.setItem('surgimetrics_e2e_settle_revenues', String(value))
    }, allowed)
    await openSheet(page)
    await expect(page.getByTestId('patient-linked-revenues')).toContainText('PIX Beatriz')
    const settle = page.getByRole('button', { name:'Abater de uma cirurgia' })
    if (!allowed) return expect(settle).toHaveCount(0)
    await settle.click()
    await page.getByTestId(`settle-surgery-${surgeryId}`).getByRole('button', { name:'Abater' }).click()
    await expect.poll(() => state.revenues[0].receipt_match?.createdReceipt).toBe(true)
    await expect.poll(() => state.surgeries[0].payment_method).toContain('pagamentos:')
  })

  test(`ajuda para o perfil Equipe ${allowed ? 'liberado' : 'sem liberação'}`, async ({ page }) => {
    await mockDatabase(page, { surgeries:[] })
    await page.addInitScript(value => {
      localStorage.setItem('surgimetrics_e2e_role', 'equipe')
      localStorage.setItem('surgimetrics_e2e_settle_revenues', String(value))
    }, allowed)
    await openSheet(page)
    await page.getByRole('button', { name:'Como funciona registrar cirurgia' }).click()
    await expect(page.getByTestId('surgery-registration-help')).toContainText(allowed ? 'Volte aqui e abata o pagamento' : 'Peça para a gestão abater o pagamento')
  })
}
