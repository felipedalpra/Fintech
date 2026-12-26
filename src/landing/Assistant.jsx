import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IrisBird } from './IrisBird.jsx'
import { useInView } from './useInView.js'

const QUESTIONS = [
  { ask:'Qual foi a margem da última mamoplastia?', answer:'A mamoplastia da Camila R., em 18/12, deixou R$ 12.200 de margem: 67,8% dos R$ 18.000 da cirurgia. A prótese foi o maior custo.', view:'margin' },
  { ask:'Quem ainda precisa pagar este mês?', answer:'Três pacientes têm pagamentos até o fim de dezembro, somando R$\u00a031.000.', view:'due' },
  { ask:'Marque a avaliação da Aline na terça às 15h', answer:'O horário está livre. Preparei o agendamento; confira antes de eu gravar.', view:'confirm' },
]

function Margin() {
  return <div className="lp-ai__margin"><div><i style={{ '--w':'67.8%' }}>Margem</i><i style={{ '--w':'19.4%' }}>Prótese</i><i style={{ '--w':'12.8%' }} /></div><p><span>Margem R$ 12.200</span><span>Prótese R$ 3.500</span><span>Outros R$ 2.300</span></p></div>
}

function Due() {
  return <ul className="lp-ai__due">{[['Beatriz N.', '22/12', 'R$ 8.000'], ['Camila R.', '26/12', 'R$ 18.000'], ['Patrícia V.', '28/12', 'R$ 5.000']].map(([name, date, value]) => <li key={name}><strong>{name}</strong><span>{date}</span><b>{value}</b></li>)}</ul>
}

function Confirm({ onDone }) {
  const [done, setDone] = useState(false)
  return (
    <div className="lp-ai__confirm">
      <div><strong>Avaliação de Aline F.</strong><span>Terça, 29/12, 15h às 16h</span></div>
      <button type="button" disabled={done} onClick={() => { setDone(true); onDone() }}>{done ? 'Agendado' : 'Confirmar'}</button>
    </div>
  )
}
const VIEWS = { margin:Margin, due:Due, confirm:Confirm }

const STATUS = { pick:'Lendo a pergunta', think:'Consultando a clínica', speak:'Respondendo' }
const BEAK = { x:0.973, y:0.164 } // ponta do bico no desenho, em frações do tamanho
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Leva a Íris até a pergunta escolhida e depois ao trecho da resposta que ela mostra. */
function useFlight(phase, index) {
  const stage = useRef(null)
  const bird = useRef(null)
  const [place, setPlace] = useState({ x:-420, y:60, flip:false })
  useLayoutEffect(() => {
    const move = () => {
      const area = stage.current, size = bird.current?.offsetWidth
      if (!area || !size || phase === 'away') return
      const base = area.getBoundingClientRect()
      const box = selector => { const rect = area.querySelector(selector)?.getBoundingClientRect(); return rect && { left:rect.left - base.left, right:rect.right - base.left, top:rect.top - base.top, height:rect.height } }
      const chat = box('.lp-ai__window')
      if (window.innerWidth <= 980) {
        // Sem coluna livre no celular, ela passeia pela borda de cima da conversa.
        const step = { pick:0, think:0.25, speak:0.6, point:1, cheer:1 }[phase]
        setPlace({ x:step * (base.width - size), y:chat.top - size * 0.86, flip:false })
        return
      }
      if (phase === 'pick') {
        const button = box('[aria-pressed="true"]')
        setPlace({ x:button.right - (1 - BEAK.x) * size + 4, y:button.top + button.height / 2 - BEAK.y * size, flip:true })
        return
      }
      const target = (phase === 'point' || phase === 'cheer') && box('[data-iris-target]')
      const text = box('.lp-ai__answer')
      setPlace({ x:chat.left + 16 - BEAK.x * size, y:(target ? target.top + target.height / 2 : text ? text.top + 16 : chat.top + 60) - BEAK.y * size, flip:false })
    }
    move()
    window.addEventListener('resize', move)
    return () => window.removeEventListener('resize', move)
  }, [phase, index])
  return { stage, bird, place }
}

