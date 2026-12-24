import { supabase } from './supabase.js'
import { normalizeShowState } from './onboardingShow.js'

const key = (ownerId, actorId) => `surgimetrics_show_${ownerId}_${actorId}`

function readLocal(ownerId, actorId) {
  try { return JSON.parse(window.localStorage.getItem(key(ownerId, actorId)) || 'null') } catch { return null }
}

function writeLocal(ownerId, actorId, value) {
  try { window.localStorage.setItem(key(ownerId, actorId), JSON.stringify(value)) } catch { /* cópia local é só reserva */ }
}

const newest = (a, b) => (Date.parse(a?.updated_at || '') || 0) >= (Date.parse(b?.updated_at || '') || 0) ? a : b

/** `loaded` só é verdadeiro quando sabemos o que a pessoa já viu (banco, ou cópia deste navegador). */
export async function loadShowState(ownerId, actorId) {
  const local = readLocal(ownerId, actorId)
  const { data, error } = await supabase.from('workspace_preferences')
    .select('onboarding').eq('user_id', ownerId).eq('actor_user_id', actorId).maybeSingle()
  if (error) return { state:normalizeShowState(local), loaded:Boolean(local) }
  return { state:normalizeShowState(newest(data?.onboarding, local)), loaded:true }
}

// Uma gravação por vez, na ordem: a antiga nunca chega depois e apaga a nova.
let queue = Promise.resolve()

export function saveShowState(ownerId, actorId, state) {
  const value = { ...state, updated_at:new Date().toISOString() }
  writeLocal(ownerId, actorId, value)
  queue = queue.catch(() => {}).then(() => persistRemote(ownerId, actorId, value))
  return queue
}

async function persistRemote(ownerId, actorId, value) {
  const { error } = await supabase.from('workspace_preferences')
    .upsert({ user_id:ownerId, actor_user_id:actorId, onboarding:value, updated_at:value.updated_at }, { onConflict:'user_id,actor_user_id' })
  if (error) console.warn('[onboarding] progresso guardado só neste navegador:', error.message)
}
