import { expect, test } from '@playwright/test'
import { encodePaymentMethod } from '../../src/lib/paymentMethodCodec.js'
import { paymentScheduleFlow } from '../../src/lib/paymentScheduleFlow.js'
import { buildLedger } from '../../src/lib/financialLedger.js'

const method = encodePaymentMethod({ payments:[
  { date:'2026-10-10', amount:400, method:'pix' },
  { date:'2026-11-10', amount:600, method:'boleto' },
] })

test('liquidação por parcela preserva vencimento e usa data real de caixa', () => {
  const flow = paymentScheduleFlow(1000, {
    paymentMethod:method,
    paymentStatus:'pendente',
    receiptSettlements:{ '1':{ receivedDate:'2026-10-16', amount:400, method:'pix' } },
  })
  expect(flow.paidInstallments[0]).toMatchObject({ dueDate:'2026-10-10', settlementDate:'2026-10-16', amount:400 })
  expect(flow.openInstallments[0]).toMatchObject({ dueDate:'2026-11-10', amount:600 })
  expect(flow.paidAmount).toBe(400)
  expect(flow.openAmount).toBe(600)
})

test('razão persiste vencimento e recebimento em campos distintos sem perder total', () => {
  const ledger = buildLedger({ surgeries:[{
    id:'11111111-1111-4111-8111-111111111111', patient:'Ana', totalValue:1000,
    date:'2026-10-01', paymentMethod:method, paymentStatus:'pendente',
    receiptSettlements:{ '1':{ receivedDate:'2026-10-16', amount:400, method:'pix' } },
  }] })
  expect(ledger.installments[0]).toEqual([
    expect.objectContaining({ installment_number:1, amount:400, due_date:'2026-10-10', settlement_date:'2026-10-16', status:'paid' }),
    expect.objectContaining({ installment_number:2, amount:600, due_date:'2026-11-10', settlement_date:null, status:'pending' }),
  ])
  expect(ledger.entries[0].status).toBe('partially_paid')
})

test('settlements explícitos não inferem outra parcela só porque ela venceu antes da data real', () => {
  const flow = paymentScheduleFlow(1000, {
    paymentMethod:method,
    paymentStatus:'pendente',
    paymentDate:'2026-12-12',
    receiptSettlements:{ '1':{ receivedDate:'2026-12-12', amount:400, method:'pix' } },
  })
  expect(flow.paidInstallments).toHaveLength(1)
  expect(flow.openInstallments).toHaveLength(1)
  expect(flow.openAmount).toBe(600)
})

test('liquidação explícita preserva o valor histórico recebido', () => {
  const changedSchedule = encodePaymentMethod({ payments:[
    { date:'2026-10-10', amount:100, method:'pix' },
    { date:'2026-11-10', amount:900, method:'boleto' },
  ] })
  const flow = paymentScheduleFlow(1000, {
    paymentMethod:changedSchedule,
    paymentStatus:'pendente',
    receiptSettlements:{ '1':{ receivedDate:'2026-10-16', amount:400, method:'pix' } },
  })
  expect(flow.paidInstallments[0]).toMatchObject({ amount:400, settlementDate:'2026-10-16' })
  expect(flow.paidAmount).toBe(400)
  expect(flow.openInstallments).toEqual([expect.objectContaining({ amount:600 })])
  expect(flow.openAmount).toBe(600)
  expect([...flow.paidInstallments, ...flow.openInstallments].reduce((sum, item) => sum + item.amount, 0)).toBe(1000)
})

test('liquidação histórica menor que a parcela redistribui todo o saldo sem perder valor', () => {
  const flow = paymentScheduleFlow(1000, {
    paymentMethod:encodePaymentMethod({ payments:[
      { date:'2026-10-10', amount:500, method:'pix' },
      { date:'2026-11-10', amount:500, method:'boleto' },
    ] }),
    paymentStatus:'pendente',
    receiptSettlements:{ '1':{ receivedDate:'2026-10-16', amount:300, method:'pix' } },
  })
  expect(flow.paidAmount).toBe(300)
  expect(flow.openAmount).toBe(700)
  expect(flow.openInstallments).toEqual([expect.objectContaining({ amount:700, dueDate:'2026-11-10' })])
  expect([...flow.paidInstallments, ...flow.openInstallments].reduce((sum, item) => sum + item.amount, 0)).toBe(1000)
})

test('liquidação parcial sem cronograma preserva o saldo aberto', () => {
  const flow = paymentScheduleFlow(1000, {
    date:'2026-10-10', dueDate:'2026-10-10', paymentStatus:'pendente',
    receiptSettlements:{ '1':{ receivedDate:'2026-10-16', amount:300, method:'pix' } },
  })
  expect(flow.paidAmount).toBe(300)
  expect(flow.openAmount).toBe(700)
  expect(flow.paidInstallments[0]).toMatchObject({ amount:300, settlementDate:'2026-10-16' })
  expect(flow.openInstallments[0]).toMatchObject({ amount:700, settlementDate:null })
})

test('sinal de cirurgia entra no caixa na data informada e reduz o saldo sem duplicar receita', () => {
  const flow = paymentScheduleFlow(100000, {
    date:'2026-11-28',
    dueDate:'2026-12-10',
    paymentStatus:'parcelado',
    paymentMethod:'pix',
    signalAmount:5000,
    signalDate:'2026-11-20',
    signalPaymentMethod:'cartao',
  })

  expect(flow.paidInstallments[0]).toMatchObject({ isSignal:true, amount:5000, settlementDate:'2026-11-20', method:'cartao' })
  expect(flow.openInstallments[0]).toMatchObject({ amount:95000, dueDate:'2026-12-10' })
  expect(flow.paidAmount).toBe(5000)
  expect(flow.openAmount).toBe(95000)
  expect([...flow.paidInstallments, ...flow.openInstallments].reduce((sum, item) => sum + item.amount, 0)).toBe(100000)
})

test('sinal é separado antes do cronograma e as parcelas usam somente o saldo restante', () => {
  const scheduled = encodePaymentMethod({ paymentScheduleMode:'duas_datas', payments:[
    { date:'2026-12-10', amount:47500, method:'pix' },
    { date:'2027-01-10', amount:47500, method:'cartao' },
  ] })
  const flow = paymentScheduleFlow(100000, {
    paymentMethod:scheduled,
    paymentStatus:'parcelado',
    signalAmount:5000,
    signalDate:'2026-11-20',
    signalPaymentMethod:'pix',
  })

  expect(flow.paidInstallments[0]).toMatchObject({ isSignal:true, amount:5000, dueDate:'2026-11-20' })
  expect(flow.openInstallments).toEqual([
    expect.objectContaining({ amount:47500, dueDate:'2026-12-10' }),
    expect.objectContaining({ amount:47500, dueDate:'2027-01-10' }),
  ])
  expect(flow.paidAmount).toBe(5000)
  expect(flow.openAmount).toBe(95000)
})

test('sinal integral quita a cirurgia sem criar parcela aberta', () => {
  const flow = paymentScheduleFlow(100000, {
    date:'2026-11-28',
    paymentStatus:'pago',
    signalAmount:100000,
    signalDate:'2026-11-20',
    signalPaymentMethod:'pix',
  })

  expect(flow.paidInstallments).toHaveLength(1)
  expect(flow.paidInstallments[0]).toMatchObject({ isSignal:true, amount:100000 })
  expect(flow.openInstallments).toHaveLength(0)
  expect(flow.paidAmount).toBe(100000)
  expect(flow.openAmount).toBe(0)
})
