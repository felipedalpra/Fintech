import { expect, test } from '@playwright/test'

const A = '50000000-0000-4000-8000-000000000001'
const B = '50000000-0000-4000-8000-000000000002'
const patients = [
  { id:A, user_id:'e2e-user-id', full_name:'Paciente Um', phone:'51999990001', active:true, created_at:'2026-01-01T12:00:00Z' },
  { id:B, user_id:'e2e-user-id', full_name:'Paciente Dois', phone:'51999990002', active:true, created_at:'2026-01-02T12:00:00Z' },
]
const surgeries = [{ id:'s1', user_id:'e2e-user-id', record_type:'surgery', patient:'Paciente Um', patient_id:A, custom_procedure_name:'Teste', date:'2026-02-01', total_value:12345, payment_status:'pendente', payment_method:'pix' }]
const opportunity = { id:'o1', user_id:'e2e-user-id', title:'Rinoplastia', stage:'consultado', status:'aberto', value:100, source:'auto', tags:[], stage_entered_at:'2026-01-05T12:00:00Z', created_at:'2026-01-05T12:00:00Z', patient_id:B, contact_id:null, suggestion_status:'none', patients:{ full_name:'Paciente Dois', phone:'51999990002' } }

async function open(page, path, { role = 'admin', origins = [], failSave = false, failRead = false } = {}) {
  const state = { origins:[...origins], calls:[], patches:[], failSave }
  await page.addInitScript(value => { localStorage.setItem('surgimetrics_onboarded', 'true'); localStorage.setItem('surgimetrics_e2e_role', value) }, role)
  await page.route('**/api/**', route => route.fulfill({ status:200, contentType:'application/json', body:'{}' }))
  await page.route('**/rest/v1/**', route => {
    const request = route.request()
    const url = new URL(request.url())
    const table = url.pathname.split('/').pop()
    const reply = (body, status = 200) => route.fulfill({ status, contentType:'application/json', headers:{ 'content-range':'0-0/0' }, body:JSON.stringify(body) })
    if (table === 'save_patient_origin') {
      const args = request.postDataJSON()
      state.calls.push(args)
      if (state.failSave) return reply({ message:'falhou' }, 500)
      const row = { patient_id:args.p_patient, contact_id:args.p_contact, source:args.p_source, source_detail:args.p_source_detail, channel:args.p_channel, referred_by_patient_id:args.p_referred_by_patient, referred_by_name:args.p_referred_by_name, followed_for:args.p_followed_for }
      state.origins = [...state.origins.filter(item => item.patient_id !== row.patient_id || item.contact_id !== row.contact_id), row]
      return reply(row)
    }
    if (table === 'create_manual_lead') return reply({ ...opportunity, id:'o2', patient_id:null, contact_id:'c1', source:request.postDataJSON().p_source })
    if (table === 'save_patient_with_clinical_profile') {
      const { p_patient, p_clinical } = request.postDataJSON()
      return reply({ patient:{ ...p_patient, id:'novo', active:true }, clinical_profile:p_clinical && { ...p_clinical, patient_id:'novo' } })
    }
    if (table === 'opportunities' && request.method() === 'PATCH') { state.patches.push(request.postDataJSON()); return reply([opportunity]) }
    if (request.method() !== 'GET') return reply([])
    if (table === 'patient_origins') {
      if (failRead) return reply({ message:'sem tabela', code:'42P01' }, 404)
      const id = url.searchParams.get('patient_id')?.replace('eq.', '')
      return reply(id ? state.origins.filter(item => item.patient_id === id) : state.origins)
    }
    return reply({ patients, surgeries, opportunities:[opportunity] }[table] || [])
  })
  await page.goto(path)
  return state
}
const card = page => page.getByTestId('patient-origin')

test('ficha do paciente: cada resposta é gravada e quem indicou pode ser um paciente', async ({ page }) => {
  const state = await open(page, `/app/patients?patient=${A}&tab=pessoal`)
  await card(page).getByLabel('Como conheceu').selectOption('indicacao')
  await expect(card(page).getByRole('status')).toHaveText('Salvo')
  await card(page).getByLabel('Quem indicou').fill('Paciente Dois')
  await expect.poll(() => state.calls.at(-1)).toMatchObject({ p_patient:A, p_source:'indicacao', p_referred_by_patient:B })
  await card(page).getByLabel('Como conheceu').selectOption('instagram')
  await expect(card(page).getByLabel('Quem indicou')).toHaveCount(0)
  await card(page).getByLabel('Há quanto tempo segue').selectOption('6_12m')
  await expect.poll(() => state.calls.at(-1)).toMatchObject({ p_source:'instagram', p_followed_for:'6_12m', p_referred_by_patient:null, p_referred_by_name:null })
})

test('falha ao gravar avisa e deixa tentar de novo', async ({ page }) => {
  const state = await open(page, `/app/patients?patient=${A}&tab=pessoal`, { failSave:true })
  await card(page).getByLabel('Como conheceu').selectOption('google')
  await expect(card(page).getByRole('status')).toContainText('Não foi gravado')
  state.failSave = false
  await card(page).getByRole('button', { name:'Tentar de novo' }).click()
  await expect(card(page).getByRole('status')).toHaveText('Salvo')
  expect(state.origins).toHaveLength(1)
})

