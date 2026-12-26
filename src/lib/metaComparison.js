// Comparação com o período anterior e leituras automáticas do desempenho.
//
// Duas regras atravessam o arquivo, e ambas existem para o painel não mentir:
//
// 1. Variação sem base anterior é `null`, não "+100%". Sair de 0 para 10 não é crescimento de
//    100% — é estreia, e rotular como percentual cria comparação inventada.
// 2. Em métrica de CUSTO (CPL, CPC, CPM) a queda é boa. Quem lê o painel precisa saber se a
//    seta verde significa "subiu" ou "melhorou", então a direção vem junto do número.

export const LOWER_IS_BETTER = new Set(['cpl', 'cpc', 'cpm', 'costPerResult', 'costPerContact'])

// Período imediatamente anterior, de mesma duração e sem sobrepor o atual.
export function previousPeriod(startISO, endISO) {
  const start = new Date(`${String(startISO).slice(0, 10)}T12:00:00Z`)
  const end = new Date(`${String(endISO).slice(0, 10)}T12:00:00Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return null
  const dias = Math.round((end - start) / 86400000) + 1
  const prevEnd = new Date(start.getTime() - 86400000)
  const prevStart = new Date(prevEnd.getTime() - (dias - 1) * 86400000)
  return { start: prevStart.toISOString().slice(0, 10), end: prevEnd.toISOString().slice(0, 10), days: dias }
}

// { pct, direction: 'up'|'down'|'flat', good: boolean|null }
// `good` é null quando não dá para julgar (sem base anterior).
export function compareMetric(key, current, previous) {
  const atual = Number(current)
  const anterior = Number(previous)
  // null viraria 0 e um custo indefinido apareceria como "caiu 100%".
  if (current == null || previous == null || !Number.isFinite(atual) || !Number.isFinite(anterior) || anterior === 0) {
    return { pct: null, direction: 'flat', good: null }
  }
  const pct = ((atual - anterior) / Math.abs(anterior)) * 100
  const direction = pct > 0.05 ? 'up' : pct < -0.05 ? 'down' : 'flat'
  if (direction === 'flat') return { pct, direction, good: null }
  const menorMelhor = LOWER_IS_BETTER.has(key)
  return { pct, direction, good: direction === 'down' ? menorMelhor : !menorMelhor }
}

function metricOf(row, key) {
  const value = row?.[key]
  return value != null && Number.isFinite(Number(value)) ? Number(value) : null
}

// Leituras automáticas, por regra — sem IA. Cada achado traz o número que o sustenta, porque
// uma frase de análise sem o dado ao lado não é verificável por quem lê. O que pede ação vem antes.
export function buildFindings({ current = [], previous = [], minSpend = 1 } = {}) {
  const relevantes = current.filter(row => Number(row.spend || 0) >= minSpend)
  if (relevantes.length === 0) return []
  const alertas = []
  const destaques = []
  const porAnterior = new Map(previous.map(row => [row.ref_id, row]))
  const achado = (kind, tone, row, metric, extra) => ({ kind, tone, ref_id:row.ref_id, name:row.name, metric, value:row[metric], ...extra })

  // Investimento sem nenhum contato é o achado mais acionável. Linha antiga, sem o detalhe das
  // conversas, não entra: não dá para afirmar que não houve contato.
  for (const row of [...relevantes].sort((a, b) => b.spend - a.spend)) {
    if (!row.contacts && !row.missingDetail) alertas.push(achado('sem_resultado', 'bad', row, 'spend'))
  }
  // Custo subindo: só com base anterior real. Sem ela, não há "aumento" a declarar.
  for (const row of relevantes) {
    const cmp = compareMetric('costPerContact', metricOf(row, 'costPerContact'), metricOf(porAnterior.get(row.ref_id), 'costPerContact'))
    if (cmp.pct != null && cmp.pct >= 20) alertas.push(achado('custo_subindo', 'bad', row, 'costPerContact', { pct:cmp.pct }))
  }

  const comContato = relevantes.filter(row => row.contacts > 0).sort((a, b) => a.costPerContact - b.costPerContact)
  if (comContato[0]) destaques.push(achado('melhor_custo', 'good', comContato[0], 'costPerContact', { contacts:comContato[0].contacts, only:comContato.length === 1 }))
  const melhorCTR = [...relevantes].sort((a, b) => Number(b.ctr || 0) - Number(a.ctr || 0))[0]
  // Com uma campanha só, "a maior taxa" não compara nada.
  if (relevantes.length > 1 && Number(melhorCTR.ctr || 0) > 0) destaques.push(achado('melhor_ctr', 'good', melhorCTR, 'ctr'))
  return [...alertas.slice(0, 2), ...destaques, ...alertas.slice(2)]
}
