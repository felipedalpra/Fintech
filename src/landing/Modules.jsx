import { useRef, useState } from 'react'
import { BrandIcon } from './BrandIcon.jsx'
import { RecordPanel } from './JourneyPanels.jsx'

const MODULES = [
  { id:'relacionamento', icon:'relacionamento', name:'Relacionamento', text:'Do anúncio ao retorno, sem perder ninguém no caminho.', image:'desktop-conversas', alt:'Conversas do WhatsApp com a ficha da paciente ao lado',
    items:['CRM com funil, tabela e agenda', 'WhatsApp da equipe em uma caixa só', 'Lembretes e mensagens automáticas', 'Tarefas e follow-ups', 'Acompanhamento de pós-operatório', 'Resultado dos anúncios do Meta'] },
  { id:'atendimentos', icon:'agenda', name:'Atendimentos', text:'A semana da clínica em uma tela, em qualquer cidade.', image:'desktop-agenda', alt:'Agenda semanal com consultas e cirurgias',
    items:['Agenda por mês, semana e dia', 'Consultas, cirurgias e procedimentos', 'Sincronização com o Google Agenda', 'Aviso de conflito de horário', 'Cidade, hospital e cirurgião', 'Listas exportadas para Excel'] },
  { id:'clinico', icon:'prontuario', name:'Clínico', text:'O histórico inteiro da paciente antes de ela entrar na sala.',
    items:['Prontuário com linha do tempo', 'Anamnese enviada por link', 'Termos de consentimento', 'Receitas e pedidos de exame', 'Fotos e documentos', 'Modelos e protocolos por procedimento'] },
  { id:'financeiro', icon:'financeiro', name:'Financeiro', text:'O caixa de hoje, o resultado do mês e a margem de cada cirurgia.', image:'desktop-hoje', alt:'Resumo do mês com lucro, faturamento, caixa e margem por cirurgia',
    items:['DRE, fluxo de caixa e balanço', 'Contas a pagar e a receber', 'Conciliação com o extrato do banco', 'Importação de planilhas', 'Metas, recorrências e produtos', 'Documentos fiscais e relatórios'] },
]

export function Modules() {
  const [active, setActive] = useState(0)
  const tabs = useRef([])
  const current = MODULES[active]
  const onKeyDown = event => {
    const step = { ArrowRight:1, ArrowDown:1, ArrowLeft:-1, ArrowUp:-1 }[event.key]
    if (!step) return
    event.preventDefault()
    const next = (active + step + MODULES.length) % MODULES.length
    setActive(next); tabs.current[next]?.focus()
  }
  return (
    <section id="recursos" className="lp-section lp-modules">
      <div className="lp-wrap">
        <div className="lp-heading">
          <h2>A clínica inteira em um sistema</h2>
          <p>Quatro áreas que conversam entre si e substituem os programas separados.</p>
        </div>
        <div className="lp-modules__tabs" role="tablist" aria-label="Áreas do SurgiMetrics" onKeyDown={onKeyDown}>
          {MODULES.map((item, index) => (
            <button key={item.id} ref={node => { tabs.current[index] = node }} id={`tab-${item.id}`} type="button" role="tab" aria-selected={index === active} aria-controls="lp-module" tabIndex={index === active ? 0 : -1} onClick={() => setActive(index)}>
              <BrandIcon name={item.icon} />{item.name}
            </button>
          ))}
        </div>
        <div id="lp-module" className="lp-modules__panel" role="tabpanel" aria-labelledby={`tab-${current.id}`} key={current.id}>
          <div className="lp-modules__copy">
            <h3>{current.text}</h3>
            <ul>{current.items.map((item, index) => <li key={item} style={{ '--d':`${index * .05}s` }}>{item}</li>)}</ul>
          </div>
          <div className="lp-modules__view">
            {current.image ? <img src={`/assets/brand/telas/${current.image}.jpg`} alt={current.alt} width="1920" height="1200" /> : <div className="is-live lp-modules__record" aria-hidden="true"><RecordPanel /></div>}
          </div>
        </div>
        <p className="lp-note">Telas ilustrativas, com pacientes e valores fictícios.</p>
      </div>
    </section>
  )
}
