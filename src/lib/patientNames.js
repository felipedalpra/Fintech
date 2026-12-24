import { supabase } from './supabase.js'

// `data` (src/dataModel.js) não inclui pacientes — Patients.jsx carrega a lista por conta
// própria. Quem precisa só do nome (ex. alertas) busca aqui, sem puxar o cadastro inteiro.
export async function fetchPatientNames(ownerId) {
  if (!ownerId) return []
  const { data, error } = await supabase.from('patients').select('id, full_name').eq('user_id', ownerId)
  if (error) return []
  return data || []
}

// Cadastros ativos para ligar uma entrada financeira a um paciente. Diferente de
// `fetchPatientNames`, falha de leitura vira erro: lista vazia faria a tela dizer "nenhum paciente
// encontrado" quando na verdade a consulta falhou.
export async function fetchActivePatients(ownerId) {
  if (!ownerId) return { patients:[] }
  const { data, error } = await supabase.from('patients')
    .select('id, full_name, cpf, phone')
    .eq('user_id', ownerId)
    .eq('active', true)
    .order('full_name')
  if (error) return { patients:[], error }
  return { patients:data || [] }
}

// Homônimos e cadastros repetidos só são distinguíveis por outro dado além do nome.
export function patientOptionLabel(patient, patients = []) {
  const repeated = patients.filter(item => item.full_name?.trim().toLowerCase() === patient.full_name?.trim().toLowerCase()).length > 1
  const detail = [patient.cpf, patient.phone].filter(Boolean).join(' · ')
  if (detail) return `${patient.full_name} · ${detail}`
  return repeated ? `${patient.full_name} · cadastro ${String(patient.id).slice(0, 4)}` : patient.full_name
}
