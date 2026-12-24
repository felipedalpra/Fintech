import { paymentScheduleFlow } from './paymentScheduleFlow.js'
import { unsettleSurgeryRevenue } from './surgeryRevenueSettlement.js'
import { isPatientRevenueCandidate, suggestRevenuePatient } from './revenuePatientMatch.js'

// A mesma quantia pode chegar por dois caminhos: o recebimento registrado na cirurgia/consulta e a
// linha do extrato importada como entrada. PURO. Spec: docs/superpowers/plans/2026-12-23-sinal-duplicado-extrato.md
//
// `receiptMatch` guarda só a DECISÃO de uma pessoa: { status:'same'|'different', sourceType, sourceId }.
// Se a entrada deixa de contar é DERIVADO a cada leitura: só enquanto a cirurgia/consulta existir, não
// estiver cancelada e tiver um recebimento do mesmo valor. Mudou a origem? A entrada volta a contar,
// então a decisão antiga nunca faz dinheiro sumir.

export const RECEIPT_WINDOW_DAYS = 3

const cents = value => Math.round((Number(value) || 0) * 100)
const revenueDate = item => item.receivedDate || item.date || ''
const isReceived = item => (item.status || 'recebido') === 'recebido'

export function daysBetween(a, b) {
  return Math.abs((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000)
}

function paidReceipts({ surgeries = [], consultations = [] }) {
  return [
    ...surgeries.map(record => ({ record, sourceType:'surgery', total:record.totalValue, label:record.recordType === 'procedure' ? 'procedimento' : 'cirurgia' })),
    ...consultations.map(record => ({ record, sourceType:'consultation', total:record.value, label:'consulta' })),
  ].flatMap(({ record, sourceType, total, label }) => record.paymentStatus === 'cancelado' ? [] : (paymentScheduleFlow(total, record).paidInstallments || [])
    .filter(item => item.settlementDate && cents(item.amount) > 0)
    .map(item => ({
      sourceType, sourceId:record.id, label, isSignal:Boolean(item.isSignal), amount:Number(item.amount), date:item.settlementDate,
      patientId:record.patientId || null, patient:record.patient || '', used:false,
    })))
}

const closest = (receipts, date) => [...receipts].sort((a, b) => (daysBetween(a.date, date) || 0) - (daysBetween(b.date, date) || 0))[0]

function resolve(data) {
  const receipts = paidReceipts(data)
  const confirmed = new Map()
  const stale = []
  for (const revenue of data.extraRevenues || []) {
    const match = revenue.receiptMatch
    if (match?.status !== 'same' || !isReceived(revenue)) continue
    const receipt = closest(receipts.filter(item => !item.used && item.sourceType === match.sourceType && item.sourceId === match.sourceId
      && cents(item.amount) === cents(revenue.value)), revenueDate(revenue))
    if (!receipt) { stale.push(revenue); continue }
    receipt.used = true // um recebimento explica no máximo uma entrada
    confirmed.set(revenue.id, receipt)
  }
  return { receipts, confirmed, stale }
}

// Map id da entrada -> recebimento da cirurgia/consulta que já conta esse dinheiro.
export function confirmedReceiptMatches(data = {}) {
  if (!(data.extraRevenues || []).some(item => item.receiptMatch?.status === 'same')) return new Map()
  return resolve(data).confirmed
}

function samePerson(revenue, receipt) {
  if (revenue.patientId && revenue.patientId === receipt.patientId) return true
  if (!receipt.patient) return false
  const { status } = suggestRevenuePatient(revenue.description, [{ full_name:receipt.patient }])
  // Entrada já ligada a outro cadastro só entra pelo nome completo (cadastro repetido).
  return status === 'full' || (status === 'partial' && !revenue.patientId)
}

export function reviewReceiptMatches(data = {}) {
  const { receipts, confirmed, stale } = resolve(data)
  const revenues = data.extraRevenues || []
  const pairs = revenues
    .filter(item => !confirmed.has(item.id) && isReceived(item) && revenueDate(item) && isPatientRevenueCandidate(item))
    .flatMap(revenue => receipts
      .filter(receipt => !receipt.used && cents(receipt.amount) === cents(revenue.value)
        && daysBetween(receipt.date, revenueDate(revenue)) <= RECEIPT_WINDOW_DAYS
        && !(revenue.receiptMatch?.status === 'different' && revenue.receiptMatch.sourceType === receipt.sourceType && revenue.receiptMatch.sourceId === receipt.sourceId)
        && samePerson(revenue, receipt))
      .map(receipt => ({ revenue, receipt, gap:daysBetween(receipt.date, revenueDate(revenue)) })))
    .sort((a, b) => a.gap - b.gap)

  const taken = new Set()
  const pending = []
  for (const { revenue, receipt } of pairs) {
    if (receipt.used || taken.has(revenue.id)) continue
    receipt.used = true
    taken.add(revenue.id)
    pending.push({ revenue, receipt })
  }
  const newest = (a, b) => revenueDate(b.revenue).localeCompare(revenueDate(a.revenue))
  return {
    pending:pending.sort(newest),
    confirmed:revenues.filter(item => confirmed.has(item.id)).map(revenue => ({ revenue, receipt:confirmed.get(revenue.id) })).sort(newest),
    stale:stale.filter(item => !taken.has(item.id)),
    pendingAmount:pending.reduce((sum, item) => sum + cents(item.revenue.value), 0) / 100,
  }
}

export function applyReceiptDecision(data, revenueId, receipt, status) {
  // Entrada abatida criou uma parcela na cirurgia: desfazer devolve também a dívida.
  const previous = (data.extraRevenues || []).find(item => item.id === revenueId)?.receiptMatch
  const undo = !status && previous?.createdReceipt === true
  return {
    ...data,
    ...(undo ? { surgeries:(data.surgeries || []).map(item => (item.id === previous.sourceId ? unsettleSurgeryRevenue(item, revenueId) : item)) } : {}),
    extraRevenues:(data.extraRevenues || []).map(item => {
      if (item.id !== revenueId) return item
      if (!status) return { ...item, receiptMatch:null }
      return {
        ...item,
        ...(status === 'same' ? { patientId:item.patientId || receipt.patientId || null } : {}),
        receiptMatch:{ status, sourceType:receipt.sourceType, sourceId:receipt.sourceId },
      }
    }),
  }
}
