import { expect, test } from '@playwright/test'
import { buildMetrics } from '../../src/financialMetrics.js'
import { reconcileLedger } from '../../src/lib/financialLedger.js'
import { encodePaymentMethod } from '../../src/lib/paymentMethodCodec.js'
import { paymentScheduleFlow } from '../../src/lib/paymentScheduleFlow.js'
import { settleReceivableInstallment } from '../../src/lib/receivablePaymentSettlement.js'
import { reverseReceivableInstallment } from '../../src/lib/receivablePaymentReversal.js'
import { applyReceiptDecision, confirmedReceiptMatches, reviewReceiptMatches } from '../../src/lib/revenueReceiptMatch.js'
import { canSettleSurgeryWith, saveRevenueDecision, settleRevenueOnSurgery, surgeryMoney } from '../../src/lib/surgeryRevenueSettlement.js'

const surgery = extra => ({ id:'s1', patient:'Ana Lima', patientId:'p1', totalValue:25000, signalAmount:0, signalDate:'', date:'2026-12-15', competenceDate:'2026-12-15', dueDate:'2026-12-15', paymentMethod:'pix', paymentStatus:'pendente', paymentDate:'', receiptSettlements:{}, ...extra })
const revenue = (id, value, date, extra) => ({ id, description:'PIX Ana Lima', category:'outras_receitas', value, date, receivedDate:date, status:'recebido', patientId:'p1', receiptMatch:null, ...extra })
const base = (surgeryExtra, revenues = [revenue('r1', 5000, '2026-11-20')]) => ({ surgeries:[surgery(surgeryExtra)], consultations:[], extraRevenues:revenues })
const totals = data => {
  const metrics = buildMetrics(data, { startDate:'2026-01-01', endDate:'2027-12-31', balanceDate:'2027-12-31' })
  const sum = rows => Math.round(rows.reduce((total, item) => total + item.value * 100, 0)) / 100
  return { dre:metrics.grossRevenue, cash:sum(metrics.entriesFinancial), open:sum(metrics.accountsReceivable) }
}
const schedule = (...payments) => encodePaymentMethod({ payments })

test('abater reduz a dívida, conta uma vez só e usa a data do extrato', () => {
  const before = base()
  expect(totals(before)).toEqual({ dre:30000, cash:5000, open:25000 })
  const after = settleRevenueOnSurgery(before, 'r1', 's1')
  expect(totals(after)).toEqual({ dre:25000, cash:5000, open:20000 })
  expect(surgeryMoney(after.surgeries[0])).toEqual({ total:25000, paid:5000, open:20000, canceled:false })
  expect(paymentScheduleFlow(25000, after.surgeries[0]).paidInstallments).toMatchObject([{ amount:5000, settlementDate:'2026-11-20' }])
  expect(reconcileLedger(after).sources.every(item => item.diff === 0)).toBe(true)
  expect(reviewReceiptMatches(after)).toMatchObject({ pending:[], stale:[] })
  expect(applyReceiptDecision(after, 'r1', null, null)).toEqual(before)
})

test('várias entradas em qualquer ordem, e desfazer uma do meio', () => {
  const data = base({ signalAmount:1000, signalDate:'2026-10-01' }, [revenue('r1', 5000, '2026-11-20'), revenue('r2', 3000.33, '2026-10-10'), revenue('r3', 15999.67, '2027-01-05')])
  const all = ['r1', 'r2', 'r3'].reduce((current, id) => settleRevenueOnSurgery(current, id, 's1'), data)
  expect(totals(all)).toEqual({ dre:25000, cash:25000, open:0 })
  expect(all.surgeries[0].paymentStatus).toBe('pago')
  const undone = applyReceiptDecision(all, 'r1', null, null)
  expect(totals(undone)).toEqual({ dre:30000, cash:25000, open:5000 })
  expect(confirmedReceiptMatches(undone).size).toBe(2)
  const none = ['r3', 'r2'].reduce((current, id) => applyReceiptDecision(current, id, null, null), undone)
  expect(none).toEqual(data)
})

test('cronograma combinado: consome primeiro o que vence antes e volta igual', () => {
  const data = base({ paymentMethod:schedule({ date:'2026-11-10', amount:4000, method:'boleto' }, { date:'2026-12-10', amount:21000, method:'cartao' }) })
  const after = settleRevenueOnSurgery(data, 'r1', 's1')
  expect(paymentScheduleFlow(25000, after.surgeries[0]).openInstallments.map(item => [item.date, item.amount])).toEqual([['2026-12-10', 20000]])
  const undone = applyReceiptDecision(after, 'r1', null, null)
  expect(undone.surgeries[0].paymentMethod).toBe(data.surgeries[0].paymentMethod)
  expect(totals(undone)).toEqual(totals(data))
})

