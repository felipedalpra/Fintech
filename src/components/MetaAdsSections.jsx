import { useMemo, useState } from 'react'
import { adInteractions, adsSeries, audienceView } from '../lib/adsResults.js'
import { compareMetric } from '../lib/metaComparison.js'
import { fmtBRL, fmtInt, fmtPct } from '../lib/metaMetrics.js'

export const brDate = iso => String(iso).slice(0, 10).split('-').reverse().join('/')
const shortDate = iso => brDate(iso).slice(0, 5)
const percent = share => `${Math.round(share * 100)}%`
const plural = (n, one, many) => `${fmtInt(n)} ${n === 1 ? one : many}`

// A cor segue se a mudança foi boa, não se o número subiu: em custo, cair é bom.
function Change({ metric, now, before, suffix = '' }) {
  const { pct, direction, good } = compareMetric(metric, now, before)
  if (pct == null || direction === 'flat') return null
  const label = `${Math.abs(pct) >= 10 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1).replace('.', ',')}% ${pct > 0 ? 'a mais' : 'a menos'}${suffix}`
  return <span className={`ads-change ${good === null || metric === 'spend' ? '' : good ? 'is-good' : 'is-bad'}`}>{label}</span>
}

export function AdsHero({ totals, previous, reach, since, until }) {
  const figures = [
    { label:'Investimento', value:fmtBRL(totals.spend), metric:'spend' },
    { label:'Custo por contato', value:fmtBRL(totals.costPerContact), metric:'costPerContact' },
    { label:'Conversas iniciadas', value:fmtInt(totals.conversations), metric:'conversations' },
    { label:'Cadastros', value:fmtInt(totals.leads), metric:'leads' },
  ]
  return (
    <section className="ads-hero" data-testid="ads-hero">
      <h2>{totals.contacts > 0
        ? <><b>{fmtInt(totals.contacts)}</b> {totals.contacts === 1 ? 'contato veio' : 'contatos vieram'} dos anúncios</>
        : <>Nenhum contato registrado nos anúncios</>}</h2>
      <p>{brDate(since)} a {brDate(until)}{reach?.reach > 0 && <>, com {fmtInt(reach.reach)} pessoas alcançadas</>}. {previous && <Change metric="contacts" now={totals.contacts} before={previous.contacts} suffix=" que no período anterior" />}</p>
      <dl>{figures.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd>{previous && <dd><Change metric={item.metric} now={totals[item.metric]} before={previous[item.metric]} /></dd>}</div>)}</dl>
      {previous && <small>Comparação com o período anterior de mesma duração.</small>}
    </section>
  )
}

// Sem quebra entre "R$" e o número no meio da frase.
const money = value => fmtBRL(value).replace(' ', '\u00a0')

function findingText(item) {
  const name = <strong>{item.name}</strong>
  if (item.kind === 'sem_resultado') return <>{name} investiu {money(item.value)} e não registrou nenhum contato.</>
  if (item.kind === 'custo_subindo') return <>O contato de {name} ficou {Math.round(item.pct)}% mais caro e agora custa {money(item.value)}.</>
  if (item.kind === 'melhor_custo') return item.only
    ? <>{name} trouxe {plural(item.contacts, 'contato', 'contatos')}, a {money(item.value)} cada.</>
    : <>{name} tem o contato mais barato: {money(item.value)}, com {plural(item.contacts, 'contato', 'contatos')}.</>
  return <>{name} é a que mais recebe cliques: {Number(item.value).toFixed(1).replace('.', ',')} a cada 100 exibições.</>
}

export function AdsIris({ findings, since, until }) {
  const range = `de ${brDate(since)} a ${brDate(until)}`
  const questions = [
    ['Onde vale investir mais?', `Nos anúncios do Meta ${range}, onde vale investir mais?`],
    ['O que devo pausar ou ajustar?', `Nos anúncios do Meta ${range}, o que devo pausar ou ajustar?`],
    ['O que mudou no período?', `O que mudou nos anúncios do Meta ${range} em relação ao período anterior?`],
  ]
  const ask = question => window.dispatchEvent(new CustomEvent('surgimetrics:open-copilot', { detail:{ question } }))
  return (
    <section className="ads-iris">
      <header><img src="/assets/iris/rosto.svg" alt="" /><h2>O que a Íris notou</h2></header>
      {findings.length
        ? <ul data-testid="rule-findings">{findings.slice(0, 3).map(item => <li key={`${item.kind}-${item.ref_id}`} className={item.tone === 'bad' ? 'is-bad' : 'is-good'}>{findingText(item)}</li>)}</ul>
        : <p>Ainda há pouco dado para apontar um destaque neste período.</p>}
      <h3>Pergunte à Íris</h3>
      <div className="ads-questions">{questions.map(([label, question]) => <button key={label} type="button" onClick={() => ask(question)}>{label}</button>)}</div>
    </section>
  )
}

