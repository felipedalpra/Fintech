import { expect, test } from '@playwright/test'

test('abre a agenda do dia sem duplicar no conteúdo os módulos do menu lateral', async ({ page }) => {
  let releaseRecordMetadata
  const recordMetadataGate = new Promise(resolve => { releaseRecordMetadata = resolve })
  await page.setViewportSize({ width:390, height:844 })
  await page.addInitScript(() => {
    const local = new Date()
    const date = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`
    window.sessionStorage.setItem('surgimetrics_workspace_draft_e2e-user-id', JSON.stringify({
      consultations:[{
        id:'consultation-agenda',
        patient:'Ana Agenda',
        patientId:'patient-agenda',
        date,
        startTime:'09:30',
        durationMinutes:45,
        consultationType:'avaliacao',
        paymentStatus:'pendente',
      }],
    }))
    window.localStorage.setItem('surgimetrics_onboarded', 'true')
  })
  await page.route('**/api/secure-profile?action=get', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ profile:{ doctor:{ fullName:'Dra. Clínica E2E', registrationId:'CRM-E2E 0001' } } }) }))
  await page.route('**/rest/v1/rpc/sync_clinical_professional_identity*', route => route.fulfill({ status:200, contentType:'application/json', body:'true' }))
  await page.route('**/rest/v1/patients*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify([{ id:'patient-agenda', full_name:'Ana Agenda', date_of_birth:'1990-04-10', phone:'11999990000', active:true }]) }))
  await page.route('**/rest/v1/patient_clinical_profiles*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ patient_id:'patient-agenda', user_id:'e2e-user-id', allergies:'Dipirona', consent_signed:false }) }))
  await page.route('**/rest/v1/rpc/log_clinical_record_access*', route => route.fulfill({ status:200, contentType:'application/json', body:'true' }))
  let encounterVersion = 0
  let encounterDraft = { activeTool:'summary' }
  const encounterPayload = () => ({
    id:'encounter-agenda',
    user_id:'e2e-user-id',
    patient_id:'patient-agenda',
    source_type:'consultation',
    source_id:'consultation-agenda',
    status:'active',
    draft:encounterDraft,
    version:encounterVersion,
    started_at:'2026-11-30T12:00:00Z',
    last_saved_at:'2026-11-30T12:00:00Z',
  })
  await page.route('**/rest/v1/rpc/start_or_resume_clinical_encounter*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify({ encounter:encounterPayload(), resumed:false }),
  }))
  await page.route('**/rest/v1/rpc/save_clinical_encounter*', async route => {
    const payload = await route.request().postDataJSON()
    const patch = payload.p_patch || {}
    const previousToolDrafts = encounterDraft.toolDrafts || {}
    encounterDraft = { ...encounterDraft, ...patch }
    if (patch.toolDrafts) encounterDraft.toolDrafts = { ...previousToolDrafts, ...patch.toolDrafts }
    encounterVersion += 1
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(encounterPayload()) })
  })
  await page.route('**/rest/v1/rpc/finalize_clinical_encounter*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ ...encounterPayload(), status:'finalized', finalized_at:'2026-11-30T15:00:00Z' }) }))
  await page.route('**/rest/v1/rpc/list_clinical_encounter_links*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/rpc/list_clinical_workspace_record_metadata*', async route => {
    await recordMetadataGate
    await route.fulfill({ status:200, contentType:'application/json', body:'[]' })
  })
  await page.route('**/rest/v1/medical_records*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/medical_record_addenda*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/clinical_documents*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/clinical_protocols*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify([{ id:'protocol-consultation', user_id:'e2e-user-id', created_at:'2026-11-30T12:00:00Z' }]) }))
  await page.route('**/rest/v1/clinical_protocol_versions*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify([{ id:'protocol-version-consultation', protocol_id:'protocol-consultation', user_id:'e2e-user-id', version_number:1, name:'Modelo vitamina D', procedure_name:'Consulta clínica', description:'Modelo sintético para teste', indication:'Avaliação nutricional', objectives:'Acompanhar evolução', planned_treatment:'Revisar em consulta', guidance:'Revisar antes de emitir', anamnesis_prompts:[], exam_kit:[], medication_favorites:[{ medication:'Vitamina D', presentation:'500 mg', quantity:'1 caixa', directions:'Tomar uma vez ao dia.' }], photo_requirements:[], return_schedule:[] }]) }))
  await page.route('**/rest/v1/clinical_protocol_status_events*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify([{ id:'protocol-status-consultation', protocol_id:'protocol-consultation', user_id:'e2e-user-id', status:'active', recorded_at:'2026-11-30T12:00:00Z' }]) }))
  for (const table of ['clinical_anamneses', 'clinical_intake_requests', 'clinical_intake_submissions', 'clinical_document_signatures', 'clinical_assets', 'clinical_treatment_plans', 'clinical_treatment_plan_versions', 'clinical_treatment_plan_status_events', 'clinical_treatment_sessions', 'clinical_treatment_session_events', 'clinical_encounters']) {
    await page.route(`**/rest/v1/${table}*`, route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  }

  await page.goto('/app/clinical-records')
  await expect(page.getByTestId('clinical-day-agenda')).toBeVisible({ timeout:10000 })
  await page.getByRole('tab', { name:'Semana', exact:true }).click()
  await expect(page.getByRole('grid', { name:'Agenda semanal' })).toBeVisible()
  await expect(page.locator('.clinical-week-day')).toHaveCount(7)
  await page.getByRole('tab', { name:'Dia', exact:true }).click()
  await page.getByRole('button', { name:'Cirurgias', exact:true }).click()
  await expect(page.getByText('Nenhum atendimento nesta visualização')).toBeVisible()
  await page.getByRole('button', { name:'Todos', exact:true }).click()
  const pulse = page.getByRole('region', { name:'Pulso clínico' })
  await expect(pulse.getByText('Atualizando a visão clínica…')).toBeVisible()
  await expect(pulse.locator('.clinical-insight-grid strong').first()).toHaveText('—')
  await expect(page.getByRole('navigation', { name:'Módulos clínicos' })).toHaveCount(0)
  await page.goto('/app/clinical-patients')
  await expect(page).toHaveURL(/\/app\/clinical-patients$/)
  await expect(page.getByTestId('clinical-patients-view')).toBeVisible({ timeout:10000 })
  await expect(page.getByTestId('clinical-patients-view').getByText('Atualizando…', { exact:true })).toHaveText('Atualizando…')
  releaseRecordMetadata()
  await expect(page.getByText('Atualizando…', { exact:true })).toHaveCount(0)
  await page.goto('/app/clinical-records')
  await expect(page).toHaveURL(/\/app\/clinical-records$/)
  await expect(page.getByRole('button', { name:/09:30.*Ana Agenda.*Avaliação/ })).toBeVisible({ timeout:10000 })
  await page.getByRole('button', { name:/09:30.*Ana Agenda.*Avaliação/ }).click()

  await expect(page.getByRole('heading', { name:'Ana Agenda' })).toBeVisible()
  await expect(page.getByText('Alergias: Dipirona')).toBeVisible()
  await page.getByRole('button', { name:'Iniciar atendimento', exact:true }).click()
  await expect(page.getByTestId('clinical-consultation-workspace')).toBeVisible()
  await expect(page.getByTestId('clinical-consultation-workspace')).toHaveAttribute('data-immersive', 'true')
  await expect.poll(() => page.getByTestId('clinical-consultation-workspace').evaluate(element => getComputedStyle(element).position)).toBe('fixed')
  await expect(page.locator('body')).toHaveAttribute('data-clinical-consultation', 'true')
  await expect(page.getByRole('button', { name:'Ocultar histórico', exact:true })).toBeVisible()
  if (process.env.CLINICAL_VISUAL_AUDIT === '1') await page.screenshot({ path:'/tmp/clinical-immersive.png', fullPage:false })
  await expect(page.getByRole('button', { name:'Prescrição', exact:true })).toBeVisible()
  await page.getByRole('tab', { name:'Protocolos', exact:true }).click()
  await expect(page.getByText('Modelo vitamina D')).toBeVisible()
  await page.getByRole('button', { name:'Prescrição', exact:true }).click()
  await page.getByRole('tab', { name:'Modelos', exact:true }).click()
  await expect(page.getByRole('button', { name:'Usar no editor', exact:true })).toBeVisible()
  await page.getByRole('button', { name:'Usar no editor', exact:true }).click()
  await expect(page.getByLabel('Medicamento 1 *')).toHaveValue('Vitamina D')
  await page.getByRole('tab', { name:'Histórico', exact:true }).click()
  await expect(page.locator('.clinical-tool-group__label')).toHaveText(['Consulta', 'Conduta', 'Avaliação', 'Cirurgia', 'Documentos'])
  await expect(page.locator('.clinical-consultation-history')).toContainText('Histórico rápido')
  const historyToggle = page.locator('.clinical-history-toggle')
  await expect(historyToggle).toHaveAttribute('aria-expanded', 'true')
  await historyToggle.scrollIntoViewIfNeeded()
  await historyToggle.click()
  await expect(historyToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.clinical-consultation-history__content')).toBeHidden()
  await historyToggle.click()
  await expect(page.locator('.clinical-consultation-history__content')).toBeVisible()
  await page.getByRole('button', { name:'Avaliação corporal', exact:true }).click()
  await expect(page.getByTestId('clinical-draft-tool-body')).toBeVisible()
  await page.getByRole('tab', { name:'Modelos', exact:true }).click()
  await expect(page.getByRole('button', { name:'Usar no editor', exact:true })).toBeVisible()
  await page.getByRole('button', { name:'Usar no editor', exact:true }).click()
  await expect(page.getByRole('textbox', { name:'Observações clínicas', exact:true })).toContainText('Revisar antes de emitir')
  await page.getByLabel('Peso (kg)').fill('68.4')
  await page.getByLabel('Altura (cm)').fill('165')
  await expect(page.getByTestId('clinical-draft-tool-body')).toContainText('25.1')
  await expect(page.getByTestId('clinical-draft-tool-body')).toContainText('Salvo no servidor', { timeout:10000 })
  await expect.poll(() => encounterDraft.toolDrafts?.body?.height).toBe('165')
  await page.getByRole('button', { name:'Plano alimentar', exact:true }).click()
  const nutritionToolbar = page.getByRole('toolbar', { name:'Formatação de Plano alimentar' })
  await expect(nutritionToolbar).toBeVisible()
  await expect(nutritionToolbar.getByRole('button', { name:'Negrito' })).toBeVisible()
  await page.getByRole('textbox', { name:'Plano alimentar', exact:true }).fill('Refeições fracionadas')
  await expect(page.getByTestId('clinical-draft-tool-nutrition')).toContainText('Salvo no servidor', { timeout:10000 })
  await expect.poll(() => encounterDraft.toolDrafts?.nutrition?.meals).toBe('Refeições fracionadas')
  expect(encounterDraft.toolDrafts).toMatchObject({ body:{ weight:'68.4', height:'165' }, nutrition:{ meals:'Refeições fracionadas' } })
  await page.getByRole('button', { name:'Evolução clínica', exact:true }).click()
  await expect(page.getByTestId('medical-record')).toBeVisible()
  await page.getByRole('button', { name:'Revisar e finalizar', exact:true }).click()
  await expect(page.getByRole('heading', { name:'Revise antes de finalizar' })).toBeVisible()
  await page.getByRole('button', { name:'Finalizar atendimento', exact:true }).click()
  await expect(page.getByRole('heading', { name:'Registros preservados e prontos para entrega' })).toBeVisible()
  await expect(page.getByRole('button', { name:'Abrir Central de Documentos', exact:true })).toBeVisible()
  await page.getByRole('button', { name:'Voltar para a clínica', exact:true }).click()
  await expect(page.getByRole('navigation', { name:'Ficha clínica do paciente' })).toBeVisible()
  await page.getByRole('button', { name:'Resumo', exact:true }).click()
  await expect(page.getByTestId('clinical-patient-summary')).toBeVisible()
  await page.getByRole('navigation', { name:'Ficha clínica do paciente' }).getByRole('button', { name:'Linha do tempo', exact:true }).click()
  await expect(page.getByTestId('clinical-patient-timeline')).toBeVisible()
  await expect(page.getByRole('navigation', { name:'Ficha clínica do paciente' })).toContainText('Exames e receitas')
  await page.getByRole('navigation', { name:'Ficha clínica do paciente' }).getByRole('button', { name:'Exames e receitas', exact:true }).click()
  await expect(page.getByText('Nenhum documento emitido')).toBeVisible()
})

test('centraliza atendimentos, permite filtrar status e abre o fluxo de novo atendimento', async ({ page }) => {
  await page.route('**/api/secure-profile?action=get', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify({ profile:{ doctor:{ fullName:'Dra. Central E2E', registrationId:'CRM-E2E 0002' } } }),
  }))
  await page.route('**/rest/v1/**', async route => {
    const url = route.request().url()
    let body = []
    if (url.includes('/patients')) {
      body = [{ id:'patient-central', full_name:'Beatriz Central', cpf:'12345678900', phone:'51999990001', email:'beatriz@example.test', active:true }]
    } else if (url.includes('/clinical_encounters')) {
      body = [
        { id:'encounter-central-active', patient_id:'patient-central', source_type:'consultation', source_id:'consultation-central', status:'active', started_at:'2026-11-30T13:00:00Z', last_saved_at:'2026-11-30T13:15:00Z' },
        { id:'encounter-central-finalized', patient_id:'patient-central', source_type:'surgery', source_id:'surgery-central', status:'finalized', started_at:'2026-11-29T13:00:00Z', last_saved_at:'2026-11-29T14:00:00Z', finalized_at:'2026-11-29T14:05:00Z' },
      ]
    }
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(body) })
  })

  await page.goto('/app/clinical-encounters')
  await expect(page.getByTestId('clinical-encounters-view')).toBeVisible({ timeout:10000 })
  await expect(page.getByRole('button', { name:'Todos' }).first()).toContainText('2')
  await expect(page.getByText('Beatriz Central')).toHaveCount(2)
  await page.getByRole('button', { name:'Em andamento' }).first().click()
  await expect(page.locator('.clinical-encounter-row__status').getByText('Em andamento', { exact:true })).toBeVisible()
  await expect(page.locator('.clinical-encounter-row__status').getByText('Atendimento finalizado', { exact:true })).toHaveCount(0)
  await page.getByRole('button', { name:'＋ Novo atendimento' }).click()
  await expect(page.getByRole('dialog', { name:'Escolha o paciente' })).toBeVisible()
  await expect(page.getByRole('dialog', { name:'Escolha o paciente' })).toContainText('Beatriz Central')
  await page.getByRole('button', { name:'Cancelar' }).click()
  await expect(page.getByRole('dialog', { name:'Escolha o paciente' })).toHaveCount(0)
})

test('emite pedido de exames e receita simples no histórico clínico', async ({ page }) => {
  const documents = []
  const assets = []
  const rpcPayloads = []

  await page.setViewportSize({ width:390, height:844 })

  await page.route('**/api/secure-profile?action=get', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify({ profile:{
      doctor:{ fullName:'Dra. Clínica E2E', registrationId:'CRM-RS 0001', phone:'51999990000', email:'medica@clinica.test' },
      clinic:{ tradeName:'Clínica E2E', addressLine:'Av. Clínica, 100', city:'Porto Alegre', state:'RS', logoDataUrl:'data:image/png;base64,logo-e2e' },
    } }),
  }))
  await page.route('**/rest/v1/rpc/sync_clinical_professional_identity*', route => route.fulfill({ status:200, contentType:'application/json', body:'true' }))
  await page.route('**/rest/v1/patients*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify([{
      id:'patient-documents',
      full_name:'Ana Documentos',
      cpf:'123.456.789-00',
      date_of_birth:'1990-04-10',
      address_street:'Rua Paciente',
      address_number:'25',
      address_city:'Porto Alegre',
      address_state:'RS',
      address_zip:'90000-000',
      phone:'51999990000',
      email:'ana.documentos@example.com',
      active:true,
    }, {
      id:'patient-safe-draft',
      full_name:'Bruna Segurança',
      cpf:'987.654.321-00',
      date_of_birth:'1988-06-15',
      active:true,
    }]),
  }))
  await page.route('**/rest/v1/patient_clinical_profiles*', route => route.fulfill({ status:200, contentType:'application/json', body:'null' }))
  await page.route('**/rest/v1/rpc/log_clinical_record_access*', route => route.fulfill({ status:200, contentType:'application/json', body:'true' }))
  await page.route('**/rest/v1/medical_records*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/medical_record_addenda*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/clinical_documents*', route => {
    const patientFilter = new URL(route.request().url()).searchParams.get('patient_id')
    const patientId = patientFilter?.replace(/^eq\./, '')
    const rows = patientId ? documents.filter(document => document.patient_id === patientId) : documents
    return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(rows) })
  })
  await page.route('**/rest/v1/clinical_document_signatures*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/clinical_assets*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(assets) }))
  await page.route('**/rest/v1/rpc/list_clinical_workspace_record_metadata*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  for (const table of [
    'clinical_anamneses', 'clinical_intake_requests', 'clinical_intake_submissions',
    'clinical_treatment_plans', 'clinical_treatment_plan_versions', 'clinical_treatment_plan_status_events',
    'clinical_treatment_sessions', 'clinical_treatment_session_events', 'clinical_encounters', 'clinical_protocols',
    'clinical_protocol_versions', 'clinical_protocol_status_events',
  ]) {
    await page.route(`**/rest/v1/${table}*`, route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  }
  await page.route('**/rest/v1/rpc/create_clinical_document*', async route => {
    const payload = await route.request().postDataJSON()
    rpcPayloads.push(payload)
    const id = `document-${documents.length + 1}`
    documents.unshift({
      id,
      user_id:'e2e-user-id',
      patient_id:'patient-documents',
      // A RPC real grava created_by = auth.uid(); sem isso o documento seria
      // tratado como legado e ficaria fora do fluxo de assinatura digital.
      created_by:'e2e-user-id',
      document_type:payload.p_document_type,
      issue_date:payload.p_issue_date,
      document_data:payload.p_document_data,
      patient_name:'Ana Documentos',
      patient_cpf:'123.456.789-00',
      patient_address:'Rua Paciente, 25 · Porto Alegre / RS · CEP 90000-000',
      author_name:'Dra. Clínica E2E',
      author_registration:'CRM-RS 0001',
      author_council:'CRM',
      issuer_contact:payload.p_issuer_contact,
      issuer_address:payload.p_issuer_address,
      clinic_name:payload.p_clinic_name,
      clinic_logo_data_url:payload.p_clinic_logo_data_url,
      request_id:payload.p_request_id,
      created_at:'2026-10-20T12:00:00Z',
    })
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(id) })
  })

  await page.goto('/app/clinical-documents')
  await expect(page.getByTestId('clinical-documents-center')).toBeVisible()
  await expect(page.getByRole('heading', { name:'Documentos clínicos', exact:true })).toHaveCount(1)
  await expect(page.getByLabel('Etapas do documento')).toContainText('Anexar ou emitir')
  await expect(page.getByRole('button', { name:'Anexar arquivo' })).toBeVisible()
  await page.getByRole('button', { name:'+ Novo documento' }).click()
  const createDialog = page.getByRole('dialog', { name:'Para quem você quer emitir?' })
  await expect(createDialog.getByLabel('Buscar paciente para o documento')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(createDialog.getByRole('button', { name:'Fechar' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(createDialog.getByRole('button', { name:'Cancelar' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(createDialog).toHaveCount(0)
  await expect(page.getByRole('button', { name:'+ Novo documento' })).toBeFocused()
  await page.getByRole('button', { name:'+ Novo documento' }).click()
  await createDialog.getByLabel('Buscar paciente para o documento').fill('Ana Documentos')
  await createDialog.getByRole('button', { name:/Ana Documentos/ }).click()
  await createDialog.getByRole('button', { name:'Pedido de exames' }).click()
  await createDialog.getByRole('button', { name:'Preencher documento' }).click()

  await expect(page.getByRole('heading', { name:'Ana Documentos' })).toBeVisible()
  await expect(page.getByRole('heading', { name:'Pedido de exames' })).toBeVisible()
  await page.getByLabel('Exames solicitados *').fill('Hemograma completo\nCoagulograma')
  await page.getByLabel('Indicação clínica').fill('Avaliação pré-operatória')
  await page.getByLabel('Telefone ou e-mail profissional *').fill('medica@clinica.test')
  await page.getByLabel('Endereço profissional *').fill('Av. Clínica, 100 — Porto Alegre/RS')
  await page.getByRole('button', { name:'Emitir documento' }).click()

  await expect(page.getByText('Hemograma completo, Coagulograma')).toBeVisible()
  await expect(page.getByText('Assinatura digital não configurada')).toBeVisible()
  expect(rpcPayloads[0]).not.toHaveProperty('p_author_name')
  expect(rpcPayloads[0]).not.toHaveProperty('p_patient_name')
  expect(rpcPayloads[0].p_clinic_logo_data_url).toBe('data:image/png;base64,logo-e2e')

  await page.getByRole('button', { name:'+ Receita simples' }).click()
  await expect(page.getByTestId('clinical-patient-address')).toContainText('Rua Paciente, 25 · Porto Alegre / RS · CEP 90000-000')
  await expect(page.getByRole('tab', { name:'Receita 1', exact:true })).toBeVisible()
  await page.getByLabel('Medicamento 1 *').fill('Vitamina D provisória')
  await page.getByRole('button', { name:'+ Nova receita', exact:true }).click()
  await expect(page.getByRole('tab', { name:'Receita 2', exact:true })).toBeVisible()
  await page.getByLabel('Medicamento 1 *').fill('Magnésio provisório')
  await page.getByRole('tab', { name:'Receita 1', exact:true }).click()
  await expect(page.getByLabel('Medicamento 1 *')).toHaveValue('Vitamina D provisória')
  await page.getByRole('tab', { name:'Receita 2', exact:true }).click()
  await expect(page.getByLabel('Medicamento 1 *')).toHaveValue('Magnésio provisório')
  await page.getByRole('button', { name:'Cancelar', exact:true }).click()
  await page.getByRole('button', { name:'+ Receita simples' }).click()
  await expect(page.getByRole('heading', { name:'Identificação profissional e endereço da clínica' })).toBeVisible()
  await expect(page.getByText('não substituem o endereço residencial do paciente')).toBeVisible()
  await page.getByLabel('Categoria do item 1').selectOption('supplement')
  await page.getByLabel('Medicamento 1 *').fill('Vitamina D')
  await page.getByLabel('Apresentação 1').fill('500 mg')
  await page.getByLabel('Quantidade 1').fill('1 caixa')
  await page.getByLabel('Modo de usar 1 *').fill('Tomar um comprimido por via oral a cada oito horas por três dias.')
  await page.getByText('Confirmo que esta receita não contém medicamento controlado nem sujeito à retenção.').click()
  await page.getByLabel('Telefone ou e-mail profissional *').fill('medica@clinica.test')
  await page.getByLabel('Endereço profissional *').fill('Av. Clínica, 100 — Porto Alegre/RS')
  assets.push({
    id:'asset-laudo',
    patient_id:'patient-documents',
    created_by:'e2e-user-id',
    asset_kind:'document',
    status:'available',
    file_name:'laudo-anexado.pdf',
    captured_on:'2026-10-21',
    completed_at:'2026-10-21T12:00:00Z',
  })
  await page.getByRole('button', { name:'Emitir documento' }).click()

  await expect(page.getByText(/Vitamina D — 500 mg — Tomar um comprimido/)).toBeVisible()
  await expect(page.getByText('2 no histórico')).toBeVisible()
  expect(rpcPayloads[1].p_document_data).toMatchObject({ simple_prescription_confirmed:true, items:[{ category:'supplement' }] })

  await page.getByRole('button', { name:'+ Pedido de exames' }).click()
  await page.getByLabel('Exames solicitados *').fill('Rascunho exclusivo de Ana')
  await page.getByLabel('Buscar paciente').fill('Bruna Segurança')
  await page.getByRole('listbox', { name:'Pacientes encontrados' }).getByRole('option', { name:/Bruna Segurança/ }).click()
  await page.getByRole('navigation', { name:'Ficha clínica do paciente' }).getByRole('button', { name:'Exames e receitas', exact:true }).click()
  await expect(page.getByText('Nenhum documento emitido')).toBeVisible()
  await expect(page.getByRole('heading', { name:'Pedido de exames' })).toHaveCount(0)

  await page.goto('/app/clinical-documents')
  await expect(page.getByTestId('clinical-documents-center')).toContainText('Ana Documentos')
  await expect(page.getByTestId('clinical-documents-center')).toContainText('laudo-anexado.pdf')
  await expect(page.locator('.clinical-documents-center-list > article')).toHaveCount(3)
  const examDocument = page.locator('.clinical-documents-center-list > article').filter({ hasText:'Pedido de exames' }).first()
  await expect(examDocument.getByRole('button', { name:'Visualizar' })).toBeVisible()
  await expect(examDocument.getByRole('button', { name:'Entrar no lote de 10' })).toBeVisible()
  await expect(examDocument.getByRole('button', { name:'Enviar no WhatsApp' })).toBeEnabled()
  await expect(examDocument.getByRole('button', { name:'Enviar por e-mail' })).toBeEnabled()
  const attachedDocument = page.locator('.clinical-documents-center-list > article').filter({ hasText:'laudo-anexado.pdf' })
  await attachedDocument.getByRole('button', { name:'Entrar no lote de 10' }).click()
  await expect(page.getByRole('dialog', { name:'Assinatura em lote' })).toBeVisible()
  await expect(page).toHaveURL(/\/app\/clinical-documents$/)
  await page.getByRole('dialog', { name:'Assinatura em lote' }).getByRole('button', { name:'Voltar para a fila de 10 documentos' }).click()
  await expect(attachedDocument.getByRole('button', { name:'Enviar no WhatsApp' })).toBeEnabled()
  await expect(attachedDocument.getByRole('button', { name:'Enviar por e-mail' })).toBeEnabled()
  const nextDocument = page.locator('.clinical-documents-center-list > article').nth(1)
  const moreOptions = attachedDocument.locator('summary[aria-label="Mais opções"]')
  await moreOptions.click()
  const menuBounds = await attachedDocument.locator('details > div').boundingBox()
  const nextDocumentBounds = await nextDocument.boundingBox()
  expect(menuBounds).not.toBeNull()
  expect(nextDocumentBounds).not.toBeNull()
  expect(menuBounds.y + menuBounds.height).toBeLessThanOrEqual(nextDocumentBounds.y)
  await moreOptions.click()
  await examDocument.getByRole('button', { name:'Visualizar' }).click()
  await expect(page.getByText('2 no histórico')).toBeVisible()
})

test('assina evolução imutável e corrige somente por adendo', async ({ page }) => {
  const records = []
  const addenda = []
  const auditActions = []

  await page.route('**/rest/v1/patients*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify([{ id:'patient-1', full_name:'Ana Prontuário', date_of_birth:'1991-02-03', active:true, start_date:'2026-01-10' }]),
  }))
  await page.route('**/rest/v1/patient_clinical_profiles*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/rpc/log_clinical_record_access*', async route => {
    auditActions.push((await route.request().postDataJSON()).p_action)
    await route.fulfill({ status:200, contentType:'application/json', body:'true' })
  })
  await page.route('**/rest/v1/rpc/create_clinical_record*', async route => {
    const payload = await route.request().postDataJSON()
    expect(payload).not.toHaveProperty('p_author_name')
    records.unshift({
      id:'record-1',
      user_id:'e2e-user-id',
      patient_id:payload.p_patient_id,
      created_by:'e2e-user-id',
      session_date:payload.p_session_date,
      evolution_notes:payload.p_evolution_notes,
      procedures_applied:payload.p_procedures_applied,
      next_appointment_date:payload.p_next_appointment_date,
      professional_name:'Dra. Clínica E2E',
      author_name:'Dra. Clínica E2E',
      author_registration:'CRM-E2E 0001',
      author_council:'CRM',
      authorship_source:'authenticated_user',
      archived:false,
      recorded_at:'2026-10-16T12:00:00Z',
    })
    auditActions.push('create_record')
    await route.fulfill({ status:200, contentType:'application/json', body:'"record-1"' })
  })
  await page.route('**/rest/v1/rpc/create_medical_record_addendum*', async route => {
    const payload = await route.request().postDataJSON()
    expect(payload).not.toHaveProperty('p_author_name')
    addenda.push({
      id:'addendum-1',
      user_id:'e2e-user-id',
      record_id:payload.p_record_id,
      addendum_text:payload.p_addendum_text,
      author_name:'Dra. Clínica E2E',
      author_registration:'CRM-E2E 0001',
      author_council:'CRM',
      created_at:'2026-10-16T12:05:00Z',
    })
    auditActions.push('create_addendum')
    await route.fulfill({ status:200, contentType:'application/json', body:'"addendum-1"' })
  })
  await page.route('**/rest/v1/medical_records*', async route => {
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(records) })
  })
  await page.route('**/rest/v1/medical_record_addenda*', async route => {
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(addenda) })
  })

  await page.goto('/app/clinical-records')
  await page.getByRole('button', { name:/Ana Prontuário/ }).click()
  await page.getByRole('navigation', { name:'Ficha clínica do paciente' }).getByRole('button', { name:'Prontuário', exact:true }).click()
  await expect(page.getByText('0 evoluções registradas')).toBeVisible()
  await expect(page.getByText('Nenhuma evolução registrada.')).toBeVisible()
  expect(auditActions.filter(action => action === 'view_record')).toHaveLength(1)

  await page.getByRole('button', { name:'+ Nova evolução' }).click()
  await page.getByPlaceholder('Anamnese do atendimento, exame, hipóteses, conduta e evolução…').fill('Paciente estável, sem intercorrências.')
  await page.getByRole('button', { name:'Salvar evolução' }).click()

  await expect(page.getByText('1 evolução registrada')).toBeVisible()
  await expect(page.getByText('Paciente estável, sem intercorrências.')).toBeVisible()
  await expect(page.getByRole('button', { name:'Editar' })).toHaveCount(0)
  await expect(page.getByRole('button', { name:'Excluir' })).toHaveCount(0)

  await page.getByRole('button', { name:'+ Adendo' }).click()
  await page.getByPlaceholder('Descreva a correção ou informação complementar…').fill('Complemento sem alterar a evolução original.')
  await page.getByRole('button', { name:'Registrar adendo' }).click()

  await expect(page.getByRole('heading', { name:'Adicionar adendo' })).toHaveCount(0)
  await expect(page.getByText('Complemento sem alterar a evolução original.')).toBeVisible()
  expect(auditActions).toEqual(['view_record', 'create_record', 'create_addendum'])
})

test('registra anamnese SOAP versionada com sinais vitais e autoria do servidor', async ({ page }) => {
  const anamneses = []
  const rpcPayloads = []
  let failNextList = false

  await page.route('**/api/secure-profile?action=get', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify({ profile:{ doctor:{ fullName:'Dra. Clínica E2E', registrationId:'0001' } } }),
  }))
  await page.route('**/rest/v1/rpc/sync_clinical_professional_identity*', route => route.fulfill({ status:200, contentType:'application/json', body:'true' }))
  await page.route('**/rest/v1/patients*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify([{ id:'patient-soap', full_name:'Ana SOAP', date_of_birth:'1991-02-03', active:true }]),
  }))
  await page.route('**/rest/v1/patient_clinical_profiles*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify({ patient_id:'patient-soap', user_id:'e2e-user-id', allergies:'Dipirona', consent_signed:false }),
  }))
  await page.route('**/rest/v1/rpc/log_clinical_record_access*', route => route.fulfill({ status:200, contentType:'application/json', body:'true' }))
  await page.route('**/rest/v1/medical_records*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/medical_record_addenda*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/clinical_anamneses*', route => {
    if (failNextList) {
      failNextList = false
      return route.fulfill({ status:503, contentType:'application/json', body:JSON.stringify({ message:'Falha simulada após assinatura' }) })
    }
    return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(anamneses) })
  })
  await page.route('**/rest/v1/rpc/create_clinical_anamnesis*', async route => {
    const rpcPayload = await route.request().postDataJSON()
    rpcPayloads.push(rpcPayload)
    const existing = anamneses.find(item => item.request_id === rpcPayload.p_request_id)
    if (existing) return route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(existing.id) })
    const id = `anamnesis-${anamneses.length + 1}`
    anamneses.unshift({
      id,
      user_id:'e2e-user-id',
      patient_id:rpcPayload.p_patient_id,
      request_id:rpcPayload.p_request_id,
      session_date:rpcPayload.p_session_date,
      ...rpcPayload.p_anamnesis,
      author_name:'Dra. Clínica E2E',
      author_registration:'0001',
      author_council:'CRM',
      recorded_at:`2026-10-17T12:0${anamneses.length}:00Z`,
    })
    if (anamneses.length === 1) failNextList = true
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(id) })
  })

  await page.goto('/app/clinical-records')
  await page.getByRole('button', { name:/Ana SOAP/ }).click()
  await page.getByRole('button', { name:'Anamnese', exact:true }).click()
  await expect(page.getByText('Dados legados — ainda não assinados neste formato')).toBeVisible()
  await expect(page.locator('.clinical-legacy-alerts').getByText('Alergias:', { exact:true })).toBeVisible()
  await page.getByRole('button', { name:'Completar anamnese' }).click()
  await page.getByRole('button', { name:'Expandir editor' }).click()
  await expect(page.getByRole('button', { name:'Reduzir editor' })).toHaveAttribute('aria-expanded', 'true')

  await page.getByLabel('Queixa principal *').fill('Avaliação pré-operatória')
  await page.getByLabel('História da doença atual *').fill('Sem sintomas atuais.')
  await page.getByLabel('PA sistólica').fill('120')
  await page.getByLabel('PA diastólica').fill('80')
  await page.getByLabel('Peso').fill('60.5')
  await page.getByLabel('Altura').fill('165')
  await page.getByLabel('Hipóteses diagnósticas *').fill('Paciente clinicamente estável.')
  await page.getByLabel('Plano terapêutico *').fill('Solicitar exames pré-operatórios.')
  await page.getByRole('button', { name:'Assinar anamnese' }).click()

  await expect(page.getByRole('alert')).toHaveText('Exame físico é obrigatório.')
  await expect(page.getByLabel('Exame físico *')).toBeFocused()
  expect(rpcPayloads).toHaveLength(0)
  await page.getByLabel('Exame físico *').fill('Bom estado geral, eupneica.')
  await page.getByRole('button', { name:'Assinar anamnese' }).click()

  await expect(page.getByText('A anamnese foi assinada, mas a lista de versões não pôde ser atualizada. Recarregue antes de registrar outra versão.')).toBeVisible()
  expect(rpcPayloads).toHaveLength(1)
  await page.getByRole('button', { name:'Tentar carregar novamente' }).click()
  await expect(page.getByText('Última versão assinada')).toBeVisible()
  await expect(page.getByText('Avaliação pré-operatória')).toBeVisible()
  await expect(page.getByText('22.2')).toBeVisible()
  await expect(page.getByRole('button', { name:'+ Nova versão' })).toBeVisible()
  expect(rpcPayloads[0]).toMatchObject({
    p_patient_id:'patient-soap',
    p_anamnesis:{ systolic_bp:120, diastolic_bp:80, weight_kg:60.5, height_cm:165 },
  })
  expect(rpcPayloads[0].p_request_id).toMatch(/^[0-9a-f-]{36}$/)
  expect(rpcPayloads[0]).not.toHaveProperty('p_author_name')

  await page.getByRole('button', { name:'+ Nova versão' }).click()
  await page.getByLabel('Queixa principal *').fill('Retorno pós-operatório')
  await page.getByRole('button', { name:'Assinar anamnese' }).click()
  await expect(page.getByText('Retorno pós-operatório')).toBeVisible()
  await expect(page.getByLabel('Versão da anamnese')).toBeVisible()
  expect(rpcPayloads).toHaveLength(2)
  expect(rpcPayloads[1].p_request_id).not.toBe(rpcPayloads[0].p_request_id)

  await page.getByLabel('Versão da anamnese').selectOption('anamnesis-1')
  await expect(page.getByText('Versão anterior assinada')).toBeVisible()
  await expect(page.getByText('Avaliação pré-operatória')).toBeVisible()
})

test('mantém o prontuário disponível e não informa ausência de alertas quando a anamnese falha', async ({ page }) => {
  const auditActions = []
  await page.route('**/rest/v1/patients*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify([{ id:'patient-profile-error', full_name:'Ana Perfil', active:true }]),
  }))
  await page.route('**/rest/v1/rpc/log_clinical_record_access*', async route => {
    auditActions.push((await route.request().postDataJSON()).p_action)
    await route.fulfill({ status:200, contentType:'application/json', body:'true' })
  })
  await page.route('**/rest/v1/patient_clinical_profiles*', route => route.fulfill({
    status:500,
    contentType:'application/json',
    body:JSON.stringify({ message:'Falha simulada no perfil clínico' }),
  }))
  await page.route('**/rest/v1/medical_records*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))

  await page.goto('/app/clinical-records')
  await page.getByRole('button', { name:/Ana Perfil/ }).click()
  await expect(page.getByText('Alertas clínicos indisponíveis no momento.')).toBeVisible()
  await expect(page.getByText('Nenhum alerta registrado no perfil clínico.')).toHaveCount(0)
  await page.getByRole('navigation', { name:'Ficha clínica do paciente' }).getByRole('button', { name:'Prontuário', exact:true }).click()

  await expect(page.getByText('Alertas indisponíveis')).toBeVisible()
  await expect(page.getByText('Sem alertas registrados')).toHaveCount(0)
  await expect(page.getByText('Nenhuma evolução registrada.')).toBeVisible()
  expect(auditActions).toEqual(['view_record'])
})

test('não libera dados clínicos quando a auditoria da abertura falha', async ({ page }) => {
  let medicalRecordRequests = 0
  let profileRequests = 0
  await page.route('**/rest/v1/patients*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify([{ id:'patient-audit-error', full_name:'Ana Auditoria', active:true }]),
  }))
  await page.route('**/rest/v1/rpc/log_clinical_record_access*', route => route.fulfill({
    status:500,
    contentType:'application/json',
    body:JSON.stringify({ message:'Falha simulada na auditoria' }),
  }))
  await page.route('**/rest/v1/patient_clinical_profiles*', route => {
    profileRequests += 1
    return route.fulfill({ status:200, contentType:'application/json', body:'null' })
  })
  await page.route('**/rest/v1/medical_records*', route => {
    medicalRecordRequests += 1
    return route.fulfill({ status:200, contentType:'application/json', body:'[]' })
  })

  await page.goto('/app/clinical-records')
  await page.getByRole('button', { name:/Ana Auditoria/ }).click()

  await expect(page.getByText('Os dados clínicos não foram abertos porque a auditoria não pôde ser confirmada.')).toBeVisible()
  await expect(page.getByRole('navigation', { name:'Ficha clínica do paciente' })).toHaveCount(0)
  expect(profileRequests).toBe(0)
  expect(medicalRecordRequests).toBe(0)
})
