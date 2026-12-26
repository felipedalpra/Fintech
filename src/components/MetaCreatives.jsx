import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { adsManagerLink, buildCreativeCards, filterCreatives, metaPostLink, sortCreatives } from '../lib/metaCreatives.js'
import { adStatusLabel } from '../lib/adsResults.js'
import { fetchAllRows } from '../lib/fetchAllRows.js'
import { fmtBRL, fmtInt, fmtPct } from '../lib/metaMetrics.js'

// Biblioteca de criativos: os anúncios reais da Meta com a imagem, o texto e o resultado de
// cada um. Espelho fiel — nada aqui é cruzado com o financeiro, e nada é inventado: quando a
// Meta não devolve uma métrica ou uma imagem, a tela diz isso em vez de mostrar zero.

const SORTS = [
  ['spend:desc', 'Maior investimento'], ['spend:asc', 'Menor investimento'], ['contacts:desc', 'Mais contatos'],
  ['costPerContact:asc', 'Menor custo por contato'], ['ctr:desc', 'Maior taxa de cliques'], ['cpc:asc', 'Menor custo por clique'],
]

const statusLabel = value => adStatusLabel(value) || 'Sem situação'

export default function MetaCreatives({ uid, since, until, periodLabel }) {
  const [ads, setAds] = useState([])
  const [insights, setInsights] = useState([])
  const [campaignNames, setCampaignNames] = useState({})
  const [adsetNames, setAdsetNames] = useState({})
  const [adAccountId, setAdAccountId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const [q, setQ] = useState('')
  const [campaignId, setCampaignId] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState('spend:desc')
  const [aberto, setAberto] = useState(null)
  // A Meta assina e EXPIRA as URLs de miniatura. Quando a imagem falha, esconder a tag deixava
  // um retângulo vazio — o mesmo buraco mudo que a tela promete não ter. Registramos a falha
  // para dizer o motivo no lugar dela.
  const [imgQuebrada, setImgQuebrada] = useState({})
  const marcarQuebrada = id => setImgQuebrada(m => (m[id] ? m : { ...m, [id]: true }))

  useEffect(() => {
    if (!uid) return
    let mounted = true
    async function load() {
      setLoading(true); setError(null); setImgQuebrada({})
      // Tudo sai do cache que o sync já grava — a galeria não abre conexão própria com a
      // Meta nem dispara requisição por card.
      const [adsRes, insRes, campRes, setRes, connRes] = await Promise.all([
        supabase.from('meta_ads')
          .select('ad_id, adset_id, campaign_id, name, status, thumbnail_url, image_url, body_text, title_text, object_story_id')
          .eq('user_id', uid),
        fetchAllRows(() => supabase.from('meta_insights')
          .select('ref_id, date, spend, impressions, clicks, leads, actions')
          .eq('user_id', uid).eq('level', 'ad').gte('date', since).lte('date', until).order('date').order('ref_id')),
        supabase.from('meta_campaigns').select('campaign_id, name').eq('user_id', uid),
        supabase.from('meta_adsets').select('adset_id, name').eq('user_id', uid),
        supabase.from('meta_connections').select('ad_account_id').eq('user_id', uid).maybeSingle(),
      ])
      if (!mounted) return
      if (adsRes.error || insRes.error) { setError((adsRes.error || insRes.error).message); setLoading(false); return }
      setAds(adsRes.data ?? [])
      setInsights(insRes.data ?? [])
      setCampaignNames(Object.fromEntries((campRes.data ?? []).map(r => [r.campaign_id, r.name])))
      setAdsetNames(Object.fromEntries((setRes.data ?? []).map(r => [r.adset_id, r.name])))
      setAdAccountId(connRes.data?.ad_account_id ?? null)
      setLoading(false)
    }
    load()
    return () => { mounted = false }
  }, [uid, since, until])

  const cards = useMemo(
    () => buildCreativeCards(ads, insights, campaignNames, adsetNames),
    [ads, insights, campaignNames, adsetNames],
  )
  const visiveis = useMemo(
    () => sortCreatives(filterCreatives(cards, { q, campaignId, status }), ...sort.split(':')),
    [cards, q, campaignId, status, sort],
  )
  // Só campanhas que de fato têm anúncio aqui — um filtro que devolve lista vazia sempre é ruído.
  const campanhasComAnuncio = useMemo(() => {
    const vistas = new Map()
    for (const c of cards) if (c.campaign_id && !vistas.has(c.campaign_id)) vistas.set(c.campaign_id, c.campaignName || c.campaign_id)
    return [...vistas].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'pt-BR'))
  }, [cards])

  const detalhe = aberto ? visiveis.find(c => c.ad_id === aberto) ?? cards.find(c => c.ad_id === aberto) : null

  useEffect(() => {
    if (!aberto) return undefined
    const close = event => { if (event.key === 'Escape') setAberto(null) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [aberto])

  if (loading) return <p className="ads-wait" role="status">Carregando a galeria…</p>
  if (error) return <div className="ads-note is-bad" role="alert"><p>Não foi possível carregar os criativos: {error}</p></div>

  const picture = card => ((card.image_url || card.thumbnail_url) && !imgQuebrada[card.ad_id]
    ? <img src={card.image_url || card.thumbnail_url} alt="" loading="lazy" onError={() => marcarQuebrada(card.ad_id)} />
    : <span data-testid="creative-no-image">{imgQuebrada[card.ad_id] ? 'A imagem expirou no Meta e volta na próxima atualização' : 'A Meta não forneceu imagem para este anúncio'}</span>)
  const figures = (card, all) => [
    ['Contatos', fmtInt(card.contacts)], ['Por contato', fmtBRL(card.costPerContact)], ['Investimento', fmtBRL(card.spend)],
    ...(all ? [['Exibições', fmtInt(card.impressions)], ['Cliques', fmtInt(card.clicks)]] : []),
    ['Taxa de cliques', fmtPct(card.ctr)], ...(all ? [['Custo por clique', fmtBRL(card.cpc)]] : []),
  ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)

  return (
    <div className="ads-gallery">
      <div className="ads-filters">
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por anúncio ou campanha" aria-label="Buscar por anúncio ou campanha" data-testid="creatives-search" />
        <select value={campaignId} onChange={e => setCampaignId(e.target.value)} aria-label="Campanha" data-testid="creatives-campaign">
          <option value="">Todas as campanhas</option>
          {campanhasComAnuncio.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
        </select>
        <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Situação" data-testid="creatives-status">
          <option value="">Ativos e pausados</option>
          <option value="ACTIVE">Ativos</option>
          <option value="PAUSED">Pausados</option>
        </select>
        <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Ordem" data-testid="creatives-sort">{SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </div>

      {visiveis.length === 0 ? <div className="ads-empty" data-testid="creatives-empty"><p>{ads.length === 0
        ? 'Nenhum anúncio sincronizado ainda. Eles aparecem aqui depois da próxima atualização com o Meta.'
        : 'Nenhum anúncio corresponde aos filtros. Limpe a busca, a campanha ou a situação para ver os demais.'}</p></div>
        : <div className="ads-grid" data-testid="creatives-grid">{visiveis.map(card => <article key={card.ad_id} data-testid="creative-card" onClick={() => setAberto(card.ad_id)}>
          <div className="ads-picture">{picture(card)}</div>
          <div className="ads-creative">
            <button type="button" data-testid="creative-name">{card.name || 'Anúncio sem nome'}</button>
            <p>{card.campaignName || 'Campanha não identificada'}</p>
            <small className={card.status === 'ACTIVE' ? 'is-on' : ''}>{statusLabel(card.status)}</small>
            {card.hasData ? <dl>{figures(card)}</dl> : <p className="ads-quiet-note" data-testid="creative-no-data">A Meta não registrou entrega deste anúncio de {periodLabel}.</p>}
          </div>
        </article>)}</div>}

      {detalhe && <>
        <div className="ads-backdrop" onClick={() => setAberto(null)} />
        <aside className="ads-drawer" data-testid="creative-drawer" role="dialog" aria-modal="true" aria-label={detalhe.name || 'Anúncio sem nome'}>
          <header><div><h2>{detalhe.name || 'Anúncio sem nome'}</h2><p>{detalhe.campaignName || 'Campanha não identificada'}{detalhe.adsetName && `, ${detalhe.adsetName}`}</p></div>
            <button type="button" autoFocus onClick={() => setAberto(null)} data-testid="creative-drawer-close">Fechar</button></header>
          <div className="ads-picture">{picture(detalhe)}</div>
          <h3>Resultado de {periodLabel}</h3>
          {detalhe.hasData ? <dl>{figures(detalhe, true)}</dl> : <p>Nenhum número para este anúncio no período.</p>}
          <h3>Texto do anúncio</h3>
          {detalhe.title_text && <p><strong>{detalhe.title_text}</strong></p>}
          <p>{detalhe.body_text || 'A Meta não devolveu o texto deste anúncio. Isso é comum em anúncios antigos ou criados fora do padrão.'}</p>
          <div className="ads-links">
            {adsManagerLink(adAccountId, detalhe.ad_id)
              ? <a href={adsManagerLink(adAccountId, detalhe.ad_id)} target="_blank" rel="noreferrer" data-testid="creative-manager-link">Abrir no Gerenciador de Anúncios</a>
              : <p>Conta de anúncios não identificada. Reconecte em Configurações, Meta Ads.</p>}
            {metaPostLink(detalhe.object_story_id) && <a href={metaPostLink(detalhe.object_story_id)} target="_blank" rel="noreferrer">Ver a publicação</a>}
          </div>
        </aside>
      </>}
    </div>
  )
}