const DAILY = [
  { key:'contacts', label:'Contatos', format:fmtInt },
  { key:'spend', label:'Investimento', format:fmtBRL },
  { key:'costPerContact', label:'Custo por contato', format:fmtBRL },
  { key:'clicks', label:'Cliques', format:fmtInt },
]

export function AdsDaily({ insights, since, until }) {
  const [metricKey, setMetricKey] = useState('contacts')
  const [active, setActive] = useState(null)
  const metric = DAILY.find(item => item.key === metricKey)
  const { unit, points } = useMemo(() => adsSeries(insights, since, until), [insights, since, until])
  const max = Math.max(0, ...points.map(point => point[metricKey] || 0))
  const pointLabel = point => (unit === 'week' ? `${shortDate(point.date)} a ${shortDate(point.end)}` : brDate(point.date))
  const best = points.reduce((top, point) => ((point[metricKey] || 0) > (top?.[metricKey] || 0) ? point : top), null)
  const shown = active == null ? null : points[active]
  const ticks = [0, .25, .5, .75, 1].map(step => points[Math.round((points.length - 1) * step)]).filter((point, index, list) => point && list.indexOf(point) === index)
  return (
    <section className="ads-card ads-daily" data-testid="chart-daily">
      <header>
        <h2>{unit === 'week' ? 'Semana a semana' : 'Dia a dia'}</h2>
        <div className="ads-segment" role="group" aria-label="Número do gráfico">{DAILY.map(item => <button key={item.key} type="button" aria-pressed={item.key === metricKey} data-testid={`chart-${item.key}`} onClick={() => { setMetricKey(item.key); setActive(null) }}>{item.label}</button>)}</div>
      </header>
      {max <= 0 ? <p className="ads-none">{metricKey === 'costPerContact' ? 'Sem contatos no período, não há custo por contato para mostrar.' : `Nenhum registro de ${metric.label.toLowerCase()} neste período.`}</p> : <>
        <p className="ads-reading" aria-live="polite">{shown
          ? <><strong>{metric.format(shown[metricKey])}</strong> {pointLabel(shown)}</>
          : <><strong>{metric.format(best[metricKey])}</strong> no maior registro, {pointLabel(best)}</>}</p>
        <div className="ads-plot">
          <span>{metric.format(max)}</span>
          <div className="ads-bars" role="group" aria-label={`${metric.label} por ${unit === 'week' ? 'semana' : 'dia'}`} style={{ gap:points.length > 45 ? 1 : 3 }} onMouseLeave={() => setActive(null)}>
            {points.map((point, index) => {
              const value = point[metricKey] || 0
              return <button key={point.date} type="button" tabIndex={value > 0 ? 0 : -1} aria-label={`${pointLabel(point)}: ${metric.format(point[metricKey])}`} className={active === index ? 'is-active' : ''} onMouseEnter={() => setActive(index)} onFocus={() => setActive(index)} onClick={() => setActive(index)}><i style={{ height:value > 0 ? `${Math.max(2, value / max * 100)}%` : 0 }} /></button>
            })}
          </div>
        </div>
        <div className="ads-axis" aria-hidden="true">{ticks.map(point => <span key={point.date}>{shortDate(point.date)}</span>)}</div>
      </>}
    </section>
  )
}

export function AdsJourney({ totals, reach, journey }) {
  const contactRate = totals.clicks > 0 && totals.contacts > 0 ? totals.contacts / totals.clicks : null
  return (
    <section className="ads-card" data-testid="ads-journey">
      <header><h2>Do anúncio à clínica</h2></header>
      <ol className="ads-steps">
        <li><b>{reach ? fmtInt(reach.reach) : '—'}</b><div>pessoas viram<small>{reach?.frequency > 0 ? `${Number(reach.frequency).toFixed(1).replace('.', ',')} vezes cada, em média` : 'A Meta só informa o alcance nos períodos prontos'}</small></div></li>
        <li><b>{fmtInt(totals.clicks)}</b><div>cliques<small>{fmtPct(totals.ctr)} das exibições</small></div></li>
        <li><b>{fmtInt(totals.contacts)}</b><div>contatos<small>{contactRate == null ? 'Conversas e cadastros' : `${(contactRate * 100).toFixed(1).replace('.', ',')} a cada 100 cliques`}</small></div></li>
      </ol>
      <h3>Cadastros de formulário no CRM</h3>
      {!journey ? <p className="ads-none">Conferindo o CRM…</p>
        : journey.error ? <p className="ads-none">Não foi possível consultar o CRM agora.</p>
          : journey.leads === 0 ? <p>Nenhum cadastro do Meta chegou ao CRM neste período.</p>
            : <dl className="ads-crm">
              <div><dt>Chegaram</dt><dd>{fmtInt(journey.leads)}</dd></div>
              <div><dt>Tiveram resposta</dt><dd>{fmtInt(journey.answered)}</dd></div>
              <div><dt>Consultaram</dt><dd>{fmtInt(journey.consulted)}</dd></div>
              <div><dt>Operaram ou têm data</dt><dd>{fmtInt(journey.operated + journey.booked)}</dd></div>
            </dl>}
      {totals.conversations > 0 && <p className="ads-foot">Quem chama pelo WhatsApp entra no CRM, mas sem o nome do anúncio, porque essa informação não chega na mensagem.</p>}
    </section>
  )
}

