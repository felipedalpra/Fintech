import { useState } from 'react'

const money = value => value.toLocaleString('pt-BR', { style:'currency', currency:'BRL', maximumFractionDigits:0 })
const FIELDS = [
  { id:'received', label:'Valor recebido pela clínica', min:5000, max:50000, step:500 },
  { id:'prosthesis', label:'Prótese', min:0, max:12000, step:100 },
  { id:'materials', label:'Malhas e materiais', min:0, max:8000, step:100 },
  { id:'team', label:'Instrumentação e outros custos', min:0, max:8000, step:100 },
]

export function MarginSimulator() {
  const [values, setValues] = useState({ received:18000, prosthesis:3500, materials:1500, team:800 })
  const costs = values.prosthesis + values.materials + values.team
  const margin = values.received - costs
  const percent = margin / values.received * 100
  const width = value => `${Math.max(0, Math.min(100, value / Math.max(values.received, costs) * 100))}%`

  return (
    <section id="simulador" className="lp-section lp-sim">
      <div className="lp-wrap">
        <div className="lp-heading">
          <h2>Quanto sobra de cada cirurgia?</h2>
          <p>Ajuste as réguas com os números de uma cirurgia sua. No SurgiMetrics essa conta aparece em todas elas.</p>
        </div>
        <div className="lp-sim__layout">
          <div className="lp-sim__fields">
            {FIELDS.map(({ id, label, ...range }) => (
              <label key={id} className="lp-ruler" style={{ '--at':`${(values[id] - range.min) / (range.max - range.min) * 100}%` }}>
                <span>{label}</span><output>{money(values[id])}</output>
                <input type="range" {...range} value={values[id]} aria-valuetext={money(values[id])} onChange={event => setValues(current => ({ ...current, [id]:Number(event.target.value) }))} />
              </label>
            ))}
          </div>
          <div className={`lp-sim__result ${margin < 0 ? 'is-negative' : ''}`}>
            <p>Margem desta cirurgia</p>
            <strong aria-live="polite">{money(margin)}</strong>
            <span>{percent.toLocaleString('pt-BR', { maximumFractionDigits:1 })}% do valor recebido</span>
            <div className="lp-sim__bar" aria-hidden="true">
              <i style={{ width:width(Math.max(0, margin)) }} /><i style={{ width:width(values.prosthesis) }} /><i style={{ width:width(values.materials) }} /><i style={{ width:width(values.team) }} />
            </div>
            <ul aria-hidden="true"><li>Margem</li><li>Prótese</li><li>Materiais</li><li>Outros</li></ul>
            <small>Antes de impostos e despesas fixas. O que a paciente paga direto ao hospital e ao anestesista não entra.</small>
          </div>
        </div>
      </div>
    </section>
  )
}
