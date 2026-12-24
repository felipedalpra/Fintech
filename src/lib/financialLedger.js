// financialLedger.js — Fase 1 (fundação) do razão financeiro canônico.
//
// PURO e testável: deriva `financial_entries` (títulos) + `financial_installments` (parcelas) a partir
// do dataset atual, reusando a MESMA função canônica de cronograma (`paymentScheduleFlow`) que o
// `buildMetrics` e os relatórios já usam — então o razão bate com o resto do sistema por construção.
//
// É uma PROJEÇÃO canônica derivada dos registros operacionais. Desde a Fase 10, buildMetrics e seus
// consumidores financeiros leem desta projeção; a autoridade de cada campo migra gradualmente.
// Design: docs/superpowers/specs/2026-10-12-financial-core-ledger-design.md
import { paymentScheduleFlow } from './paymentScheduleFlow.js'
import { clinicalCostRows } from './clinicalCosts.js'
import { generateRecurringOccurrences, matchesRecurringExpense, matchesRecurringRevenue } from './recurrenceSchedule.js'
import { chartAccountFields, findChartAccount } from './chartOfAccounts.js'
import { confirmedReceiptMatches } from './revenueReceiptMatch.js'

function num(v) { return Number(v) || 0 }
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100 }

function statusFromAmounts(paid, open, canceled) {
  if (canceled) return 'canceled'
  if (paid <= 0) return open <= 0 ? 'paid' : 'pending' // total 0 e não cancelado → 'paid' (quitado trivialmente)
  if (open <= 0) return 'paid'
  return 'partially_paid'
}

// Numera e ordena as parcelas (pagas + abertas) de um item com cronograma.
function installmentsFromFlow(flow, canceled) {
  const all = [
    ...(flow.paidInstallments || []).map(p => ({ source_installment_number:p.isSignal ? 0 : p.index + 1, is_signal:Boolean(p.isSignal), amount: round2(p.amount), due_date: p.dueDate || p.date || null, settlement_date: p.settlementDate || p.date || null, payment_method:p.method || null, financial_account_id:p.financialAccountId || null, fees_amount:round2(p.feesAmount), interest_amount:round2(p.interestAmount), discount_amount:round2(p.discountAmount), status: 'paid' })),
    ...(flow.openInstallments || []).map(o => ({ source_installment_number:o.index + 1, is_signal:false, amount: round2(o.amount), due_date: o.dueDate || o.date || null, settlement_date: null, payment_method:o.method || null, financial_account_id:o.financialAccountId || null, status: 'pending' })),
  ].sort((a, b) => String(a.due_date || '').localeCompare(String(b.due_date || '')))
  all.forEach((x, i) => {
    x.installment_number = i + 1
    if (canceled) { x.status = 'canceled' }
  })
  return all
}

// Título com cronograma (cirurgia/consulta) — direção 'receivable'.
function scheduledEntry({ sourceType, item, total, competenceDate, issueDate, partyName, account }) {
  const canceled = item.paymentStatus === 'cancelado'
  const flow = paymentScheduleFlow(total, item)
  const installments = installmentsFromFlow(flow, canceled)
  const paid = canceled ? 0 : round2(flow.paidAmount)
  const open = canceled ? 0 : round2(flow.openAmount)
  return {
    entry: {
      source_type: sourceType, source_id: item.id, source_component: 'revenue', direction: 'receivable',
      party_type: 'patient', party_id: item.patientId || null, party_name_snapshot: partyName || '',
      ...chartAccountFields(account, sourceType === 'consultation' ? 'Consulta' : sourceType === 'product_sale' ? 'Venda de produto' : 'Cirurgia'),
      competence_date: competenceDate || null, issue_date: issueDate || null,
      total_amount: round2(total), status: statusFromAmounts(paid, open, canceled),
    },
    installments,
  }
}

// Título de parcela única (venda/compra/receita extra/despesa).
function invoiceTax(base, percent) {
  const p = Math.max(0, Math.min(100, num(percent)))
  return round2(num(base) * (p / 100))
}

