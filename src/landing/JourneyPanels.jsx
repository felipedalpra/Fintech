import { BrandIcon } from './BrandIcon.jsx'

const delay = value => ({ '--d':`${value}s` })
const Mark = () => <img src="/assets/brand/surgimetrics-simbolo-verde.svg" alt="" />

export function ChatPanel() {
  return (
    <div className="jp jp-chat">
      <header><i>AF</i><div><strong>Aline F.</strong><small>WhatsApp da clínica</small></div></header>
      <div className="jp-chat__log">
        <p className="in" style={delay(.1)}>Oi, boa tarde! Vi o perfil de vocês no Instagram.</p>
        <p className="in" style={delay(.5)}>Queria saber sobre a mamoplastia de aumento.</p>
        <p className="out" style={delay(1.1)}>Oi, Aline! O valor é definido na avaliação. Terça às 15h funciona?</p>
        <p className="in" style={delay(1.7)}>Terça às 15h fica ótimo!</p>
      </div>
      <footer style={delay(2.3)}><Mark /><span>Sugestão: mover para <b>Consulta agendada</b></span><em>Aceitar</em></footer>
    </div>
  )
}

export function FunnelPanel() {
  const columns = [['Primeiro contato', ['Gabriela P.', 'Helena C.']], ['Consulta agendada', ['Débora S.']], ['Orçamento enviado', ['Bruna T.', 'Carla V.']]]
  return (
    <div className="jp jp-funnel">
      <header><strong>Funil de pacientes</strong><small>6 em andamento</small></header>
      <div className="jp-funnel__board">
        {columns.map(([title, people]) => (
          <div key={title}><h4>{title}</h4>{people.map(name => <span key={name}>{name}<small>Avaliação</small></span>)}</div>
        ))}
        <span className="jp-funnel__moving">Aline F.<small>Mamoplastia de aumento</small></span>
      </div>
      <footer style={delay(1.5)}><BrandIcon name="tarefas" /><span>Tarefa criada: confirmar a consulta na véspera</span></footer>
    </div>
  )
}

export function CalendarPanel() {
  const days = ['Seg 28', 'Ter 29', 'Qua 30', 'Qui 31']
  return (
    <div className="jp jp-calendar">
      <header><strong>Agenda</strong><small>28 a 31 de dezembro</small></header>
      <div className="jp-calendar__week">
        <div className="jp-calendar__hours">{['13h', '14h', '15h', '16h', '17h'].map(hour => <small key={hour}>{hour}</small>)}</div>
        {days.map(day => <div key={day} className={day.startsWith('Ter') ? 'is-day' : ''}><h4>{day}</h4></div>)}
        <span className="jp-event" style={{ '--col':0, '--row':0, '--span':1 }}>Retorno<small>Juliana M.</small></span>
        <span className="jp-event" style={{ '--col':2, '--row':1, '--span':2 }}>Cirurgia<small>Beatriz N.</small></span>
        <span className="jp-event is-new" style={{ '--col':1, '--row':2, '--span':1, ...delay(.4) }}>Avaliação<small>Aline F.</small></span>
      </div>
      <footer style={delay(1.3)}><BrandIcon name="whatsapp" /><span>Lembrete enviado para Aline</span><em>Confirmada</em></footer>
    </div>
  )
}

export function RecordPanel() {
  const items = [
    ['relacionamento', 'Anamnese respondida pelo link', 'Alergia a dipirona registrada na ficha'],
    ['documentos', 'Termo de consentimento aceito', 'Versão e data guardadas'],
    ['prontuario', 'Evolução da consulta', 'Autor e horário no registro'],
    ['agenda', 'Pedido de exames pré-operatórios', 'PDF com o timbre da clínica'],
  ]
  return (
    <div className="jp jp-record">
      <header><i>AF</i><div><strong>Aline F.</strong><small>Prontuário</small></div><em>1 alerta</em></header>
      <ol>{items.map(([icon, title, text], index) => <li key={title} style={delay(.2 + index * .35)}><b><BrandIcon name={icon} /></b><div><strong>{title}</strong><small>{text}</small></div></li>)}</ol>
    </div>
  )
}

export function SurgeryPanel() {
  const costs = [['Prótese de silicone', 'R$ 3.500', 60], ['Materiais cirúrgicos', 'R$ 1.500', 26], ['Instrumentadora', 'R$ 800', 14]]
  return (
    <div className="jp jp-surgery">
      <div className="jp-surgery__hero"><span>Margem desta cirurgia</span><strong>R$ 12.200</strong><em>67,8% do valor recebido</em></div>
      <div className="jp-surgery__costs">
        <p><span>Recebido pela clínica</span><b>R$ 18.000</b></p>
        {costs.map(([name, value, size], index) => <p key={name} style={delay(.3 + index * .2)}><span>{name}</span><i style={{ '--w':`${size}%` }} /><b>{value}</b></p>)}
      </div>
    </div>
  )
}

export function ResultPanel() {
  const bars = [['Receita', 79, 0, '79.000', 'is-in'], ['Impostos', 4.74, 74.26, '4.740'], ['Cirurgias', 17.1, 57.16, '17.100'], ['Fixas', 12.4, 44.76, '12.400'], ['Resultado', 44.76, 0, '44.760', 'is-result']]
  return (
    <div className="jp jp-result">
      <header><div><strong>DRE de dezembro</strong><small>O que sobrou depois de tudo</small></div><em>56,7% da receita</em></header>
      <div className="jp-result__chart">
        {bars.map(([name, size, base, value, tone = ''], index) => (
          <div key={name}><div><span className={tone} style={{ '--h':`${size / 79 * 100}%`, '--b':`${base / 79 * 100}%`, ...delay(.15 + index * .22) }}><b>{value}</b></span></div><small>{name}</small></div>
        ))}
      </div>
    </div>
  )
}
