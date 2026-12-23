// Sugere o paciente de uma entrada financeira a partir do texto da planilha/extrato. PURO.
// Spec: docs/superpowers/plans/2026-12-23-recebimentos-importados-na-ficha.md
//
// SÓ SUGERE. Quem liga é uma pessoa: nome cortado pelo banco, homônimo, cadastro repetido e
// pagamento feito por terceiro são comuns nos dados reais e não podem virar vínculo automático.

const PARTICLES = new Set(['de', 'da', 'do', 'das', 'dos', 'e'])

export function normalizePersonText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function tokensOf(value) {
  return normalizePersonText(value).split(' ').filter(Boolean)
}

function containsSequence(text, sequence) {
  for (let start = 0; start + sequence.length <= text.length; start += 1) {
    if (sequence.every((token, index) => text[start + index] === token)) return true
  }
  return false
}

// Quantas palavras do começo do nome aparecem em sequência no texto. A última pode estar cortada
// ("Beatriz Moreira Rodri"), que é como o banco entrega nomes longos.
function leadingMatch(text, name) {
  let best = 0
  for (let start = 0; start < text.length; start += 1) {
    let matched = 0
    while (matched < name.length && start + matched < text.length) {
      const token = text[start + matched]
      if (token === name[matched]) { matched += 1; continue }
      if (matched >= 2 && token.length >= 3 && name[matched].startsWith(token)) matched += 1
      break
    }
    best = Math.max(best, matched)
  }
  return best
}

// status: 'full'      nome completo de um único cadastro
//         'ambiguous' mais de um cadastro possível (inclui cadastro repetido)
//         'partial'   só parte do nome de um único cadastro
//         'none'      nada reconhecível
export function suggestRevenuePatient(texts, patients = []) {
  const text = tokensOf([].concat(texts || []).filter(Boolean).join(' '))
  if (text.length < 2) return { status:'none', candidates:[] }

  const named = patients
    .map(patient => ({ patient, tokens:tokensOf(patient.full_name) }))
    .filter(item => item.tokens.length >= 2)

  let full = named.filter(item => containsSequence(text, item.tokens))
  // "Ana Silva" também está dentro de "Ana Silva Costa": vale o nome mais completo.
  full = full.filter(item => !full.some(other => other.tokens.length > item.tokens.length && containsSequence(other.tokens, item.tokens)))
  if (full.length === 1) return { status:'full', candidates:[full[0].patient] }
  if (full.length > 1) return { status:'ambiguous', candidates:full.map(item => item.patient) }

  const partial = named
    .map(item => {
      const matched = leadingMatch(text, item.tokens)
      return { ...item, score:item.tokens.slice(0, matched).filter(token => !PARTICLES.has(token)).length }
    })
    .filter(item => item.score >= 2)
  const top = Math.max(0, ...partial.map(item => item.score))
  const best = partial.filter(item => item.score === top)
  if (best.length === 1) return { status:'partial', candidates:[best[0].patient] }
  if (best.length > 1) return { status:'ambiguous', candidates:best.map(item => item.patient) }
  return { status:'none', candidates:[] }
}

// Rendimento de aplicação, repasse e ajuste não são pagamento de paciente.
const NOT_PATIENT = /\b(cred juros|juros liquido|rendimentos?|resgate|aplicacao|aplicacoes|ajuste de saldos?)\b/

export function isPatientRevenueCandidate(revenue) {
  if (!revenue || !(Number(revenue.value) > 0) || revenue.status === 'cancelado') return false
  return !NOT_PATIENT.test(normalizePersonText(`${revenue.description || ''} ${revenue.category || ''}`))
}

export function revenuesWithoutPatient(extraRevenues = [], patients = []) {
  return extraRevenues
    .filter(item => !item.patientId && isPatientRevenueCandidate(item))
    .map(item => ({ revenue:item, suggestion:suggestRevenuePatient(item.description, patients) }))
    .sort((a, b) => String(b.revenue.receivedDate || b.revenue.date || '').localeCompare(String(a.revenue.receivedDate || a.revenue.date || '')))
}
