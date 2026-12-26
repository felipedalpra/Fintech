import crypto from 'crypto'
import { decryptPayload, fetchEncryptedProfile, getAdminSupabase, getAuthenticatedUser } from './secureProfile.js'

const DEFAULT_HOMOLOGATION_API_URL = 'https://integrations.api.memed.com.br/v1'
const DEFAULT_PRODUCTION_API_URL = 'https://api.memed.com.br/v1'
const DEFAULT_HOMOLOGATION_SCRIPT_URL = 'https://integrations.memed.com.br/modulos/plataforma.sinapse-prescricao/build/sinapse-prescricao.min.js'
const DEFAULT_PRODUCTION_SCRIPT_URL = 'https://partners.memed.com.br/integration.js'

function config() {
  const environment = String(process.env.MEMED_ENVIRONMENT || 'producao').trim().toLowerCase()
  const production = environment === 'producao' || environment === 'produção' || environment === 'production'
  return {
    enabled: process.env.MEMED_ENABLED === 'true',
    environment:production ? 'producao' : environment,
    apiUrl: String(process.env.MEMED_API_URL || (production ? DEFAULT_PRODUCTION_API_URL : DEFAULT_HOMOLOGATION_API_URL)).replace(/\/$/, ''),
    scriptUrl: process.env.MEMED_SCRIPT_URL || (production ? DEFAULT_PRODUCTION_SCRIPT_URL : DEFAULT_HOMOLOGATION_SCRIPT_URL),
    apiKey: process.env.MEMED_API_KEY || '',
    secretKey: process.env.MEMED_SECRET_KEY || '',
    timeoutMs: Math.min(30000, Math.max(3000, Number(process.env.MEMED_REQUEST_TIMEOUT_MS || 15000))),
    clinicIds: csv(process.env.MEMED_ENABLED_CLINIC_IDS),
    professionalIds: csv(process.env.MEMED_ENABLED_PROFESSIONAL_IDS),
  }
}

function csv(value) {
  return String(value || '').split(',').map(item => item.trim()).filter(Boolean)
}

export function memedPublicConfig() {
  const value = config()
  return { available: value.enabled && Boolean(value.apiKey && value.secretKey), environment:value.environment, scriptUrl:value.scriptUrl }
}

export function isMemedEnabledFor({ clinicId, professionalId } = {}) {
  const value = config()
  if (!value.enabled || !value.apiKey || !value.secretKey) return false
  const clinicAllowed = value.clinicIds.length === 0 || value.clinicIds.includes(String(clinicId || ''))
  const professionalAllowed = value.professionalIds.length === 0 || value.professionalIds.includes(String(professionalId || ''))
  return clinicAllowed && professionalAllowed
}

function integrationError(message, statusCode = 502, publicCode = 'MEMED_PROVIDER_ERROR') {
  return Object.assign(new Error(message), { statusCode, publicCode })
}

function maskIdentifier(value) {
  const text = String(value || '')
  if (text.length <= 8) return '***'
  return `${text.slice(0, 4)}…${text.slice(-4)}`
}

