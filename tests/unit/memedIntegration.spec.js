import { test, expect } from '@playwright/test'
import fs from 'fs'
import { findMemedPrescriberByIdentifier, memedIdentifierCandidates, memedSignatureFrom } from '../../api/_lib/memed.js'
import { missingPatientFields } from '../../src/lib/clinicalBriefing.js'
import { applyMemedEvents, clinicalDocumentSignature, MEMED_STATE_EVENTS } from '../../src/lib/memedDocumentState.js'

const read = file => fs.readFileSync(file, 'utf8')

test('migration Memed é aditiva, preserva uploaded_pdf e mantém RLS/flags', () => {
  const sql = read('supabase/memed_prescriptions_schema.sql')
  expect(sql).toContain("'uploaded_pdf'")
  expect(sql).toContain("'memed_prescription'")
  expect(sql).toContain('enable row level security')
  expect(sql).toContain('unique(user_id, provider, external_id, event_type)')
  expect(sql).not.toMatch(/drop\s+table/i)
  expect(sql).not.toMatch(/delete\s+from/i)
})

test('backend Memed usa somente rotas documentadas e não expõe chaves ao frontend', () => {
  const backend = read('api/_lib/memed.js')
  const frontend = read('src/lib/memedClient.js')
  expect(backend).toContain('sinapse-prescricao/usuarios/')
  expect(backend).toContain('sinapse-prescricao/usuarios')
  expect(backend).toContain('prescricoes/')
  expect(backend).toContain('get-digital-prescription-link')
  expect(backend).toContain('url-document/full')
  expect(backend).toContain('MEMED_SECRET_KEY')
  expect(frontend).not.toContain('MEMED_SECRET_KEY')
  expect(frontend).not.toContain('api-key')
})

test('Memed usa o vínculo único da clínica para todos os usuários com acesso clínico', () => {
  const backend = read('api/_lib/memed.js')
  const access = read('src/lib/roleAccess.js')
  expect(backend).toContain('async function getClinicLinkedMemedPrescriber(admin, ownerId)')
  expect(backend).toContain(".eq('user_id', ownerId)")
  expect(backend).toContain(".eq('status', 'linked')")
  expect(backend).toContain('const linkedUserId = linked.professional_user_id || scope.ownerId')
  expect(backend).toContain('professionalId:scope.ownerId')
  expect(access).toContain('Boolean(role) && clinicalAccess === true')
})

test('histórico Memed oferece pré-visualização e importação idempotente', () => {
  const backend = read('api/_lib/memed.js')
  const client = read('src/lib/memedClient.js')
  const settings = read('src/components/MemedIntegrationSettings.jsx')
  expect(backend).toContain("action === 'history-preview'")
  expect(backend).toContain("action === 'history-import'")
  expect(backend).toContain('fetchMemedHistoryPages')
  expect(backend).toContain('matchMemedPatient')
  expect(backend).toContain("event_type:'history_import'")
  expect(backend).toContain('if (row.alreadyImported)')
  expect(backend).toContain("String(error?.code || '') === '23505'")
  expect(client).toContain("call('history-preview'")
  expect(client).toContain("call('history-import'")
  expect(settings).toContain('Importar histórico da Memed')
  expect(settings).toContain('nenhum paciente novo é criado sem sua revisão')
  expect(settings).toContain('A importação é idempotente e não duplica receitas')
  expect(settings).toContain('historyStartYear = Number(today.slice(0, 4)) - 10')
  expect(backend).toContain('outsideSelectedPeriod')
  expect(backend).toContain('getMemedHistoryHint')
})

test('histórico Memed aceita coleções JSON:API e informa quando o período não alcança o histórico', () => {
  const backend = read('api/_lib/memed.js')
  expect(backend).toContain('function memedHistoryCollection(result)')
  expect(backend).toContain('result?.data?.data')
  expect(backend).toContain('attributes.prescriptionId')
  expect(backend).toContain("'page[limit]':1")
  expect(backend).toContain('latestIssueDate')
})

test('histórico Memed valida período e não atribui pacientes ambíguos automaticamente', () => {
  const backend = read('api/_lib/memed.js')
  expect(backend).toContain("/^\\d{4}-\\d{2}-\\d{2}$/")
  expect(backend).toContain('initialDate > finalDate')
  expect(backend).toContain("match:'ambiguous'")
  expect(backend).toContain("match:'unmatched'")
  expect(backend).toContain("match === 'exact'")
})

