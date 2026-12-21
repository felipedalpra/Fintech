import { test, expect } from '@playwright/test'
import fs from 'fs'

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

test('vínculo Memed aceita CRM com UF em caixa baixa, separador ou espaços', () => {
  const backend = read('api/_lib/memed.js')
  expect(backend).toContain('function memedIdentifierCandidates(value)')
  expect(backend).toContain("`${number}${state}`")
  expect(backend).toContain("`${number}/${state}`")
  expect(backend).toContain('findMemedPrescriberByIdentifier(identifier)')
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
  const panel = read('src/components/MemedPrescriptionPanel.jsx')
  expect(panel).toContain("'prescricaoImpressa'")
  expect(panel).toContain("'prescricaoExcluida'")
  expect(backend).toContain("onConflict:'user_id,provider,external_id,event_type'")
  expect(backend).toContain("eventType === 'prescricaoExcluida'")
  expect(backend).toContain('|| eventPrescription || {}')
  expect(backend).not.toContain("MEMED_PRESCRIPTION_NOT_CONFIRMED")
})

test('Memed só abre depois do módulo inicializar e exige os dados obrigatórios do paciente', () => {
  const panel = read('src/components/MemedPrescriptionPanel.jsx')
  expect(panel.indexOf("await lifecycle")).toBeGreaterThan(panel.indexOf("const lifecycle"))
  expect(panel.indexOf("await lifecycle")).toBeLessThan(panel.indexOf("setPaciente"))
  expect(panel).toContain("missing.push('e-mail')")
  expect(panel).toContain("missing.push('data de nascimento')")
  expect(panel).toContain("missing.push('CPF')")
})

test('URLs temporárias da Memed não são persistidas como documento permanente', () => {
  const backend = read('api/_lib/memed.js')
  expect(backend).toContain('provider_pdf_url:null')
  expect(backend).toContain('provider_link:null')
  expect(backend).toContain('DEFAULT_PRODUCTION_API_URL')
  expect(backend).toContain('DEFAULT_PRODUCTION_SCRIPT_URL')
  expect(backend).toContain('downloadMemedPdf')
  expect(backend).toContain("from('clinical_assets').insert")
  expect(backend).toContain("provider_deleted_at:new Date().toISOString()")
})

test('módulo Memed recebe o token antes do carregamento e usa o contêiner oficial', () => {
  const panel = read('src/components/MemedPrescriptionPanel.jsx')
  expect(panel).toContain('function ensureMemedScript(scriptUrl, token)')
  expect(panel).toContain('script.dataset.token = token')
  expect(panel).not.toContain('existing.remove()')
  expect(panel).toContain('id="memed-prescricao"')
  expect(panel).not.toContain('id={`memed-prescricao-${patient.id}`}')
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