function Ranking({ title, rows, empty }) {
  return <div className="ads-ranking"><h3>{title}</h3>
    {rows?.length ? <ul>{rows.slice(0, 5).map(row => <li key={row.name}><span>{row.name}</span><b>{percent(row.share)}</b><i><em style={{ width:percent(row.share) }} /></i></li>)}</ul> : <p>{empty}</p>}
  </div>
}

export function AdsAudience({ audience, connected }) {
  const view = useMemo(() => audienceView(audience || {}), [audience])
  const max = Math.max(1, ...(view.ages || []).map(row => row.value))
  const allFailed = audience && (audience.error || (!audience.age && !audience.platform && !audience.region))
  return (
    <section className="ads-card" data-testid="ads-audience">
      <header><h2>Quem responde aos anúncios</h2>{audience && !allFailed && <span>por {view.metric === 'contacts' ? 'contatos' : 'cliques'}</span>}</header>
      {!connected ? <p className="ads-none">Conecte o Meta para ver idade, gênero e estado.</p>
        : !audience ? <p className="ads-none" role="status">Buscando no Meta…</p>
          : allFailed ? <p className="ads-none">A Meta não respondeu agora. Os outros números da página não foram afetados.</p> : <>
            {view.ages?.length ? <>
              <div className="ads-legend"><span className="is-women">Mulheres</span><span className="is-men">Homens</span>{view.ages.some(row => row.other > 0) && <span className="is-other">Não informado</span>}</div>
              <ul className="ads-ages">{view.ages.map(row => <li key={row.age}><span>{row.name}</span>
                <i role="img" aria-label={`${fmtInt(row.women)} mulheres, ${fmtInt(row.men)} homens`}>{['women', 'men', 'other'].map(key => row[key] > 0 && <em key={key} className={`is-${key}`} style={{ width:`${row[key] / max * 100}%` }} />)}</i>
                <b>{fmtInt(row.value)}</b></li>)}</ul>
            </> : <p className="ads-none">A Meta não detalhou idade e gênero neste período.</p>}
            <div className="ads-rankings">
              <Ranking title="Onde apareceram" rows={view.platforms} empty="Sem detalhe da Meta." />
              <Ranking title="Estado" rows={view.regions} empty="Sem detalhe da Meta." />
            </div>
          </>}
    </section>
  )
}

export function AdsInteractions({ insights }) {
  const rows = useMemo(() => adInteractions(insights), [insights])
  const max = rows[0]?.value || 1
  return (
    <section className="ads-card" data-testid="ads-interactions">
      <header><h2>O que as pessoas fizeram</h2></header>
      {rows.length ? <ul className="ads-actions">{rows.map(row => <li key={row.type}><span>{row.label}</span><b>{fmtInt(row.value)}</b><i><em style={{ width:`${row.value / max * 100}%` }} /></i></li>)}</ul>
        : <p className="ads-none">A Meta não informou interações neste período.</p>}
    </section>
  )
}

export function AdsGlossary() {
  return (
    <details className="ads-glossary">
      <summary>O que significa cada número</summary>
      <dl>
        <div><dt>Contato</dt><dd>Conversa iniciada pelo anúncio (WhatsApp, Instagram ou Messenger) ou cadastro em formulário.</dd></div>
        <div><dt>Custo por contato</dt><dd>Investimento dividido pelos contatos. Inclui campanhas com outros objetivos, como tráfego.</dd></div>
        <div><dt>Alcance</dt><dd>Pessoas diferentes que viram o anúncio. A mesma pessoa conta uma vez.</dd></div>
        <div><dt>Exibições</dt><dd>Quantas vezes o anúncio apareceu, contando repetições.</dd></div>
        <div><dt>Taxa de cliques</dt><dd>De cada 100 exibições, quantas receberam clique. Nos relatórios do Meta aparece como CTR.</dd></div>
        <div><dt>Custo por clique e por mil</dt><dd>Quanto custou cada clique (CPC) e cada mil exibições (CPM).</dd></div>
      </dl>
      <p>Os números vêm do Meta e não são somados ao financeiro da clínica.</p>
    </details>
  )
}