test('busca da conta Memed aceita CPF e CRM do jeito que as pessoas escrevem', () => {
  for (const value of ['12345GO', '12345go', '12345/GO', '12345-GO', 'CRM 12345 GO', 'CRM-GO 12345', 'CRM/GO 12.345', 'GO 12345']) {
    expect(memedIdentifierCandidates(value), value).toEqual(['12345GO'])
  }
  expect(memedIdentifierCandidates('123.456.789-09')).toEqual(['12345678909'])
  expect(memedIdentifierCandidates('CRM-GO 01234')).toEqual(['01234GO', '1234GO'])
  // External ID vai como está: é diferenciado por maiúsculas e minúsculas.
  expect(memedIdentifierCandidates('4a5b-c3d4')).toEqual(['4a5b-c3d4'])
})

test('só o 404 da Memed vira "não encontrado"; chave recusada e queda têm aviso próprio', async () => {
  const saved = { fetch:globalThis.fetch, key:process.env.MEMED_API_KEY, secret:process.env.MEMED_SECRET_KEY }
  process.env.MEMED_API_KEY = 'k'
  process.env.MEMED_SECRET_KEY = 's'
  const asked = []
  const answer = (status, body = { errors:[{ detail:'Nenhum usuário encontrado: 12345678909' }] }) => {
    globalThis.fetch = async url => { asked.push(new URL(url).pathname.split('/').pop()); return new Response(JSON.stringify(body), { status }) }
  }
  try {
    answer(404)
    expect(await findMemedPrescriberByIdentifier('CRM-GO 01234')).toBeNull()
    expect(asked).toEqual(['01234GO', '1234GO'])
    for (const [status, code] of [[401, 'MEMED_CREDENTIALS_REJECTED'], [403, 'MEMED_CREDENTIALS_REJECTED'], [429, 'MEMED_UNAVAILABLE'], [503, 'MEMED_UNAVAILABLE'], [400, 'MEMED_IDENTIFIER_REJECTED']]) {
      answer(status)
      const error = await findMemedPrescriberByIdentifier('123.456.789-09').catch(value => value)
      expect(error.publicCode, String(status)).toBe(code)
      expect(error.message).not.toContain('12345678909')
    }
    answer(200, { data:{ id:'7', attributes:{ token:'t', crm:'12345', uf:'GO' } } })
    expect(await findMemedPrescriberByIdentifier('GO 12345')).toMatchObject({ id:'7', token:'t' })
  } finally {
    globalThis.fetch = saved.fetch
    for (const [name, value] of [['MEMED_API_KEY', saved.key], ['MEMED_SECRET_KEY', saved.secret]]) value === undefined ? delete process.env[name] : process.env[name] = value
  }
})

test('cadastro Memed de produção usa o perfil seguro e o payload board documentado', () => {
  const backend = read('api/_lib/memed.js')
  const client = read('src/lib/memedClient.js')
  const settings = read('src/components/MemedIntegrationSettings.jsx')
  expect(backend).toContain("action === 'register'")
  expect(backend).toContain("board:{ board_code:'CRM', board_number:crm, board_state:uf }")
  expect(backend).toContain('fetchEncryptedProfile(user.id)')
  expect(client).toContain("call('register')")
  expect(settings).toContain('Cadastrar e vincular pelos dados do Perfil')
})

test('cadastro Memed reconhece o CRM salvo no formato CRM-UF número', () => {
  const backend = read('api/_lib/memed.js')
  expect(backend).toContain('function parseMemedRegistration(value, fallbackNumber = \'\', fallbackState = \'\')')
  expect(backend).toContain("/^CRM\\s*[-/]?\\s*([A-Z]{2})\\s+(\\d+)$/")
  expect(backend).toContain('number:prefixedState[2], state:prefixedState[1]')
  expect(backend).toContain("crm:registration?.number || ''")
  expect(backend).toContain("uf:registration?.state || ''")
})

test('cadastro Memed usa número e UF separados quando o perfil os disponibiliza', () => {
  const backend = read('api/_lib/memed.js')
  expect(backend).toContain('parseMemedRegistration(doctor.registrationId, doctor.registrationNumber, doctor.registrationState)')
  expect(backend).toContain("text.match(/\\d{4,10}/)?.[0]")
})

test('eventos oficiais de emissão e exclusão são tratados com deduplicação', () => {
  const backend = read('api/_lib/memed.js')
  const loader = read('src/lib/memedModule.js')
  expect(loader).toContain("hub.event.add('prescricaoImpressa'")
  expect(loader).toContain("hub.event.add('prescricaoExcluida'")
  expect(backend).toContain("onConflict:'user_id,provider,external_id,event_type'")
  expect(backend).toContain("eventType === 'prescricaoExcluida'")
  expect(backend).toContain('|| eventPrescription || {}')
  expect(backend).not.toContain("MEMED_PRESCRIPTION_NOT_CONFIRMED")
})