// Imposto de NF: usa o valor CONGELADO (invoiceTaxAmount) quando existir — assim mudar a alíquota
// no futuro não altera relatórios antigos. Sem o congelado, deriva da alíquota (projeção).
function frozenOrDerivedTax(item, base) {
  if (item.invoiceTaxAmount != null) return round2(item.invoiceTaxAmount)
  return invoiceTax(base, item.invoiceIssuancePercent)
}

function singleEntry({ sourceType, sourceComponent, direction, item, total, competenceDate, issueDate, dueDate,
  paidDate, isPaid, canceled, partyType, partyId, partyName, category, costCenter, originLabel, paymentMethod, financialAccountId, feesAmount, interestAmount, discountAmount, account }) {
  const paid = canceled ? 0 : (isPaid ? round2(total) : 0)
  const open = canceled ? 0 : (isPaid ? 0 : round2(total))
  const installment = {
    installment_number: 1,
    amount: round2(total),
    due_date: dueDate || null,
    settlement_date: isPaid && !canceled ? (paidDate || dueDate || null) : null,
    payment_method:paymentMethod || null,
    financial_account_id:financialAccountId || null,
    fees_amount:round2(feesAmount),
    interest_amount:round2(interestAmount),
    discount_amount:round2(discountAmount),
    status: canceled ? 'canceled' : (isPaid ? 'paid' : 'pending'),
  }
  return {
    entry: {
      source_type: sourceType, source_id: item.id, source_component: sourceComponent || 'revenue', direction,
      party_type: partyType || 'other', party_id: partyId || item.patientId || null, party_name_snapshot: partyName || '',
      ...chartAccountFields(account, category), cost_center: costCenter || null, origin_label:originLabel || null,
      competence_date: competenceDate || null, issue_date: issueDate || null,
      total_amount: round2(total), status: statusFromAmounts(paid, open, canceled),
    },
    installments: total > 0 ? [installment] : [],
  }
}

// Custos de cirurgia/consulta como títulos A PAGAR independentes. Dados novos usam metadados reais
// por componente; custos legados sem metadados preservam temporariamente o comportamento histórico
// (pagamento na data clínica) e permanecem bloqueados pela auditoria até confirmação.
function pushCostEntries(parts, item, sourceType, accounts) {
  if (item.paymentStatus === 'cancelado') return
  const date = item.date
  for (const component of clinicalCostRows(item, sourceType)) {
    const settlement = component.settlement || {}
    const legacy = !settlement.status
    const status = legacy ? 'pago' : settlement.status
    const systemKey = component.key === 'invoice_tax'
      ? 'deduction_invoice_tax'
      : sourceType === 'consultation'
        ? 'cost_consultation'
        : ({ hospital_cost:'cost_surgery_hospital', anesthesia_cost:'cost_surgery_anesthesia', material_cost:'cost_surgery_material', instrumentation_cost:'cost_surgery_instrumentation', prosthesis_cost:'cost_surgery_prosthesis', other_cost:'cost_surgery_other' }[component.key] || 'cost_surgery_other')
    const account = findChartAccount(accounts, { systemKey, direction:'payable' })
    parts.push(singleEntry({
      sourceType, sourceComponent: component.key, direction: 'payable', item, total: component.amount,
      competenceDate:settlement.competenceDate || item.competenceDate || date,
      issueDate:date,
      dueDate:settlement.dueDate || date,
      paidDate:legacy ? date : settlement.paymentDate,
      isPaid:status === 'pago', canceled:status === 'cancelado',
      partyType:settlement.supplierId ? 'supplier' : 'other',
      partyId:settlement.supplierId || null,
      partyName:settlement.supplier || `${component.label} - ${item.patient || ''}`,
      category: sourceType === 'surgery' ? 'custo_cirurgico' : 'custo_consulta',
      account,
      paymentMethod:settlement.paymentMethod || null,
    }))
  }
}

