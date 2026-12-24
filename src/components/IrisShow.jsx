import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { C } from '../theme.js'
import { closingText, intervalText, sceneProgress } from '../lib/onboardingShow.js'
import './IrisShow.css'

const IRIS = { open:'/assets/iris/abrindo.svg', show:'/assets/iris/explicando.svg', cheer:'/assets/iris/comemorando.svg', face:'/assets/iris/rosto.svg' }
const GAP = 8

function onScreen(element) {
  const rect = element?.getBoundingClientRect()
  if (!rect || rect.width < 4 || rect.height < 4) return null
  return rect.right > 0 && rect.left < window.innerWidth ? rect : null
}

/** Acompanha na tela o primeiro alvo visível; no celular o menu fica recolhido e vale o próximo da lista. */
function useTargetRect(selectors, centered = false) {
  const [rect, setRect] = useState(null)
  const key = (selectors || []).join('|')
  useEffect(() => {
    if (!key) { setRect(null); return undefined }
    let scrolled = null
    const measure = () => {
      const found = key.split('|').map(selector => document.querySelector(selector)).find(onScreen)
      if (!found) { setRect(null); return }
      if (scrolled !== found) {
        scrolled = found
        const tall = found.getBoundingClientRect().height > window.innerHeight * 0.6
        found.scrollIntoView({ block:tall ? 'start' : centered ? 'center' : 'nearest', inline:'nearest' })
      }
      const box = found.getBoundingClientRect()
      const top = Math.max(box.top - GAP, 4), left = Math.max(box.left - GAP, 4)
      const next = { top, left, width:Math.min(box.right + GAP, window.innerWidth - 4) - left, height:Math.min(box.bottom + GAP, window.innerHeight - 4) - top }
      setRect(current => current && Object.keys(next).every(name => Math.abs(current[name] - next[name]) < 1) ? current : next)
    }
    measure()
    const timer = setInterval(measure, 200)
    window.addEventListener('resize', measure)
    return () => { clearInterval(timer); window.removeEventListener('resize', measure) }
  }, [key, centered])
  return rect
}

export function IrisShow({ show, canAsk }) {
  const { view, scene, working } = show
  if (view === 'closed' || (view === 'scene' && !scene)) return null
  if (view === 'chat') {
    return <button type="button" className="iris-return" onClick={show.resume}><img src={IRIS.face} alt="" />Voltar para a apresentação</button>
  }
  if (working) return <IrisHelper show={show} canAsk={canAsk} />
  return <IrisStage show={show} canAsk={canAsk} />
}

