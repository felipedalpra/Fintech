import { expect, test } from '@playwright/test'

const iso = offset => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const patients = ['Operou', 'Esperando', 'Conferir'].map((name, i) => ({ id:`p${i}`, user_id:'e2e-user-id', full_name:`Paciente ${name}`, phone:'51999990000', active:true, created_at:'2026-01-01T12:00:00Z' }))
const consultations = patients.map((patient, i) => ({ id:`c${i}`, user_id:'e2e-user-id', patient:patient.full_name, patient_id:patient.id, consultation_type:'avaliacao', date:iso(-80), value:100, payment_status:'pendente', payment_method:'pix' }))
const surgeries = [{ id:'s0', user_id:'e2e-user-id', record_type:'surgery', patient:'Paciente Operou', patient_id:'p0', custom_procedure_name:'Teste', date:iso(-70), total_value:100, payment_status:'pendente', payment_method:'pix' }]
const opportunities = [{ id:'o1', user_id:'e2e-user-id', title:'X', stage:'cirurgia_feita', status:'aberto', tags:[], patient_id:'p2', created_at:'2026-01-01T12:00:00Z', stage_entered_at:'2026-01-01T12:00:00Z' }]

test('mostra conversão, lista de contato e cirurgias a conferir', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/**', route => route.fulfill({ status:200, contentType:'application/json', body:'{}' }))
  await page.route('**/rest/v1/**', route => {
    const table = new URL(route.request().url()).pathname.split('/').pop()
    const rows = route.request().method() === 'GET' ? ({ patients, consultations, surgeries, opportunities }[table] || []) : []
    return route.fulfill({ status:200, contentType:'application/json', headers:{ 'content-range':'0-0/0' }, body:JSON.stringify(rows) })
  })
  await page.goto('/app/crm-painel')
  const section = page.getByRole('region', { name:'Da consulta à cirurgia' })
  await expect(section.getByTestId('conversion-rate')).toHaveText('Pelo menos 33%')
  await expect(section.getByTestId('conversion-days')).toHaveText('10 dias')
  await expect(section.getByRole('button', { name:'WhatsApp de Paciente Esperando' })).toBeVisible()
  await expect(section.getByRole('button', { name:/^WhatsApp de/ })).toHaveCount(1)
  await expect(section.getByText('“Cirurgia realizada” no CRM', { exact:true })).toBeVisible()
  await section.getByLabel('Última consulta').selectOption('90')
  await expect(section.getByText('Ninguém nesta situação.')).toBeVisible()
  await section.getByLabel('Última consulta').selectOption('60')
  const download = page.waitForEvent('download')
  await section.getByRole('button', { name:'Baixar lista em Excel' }).click()
  expect((await download).suggestedFilename()).toMatch(/^da_consulta_a_cirurgia_/)
  await section.getByRole('button', { name:'WhatsApp de Paciente Esperando' }).click()
  await expect(page).toHaveURL(/\/app\/patients/)
  await expect(page.getByRole('heading', { name:'Paciente Esperando' })).toBeVisible()
})
