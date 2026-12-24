import { buildLedger } from './financialLedger.js'
import { ORIGIN_SOURCES, FOLLOWED_FOR, originLabel, personKey } from './patientOrigin.js'

// Indicadores de origem. Puro: recebe cadastros, origens e o financeiro já carregado; nada é salvo.
//
// Pessoa = paciente, ou contato com oportunidade no CRM que ainda não virou paciente.
// Chegada = o registro mais antigo da pessoa (lead, cadastro, consulta ou cirurgia).
// Consultou/operou = atendimento não cancelado com data até hoje; agendado não conta.
// Receita = razão financeiro (mesma conta do DRE), por competência até hoje, sem cancelados e sem
// contar duas vezes a entrada confirmada como repetida.

const pad = value => String(value).padStart(2, '0')
export function localDate(value) {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
const earliest = dates => dates.filter(Boolean).sort()[0] || ''
const round2 = value => Math.round(value * 100) / 100

function push(map, key, value) {
  if (!key) return
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(value)
}

export function buildOriginPeople({ patients = [], contacts = [], opportunities = [], origins = [] }, finance = {}, { today }) {
  const attended = new Map()
  const add = (record, kind) => {
    if (record.paymentStatus === 'cancelado' || !record.date) return
    push(attended, record.patientId || record.patient_id, { kind, date:record.date })
  }
  for (const item of finance.surgeries || []) add(item, (item.recordType || 'surgery') === 'surgery' ? 'surgery' : 'procedure')
  for (const item of finance.consultations || []) add(item, 'consultation')

  const revenue = new Map()
  for (const entry of buildLedger(finance).entries) {
    if (entry.direction !== 'receivable' || entry.status === 'canceled' || !entry.party_id) continue
    if (!entry.competence_date || entry.competence_date > today) continue
    revenue.set(entry.party_id, (revenue.get(entry.party_id) || 0) + entry.total_amount)
  }

  const patientOfContact = new Map(contacts.filter(item => item.patient_id).map(item => [item.id, item.patient_id]))
  const leadDates = new Map()
  for (const item of opportunities) {
    if (item.status === 'arquivado') continue
    push(leadDates, item.patient_id || patientOfContact.get(item.contact_id) || item.contact_id, localDate(item.created_at))
  }
  const names = new Map(patients.map(item => [item.id, item.full_name]))
  const originOf = new Map(origins.map(item => [item.patient_id || item.contact_id, item]))

  const person = (record, isPatient) => {
    const visits = attended.get(record.id) || []
    const done = kind => visits.filter(item => item.kind === kind && item.date <= today).map(item => item.date).sort()
    const consultations = done('consultation')
    const surgeries = done('surgery')
    const procedures = done('procedure')
    const origin = originOf.get(record.id) || {}
    return {
      id:record.id, isPatient, name:record.full_name || record.phone || 'Sem nome', phone:record.phone || '',
      source:origin.source || '', sourceDetail:origin.source_detail || '', channel:origin.channel || '',
      followedFor:origin.followed_for || '',
      referrerId:origin.referred_by_patient_id || '',
      referrerName:names.get(origin.referred_by_patient_id) || origin.referred_by_name || '',
      arrivedAt:earliest([localDate(record.created_at), record.start_date, ...(leadDates.get(record.id) || []), ...visits.map(item => item.date)]),
      firstConsultation:consultations[0] || '', firstSurgery:surgeries[0] || '', firstProcedure:procedures[0] || '',
      revenue:round2(revenue.get(record.id) || 0),
    }
  }

  return [
    // Cadastro arquivado sem nenhum atendimento é duplicado ou engano; com atendimento, continua sendo paciente.
    ...patients.filter(item => item.active !== false || attended.has(item.id)).map(item => person(item, true)),
    ...contacts.filter(item => !item.patient_id && leadDates.has(item.id)).map(item => person(item, false)),
  ].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

function summarize(people) {
  return {
    people:people.length,
    consulted:people.filter(item => item.firstConsultation).length,
    operated:people.filter(item => item.firstSurgery).length,
    revenue:round2(people.reduce((sum, item) => sum + item.revenue, 0)),
  }
}

export function summarizeOrigins(people, { from = '' } = {}) {
  const cohort = from ? people.filter(item => item.arrivedAt >= from) : people
  const answered = cohort.filter(item => item.source)
  const bySource = ORIGIN_SOURCES
    .map(({ v, l }) => ({ key:v, label:l, ...summarize(answered.filter(item => item.source === v)) }))
    .filter(row => row.people > 0)
    .sort((a, b) => b.people - a.people || b.operated - a.operated || a.label.localeCompare(b.label, 'pt-BR'))

  const groups = new Map()
  const referred = answered.filter(item => item.source === 'indicacao')
  for (const item of referred) push(groups, item.referrerId || (item.referrerName ? `nome:${personKey(item.referrerName)}` : ''), item)
  const byReferrer = [...groups].map(([key, items]) => ({ key, label:items[0].referrerName, isPatient:Boolean(items[0].referrerId), ...summarize(items) }))
    .sort((a, b) => b.people - a.people || b.operated - a.operated || a.label.localeCompare(b.label, 'pt-BR'))

  const instagram = answered.filter(item => item.source === 'instagram')
  const byFollowTime = [...FOLLOWED_FOR.map(({ v, l }) => ({ key:v, label:l })), { key:'', label:'Não informado' }]
    .map(row => ({ ...row, ...summarize(instagram.filter(item => item.followedFor === row.key)) }))
    .filter(row => row.key || row.people > 0)

  return {
    cohort, bySource, byReferrer, byFollowTime:instagram.length ? byFollowTime : [],
    missing:cohort.filter(item => !item.source),
    referredWithoutName:referred.filter(item => !item.referrerId && !item.referrerName).length,
    total:summarize(cohort),
  }
}

export const sourceText = person => originLabel(ORIGIN_SOURCES, person.source) || 'Sem origem'
