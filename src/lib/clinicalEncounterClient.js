import { supabase } from './supabase.js'

function requestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function ensureClient() {
  if (!supabase) throw new Error('A conexão clínica não está disponível.')
  return supabase
}

function unwrapEncounter(payload) {
  const encounter = payload?.encounter || payload
  if (!encounter?.id) throw new Error('O banco não retornou o atendimento clínico.')
  return encounter
}

export async function startOrResumeClinicalEncounter({ patientId, sourceType = 'standalone', sourceId = null, initialState = {} }) {
  const { data, error } = await ensureClient().rpc('start_or_resume_clinical_encounter', {
    p_patient_id:patientId,
    p_source_type:sourceType,
    p_source_id:sourceId,
    p_request_id:requestId(),
    p_initial_state:initialState,
  })
  if (error) throw error
  return unwrapEncounter(data)
}

export async function getClinicalEncounter(encounterId) {
  const { data, error } = await ensureClient().rpc('get_clinical_encounter', { p_encounter_id:encounterId })
  if (error) throw error
  return unwrapEncounter(data)
}

export async function saveClinicalEncounter(encounterId, patch, expectedVersion = null) {
  const { data, error } = await ensureClient().rpc('save_clinical_encounter', {
    p_encounter_id:encounterId,
    p_patch:patch,
    p_request_id:requestId(),
    p_expected_version:expectedVersion,
  })
  if (error) throw error
  return unwrapEncounter(data)
}

export async function finalizeClinicalEncounter(encounterId) {
  const { data, error } = await ensureClient().rpc('finalize_clinical_encounter', {
    p_encounter_id:encounterId,
    p_request_id:requestId(),
  })
  if (error) throw error
  return unwrapEncounter(data)
}

export async function linkClinicalEncounterSource(encounterId, sourceType, sourceId) {
  if (!encounterId || !sourceType || !sourceId) return null
  const { data, error } = await ensureClient().rpc('link_clinical_encounter_source', {
    p_encounter_id:encounterId,
    p_source_type:sourceType,
    p_source_id:sourceId,
    p_request_id:requestId(),
  })
  if (error) throw error
  return data
}

export async function listClinicalEncounterLinks(encounterId) {
  if (!encounterId) return []
  const { data, error } = await ensureClient().rpc('list_clinical_encounter_links', {
    p_encounter_id:encounterId,
  })
  if (error) throw error
  return Array.isArray(data) ? data : []
}

export async function loadClinicalEncounterContext(encounterId) {
  const links = await listClinicalEncounterLinks(encounterId)
  const { data:directDocuments, error:directDocumentsError } = await ensureClient()
    .from('clinical_documents')
    .select('id')
    .eq('encounter_id', encounterId)
    .is('archived_at', null)
    .is('provider_deleted_at', null)
  if (directDocumentsError) throw directDocumentsError
  const linkedDocumentIds = new Set(links.filter(link => link.source_type === 'clinical_document').map(link => link.source_id))
  const directLinks = (directDocuments || [])
    .filter(document => !linkedDocumentIds.has(document.id))
    .map(document => ({ id:`direct-document-${document.id}`, encounter_id:encounterId, source_type:'clinical_document', source_id:document.id }))
  const allLinks = [...links, ...directLinks]
  const documentIds = allLinks.filter(link => link.source_type === 'clinical_document').map(link => link.source_id)
  let signatures = []
  if (documentIds.length) {
    const { data, error } = await ensureClient()
      .from('clinical_document_signatures')
      .select('id,document_id,status,created_at')
      .in('document_id', documentIds)
      .order('created_at', { ascending:false })
    if (error) throw error
    signatures = data || []
  }
  const latestByDocument = {}
  signatures.forEach(signature => {
    if (!latestByDocument[signature.document_id]) latestByDocument[signature.document_id] = signature
  })
  const documentStatuses = documentIds.map(id => latestByDocument[id]?.status || 'manual')
  return {
    links:allLinks,
    documents:{
      total:documentIds.length,
      signed:documentStatuses.filter(status => status === 'signed').length,
      pending:documentStatuses.filter(status => status === 'pending').length,
      attention:documentStatuses.filter(status => ['failed', 'cancelled'].includes(status)).length,
      manual:documentStatuses.filter(status => status === 'manual').length,
    },
  }
}

export function encounterDraft(encounter) {
  return encounter?.draft && typeof encounter.draft === 'object' ? encounter.draft : {}
}