// Monta o razão (entries + installments) a partir do dataset. Puro.
export function buildLedger(data = {}, options = {}) {
  const surgeries = data.surgeries || []
  const consultations = data.consultations || []
  const productSales = data.productSales || []
  const productPurchases = data.productPurchases || []
  const extraRevenues = data.extraRevenues || []
  const expenses = data.expenses || []
  const recurrences = data.recurrences || []
  const accounts = data.chartAccounts || []
  const proceduresById = new Map((data.procedures || []).map(item => [item.id, item]))

  const parts = []

  surgeries.forEach(item => {
    // `thirdPartyPassthroughValue` é o que o paciente paga DIRETO a hospital/anestesista/prótese,
    // sem passar pela clínica (ver docs/superpowers/plans/2026-11-13-receita-vs-repasse-terceiros.md).
    // Não entra aqui de propósito: receita da clínica é só `totalValue`.
    parts.push(scheduledEntry({
      sourceType: 'surgery', item, total: item.totalValue || 0,
      competenceDate: item.competenceDate || item.date, issueDate: item.date, partyName: item.patient,
      account:findChartAccount(accounts, { id:proceduresById.get(item.procedureId)?.chartAccountId, systemKey:'revenue_surgery_default', direction:'receivable' }),
    }))
    pushCostEntries(parts, item, 'surgery', accounts)
  })

  consultations.forEach(item => {
    parts.push(scheduledEntry({
      sourceType: 'consultation', item, total: item.value || 0,
      competenceDate: item.competenceDate || item.date, issueDate: item.date, partyName: item.patient,
      account:findChartAccount(accounts, { systemKey:'revenue_consultation', direction:'receivable' }),
    }))
    pushCostEntries(parts, item, 'consultation', accounts)
  })

  // Venda de produto: usa o mesmo cronograma canônico das demais receitas. "Recebido" quita as
  // parcelas nas datas declaradas; pendente/legacy_unverified permanece em aberto; cancelado não
  // entra nos resultados. receivedDate é a data real de caixa; saleDate nunca a substitui como fato
  // confirmado, embora o legado ainda mantenha o fallback visível e bloqueado pela auditoria.
  productSales.forEach(item => {
    const normalized = {
      ...item,
      date:item.saleDate,
      dueDate:item.dueDate || item.saleDate,
      paymentStatus:item.paymentStatus === 'recebido' ? 'pago' : item.paymentStatus,
      paymentDate:item.receivedDate || item.paymentDate || '',
    }
    parts.push(scheduledEntry({
      sourceType:'product_sale', item:normalized, total:item.totalValue || 0,
      competenceDate:item.competenceDate || item.saleDate, issueDate:item.saleDate, partyName:item.patientName,
      account:findChartAccount(accounts, { systemKey:'revenue_product', direction:'receivable' }),
    }))
  })

  // Compra de produto: paga → caixa em paymentDate||purchaseDate; a pagar/legacy_unverified → em
  // aberto no vencimento; cancelada → cancelada. Fornecedor vinculado por supplier_id.
  productPurchases.forEach(item => parts.push(singleEntry({
    sourceType: 'product_purchase', direction: 'payable', item, total: item.totalValue || 0,
    competenceDate: item.competenceDate || item.purchaseDate, issueDate: item.purchaseDate,
    dueDate: item.dueDate || item.purchaseDate, paidDate: item.paymentDate || item.purchaseDate,
    isPaid: item.status === 'pago', canceled: item.status === 'cancelado',
    partyType: 'supplier', partyId: item.supplierId || null, partyName: item.supplier || '', category: 'compra_produto',
    account:findChartAccount(accounts, { systemKey:'asset_inventory_products', direction:'payable' }),
    paymentMethod:item.paymentMethod || null,
    financialAccountId:item.financialAccountId || null,
    feesAmount:item.feesAmount || 0, interestAmount:item.interestAmount || 0, discountAmount:item.discountAmount || 0,
  })))

  // Receita extra: recebida (status padrão 'recebido') → caixa em received_date||date; senão em aberto.
  // Entrada confirmada como o mesmo pagamento da cirurgia/consulta fica no razão como cancelada: o
  // dinheiro já conta pela origem do atendimento. Sem arquivar, a decisão pode ser desfeita.
  const matchedReceipts = confirmedReceiptMatches(data)
  extraRevenues.forEach(item => {
    const received = (item.status || 'recebido') === 'recebido'
    parts.push(singleEntry({
      sourceType: 'extra_revenue', direction: 'receivable', item, total: item.value || 0,
      competenceDate: item.competenceDate || item.date, issueDate: item.date || item.competenceDate || item.dueDate,
      dueDate: item.dueDate || item.date, paidDate: item.receivedDate || item.date,
      isPaid: received, canceled: item.status === 'cancelado' || matchedReceipts.has(item.id),
      partyType: item.patientId ? 'patient' : 'other', partyId: item.patientId || null,
      partyName: item.patient || item.description || '', category: item.category || 'outras_receitas',
      costCenter:item.costCenter || null, originLabel:item.originLabel || null,
      account:findChartAccount(accounts, { id:item.chartAccountId, legacyCategory:item.category, direction:'receivable' }),
      paymentMethod:item.paymentMethod || null,
      financialAccountId:item.financialAccountId || null,
      feesAmount:item.feesAmount || 0, interestAmount:item.interestAmount || 0, discountAmount:item.discountAmount || 0,
    }))
  })

  // Despesa: paga → caixa em paymentDate||dueDate; cancelada → canceled; senão em aberto no vencimento.
  expenses.forEach(item => parts.push(singleEntry({
    sourceType: 'expense', direction: 'payable', item, total: item.value || 0,
    competenceDate: item.competenceDate || item.dueDate, issueDate: item.dueDate,
    dueDate: item.dueDate, paidDate: item.paymentDate || item.dueDate,
    isPaid: item.status === 'pago', canceled: item.status === 'cancelado',
    partyType: 'supplier', partyId: item.supplierId || null,
    partyName: item.supplier || item.description || '', category: item.category || null,
    costCenter:item.costCenter || null, originLabel:item.originLabel || null,
    account:findChartAccount(accounts, { id:item.chartAccountId, legacyCategory:item.category, direction:'payable' }),
    paymentMethod:item.paymentMethod || null,
    financialAccountId:item.financialAccountId || null,
    feesAmount:item.feesAmount || 0, interestAmount:item.interestAmount || 0, discountAmount:item.discountAmount || 0,
  })))

  // Cada ocorrência da regra vira um título próprio e idempotente pelo componente occurrence:data.
  // Se a ocorrência já foi materializada como receita/despesa operacional, ela não é duplicada.
  if (options.recurrenceFrom && options.recurrenceTo) {
    generateRecurringOccurrences(recurrences, options.recurrenceFrom, options.recurrenceTo).forEach(item => {
      const isRevenue = item.tipo === 'receita'
      const materialized = isRevenue
        ? extraRevenues.some(record => matchesRecurringRevenue(record, item))
        : expenses.some(record => matchesRecurringExpense(record, item))
      if (materialized) return
      parts.push(singleEntry({
        sourceType:'recurrence', sourceComponent:`occurrence:${item.dueDate}`,
        direction:isRevenue ? 'receivable' : 'payable', item, total:item.valor || 0,
        competenceDate:item.dueDate, issueDate:item.dueDate, dueDate:item.dueDate,
        paidDate:item.autoMarkAsPaid ? item.dueDate : null,
        isPaid:Boolean(item.autoMarkAsPaid), canceled:false,
        partyType:'other', partyName:item.descricao || (isRevenue ? 'Receita recorrente' : 'Despesa recorrente'),
        category:item.categoria || (isRevenue ? 'outras_receitas' : 'outros'),
        account:findChartAccount(accounts, { id:item.chartAccountId || item.chart_account_id, legacyCategory:item.categoria, direction:isRevenue ? 'receivable' : 'payable' }),
      }))
    })
  }

  const entries = parts.map(p => p.entry)
  const installments = parts.map(p => p.installments)
  return { entries, installments } // installments[i] pertence a entries[i]
}

