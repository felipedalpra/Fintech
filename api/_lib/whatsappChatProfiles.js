// Nome do grupo e fotos, consultados no provedor e guardados em
// whatsapp_chat_profiles. Consulta só endereços que já conversaram com o número.
const ADDRESS = /^[0-9]{6,30}(?:-[0-9]{6,20})?(?:-group|@g\.us|@lid)?$/i
const RECHECK_MS = 10 * 60_000
const CONCURRENCY = 3
export const MAX_PROFILES_PER_REQUEST = 12

export const isGroupAddress = address => /(?:-group|@g\.us)$/i.test(address)

export function normalizeProfileAddresses(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(item => String(item || '').trim()).filter(item => ADDRESS.test(item)))]
    .slice(0, MAX_PROFILES_PER_REQUEST)
}

// Só aceita foto servida pelo próprio WhatsApp.
export function safePhotoUrl(raw) {
  try {
    const url = new URL(String(raw || ''))
    return url.protocol === 'https:' && /(?:^|\.)whatsapp\.net$/i.test(url.hostname) ? url.toString() : null
  } catch { return null }
}

async function talkedBefore(supabase, ownerId, numberId, address) {
  const columns = isGroupAddress(address) ? ['phone'] : ['phone', 'contact_phone', 'chat_lid', 'sender_phone', 'sender_lid']
  const { data, error } = await supabase.from('whatsapp_messages').select('id')
    .eq('user_id', ownerId).eq('whatsapp_number_id', numberId)
    .or(columns.map(column => `${column}.eq."${address}"`).join(',')).limit(1)
  if (error) throw error
  return Boolean(data?.length)
}

export async function refreshChatProfiles({ supabase, ownerId, number, addresses, fetchProfile, now = Date.now() }) {
  const wanted = normalizeProfileAddresses(addresses)
  if (!wanted.length) return []
  const stored = await supabase.from('whatsapp_chat_profiles').select('whatsapp_number_id, address, name, photo_url, checked_at')
    .eq('user_id', ownerId).eq('whatsapp_number_id', number.id).in('address', wanted)
  if (stored.error) throw stored.error
  const known = new Map((stored.data || []).map(row => [row.address, row]))
  const profiles = []
  const queue = [...wanted]
  await Promise.all(Array.from({ length:CONCURRENCY }, async () => {
    while (queue.length) {
      const address = queue.shift()
      const before = known.get(address)
      if (before && now - Date.parse(before.checked_at) < RECHECK_MS) { profiles.push(before); continue }
      if (!before && !await talkedBefore(supabase, ownerId, number.id, address)) continue
      let found
      // Falha de rede não apaga o que já se sabe: fica para a próxima vez.
      try { found = await fetchProfile(number, address, isGroupAddress(address)) } catch { if (before) profiles.push(before); continue }
      profiles.push({
        whatsapp_number_id:number.id, address,
        name:(isGroupAddress(address) && String(found?.name || '').trim()) || before?.name || null,
        photo_url:safePhotoUrl(found?.photo),
        checked_at:new Date(now).toISOString(),
      })
    }
  }))
  const fresh = profiles.filter(row => row !== known.get(row.address))
  if (fresh.length) {
    const { error } = await supabase.from('whatsapp_chat_profiles')
      .upsert(fresh.map(row => ({ ...row, user_id:ownerId })), { onConflict:'whatsapp_number_id,address' })
    if (error) throw error
  }
  return profiles
}
