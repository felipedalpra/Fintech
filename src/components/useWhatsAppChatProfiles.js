import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { profileKey, profileRequests } from '../lib/whatsappChatProfiles.js'

// Lê os perfis guardados e busca no WhatsApp só o que está à vista e falta.
// Nome e foto são complemento: uma falha aqui nunca atrapalha as mensagens.
export function useWhatsAppChatProfiles(ownerId) {
  const [profiles, setProfiles] = useState(() => new Map()), [ready, setReady] = useState(false)
  const [refreshedAfter, setRefreshedAfter] = useState(0)
  const requestedRef = useRef(new Set()), queueRef = useRef([]), busyRef = useRef(false), ownerRef = useRef(ownerId)
  ownerRef.current = ownerId
  const merge = useCallback(rows => rows?.length && setProfiles(previous => {
    const next = new Map(previous)
    for (const row of rows) next.set(profileKey(row.whatsapp_number_id, row.address), row)
    return next
  }), [])

  useEffect(() => {
    let active = true
    requestedRef.current = new Set(); queueRef.current = []
    setProfiles(new Map()); setReady(false)
    if (!ownerId) return undefined
    supabase.from('whatsapp_chat_profiles').select('whatsapp_number_id, address, name, photo_url, checked_at')
      .eq('user_id', ownerId).order('checked_at', { ascending:false }).limit(1000)
      .then(({ data, error }) => { if (active && !error) { merge(data); setReady(true) } })
    return () => { active = false }
  }, [ownerId, merge])

  const drain = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    const owner = ownerRef.current
    try {
      while (queueRef.current.length && owner === ownerRef.current) {
        const body = queueRef.current.shift()
        const { data } = await supabase.auth.getSession()
        const response = await fetch('/api/whatsapp?action=chat-profiles', {
          method:'POST',
          headers:{ Authorization:`Bearer ${data.session?.access_token || ''}`, 'Content-Type':'application/json' },
          body:JSON.stringify(body),
        })
        const result = await response.json().catch(() => ({}))
        if (response.ok && owner === ownerRef.current) merge(result.profiles)
      }
    } catch { queueRef.current = [] } finally { busyRef.current = false }
    if (queueRef.current.length) drain()
  }, [merge])

  const request = useCallback(targets => {
    if (!ready) return
    const batches = profileRequests(targets, profiles, { requested:requestedRef.current, refreshedAfter })
    if (!batches.length) return
    for (const batch of batches) for (const address of batch.addresses) requestedRef.current.add(profileKey(batch.whatsappNumberId, address))
    queueRef.current.push(...batches)
    drain()
  }, [ready, profiles, refreshedAfter, drain])

  const renew = useCallback(() => { requestedRef.current = new Set(); setRefreshedAfter(Date.now()) }, [])
  return useMemo(() => ({ profiles, request, renew }), [profiles, request, renew])
}