// Reconciliação RAZÃO × FONTE: por tipo de origem, soma do dado bruto vs soma dos títulos do razão.
// Deve bater a centavo (prova que o razão capturou todos os registros, sem perder nem duplicar).
// Também devolve os totais derivados do razão (aberto/liquidado) para a comparação com o dashboard.
export function reconcileLedger(data = {}) {
  const notCanceled = (arr, statusKey) => (arr || []).filter(i => i[statusKey] !== 'cancelado')
  const sumBy = (arr, f) => round2((arr || []).reduce((a, i) => a + num(f(i)), 0))
  const { entries, installments } = buildLedger(data)
  const matchedReceipts = confirmedReceiptMatches(data)
  const ledgerSum = (type, component) => round2(entries
    .filter(e => e.source_type === type && e.source_component === component && e.status !== 'canceled')
    .reduce((a, e) => a + e.total_amount, 0))

  const surgeries = data.surgeries || []
  const consults = data.consultations || []
  const rawSurgeryCost = sumBy(notCanceled(surgeries, 'paymentStatus'), surgery =>
    clinicalCostRows(surgery, 'surgery')
      .filter(component => component.settlement?.status !== 'cancelado')
      .reduce((sum, component) => sum + component.amount, 0))
  const rawConsultCost = sumBy(notCanceled(consults, 'paymentStatus'), consultation =>
    clinicalCostRows(consultation, 'consultation')
      .filter(component => component.settlement?.status !== 'cancelado')
      .reduce((sum, component) => sum + component.amount, 0))

  const sources = [
    { label: 'Cirurgias (receita)', raw: sumBy(notCanceled(surgeries, 'paymentStatus'), s => s.totalValue), ledger: ledgerSum('surgery', 'revenue') },
    { label: 'Consultas (receita)', raw: sumBy(notCanceled(consults, 'paymentStatus'), c => c.value), ledger: ledgerSum('consultation', 'revenue') },
    { label: 'Vendas de produto', raw: sumBy(notCanceled(data.productSales, 'paymentStatus'), s => s.totalValue), ledger: ledgerSum('product_sale', 'revenue') },
    { label: 'Receitas extras', raw: sumBy(notCanceled(data.extraRevenues, 'status').filter(r => !matchedReceipts.has(r.id)), r => r.value), ledger: ledgerSum('extra_revenue', 'revenue') },
    { label: 'Despesas', raw: sumBy(notCanceled(data.expenses, 'status'), e => e.value), ledger: ledgerSum('expense', 'revenue') },
    { label: 'Compras de produto', raw: sumBy(notCanceled(data.productPurchases, 'status'), p => p.totalValue), ledger: ledgerSum('product_purchase', 'revenue') },
    { label: 'Custos de cirurgia', raw: rawSurgeryCost, ledger: round2(['hospital_cost', 'anesthesia_cost', 'material_cost', 'instrumentation_cost', 'prosthesis_cost', 'other_cost', 'invoice_tax'].reduce((a, c) => a + ledgerSum('surgery', c), 0)) },
    { label: 'Custos de consulta (NF)', raw: rawConsultCost, ledger: ledgerSum('consultation', 'invoice_tax') },
  ].map(r => ({ ...r, diff: round2(r.raw - r.ledger) }))

  // Totais derivados do razão (para comparar com o dashboard).
  let receivableOpen = 0, payableOpen = 0, receivablePaid = 0, payablePaid = 0
  entries.forEach((e, i) => {
    if (e.status === 'canceled') return
    const rows = installments[i] || []
    const paid = round2(rows.filter(r => r.status === 'paid').reduce((a, r) => a + r.amount, 0))
    const open = round2(rows.filter(r => r.status === 'pending' || r.status === 'partially_paid').reduce((a, r) => a + r.amount, 0))
    if (e.direction === 'receivable') { receivablePaid = round2(receivablePaid + paid); receivableOpen = round2(receivableOpen + open) }
    else { payablePaid = round2(payablePaid + paid); payableOpen = round2(payableOpen + open) }
  })

  return { sources, totals: { receivableOpen, payableOpen, receivablePaid, payablePaid } }
}