test('Memed só abre depois do módulo inicializar e exige os dados obrigatórios do paciente', () => {
  const loader = read('src/lib/memedModule.js')
  expect(loader.indexOf('await lifecycle')).toBeGreaterThan(loader.indexOf('const lifecycle'))
  expect(loader.indexOf('await lifecycle')).toBeLessThan(loader.indexOf("'setPaciente'"))
  expect(missingPatientFields({})).toEqual(['cpf', 'date_of_birth', 'phone', 'email'])
  expect(missingPatientFields({ cpf:'123.456.789-09', date_of_birth:'1990-04-10', phone:'(51) 99999-0000', email:'a@b.test' })).toEqual([])
})

test('URLs temporárias da Memed não são persistidas como documento permanente', () => {
  const backend = read('api/_lib/memed.js')
  expect(backend).toContain('provider_pdf_url:null')
  expect(backend).toContain('provider_link:null')
  expect(backend).toContain('DEFAULT_PRODUCTION_API_URL')
  expect(backend).toContain('DEFAULT_PRODUCTION_SCRIPT_URL')
  expect(backend).toContain('downloadMemedPdf')
  expect(backend).toContain("from('clinical_assets').insert")
})

test('documento emitido nunca é alterado: arquivo, assinatura e exclusão viram evento', () => {
  const backend = read('api/_lib/memed.js')
  // O banco recusa qualquer UPDATE em clinical_documents que não seja arquivar.
  expect(backend).not.toMatch(/from\('clinical_documents'\)\s*\.update/)
  expect(backend).toContain("const MEMED_FILE_EVENT = 'document_file'")
  expect(MEMED_STATE_EVENTS).toEqual(['document_file', 'prescricaoExcluida'])
})

test('a receita entra no prontuário antes de buscar o PDF', () => {
  const backend = read('api/_lib/memed.js')
  const record = backend.slice(backend.indexOf('async function recordMemedPrescriptionEvent'))
  const insert = record.indexOf("from('clinical_documents').insert")
  expect(insert).toBeGreaterThan(0)
  expect(record.lastIndexOf('syncMemedDocumentFile(')).toBeGreaterThan(insert)
  expect(record).toContain("status:'recorded', signed:synced?.signed ?? signed, pdfStored:Boolean(synced?.assetId)")
})

test('módulo Memed recebe o token antes do carregamento e fica dentro da página', () => {
  const loader = read('src/lib/memedModule.js')
  expect(loader).toContain('script.dataset.token = token')
  expect(loader).toContain("const MEMED_CONTAINER_ID = 'memed-prescricao'")
  expect(loader).toContain('script.dataset.container = MEMED_CONTAINER_ID')
  expect(loader).toContain('loadedOwnerId !== ownerId')
  expect(read('src/components/MemedPrescriptionPanel.jsx')).not.toContain('window.open')
  expect(read('src/components/ClinicalDocumentViewer.jsx')).not.toContain('window.open')
})

test('assinatura só é verdadeira quando a Memed confirma em todos os documentos', () => {
  expect(memedSignatureFrom(null)).toBeNull()
  expect(memedSignatureFrom({ data:{ attributes:{ link:'x' } } })).toBeNull()
  expect(memedSignatureFrom({ signed:true })).toBe(true)
  expect(memedSignatureFrom({ data:[{ attributes:{ signed:1 } }, { attributes:{ signed:0 } }] })).toBe(false)
})

test('situação da receita vem dos eventos e a excluída na Memed some das listas', () => {
  const base = { provider:'memed', document_type:'memed_prescription', document_data:{} }
  const documents = [{ ...base, id:'a' }, { ...base, id:'b' }, { ...base, id:'c' }, { id:'d', document_type:'exam_request' }]
  const result = applyMemedEvents(documents, [
    { document_id:'a', event_type:'document_file', signed:true, pdf_asset_id:'f1' },
    { document_id:'b', event_type:'prescricaoExcluida' },
  ])
  expect(result.map(item => item.id)).toEqual(['a', 'c', 'd'])
  expect(result[0]).toMatchObject({ memedSigned:true, memedAssetId:'f1' })
  expect(result.map(item => clinicalDocumentSignature(item).label)).toEqual(['Assinada digitalmente', 'Emitida pela Memed', 'Disponível para impressão'])
})

test('BRy não é mais exposta e Memed permanece como integração de prescrições', () => {
  const endpoint = read('api/secure-profile.js')
  expect(endpoint).toContain("action === 'memed'")
  expect(endpoint).not.toContain("action === 'bry-webhook'")
  expect(endpoint).not.toContain('clinical-signature-request')
  expect(read('src/components/Settings.jsx')).not.toContain('BRy Easy Sign')
  expect(read('src/components/MemedIntegrationSettings.jsx')).not.toContain('BRy')
  expect(read('.env.example')).not.toContain('BRY_EASY_SIGN_')
})
