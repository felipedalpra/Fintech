import { expect, test } from '@playwright/test'
import { computeSurgeryPaymentAlerts } from '../../src/lib/surgeryPaymentAlerts.js'

const patients = [{ id:'patient-1', full_name:'Maria Silva' }]
const TODAY = '2026-12-02'

test('cirurgia quitada não gera alerta mesmo perto da data', () => {
  const data = { surgeries:[{ id:'s1', patientId:'patient-1', date:'2026-12-04', totalValue:10000, paymentStatus:'pago' }], patients }
  expect(computeSurgeryPaymentAlerts(data, TODAY)).toEqual([])
})

test('cirurgia cancelada não gera alerta mesmo com saldo em aberto', () => {
  const data = { surgeries:[{ id:'s1', patientId:'patient-1', date:'2026-12-03', totalValue:10000, paymentStatus:'cancelado' }], patients }
  expect(computeSurgeryPaymentAlerts(data, TODAY)).toEqual([])
})

test('cirurgia sem pagamento a 4 dias gera aviso (warning)', () => {
  const data = { surgeries:[{ id:'s1', patientId:'patient-1', date:'2026-12-06', totalValue:10000, paymentStatus:'pendente' }], patients }
  const result = computeSurgeryPaymentAlerts(data, TODAY)
  expect(result).toHaveLength(1)
  expect(result[0]).toMatchObject({
    key:'surgery-payment-s1-warning', tier:'warning', patientId:'patient-1', patientName:'Maria Silva',
    surgeryId:'s1', date:'2026-12-06', daysUntil:4, openAmount:10000,
  })
})

test('cirurgia sem pagamento a 2 dias gera alarme (alarm)', () => {
  const data = { surgeries:[{ id:'s1', patientId:'patient-1', date:'2026-12-04', totalValue:10000, paymentStatus:'pendente' }], patients }
  const result = computeSurgeryPaymentAlerts(data, TODAY)
  expect(result).toHaveLength(1)
  expect(result[0]).toMatchObject({ key:'surgery-payment-s1-alarm', tier:'alarm', daysUntil:2 })
})

test('cirurgia sem pagamento a 10 dias ainda não entra na janela de alerta', () => {
  const data = { surgeries:[{ id:'s1', patientId:'patient-1', date:'2026-12-12', totalValue:10000, paymentStatus:'pendente' }], patients }
  expect(computeSurgeryPaymentAlerts(data, TODAY)).toEqual([])
})

test('cirurgia que já passou e continua sem pagamento permanece em alarme', () => {
  const data = { surgeries:[{ id:'s1', patientId:'patient-1', date:'2026-11-28', totalValue:10000, paymentStatus:'pendente' }], patients }
  const result = computeSurgeryPaymentAlerts(data, TODAY)
  expect(result).toHaveLength(1)
  expect(result[0]).toMatchObject({ tier:'alarm', daysUntil:-4 })
})

test('ordena por urgência (menor daysUntil primeiro) e resolve nome de paciente desconhecido', () => {
  const twoPatients = [...patients, { id:'patient-2', full_name:'' }]
  const data = {
    surgeries:[
      { id:'far', patientId:'patient-1', date:'2026-12-06', totalValue:5000, paymentStatus:'pendente' },
      { id:'near', patientId:'patient-2', date:'2026-12-03', totalValue:3000, paymentStatus:'pendente' },
    ],
    patients:twoPatients,
  }
  const result = computeSurgeryPaymentAlerts(data, TODAY)
  expect(result.map(a => a.surgeryId)).toEqual(['near', 'far'])
  expect(result[0].patientName).toBe('Paciente')
})
