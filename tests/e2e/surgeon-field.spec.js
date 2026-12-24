import { expect, test } from '@playwright/test'

const DR = 'Dra. Clínica E2E'
const patients = [{ id:'50000000-0000-4000-8000-000000000001', user_id:'e2e-user-id', full_name:'Paciente Teste', active:true, medical_alert:false }]
const surgeries = [
  { id:'s-antiga', user_id:'e2e-user-id', record_type:'surgery', patient:'Cirurgia Antiga', surgeon:'Nome Antigo', custom_procedure_name:'Combinado', date:'2026-12-01', total_value:100, payment_status:'pendente', payment_method:'pix' },
  { id:'s-vazia', user_id:'e2e-user-id', record_type:'surgery', patient:'Cirurgia Vazia', surgeon:null, custom_procedure_name:'Combinado', date:'2026-12-01', total_value:100, payment_status:'pendente', payment_method:'pix' },
]

async function open(page, path, storage = {}) {
  const writes = []
  await page.addInitScript(values => {
    localStorage.setItem('surgimetrics_onboarded', 'true')
    Object.entries(values).forEach(([key, value]) => localStorage.setItem(key, value))
  }, storage)
  await page.route('**/api/**', route => route.fulfill({ status:200, contentType:'application/json', body:'{}' }))
  await page.route('**/rest/v1/**', route => {
    const request = route.request()
    const table = new URL(request.url()).pathname.split('/').pop()
    if (request.method() === 'POST' && ['surgeries', 'consultations'].includes(table)) writes.push({ table, rows:[request.postDataJSON()].flat() })
    const rows = request.method() === 'GET' ? ({ patients, surgeries }[table] || []) : []
    return route.fulfill({ status:200, contentType:'application/json', headers:{ 'content-range':'0-0/0' }, body:JSON.stringify(rows) })
  })
  await page.goto(path)
  const saved = (table, match) => writes.filter(item => item.table === table).flatMap(item => item.rows).filter(match).at(-1)
  return { saved }
}
// O último é o do formulário: a lista tem um filtro com o mesmo nome.
const field = page => page.getByLabel('Cirurgião', { exact:true }).last()

for (const role of ['admin', 'gestao', 'equipe']) {
  test(`cirurgia nova já vem com o cirurgião da clínica (${role})`, async ({ page }) => {
    const { saved } = await open(page, '/app/sales', { surgimetrics_e2e_role:role })
    await page.getByRole('button', { name:/Nova cirurgia/i }).first().click()
    await expect(field(page)).toHaveValue(DR)
    await page.getByLabel(/Identificador interno/).fill('Cirurgia Nova')
    await page.getByLabel('Procedimento', { exact:true }).last().selectOption({ label:'Outro / combinado (digitar)' })
    await page.getByLabel(/Nome do procedimento/).fill('Combinado')
    await page.getByRole('button', { name:'Salvar cirurgia' }).click()
    await expect.poll(() => saved('surgeries', item => item.patient === 'Cirurgia Nova')?.surgeon).toBe(DR)
  })
}

test('nome antigo e campo vazio não são trocados ao editar; dá para digitar outro', async ({ page }) => {
  const { saved } = await open(page, '/app/sales')
  const edit = name => page.getByRole('row').filter({ hasText:name }).getByRole('button', { name:/Editar/ }).click()
  await edit('Cirurgia Vazia')
  await expect(field(page)).toHaveValue('')
  await page.getByRole('button', { name:'Salvar cirurgia' }).click()
  await edit('Cirurgia Antiga')
  await expect(field(page)).toHaveValue('Nome Antigo')
  await field(page).selectOption({ label:'Outro cirurgião (digitar)' })
  await page.getByLabel('Nome do cirurgião').fill('Dr. Convidado')
  await page.getByRole('button', { name:'Salvar cirurgia' }).click()
  await expect.poll(() => saved('surgeries', item => item.id === 's-antiga' || item.patient === 'Cirurgia Antiga')?.surgeon).toBe('Dr. Convidado')
  expect(saved('surgeries', item => item.patient === 'Cirurgia Vazia').surgeon).toBeNull()
})

test('consulta nova grava o cirurgião', async ({ page }) => {
  const { saved } = await open(page, '/app/consultations')
  await page.getByRole('button', { name:/Nova consulta/i }).first().click()
  await expect(field(page)).toHaveValue(DR)
  await page.getByLabel(/Identificador interno/).fill('Consulta Nova')
  await page.getByRole('button', { name:'Salvar consulta' }).click()
  await expect.poll(() => saved('consultations', item => item.patient === 'Consulta Nova')?.surgeon).toBe(DR)
})

test('sem cirurgião cadastrado, o campo continua livre', async ({ page }) => {
  await open(page, '/app/sales', { surgimetrics_e2e_surgeon:'' })
  await page.getByRole('button', { name:/Nova cirurgia/i }).first().click()
  await field(page).fill('Dr. Digitado')
  await expect(field(page)).toHaveValue('Dr. Digitado')
})
