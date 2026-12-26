import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import './MetaAdsDashboard.css'
import { supabase } from '../lib/supabase.js'
import { fetchAllRows } from '../lib/fetchAllRows.js'
import { groupAds, leadJourney, objectiveLabel, totalAds } from '../lib/adsResults.js'
import { buildFindings, previousPeriod } from '../lib/metaComparison.js'
import { fetchMetaAudience, syncMetaRange } from '../lib/metaOAuthClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { AdsAudience, AdsDaily, AdsGlossary, AdsHero, AdsInteractions, AdsIris, AdsJourney, brDate } from './MetaAdsSections.jsx'
import { AdsList } from './MetaAdsList.jsx'
import MetaCreatives from './MetaCreatives.jsx'

// Relacionamento → Anúncios. Mostra o que a Meta informou e o que chegou ao CRM por vínculo real
// (id do lead). Investimento em anúncio não é somado ao financeiro da clínica.
const PERIODS = [
  { key:'month', label:'Este mês' },
  { key:'30d', label:'30 dias' },
  { key:'quarter', label:'90 dias' },
  { key:'custom', label:'Escolher datas' },
]
const INSIGHT_FIELDS = 'ref_id, campaign_id, date, spend, impressions, clicks, leads, actions, updated_at'
const META_SETTINGS = '/app/settings?tab=meta'

const isoDay = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const daysAgo = n => { const date = new Date(); date.setDate(date.getDate() - n); return isoDay(date) }

function rangeFor(period, custom) {
  if (period === 'custom') return custom
  const today = new Date()
  if (period === 'month') return { since:isoDay(new Date(today.getFullYear(), today.getMonth(), 1)), until:isoDay(today) }
  return { since:daysAgo(period === 'quarter' ? 89 : 29), until:isoDay(today) }
}

function freshness(iso) {
  const hours = Math.floor((Date.now() - new Date(iso).getTime()) / 3600000)
  if (hours < 1) return 'há menos de 1 hora'
  if (hours < 24) return `há ${hours} hora${hours > 1 ? 's' : ''}`
  const days = Math.floor(hours / 24)
  return `há ${days} dia${days > 1 ? 's' : ''}`
}

const insightsQuery = (uid, level, since, until) => fetchAllRows(() => supabase.from('meta_insights').select(INSIGHT_FIELDS)
  .eq('user_id', uid).eq('level', level).gte('date', since).lte('date', until).order('date').order('ref_id'))

