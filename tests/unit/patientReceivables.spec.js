import { expect, test } from '@playwright/test'
import { encodePaymentMethod } from '../../src/lib/paymentMethodCodec.js'
import { buildPatientReceivables } from '../../src/lib/patientReceivables.js'

const twoInstallments = encodePaymentMethod({ payments:[
  { date:'2026-10-10', amount:4000, method:'pix' },
  { date:'2026-11-10', amount:6000, method:'boleto' },
] })

test('sem nenhuma cirurgia/consulta, não há último pagamento nem pendência', () => {
  const result = buildPatientReceivables('patient-1', { surgeries:[], consultations:[], procedures:[] })
  expect(result.lastPayment).toBe(null)
  expect(result.pendingInstallments).toEqual([])
})

test('encontra o último pagamento entre cirurgia e consulta do paciente e ignora outros pacientes', () => {
  const surgeries = [
    { id:'surgery-1', patientId:'patient-1', totalValue:10000, paymentStatus:'pago', paymentDate:'2026-11-03', procedureId:'proc-1' },
    { id:'surgery-2', patientId:'patient-2', totalValue:5000, paymentStatus:'pago', paymentDate:'2026-12-01' },
  ]
  const consultations = [
    { id:'consult-1', patientId:'patient-1', value:800, paymentStatus:'pago', paymentDate:'2026-11-20' },
  ]
  const procedures = [{ id:'proc-1', name:'Mamoplastia' }]

  const result = buildPatientReceivables('patient-1', { surgeries, consultations, procedures })

  expect(result.lastPayment).toMatchObject({ date:'2026-11-20', amount:800, label:'Consulta' })
  expect(result.pendingInstallments).toEqual([])
})

test('lista parcelas abertas de uma cirurgia parcelada com referência ao procedimento', () => {
  const surgeries = [
    { id:'surgery-1', patientId:'patient-1', totalValue:10000, paymentStatus:'pendente', paymentMethod:twoInstallments, procedureId:'proc-1' },
  ]
  const procedures = [{ id:'proc-1', name:'Mamoplastia' }]

  const result = buildPatientReceivables('patient-1', { surgeries, consultations:[], procedures })

  expect(result.pendingInstallments).toHaveLength(2)
  expect(result.pendingInstallments[0]).toMatchObject({
    source:'cirurgia', sourceId:'surgery-1', label:'Cirurgia: Mamoplastia', dueDate:'2026-10-10', value:4000, openInstallments:2, installmentsTotal:2,
  })
  expect(result.pendingInstallments[0].openInstallmentRows).toEqual([
    { installmentNumber:1, sourceInstallmentNumber:1, amount:4000 },
  ])
  expect(result.pendingInstallments[1]).toMatchObject({ dueDate:'2026-11-10', value:6000, openInstallments:2, installmentsTotal:2 })
})

test('parcela aberta mostra o número dela sobre o total de parcelas do contrato (não só quantas estão em aberto)', () => {
  const threeInstallments = encodePaymentMethod({ payments:[
    { date:'2026-10-10', amount:3000, method:'pix' },
    { date:'2026-11-10', amount:3000, method:'pix' },
    { date:'2026-12-10', amount:4000, method:'boleto' },
  ] })
  const surgeries = [{
    id:'surgery-1', patientId:'patient-1', totalValue:10000, paymentStatus:'pendente', paymentMethod:threeInstallments,
    receiptSettlements:{ '1':{ receivedDate:'2026-10-11', amount:3000, method:'pix' } },
  }]

  const result = buildPatientReceivables('patient-1', { surgeries, consultations:[], procedures:[] })

  expect(result.pendingInstallments).toHaveLength(2)
  expect(result.pendingInstallments[0]).toMatchObject({ dueDate:'2026-11-10', installmentsTotal:3 })
  expect(result.pendingInstallments[0].openInstallmentRows[0]).toMatchObject({ installmentNumber:2, sourceInstallmentNumber:2 })
  expect(result.pendingInstallments[1]).toMatchObject({ dueDate:'2026-12-10', installmentsTotal:3 })
  expect(result.pendingInstallments[1].openInstallmentRows[0]).toMatchObject({ installmentNumber:3, sourceInstallmentNumber:3 })
})

test('parcela já paga some das pendências e aparece como último pagamento', () => {
  const surgeries = [{
    id:'surgery-1', patientId:'patient-1', totalValue:10000, paymentStatus:'pendente', paymentMethod:twoInstallments,
    receiptSettlements:{ '1':{ receivedDate:'2026-10-11', amount:4000, method:'pix' } },
  }]

  const result = buildPatientReceivables('patient-1', { surgeries, consultations:[], procedures:[] })

  expect(result.pendingInstallments).toHaveLength(1)
  expect(result.pendingInstallments[0]).toMatchObject({ dueDate:'2026-11-10', value:6000 })
  expect(result.lastPayment).toMatchObject({ date:'2026-10-11', amount:4000, method:'pix', label:'Cirurgia' })
})
