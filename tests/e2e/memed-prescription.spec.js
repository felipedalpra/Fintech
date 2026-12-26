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
  await expect(page.getByRole('dialog', { name:'Nova prescrição' })).toContainText('Para Ana Memed E2E')
  // Fica dentro da página, ao lado do menu, sem cobrir a navegação.
  await expect(page.locator('#memed-host.is-visible #memed-prescricao')).toBeVisible()
  await expect(page.getByTestId('sub-nav')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__memedCommands || [])).toEqual([
    ['plataforma.prescricao', 'setWorkplace', { id:'surgimetrics-clinica', nome:'Clínica E2E', endereco:'Rua Teste, 100', cidade:'Porto Alegre', uf:'RS', telefone:'51999990000' }],
    ['plataforma.prescricao', 'setPaciente', { idExterno:'surgimetrics-hom-patient-memed-e2e', nome:'Ana Memed E2E', sexo:'Feminino', cpf:'12345678900', data_nascimento:'10/04/1990', telefone:'51999990000', email:'ana@e2e.test', endereco:'Rua Teste, 10 · Porto Alegre / RS', cidade:'Porto Alegre' }],
    ['show', 'plataforma.prescricao'],
  ])
  await expect.poll(() => page.evaluate(() => window.__memedEvents || [])).toEqual(['prescricaoImpressa', 'prescricaoExcluida'])
})

