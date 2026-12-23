import { findChartAccount, normalizeChartAccount } from './chartOfAccounts.js'
import { statementMovementFingerprint } from './statementParser.js'

function normalized(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function metadataOf(line) {
  return line?.source_metadata || line?.sourceMetadata || {}
}

function allowedNatures(direction) {
  return direction === 'receivable'
    ? new Set(['revenue', 'financial_revenue', 'unclassified'])
    : new Set(['revenue_deduction', 'direct_cost', 'operating_expense', 'depreciation', 'financial_expense', 'income_tax', 'unclassified'])
}

function compatibleAccount(account, direction) {
  if (!account) return null
  const normalizedAccount = normalizeChartAccount(account)
  return normalizedAccount.nodeType === 'account' && normalizedAccount.isActive && allowedNatures(direction).has(normalizedAccount.nature)
    ? normalizedAccount
    : null
}

function accountByName(accounts, names, direction) {
  const terms = names.map(normalized)
  const validNatures = allowedNatures(direction)
  return accounts.map(normalizeChartAccount).find(account => account.nodeType === 'account'
    && account.isActive
    && validNatures.has(account.nature)
    && terms.some(term => normalized(account.name).includes(term))) || null
}

function mappedAccount(accounts, category, direction) {
  const key = normalized(category)
  const mappings = [
    { test:/honorarios medicos|cirurgia/, systemKey:'revenue_surgery_default', names:['outras cirurgias'] },
    { test:/consulta/, systemKey:'revenue_consultation', names:['consulta de cirurgia plastica', 'outras consultas'] },
    { test:/malha cirurgica|protese|produto/, systemKey:'revenue_product', names:['malhas, meias e sutias', 'outros produtos'] },
    { test:/receita financeira|rendimento/, names:['rendimentos de aplicacoes', 'juros recebidos'] },
    { test:/desp bancaria|tarifa/, names:['tarifas bancarias'] },
    { test:/despesa com pessoal/, names:['outras despesas com pessoal'] },
    { test:/desp operacional/, names:['outras despesas operacionais'] },
    { test:/ressarcimento/, systemKey:'revenue_other', names:['outras receitas operacionais'] },
  ]
  const mapped = mappings.find(item => item.test.test(key))
  if (mapped?.systemKey) {
    const bySystem = compatibleAccount(findChartAccount(accounts, { systemKey:mapped.systemKey, direction }), direction)
    if (bySystem && normalized(bySystem.name) !== 'receita a classificar' && normalized(bySystem.name) !== 'pagamento a classificar') return bySystem
  }
  if (mapped?.names) {
    const byName = accountByName(accounts, mapped.names, direction)
    if (byName) return byName
  }
  return compatibleAccount(findChartAccount(accounts, { direction }), direction)
}

function installmentEntry(installment) {
  return installment?.financial_entries || installment?.financial_entry || installment?.entry || {}
}

export function probableInternalTransfer(line, effectiveCategory = null) {
  const metadata = metadataOf(line)
  // Quem classificou a linha na mao ja decidiu o que ela e. A heuristica existe
  // para linha SEM classificacao -- insistir nela depois seria o sistema
  // discordando de uma decisao humana explicita.
  if (String(effectiveCategory ?? metadata.category ?? '').trim()) return false
  const text = normalized(`${line?.description || ''} ${metadata.reference || ''} ${metadata.observation || ''}`)
  return /\b(pix interno|transferencia interna|entre contas|aplicacao|resgate)\b/.test(text)
}

function sensitiveCategory(category) {
  const key = normalized(category)
  return /\b(impostos|desp pessoal|pessoal socios|distribuicao|pro labore)\b/.test(key)
}

export function statementLineSignature(line) {
  return line?.movement_fingerprint || line?.movementFingerprint || statementMovementFingerprint(line)
}

export function duplicateLineIds(lines = []) {
  const groups = new Map()
  lines.forEach(line => {
    const signature = statementLineSignature(line)
    const values = groups.get(signature) || []
    values.push(line.id || line.sourceLineKey)
    groups.set(signature, values)
  })
  return new Set([...groups.values()].filter(values => values.length > 1).flat())
}

// `classification` e a decisao MANUAL de quem concilia: { chartAccountId,
// category, costCenter }. Existe porque o extrato em PDF nao traz categoria
// nenhuma -- sem ela, TODA linha cai em "precisa revisar", sai da selecao em
// lote, e conciliar 178 linhas vira abrir 178 formularios.
export function proposalForStatementLine(line, accounts = [], fileName = '', classification = null) {
  const metadata = metadataOf(line)
  const isRevenue = Number(line.amount) > 0
  const direction = isRevenue ? 'receivable' : 'payable'
  const category = String(classification?.category ?? metadata.category ?? '').trim()
  const costCenter = String(classification?.costCenter ?? metadata.costCenter ?? '').trim()
  const reference = String(metadata.reference || '').trim()
  const observation = String(metadata.observation || '').trim()
  const chosenAccountId = classification?.chartAccountId || metadata.chartAccountId
  const explicitAccount = chosenAccountId
    ? compatibleAccount(findChartAccount(accounts, { id:chosenAccountId, direction }), direction)
    : null
  const account = explicitAccount || mappedAccount(accounts, category, direction)
  const accountName = account?.name || (isRevenue ? 'Receita a classificar' : 'Pagamento a classificar')
  const unclassified = account?.nature === 'unclassified' || !account?.id
  const reasons = []
  if (!category) reasons.push('Categoria ausente no extrato; classifique esta linha.')
  if (unclassified) reasons.push('Plano de contas precisa ser confirmado.')
  if (probableInternalTransfer(line, category)) reasons.push('Possível transferência entre contas; não deve entrar automaticamente na DRE.')
  if (sensitiveCategory(category)) reasons.push('Classificação contábil sensível; confirme antes de lançar.')
  const date = line.postedDate || line.posted_date
  const source = `Importação ${fileName || 'de planilha'} · linha ${metadata.excelRow || line.line_index || line.lineIndex || ''}`.trim()
  const description = String(line.description || '').trim() || `${isRevenue ? 'Receita' : 'Despesa'} importada`
  const common = {
    // A linha de revisao e a origem financeira deixaram de compartilhar a mesma chave. O banco
    // gera `sourceRecordId` uma unica vez por linha persistida; conciliacao bancaria e lotes
    // legados sem esse campo continuam usando `line.id` como antes.
    id:line.sourceRecordId || line.source_id || line.id,
    description,
    category:category || (isRevenue ? 'outras_receitas' : 'outros'),
    value:Math.abs(Number(line.amount) || 0),
    competenceDate:date,
    dueDate:date,
    costCenter,
    originLabel:source,
    chartAccountId:account?.id || null,
    importReference:reference,
    importObservation:observation,
  }
  const record = isRevenue
    // Só o paciente CONFIRMADO por uma pessoa na revisão chega aqui; a sugestão nunca entra.
    ? { ...common, date, receivedDate:date, status:'recebido', ...(metadata.patientId ? { patientId:metadata.patientId } : {}) }
    : { ...common, paymentDate:date, status:'pago' }
  return {
    collection:isRevenue ? 'extraRevenues' : 'expenses',
    direction,
    record,
    account,
    accountName,
    category:category || 'Sem categoria',
    costCenter:costCenter || 'Sem centro de custo',
    reference,
    observation,
    assumedDates:true,
    classifiedByHand:Boolean(classification?.chartAccountId),
    requiresReview:reasons.length > 0,
    reasons,
  }
}

// Linhas que podem receber a MESMA classificacao de uma linha de referencia.
//
// Num extrato, a mesma descricao se repete muito: `TARIFA ENVIO VALORES PIX`
// aparece dezenas de vezes no mesmo mes. Classificar uma e aplicar as iguais
// derruba o numero de decisoes de 178 para algumas dezenas.
//
// Criterio deliberadamente ESTREITO: mesma descricao normalizada E mesmo
// sentido (entrada/saida). Valor e data NAO entram -- duas tarifas de valores
// diferentes sao a mesma categoria. O sentido entra porque uma devolucao de PIX
// com a mesma descricao de uma saida e receita, e classifica-la como despesa
// inverteria o sinal no DRE.
//
// So alcanca linhas ainda em aberto: conciliada, ignorada ou em processamento
// nao pode ter a classificacao trocada por baixo.
export function linesWithSameDescription(items = [], referenceLineId = null) {
  const reference = items.find(item => (item.line?.id || item.line?.sourceLineKey) === referenceLineId)
  if (!reference) return []
  const key = normalized(reference.line?.normalized_description || reference.line?.description || '')
  if (!key) return []
  const referenceIsRevenue = Number(reference.line?.amount) > 0
  return items.filter(item => {
    const id = item.line?.id || item.line?.sourceLineKey
    if (id === referenceLineId) return false
    if (!['new', 'review'].includes(item.reviewStatus)) return false
    if (item.processing) return false
    if ((Number(item.line?.amount) > 0) !== referenceIsRevenue) return false
    return normalized(item.line?.normalized_description || item.line?.description || '') === key
  }).map(item => item.line?.id || item.line?.sourceLineKey)
}

export function buildStatementImportReview(matches = [], accounts = [], options = {}) {
  const lines = matches.map(item => item.line)
  const duplicates = duplicateLineIds(lines)
  return matches.map(match => {
    const lineId = match.line.id || match.line.sourceLineKey
    const sourceRecordId = match.line.sourceRecordId || match.line.source_id || lineId
    const proposal = proposalForStatementLine(match.line, accounts, options.fileName, options.classifications?.[lineId] || null)
    const ignored = match.line.review_status === 'ignored'
    const processing = match.line.review_status === 'processing'
    const duplicate = duplicates.has(lineId) || options.overlappingFingerprints?.has(statementLineSignature(match.line))
    const createdCandidate = match.recommendedCandidate
      && installmentEntry(match.recommendedCandidate.installment).source_id === sourceRecordId
    let reviewStatus = 'new'
    if (match.status === 'reconciled') reviewStatus = 'reconciled'
    else if (ignored) reviewStatus = 'ignored'
    else if (options.matchingUnavailable) reviewStatus = 'review'
    else if (processing && createdCandidate) reviewStatus = 'existing'
    else if (processing) reviewStatus = 'review'
    else if (duplicate || match.ambiguous || match.conflict || (match.status === 'suggestion' && !match.recommendedCandidate)) reviewStatus = 'possible_duplicate'
    else if (match.recommendedCandidate) reviewStatus = 'existing'
    else if (proposal.requiresReview) reviewStatus = 'review'

    const recommended = match.recommendedCandidate
    const safeExisting = reviewStatus === 'existing'
      && Boolean(recommended?.installment?.financial_account_id)
      && Number(recommended?.score || 0) >= 70
    const safeNew = reviewStatus === 'new' && !proposal.requiresReview
    return {
      ...match,
      reviewStatus,
      duplicate,
      processing,
      createdCandidate:Boolean(createdCandidate),
      proposal,
      safeForBulk:!options.matchingUnavailable && !processing && (safeExisting || safeNew),
      selectedAction:reviewStatus === 'existing' ? 'link' : reviewStatus === 'new' ? 'create' : null,
    }
  })
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

// A competencia de um lancamento criado pela conciliacao.
//
// O extrato e data de CAIXA. A competencia (que manda no DRE) e outra coisa, e
// por padrao assume a mesma data -- mas quem aprova pode informar outra, por
// exemplo quando o pagamento de outubro se refere a setembro.
//
// Esta funcao mexe SOMENTE na competencia. Vencimento, data de pagamento e data
// de recebimento continuam sendo a data bancaria: trocar uma pela outra quebra
// a regra das tres datas (competencia -> DRE, vencimento -> contas, caixa ->
// fluxo) e faria o fluxo de caixa divergir do extrato.
export function withCompetenceDate(item, competenceDate) {
  if (!competenceDate) return item
  if (!ISO_DATE.test(String(competenceDate))) {
    throw new Error('Data de competência inválida.')
  }
  if (item?.reviewStatus !== 'new' || !item?.proposal?.record) return item
  return {
    ...item,
    proposal:{
      ...item.proposal,
      record:{ ...item.proposal.record, competenceDate },
      competenceOverridden:competenceDate !== item.proposal.record.competenceDate,
    },
  }
}

// Aplica a escolha feita na aprovacao a um lote.
// `mode` 'line' mantem a data de cada linha; 'fixed' usa a mesma competencia
// para todas. Linhas que nao sao novas passam intactas.
export function applyCompetenceChoice(items = [], { mode = 'line', competenceDate = null } = {}) {
  if (mode !== 'fixed') return items
  return items.map(item => withCompetenceDate(item, competenceDate))
}

export function mergeApprovedStatementRecords(data, reviewItems = []) {
  const additions = { extraRevenues:[], expenses:[] }
  reviewItems.filter(item => item.reviewStatus === 'new').forEach(item => {
    additions[item.proposal.collection].push(item.proposal.record)
  })
  const next = { ...data }
  for (const collection of ['extraRevenues', 'expenses']) {
    const current = Array.isArray(data?.[collection]) ? data[collection] : []
    const known = new Set(current.map(item => item.id))
    next[collection] = [...current, ...additions[collection].filter(item => !known.has(item.id))]
  }
  return next
}

export function summarizeStatementReview(items = []) {
  return items.reduce((summary, item) => {
    summary[item.reviewStatus] = (summary[item.reviewStatus] || 0) + 1
    if (item.reviewStatus === 'new') {
      if (item.line.amount > 0) summary.newReceipts += Number(item.line.amount)
      else summary.newExpenses += Math.abs(Number(item.line.amount))
    }
    return summary
  }, { reconciled:0, existing:0, new:0, possible_duplicate:0, review:0, ignored:0, newReceipts:0, newExpenses:0 })
}
