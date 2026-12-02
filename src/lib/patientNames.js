import { supabase } from './supabase.js'

// `data` (src/dataModel.js) não inclui pacientes — Patients.jsx carrega a lista por conta
// própria. Quem precisa só do nome (ex. alertas) busca aqui, sem puxar o cadastro inteiro.
export async function fetchPatientNames(ownerId) {
  if (!ownerId) return []
  const { data, error } = await supabase.from('patients').select('id, full_name').eq('user_id', ownerId)
  if (error) return []
  return data || []
}
