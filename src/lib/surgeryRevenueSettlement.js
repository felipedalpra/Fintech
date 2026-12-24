import { decodePaymentMethod, encodePaymentMethod } from './paymentMethodCodec.js'
import { paymentScheduleFlow } from './paymentScheduleFlow.js'

// Abate uma entrada do extrato do que falta pagar em UMA cirurgia. PURO.
// Spec: docs/superpowers/plans/2026-12-23-abater-extrato-cirurgia.md
//
// O pagamento vira uma parcela recebida no cronograma canônico da cirurgia (valor e data do extrato)
// e a entrada fica ligada como o mesmo dinheiro. Saldo, caixa, DRE e contas a receber continuam
// derivados; nenhum total é guardado. A parcela leva `revenueId` para o desfazer achar a certa.

const cents = value => Math.round((Number(value) || 0) * 100)
const isActive = settlement => Boolean(settlement?.receivedDate && settlement.status !== 'reversed')

export function surgeryMoney(surgery) {
  if (surgery?.paymentStatus === 'cancelado') return { total:Number(surgery.totalValue) || 0, paid:0, open:0, canceled:true }
  const flow = paymentScheduleFlow(surgery?.totalValue, surgery)
  return { total:Number(surgery?.totalValue) || 0, paid:cents(flow.paidAmount) / 100, open:cents(flow.openAmount) / 100, canceled:false }
}

export function canSettleSurgeryWith(surgery, revenue) {
  const value = cents(revenue?.value)
  return value > 0 && (revenue.status || 'recebido') === 'recebido' && Boolean(revenue.receivedDate || revenue.date)
    && !surgeryMoney(surgery).canceled && value <= cents(surgeryMoney(surgery).open)
}

// Linhas do cronograma (sem o sinal) com a baixa de cada uma.
function rowsOf(surgery) {
  const flow = paymentScheduleFlow(surgery.totalValue, surgery)
  const settlements = surgery.receiptSettlements || {}
  const row = (item, paid) => {
    const saved = settlements[String(item.index + 1)]
    const settlement = paid
      ? (isActive(saved) ? saved : { receivedDate:item.settlementDate, amount:item.amount, method:item.method || 'manual', legacy:true, history:saved?.history || [] })
      : (saved && !isActive(saved) ? saved : null)
    return { date:item.dueDate || item.date, cents:cents(item.amount), method:item.method || 'pix', settlement }
  }
  return [
    ...(flow.paidInstallments || []).filter(item => !item.isSignal).map(item => row(item, true)),
    ...(flow.openInstallments || []).map(item => row(item, false)),
  ]
}

const byDate = (a, b) => String(a.date || '').localeCompare(String(b.date || ''))

function withRows(surgery, unordered, plainMethod) {
  const rows = [...unordered].sort(byDate)
  const signal = surgery.receiptSettlements?.['0']
  const receiptSettlements = signal ? { 0:signal } : {}
  rows.forEach((row, index) => { if (row.settlement) receiptSettlements[String(index + 1)] = row.settlement })
  const paidDates = rows.filter(row => isActive(row.settlement)).map(row => row.settlement.receivedDate).sort()
  const open = rows.some(row => !isActive(row.settlement))
  // Uma única parcela em aberto no vencimento da cirurgia é o formato simples de sempre.
  const plain = rows.length === 1 && open && rows[0].date === (surgery.dueDate || surgery.date)
  return {
    ...surgery,
    paymentMethod:plain
      ? plainMethod || rows[0].method
      : encodePaymentMethod({ payments:rows.map(row => ({ date:row.date, amount:row.cents / 100, method:row.method })) }),
    receiptSettlements,
    paymentDate:paidDates.at(-1) || '',
    paymentStatus:!open ? 'pago' : rows.length > 2 ? 'parcelado' : 'pendente',
  }
}