function IrisStage({ show, canAsk }) {
  const { scenes, checks } = show
  const interlude = show.view === 'interlude'
  const scene = interlude ? { id:'pausa', act:'closing' } : show.scene
  const rect = useTargetRect(scene.targets)
  const speechRef = useRef(null)
  const primaryRef = useRef(null)
  // As poses já ficam carregadas: a Íris nunca some ao trocar de cena.
  useEffect(() => { Object.values(IRIS).forEach(src => { new Image().src = src }) }, [])
  const [onTop, setOnTop] = useState(false)
  const done = scene.act === 'setup' && checks[scene.id] === true
  const progress = sceneProgress(scenes, scene)
  const inHall = scene.act === 'opening' || scene.act === 'closing'

  useEffect(() => { primaryRef.current?.focus({ preventScroll:true }) }, [scene.id])

  // O púlpito sobe quando cobriria o que a Íris está mostrando.
  useEffect(() => {
    const height = speechRef.current?.offsetHeight || 0, width = speechRef.current?.offsetWidth || 0
    const left = (window.innerWidth - width) / 2
    setOnTop(Boolean(!inHall && rect && rect.top + rect.height / 2 > window.innerHeight - height - 40 && rect.left < left + width && rect.left + rect.width > left))
  }, [rect, inHall, scene.id])

  const copy = interlude
    ? { title:'Voltamos do intervalo!', text:'Guardei o seu lugar. Continuamos de onde paramos?' }
    : scene.act === 'interval' ? { title:scene.title, text:intervalText(scenes, checks) }
      : scene.act === 'closing' ? { title:scene.title, text:closingText(scenes, checks) }
        : { title:scene.title, text:done ? scene.done : scene.text }

  const primary = interlude ? ['Continuar', show.resume]
    : scene.act === 'opening' ? ['Abrir as cortinas', show.next]
      : scene.act === 'interval' ? ['Começar o tour', show.next]
        : scene.act === 'closing' ? ['Entrar na clínica', show.finish]
          : scene.act === 'setup' && !done ? ['Fazer agora', show.work]
            : ['Próxima cena', show.next]

  const onKeyDown = event => {
    if (event.key === 'Escape') { event.stopPropagation(); show.pause(); return }
    if (event.key !== 'Tab') return
    const buttons = [...speechRef.current.querySelectorAll('button')]
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1)
    if (document.activeElement === edge || !speechRef.current.contains(document.activeElement)) {
      event.preventDefault()
      ;(event.shiftKey ? buttons.at(-1) : buttons[0]).focus()
    }
  }

  return (
    <div className={`iris-stage is-${interlude ? 'closing' : scene.act}`} role="dialog" aria-modal="true" aria-labelledby="iris-title" aria-describedby="iris-text" onKeyDown={onKeyDown} data-testid="iris-show" data-scene={scene.id}>
      {rect && !inHall ? <div className="iris-spot" style={rect} /> : <div className="iris-dark" />}
      <div className="iris-curtain iris-curtain--left" /><div className="iris-curtain iris-curtain--right" /><div className="iris-valance" />
      {!inHall && <IrisFlight rect={rect} speechRef={speechRef} sceneId={scene.id} cheer={done || scene.act === 'interval'} />}
      <div ref={speechRef} className={`iris-speech${onTop ? ' is-top' : ''}`}>
        {inHall && <img className="iris-host" src={IRIS.open} alt="" />}
        <div className="iris-lectern">
          <h2 id="iris-title">{copy.title}</h2>
          <p id="iris-text" aria-live="polite">{copy.text}</p>
          <div className="iris-actions">
            <button ref={primaryRef} type="button" className="iris-primary" onClick={primary[1]}>{primary[0]}</button>
            {scene.act === 'setup' && !done && <button type="button" className="iris-secondary" onClick={show.next}>Deixar para depois</button>}
            {canAsk && (scene.act === 'setup' || scene.act === 'tour') && <button type="button" className="iris-link" onClick={show.ask}>Perguntar à Íris</button>}
          </div>
          {(progress || scene.act === 'opening' || scene.act === 'interval' || interlude) && <div className="iris-foot">
            {progress && <span className="iris-progress">{progress.act}, {progress.position} de {progress.total}
              <i style={{ '--done':progress.position / progress.total }} /></span>}
            <span className="iris-foot__space" />
            {progress && show.canGoBack && <button type="button" className="iris-link" onClick={show.back}>Voltar</button>}
            <button type="button" className="iris-link" onClick={show.skip}>{interlude ? 'Encerrar por aqui' : 'Pular apresentação'}</button>
          </div>}
        </div>
      </div>
    </div>
  )
}

// Ponta do bico em relação ao centro do desenho, em frações do tamanho.
const BEAK = { x:0.473, y:-0.336 }

/** Onde a Íris paira para encostar o bico no que está mostrando. */
function flightTo(rect, size) {
  const { innerWidth:width, innerHeight:height } = window
  const middle = rect.left + rect.width / 2
  const flip = middle < width / 2
  // Alvo no pé da tela (barra do celular, botão do chat): ela mergulha por cima.
  const low = rect.top + rect.height / 2 > height - size
  // Alvo no topo: ela sobe por baixo, para não sair da tela.
  const high = !low && rect.top + rect.height / 2 < size * 0.5
  const angle = low ? 62 : high ? -24 : 14
  const turn = angle * Math.PI / 180
  const reach = { x:(BEAK.x * Math.cos(turn) - BEAK.y * Math.sin(turn)) * size * (flip ? -1 : 1), y:(BEAK.x * Math.sin(turn) + BEAK.y * Math.cos(turn)) * size }
  const tip = low ? { x:middle, y:rect.top - 4 } : high ? { x:middle, y:rect.top + rect.height + 4 } : { x:flip ? rect.left + rect.width + 4 : rect.left - 4, y:rect.top + rect.height / 2 }
  const inside = (value, limit) => Math.min(Math.max(value, size * 0.42), limit - size * 0.42)
  return { x:inside(tip.x - reach.x, width), y:inside(tip.y - reach.y, height), turn:(flip ? -1 : 1) * angle, flip }
}

function IrisFlight({ rect, speechRef, sceneId, cheer }) {
  const [place, setPlace] = useState(null)
  const size = typeof window !== 'undefined' && window.innerWidth < 641 ? 112 : 168
  useLayoutEffect(() => {
    if (rect) { setPlace(flightTo(rect, size)); return }
    const box = speechRef.current?.getBoundingClientRect()
    if (box) setPlace({ x:box.left + size * 0.6, y:Math.max(box.top - size * 0.4, size * 0.42), turn:0, flip:false })
  }, [rect, size, sceneId, speechRef])
  if (!place) return null
  return (
    <div className="iris-flight" style={{ width:size, height:size, transform:`translate(${place.x - size / 2}px, ${place.y - size / 2}px)` }}>
      <div className="iris-hover"><img src={cheer ? IRIS.cheer : IRIS.show} alt="" style={{ transform:`rotate(${place.turn}deg) scaleX(${place.flip ? -1 : 1})` }} /></div>
    </div>
  )
}

