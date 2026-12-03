import { today } from '../utils.js'
import { paymentScheduleFlow } from './paymentScheduleFlow.js'
import { withReceivedInstallmentHistory } from './receivablePaymentReversal.js'

// Extraído de Finance.jsx (fase "pagamentos na ficha do paciente") para que a
// ficha do paciente e a tela Financeiro deem baixa usando exatamente a mesma
// lógica — nunca duas implementações paralelas do mesmo cálculo financeiro.

export function settleReceivableInstallment(record, account, selectedPaymentMethod, receivedDate = today()) {
  const installment = account.openInstallmentRows?.[0] || { installmentNumber:1, amount:account.value }
  const sourceInstallmentNumber = installment.sourceInstallmentNumber || installment.installmentNumber
  const remainingOpenInstallments = Number(account.openInstallments || account.openInstallmentRows?.length || 1)
  const legacyFlow = paymentScheduleFlow(record.totalValue ?? record.value ?? account.value, record)
  const legacySettlements = Object.fromEntries((legacyFlow.paidInstallments || []).map(entry => [String(entry.index + 1), {
    receivedDate:entry.settlementDate || record.paymentDate || receivedDate,
    amount:entry.amount,
    method:entry.method || record.paymentMethod || 'manual',
    legacy:true,
  }]))
  const previousSettlements = {
    ...legacySettlements,
    ...(record.receiptSettlements || {}),
  }
  const receiptSettlements = {
    ...previousSettlements,
    [String(sourceInstallmentNumber)]:withReceivedInstallmentHistory(previousSettlements[String(sourceInstallmentNumber)], {
      receivedDate,
      amount:installment.amount,
      method:selectedPaymentMethod || installment.paymentMethod || record.paymentMethod || 'manual',
    }),
  }
  return {
    ...record,
    receiptSettlements,
    paymentDate:receivedDate,
    paymentStatus:remainingOpenInstallments === 1 ? 'pago' : 'pendente',
  }
}

const SOURCE_COLLECTION = { cirurgia:'surgeries', procedimento:'surgeries', consulta:'consultations' }

// Escopo intencionalmente restrito a cirurgia/consulta: são as únicas origens
// que aparecem na ficha do paciente. Recorrência/outra_receita/venda_produto
// continuam sendo liquidadas só pela tela Financeiro.
export function applyReceivableSettlement(data, item, selectedPaymentMethod, receivedDate = today()) {
  const collection = SOURCE_COLLECTION[item.source]
  if (!collection) {
    throw new Error(`applyReceivableSettlement não suporta a origem "${item.source}".`)
  }
  return {
    ...data,
    [collection]:(data[collection] || []).map(record => record.id === item.sourceId
      ? settleReceivableInstallment(record, item, selectedPaymentMethod, receivedDate)
      : record),
  }
}