test('parcela já recebida é preservada', () => {
  const data = base({ paymentMethod:schedule({ date:'2026-11-10', amount:4000, method:'boleto' }, { date:'2026-12-10', amount:21000, method:'cartao' }),
    receiptSettlements:{ 1:{ receivedDate:'2026-11-11', amount:4000, method:'boleto', status:'received', history:[{ action:'x' }] } } })
  const after = settleRevenueOnSurgery(data, 'r1', 's1')
  expect(surgeryMoney(after.surgeries[0])).toMatchObject({ paid:9000, open:16000 })
  expect(Object.values(after.surgeries[0].receiptSettlements)).toContainEqual(data.surgeries[0].receiptSettlements[1])
  expect(applyReceiptDecision(after, 'r1', null, null).surgeries[0].receiptSettlements).toEqual(data.surgeries[0].receiptSettlements)
})

test('nunca abate mais do que falta, nem de cirurgia paga ou cancelada', () => {
  expect(canSettleSurgeryWith(surgery(), revenue('r', 25000, '2026-11-20'))).toBe(true)
  for (const [target, value] of [[surgery(), 25000.01], [surgery({ paymentStatus:'pago', paymentDate:'2026-12-15' }), 1], [surgery({ paymentStatus:'cancelado' }), 1]]) {
    expect(canSettleSurgeryWith(target, revenue('r', value, '2026-11-20'))).toBe(false)
  }
  expect(canSettleSurgeryWith(surgery(), revenue('r', 10, '', { status:'pendente' }))).toBe(false)
  expect(() => settleRevenueOnSurgery(base({ totalValue:4000 }), 'r1', 's1')).toThrow('maior')
  expect(() => settleRevenueOnSurgery(settleRevenueOnSurgery(base(), 'r1', 's1'), 'r1', 's1')).toThrow('já está ligada')
})

test('depois de abater, “Marcar como pago” e o estorno continuam fechando a conta', () => {
  const after = settleRevenueOnSurgery(base(), 'r1', 's1')
  const open = paymentScheduleFlow(25000, after.surgeries[0]).openInstallments[0]
  const paid = settleReceivableInstallment(after.surgeries[0], { value:open.amount, openInstallments:1, openInstallmentRows:[{ installmentNumber:open.index + 1, amount:open.amount }] }, 'pix', '2026-12-20')
  expect(totals({ ...after, surgeries:[paid] })).toEqual({ dre:25000, cash:25000, open:0 })

  const index = paymentScheduleFlow(25000, after.surgeries[0]).paidInstallments[0].index
  const reversed = { ...after, surgeries:[reverseReceivableInstallment(after.surgeries[0], { totalValue:25000, installmentNumber:index + 1 })] }
  expect(totals(reversed)).toEqual({ dre:30000, cash:5000, open:25000 })
  expect(reviewReceiptMatches(reversed).stale).toHaveLength(1)
  const cleared = applyReceiptDecision(reversed, 'r1', null, null)
  expect(totals(cleared)).toEqual({ dre:30000, cash:5000, open:25000 })
  expect(totals(settleRevenueOnSurgery(cleared, 'r1', 's1'))).toEqual({ dre:25000, cash:5000, open:20000 })
})

// Imita o app: a memória muda na hora; o banco só recebe o que difere da última gravação aceita.
function store(before, failOn) {
  const app = { memory:before, database:before, baseline:before, calls:0 }
  app.save = async updater => {
    app.memory = updater(app.memory)
    app.calls += 1
    const target = app.memory
    if (target.surgeries !== app.baseline.surgeries) app.database = { ...app.database, surgeries:target.surgeries }
    if (failOn === app.calls) throw new Error('recusado')
    app.database = target
    app.baseline = target
  }
  return app
}
const abate = current => settleRevenueOnSurgery(current, 'r1', 's1')

test('banco recusou a entrada: cirurgia não chega a ser gravada', async () => {
  const before = base()
  const app = store(before, 1)
  await expect(saveRevenueDecision(app.save, 'r1', abate)).rejects.toThrow('Nada foi alterado')
  expect(app.memory).toEqual(before)
  expect(app.database).toEqual(before)
})

test('caiu entre as duas gravações: a entrada continua contando e a mudança fica pendente', async () => {
  const app = store(base(), 2)
  await expect(saveRevenueDecision(app.save, 'r1', abate)).rejects.toThrow('ainda não foi confirmado')
  expect(totals(app.baseline)).toEqual({ dre:30000, cash:5000, open:25000 })
  expect(totals(app.memory)).toEqual({ dre:25000, cash:5000, open:20000 })
})
