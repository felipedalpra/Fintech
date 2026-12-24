import { localDate } from './patientOriginMetrics.js'

// Da consulta à cirurgia. Puro: deriva tudo das consultas e cirurgias registradas; nada é salvo.
//
// Entra quem teve consulta de avaliação ou retorno, não cancelada, até hoje. Pré e pós-operatório
// não são consulta de decisão: indicam que a cirurgia já existe. Se ela não está cadastrada, a
// pessoa vai para "a conferir" e nunca para a lista de quem não operou.

export const OUTCOMES = {
  operou:'Operou', marcada:'Cirurgia marcada', procedimento:'Fez procedimento', conferir:'A conferir', perdido:'Perdido no CRM', sem_cirurgia:'Sem cirurgia',
}
const DECISION_TYPES = new Set(['avaliacao', 'retorno'])
const SURGERY_TYPES = new Set(['pos_operatorio', 'retorno_pre_operatorio'])
const day = date => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86400000
export const daysApart = (from, to) => day(to) - day(from)

export function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function groupByPatient(rows) {
  const map = new Map()
  for (const row of rows || []) {
    const id = row.patientId || row.patient_id
    if (!id || !row.date || row.paymentStatus === 'cancelado') continue
    if (!map.has(id)) map.set(id, [])
    map.get(id).push(row)
  }
  return map
}

export function buildConsultationConversion({ patients = [], opportunities = [] }, finance = {}, { today }) {
  const surgeriesOf = groupByPatient(finance.surgeries)
  const consultationsOf = groupByPatient(finance.consultations)
  const opportunitiesOf = new Map()
  const review = []
  for (const item of opportunities) {
    if (item.status === 'arquivado') continue
    if (item.patient_id) opportunitiesOf.set(item.patient_id, [...(opportunitiesOf.get(item.patient_id) || []), item])
    else if (item.stage === 'cirurgia_feita') {
      review.push({ id:`lead-${item.id}`, patientId:'', name:item.crm_contacts?.full_name || item.crm_contacts?.phone || 'Contato sem nome', phone:item.crm_contacts?.phone || '', reason:'“Cirurgia realizada” no CRM, sem cadastro de paciente' })
    }
  }

  const people = []
  for (const patient of patients) {
    const records = surgeriesOf.get(patient.id) || []
    if (patient.active === false && !records.length) continue
    const consultations = (consultationsOf.get(patient.id) || []).filter(item => item.date <= today)
    const opps = opportunitiesOf.get(patient.id) || []

    const doneInCrm = opps.some(item => item.stage === 'cirurgia_feita')
    const surgicalVisit = consultations.find(item => SURGERY_TYPES.has(item.consultationType))
    const reason = records.length ? '' : doneInCrm ? '“Cirurgia realizada” no CRM' : surgicalVisit ? `Consulta de ${surgicalVisit.consultationType === 'pos_operatorio' ? 'pós' : 'pré'}-operatório` : ''
    const person = { id:patient.id, patientId:patient.id, name:patient.full_name || 'Sem nome', phone:patient.phone || '' }
    if (reason) review.push({ ...person, reason })

    const decisions = consultations.filter(item => DECISION_TYPES.has(item.consultationType || 'avaliacao')).map(item => item.date).sort()
    if (!decisions.length) continue
    const first = decisions[0]
    const surgeries = records.filter(item => (item.recordType || 'surgery') === 'surgery').map(item => item.date).sort()
    const surgery = surgeries.find(date => date >= first) || ''
    // Operou antes da primeira consulta registrada: a consulta não gerou aquela cirurgia.
    if (!surgery && surgeries.length) continue
    const procedure = records.some(item => item.recordType === 'procedure' && item.date >= first && item.date <= today)
    const outcome = surgery ? (surgery <= today ? 'operou' : 'marcada')
      : reason ? 'conferir'
        : procedure ? 'procedimento'
          : opps.length && opps.every(item => item.status === 'perdido') ? 'perdido' : 'sem_cirurgia'
    people.push({ ...person, firstConsultation:first, lastConsultation:decisions.at(-1), surgery, outcome,
      daysToSurgery:surgery ? daysApart(first, surgery) : null, daysSince:daysApart(decisions.at(-1), today) })
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR')
  return { people:people.sort(byName), review:review.sort(byName) }
}

export function summarizeConversion(people, { from = '' } = {}) {
  const cohort = from ? people.filter(item => item.firstConsultation >= from) : people
  const converted = cohort.filter(item => item.surgery)
  const count = outcome => cohort.filter(item => item.outcome === outcome).length
  return {
    cohort, consulted:cohort.length, converted:converted.length, operated:count('operou'), scheduled:count('marcada'), toReview:count('conferir'),
    rate:cohort.length ? converted.length / cohort.length : null,
    medianDays:median(converted.map(item => item.daysToSurgery)),
  }
}

// Quem esperar retorno: sem cirurgia e com a última consulta há pelo menos `days` dias.
export const withoutSurgery = (people, days) => people
  .filter(item => item.outcome === 'sem_cirurgia' && item.daysSince >= days)
  .sort((a, b) => a.daysSince - b.daysSince || a.name.localeCompare(b.name, 'pt-BR'))

// Indicadores que dependem de campos preenchidos no CRM: com poucos registros o número engana.
export const MIN_RECORDS = 5
export function crmDataReadiness(opps = []) {
  const count = test => opps.filter(test).length
  const hasValue = item => Number(item.value) > 0
  return {
    conversion:count(item => item.status === 'ganho' || item.status === 'perdido') >= MIN_RECORDS,
    ticket:count(item => item.status === 'ganho' && hasValue(item)) >= MIN_RECORDS,
    pipeline:count(item => item.status === 'aberto' && hasValue(item)) >= MIN_RECORDS,
    losses:count(item => item.status === 'perdido') > 0,
    responsibles:count(item => item.responsible_user_id) > 0,
  }
}

export { localDate }
