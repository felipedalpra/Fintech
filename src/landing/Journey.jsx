import { useEffect, useRef, useState } from 'react'
import { CalendarPanel, ChatPanel, FunnelPanel, RecordPanel, ResultPanel, SurgeryPanel } from './JourneyPanels.jsx'
import { useInView } from './useInView.js'

const STEPS = [
  { title:'Ela chama no WhatsApp', text:'A conversa entra na caixa da clínica, com histórico e responsável. A IA lê o contexto e sugere a próxima etapa. Quem decide é a sua equipe.', Panel:ChatPanel },
  { title:'O funil mostra onde ela está', text:'Cada paciente tem etapa, origem e próxima tarefa. Ninguém some entre o primeiro contato e o orçamento.', Panel:FunnelPanel },
  { title:'A avaliação entra na agenda', text:'Consultas e cirurgias no mesmo calendário, com aviso de conflito, Google Agenda e lembrete automático pelo WhatsApp.', Panel:CalendarPanel },
  { title:'A consulta vira prontuário', text:'Anamnese por link, termos, evolução, fotos, receitas e pedidos de exame na mesma ficha.', Panel:RecordPanel },
  { title:'A cirurgia mostra a margem', text:'Prótese, materiais e equipe lançados na própria cirurgia. O que a paciente paga direto ao hospital fica fora da conta.', Panel:SurgeryPanel },
  { title:'E o mês fecha com a conta pronta', text:'O que foi feito na clínica já alimenta contas a receber, fluxo de caixa e DRE. Sem planilha paralela.', Panel:ResultPanel },
]

function InlinePanel({ Panel }) {
  const [ref, inView] = useInView({ threshold:.3 })
  return <div ref={ref} className={`lp-journey__inline ${inView ? 'is-live' : ''}`}><Panel /></div>
}

export function Journey() {
  const [active, setActive] = useState(0)
  const stepsRef = useRef([])
  const railRef = useRef(null)

  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const middle = window.innerHeight * .5
      const boxes = stepsRef.current.map(node => node.getBoundingClientRect())
      const next = boxes.reduce((best, box, index) => (box.top <= middle ? index : best), 0)
      setActive(next)
      const rail = railRef.current?.getBoundingClientRect()
      if (rail) railRef.current.style.setProperty('--progress', Math.max(0, Math.min(1, (middle - rail.top) / rail.height)))
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', onScroll, { passive:true })
    window.addEventListener('resize', onScroll)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll) }
  }, [])

  const Active = STEPS[active].Panel
  return (
    <section id="jornada" className="lp-section lp-journey">
      <div className="lp-wrap">
        <div className="lp-heading">
          <h2>Uma paciente, do primeiro “oi” ao resultado do mês</h2>
          <p>Acompanhe a Aline. Cada etapa aproveita o que a anterior registrou, e ninguém digita a mesma coisa duas vezes.</p>
        </div>
        <div className="lp-journey__body">
          <ol ref={railRef} className="lp-journey__steps">
            {STEPS.map((step, index) => (
              <li key={step.title} ref={node => { stepsRef.current[index] = node }} className={index === active ? 'is-active' : ''}>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
                <InlinePanel Panel={step.Panel} />
              </li>
            ))}
          </ol>
          <div className="lp-journey__stage" aria-hidden="true"><div key={active} className="is-live"><Active /></div></div>
        </div>
      </div>
    </section>
  )
}
