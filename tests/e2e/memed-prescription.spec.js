import { expect, test } from '@playwright/test'

test('abre a prescrição Memed dentro do atendimento e envia o paciente completo ao módulo', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/secure-profile?action=get', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify({ profile:{
      doctor:{ fullName:'Dra. E2E Memed', registrationId:'CRM-RS 12345' },
      clinic:{ tradeName:'Clínica E2E', city:'Porto Alegre', state:'RS', addressLine:'Rua Teste, 100', phone:'51999990000' },
    } }),
  }))
  await page.route('**/api/secure-profile?action=memed', async route => {
    const payload = route.request().postDataJSON() || {}
    const body = payload.mode === 'token'
      ? { token:'e2e-token' }
      : payload.mode === 'status'
        ? { integration:{ available:true, environment:'homologacao', scriptUrl:'/memed-e2e.js' }, linked:true }
        : { ok:true }
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(body) })
  })
  await page.route('**/memed-e2e.js', route => route.fulfill({
    status:200,
    contentType:'application/javascript',
    body:`window.__memedCommands=[];window.__memedEvents=[];window.MdHub={event:{add:function(name,fn){window.__memedEvents.push(name)}},command:{send:async function(){var args=[].slice.call(arguments);window.__memedCommands.push(args);return true}},module:{show:async function(name){window.__memedCommands.push(['show',name])}}};window.MdSinapsePrescricao={event:{add:function(name,fn){if(name==='core:moduleInit')setTimeout(function(){fn({name:'plataforma.prescricao'})},0)}}};`,
  }))
  await page.route('**/rest/v1/**', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/patients*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify([{ id:'patient-memed-e2e', full_name:'Ana Memed E2E', cpf:'123.456.789-00', date_of_birth:'1990-04-10', sex:'Feminino', phone:'51999990000', email:'ana@e2e.test', address_street:'Rua Teste', address_number:'10', address_city:'Porto Alegre', address_state:'RS', active:true }]),
  }))
  await page.route('**/rest/v1/rpc/sync_clinical_professional_identity*', route => route.fulfill({ status:200, contentType:'application/json', body:'true' }))
  await page.route('**/rest/v1/rpc/log_clinical_record_access*', route => route.fulfill({ status:200, contentType:'application/json', body:'true' }))
  await page.route('**/rest/v1/patient_clinical_profiles*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/clinical_documents*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))
  await page.route('**/rest/v1/clinical_assets*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))

  await page.goto('/app/clinical-patients')
  await expect(page.getByTestId('clinical-patients-view')).toBeVisible()
  await page.getByRole('button', { name:/Ana Memed E2E/ }).click()
  await expect(page.getByRole('navigation', { name:'Ficha clínica do paciente' })).toBeVisible()
  await page.getByRole('navigation', { name:'Ficha clínica do paciente' }).getByRole('button', { name:'Exames e receitas', exact:true }).click()
  await expect(page.getByTestId('clinical-open-memed')).toBeVisible()
  await page.getByTestId('clinical-open-memed').click()

  await expect(page.getByRole('dialog', { name:'Nova prescrição' })).toBeVisible()
  await expect(page.getByText('Paciente selecionado: Ana Memed E2E')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__memedCommands || [])).toEqual([
    ['plataforma.prescricao', 'setWorkplace', { id:'surgimetrics-clinica', nome:'Clínica E2E', endereco:'Rua Teste, 100', cidade:'Porto Alegre', uf:'RS', telefone:'51999990000' }],
    ['plataforma.prescricao', 'setPaciente', { idExterno:'surgimetrics-hom-patient-memed-e2e', nome:'Ana Memed E2E', sexo:'Feminino', cpf:'12345678900', data_nascimento:'10/04/1990', telefone:'51999990000', email:'ana@e2e.test', endereco:'Rua Teste, 10 · Porto Alegre / RS', cidade:'Porto Alegre' }],
    ['show', 'plataforma.prescricao'],
  ])
  await expect.poll(() => page.evaluate(() => window.__memedEvents || [])).toEqual(['prescricaoImpressa', 'prescricaoExcluida'])
})
