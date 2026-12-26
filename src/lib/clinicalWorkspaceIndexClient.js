import { supabase } from './supabase.js'
import { collectClinicalWorkspacePages } from './clinicalWorkspacePagination.js'
import { MEMED_EVENT_COLUMNS, MEMED_STATE_EVENTS } from './memedDocumentState.js'

const SOURCE_QUERIES = [
  ['records', (_, from, to) => supabase.rpc('list_clinical_workspace_record_metadata').order('id').range(from, to)],
  ['anamneses', (ownerId, from, to) => supabase.from('clinical_anamneses').select('id,patient_id,session_date,author_name,recorded_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['intakeRequests', (ownerId, from, to) => supabase.from('clinical_intake_requests').select('id,patient_id,status,expires_at,submitted_at,created_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['intakeSubmissions', (ownerId, from, to) => supabase.from('clinical_intake_submissions').select('id,patient_id,request_id,submitted_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['documents', (ownerId, from, to) => supabase.from('clinical_documents').select('id,patient_id,patient_name,patient_cpf,patient_address,document_type,issue_date,document_data,author_name,author_registration,author_council,issuer_contact,issuer_address,clinic_name,clinic_logo_data_url,created_at,created_by,provider,provider_external_id,provider_status,provider_pdf_url,provider_link,provider_unlock_code,provider_emitted_at,provider_deleted_at,encounter_id').is('archived_at', null).is('provider_deleted_at', null).eq('user_id', ownerId).order('id').range(from, to)],
  ['documentEvents', (ownerId, from, to) => supabase.from('clinical_document_provider_events').select(MEMED_EVENT_COLUMNS).eq('user_id', ownerId).in('event_type', MEMED_STATE_EVENTS).order('id').range(from, to)],
  ['assets', (ownerId, from, to) => supabase.from('clinical_assets').select('id,patient_id,created_by,asset_kind,stage,status,captured_on,procedure_name,file_name,created_at,completed_at,archived_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['plans', (ownerId, from, to) => supabase.from('clinical_treatment_plans').select('id,patient_id,created_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['planVersions', (ownerId, from, to) => supabase.from('clinical_treatment_plan_versions').select('id,plan_id,patient_id,version_number,title,review_on,author_name,recorded_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['planStatuses', (ownerId, from, to) => supabase.from('clinical_treatment_plan_status_events').select('id,plan_id,patient_id,status,recorded_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['sessions', (ownerId, from, to) => supabase.from('clinical_treatment_sessions').select('id,plan_id,patient_id,title,session_type,sequence_number,created_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['sessionEvents', (ownerId, from, to) => supabase.from('clinical_treatment_session_events').select('id,session_id,plan_id,patient_id,status,scheduled_start,recorded_at').eq('user_id', ownerId).order('id').range(from, to)],
  ['encounters', (ownerId, from, to) => supabase.from('clinical_encounters').select('id,patient_id,source_type,source_id,status,started_at,last_saved_at,finalized_at,created_at,updated_at').eq('user_id', ownerId).order('last_saved_at', { ascending:false }).range(from, to)],
]

const LEGACY_DOCUMENTS_SELECT = 'id,patient_id,patient_name,patient_cpf,patient_address,document_type,issue_date,document_data,author_name,author_registration,author_council,issuer_contact,issuer_address,clinic_name,clinic_logo_data_url,created_at,created_by'

async function loadDocumentsPage(ownerId, from, to) {
  const documentsQuery = SOURCE_QUERIES.find(([key]) => key === 'documents')[1]
  const current = await documentsQuery(ownerId, from, to)
  if (!current.error) return current

  // The Memed columns are additive. During a partial migration or while the
  // PostgREST schema cache is catching up, keep the existing clinical index
  // readable instead of marking every clinical tab as unavailable.
  return supabase.from('clinical_documents')
    .select(LEGACY_DOCUMENTS_SELECT)
    .eq('user_id', ownerId)
    .is('archived_at', null)
    .order('id')
    .range(from, to)
}

export const emptyClinicalWorkspaceSources = () => ({
  ...Object.fromEntries(SOURCE_QUERIES.map(([key]) => [key, []])),
  unavailableSources:[],
})

export async function loadClinicalWorkspaceSources(ownerId) {
  const entries = await Promise.all(SOURCE_QUERIES.map(async ([key, query]) => {
    try {
      const result = await collectClinicalWorkspacePages((from, to) => key === 'documents'
        ? loadDocumentsPage(ownerId, from, to)
        : query(ownerId, from, to))
      if (result.error) {
        console.error(`[SurgiMetrics] fonte clínica indisponível: ${key}`, result.error)
        return [key, [], true]
      }
      return [key, result.data || [], false]
    } catch (error) {
      console.error(`[SurgiMetrics] erro ao carregar fonte clínica: ${key}`, error)
      return [key, [], true]
    }
  }))
  const unavailableSources = entries.filter(([, , unavailable]) => unavailable).map(([key]) => key)
  return {
    ...Object.fromEntries(entries.map(([key, rows]) => [key, rows])),
    unavailableSources,
  }
}
