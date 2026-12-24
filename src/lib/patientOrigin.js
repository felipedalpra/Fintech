// Como a pessoa chegou até a clínica: opções e regras, sem acesso ao banco.
// Os códigos são os mesmos aceitos por supabase/patient_origins.sql.

export const ORIGIN_SOURCES = [
  { v:'indicacao', l:'Indicação' },
  { v:'instagram', l:'Instagram' },
  { v:'google', l:'Google' },
  { v:'facebook', l:'Facebook' },
  { v:'site', l:'Site' },
  { v:'anuncio', l:'Anúncio' },
  { v:'outro', l:'Outro' },
]
export const ORIGIN_CHANNELS = [
  { v:'whatsapp', l:'WhatsApp' },
  { v:'direct', l:'Direct do Instagram' },
  { v:'telefone', l:'Telefone' },
  { v:'presencial', l:'Presencial' },
  { v:'site', l:'Site' },
  { v:'outro', l:'Outro' },
]
export const FOLLOWED_FOR = [
  { v:'menos_1m', l:'Menos de 1 mês' },
  { v:'1_6m', l:'1 a 6 meses' },
  { v:'6_12m', l:'6 a 12 meses' },
  { v:'1_2a', l:'1 a 2 anos' },
  { v:'mais_2a', l:'Mais de 2 anos' },
]

export const originLabel = (options, value) => options.find(option => option.v === value)?.l || ''

export const EMPTY_ORIGIN = { source:'', sourceDetail:'', channel:'', referredByPatientId:'', referredByName:'', followedFor:'' }

export function originFromRow(row) {
  if (!row) return EMPTY_ORIGIN
  return {
    source:row.source || '', sourceDetail:row.source_detail || '', channel:row.channel || '',
    referredByPatientId:row.referred_by_patient_id || '', referredByName:row.referred_by_name || '',
    followedFor:row.followed_for || '',
  }
}

// Cada detalhe só existe para a sua origem: trocar "Indicação" por "Google" não pode deixar um
// "quem indicou" escondido contando nos indicadores.
export function changeOrigin(current, patch) {
  const next = { ...current, ...patch }
  if (next.source !== 'indicacao') { next.referredByPatientId = ''; next.referredByName = '' }
  if (next.source !== 'instagram') next.followedFor = ''
  if (next.source !== 'outro') next.sourceDetail = ''
  return next
}

export const hasOriginAnswer = origin => Boolean(origin?.source || origin?.channel)

export function originRpcArgs({ patientId, contactId }, origin, { onlyMissing = false } = {}) {
  return {
    p_patient:patientId || null,
    p_contact:patientId ? null : contactId || null,
    p_source:origin.source || null,
    p_source_detail:origin.sourceDetail?.trim() || null,
    p_channel:origin.channel || null,
    p_referred_by_patient:origin.referredByPatientId || null,
    p_referred_by_name:origin.referredByName?.trim() || null,
    p_followed_for:origin.followedFor || null,
    p_only_missing:onlyMissing,
  }
}

const personKey = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

// Opções de "Quem indicou". Homônimos ganham o telefone, para a escolha nunca cair na pessoa errada.
export function referrerOptions(patients, excludeId) {
  const list = (patients || []).filter(patient => patient.id !== excludeId && patient.full_name)
  const counts = new Map()
  for (const patient of list) counts.set(personKey(patient.full_name), (counts.get(personKey(patient.full_name)) || 0) + 1)
  return list.map(patient => {
    const repeated = counts.get(personKey(patient.full_name)) > 1
    return { id:patient.id, name:patient.full_name, label:repeated ? `${patient.full_name} (${patient.phone || `cadastro ${String(patient.id).slice(0, 4)}`})` : patient.full_name }
  })
}

// Texto digitado -> paciente cadastrado só quando corresponde a UMA opção; senão é um nome de fora.
export function matchReferrer(options, text) {
  const found = options.filter(option => personKey(option.label) === personKey(text))
  return found.length === 1
    ? { referredByPatientId:found[0].id, referredByName:found[0].name }
    : { referredByPatientId:'', referredByName:text }
}

export { personKey }