const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>endobj
trailer<</Root 1 0 R>>
%%EOF`

test('emite, vê a receita na própria tela e só envia pelo WhatsApp depois de confirmar', async ({ page, context }) => {
  const json = body => ({ status:200, contentType:'application/json', body:JSON.stringify(body) })
  const memedEvents = []
  const messages = []
  let recordAttempts = 0
  let documents = []
  await page.addInitScript(() => window.localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/**', route => {
    const url = route.request().url()
    const payload = route.request().method() === 'POST' ? route.request().postDataJSON() || {} : {}
    if (url.includes('action=memed')) {
      if (payload.mode === 'token') return route.fulfill(json({ token:'t' }))
      if (payload.mode === 'status') return route.fulfill(json({ integration:{ available:true, environment:'homologacao', scriptUrl:'/memed-e2e.js' }, linked:true }))
      if (payload.mode === 'document-link') return route.fulfill(json({ kind:'pdf', url:'/receita-e2e.pdf', signed:true }))
      if (payload.mode === 'event') {
        memedEvents.push(payload)
        recordAttempts += 1
        if (recordAttempts === 1) return route.fulfill({ ...json({ error:'Falha simulada' }), status:500 })
        documents = [{ id:'doc-1', patient_id:'patient-1', provider:'memed', document_type:'memed_prescription', issue_date:'2026-12-20', created_at:'2026-12-20T12:00:00Z', patient_name:'Ana Memed E2E', author_name:'Dra. E2E', author_registration:'1234', author_council:'CRM', document_data:{ prescription:{ items:[{ name:'Paracetamol 750 mg', directions:'1 comprimido' }] } } }]
        return route.fulfill(json({ ok:true, documentId:'doc-1', status:'recorded', signed:true, pdfStored:true }))
      }
    }
    if (url.includes('list-numbers')) return route.fulfill(json({ numbers:[{ id:'n1', label:'Recepção', active:true, provider:'zapi', connection_state:'open' }] }))
    if (url.includes('action=message')) { messages.push(payload); return route.fulfill(json({ ok:true, message:{ id:'m1' } })) }
    return route.fulfill(json({ profile:{} }))
  })
  await page.route('**/receita-e2e.pdf', route => route.fulfill({ status:200, contentType:'application/pdf', body:PDF }))
  await page.route('**/memed-e2e.js', route => route.fulfill({ status:200, contentType:'application/javascript', body:`window.__on={};window.MdHub={event:{add:(n,f)=>{window.__on[n]=f}},command:{send:async()=>true},module:{show:async()=>{}}};window.MdSinapsePrescricao={event:{add:(n,f)=>{if(n==='core:moduleInit')setTimeout(()=>f({name:'plataforma.prescricao'}),0)}}};` }))
  await page.route('**/storage/v1/**', route => route.fulfill(json({ Key:'ok', path:'ok', signedURL:'/object/sign/ok?token=e2e' })))
  await page.route('**/rest/v1/**', route => route.fulfill(json([])))
  await page.route('**/rest/v1/rpc/**', route => route.fulfill(json(true)))
  await page.route('**/rest/v1/patients*', route => route.fulfill(json([{ id:'patient-1', full_name:'Ana Memed E2E', cpf:'12345678909', date_of_birth:'1990-04-10', phone:'51999990000', email:'ana@e2e.test', active:true }])))
  await page.route('**/rest/v1/clinical_documents*', route => route.fulfill(json(documents)))

  await page.goto('/app/clinical-patients')
  await page.getByRole('button', { name:/Ana Memed E2E/ }).click()
  await page.getByRole('navigation', { name:'Ficha clínica do paciente' }).getByRole('button', { name:'Exames e receitas', exact:true }).click()
  await page.getByTestId('clinical-open-memed').click()
  const stage = page.getByRole('dialog', { name:'Nova prescrição' })
  await expect.poll(() => page.evaluate(() => Boolean(window.__on?.prescricaoImpressa))).toBe(true)
  await expect(page.locator('#memed-host.is-visible')).toHaveCount(1)
  await page.evaluate(() => window.__on.prescricaoImpressa({ prescriptionUuid:'uuid-1' }))

  // Falhou ao guardar: avisa e tenta de novo com a mesma receita.
  await expect(stage.getByRole('alert')).toContainText('não foi salva no prontuário')
  await stage.getByRole('button', { name:'Salvar de novo' }).click()
  await expect(stage.getByText('Receita guardada no prontuário.')).toBeVisible()
  expect(memedEvents).toHaveLength(2)
  expect(memedEvents[1]).toMatchObject({ patientId:'patient-1', eventType:'prescricaoImpressa', payload:{ prescriptionUuid:'uuid-1' } })

  await stage.getByRole('button', { name:'Ver receita' }).click()
  const viewer = page.getByRole('dialog', { name:'Prescrição', exact:true })
  await expect(viewer.getByRole('link', { name:'Baixar' })).toHaveAttribute('href', /^blob:/)
  await expect(viewer.getByRole('button', { name:'Imprimir' })).toBeVisible()
  expect(context.pages()).toHaveLength(1)

  await viewer.getByRole('button', { name:'Enviar pelo WhatsApp' }).click()
  await expect(viewer.getByText('(51) 99999-0000')).toBeVisible()
  await expect(viewer.getByRole('button', { name:'Enviar agora' })).toBeEnabled()
  expect(messages).toHaveLength(0)
  await viewer.getByRole('button', { name:'Enviar agora' }).click()
  await expect.poll(() => messages.length).toBe(1)
  expect(messages[0]).toMatchObject({ patientId:'patient-1', whatsappNumberId:'n1', type:'document', mediaMime:'application/pdf' })
})

test('as opções de assinatura da Memed abrem inteiras na tela, mesmo quando o módulo pede mais altura', async ({ page }) => {
  // Janela de notebook. O script da Memed estica o elemento para a altura do
  // conteúdo; a janela de assinatura fica no centro do iframe.
  await page.setViewportSize({ width:1470, height:725 })
  const json = body => ({ status:200, contentType:'application/json', body:JSON.stringify(body) })
  await page.addInitScript(() => window.localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/**', route => {
    const mode = route.request().method() === 'POST' ? route.request().postDataJSON()?.mode : ''
    if (mode === 'token') return route.fulfill(json({ token:'t' }))
    if (mode === 'status') return route.fulfill(json({ integration:{ available:true, environment:'homologacao', scriptUrl:'/memed-e2e.js' }, linked:true }))
    return route.fulfill(json({ profile:{} }))
  })
  await page.route('**/memed-frame-e2e.html', route => route.fulfill({ status:200, contentType:'text/html', body:`<body style="margin:0"><div id="scroller" style="height:100vh;overflow:auto"><div style="height:1500px">Receita</div><button>Fim da receita</button></div><div role="dialog" aria-label="Assinatura Digital" style="position:fixed;top:50%;left:50%;width:500px;height:480px;transform:translate(-50%,-50%);background:#fff;border:1px solid">birdID</div></body>` }))
  await page.route('**/memed-e2e.js', route => route.fulfill({ status:200, contentType:'application/javascript', body:`window.MdHub={event:{add:()=>{}},command:{send:async()=>true},module:{show:async()=>{const c=document.getElementById('memed-prescricao');const f=document.createElement('iframe');f.src='/memed-frame-e2e.html';f.title='Memed';f.style.cssText='width:100%;height:100%;border:0;display:block';c.appendChild(f);c.style.height='1600px'}}};window.MdSinapsePrescricao={event:{add:(n,f)=>{if(n==='core:moduleInit')setTimeout(()=>f({name:'plataforma.prescricao'}),0)}}};` }))
  await page.route('**/rest/v1/**', route => route.fulfill(json([])))
  await page.route('**/rest/v1/rpc/**', route => route.fulfill(json(true)))
  await page.route('**/rest/v1/patients*', route => route.fulfill(json([{ id:'patient-1', full_name:'Ana Memed E2E', cpf:'12345678909', date_of_birth:'1990-04-10', phone:'51999990000', email:'ana@e2e.test', active:true }])))

  await page.goto('/app/clinical-patients')
  await page.getByRole('button', { name:/Ana Memed E2E/ }).click()
  await page.getByRole('navigation', { name:'Ficha clínica do paciente' }).getByRole('button', { name:'Exames e receitas', exact:true }).click()
  await page.getByTestId('clinical-open-memed').click()

  const memed = page.frameLocator('#memed-prescricao iframe')
  await expect(memed.getByRole('dialog', { name:'Assinatura Digital' })).toBeInViewport({ ratio:1 })
  const host = await page.locator('#memed-host').boundingBox()
  const frame = await page.locator('#memed-prescricao').boundingBox()
  expect(Math.round(frame.height)).toBeLessThanOrEqual(Math.round(host.height))
  expect(host.y + host.height).toBeLessThanOrEqual(726)
  // O restante da receita continua alcançável pela rolagem da própria Memed.
  await memed.locator('#scroller').evaluate(element => element.scrollTo(0, element.scrollHeight))
  await expect(memed.getByRole('button', { name:'Fim da receita' })).toBeInViewport({ ratio:1 })
})
