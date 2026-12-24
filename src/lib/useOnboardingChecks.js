import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase.js'
import { fetchSecureProfile } from './secureProfileClient.js'
import { getMemedStatus } from './memedClient.js'

const filled = value => Boolean(String(value || '').trim())

async function countRows(query) {
  const { count, error } = await query
  if (error) throw error
  return (count || 0) > 0
}

const REMOTE = {
  perfil:async () => {
    const { profile } = await fetchSecureProfile()
    return filled(profile?.doctor?.fullName) && filled(profile?.doctor?.registrationNumber || profile?.doctor?.registrationId) && filled(profile?.clinic?.tradeName || profile?.clinic?.legalName)
  },
  whatsapp:() => countRows(supabase.from('whatsapp_numbers').select('id', { count:'exact', head:true }).eq('active', true)),
  equipe:({ clinicId }) => countRows(supabase.from('clinic_members').select('user_id', { count:'exact', head:true }).eq('clinic_id', clinicId)),
  memed:async () => Boolean((await getMemedStatus())?.linked),
}

/** Confere no sistema o que já está configurado: true, false ou null (não deu para saber). */
export function useOnboardingChecks({ active, stepIds, watching, clinicId, data, google }) {
  const [remote, setRemote] = useState({})
  const ids = stepIds.join(',')

  const verify = useCallback(async list => {
    const results = await Promise.all(list.filter(id => REMOTE[id]).map(async id => {
      try { return [id, await REMOTE[id]({ clinicId })] } catch { return [id, null] }
    }))
    // Uma falha momentânea não desfaz o que já foi confirmado.
    setRemote(current => ({ ...current, ...Object.fromEntries(results.filter(([id, value]) => value !== null || current[id] === undefined)) }))
  }, [clinicId])

  useEffect(() => {
    if (!active || !clinicId || !ids) return undefined
    const all = () => verify(ids.split(','))
    all()
    window.addEventListener('focus', all)
    return () => window.removeEventListener('focus', all)
  }, [active, clinicId, ids, verify])

  // Enquanto a pessoa configura um passo, só ele é conferido de tempos em tempos.
  useEffect(() => {
    if (!watching || !REMOTE[watching]) return undefined
    const timer = setInterval(() => { if (document.visibilityState === 'visible') verify([watching]) }, 8000)
    return () => clearInterval(timer)
  }, [watching, verify])

  const status = google?.status
  return useMemo(() => ({
    ...remote,
    google:!status || status.loading || status.statusError ? null : status.connected === true,
    procedimentos:(data?.procedures || []).length > 0,
    financeiro:(data?.expenses || []).length + (data?.extraRevenues || []).length > 0,
  }), [remote, status, data?.procedures, data?.expenses, data?.extraRevenues])
}
