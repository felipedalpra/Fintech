import { expect, test } from '@playwright/test'
import { buildMetrics } from '../../src/financialMetrics.js'
import { auditLedgerReadiness, buildLedger, reconcileLedger } from '../../src/lib/financialLedger.js'
import { buildLedgerPersistenceDelta } from '../../src/lib/ledgerPersistence.js'
import { buildPatientLinkedRevenues } from '../../src/lib/patientReceivables.js'
import { applyReceiptDecision, confirmedReceiptMatches, reviewReceiptMatches } from '../../src/lib/revenueReceiptMatch.js'
import { mapFinancialRows } from '../../api/_lib/financialAssistant.js'

const surgery = extra => ({ id:'s1', patient:'Beatriz Moreira Rodrigues', patientId:'p1', totalValue:20000, signalAmount:1000, signalDate:'2026-10-10', date:'2026-12-01', paymentMethod:'pix', paymentStatus:'pendente', ...extra })
const revenue = extra => ({ id:'r1', description:'PIX DOC: Beatriz Moreira Rodrigues', category:'outras_receitas', value:1000, date:'2026-10-12', receivedDate:'2026-10-12', status:'recebido', isFinancialImport:true, patientId:null, ...extra })
const base = (surgeryExtra, revenueExtra) => ({ surgeries:[surgery(surgeryExtra)], consultations:[], extraRevenues:[revenue(revenueExtra)] })
const same = { status:'same', sourceType:'surgery', sourceId:'s1' }
const range = { startDate:'2026-01-01', endDate:'2026-12-31', balanceDate:'2026-12-31' }
const totals = data => {
  const metrics = buildMetrics(data, range)
  const cash = rows => rows.reduce((sum, item) => sum + item.value, 0)
  return { dre:metrics.grossRevenue, cash:cash(metrics.entriesFinancial), open:cash(metrics.accountsReceivable) }
}

test('só sugere: sem confirmação os totais não mudam', () => {
  const data = base()
  expect(totals(data)).toEqual({ dre:21000, cash:2000, open:19000 })
  const review = reviewReceiptMatches(data)
  expect(review.pending).toHaveLength(1)
  expect(review.pendingAmount).toBe(1000)
})

test('confirmar tira a repetição de DRE e caixa, mantém o saldo e preserva os registros', () => {
  const before = base()
  const after = applyReceiptDecision(before, 'r1', reviewReceiptMatches(before).pending[0].receipt, 'same')
  expect(after.extraRevenues[0]).toMatchObject({ value:1000, patientId:'p1', receiptMatch:same })
  expect(totals(after)).toEqual({ dre:20000, cash:1000, open:19000 })
  expect(reconcileLedger(after).sources.every(item => item.diff === 0)).toBe(true)
  expect(auditLedgerReadiness(after).issues.map(item => item.code)).not.toContain('source_difference')

  const delta = buildLedgerPersistenceDelta(after, before)
  expect(delta.archive).toEqual([])
  expect(delta.ledger.entries).toHaveLength(1)
  expect(delta.ledger.entries[0]).toMatchObject({ source_type:'extra_revenue', status:'canceled' })
  expect(totals(applyReceiptDecision(after, 'r1', null, null))).toEqual(totals(before))
})

for (const [name, change] of [
  ['cirurgia cancelada', { paymentStatus:'cancelado' }],
  ['valor do sinal alterado', { signalAmount:900 }],
  ['sinal removido', { signalAmount:0, signalDate:'' }],
]) {
  test(`${name}: a entrada volta a contar e é avisada`, () => {
    const data = base(change, { receiptMatch:same })
    expect(confirmedReceiptMatches(data).size).toBe(0)
    expect(reviewReceiptMatches(data).stale.map(item => item.id)).toEqual(['r1'])
    expect(buildLedger(data).entries.find(item => item.source_type === 'extra_revenue').status).toBe('paid')
  })
}

test('cirurgia excluída: a entrada volta a contar', () => {
  expect(totals({ ...base({}, { receiptMatch:same }), surgeries:[] }).cash).toBe(1000)
})

test('um sinal nunca explica duas entradas', () => {
  const data = base({}, { receiptMatch:same })
  data.extraRevenues.push(revenue({ id:'r2', receiptMatch:same }))
  expect([...confirmedReceiptMatches(data).keys()]).toEqual(['r1'])
  expect(totals(data).cash).toBe(2000)
  expect(reviewReceiptMatches({ ...data, extraRevenues:data.extraRevenues.map(item => ({ ...item, receiptMatch:null })) }).pending).toHaveLength(1)
})

test('valor, data, pessoa ou situação diferente não é sugerido', () => {
  for (const change of [{ value:1000.01 }, { receivedDate:'2026-10-14' }, { description:'PIX Clara Nunes Prado' }, { status:'pendente' }, { status:'cancelado' },
    { receiptMatch:{ ...same, status:'different' } }]) {
    expect(reviewReceiptMatches(base({}, change)).pending, JSON.stringify(change)).toEqual([])
  }
})

test('cadastro repetido só entra com o nome completo', () => {
  expect(reviewReceiptMatches(base({}, { patientId:'p2' })).pending).toHaveLength(1)
  expect(reviewReceiptMatches(base({}, { patientId:'p2', description:'PIX Beatriz Moreira' })).pending).toEqual([])
})

test('estorno da baixa da consulta devolve a entrada aos totais', () => {
  const data = status => ({ surgeries:[], consultations:[{ id:'c1', patient:'Ana Lima', patientId:'p1', value:400, date:'2026-10-10', paymentMethod:'pix', paymentStatus:'pendente', receiptSettlements:{ 1:{ amount:400, receivedDate:'2026-10-10', status } } }],
    extraRevenues:[revenue({ value:400, receiptMatch:{ status:'same', sourceType:'consultation', sourceId:'c1' } })] })
  expect(totals(data('active')).cash).toBe(400)
  expect(confirmedReceiptMatches(data('active')).size).toBe(1)
  expect(confirmedReceiptMatches(data('reversed')).size).toBe(0)
})

test('ficha: confirmada sai da soma e do aviso, inclusive com a cirurgia em outro cadastro', () => {
  const data = base({}, { receiptMatch:same, patientId:'p1' })
  expect(buildPatientLinkedRevenues('p1', data)).toMatchObject({ received:0, possibleDuplicates:0 })
  const other = base({}, { receiptMatch:same, patientId:'p2' })
  expect(buildPatientLinkedRevenues('p2', { extraRevenues:other.extraRevenues, receiptMatches:confirmedReceiptMatches(other) }).received).toBe(0)
})

test('assistente chega aos mesmos totais da tela', () => {
  const rows = receiptMatch => mapFinancialRows({
    surgeries:[{ id:'s1', total_value:20000, signal_amount:1000, signal_date:'2026-10-10', date:'2026-12-01', payment_method:'pix', payment_status:'pendente' }],
    extra_revenues:[{ id:'r1', category:'outras_receitas', value:1000, date:'2026-10-12', received_date:'2026-10-12', status:'recebido', receipt_match:receiptMatch }],
  })
  expect(totals(rows(null))).toEqual(totals(base()))
  expect(totals(rows(same))).toEqual(totals(base({}, { receiptMatch:same })))
})
