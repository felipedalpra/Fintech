import { expect, test } from '@playwright/test'
import { settleReceivableInstallment, applyReceivableSettlement } from '../../src/lib/receivablePaymentSettlement.js'

function account(overrides = {}) {
  return {
    source:'cirurgia',
    sourceId:'surgery-1',
    openInstallmentRows:[{ installmentNumber:1, sourceInstallmentNumber:1, amount:10000 }],
    openInstallments:1,
    ...overrides,
  }
}

test('settleReceivableInstallment paga a única parcela e marca o registro como pago', () => {
  const record = { id:'surgery-1', patient:'Ana', totalValue:10000, paymentStatus:'pendente' }
  const settled = settleReceivableInstallment(record, account(), 'pix', '2026-12-02')

  expect(settled.paymentStatus).toBe('pago')
  expect(settled.paymentDate).toBe('2026-12-02')
  expect(settled.receiptSettlements['1']).toMatchObject({ receivedDate:'2026-12-02', amount:10000, method:'pix' })
})

test('settleReceivableInstallment mantém pendente quando ainda restam parcelas abertas', () => {
  const record = { id:'surgery-1', patient:'Ana', totalValue:10000, paymentStatus:'pendente' }
  const parcelAccount = account({
    openInstallmentRows:[{ installmentNumber:1, sourceInstallmentNumber:1, amount:4000 }],
    openInstallments:2,
  })
  const settled = settleReceivableInstallment(record, parcelAccount, 'pix', '2026-12-02')

  expect(settled.paymentStatus).toBe('pendente')
  expect(settled.receiptSettlements['1']).toMatchObject({ amount:4000, method:'pix' })
})

test('applyReceivableSettlement atualiza somente a cirurgia referenciada', () => {
  const data = {
    surgeries:[
      { id:'surgery-1', patient:'Ana', totalValue:10000, paymentStatus:'pendente' },
      { id:'surgery-2', patient:'Bia', totalValue:5000, paymentStatus:'pendente' },
    ],
    consultations:[],
  }
  const next = applyReceivableSettlement(data, account(), 'pix', '2026-12-02')

  expect(next.surgeries.find(s => s.id === 'surgery-1').paymentStatus).toBe('pago')
  expect(next.surgeries.find(s => s.id === 'surgery-2').paymentStatus).toBe('pendente')
})

test('applyReceivableSettlement atualiza somente a consulta referenciada', () => {
  const data = {
    surgeries:[],
    consultations:[
      { id:'consult-1', patient:'Ana', value:800, paymentStatus:'pendente' },
      { id:'consult-2', patient:'Bia', value:800, paymentStatus:'pendente' },
    ],
  }
  const item = account({ source:'consulta', sourceId:'consult-1', openInstallmentRows:[{ installmentNumber:1, sourceInstallmentNumber:1, amount:800 }] })
  const next = applyReceivableSettlement(data, item, 'pix', '2026-12-02')

  expect(next.consultations.find(c => c.id === 'consult-1').paymentStatus).toBe('pago')
  expect(next.consultations.find(c => c.id === 'consult-2').paymentStatus).toBe('pendente')
})

test('applyReceivableSettlement rejeita origens fora do escopo de paciente', () => {
  const data = { surgeries:[], consultations:[] }
  expect(() => applyReceivableSettlement(data, account({ source:'venda_produto' }), 'pix', '2026-12-02'))
    .toThrow()
})
