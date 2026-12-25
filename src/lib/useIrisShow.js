import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { buildScenes, entryDecision, homeCard, neighborScene, normalizeShowState, pendingSteps, sceneById } from './onboardingShow.js'
import { loadShowState, saveShowState } from './onboardingStore.js'
import { useOnboardingChecks } from './useOnboardingChecks.js'

const E2E_BYPASS_AUTH = import.meta.env.VITE_E2E_BYPASS_AUTH === 'true'

/** Estado do show da Íris. `view`: closed, scene, interlude (voltou no meio) ou chat (pausa para perguntar). */
export function useIrisShow({ ready, user, ownerId, clinicId, role, isOwner, pages, page, canUseAi, data, google }) {
  const navigate = useNavigate()
  const location = useLocation()
  const actorId = user?.id
  // Nos testes automáticos a apresentação só existe quando o cenário informa a data da conta.
  const enabled = Boolean(ready && ownerId && actorId && (!E2E_BYPASS_AUTH || user.created_at))
  const [state, setState] = useState(() => normalizeShowState())
  const [loaded, setLoaded] = useState(false)
  // A leitura terminou, com ou sem sucesso: antes disso, abrir o show seria desfeito pela resposta.
  const [settled, setSettled] = useState(false)
  const [view, setView] = useState('closed')
  const stateRef = useRef(state)
  const decidedRef = useRef(false)

  const googleAvailable = Boolean(!google?.status || google.status.loading || google.status.statusError || google.status.configured)
  const pageKey = pages.join(',')
  const scenes = useMemo(
    () => buildScenes({ role, isOwner, pages:pageKey.split(','), canUseAi, googleAvailable }),
    [role, isOwner, pageKey, canUseAi, googleAvailable],
  )
  const setupIds = useMemo(() => scenes.filter(scene => scene.act === 'setup').map(scene => scene.id), [scenes])
  const homePage = pages.includes('dashboard') ? 'dashboard' : 'meu-dia'
  const onHome = page === 'dashboard' || page === 'meu-dia'
  const scene = sceneById(scenes, state.scene)
  const working = view === 'scene' && state.mode === 'work' && scene?.act === 'setup'

  const checks = useOnboardingChecks({
    active:enabled && loaded && (view !== 'closed' || (onHome && Boolean(state.status) && state.status !== 'running' && !state.pending_hidden)),
    stepIds:setupIds, watching:working ? scene.id : null, clinicId, data, google,
  })

  const persist = useCallback(patch => {
    const next = { ...stateRef.current, ...patch }
    stateRef.current = next
    setState(next)
    saveShowState(ownerId, actorId, next).catch(() => { /* a cópia local já foi feita */ })
  }, [ownerId, actorId])

  useEffect(() => {
    if (!enabled) return undefined
    let current = true
    decidedRef.current = false
    setSettled(false)
    loadShowState(ownerId, actorId).catch(() => ({ state:normalizeShowState(), loaded:false })).then(result => {
      if (!current) return
      stateRef.current = result.state
      setState(result.state)
      setLoaded(result.loaded)
      setSettled(true)
    })
    return () => { current = false }
  }, [enabled, ownerId, actorId])

  const show = (target, extra = {}) => {
    if (!target) return
    persist({ status:'running', scene:target.id, mode:'show', solo:false, ...extra })
    setView('scene')
    if (target.path && target.path !== `${location.pathname}${location.search}`) navigate(target.path)
  }

  useEffect(() => {
    if (!enabled || !loaded || decidedRef.current) return
    decidedRef.current = true
    const decision = entryDecision({ state:stateRef.current, createdAt:user.created_at, loaded, scenes, page })
    if (decision === 'open') show(scenes[0])
    else if (decision === 'continue') setView('scene')
    else if (decision === 'interlude') setView('interlude')
  }, [enabled, loaded, scenes, page]) // eslint-disable-line react-hooks/exhaustive-deps

  const goHome = () => navigate(`/app/${homePage}`)
  const next = () => {
    if (stateRef.current.solo) { persist({ status:'finished', mode:'show', solo:false }); setView('closed'); goHome(); return }
    show(neighborScene(scenes, state.scene, 1, checks))
  }

  return {
    canReplay:enabled && settled, scenes, scene, checks, view, working, page, state,
    pending:pendingSteps(scenes, checks),
    card:enabled && onHome && view === 'closed' ? homeCard({ state, loaded, createdAt:user.created_at, scenes, checks }) : null,
    canGoBack:Boolean(scene && !state.solo && neighborScene(scenes, scene.id, -1, checks)?.act !== 'opening'),
    start:() => show(scenes[0]),
    next,
    back:() => show(neighborScene(scenes, state.scene, -1, checks)),
    work:() => persist({ mode:'work' }),
    openStep:step => show(step, { mode:'work', solo:true }),
    returnToStep:() => navigate(scene.path),
    resume:() => {
      window.dispatchEvent(new CustomEvent('surgimetrics:close-copilot'))
      const target = scene || scenes[0]
      show(target, { mode:state.mode, solo:state.solo })
    },
    pause:() => setView('closed'),
    ask:() => { setView('chat'); window.dispatchEvent(new CustomEvent('surgimetrics:open-copilot')) },
    skip:() => { persist({ status:'skipped', mode:'show', solo:false }); setView('closed') },
    finish:() => { persist({ status:'finished', mode:'show', solo:false }); setView('closed'); goHome() },
    dismissInvite:() => persist({ invite_dismissed:true }),
    hidePending:() => persist({ pending_hidden:true }),
  }
}
