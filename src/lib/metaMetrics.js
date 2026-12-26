// src/lib/metaMetrics.js — formatação dos números de anúncios. null = a Meta não informou ou a
// conta não tem denominador: sai "—", nunca zero. As contas ficam em adsResults.js.
export function fmtBRL(v) {
  if (v == null) return '—' // null = métrica indefinida (ex.: CPL sem leads). 0 continua "R$ 0,00".
  const n = Number(v || 0)
  const [int, dec] = Math.abs(n).toFixed(2).split('.')
  return `${n < 0 ? '-' : ''}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`
}
export function fmtInt(v) {
  if (v == null) return '—'
  return Math.round(Number(v || 0)).toLocaleString('pt-BR')
}
export function fmtPct(v) {
  if (v == null) return '—'
  return `${Number(v || 0).toFixed(2).replace('.', ',')}%`
}
