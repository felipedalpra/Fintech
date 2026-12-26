// Leitura do array `actions` / `cost_per_action_type` que a Meta devolve em cada insight.
//
// Antes esse array era descartado: o parser extraía só o lead. Tudo aqui sai de dado que JÁ
// chegava da API — nenhuma requisição nova à Meta.
//
// Regra que atravessa o arquivo: métrica ausente é `null`, nunca 0. "Zero conversões" e "a Meta
// não informou esse tipo" são coisas diferentes, e exibir ausência como zero mente para quem
// decide onde colocar verba.

// Tipos de ação que representam RESULTADO de captação, em ordem de preferência. A Meta devolve
// o mesmo lead sob nomes diferentes conforme a origem; contar todos somaria em dobro.
export const LEAD_ACTION_TYPES = ['lead', 'onsite_conversion.lead_grouped', 'leadgen_grouped']

function toMap(list) {
  const map = new Map()
  for (const item of list || []) {
    const type = item?.action_type
    if (!type) continue
    const value = Number(item.value)
    if (!Number.isFinite(value)) continue
    map.set(type, (map.get(type) || 0) + value)
  }
  return map
}

// Soma os `actions` de várias linhas diárias num mapa único tipo → total.
export function sumActions(rows = []) {
  const total = new Map()
  for (const row of rows || []) {
    for (const [type, value] of toMap(row?.actions)) {
      total.set(type, (total.get(type) || 0) + value)
    }
  }
  return total
}

// O resultado principal: o primeiro tipo de lead presente, nunca a soma de todos.
export function leadsFromActions(actions) {
  const map = toMap(actions)
  for (const type of LEAD_ACTION_TYPES) {
    if (map.has(type)) return map.get(type)
  }
  return 0
}
