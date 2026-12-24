import { expect, test } from '@playwright/test'
import { encodePaymentMethod } from '../../src/lib/paymentMethodCodec.js'
import { buildPatientLinkedRevenues, buildPatientReceivables } from '../../src/lib/patientReceivables.js'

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

test('entradas ligadas ao paciente aparecem à parte, sem mexer nas pendências da cirurgia', () => {
  const surgeries = [{ id:'s1', patientId:'patient-1', totalValue:20000, paymentStatus:'pendente', signalAmount:1000, signalDate:'2026-10-10', signalPaymentMethod:'pix', date:'2026-12-01' }]
  const extraRevenues = [
    { id:'r1', patientId:'patient-1', value:1000, receivedDate:'2026-10-12', status:'recebido', description:'Sinal', isFinancialImport:true },
    { id:'r2', patientId:'patient-1', value:1000, receivedDate:'2026-10-13', status:'recebido', description:'Outra parcela' },
    { id:'r3', patientId:'patient-1', value:500, receivedDate:'2026-11-01', status:'recebido', description:'Prótese' },
    { id:'r4', patientId:'patient-1', value:300, dueDate:'2026-12-20', status:'pendente', description:'A receber' },
    { id:'r5', patientId:'patient-2', value:999, receivedDate:'2026-10-10', status:'recebido' },
    { id:'r6', patientId:'patient-1', value:777, receivedDate:'2026-10-10', status:'cancelado' },
  ]
  const before = buildPatientReceivables('patient-1', { surgeries })
  const result = buildPatientLinkedRevenues('patient-1', { extraRevenues, surgeries })
  expect(result.items.map(item => item.id)).toEqual(['r4', 'r3', 'r2', 'r1'])
  expect(result.received).toBe(2500)
  // O sinal explica uma única entrada, não as duas de mesmo valor.
  expect(result.items.filter(item => item.possibleDuplicate).map(item => item.id)).toEqual(['r1'])
  expect(result.possibleDuplicates).toBe(1000)
  expect(buildPatientReceivables('patient-1', { surgeries })).toEqual(before)
})

test('mesmo valor fora de 3 dias não é marcado como repetido', () => {
  const surgeries = [{ id:'s1', patientId:'p', totalValue:9000, paymentStatus:'pago', paymentDate:'2026-10-10' }]
  const extraRevenues = [{ id:'r', patientId:'p', value:9000, receivedDate:'2026-10-14', status:'recebido' }]
  expect(buildPatientLinkedRevenues('p', { extraRevenues, surgeries }).possibleDuplicates).toBe(0)
  expect(buildPatientLinkedRevenues('', { extraRevenues:[{ id:'x', value:1 }] }).items).toEqual([])
})
