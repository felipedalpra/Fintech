import { supabase } from './supabase.js'
import { fetchAllRows } from './fetchAllRows.js'

export async function loadConversionDataset(ownerId) {
  const [patients, opportunities] = await Promise.all([
    fetchAllRows(() => supabase.from('patients').select('id,full_name,phone,active').eq('user_id', ownerId).order('id')),
    fetchAllRows(() => supabase.from('opportunities').select('id,patient_id,contact_id,stage,status,crm_contacts(full_name,phone)').eq('user_id', ownerId).order('id')),
  ])
  const error = patients.error || opportunities.error
  return error ? { error } : { data:{ patients:patients.data, opportunities:opportunities.data } }
}
