import { expect, test } from '@playwright/test'
import XLSX from 'xlsx-js-style'
import { buildConsultationConversion, crmDataReadiness, median, summarizeConversion, withoutSurgery } from '../../src/lib/consultationConversion.js'
import { buildConversionWorkbook } from '../../src/lib/consultationConversionExport.js'

const today = '2026-12-20'
const ids = ['operou', 'marcada', 'espera', 'recente', 'crm', 'posop', 'antes', 'cancelou', 'proc', 'perdido', 'futura', 'arquivado']
const patients = ids.map(id => ({ id, full_name:id, phone:'1', active:id !== 'arquivado' }))
const consult = (patientId, date, consultationType = 'avaliacao', paymentStatus = 'pago') => ({ id:`${patientId}${date}`, patientId, date, consultationType, paymentStatus })
const surgery = (patientId, date, extra = {}) => ({ id:`s${patientId}${date}`, patientId, date, recordType:'surgery', paymentStatus:'pendente', ...extra })
const finance = {
  consultations:[
    consult('operou', '2026-10-01'), consult('operou', '2026-10-05', 'retorno'), consult('marcada', '2026-12-01'),
    consult('espera', '2026-09-01'), consult('recente', '2026-09-01'), consult('recente', '2026-12-10', 'retorno'),
    consult('crm', '2026-09-01'), consult('posop', '2026-09-01'), consult('posop', '2026-09-20', 'pos_operatorio'),
    consult('antes', '2026-10-01', 'retorno'), consult('cancelou', '2026-09-01'), consult('proc', '2026-09-01'),
    consult('perdido', '2026-09-01'), consult('futura', '2026-12-28'), consult('arquivado', '2026-09-01'),
  ],
  surgeries:[
    surgery('operou', '2026-10-11'), surgery('marcada', '2026-12-31'), surgery('antes', '2026-08-01'),
    surgery('cancelou', '2026-10-01', { paymentStatus:'cancelado' }), surgery('proc', '2026-09-10', { recordType:'procedure' }),
  ],
}
const opportunities = [
  { id:'1', patient_id:'crm', stage:'cirurgia_feita', status:'aberto' }, { id:'2', patient_id:'perdido', stage:'consultado', status:'perdido' },
  { id:'3', patient_id:null, contact_id:'c', stage:'cirurgia_feita', status:'aberto', crm_contacts:{ full_name:'lead' } },
  { id:'4', patient_id:'espera', stage:'cirurgia_feita', status:'arquivado' }, { id:'5', patient_id:'operou', stage:'cirurgia_feita', status:'ganho' },
]
const result = buildConsultationConversion({ patients, opportunities }, finance, { today })
const outcome = id => result.people.find(item => item.id === id)?.outcome

test('situação de cada pessoa', () => {
  expect(Object.fromEntries(result.people.map(item => [item.id, item.outcome]))).toEqual({
    operou:'operou', marcada:'marcada', espera:'sem_cirurgia', recente:'sem_cirurgia', crm:'conferir', posop:'conferir', cancelou:'sem_cirurgia', proc:'procedimento', perdido:'perdido',
  })
  for (const id of ['antes', 'futura', 'arquivado']) expect(outcome(id)).toBeUndefined()
})

test('quem tem sinal de cirurgia vai para conferir e nunca para a lista de contato', () => {
  expect(result.review.map(item => item.name)).toEqual(['crm', 'lead', 'posop'])
  const waiting = withoutSurgery(result.people, 60).map(item => item.id)
  expect(waiting).toEqual(['cancelou', 'espera'])
  expect(waiting.some(id => result.review.some(item => item.id === id))).toBe(false)
  // Voltou há dez dias: conta a última consulta, não a primeira.
  expect(withoutSurgery(result.people, 5).map(item => item.id)).toContain('recente')
})

test('conversão e tempo do período', () => {
  expect(summarizeConversion(result.people)).toMatchObject({ consulted:9, converted:2, operated:1, scheduled:1, toReview:2, medianDays:20 })
  expect(summarizeConversion(result.people, { from:'2026-11-01' })).toMatchObject({ consulted:1, converted:1, rate:1, medianDays:30 })
  expect(summarizeConversion([])).toMatchObject({ rate:null, medianDays:null })
  expect(median([5, 1, 3])).toBe(3)
})

test('cadastrar a cirurgia tira a pessoa da conferência e entra na conversão', () => {
  const next = buildConsultationConversion({ patients, opportunities }, { ...finance, surgeries:[...finance.surgeries, surgery('crm', '2026-09-15')] }, { today })
  expect(next.review.map(item => item.id)).not.toContain('crm')
  expect(summarizeConversion(next.people)).toMatchObject({ converted:3, toReview:1 })
})

test('Excel traz as três listas', () => {
  const book = buildConversionWorkbook({ cohort:result.people, waiting:withoutSurgery(result.people, 60), review:result.review })
  expect(book.SheetNames.map(name => XLSX.utils.sheet_to_json(book.Sheets[name]).length)).toEqual([9, 2, 3])
})

test('indicador do CRM só com dados suficientes', () => {
  const won = count => Array.from({ length:count }, () => ({ status:'ganho', value:100 }))
  expect(crmDataReadiness(won(4))).toMatchObject({ conversion:false, ticket:false, pipeline:false, losses:false, responsibles:false })
  expect(crmDataReadiness(won(5))).toMatchObject({ conversion:true, ticket:true, pipeline:false })
})
