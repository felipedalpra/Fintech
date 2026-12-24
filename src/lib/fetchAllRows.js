// Busca TODAS as linhas paginando: o PostgREST corta em 1000 por padrão e, sem isso, indicadores e
// listas ficariam errados em silêncio nas bases maiores. `makeQuery` precisa ter ordem estável.
export async function fetchAllRows(makeQuery) {
  const PAGE = 1000
  let from = 0
  let all = []
  for (;;) {
    const { data, error } = await makeQuery().range(from, from + PAGE - 1)
    if (error) return { error }
    all = all.concat(data || [])
    if (!data || data.length < PAGE) break
    from += PAGE
  }
  return { data: all }
}