// Auditoria contínua da fonte canônica. Além de conferir totais, aponta registros cuja liquidação
// ainda é inferida pelo modelo legado. Bloqueios indicam que os consumidores devem tratar a métrica
// como não confiável até a correção do fato financeiro de origem.
export function auditLedgerReadiness(data = {}) {
  const ledger = buildLedger(data)
  const reconciliation = reconcileLedger(data)
  const issues = []

  const addIssue = (code, severity, label, records, detail) => {
    const rows = (records || []).filter(Boolean)
    if (rows.length === 0) return
    const ids = rows.slice(0, 3).map(item => item.id).filter(Boolean)
    issues.push({
      code,
      severity,
      label,
      count:rows.length,
      detail,
      sampleIds:ids,
    })
  }

  const invariantProblems = checkLedgerInvariants(ledger)
  if (invariantProblems.length > 0) {
    issues.push({
      code:'ledger_invariant', severity:'blocking', label:'Parcelas inconsistentes',
      count:invariantProblems.length,
      detail:'A soma das parcelas ou a divisão entre pago e aberto não fecha com o total do título.',
      sampleIds:invariantProblems.slice(0, 3).map(item => item.entry),
    })
  }

  const sourceDifferences = reconciliation.sources.filter(item => Math.abs(item.diff) >= 0.01)
  if (sourceDifferences.length > 0) {
    issues.push({
      code:'source_difference', severity:'blocking', label:'Razão diverge da fonte',
      count:sourceDifferences.length,
      detail:'Há origens cuja soma bruta não bate a centavo com os títulos projetados.',
      sampleIds:sourceDifferences.slice(0, 3).map(item => item.label),
    })
  }

  const surgeries = data.surgeries || []
  const consultations = data.consultations || []
  const productSales = data.productSales || []
  const productPurchases = data.productPurchases || []
  const extraRevenues = data.extraRevenues || []
  const expenses = data.expenses || []

  addIssue('legacy_product_sale', 'blocking', 'Vendas antigas sem situação confirmada',
    productSales.filter(item => !item.paymentStatus || item.paymentStatus === 'legacy_unverified'),
    'Confirme cada venda como recebida, a receber ou cancelada.')
  addIssue('legacy_product_purchase', 'blocking', 'Compras antigas sem situação confirmada',
    productPurchases.filter(item => !item.status || item.status === 'legacy_unverified'),
    'Confirme cada compra como paga, a pagar ou cancelada.')

  addIssue('missing_settlement_date', 'blocking', 'Liquidações sem data real', [
    ...surgeries.filter(item => item.paymentStatus === 'pago' && !item.paymentDate),
    ...consultations.filter(item => item.paymentStatus === 'pago' && !item.paymentDate),
    ...productPurchases.filter(item => item.status === 'pago' && !item.paymentDate),
    // `date` era exibido historicamente como "Data do recebimento". Portanto ele é uma
    // liquidação real válida para registros anteriores à coluna received_date, não uma estimativa.
    ...extraRevenues.filter(item => (item.status || 'recebido') === 'recebido' && !item.receivedDate && !item.date),
    ...expenses.filter(item => item.status === 'pago' && !item.paymentDate),
    ...surgeries.flatMap(item => clinicalCostRows(item, 'surgery')
      .filter(component => component.settlement?.status === 'pago' && !component.settlement?.paymentDate)
      .map(component => ({ id:`${item.id}:${component.key}` }))),
    ...consultations.flatMap(item => clinicalCostRows(item, 'consultation')
      .filter(component => component.settlement?.status === 'pago' && !component.settlement?.paymentDate)
      .map(component => ({ id:`${item.id}:${component.key}` }))),
  ], 'O caixa está usando a data operacional ou o vencimento como aproximação.')

  addIssue('legacy_extra_revenue_date', 'warning', 'Receitas usam o campo histórico de recebimento',
    extraRevenues.filter(item => (item.status || 'recebido') === 'recebido' && !item.receivedDate && item.date),
    'A data é válida e continua sendo usada no caixa; ao editar o registro ela pode ser migrada para received_date.')

  addIssue('product_sale_assumed_settlement', 'blocking', 'Vendas recebidas sem data real própria',
    productSales.filter(item => item.paymentStatus === 'recebido' && !item.receivedDate),
    'O caixa ainda usa as datas declaradas no cronograma ou a data da venda; informe received_date para confirmar a liquidação.')

  const costsWithoutSettlement = [
    ...surgeries.filter(item => item.paymentStatus !== 'cancelado').flatMap(item => clinicalCostRows(item, 'surgery')
      .filter(component => !component.settlement?.status)
      .map(component => ({ id:`${item.id}:${component.key}` }))),
    ...consultations.filter(item => item.paymentStatus !== 'cancelado').flatMap(item => clinicalCostRows(item, 'consultation')
      .filter(component => !component.settlement?.status)
      .map(component => ({ id:`${item.id}:${component.key}` }))),
  ]
  addIssue('cost_assumed_settlement', 'blocking', 'Custos usam a data do atendimento',
    costsWithoutSettlement,
    'Confirme fornecedor, situação, vencimento e data de pagamento de cada componente.')

  const entriesMissingDates = ledger.entries.flatMap((entry, index) => {
    if (entry.status === 'canceled' || entry.total_amount <= 0) return []
    const rows = ledger.installments[index] || []
    if (!entry.competence_date || !entry.issue_date || rows.some(row => !row.due_date)) {
      return [{ id:`${entry.source_type}:${entry.source_id}` }]
    }
    return []
  })
  addIssue('missing_financial_dates', 'blocking', 'Títulos sem datas obrigatórias', entriesMissingDates,
    'Preencha competência, emissão e vencimento para todos os títulos com valor.')

  addIssue('missing_patient_link', 'warning', 'Receitas sem cliente vinculado', [
    ...surgeries.filter(item => item.paymentStatus !== 'cancelado' && !item.patientId),
    ...consultations.filter(item => item.paymentStatus !== 'cancelado' && !item.patientId),
    ...productSales.filter(item => item.paymentStatus !== 'cancelado' && !item.patientId),
  ], 'O nome em texto é preservado, mas relatórios por cliente podem ficar fragmentados.')

  addIssue('missing_supplier_link', 'warning', 'Saídas sem fornecedor vinculado', [
    ...productPurchases.filter(item => item.status !== 'cancelado' && !item.supplierId),
    ...expenses.filter(item => item.status !== 'cancelado' && !item.supplierId),
    ...surgeries.flatMap(item => clinicalCostRows(item, 'surgery')
      .filter(component => component.settlement?.status && component.settlement.status !== 'cancelado' && !component.settlement.supplierId)
      .map(component => ({ id:`${item.id}:${component.key}` }))),
    ...consultations.flatMap(item => clinicalCostRows(item, 'consultation')
      .filter(component => component.settlement?.status && component.settlement.status !== 'cancelado' && !component.settlement.supplierId)
      .map(component => ({ id:`${item.id}:${component.key}` }))),
  ], 'O valor é preservado, mas relatórios por fornecedor podem ficar fragmentados.')

  const blockers = issues.filter(item => item.severity === 'blocking')
  const warnings = issues.filter(item => item.severity === 'warning')
  return {
    ready:blockers.length === 0,
    blockers,
    warnings,
    issues,
    reconciliation,
    invariantProblems,
  }
}

// Invariantes de integridade por título (para testes e validação em runtime):
// (1) soma das parcelas == total; (2) pago + aberto == total.
export function checkLedgerInvariants({ entries, installments }) {
  const problems = []
  entries.forEach((entry, i) => {
    const rows = installments[i] || []
    const sum = round2(rows.reduce((a, r) => a + (r.amount || 0), 0))
    const paid = round2(rows.filter(r => r.status === 'paid').reduce((a, r) => a + (r.amount || 0), 0))
    const open = round2(rows.filter(r => r.status === 'pending' || r.status === 'partially_paid').reduce((a, r) => a + (r.amount || 0), 0))
    const total = round2(entry.total_amount)
    const canceled = entry.status === 'canceled'
    if (!canceled && total > 0 && sum !== total) {
      problems.push({ entry: `${entry.source_type}:${entry.source_id}`, kind: 'sum_mismatch', total, sum })
    }
    if (!canceled && round2(paid + open) !== (total > 0 ? total : 0) && rows.length > 0) {
      problems.push({ entry: `${entry.source_type}:${entry.source_id}`, kind: 'paid_open_mismatch', total, paid, open })
    }
  })
  return problems
}