/** Enquanto a pessoa configura, a tela fica livre e a Íris espera no canto. */
function IrisHelper({ show, canAsk }) {
  const { scene, checks, state } = show
  const [small, setSmall] = useState(false)
  const done = checks[scene.id] === true
  const away = show.page !== scene.page
  const rect = useTargetRect(!done && !away ? scene.workTargets : null, true)
  useEffect(() => { if (done) setSmall(false) }, [done])

  if (small) return <button type="button" className="iris-return is-corner" onClick={() => setSmall(false)}><img src={IRIS.face} alt="" />{scene.label}</button>
  return <>
    {rect && <div className="iris-ring" style={rect} />}
    <section className={`iris-helper${done ? ' is-done' : ''}`} aria-label="Ajuda da Íris" data-testid="iris-helper" data-scene={scene.id}>
      <img className="iris-host" src={done ? IRIS.cheer : IRIS.show} alt="" />
      <div className="iris-lectern">
        {!done && <button type="button" className="iris-link iris-fold" onClick={() => setSmall(true)}>Recolher</button>}
        <h2>{done ? 'Pronto!' : scene.label}</h2>
        <p aria-live="polite">{done ? scene.done : away ? 'Pode passear à vontade. Quando quiser, voltamos para este passo.' : `${scene.work} Eu aviso quando estiver pronto.`}</p>
        <div className="iris-actions">
          {done
            ? <button type="button" className="iris-primary" onClick={show.next}>{state.solo ? 'Voltar para Hoje' : 'Continuar o show'}</button>
            : <>
              {away && <button type="button" className="iris-primary" onClick={show.returnToStep}>Voltar ao passo</button>}
              <button type="button" className="iris-secondary" onClick={show.next}>Deixar para depois</button>
              {canAsk && <button type="button" className="iris-link" onClick={show.ask}>Perguntar à Íris</button>}
            </>}
        </div>
      </div>
    </section>
  </>
}

/** Cartão da tela Hoje: convite, volta do intervalo ou o que ainda falta configurar. */
export function IrisHomeCard({ show }) {
  if (!show.card) return null
  const text = { color:C.textSub, fontSize:14, lineHeight:1.5, margin:'4px 0 0' }
  const primary = { padding:'9px 16px', borderRadius:10, border:0, background:C.action, color:C.onAction, fontWeight:600, fontSize:13, fontFamily:'inherit', cursor:'pointer' }
  const quiet = { padding:'9px 8px', border:0, background:'none', color:C.textSub, fontSize:13, fontFamily:'inherit', cursor:'pointer' }
  const copy = {
    invite:['A Íris preparou uma apresentação para você', 'Um passeio de poucos minutos por tudo o que a plataforma faz, guiado pela Íris.'],
    resume:['A apresentação está no intervalo', 'A Íris guardou o seu lugar.'],
    pending:['Falta pouco para a clínica ficar pronta', 'Escolha um passo e a Íris acompanha você.'],
  }[show.card]
  return (
    <section className="iris-home" data-testid="iris-home-card" style={{ background:C.card, border:`1px solid ${C.border}` }}>
      <picture><source media="(max-width:640px)" srcSet={IRIS.face} /><img src={IRIS.show} alt="" /></picture>
      <div className="iris-home__body">
        <h3 style={{ margin:0, color:C.text, fontSize:17 }}>{copy[0]}</h3>
        <p style={text}>{copy[1]}</p>
        {show.card === 'pending' && <ul className="iris-home__steps">
          {show.pending.map(step => <li key={step.id}><button type="button" onClick={() => show.openStep(step)} style={{ border:`1px solid ${C.border}`, background:C.surface, color:C.text }}>{step.label}{step.optional && <small style={{ color:C.textSub }}>opcional</small>}</button></li>)}
        </ul>}
      </div>
      <div className="iris-home__actions">
        {show.card === 'invite' && <><button type="button" style={primary} onClick={show.start}>Assistir</button><button type="button" style={quiet} onClick={show.dismissInvite}>Agora não</button></>}
        {show.card === 'resume' && <><button type="button" style={primary} onClick={show.resume}>Continuar</button><button type="button" style={quiet} onClick={show.skip}>Encerrar</button></>}
        {show.card === 'pending' && <button type="button" style={quiet} onClick={show.hidePending}>Ocultar</button>}
      </div>
    </section>
  )
}

export function IrisReplay({ show }) {
  if (!show.canReplay) return null
  return (
    <div className="iris-replay" style={{ borderTop:`1px solid ${C.border}`, color:C.textSub }}>
      <span>Quer rever a apresentação da plataforma?</span>
      <button type="button" onClick={show.start} style={{ border:`1px solid ${C.border}`, background:C.surface, color:C.text }}>Rever apresentação</button>
    </div>
  )
}