export function settleSurgeryWithRevenue(surgery, revenue) {
  if (!canSettleSurgeryWith(surgery, revenue)) throw new Error('O valor da entrada é maior do que falta pagar nesta cirurgia.')
  const value = cents(revenue.value)
  const date = revenue.receivedDate || revenue.date
  const method = revenue.paymentMethod || 'pix'
  const rows = rowsOf(surgery)
  const takenFrom = []
  let history = []
  let missing = value
  for (const row of rows.filter(item => !isActive(item.settlement)).sort(byDate)) {
    if (missing <= 0) break
    const taken = Math.min(row.cents, missing)
    row.cents -= taken
    missing -= taken
    takenFrom.push({ date:row.date, amount:taken / 100, method:row.method })
    // Estorno antigo fica no histórico mesmo quando a parcela dele é toda quitada aqui.
    if (row.cents === 0) history = [...history, ...(row.settlement?.history || [])]
  }
  const scheduled = decodePaymentMethod(surgery.paymentMethod).paymentScheduleMode === 'duas_datas'
  return withRows(surgery, [
    ...rows.filter(row => row.cents > 0),
    {
      date, cents:value, method,
      settlement:{
        receivedDate:date, amount:value / 100, method, status:'received', history, revenueId:revenue.id, takenFrom,
        ...(scheduled ? {} : { previousMethod:surgery.paymentMethod || 'pix' }),
        ...(revenue.financialAccountId ? { financialAccountId:revenue.financialAccountId } : {}),
        ...(Number(revenue.feesAmount) ? { feesAmount:Number(revenue.feesAmount) } : {}),
        ...(Number(revenue.interestAmount) ? { interestAmount:Number(revenue.interestAmount) } : {}),
        ...(Number(revenue.discountAmount) ? { discountAmount:Number(revenue.discountAmount) } : {}),
      },
    },
  ])
}

export function unsettleSurgeryRevenue(surgery, revenueId) {
  const rows = rowsOf(surgery)
  const target = rows.find(row => row.settlement?.revenueId === revenueId && isActive(row.settlement))
  if (!target) return surgery // já estornada no Financeiro: a dívida já voltou
  const others = rows.filter(row => row !== target)
  const returned = target.settlement.takenFrom?.length ? target.settlement.takenFrom : [{ date:surgery.dueDate || surgery.date, amount:target.cents / 100, method:'pix' }]
  for (const item of returned) {
    const open = others.find(row => !isActive(row.settlement) && row.date === item.date)
    if (open) open.cents += cents(item.amount)
    else others.push({ date:item.date, cents:cents(item.amount), method:item.method, settlement:null })
  }
  return withRows(surgery, others, target.settlement.previousMethod)
}

export function settleRevenueOnSurgery(data, revenueId, surgeryId) {
  const revenue = (data.extraRevenues || []).find(item => item.id === revenueId)
  const surgery = (data.surgeries || []).find(item => item.id === surgeryId)
  if (!revenue || !surgery) throw new Error('A entrada ou a cirurgia não foi encontrada. Recarregue a página.')
  if (revenue.receiptMatch?.status === 'same') throw new Error('Esta entrada já está ligada a um atendimento.')
  const settled = settleSurgeryWithRevenue(surgery, revenue)
  return {
    ...data,
    surgeries:data.surgeries.map(item => (item.id === surgeryId ? settled : item)),
    extraRevenues:data.extraRevenues.map(item => (item.id === revenueId
      ? { ...item, patientId:item.patientId || surgery.patientId || null, receiptMatch:{ status:'same', sourceType:'surgery', sourceId:surgeryId, createdReceipt:true } }
      : item)),
  }
}

// Grava uma escolha sobre a entrada. As tabelas são gravadas em sequência, não numa transação, então
// a ordem importa: primeiro só a entrada, onde o banco aplica todas as travas. Se ela for recusada, a
// cirurgia nem foi tocada e a tela volta ao que estava salvo. Depois a cirurgia; uma falha aqui é de
// rede e a alteração segue pendente no salvamento automático. No intervalo a entrada continua
// contando, porque só deixa de contar quando a cirurgia tem o pagamento.
export async function saveRevenueDecision(saveDataNow, revenueId, change) {
  let before = null
  let surgeries = []
  try {
    await saveDataNow(current => {
      const next = change(current)
      before = current
      surgeries = (next.surgeries || []).filter((item, index) => item !== current.surgeries[index])
      return { ...current, extraRevenues:next.extraRevenues }
    })
  } catch (error) {
    const saved = before?.extraRevenues.find(item => item.id === revenueId)
    if (saved) {
      await Promise.resolve(saveDataNow(current => ({
        ...current, extraRevenues:current.extraRevenues.map(item => (item.id === revenueId ? saved : item)),
      }))).catch(() => {})
    }
    throw new Error(`Nada foi alterado. ${error?.message || 'Tente novamente.'}`)
  }
  if (!surgeries.length) return
  const changed = new Map(surgeries.map(item => [item.id, item]))
  try {
    await saveDataNow(current => ({ ...current, surgeries:current.surgeries.map(item => changed.get(item.id) || item) }))
  } catch (error) {
    throw new Error(`O salvamento da cirurgia ainda não foi confirmado. Não feche a página até aparecer “Salvo”. ${error?.message || ''}`.trim())
  }
}