export function MetaAdsDashboard() {
  const { user } = useAuth()
  const { ownerId, role } = useUserRole()
  const uid = ownerId || user?.id
  const isAdmin = role === 'admin'

  const [tab, setTab] = useState('resultados')
  const [period, setPeriod] = useState('30d')
  const [custom, setCustom] = useState(() => ({ since:daysAgo(89), until:daysAgo(0) }))
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [journey, setJourney] = useState(null)
  const [audience, setAudience] = useState(null)

  const { since, until } = rangeFor(period, custom)
  const validRange = Boolean(since && until && since <= until)

  useEffect(() => {
    if (!uid || !validRange) return undefined
    let mounted = true
    async function load() {
      setLoading(true); setError('')
      const before = previousPeriod(since, until)
      const [current, previous, campaigns, reach, connection, run] = await Promise.all([
        insightsQuery(uid, 'campaign', since, until),
        insightsQuery(uid, 'campaign', before.start, before.end),
        supabase.from('meta_campaigns').select('campaign_id, name, status, objective').eq('user_id', uid),
        supabase.from('meta_reach').select('level, ref_id, reach, frequency').eq('user_id', uid).eq('period', period),
        supabase.from('meta_connections').select('status, ad_account_id, updated_at').eq('user_id', uid).maybeSingle(),
        supabase.from('meta_sync_runs').select('started_at, finished_at, ok, error_code, error_text')
          .eq('user_id', uid).order('started_at', { ascending:false }).limit(1).maybeSingle(),
      ])
      if (!mounted) return
      if (current.error || campaigns.error) { setError((current.error || campaigns.error).message); setLoading(false); return }
      const rows = current.data
      let lastActive = null
      if (!totalAds(rows).spend && campaigns.data?.length) {
        const last = await supabase.from('meta_insights').select('date').eq('user_id', uid).eq('level', 'campaign')
          .gt('spend', 0).order('date', { ascending:false }).limit(1).maybeSingle()
        lastActive = last.data?.date || null
      }
      if (!mounted) return
      setData({
        since, until, insights:rows, previous:previous.error ? [] : previous.data, campaigns:campaigns.data || [],
        reach:reach.data || [], connection:connection.data || null, connectionError:Boolean(connection.error), run:run.data || null, lastActive,
      })
      setLoading(false)
    }
    load()
    return () => { mounted = false }
  }, [uid, period, since, until, validRange, reloadKey])

  // Do formulário do Meta até a cirurgia, só para quem tem o id do lead gravado no CRM.
  useEffect(() => {
    if (!uid || !validRange) return undefined
    let mounted = true
    async function load() {
      setJourney(null)
      const next = new Date(`${until}T12:00:00`); next.setDate(next.getDate() + 1)
      const leads = await fetchAllRows(() => supabase.from('opportunities').select('id, patient_id, created_at, first_response_at')
        .eq('user_id', uid).not('meta_lead_id', 'is', null)
        .gte('created_at', new Date(`${since}T00:00:00`).toISOString()).lt('created_at', new Date(`${isoDay(next)}T00:00:00`).toISOString()).order('id'))
      if (!mounted) return
      if (leads.error) { setJourney({ error:true }); return }
      const people = [...new Set(leads.data.map(lead => lead.patient_id).filter(Boolean))]
      const visits = { consultations:[], surgeries:[] }
      for (let index = 0; index < people.length; index += 100) {
        const ids = people.slice(index, index + 100)
        for (const table of ['consultations', 'surgeries']) {
          const result = await fetchAllRows(() => supabase.from(table).select('id, patient_id, date, payment_status').eq('user_id', uid).in('patient_id', ids).order('id'))
          if (result.error) { if (mounted) setJourney({ error:true }); return }
          visits[table].push(...result.data)
        }
      }
      if (mounted) setJourney(leadJourney({ leads:leads.data, ...visits, today:isoDay(new Date()) }))
    }
    load()
    return () => { mounted = false }
  }, [uid, since, until, validRange, reloadKey])

  const connection = data?.connection
  const connected = Boolean(connection?.ad_account_id) && ['conectado', 'expirando'].includes(connection.status)
  const totals = useMemo(() => totalAds(data?.insights), [data])
  const hasSpend = totals.spend > 0
  const stale = loading || !data || data.since !== since || data.until !== until

  useEffect(() => {
    setAudience(null)
    if (stale || !connected || !hasSpend) return undefined
    let mounted = true
    fetchMetaAudience({ since, until })
      .then(result => { if (mounted) setAudience(result?.connected ? result : { error:true }) })
      .catch(() => { if (mounted) setAudience({ error:true }) })
    return () => { mounted = false }
  }, [stale, connected, hasSpend, since, until])

  const previousTotals = useMemo(() => (data?.previous.length ? totalAds(data.previous) : null), [data])
  const names = useMemo(() => Object.fromEntries((data?.campaigns || []).map(row => [row.campaign_id, row])), [data])
  const campaigns = useMemo(() => groupAds(data?.insights).map(row => ({
    ...row, name:names[row.ref_id]?.name || 'Campanha sem nome', status:names[row.ref_id]?.status, objective:objectiveLabel(names[row.ref_id]?.objective),
  })), [data, names])
  const findings = useMemo(() => buildFindings({ current:campaigns, previous:groupAds(data?.previous) }), [campaigns, data])
  const accountReach = data?.reach.find(row => row.level === 'account') || null
  const syncedAt = data?.run?.ok ? data.run.finished_at || data.run.started_at : (data?.insights || []).reduce((last, row) => (row.updated_at > last ? row.updated_at : last), '')

  async function refresh() {
    setSyncing(true); setSyncError('')
    try { await syncMetaRange({ since, until }) } catch (err) { setSyncError(err.message || 'Não foi possível atualizar agora.') }
    setSyncing(false); setReloadKey(key => key + 1)
  }

  if (error) return <div className="ads"><div className="ads-note is-bad" role="alert"><p>Não foi possível carregar os anúncios: {error}</p><button type="button" onClick={() => setReloadKey(key => key + 1)}>Tentar de novo</button></div></div>
  if (!data) return <div className="ads"><p className="ads-wait" role="status">Carregando os anúncios…</p></div>

  // Sem conexão e sem histórico não há o que medir: zeros aqui pareceriam resultado ruim.
  const neverConnected = !connected && !data.campaigns.length && !data.insights.length
  if (neverConnected && !data.connectionError) return <ConnectState status={connection?.status} isAdmin={isAdmin} />

  const connectionNote = connectionMessage(data, connected)
  const running = data.campaigns.filter(row => row.status === 'ACTIVE').length

  return (
    <div className={`ads${stale ? ' is-loading' : ''}`}>
      <div className="ads-bar">
        <div className="ads-tabs" role="tablist" aria-label="Anúncios">
          <button type="button" role="tab" aria-selected={tab === 'resultados'} data-testid="subtab-desempenho" onClick={() => setTab('resultados')}>Resultados</button>
          <button type="button" role="tab" aria-selected={tab === 'criativos'} data-testid="subtab-criativos" onClick={() => setTab('criativos')}>Galeria de anúncios</button>
        </div>
        <div className="ads-segment" role="group" aria-label="Período">
          {PERIODS.map(item => <button key={item.key} type="button" aria-pressed={period === item.key} onClick={() => setPeriod(item.key)}>{item.label}</button>)}
        </div>
      </div>

      {period === 'custom' && <div className="ads-dates">
        <label>De <input type="date" value={custom.since} max={custom.until} onChange={event => setCustom(range => ({ ...range, since:event.target.value }))} /></label>
        <label>Até <input type="date" value={custom.until} min={custom.since} max={daysAgo(0)} onChange={event => setCustom(range => ({ ...range, until:event.target.value }))} /></label>
        <p>{validRange ? 'Datas com mais de 90 dias podem não estar aqui ainda. “Atualizar agora” busca o período no Meta.' : 'Escolha uma data inicial anterior à final.'}</p>
      </div>}

      <div className="ads-sync" data-testid="sync-status">
        <SyncLine run={data.run} syncedAt={syncedAt} running={running} />
        {isAdmin && <button type="button" onClick={refresh} disabled={syncing || !validRange} data-testid="refresh-now">{syncing ? 'Buscando no Meta…' : 'Atualizar agora'}</button>}
        {syncError && <p className="is-bad" role="alert">{syncError}</p>}
      </div>

      {connectionNote && <div className="ads-note"><p>{connectionNote}</p>{isAdmin && <Link to={META_SETTINGS}>Abrir conexão do Meta</Link>}</div>}

      {tab === 'criativos'
        ? <MetaCreatives uid={uid} since={since} until={until} periodLabel={`${brDate(since)} a ${brDate(until)}`} />
        : !hasSpend && !totals.impressions
          ? <NothingRan data={data} since={since} until={until} onSee={date => { const start = new Date(`${date}T12:00:00`); start.setDate(start.getDate() - 29); setCustom({ since:isoDay(start), until:date }); setPeriod('custom') }} />
          : <>
            <div className="ads-top">
              <AdsHero totals={totals} previous={previousTotals} reach={accountReach} since={since} until={until} />
              <AdsIris findings={findings} since={since} until={until} />
            </div>
            <div className="ads-split">
              <AdsDaily insights={data.insights} since={since} until={until} />
              <AdsJourney totals={totals} reach={accountReach} journey={journey} />
            </div>
            <AdsList uid={uid} since={since} until={until} period={period} campaigns={campaigns} reach={data.reach} reloadKey={reloadKey} />
            <div className="ads-split is-even">
              <AdsAudience audience={audience} connected={connected} />
              <AdsInteractions insights={data.insights} />
            </div>
            {totals.missingDetail > 0 && <p className="ads-foot">Em parte deste período a Meta não detalhou as conversas, então o total de contatos pode ser maior.</p>}
            <AdsGlossary />
          </>}
    </div>
  )
}

