import { paymentScheduleFlow } from './paymentScheduleFlow.js'

// Reusa a MESMA função canônica de cronograma (paymentScheduleFlow) que o razão e
// a tela Financeiro já usam, pra que "último pagamento" e "pendências" na ficha do
// paciente nunca divirjam do que Finance.jsx > Contas a Receber mostra.

const SOURCES = [
  { key:'cirurgia', collectionKey:'surgeries', totalField:'totalValue', labelPrefix:'Cirurgia' },
  { key:'consulta', collectionKey:'consultations', totalField:'value', labelPrefix:'Consulta' },
]

function recordLabel(labelPrefix, record, procedures) {
  if (labelPrefix !== 'Cirurgia') return labelPrefix
  const procedure = procedures.find(item => item.id === record.procedureId)
  return procedure?.name ? `${labelPrefix}: ${procedure.name}` : labelPrefix
}

export function buildPatientReceivables(patientId, { surgeries = [], consultations = [], procedures = [] } = {}) {
  const paidEvents = []
  const pendingInstallments = []
  const collections = { surgeries, consultations }

  for (const { key, collectionKey, totalField, labelPrefix } of SOURCES) {
    for (const record of collections[collectionKey]) {
      if ((record.patientId || record.patient_id) !== patientId) continue
      const label = recordLabel(labelPrefix, record, procedures)
      const total = record[totalField]
      const flow = paymentScheduleFlow(total, record)

      for (const paid of flow.paidInstallments || []) {
        if (!paid.settlementDate) continue
        paidEvents.push({ date:paid.settlementDate, amount:paid.amount, method:paid.method || '', label })
      }

      const openCount = (flow.openInstallments || []).length
      // Total do contrato (pagas + em aberto) — diferente de openCount, que só conta o que falta.
      // É o que permite mostrar "parcela 2/3" em vez de só "2 em aberto" quando já pagou a 1ª.
      const installmentsTotal = (flow.paidInstallments || []).length + openCount
      for (const open of flow.openInstallments || []) {
        pendingInstallments.push({
          id:`${key}-${record.id}-${open.index}`,
          source:key,
          sourceId:record.id,
          label,
          dueDate:open.dueDate || open.date || null,
          value:open.amount,
          openInstallments:openCount,
          installmentsTotal,
          openInstallmentRows:[{ installmentNumber:open.index + 1, sourceInstallmentNumber:open.index + 1, amount:open.amount }],
        })
      }
    }
  }

  paidEvents.sort((a, b) => String(a.date).localeCompare(String(b.date)))
  pendingInstallments.sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))

  return {
    lastPayment:paidEvents.at(-1) || null,
    pendingInstallments,
  }
}