async function memedRequest(path, { method = 'GET', token = '', body, bearer = false } = {}) {
  const value = config()
  if (!value.apiKey || !value.secretKey) throw integrationError('Integração Memed não configurada.', 503, 'MEMED_NOT_CONFIGURED')
  const url = new URL(`${value.apiUrl}/${String(path).replace(/^\//, '')}`)
  if (!bearer) {
    url.searchParams.set('api-key', value.apiKey)
    url.searchParams.set('secret-key', value.secretKey)
  }
  if (token) url.searchParams.set('token', token)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), value.timeoutMs)
  try {
    const response = await fetch(url, {
      method,
      signal:controller.signal,
      headers:{ Accept:'application/vnd.api+json', 'Content-Type':'application/json', ...(bearer && token ? { Authorization:`Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body:JSON.stringify(body) }),
    })
    const text = await response.text()
    let parsed = null
    try { parsed = text ? JSON.parse(text) : null } catch { parsed = null }
    if (!response.ok) {
      const detail = parsed?.errors?.[0]?.detail || parsed?.errors?.[0]?.title
      throw Object.assign(
        integrationError(detail || 'A Memed recusou a solicitação.', response.status >= 500 ? 502 : 422, 'MEMED_PROVIDER_REJECTED'),
        { providerStatus:response.status },
      )
    }
    return parsed
  } catch (error) {
    if (error?.name === 'AbortError') throw integrationError('A Memed demorou para responder.', 504, 'MEMED_TIMEOUT')
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

export async function findMemedPrescriber(identifier) {
  const result = await memedRequest(`sinapse-prescricao/usuarios/${encodeURIComponent(identifier)}`)
  const data = result?.data || {}
  const attributes = data.attributes || {}
  return { id:data.id || null, ...attributes }
}

const BRAZILIAN_STATES = 'AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO'

// A Memed só procura por CPF (11 números), registro + UF ("12345SP") ou pelo
// external ID. Aceita aqui as formas como as pessoas escrevem CPF e CRM.
export function memedIdentifierCandidates(value) {
  const raw = String(value || '').trim()
  if (!raw) return []
  if (/^[\d.\s/-]+$/.test(raw) && digits(raw).length === 11) return [digits(raw)]
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').replace('CRM', '')
  const registration = compact.match(new RegExp(`^(\\d{1,10})(${BRAZILIAN_STATES})$`))
    || compact.match(new RegExp(`^(${BRAZILIAN_STATES})(\\d{1,10})$`))?.map((part, index, all) => index === 1 ? all[2] : index === 2 ? all[1] : part)
  if (!registration) return [raw]
  const [, number, state] = registration
  // Alguns cadastros guardam o CRM sem os zeros à esquerda.
  return [...new Set([`${number}${state}`, `${number.replace(/^0+(?=\d)/, '')}${state}`])]
}

export async function findMemedPrescriberByIdentifier(value) {
  for (const identifier of memedIdentifierCandidates(value)) {
    try {
      const prescriber = await findMemedPrescriber(identifier)
      if (prescriber?.token) return prescriber
    } catch (error) {
      if (error?.providerStatus !== 404) throw memedLookupError(error)
    }
  }
  return null
}

// Só "404" quer dizer que a conta não existe. Chave recusada ou Memed fora do ar
// não podem virar "não está cadastrado": levaria a criar outra conta à toa.
function memedLookupError(error) {
  const status = Number(error?.providerStatus) || 0
  if (!status) return error
  if ([401, 403].includes(status)) return integrationError('A Memed recusou o acesso do SurgiMetrics, então não deu para procurar a conta. Avise o suporte do SurgiMetrics.', 502, 'MEMED_CREDENTIALS_REJECTED')
  if (status === 429 || status >= 500) return integrationError('A Memed não respondeu agora, então não deu para procurar a conta. Tente de novo em alguns minutos.', 502, 'MEMED_UNAVAILABLE')
  return integrationError('A Memed não aceitou esse dado. Confira o CPF ou o CRM com a UF.', 422, 'MEMED_IDENTIFIER_REJECTED')
}

function profilePrescriberAttributes(profile, userId) {
  const doctor = profile?.doctor || {}
  const nameParts = String(doctor.fullName || '').trim().split(/\s+/).filter(Boolean)
  const registration = parseMemedRegistration(doctor.registrationId, doctor.registrationNumber, doctor.registrationState)
  const birthDate = String(doctor.birthDate || '').trim()
  const normalizedBirthDate = birthDate.match(/^\d{4}-\d{2}-\d{2}$/)
    ? `${birthDate.slice(8, 10)}/${birthDate.slice(5, 7)}/${birthDate.slice(0, 4)}`
    : birthDate
  return {
    nome:nameParts.shift() || '', sobrenome:nameParts.join(' '), cpf:doctor.cpf || '',
    data_nascimento:normalizedBirthDate, sexo:doctor.sex || '', crm:registration?.number || '',
    uf:registration?.state || '', email:doctor.email || '', telefone:doctor.phone || '',
    especialidade:doctor.specialty || '', external_id:String(userId || ''),
  }
}

function parseMemedRegistration(value, fallbackNumber = '', fallbackState = '') {
  const text = String(value || '').trim().toUpperCase()
  const prefixedState = text.match(/^CRM\s*[-/]?\s*([A-Z]{2})\s+(\d+)$/)
  if (prefixedState) return { number:prefixedState[2], state:prefixedState[1] }
  const numberState = text.match(/^(?:CRM\s*)?(\d+)\s*[-/]?\s*([A-Z]{2})$/)
  if (numberState) return { number:numberState[1], state:numberState[2] }
  const state = String(fallbackState || '').trim().toUpperCase() || text.match(new RegExp(`\\b(${BRAZILIAN_STATES})\\b`))?.[1] || ''
  const number = String(fallbackNumber || '').replace(/\D/g, '') || text.match(/\d{4,10}/)?.[0] || ''
  return number && state ? { number, state } : null
}

async function findLinkedMemedPrescriber(linked) {
  const identifiers = [...new Set([linked?.external_id]
    .map(value => String(value || '').trim())
    .filter(Boolean))]
  const attempts = []
  for (const identifier of identifiers) {
    try {
      const prescriber = await findMemedPrescriber(identifier)
      if (prescriber?.token) return prescriber
      attempts.push({ identifier:maskIdentifier(identifier), result:'token_missing' })
    } catch (error) {
      attempts.push({ identifier:maskIdentifier(identifier), result:error?.publicCode || 'provider_error' })
    }
  }
  return { prescriber:null, attempts }
}

function profileIdentifiers(profile) {
  const doctor = profile?.doctor || {}
  const registration = parseMemedRegistration(doctor.registrationId, doctor.registrationNumber, doctor.registrationState)
  const identifiers = []
  if (registration) identifiers.push(`${registration.number}${registration.state}`)
  const cpf = String(doctor.cpf || '').replace(/\D/g, '')
  if (cpf) identifiers.push(cpf)
  return identifiers
}

async function findLinkedMemedPrescriberWithProfile(linked, userId) {
  const linkedResult = await findLinkedMemedPrescriber(linked)
  if (linkedResult?.prescriber?.token) return linkedResult.prescriber

  let profile = null
  try {
    const encrypted = await fetchEncryptedProfile(userId)
    profile = decryptPayload(encrypted?.encrypted_payload)
  } catch (error) {
    console.warn('[Memed] não foi possível consultar identificadores do perfil', { code:error?.code || error?.message || 'profile_error' })
  }

  const attempts = linkedResult?.attempts || []
  for (const identifier of profileIdentifiers(profile)) {
    if (attempts.some(attempt => attempt.identifier === maskIdentifier(identifier))) continue
    try {
      const prescriber = await findMemedPrescriber(identifier)
      if (prescriber?.token) return prescriber
      attempts.push({ identifier:maskIdentifier(identifier), result:'token_missing' })
    } catch (error) {
      attempts.push({ identifier:maskIdentifier(identifier), result:error?.publicCode || 'provider_error' })
    }
  }
  console.warn('[Memed] prescritor não localizado', {
    environment:config().environment,
    apiHost:new URL(config().apiUrl).host,
    attempts,
  })
  if (attempts.length) throw integrationError(
    `A Memed não localizou o prescritor pelos identificadores vinculados (${attempts.map(attempt => attempt.identifier).join(', ')}).`,
    422,
    'MEMED_PRESCRIBER_LOOKUP_FAILED',
  )
  return null
}

export async function createMemedPrescriber(attributes, relationships = {}) {
  const result = await memedRequest('sinapse-prescricao/usuarios', {
    method:'POST',
    body:{ data:{ type:'usuarios', attributes, ...(Object.keys(relationships).length ? { relationships } : {}) } },
  })
  const data = result?.data || {}
  return { id:data.id || null, ...(data.attributes || {}) }
}

async function saveLinkedMemedPrescriber({ admin, ownerId, clinicId, professionalUserId, prescriber }) {
  const externalId = String(prescriber.external_id || prescriber.id || '')
  const { data, error } = await admin.from('memed_prescribers').upsert({
    user_id:ownerId, clinic_id:clinicId, professional_user_id:professionalUserId,
    external_id:externalId, provider_user_id:prescriber.id ? String(prescriber.id) : null,
    status:'linked', last_synced_at:new Date().toISOString(), updated_at:new Date().toISOString(),
  }, { onConflict:'user_id,professional_user_id' }).select('professional_user_id, external_id, provider_user_id, status, last_synced_at').single()
  if (error) throw error
  return data
}

function memedProviderProfile(prescriber) {
  return { name:prescriber.nome, surname:prescriber.sobrenome, cpf:prescriber.cpf, crm:prescriber.crm, uf:prescriber.uf }
}

export async function getMemedPrescriptionHistory(token, query = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== '') params.set(key, value)
  const suffix = params.toString() ? `?${params.toString()}` : ''
  return memedRequest(`prescricoes/${suffix}`, { token })
}

function memedHistoryCollection(result) {
  const candidates = [
    result?.data,
    result?.data?.data,
    result?.prescricoes,
    result?.prescriptions,
    result?.items,
    result?.results,
  ]
  return candidates.find(value => Array.isArray(value)) || []
}

function normalizeText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function digits(value) { return String(value || '').replace(/\D/g, '') }

function firstValue(source, keys) {
  const values = []
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(visit)
    for (const [key, value] of Object.entries(node)) {
      const normalizedKey = normalizeText(key).replace(/[^a-z0-9]/g, '')
      if (keys.includes(normalizedKey) && (typeof value === 'string' || typeof value === 'number')) values.push(value)
      if (value && typeof value === 'object') visit(value)
    }
  }
  visit(source)
  return values.find(value => String(value).trim()) || ''
}

function memedHistoryRow(row) {
  const resource = row?.data && typeof row.data === 'object' ? row.data : row
  const attributes = resource?.attributes || row?.attributes || row || {}
  const externalId = String(resource?.id || row?.id || attributes.id || attributes.prescriptionUuid || attributes.prescription_uuid || attributes.uuid || attributes.prescriptionId || attributes.prescription_id || '').trim()
  const patient = attributes.patient || attributes.paciente || attributes.patientData || attributes.pacienteData || attributes
  return {
    externalId,
    issueDate:normalizeIssueDate(attributes.prescriptionDate || attributes.prescription_date || attributes.date || attributes.createdAt || attributes.created_at),
    patientName:String(firstValue(patient, ['patientname', 'pacientename', 'fullname', 'name', 'nome']) || '').trim(),
    patientCpf:digits(firstValue(patient, ['patientcpf', 'pacientecpf', 'cpf', 'document', 'documentnumber'])),
    patientPhone:digits(firstValue(patient, ['patientphone', 'pacientetelefone', 'phone', 'telefone', 'mobile', 'celular'])),
    patientEmail:String(firstValue(patient, ['patientemail', 'pacienteemail', 'email', 'mail']) || '').trim().toLowerCase(),
    raw:row,
  }
}

async function fetchMemedHistoryPages(token, initialDate, finalDate) {
  const rows = []
  for (let offset = 0; offset < 1000; offset += 100) {
    const result = await getMemedPrescriptionHistory(token, { initialDate, finalDate, 'page[limit]':100, 'page[offset]':offset })
    const page = memedHistoryCollection(result)
    rows.push(...page)
    if (page.length < 100) break
  }
  return rows.map(memedHistoryRow).filter(row => row.externalId)
}

async function getMemedHistoryHint(token) {
  const result = await getMemedPrescriptionHistory(token, { 'page[limit]':1, 'page[offset]':0 })
  const latest = memedHistoryCollection(result).map(memedHistoryRow).find(row => row.externalId)
  return latest ? { latestIssueDate:latest.issueDate } : null
}

async function getHistoryContext({ admin, scope }) {
  const linked = await getClinicLinkedMemedPrescriber(admin, scope.ownerId)
  if (!linked?.external_id && !linked?.provider_user_id) throw integrationError('Prescritor Memed não está vinculado.', 409, 'MEMED_PRESCRIBER_NOT_LINKED')
  const linkedUserId = linked.professional_user_id || scope.ownerId
  const prescriber = await findLinkedMemedPrescriberWithProfile(linked, linkedUserId)
  if (!prescriber?.token) throw integrationError('Não foi possível obter o token atualizado do prescritor.', 502, 'MEMED_TOKEN_MISSING')
  const { data:patients, error } = await admin.from('patients')
    .select('id, full_name, cpf, phone, email, date_of_birth, address_street, address_number, address_city, address_state')
    .eq('user_id', scope.ownerId).eq('active', true)
  if (error) throw error
  const { data:documents, error:documentsError } = await admin.from('clinical_documents')
    .select('provider_external_id').eq('user_id', scope.ownerId).eq('provider', 'memed')
  if (documentsError) throw documentsError
  return { prescriber, patients:patients || [], imported:new Set((documents || []).map(item => String(item.provider_external_id || ''))) }
}

function matchMemedPatient(row, patients) {
  const candidates = []
  if (row.patientCpf) candidates.push(...patients.filter(patient => digits(patient.cpf) === row.patientCpf))
  if (!candidates.length && row.patientPhone) candidates.push(...patients.filter(patient => digits(patient.phone) === row.patientPhone))
  if (!candidates.length && row.patientEmail) candidates.push(...patients.filter(patient => String(patient.email || '').trim().toLowerCase() === row.patientEmail))
  if (!candidates.length && row.patientName) candidates.push(...patients.filter(patient => normalizeText(patient.full_name) === normalizeText(row.patientName)))
  const unique = [...new Map(candidates.map(patient => [patient.id, patient])).values()]
  return unique.length === 1 ? { patient:unique[0], match:'exact' } : unique.length > 1 ? { match:'ambiguous', candidates:unique.map(patient => ({ id:patient.id, name:patient.full_name })) } : { match:'unmatched' }
}

async function prepareMemedHistory({ req, scope, admin, initialDate, finalDate }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(initialDate) || !/^\d{4}-\d{2}-\d{2}$/.test(finalDate) || initialDate > finalDate) {
    throw integrationError('Informe um período válido no formato AAAA-MM-DD.', 422, 'MEMED_HISTORY_PERIOD_INVALID')
  }
  const context = await getHistoryContext({ admin, scope })
  const rows = await fetchMemedHistoryPages(context.prescriber.token, initialDate, finalDate)
  const preparedRows = rows.map(row => ({
    externalId:row.externalId, issueDate:row.issueDate, patientName:row.patientName, patientCpf:row.patientCpf,
    patientPhone:row.patientPhone, patientEmail:row.patientEmail, alreadyImported:context.imported.has(row.externalId),
    ...matchMemedPatient(row, context.patients),
  }))
  const hint = preparedRows.length ? null : await getMemedHistoryHint(context.prescriber.token).catch(() => null)
  return {
    rows:preparedRows,
    latestIssueDate:hint?.latestIssueDate || null,
    outsideSelectedPeriod:Boolean(hint?.latestIssueDate && (hint.latestIssueDate < initialDate || hint.latestIssueDate > finalDate)),
  }
}

function publicMemedHistoryRows(rows) {
  return rows.map(({ patient, ...row }) => ({
    ...row,
    matchedPatientName:patient?.full_name || null,
  }))
}

function prescriptionItems(payload) {
  const value = payload?.data?.attributes || payload?.data || payload || {}
  const items = value.medicamentos || value.medications || value.items || []
  return Array.isArray(items) ? items.map(item => ({
    id:item?.id || null, name:item?.nome || item?.name || item?.titulo || item?.title || '',
    directions:item?.sanitized_posology || item?.posologia || item?.directions || '', quantity:item?.quantidade ?? item?.quantity ?? null,
    unit:item?.unit || null, type:item?.tipo || item?.type || null, form:item?.receituario || item?.form || null,
  })) : []
}

async function importMemedHistory({ req, user, scope, admin, initialDate, finalDate }) {
  const prepared = await prepareMemedHistory({ req, scope, admin, initialDate, finalDate })
  const rows = prepared.rows
  const context = await getHistoryContext({ admin, scope })
  const imported = [], skipped = [], conflicts = [], errors = []
  for (const row of rows) {
    if (row.alreadyImported) { skipped.push(row.externalId); continue }
    if (row.match !== 'exact') { conflicts.push(row); continue }
    try {
      const full = await getMemedPrescription(row.externalId, context.prescriber.token).catch(() => null)
      const verified = full?.data?.attributes || full?.data || full || {}
      const issueDate = normalizeIssueDate(verified.prescriptionDate || verified.prescription_date || row.issueDate)
      const documentData = { provider:'memed', external_id:row.externalId, event_type:'history_import', source:'memed_history_import', prescription:{ prescriptionUuid:row.externalId, prescriptionDate:issueDate, items:prescriptionItems(full) } }
      const digitalLink = await getMemedPrescriptionLink(row.externalId, context.prescriber.token).catch(() => ({ url:null, unlockCode:null }))
      const { data:document, error } = await admin.from('clinical_documents').insert({
        user_id:scope.ownerId, patient_id:row.patient.id, created_by:user.id, document_type:'memed_prescription', issue_date:issueDate,
        document_data:documentData, patient_name:row.patient.full_name, patient_cpf:row.patient.cpf || null,
        patient_address:[row.patient.address_street, row.patient.address_number, row.patient.address_city, row.patient.address_state].filter(Boolean).join(', '),
        author_name:context.prescriber.nome ? [context.prescriber.nome, context.prescriber.sobrenome].filter(Boolean).join(' ') : 'Prescritor Memed',
        author_registration:context.prescriber.crm || 'MEMED', author_council:'CRM', issuer_contact:'', issuer_address:'', clinic_name:scope.clinicName || null,
        request_id:crypto.randomUUID(), request_fingerprint:`memed-history:${row.externalId}`, provider:'memed', provider_external_id:row.externalId,
        provider_status:'imported', provider_pdf_url:null, provider_link:digitalLink.url || null, provider_unlock_code:digitalLink.unlockCode || null,
        provider_emitted_at:`${issueDate}T00:00:00.000Z`, encounter_id:null,
      }).select('id').single()
      if (error) throw error
      await admin.from('clinical_document_provider_events').upsert({ user_id:scope.ownerId, clinic_id:scope.clinicId, document_id:document.id, provider:'memed', external_id:row.externalId, event_type:'history_import', event_data:documentData }, { onConflict:'user_id,provider,external_id,event_type', ignoreDuplicates:true })
      imported.push({ externalId:row.externalId, documentId:document.id, patientId:row.patient.id })
    } catch (error) {
      if (String(error?.code || '') === '23505') skipped.push(row.externalId)
      else errors.push({ externalId:row.externalId, message:'Não foi possível importar esta receita.' })
    }
  }
  return { ok:true, period:{ initialDate, finalDate }, found:rows.length, imported, skipped, conflicts, errors }
}

// Assinatura digital como a Memed informa: true, false ou null (não informou).
// Nunca presumimos "assinada" só porque a receita veio da Memed.
export function memedSignatureFrom(value) {
  const read = candidate => {
    if ([true, 1, '1', 'true'].includes(candidate)) return true
    if ([false, 0, '0', 'false'].includes(candidate)) return false
    return null
  }
  const nodes = []
  const collect = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(collect); return }
    nodes.push(node)
    collect(node.data)
    collect(node.attributes)
    collect(node.prescricao)
    collect(node.documents)
    collect(node.documentos)
  }
  collect(value)
  const states = nodes.map(node => read(node.signed)).filter(state => state !== null)
  if (!states.length) return null
  // Com mais de um documento, só é "assinada" se todos estiverem assinados.
  return states.every(Boolean)
}

export async function getMemedPrescriptionDocument(id, token) {
  const result = await memedRequest(`prescricoes/${encodeURIComponent(id)}/url-document/full`, { token })
  return { url:extractMemedUrl(result), signed:memedSignatureFrom(result) }
}

export async function getMemedPrescription(id, token) {
  return memedRequest(`prescricoes/${encodeURIComponent(id)}?structuredDocuments=true`, { token, bearer:true })
}

export async function getMemedPrescriptionLink(id, token) {
  const result = await memedRequest(`prescricoes/${encodeURIComponent(id)}/get-digital-prescription-link`, { token })
  const attributes = result?.data?.attributes || result?.data || result || {}
  return {
    url:extractMemedUrl(result),
    unlockCode:attributes.code || attributes.unlock_code || attributes.unlockCode || null,
  }
}

function extractMemedUrl(value) {
  const preferredKeys = /(^|_)(url|link|pdf|download|receita|prescription)(_|$)/i
  const candidates = []
  const visit = (node, key = '') => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(item => visit(item, key))
    for (const [childKey, childValue] of Object.entries(node)) {
      if (typeof childValue === 'string' && /^https?:\/\//i.test(childValue)) {
        candidates.push({ value:childValue, preferred:preferredKeys.test(childKey) })
      } else if (childValue && typeof childValue === 'object') {
        visit(childValue, childKey)
      }
    }
  }
  visit(value)
  return candidates.sort((a, b) => Number(b.preferred) - Number(a.preferred))[0]?.value || null
}

async function downloadMemedPdf(url) {
  if (!url) return null
  const parsed = new URL(url)
  if (!/(^|\.)memed\.com\.br$/i.test(parsed.hostname)) throw integrationError('A Memed retornou uma URL de documento fora do domínio oficial.', 502, 'MEMED_DOCUMENT_HOST_INVALID')
  const response = await fetch(url, { headers:{ Accept:'application/pdf' } })
  const contentType = String(response.headers.get('content-type') || '').toLowerCase()
  if (!response.ok || !contentType.includes('application/pdf')) throw integrationError('A Memed não retornou o PDF da prescrição.', 502, 'MEMED_PDF_NOT_AVAILABLE')
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length < 5 || buffer.length > 20 * 1024 * 1024 || buffer.subarray(0, 5).toString() !== '%PDF-') throw integrationError('O arquivo retornado pela Memed não é um PDF válido.', 502, 'MEMED_PDF_INVALID')
  return buffer
}

async function persistMemedPdf({ admin, userId, patientId, externalId, issueDate, pdf, fileName }) {
  if (!pdf) return null
  const assetId = crypto.randomUUID()
  const objectPath = `${userId}/${patientId}/${assetId}/memed-${externalId}.pdf`
  const hash = crypto.createHash('sha256').update(pdf).digest('hex')
  const { error:uploadError } = await admin.storage.from('clinical-assets').upload(objectPath, pdf, { contentType:'application/pdf', upsert:false, cacheControl:'31536000' })
  if (uploadError) throw uploadError
  const { error:assetError } = await admin.from('clinical_assets').insert({
    id:assetId, user_id:userId, patient_id:patientId, created_by:userId, asset_kind:'document', stage:'neutral',
    captured_on:issueDate, bucket_id:'clinical-assets', object_path:objectPath, file_name:fileName,
    expected_mime_type:'application/pdf', expected_file_size:pdf.length, observed_mime_type:'application/pdf', file_size:pdf.length,
    client_sha256:hash, status:'available', completed_at:new Date().toISOString(),
  })
  if (assetError) {
    await admin.storage.from('clinical-assets').remove([objectPath]).catch(() => {})
    throw assetError
  }
  return assetId
}

// Documento clínico emitido é imutável no banco (só pode ser arquivado). Por
// isso o arquivo e a situação da assinatura, que chegam depois da emissão,
// ficam num evento próprio, ao lado do documento, sem tocar no registro.
const MEMED_FILE_EVENT = 'document_file'

async function readMemedFileState(admin, ownerId, document) {
  const { data, error } = await admin.from('clinical_document_provider_events').select('event_data')
    .eq('user_id', ownerId).eq('provider', 'memed').eq('external_id', document.provider_external_id).eq('event_type', MEMED_FILE_EVENT).maybeSingle()
  if (error) throw error
  const stored = document.document_data || {}
  return {
    assetId:data?.event_data?.pdf_asset_id || stored.pdf_asset_id || null,
    signed:data?.event_data?.signed ?? stored.signed ?? null,
  }
}

// Roda depois que a receita já está registrada: nenhuma falha aqui pode
// impedir ou desfazer o registro no prontuário.
async function syncMemedDocumentFile({ admin, scope, document, token }) {
  const externalId = document.provider_external_id
  const current = await readMemedFileState(admin, scope.ownerId, document)
  const prescriptionId = await resolveMemedPrescriptionId(externalId, token)
  const remote = await getMemedPrescriptionDocument(prescriptionId, token).catch(() => ({ url:null, signed:null }))
  let signed = remote.signed ?? current.signed
  let assetId = current.assetId
  // Um PDF guardado antes da assinatura é trocado pelo assinado; o anterior
  // continua no prontuário como arquivado, nunca apagado.
  const becameSigned = signed === true && current.signed !== true
  if (remote.url && (!assetId || becameSigned)) {
    try {
      const pdf = await downloadMemedPdf(remote.url)
      assetId = await persistMemedPdf({
        admin, userId:scope.ownerId, patientId:document.patient_id,
        externalId, issueDate:document.issue_date, pdf, fileName:`prescricao-memed-${externalId}.pdf`,
      })
    } catch (error) {
      console.error('[memed] PDF ainda não guardado', { documentId:document.id, code:error?.publicCode || error?.code || 'unknown' })
      // Não anuncia "assinada" enquanto o arquivo guardado for o anterior à
      // assinatura: a próxima abertura tenta de novo.
      if (current.assetId && becameSigned) signed = current.signed
    }
  }
  if (assetId !== current.assetId || signed !== current.signed) {
    const { error } = await admin.from('clinical_document_provider_events').upsert({
      user_id:scope.ownerId, clinic_id:scope.clinicId, document_id:document.id, provider:'memed', external_id:externalId,
      event_type:MEMED_FILE_EVENT, event_data:{ pdf_asset_id:assetId, signed, checked_at:new Date().toISOString() },
    }, { onConflict:'user_id,provider,external_id,event_type' })
    if (error) throw error
    if (current.assetId && assetId !== current.assetId) {
      await admin.from('clinical_assets').update({ status:'archived', archived_at:new Date().toISOString() }).eq('id', current.assetId).eq('user_id', scope.ownerId)
    }
  }
  return { assetId, signed, prescriptionId, url:remote.url }
}

async function signedMemedAssetUrl(admin, ownerId, assetId) {
  if (!assetId) return null
  const { data:asset } = await admin.from('clinical_assets').select('bucket_id, object_path').eq('id', assetId).eq('user_id', ownerId).eq('status', 'available').maybeSingle()
  if (!asset) return null
  const { data:signed } = await admin.storage.from(asset.bucket_id).createSignedUrl(asset.object_path, 300)
  return signed?.signedUrl || null
}

export async function deleteMemedPrescription(id, token) {
  return memedRequest(`prescricoes/${encodeURIComponent(id)}`, { method:'DELETE', token })
}

async function resolveMemedPrescriptionId(identifier, token) {
  const requested = String(identifier || '').trim()
  if (!requested) return null
  const history = await getMemedPrescriptionHistory(token).catch(() => null)
  const rows = Array.isArray(history?.data) ? history.data : []
  const match = rows.find(row => {
    const attributes = row?.attributes || {}
    return [row?.id, attributes.id, attributes.prescriptionUuid, attributes.prescription_uuid, attributes.uuid]
      .some(value => String(value || '').trim() === requested)
  })
  return String(match?.id || match?.attributes?.id || requested)
}

async function resolveScope(userId) {
  const admin = getAdminSupabase()
  const { data:owned } = await admin.from('clinics').select('id, name').eq('owner_id', userId).order('created_at', { ascending:true }).limit(1)
  if (owned?.[0]) return { ownerId:userId, clinicId:owned[0].id, clinicName:owned[0].name || '', isOwner:true, role:'admin', clinicalAccess:true }
  const { data:members } = await admin.from('clinic_members').select('clinic_id, role, clinical_access, clinics!inner(id, owner_id, name)').eq('user_id', userId).order('created_at', { ascending:true }).limit(1)
  const member = members?.[0]
  if (!member?.clinics) throw integrationError('Clínica não encontrada.', 403, 'CLINIC_SCOPE_REQUIRED')
  return { ownerId:member.clinics.owner_id, clinicId:member.clinic_id, clinicName:member.clinics.name || '', isOwner:false, role:member.role, clinicalAccess:member.clinical_access === true }
}

async function requireMemedContext(req) {
  const user = await getAuthenticatedUser(req)
  const scope = await resolveScope(user.id)
  if (!scope.clinicalAccess) throw integrationError('Profissional sem permissão clínica.', 403, 'CLINICAL_ACCESS_REQUIRED')
  if (!isMemedEnabledFor({ clinicId:scope.clinicId, professionalId:scope.ownerId })) throw integrationError('A integração Memed está desativada para esta clínica.', 403, 'MEMED_DISABLED')
  return { user, scope, admin:getAdminSupabase() }
}

async function getClinicLinkedMemedPrescriber(admin, ownerId) {
  const { data, error } = await admin.from('memed_prescribers')
    .select('professional_user_id, external_id, provider_user_id, status, last_synced_at')
    .eq('user_id', ownerId)
    .eq('status', 'linked')
    .order('created_at', { ascending:true })
    .limit(1)
  if (error) throw error
  return data?.[0] || null
}

export async function memedPrescriberAction(req) {
  const { user, scope, admin } = await requireMemedContext(req)
  const action = req.body?.mode || 'status'
  if (action === 'status') {
    const data = await getClinicLinkedMemedPrescriber(admin, scope.ownerId)
    return { integration:memedPublicConfig(), linked:Boolean(data), prescriber:data || null }
  }
  if (action === 'link') {
    const identifier = String(req.body?.identifier || '').trim()
    if (!identifier || identifier.length > 255) throw integrationError('Informe o CPF ou o CRM com a UF.', 422, 'MEMED_IDENTIFIER_REQUIRED')
    if (identifier.includes('@')) throw integrationError('A Memed não procura por e-mail. Informe o CPF ou o CRM com a UF.', 422, 'MEMED_IDENTIFIER_FORMAT')
    if (/^(?:CRM)?[\s.:/-]*[\d.\s/-]+$/i.test(identifier) && digits(identifier).length !== 11) throw integrationError('Se for o CRM, inclua a UF, como 12345GO. Se for o CPF, confira se tem 11 números.', 422, 'MEMED_IDENTIFIER_FORMAT')
    const prescriber = await findMemedPrescriberByIdentifier(identifier)
    if (!prescriber) throw integrationError('Não achamos esse profissional entre as contas ligadas ao SurgiMetrics. Se ele já usa a Memed pelo site ou aplicativo, isso é esperado: cadastre por aqui e depois ligue as duas contas.', 422, 'MEMED_PRESCRIBER_NOT_REGISTERED')
    const data = await saveLinkedMemedPrescriber({ admin, ownerId:scope.ownerId, clinicId:scope.clinicId, professionalUserId:user.id, prescriber:{ ...prescriber, external_id:prescriber.external_id || memedIdentifierCandidates(identifier)[0] } })
    return { integration:memedPublicConfig(), prescriber:data, token:prescriber.token, providerProfile:memedProviderProfile(prescriber) }
  }
  if (action === 'register') {
    const encrypted = await fetchEncryptedProfile(user.id)
    const profile = decryptPayload(encrypted?.encrypted_payload)
    const attributes = normalizePrescriberAttributes(profilePrescriberAttributes(profile, user.id))
    const prescriber = await createMemedPrescriber(attributes)
    if (!prescriber?.token) throw integrationError('A Memed não retornou um token válido para o prescritor cadastrado.', 502, 'MEMED_TOKEN_MISSING')
    const data = await saveLinkedMemedPrescriber({ admin, ownerId:scope.ownerId, clinicId:scope.clinicId, professionalUserId:user.id, prescriber })
    return { integration:memedPublicConfig(), prescriber:data, token:prescriber.token, providerProfile:memedProviderProfile(prescriber) }
  }
  if (action === 'create') {
    const value = config()
    if (value.environment !== 'homologacao') throw integrationError('O cadastro automático de prescritor está disponível somente na homologação.', 403, 'MEMED_HOMOLOGATION_ONLY')
    const attributes = normalizePrescriberAttributes(req.body?.prescriber || {})
    const prescriber = await createMemedPrescriber(attributes)
    if (!prescriber?.token) throw integrationError('A Memed não retornou um token válido para o prescritor cadastrado.', 502, 'MEMED_TOKEN_MISSING')
    const externalId = String(prescriber.external_id || attributes.external_id)
    const { data, error } = await admin.from('memed_prescribers').upsert({
      user_id:scope.ownerId, clinic_id:scope.clinicId, professional_user_id:user.id,
      external_id:externalId, provider_user_id:prescriber.id ? String(prescriber.id) : null,
      status:'linked', last_synced_at:new Date().toISOString(), updated_at:new Date().toISOString(),
    }, { onConflict:'user_id,professional_user_id' }).select('professional_user_id, external_id, provider_user_id, status, last_synced_at').single()
    if (error) throw error
    return { integration:memedPublicConfig(), prescriber:data, providerProfile:{ name:prescriber.nome, surname:prescriber.sobrenome, cpf:prescriber.cpf, crm:prescriber.crm, uf:prescriber.uf } }
  }
  if (action === 'token') {
    const linked = await getClinicLinkedMemedPrescriber(admin, scope.ownerId)
    if (!linked?.external_id && !linked?.provider_user_id) throw integrationError('Vincule a conta Memed antes de abrir a prescrição.', 409, 'MEMED_PRESCRIBER_NOT_LINKED')
    const linkedUserId = linked.professional_user_id || scope.ownerId
    const prescriber = await findLinkedMemedPrescriberWithProfile(linked, linkedUserId)
    if (!prescriber?.token) throw integrationError('Não foi possível obter o token atualizado do prescritor.', 502, 'MEMED_TOKEN_MISSING')
    return { integration:memedPublicConfig(), token:prescriber.token, scriptUrl:config().scriptUrl }
  }
  if (action === 'document-link') {
    const documentId = String(req.body?.documentId || '').trim()
    if (!documentId) throw integrationError('Documento Memed não informado.', 422, 'MEMED_DOCUMENT_REQUIRED')
    const { data:document } = await admin.from('clinical_documents')
      .select('id, patient_id, issue_date, provider, provider_external_id, provider_pdf_url, provider_link, provider_unlock_code, document_data')
      .eq('id', documentId).eq('user_id', scope.ownerId).eq('provider', 'memed').maybeSingle()
    if (!document?.provider_external_id) throw integrationError('Receita Memed não encontrada.', 404, 'MEMED_DOCUMENT_NOT_FOUND')
    const stored = await readMemedFileState(admin, scope.ownerId, document)
    const storedUrl = await signedMemedAssetUrl(admin, scope.ownerId, stored.assetId)
    if (storedUrl && stored.signed === true) return { kind:'pdf', url:storedUrl, unlockCode:null, signed:true }
    // Sem PDF, ou ainda sem assinatura confirmada: pergunta de novo à Memed. Se
    // ela não responder, a via já guardada no prontuário continua abrindo.
    try {
      const linked = await getClinicLinkedMemedPrescriber(admin, scope.ownerId)
      if (!linked) throw integrationError('Vincule a conta Memed para abrir esta receita.', 409, 'MEMED_PRESCRIBER_NOT_LINKED')
      const prescriber = await findLinkedMemedPrescriberWithProfile(linked, linked.professional_user_id || scope.ownerId)
      if (!prescriber?.token) throw integrationError('Não foi possível obter o token atualizado do prescritor.', 502, 'MEMED_TOKEN_MISSING')
      const synced = await syncMemedDocumentFile({ admin, scope, document, token:prescriber.token })
      const freshUrl = await signedMemedAssetUrl(admin, scope.ownerId, synced.assetId)
      if (freshUrl) return { kind:'pdf', url:freshUrl, unlockCode:null, signed:synced.signed }
      const digitalLink = await getMemedPrescriptionLink(synced.prescriptionId, prescriber.token).catch(() => ({ url:null, unlockCode:null }))
      const structured = !synced.url && !digitalLink.url
        ? await getMemedPrescription(synced.prescriptionId, prescriber.token).catch(() => null)
        : null
      const url = digitalLink.url || synced.url || extractMemedUrl(structured) || document.provider_pdf_url || document.provider_link
      if (!url) throw integrationError('A Memed não retornou uma URL para esta receita.', 502, 'MEMED_DOCUMENT_URL_MISSING')
      return { kind:'page', url, unlockCode:digitalLink.unlockCode || document.provider_unlock_code || null, signed:synced.signed }
    } catch (error) {
      if (storedUrl) return { kind:'pdf', url:storedUrl, unlockCode:null, signed:stored.signed }
      throw error
    }
  }
  if (action === 'history-preview') {
    const initialDate = String(req.body?.initialDate || '').trim()
    const finalDate = String(req.body?.finalDate || '').trim()
    const prepared = await prepareMemedHistory({ req, scope, admin, initialDate, finalDate })
    const rows = prepared.rows
    return { ok:true, period:{ initialDate, finalDate }, found:rows.length, rows:publicMemedHistoryRows(rows), importable:rows.filter(row => row.match === 'exact' && !row.alreadyImported).length, alreadyImported:rows.filter(row => row.alreadyImported).length, conflicts:rows.filter(row => row.match !== 'exact').length, latestIssueDate:prepared.latestIssueDate, outsideSelectedPeriod:prepared.outsideSelectedPeriod }
  }
  if (action === 'history-import') {
    const initialDate = String(req.body?.initialDate || '').trim()
    const finalDate = String(req.body?.finalDate || '').trim()
    return importMemedHistory({ req, user, scope, admin, initialDate, finalDate })
  }
  if (action === 'event') return recordMemedPrescriptionEvent({ req, user, scope, admin })
  throw integrationError('Ação Memed inválida.', 400, 'MEMED_ACTION_INVALID')
}

function normalizePrescriberAttributes(raw = {}) {
  const attributes = {
    nome:String(raw.nome || '').trim(),
    sobrenome:String(raw.sobrenome || '').trim(),
    cpf:String(raw.cpf || '').replace(/\D/g, ''),
    data_nascimento:String(raw.data_nascimento || '').trim(),
    sexo:String(raw.sexo || '').trim().toUpperCase(),
    crm:String(raw.crm || '').replace(/\D/g, ''),
    uf:String(raw.uf || '').trim().toUpperCase(),
    email:String(raw.email || '').trim().toLowerCase(),
    telefone:String(raw.telefone || '').replace(/\D/g, ''),
    especialidade:String(raw.especialidade || '').trim(),
    external_id:String(raw.external_id || '').trim(),
  }
  const required = [['nome','nome'], ['sobrenome','sobrenome'], ['cpf','CPF'], ['data_nascimento','data de nascimento'], ['sexo','sexo'], ['crm','CRM'], ['uf','UF'], ['email','e-mail'], ['telefone','telefone'], ['especialidade','especialidade'], ['external_id','external_id']]
  const missing = required.find(([key]) => !attributes[key])
  if (missing) throw integrationError(`Informe o campo ${missing[1]} do prescritor.`, 422, 'MEMED_PRESCRIBER_FIELD_REQUIRED')
  if (!/^\d{11}$/.test(attributes.cpf)) throw integrationError('O CPF do prescritor deve conter 11 números.', 422, 'MEMED_PRESCRIBER_CPF_INVALID')
  if (!/^\d{4,10}$/.test(attributes.crm)) throw integrationError('O CRM do prescritor deve conter somente números.', 422, 'MEMED_PRESCRIBER_CRM_INVALID')
  if (!/^[A-Z]{2}$/.test(attributes.uf)) throw integrationError('A UF do prescritor deve ter duas letras.', 422, 'MEMED_PRESCRIBER_UF_INVALID')
  if (!/^[MF]$/.test(attributes.sexo)) throw integrationError('O sexo do prescritor deve ser M ou F.', 422, 'MEMED_PRESCRIBER_SEX_INVALID')
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(attributes.data_nascimento)) throw integrationError('A data de nascimento deve estar no formato DD/MM/AAAA.', 422, 'MEMED_PRESCRIBER_BIRTH_DATE_INVALID')
  const { crm, uf, ...rest } = attributes
  return { ...rest, board:{ board_code:'CRM', board_number:crm, board_state:uf } }
}

async function recordMemedPrescriptionEvent({ req, user, scope, admin }) {
  const patientId = String(req.body?.patientId || '')
  const eventType = String(req.body?.eventType || '')
  const payload = req.body?.payload || {}
  if (!patientId || !['prescricaoImpressa', 'prescricaoExcluida'].includes(eventType)) throw integrationError('Evento Memed inválido.', 422, 'MEMED_EVENT_INVALID')
  const { data:patient } = await admin.from('patients').select('id, user_id, full_name, cpf, date_of_birth, address_street, address_number, address_complement, address_district, address_city, address_state, address_zip').eq('id', patientId).eq('user_id', scope.ownerId).eq('active', true).maybeSingle()
  if (!patient) throw integrationError('Paciente fora do escopo da clínica.', 403, 'PATIENT_SCOPE_REQUIRED')
  const eventPrescription = payload?.prescricao || payload
  const externalId = String(payload?.prescriptionUuid || eventPrescription?.prescriptionUuid || payload?.id || '')
  if (!externalId) throw integrationError('Evento Memed sem identificador de prescrição.', 422, 'MEMED_EXTERNAL_ID_REQUIRED')
  const linked = await getClinicLinkedMemedPrescriber(admin, scope.ownerId)
  if (!linked?.external_id && !linked?.provider_user_id) throw integrationError('Prescritor Memed não está vinculado.', 409, 'MEMED_PRESCRIBER_NOT_LINKED')
  const linkedUserId = linked.professional_user_id || scope.ownerId
  const prescriber = await findLinkedMemedPrescriberWithProfile(linked, linkedUserId)
  if (!prescriber?.token) throw integrationError('Não foi possível obter o token atualizado do prescritor.', 502, 'MEMED_TOKEN_MISSING')
  // O evento prescricaoImpressa já é a confirmação oficial e contém a receita
  // completa. A consulta complementar serve apenas para enriquecer os dados;
  // ela não pode impedir o registro no prontuário quando a API estiver lenta
  // ou indisponível no ambiente de homologação.
  const official = eventType === 'prescricaoImpressa'
    ? await getMemedPrescription(externalId, prescriber.token).catch(() => null)
    : null
  const verified = official?.data?.attributes || official?.data || official || eventPrescription || {}
  const items = Array.isArray(verified.medicamentos) ? verified.medicamentos : []
  const issueDate = normalizeIssueDate(verified.prescriptionDate || verified.prescription_date || new Date().toISOString().slice(0, 10))
  const signed = eventType === 'prescricaoImpressa' ? (memedSignatureFrom(official) ?? memedSignatureFrom(payload)) : null
  const data = { provider:'memed', external_id:externalId, event_type:eventType, signed, prescription: { prescriptionUuid:externalId, prescriptionDate:issueDate, items:items.map(item => ({ id:item?.id || null, name:item?.nome || item?.titulo || '', directions:item?.sanitized_posology || item?.posologia || '', quantity:item?.quantidade ?? null, unit:item?.unit || null, type:item?.tipo || null, form:item?.receituario || null })) } }
  const { data:existing } = await admin.from('clinical_documents').select('id, patient_id, issue_date, provider_external_id, document_data').eq('user_id', scope.ownerId).eq('provider', 'memed').eq('provider_external_id', externalId).maybeSingle()
  if (eventType === 'prescricaoExcluida') {
    // O documento emitido não é alterado (o banco recusa): a exclusão na Memed
    // fica registrada como evento, e as telas deixam de mostrar a receita.
    const { error:deletionError } = await admin.from('clinical_document_provider_events').upsert({
      user_id:scope.ownerId, clinic_id:scope.clinicId, document_id:existing?.id || null,
      provider:'memed', external_id:externalId, event_type:eventType, event_data:data,
    }, { onConflict:'user_id,provider,external_id,event_type', ignoreDuplicates:true })
    if (deletionError) throw deletionError
    return { ok:true, documentId:existing?.id || null, status:'deleted' }
  }
  // Reemissão ou assinatura feita depois: o documento já está no prontuário;
  // só atualiza o arquivo e a situação da assinatura.
  if (existing) {
    const synced = await syncMemedDocumentFile({ admin, scope, document:existing, token:prescriber.token }).catch(() => null)
    return { ok:true, documentId:existing.id, status:'already_recorded', signed:synced?.signed ?? null, pdfStored:Boolean(synced?.assetId) }
  }
  // O registro vem antes do PDF: a receita já foi emitida e precisa constar no
  // prontuário mesmo que o arquivo da Memed demore ou falhe.
  const { data:document, error } = await admin.from('clinical_documents').insert({
    user_id:scope.ownerId, patient_id:patient.id, created_by:user.id, document_type:inferMemedDocumentType(verified), issue_date:issueDate,
    document_data:data, patient_name:patient.full_name, patient_cpf:patient.cpf || null,
    patient_address:[patient.address_street, patient.address_number, patient.address_city, patient.address_state].filter(Boolean).join(', '),
    author_name:prescriber.nome ? [prescriber.nome, prescriber.sobrenome].filter(Boolean).join(' ') : 'Prescritor Memed',
    author_registration:prescriber.crm || 'MEMED', author_council:'CRM', issuer_contact:'', issuer_address:'', clinic_name:scope.clinicName || null,
    request_id:crypto.randomUUID(), request_fingerprint:`memed:${externalId}`, provider:'memed', provider_external_id:externalId,
    provider_status:'issued', provider_pdf_url:null, provider_link:null, provider_unlock_code:null,
    provider_emitted_at:new Date().toISOString(), encounter_id:req.body?.encounterId || null,
  }).select('id, patient_id, issue_date, provider_external_id, document_data').single()
  if (error) {
    // Dois avisos da mesma receita ao mesmo tempo: o primeiro já registrou.
    if (String(error.code || '') === '23505') {
      const { data:recorded } = await admin.from('clinical_documents').select('id').eq('user_id', scope.ownerId).eq('provider', 'memed').eq('provider_external_id', externalId).maybeSingle()
      if (recorded?.id) return { ok:true, documentId:recorded.id, status:'already_recorded', signed, pdfStored:false }
    }
    throw error
  }
  await admin.from('clinical_document_provider_events').upsert({
    user_id:scope.ownerId, clinic_id:scope.clinicId, document_id:document.id,
    provider:'memed', external_id:externalId, event_type:eventType, event_data:data,
  }, { onConflict:'user_id,provider,external_id,event_type', ignoreDuplicates:true })
  const synced = await syncMemedDocumentFile({ admin, scope, document, token:prescriber.token }).catch(() => null)
  return { ok:true, documentId:document.id, status:'recorded', signed:synced?.signed ?? signed, pdfStored:Boolean(synced?.assetId) }
}

function normalizeIssueDate(value) {
  const text = String(value || '')
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(text)) return text.split('/').reverse().join('-')
  return new Date().toISOString().slice(0, 10)
}

function inferMemedDocumentType(payload = {}) {
  // Este endpoint só registra eventos de prescrição da Memed. Não inferir
  // pedido de exames pelo texto livre da resposta do provedor.
  return 'memed_prescription'
}
