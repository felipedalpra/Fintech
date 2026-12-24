import { useState } from 'react'

const AREAS = ['Agenda, CRM e WhatsApp', 'Valor do procedimento', 'Prontuário', 'DRE, caixa e metas', 'Equipe e permissões']
const ROLES = [
  { name:'Cirurgião', text:'Vê a clínica inteira e define quem acessa o quê.', access:['Liberado', 'Liberado', 'Liberado', 'Liberado', 'Liberado'] },
  { name:'Gestão', text:'Cuida da operação e do dinheiro.', access:['Liberado', 'Liberado', 'Por pessoa', 'Liberado', 'Fechado'] },
  { name:'Recepção', text:'Atende, agenda e lança valores sem ver o resultado da clínica.', access:['Liberado', 'Liberado', 'Por pessoa', 'Fechado', 'Fechado'] },
]

export function TeamAccess() {
  const [active, setActive] = useState(2)
  const role = ROLES[active]
  return (
    <section className="lp-section lp-team">
      <div className="lp-wrap lp-team__layout">
        <figure><img src="/assets/brand/fotos/foto-recepcao.jpg" alt="Recepção de uma clínica com a equipe trabalhando" loading="lazy" width="2000" height="1125" /></figure>
        <div>
          <h2>Cada pessoa vê o que precisa</h2>
          <p>Escolha um perfil para ver o que ele acessa.</p>
          <div className="lp-team__roles" role="group" aria-label="Perfil da equipe">{ROLES.map((item, index) => <button key={item.name} type="button" aria-pressed={index === active} onClick={() => setActive(index)}>{item.name}</button>)}</div>
          <p className="lp-team__text" aria-live="polite">{role.text}</p>
          <ul>{AREAS.map((area, index) => <li key={area} data-access={role.access[index]}><span>{area}</span><b>{role.access[index]}</b></li>)}</ul>
          <small>Registros do prontuário não são apagados, só arquivados, e cada abertura de ficha fica registrada.</small>
        </div>
      </div>
    </section>
  )
}
