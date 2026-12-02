import { paymentScheduleFlow } from './paymentScheduleFlow.js'
import { today } from '../utils.js'

// Reusa a MESMA função canônica de cronograma (paymentScheduleFlow) que o razão, Finance e a
// ficha do paciente já usam — "quitada" nunca é recalculado de outro jeito aqui.

const WARNING_DAYS = 4
const ALARM_DAYS = 2

function diffCalendarDays(dateISO, todayISO) {
  const a = new Date(`${dateISO}T00:00:00`)
  const b = new Date(`${todayISO}T00:00:00`)
  return Math.round((a - b) / 86400000)
}

export function computeSurgeryPaymentAlerts(data, todayISO = today()) {
  const patientsById = new Map((data?.patients || []).map(p => [p.id, p]))
  const alerts = []

  for (const record of data?.surgeries || []) {
    if (record.paymentStatus === 'cancelado' || !record.date) continue
    const openAmount = paymentScheduleFlow(record.totalValue, record).openAmount || 0
    if (openAmount <= 0) continue

    const daysUntil = diffCalendarDays(record.date, todayISO)
    const tier = daysUntil <= ALARM_DAYS ? 'alarm' : daysUntil <= WARNING_DAYS ? 'warning' : null
    if (!tier) continue

    const patient = patientsById.get(record.patientId || record.patient_id)
    alerts.push({
      key:`surgery-payment-${record.id}-${tier}`,
      tier,
      patientId:patient?.id || null,
      patientName:patient?.full_name || patient?.fullName || 'Paciente',
      surgeryId:record.id,
      date:record.date,
      daysUntil,
      openAmount,
    })
  }

  return alerts.sort((a, b) => a.daysUntil - b.daysUntil)
}
