import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { fetchAllRows } from '../lib/fetchAllRows.js'
import { adStatusLabel, groupAds } from '../lib/adsResults.js'
import { fmtBRL, fmtInt, fmtPct } from '../lib/metaMetrics.js'

const LEVELS = [
  { key:'campaign', label:'Campanhas', one:'Campanha' },
  { key:'adset', label:'Conjuntos', one:'Conjunto', table:'meta_adsets', id:'adset_id', columns:'adset_id, campaign_id, name, status' },
  { key:'ad', label:'Anúncios', one:'Anúncio', table:'meta_ads', id:'ad_id', columns:'ad_id, adset_id, campaign_id, name, status, thumbnail_url' },
]
const fmtTimes = value => (value == null ? '—' : Number(value).toFixed(1).replace('.', ','))
const COLUMNS = [
  { key:'spend', label:'Investimento', format:fmtBRL },
  { key:'contacts', label:'Contatos', format:fmtInt },
  { key:'costPerContact', label:'Custo por contato', format:fmtBRL },
  { key:'clicks', label:'Cliques', format:fmtInt },
  { key:'ctr', label:'Taxa de cliques', format:fmtPct },
  { key:'reach', label:'Alcance', format:fmtInt },
]
const MORE = [
  { key:'impressions', label:'Exibições', format:fmtInt },
  { key:'frequency', label:'Vezes por pessoa', format:fmtTimes },
  { key:'cpc', label:'Custo por clique', format:fmtBRL },
  { key:'cpm', label:'Custo por mil', format:fmtBRL },
]
const fold = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Campanhas → conjuntos → anúncios. Buscar ou abrir uma campanha muda só esta lista: os totais do
// topo continuam sendo os da conta inteira.
export function AdsList({ uid, since, until, period, campaigns, reach, reloadKey }) {
  const [level, setLevel] = useState('campaign')
  const [path, setPath] = useState([])
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState({ key:'spend', dir:'desc' })
  const [more, setMore] = useState(false)
  const [below, setBelow] = useState({ rows:[], loading:false, error:'' })
  const info = LEVELS.find(item => item.key === level)

  useEffect(() => {
    if (level === 'campaign') return undefined
    let mounted = true
    async function load() {
      setBelow({ rows:[], loading:true, error:'' })
      const [insights, structure] = await Promise.all([
        fetchAllRows(() => supabase.from('meta_insights').select('ref_id, campaign_id, date, spend, impressions, clicks, leads, actions')
          .eq('user_id', uid).eq('level', level).gte('date', since).lte('date', until).order('date').order('ref_id')),
        supabase.from(info.table).select(info.columns).eq('user_id', uid),
      ])
      if (!mounted) return
      const error = insights.error || structure.error
      if (error) { setBelow({ rows:[], loading:false, error:error.message }); return }
      const byId = new Map((structure.data || []).map(row => [row[info.id], row]))
      setBelow({ loading:false, error:'', rows:groupAds(insights.data).map(row => {
        const item = byId.get(row.ref_id)
        return { ...row, campaign_id:row.campaign_id || item?.campaign_id, adset_id:item?.adset_id, name:item?.name || `${info.one} sem nome`, status:item?.status, thumb:item?.thumbnail_url }
      }) })
    }
    load()
    return () => { mounted = false }
  }, [uid, level, info, since, until, reloadKey])

  const rows = useMemo(() => {
    const reached = new Map(reach.filter(row => row.level === level).map(row => [row.ref_id, row]))
    const term = fold(query).trim()
    const list = (level === 'campaign' ? campaigns : below.rows)
      .filter(row => path.every(step => row[step.field] === step.id))
      .filter(row => !term || fold(row.name).includes(term))
      .map(row => ({ ...row, reach:reached.get(row.ref_id)?.reach ?? null, frequency:reached.get(row.ref_id)?.frequency ?? null }))
    const sign = sort.dir === 'asc' ? 1 : -1
    // Sem número vai para o fim nas duas direções: "—" não é o mais barato.
    return list.sort((a, b) => sort.key === 'name' ? a.name.localeCompare(b.name, 'pt-BR') * sign
      : a[sort.key] == null ? 1 : b[sort.key] == null ? -1 : (a[sort.key] - b[sort.key]) * sign)
  }, [campaigns, below.rows, reach, level, path, query, sort])

  const withContact = rows.filter(row => row.contacts > 0)
  const best = withContact.length > 1 ? withContact.reduce((top, row) => (row.costPerContact < top.costPerContact ? row : top)).ref_id : ''
  const maxSpend = Math.max(1, ...rows.map(row => row.spend))
  const columns = more ? [...COLUMNS, ...MORE] : COLUMNS
  const next = level === 'campaign' ? { level:'adset', field:'campaign_id', hint:'Ver os conjuntos desta campanha' } : level === 'adset' ? { level:'ad', field:'adset_id', hint:'Ver os anúncios deste conjunto' } : null
  const show = (nextLevel, nextPath) => { setLevel(nextLevel); setPath(nextPath); setQuery('') }
  const order = key => setSort(current => ({ key, dir:current.key === key && current.dir === 'desc' ? 'asc' : 'desc' }))
  const heading = (key, label) => <th key={key} scope="col" aria-sort={sort.key === key ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined}><button type="button" onClick={() => order(key)}>{label}<svg viewBox="0 0 10 10" aria-hidden="true" className={sort.key === key ? `is-${sort.dir}` : ''}><path d="M5 1v8M2 6l3 3 3-3" /></svg></button></th>

  return (
    <section className="ads-card ads-list">
      <header>
        <h2>Onde o dinheiro foi</h2>
        <div className="ads-segment" role="group" aria-label="Nível">{LEVELS.map(item => <button key={item.key} type="button" aria-pressed={level === item.key} onClick={() => show(item.key, [])}>{item.label}</button>)}</div>
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar pelo nome" aria-label="Buscar pelo nome" data-testid="ads-search" />
        <button type="button" className="ads-quiet" aria-pressed={more} onClick={() => setMore(value => !value)}>{more ? 'Menos números' : 'Mais números'}</button>
      </header>

      {path.length > 0 && <nav className="ads-crumb" data-testid="drill-crumb" aria-label="Caminho">
        <button type="button" data-testid="drill-clear" onClick={() => show('campaign', [])}>Todas as campanhas</button>
        {path.map((step, index) => index === path.length - 1 ? <strong key={step.id}>{step.name}</strong> : <button key={step.id} type="button" onClick={() => show(index === 0 ? 'adset' : 'ad', path.slice(0, index + 1))}>{step.name}</button>)}
      </nav>}

      {below.error && level !== 'campaign' ? <p className="ads-none">Não foi possível carregar esta lista: {below.error}</p>
        : below.loading && level !== 'campaign' ? <p className="ads-none" role="status">Carregando…</p>
          : rows.length === 0 ? <p className="ads-none">{query ? 'Nada com esse nome. Limpe a busca para ver tudo.' : 'Sem registros neste período.'}</p>
            : <div className="ads-scroll"><table>
              <thead><tr>{heading('name', info.one)}{columns.map(column => heading(column.key, column.label))}</tr></thead>
              <tbody>{rows.map(row => <tr key={row.ref_id} className={next ? 'is-open' : undefined} onClick={next ? () => show(next.level, [...path, { field:next.field, id:row.ref_id, name:row.name }]) : undefined}>
                <th scope="row"><div>
                  {row.thumb && <img src={row.thumb} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true }} />}
                  <div>
                    {next ? <button type="button" title={next.hint}>{row.name}</button> : <span>{row.name}</span>}
                    <small>{row.status && <em className={row.status === 'ACTIVE' ? 'is-on' : ''}>{adStatusLabel(row.status) || 'Sem situação'}</em>}{row.objective && <em>{row.objective}</em>}{row.ref_id === best && <em className="is-best">Contato mais barato</em>}</small>
                  </div>
                </div></th>
                {columns.map(column => <td key={column.key} data-label={column.label}>{column.format(row[column.key])}{column.key === 'spend' && <i><em style={{ width:`${row.spend / maxSpend * 100}%` }} /></i>}</td>)}
              </tr>)}</tbody>
            </table></div>}
      {period === 'custom' && rows.length > 0 && <p className="ads-foot">Em datas escolhidas a Meta não informa alcance por item.</p>}
    </section>
  )
}
