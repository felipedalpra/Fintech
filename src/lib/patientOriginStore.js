import { supabase } from './supabase.js'
import { fetchAllRows } from './fetchAllRows.js'
import { originRpcArgs } from './patientOrigin.js'

export const ORIGIN_FIELDS = 'patient_id,contact_id,source,source_detail,channel,referred_by_patient_id,referred_by_name,followed_for'

// { row } com a origem registrada (ou null) e { error } quando não deu para confirmar. Quem chama
// não mostra as perguntas no erro: gravar por cima de uma origem não lida apagaria a existente.
export async function loadPersonOrigin({ patientId, contactId }) {
  const query = supabase.from('patient_origins').select(ORIGIN_FIELDS)
  const { data, error } = await (patientId ? query.eq('patient_id', patientId) : query.eq('contact_id', contactId)).limit(1)
  return error ? { error } : { row:data?.[0] || null }
}

export async function savePersonOrigin(person, origin, options) {
  try {
    const { data, error } = await supabase.rpc('save_patient_origin', originRpcArgs(person, origin, options))
    const row = Array.isArray(data) ? data[0] : data
    if (error || !row) return { error:error || new Error('O banco não confirmou a origem.') }
    return { row }
  } catch (error) {
    return { error }
  }
}

export function loadReferrers(ownerId) {
  return fetchAllRows(() => supabase.from('patients').select('id,full_name,phone')
    .eq('user_id', ownerId).order('full_name').order('id'))
}

// Tudo o que os indicadores de origem leem além do financeiro já carregado no app.
export async function loadOriginDataset(ownerId) {
  const [patients, opportunities, contacts, origins] = await Promise.all([
    fetchAllRows(() => supabase.from('patients').select('id,full_name,phone,active,start_date,created_at').eq('user_id', ownerId).order('id')),
    fetchAllRows(() => supabase.from('opportunities').select('id,patient_id,contact_id,status,created_at').eq('user_id', ownerId).order('id')),
    fetchAllRows(() => supabase.from('crm_contacts').select('id,full_name,phone,patient_id').eq('user_id', ownerId).order('id')),
    fetchAllRows(() => supabase.from('patient_origins').select(ORIGIN_FIELDS).eq('user_id', ownerId).order('id')),
  ])
  const failed = [patients, opportunities, contacts, origins].find(result => result.error)
  if (failed) return { error:failed.error }
  return { data:{ patients:patients.data, opportunities:opportunities.data, contacts:contacts.data, origins:origins.data } }
}
