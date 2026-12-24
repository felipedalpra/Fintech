// Endereço pelo CEP. Devolve null se o CEP não existe; em falha de rede, lança erro e a pessoa digita.
export async function lookupCep(value, fetchImpl = fetch) {
  const digits = String(value || '').replace(/\D/g, '')
  if (digits.length !== 8) return null
  const response = await fetchImpl(`https://viacep.com.br/ws/${digits}/json/`)
  if (!response.ok) throw new Error('Consulta de CEP indisponível.')
  const data = await response.json()
  if (data.erro) return null
  return { street:data.logradouro || '', district:data.bairro || '', city:[data.localidade, data.uf].filter(Boolean).join('/') }
}