function connectionMessage({ connection, connectionError, campaigns }, connected) {
  if (connectionError) return ''
  if (!connection) return 'A conta do Meta foi desconectada. Os números abaixo são os últimos recebidos.'
  if (connection.status === 'erro') return 'A conexão com o Meta parou de funcionar. Conecte de novo para voltar a receber os números.'
  if (connection.status === 'expirando') return 'A autorização do Meta está perto de vencer. Conecte de novo para não perder a atualização.'
  if (!connected) return 'Falta escolher a página e a conta de anúncios para terminar a conexão.'
  if (!campaigns.length) return 'A conta está conectada, mas nenhuma campanha chegou. Confira se a conta de anúncios escolhida é a que a clínica usa.'
  return ''
}

function SyncLine({ run, syncedAt, running }) {
  if (run?.ok === false) {
    const reason = run.error_code === 'rate_limit' ? 'A Meta limitou as consultas na última tentativa. Tente de novo em alguns minutos.'
      : run.error_code === 'auth' ? 'A Meta recusou o acesso na última tentativa. Reconecte em Configurações, Meta Ads.'
        : `A última atualização falhou${run.error_text ? `: ${run.error_text}` : '.'}`
    return <p className="is-warning">{syncedAt && <strong>Dados de {freshness(syncedAt)}. </strong>}{reason}</p>
  }
  if (!syncedAt) return <p>Ainda sem atualização do Meta.</p>
  return <p>Atualizado com o Meta {freshness(syncedAt)}{running > 0 && `, com ${running} campanha${running > 1 ? 's ativas' : ' ativa'}`}</p>
}

