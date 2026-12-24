import { clinicSurgeryCostAmount } from './clinicalCosts.js'
import { procedureDisplayName } from './customProcedure.js'
import { createListWorkbook, dateColumn as date, downloadListWorkbook, moneyColumn as money, numberColumn as number, optionLabel, textColumn as text } from './listWorkbook.js'
import { decodePaymentMethod } from './paymentMethodCodec.js'
import { PAYMENT_METHOD_LABELS } from './paymentMethods.js'
import { paymentScheduleFlow } from './paymentScheduleFlow.js'
import { fmt, formatDateBR } from '../utils.js'

// Planilhas das listas de cirurgias, consultas e procedimentos. Os valores usam as mesmas contas das
// telas; nada é recalculado por outra regra. Observações ficam de fora: podem ter dado clínico.

const STATUS_LABELS = { pago:'Pago', pendente:'Pendente', parcelado:'Parcelado', cancelado:'Cancelado', glosado:'Glosado' }
const methodLabel = method => PAYMENT_METHOD_LABELS[method] || method || 'Não informado'

export function paymentText(raw) {
  const payment = decodePaymentMethod(raw)
  if (payment.paymentScheduleMode === 'duas_datas' && payment.payments.length > 0) {
    return payment.payments.map(entry => `${formatDateBR(entry.date)} · ${methodLabel(entry.method)} ${fmt(entry.amount)}`).join(' | ')
  }
  if (payment.paymentMode === 'misto') {
    return `${methodLabel(payment.mixMethodA)} ${fmt(payment.mixAmountA)} + ${methodLabel(payment.mixMethodB)} ${fmt(payment.mixAmountB)}`
  }
  return methodLabel(payment.paymentMethod)
}

// Atendimento cancelado não tem dinheiro recebido nem a receber.
function moneyOf(item, total) {
  if (item.paymentStatus === 'cancelado') return { paid:0, open:0 }
  const flow = paymentScheduleFlow(total, item)
  return { paid:flow.paidAmount, open:flow.openAmount }
}

const timeColumn = text('Horário', 10, item => item.startTime)
const placeColumns = cityOptions => [
  text('Cidade', 18, item => optionLabel(cityOptions, item.city)),
  text('Local/hospital', 28, item => item.locationDetail),
]
const paymentColumns = [
  text('Situação do pagamento', 22, item => STATUS_LABELS[item.paymentStatus] || item.paymentStatus),
  text('Forma de pagamento', 40, item => paymentText(item.paymentMethod)),
  date('Vencimento', item => item.dueDate),
]

export function createSurgeryListWorkbook(surgeries, { procedures = [], cityOptions = [] } = {}) {
  return createListWorkbook('Cirurgias', [
    text('Paciente', 34, item => item.patient),
    text('Tipo', 14, item => (item.recordType === 'procedure' ? 'Procedimento' : 'Cirurgia')),
    text('Procedimento', 36, item => procedureDisplayName(item, procedures, 'Sem procedimento')),
    date('Data', item => item.date),
    timeColumn,
    text('Cirurgião', 24, item => item.surgeon),
    ...placeColumns(cityOptions),
    money('Valor total', item => item.totalValue),
    money('Recebido', item => moneyOf(item, item.totalValue).paid),
    money('Falta receber', item => moneyOf(item, item.totalValue).open),
    money('Custos da clínica', clinicSurgeryCostAmount),
    money('Receita líquida', item => (item.totalValue || 0) - clinicSurgeryCostAmount(item)),
    ...paymentColumns,
  ], surgeries)
}

export function createConsultationListWorkbook(consultations, { typeOptions = [], paymentTypeOptions = [], cityOptions = [] } = {}) {
  return createListWorkbook('Consultas', [
    text('Paciente', 34, item => item.patient),
    date('Data', item => item.date),
    timeColumn,
    text('Tipo', 24, item => optionLabel(typeOptions, item.consultationType)),
    text('Cirurgião', 24, item => item.surgeon),
    ...placeColumns(cityOptions),
    text('Atendimento', 22, item => (item.paymentType !== 'particular' && item.insurance) || optionLabel(paymentTypeOptions, item.paymentType)),
    money('Valor', item => item.value),
    money('Recebido', item => moneyOf(item, item.value).paid),
    money('Falta receber', item => moneyOf(item, item.value).open),
    number('Nota fiscal (%)', 15, item => item.invoiceIssuancePercent),
    money('Líquido', item => (item.value || 0) - ((item.value || 0) * ((item.invoiceIssuancePercent || 0) / 100))),
    ...paymentColumns,
  ], consultations)
}

export function createProcedureListWorkbook(procedures, { stats = new Map(), accounts = [] } = {}) {
  const accountName = id => { const account = accounts.find(item => item.id === id); return account ? `${account.code} · ${account.name}` : '' }
  return createListWorkbook('Procedimentos', [
    text('Procedimento', 40, item => item.name),
    text('Tipo', 24, item => (item.procedureType === 'procedure' ? 'Estético / ambulatorial' : 'Cirúrgico')),
    money('Preço base', item => item.price),
    number('Duração estimada (h)', 20, item => item.durationHours),
    text('Categoria de receita', 32, item => accountName(item.chartAccountId)),
    text('Descrição', 40, item => item.desc),
    text('Itens inclusos', 40, item => (Array.isArray(item.checklist) ? item.checklist.join(', ') : item.checklist)),
    number('Realizados', 12, item => stats.get(item.id)?.count),
    money('Valor projetado', item => stats.get(item.id)?.revenue),
  ], procedures)
}

export const exportSurgeryList = (rows, { date:day, ...options }) => downloadListWorkbook(createSurgeryListWorkbook(rows, options), 'Cirurgias', day)
export const exportConsultationList = (rows, { date:day, ...options }) => downloadListWorkbook(createConsultationListWorkbook(rows, options), 'Consultas', day)
export const exportProcedureList = (rows, { date:day, ...options }) => downloadListWorkbook(createProcedureListWorkbook(rows, options), 'Procedimentos', day)