for (const [path, button] of [['/app/sales', /Nova cirurgia/i], ['/app/consultations', /Nova consulta/i]]) {
  test(`${path}: pergunta só para quem ainda não tem origem`, async ({ page }) => {
    const state = await open(page, path, { role:'equipe', origins:[{ patient_id:B, source:'google' }] })
    await page.getByRole('button', { name:button }).first().click()
    const select = page.locator('select').filter({ has:page.locator('option', { hasText:'Selecionar paciente cadastrado' }) })
    await select.selectOption(A)
    await card(page).getByLabel('Como conheceu').selectOption('site')
    await expect.poll(() => state.calls.at(-1)).toMatchObject({ p_patient:A, p_source:'site' })
    await select.selectOption(B)
    await expect(card(page)).toHaveCount(0)
    await expect(page.getByLabel('Indicado por (opcional)')).toHaveCount(0)
  })
}

test('sem conseguir ler a origem, a cirurgia segue normal e nada é perguntado', async ({ page }) => {
  await open(page, '/app/sales', { failRead:true })
  await page.getByRole('button', { name:/Nova cirurgia/i }).first().click()
  await page.locator('select').filter({ has:page.locator('option', { hasText:'Selecionar paciente cadastrado' }) }).selectOption(A)
  await expect(page.getByRole('button', { name:'Salvar cirurgia' })).toBeEnabled()
  await expect(card(page)).toHaveCount(0)
})

test('lead novo grava origem e detalhes sem trocar a que já existe', async ({ page }) => {
  const state = await open(page, '/app/funnel')
  await page.getByRole('button', { name:'Nova oportunidade', exact:true }).click()
  await page.getByPlaceholder('Nome do lead').fill('Lead Teste')
  await page.getByLabel('Como conheceu').selectOption('indicacao')
  await page.getByLabel('Quem indicou').fill('Dr. Externo')
  await page.getByRole('button', { name:'Criar lead' }).click()
  await expect.poll(() => state.calls.at(-1)).toMatchObject({ p_contact:'c1', p_patient:null, p_source:'indicacao', p_referred_by_name:'Dr. Externo', p_only_missing:true })
  await expect(page.getByRole('heading', { name:'Novo lead' })).toHaveCount(0)
})

test('paciente novo já grava a origem respondida no cadastro', async ({ page }) => {
  const state = await open(page, '/app/patients')
  await page.getByRole('button', { name:'+ Novo paciente' }).click()
  await page.getByLabel(/Nome completo/).fill('Paciente Novo')
  await page.getByRole('button', { name:/Contato$/ }).click()
  await page.getByLabel('Como conheceu').selectOption('instagram')
  await page.getByLabel('Há quanto tempo segue').selectOption('mais_2a')
  await page.getByRole('button', { name:/Revisão$/ }).click()
  await page.getByRole('button', { name:'Salvar paciente' }).click()
  await expect.poll(() => state.calls.at(-1)).toMatchObject({ p_patient:'novo', p_source:'instagram', p_followed_for:'mais_2a' })
})

test('salvar a oportunidade depois de responder não devolve a origem antiga', async ({ page }) => {
  const state = await open(page, '/app/funnel')
  await page.getByText('Paciente Dois').first().click()
  await card(page).getByLabel('Como conheceu').selectOption('google')
  await page.getByRole('button', { name:'Salvar', exact:true }).click()
  await expect.poll(() => state.patches.at(-1)?.source).toBe('Google')
})

test('gestão vê receita e completa quem está sem origem', async ({ page }) => {
  const state = await open(page, '/app/crm-painel', { role:'gestao', origins:[{ patient_id:A, source:'indicacao', referred_by_patient_id:B }] })
  await page.getByRole('button', { name:'Tudo', exact:true }).click()
  const section = page.getByRole('region', { name:'Origem dos pacientes' })
  await expect(section.getByRole('row', { name:/^Indicação/ })).toContainText(/1\s*1100%R\$\s*12\.345|10.*12\.345/)
  await expect(section.getByRole('row', { name:/^Paciente Dois/ })).toBeVisible()
  await expect(section.getByText('1 de 2')).toBeVisible()
  await section.getByRole('button', { name:'Completar origens' }).click()
  await page.getByRole('button', { name:/^Paciente Dois/ }).click()
  await card(page).getByLabel('Como conheceu').selectOption('google')
  await expect(page.getByText('Origem registrada')).toBeVisible()
  expect(state.calls.at(-1)).toMatchObject({ p_patient:B, p_source:'google' })
})

test('equipe vê e baixa os indicadores sem receita', async ({ page }) => {
  await open(page, '/app/patient-origins', { role:'equipe', origins:[{ patient_id:A, source:'indicacao', referred_by_name:'Dr. Externo' }] })
  await page.getByRole('button', { name:'Tudo', exact:true }).click()
  const section = page.getByRole('region', { name:'Origem dos pacientes' })
  await expect(section.getByRole('row', { name:/^Dr\. Externo/ })).toBeVisible()
  await expect(section.getByText(/Receita|R\$/)).toHaveCount(0)
  const download = page.waitForEvent('download')
  await section.getByRole('button', { name:'Baixar lista em Excel' }).click()
  expect((await download).suggestedFilename()).toMatch(/^origem_dos_pacientes_.*\.xlsx$/)
})
