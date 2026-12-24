import { paymentScheduleFlow } from './paymentScheduleFlow.js'
import { RECEIPT_WINDOW_DAYS, confirmedReceiptMatches, daysBetween } from './revenueReceiptMatch.js'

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

// Entradas do Financeiro (planilha importada ou lançamento manual) já ligadas ao paciente.
//
// São exibidas À PARTE: não abatem o saldo da cirurgia, porque o vínculo entre a entrada e a
// parcela ainda não existe. Quando a cirurgia/consulta já tem um recebimento de mesmo valor em até
// 3 dias, a linha sai marcada como possível repetida — nunca é descontada nem escondida aqui. Só a
// confirmada pela gestão sai da soma. `receiptMatches` vem do conjunto completo da clínica, para
// valer também quando a cirurgia está em outro cadastro da mesma pessoa.
export function buildPatientLinkedRevenues(patientId, { extraRevenues = [], surgeries = [], consultations = [], receiptMatches = confirmedReceiptMatches({ extraRevenues, surgeries, consultations }) } = {}) {
  if (!patientId) return { items:[], received:0, possibleDuplicates:0 }
  const paid = []
  for (const { collection, sourceType, totalField, labelPrefix } of [
    { collection:surgeries, sourceType:'surgery', totalField:'totalValue', labelPrefix:'Cirurgia' },
    { collection:consultations, sourceType:'consultation', totalField:'value', labelPrefix:'Consulta' },
  ]) {
    for (const record of collection) {
      if ((record.patientId || record.patient_id) !== patientId) continue
      for (const installment of paymentScheduleFlow(record[totalField], record).paidInstallments || []) {
        if (installment.settlementDate) paid.push({ amount:Number(installment.amount), date:installment.settlementDate, label:labelPrefix, sourceType, sourceId:record.id, used:false })
      }
    }
  }

  const items = extraRevenues
    .filter(item => item.patientId === patientId && item.status !== 'cancelado')
    .map(item => {
      const received = (item.status || 'recebido') === 'recebido'
      return {
        id:item.id,
        description:item.description || 'Entrada sem descrição',
        amount:Number(item.value) || 0,
        date:(received ? item.receivedDate || item.date : item.dueDate || item.date) || '',
        received,
        chartAccountId:item.chartAccountId || null,
        category:item.category || '',
        imported:item.isFinancialImport === true,
        method:item.paymentMethod || '',
        possibleDuplicate:null,
        decision:item.receiptMatch || null,
        confirmedReceipt:receiptMatches.get(item.id) || null,
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date))

  // Cada recebimento da cirurgia explica no máximo UMA entrada: duas entradas iguais não podem ser
  // as duas "repetidas" do mesmo pagamento.
  for (const { confirmedReceipt:receipt } of items) {
    const event = receipt && paid.find(entry => !entry.used && entry.sourceId === receipt.sourceId && entry.date === receipt.date && Math.abs(entry.amount - receipt.amount) < 0.01)
    if (event) event.used = true
  }
  for (const item of items) {
    if (!item.received || !item.date || item.confirmedReceipt) continue
    const match = paid
      .filter(event => !event.used && !(item.decision?.status === 'different' && item.decision.sourceId === event.sourceId) && Math.abs(event.amount - item.amount) < 0.01 && daysBetween(event.date, item.date) <= RECEIPT_WINDOW_DAYS)
      .sort((a, b) => daysBetween(a.date, item.date) - daysBetween(b.date, item.date))[0]
    if (!match) continue
    match.used = true
    item.possibleDuplicate = { label:match.label, date:match.date }
  }

  const cents = list => list.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100
  return {
    items:items.reverse(),
    received:cents(items.filter(item => item.received && !item.confirmedReceipt)),
    possibleDuplicates:cents(items.filter(item => item.possibleDuplicate)),
  }
}