function ConnectState({ status, isAdmin }) {
  const choosing = status === 'selecionando'
  return (
    <section className="ads ads-connect" data-testid="ads-connect">
      <div>
        <h2>{choosing ? 'Falta escolher a conta de anúncios' : 'Conecte o Meta para ver o retorno dos anúncios'}</h2>
        <p>{choosing ? 'A autorização foi feita. Escolha a página e a conta de anúncios da clínica para os números começarem a chegar.' : 'Hoje a clínica ainda não tem uma conta do Instagram e do Facebook ligada aqui. Depois de conectar, esta página responde:'}</p>
        {!choosing && <ul>
          <li>Quantas pessoas chamaram a clínica por causa dos anúncios e quanto custou cada contato</li>
          <li>Quais campanhas e imagens trazem contato e quais só gastam</li>
          <li>Idade, gênero e estado de quem responde</li>
          <li>Quantos cadastros de formulário consultaram e operaram</li>
        </ul>}
        {isAdmin ? <Link className="ads-main-action" to={META_SETTINGS}>{choosing ? 'Escolher a conta' : 'Conectar o Meta'}</Link> : <p><strong>Peça a um administrador da clínica para conectar em Configurações, Meta Ads.</strong></p>}
        {isAdmin && !choosing && <small>É preciso entrar com o Facebook que administra os anúncios da clínica. O SurgiMetrics só lê os números e não altera campanhas.</small>}
      </div>
      <img src="/assets/iris/explicando.svg" alt="" />
    </section>
  )
}

function NothingRan({ data, since, until, onSee }) {
  const paused = data.campaigns.filter(row => row.status !== 'ACTIVE').length
  return (
    <section className="ads-empty" data-testid="ads-nothing-ran">
      <h2>Nenhum anúncio rodou de {brDate(since)} a {brDate(until)}</h2>
      <p>{data.lastActive
        ? `O último investimento registrado foi em ${brDate(data.lastActive)}.`
        : data.campaigns.length ? 'As campanhas da conta ainda não tiveram investimento registrado aqui.' : 'Quando uma campanha entrar no ar, os resultados aparecem aqui.'}
      {paused > 0 && ` A conta tem ${paused} campanha${paused > 1 ? 's' : ''} que não ${paused > 1 ? 'estão ativas' : 'está ativa'}.`}</p>
      {data.lastActive && <button type="button" className="ads-main-action" onClick={() => onSee(data.lastActive)}>Ver os últimos 30 dias com anúncio</button>}
    </section>
  )
}