export function Assistant() {
  const [ref, inView] = useInView()
  const [liveRef, live] = useInView({ threshold:0, once:false })
  const [index, setIndex] = useState(0)
  const [phase, setPhase] = useState('away')
  const [typed, setTyped] = useState(0)
  const { stage, bird, place } = useFlight(phase, index)
  const current = QUESTIONS[index]
  const finished = typed >= current.answer.length
  const View = VIEWS[current.view]

  useEffect(() => {
    if (!inView) return undefined
    if (still()) { setTyped(current.answer.length); setPhase('point'); return undefined }
    let interval
    setTyped(0); setPhase('pick')
    const timers = [
      setTimeout(() => setPhase('think'), 1150),
      setTimeout(() => {
        setPhase('speak')
        interval = setInterval(() => setTyped(value => Math.min(value + 2, current.answer.length)), 22)
      }, 2350),
    ]
    return () => { timers.forEach(clearTimeout); clearInterval(interval) }
  }, [index, inView, current.answer])

  useEffect(() => { if (finished) setPhase('point') }, [finished])
  useEffect(() => {
    if (phase !== 'cheer') return undefined
    const timer = setTimeout(() => setPhase('point'), 2200)
    return () => clearTimeout(timer)
  }, [phase])

  // Os olhos acompanham o ponteiro.
  const look = event => {
    const svg = bird.current
    if (!svg || event.pointerType !== 'mouse') return
    const box = svg.getBoundingClientRect()
    const angle = Math.atan2(event.clientY - box.top - box.height * 0.3, event.clientX - box.left - box.width * 0.5)
    svg.style.setProperty('--look-x', `${(Math.cos(angle) * (place.flip ? -1 : 1) * 7).toFixed(1)}px`)
    svg.style.setProperty('--look-y', `${(Math.sin(angle) * 6).toFixed(1)}px`)
  }

  return (
    <section id="assistente" className="lp-section lp-ai" ref={ref} onPointerMove={look}>
      <div className="lp-wrap" ref={liveRef}>
        <div className="lp-ai__layout" ref={stage}>
          <div>
            <h2>Conheça a Íris</h2>
            <p>A assistente da SurgiMetrics consulta os dados da clínica, responde em português e prepara agendamentos, tarefas e lançamentos. Nada é gravado sem a sua confirmação.</p>
            <p className="lp-ai__hint" id="lp-ai-hint">Escolha uma pergunta e veja a Íris responder:</p>
            <div className="lp-ai__questions" role="group" aria-labelledby="lp-ai-hint">
              {QUESTIONS.map((item, position) => <button key={item.ask} type="button" aria-pressed={position === index} onClick={() => { if (position !== index) { setTyped(0); setPhase('pick'); setIndex(position) } }}>{item.ask}</button>)}
            </div>
          </div>
          <div className="lp-ai__window">
            <header><img src="/assets/iris/rosto.svg" alt="" width="44" height="44" /><p><strong>Íris</strong><span aria-hidden="true">{STATUS[phase] || 'Assistente da sua clínica'}</span></p></header>
            <div className="lp-ai__chat" key={index}>
              {phase !== 'away' && phase !== 'pick' && <>
                <p className="lp-ai__ask">{current.ask}</p>
                <div className="lp-ai__answer">
                  {typed === 0 && <span className="lp-ai__dots" aria-hidden="true"><i /><i /><i /></span>}
                  <p><span className="lp-sr">{current.answer}</span><span aria-hidden="true">{current.answer.slice(0, typed)}</span></p>
                  {finished && <div data-iris-target><View onDone={() => setPhase('cheer')} /></div>}
                </div>
              </>}
            </div>
          </div>
          <div className={`lp-iris is-${phase}${live ? '' : ' is-paused'}`} ref={bird} style={{ transform:`translateX(${place.x}px)` }} aria-hidden="true">
            <div className="lp-iris__rise" style={{ transform:`translateY(${place.y}px)` }}><div className="lp-iris__hover"><div className="lp-iris__turn" style={{ transform:`scaleX(${place.flip ? -1 : 1})` }}><IrisBird /></div></div></div>
          </div>
        </div>
      </div>
    </section>
  )
}
