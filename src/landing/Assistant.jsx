import { useEffect, useState } from 'react'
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

function Confirm() {
  const [done, setDone] = useState(false)
  return (
    <div className="lp-ai__confirm">
      <div><strong>Avaliação de Aline F.</strong><span>Terça, 29/12, 15h às 16h</span></div>
      <button type="button" disabled={done} onClick={() => setDone(true)}>{done ? 'Agendado' : 'Confirmar'}</button>
    </div>
  )
}
const VIEWS = { margin:Margin, due:Due, confirm:Confirm }

export function Assistant() {
  const [ref, inView] = useInView()
  const [index, setIndex] = useState(0)
  const [typed, setTyped] = useState(0)
  const current = QUESTIONS[index]
  const finished = typed >= current.answer.length
  const View = VIEWS[current.view]

  useEffect(() => {
    if (!inView) return undefined
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setTyped(current.answer.length); return undefined }
    setTyped(0)
    let interval
    const wait = setTimeout(() => {
      interval = setInterval(() => setTyped(value => { if (value + 2 >= current.answer.length) clearInterval(interval); return value + 2 }), 22)
    }, 650)
    return () => { clearTimeout(wait); clearInterval(interval) }
  }, [index, inView, current.answer])

  return (
    <section id="assistente" className="lp-section lp-ai" ref={ref}>
      <div className="lp-wrap lp-ai__layout">
        <div>
          <h2>Pergunte à sua clínica</h2>
          <p>O assistente consulta os dados da clínica, responde em português e prepara agendamentos, tarefas e lançamentos. Nada é gravado sem a sua confirmação.</p>
          <div className="lp-ai__questions" role="group" aria-label="Perguntas de exemplo">
            {QUESTIONS.map((item, position) => <button key={item.ask} type="button" aria-pressed={position === index} onClick={() => { if (position !== index) { setTyped(0); setIndex(position) } }}>{item.ask}</button>)}
          </div>
        </div>
        <div className="lp-ai__window">
          <header><img src="/assets/brand/surgimetrics-simbolo-lima.svg" alt="" /><strong>Assistente</strong></header>
          <div className="lp-ai__chat" key={index}>
            <p className="lp-ai__ask">{current.ask}</p>
            <div className="lp-ai__answer">
              {typed === 0 && <span className="lp-ai__dots" aria-hidden="true"><i /><i /><i /></span>}
              <p><span className="lp-sr">{current.answer}</span><span aria-hidden="true">{current.answer.slice(0, typed)}</span></p>
              {finished && <View />}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
