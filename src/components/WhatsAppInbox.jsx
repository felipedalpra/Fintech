import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase.js'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { SuggestionBox } from './OpportunityPipeline.jsx'
import { WhatsAppGlyph } from './WhatsAppGlyph.jsx'
import { WhatsAppThread } from './WhatsAppThread.jsx'
import { WhatsAppComposer } from './WhatsAppComposer.jsx'
import { WhatsAppContactDialogs } from './WhatsAppContactDialogs.jsx'
import { WaIcon as Icon, WhatsAppAvatar as Avatar } from './WhatsAppInboxParts.jsx'
import { useWhatsAppChatProfiles } from './useWhatsAppChatProfiles.js'
import { useWhatsAppInbox } from './useWhatsAppInbox.js'
import { useWhatsAppOutbox } from './useWhatsAppOutbox.js'
import { confirmSuggestion, dismissSuggestion } from '../lib/opportunitySuggestion.js'
import { CONVERSATION_KIND_LABEL } from '../lib/crmContact.js'
import { applyConversationFilters, createSavedReply } from '../lib/operationalWorkspace.js'
import { isWhatsAppNumberAvailable } from '../lib/whatsappNumberAvailability.js'
import { buildWhatsAppNumberHealth, healthAgeLabel } from '../lib/whatsappHealth.js'
import { normalizeWhatsAppPresence, whatsappPresenceLabel } from '../lib/whatsappPresence.js'
import { conversationTitle, fmtConversationTime, formatPhone, participantIdentity, previewText } from '../lib/whatsappInboxFormat.js'
import { conversationMatches, loadedThread, messageConversationKey, pendingOutbox } from '../lib/whatsappInboxData.js'
import { searchWhatsAppMessages, selectWhatsAppMessages, whatsappRequest } from '../lib/whatsappInboxApi.js'
import { conversationAddress, participantAddress, profileKey } from '../lib/whatsappChatProfiles.js'
import './WhatsAppInbox.css'

const NARROW = '(max-width: 820px)' // o mesmo corte do CSS
const LIST_STEP = 30
const EMPTY = []

function readDrafts(key) { try { return JSON.parse(sessionStorage.getItem(key) || '{}') } catch { return {} } }

const ConversationRow = memo(function ConversationRow({ id, title, avatarName, photo, isGroup, time, preview, draft, unread, active, kind, number, owner, unowned, onOpen, onPeek }) {
  return <button type="button" aria-current={active || undefined} className={`wa-conversation ${active ? 'is-active' : ''} ${unread ? 'is-unread' : ''}`} onClick={() => onOpen(id)} onPointerEnter={() => onPeek(id)} onPointerLeave={() => onPeek(null)}>
    <Avatar name={avatarName} photo={photo} icon={isGroup ? 'group' : 'user'}/>
    <span className="wa-conversation-content">
      <span className="wa-conversation-line"><strong>{title}</strong><time>{time}</time></span>
      <span className="wa-conversation-line"><span className="wa-preview">{draft ? <><em>Rascunho:</em> {draft}</> : preview}</span>{unread > 0 && <b className="wa-unread-badge" aria-label={`${unread} não lidas`}>{unread > 99 ? '99+' : unread}</b>}</span>
      <span className="wa-chips"><span className={`wa-chip-kind is-${kind}`}>{CONVERSATION_KIND_LABEL[kind]}</span>{number && <span>{number}</span>}{owner && <span className="wa-chip-owner">{owner}</span>}{unowned && <span className="wa-chip-warning">Sem responsável</span>}</span>
    </span>
  </button>
})

export function WhatsAppInbox() {
  const { user } = useAuth()
  const { ownerId, role, isOwner } = useUserRole()
  const isAdmin = isOwner || role === 'admin'
  const navigate = useNavigate(), location = useLocation()
  const { profiles, request:requestProfiles, renew:renewProfiles } = useWhatsAppChatProfiles(ownerId)
  const inbox = useWhatsAppInbox(ownerId, profiles)
  const { messages, conversations:allConversations, aliases, numbers, members, savedReplies, threads, loading, refreshing, complete, error, setError, realtimeState, loadThread, refreshMessages, markRead } = inbox
  const outbox = useWhatsAppOutbox(ownerId, useCallback(id => id ? refreshMessages([id]) : null, [refreshMessages]))

  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches), [pageVisible, setPageVisible] = useState(() => !document.hidden)
  const [selected, setSelected] = useState(() => ({ key:location.state?.waConversation || null, unread:0 }))
  const [search, setSearch] = useState(''), [filterMode, setFilterMode] = useState('service'), [filterNumber, setFilterNumber] = useState('all'), [filterResponsible, setFilterResponsible] = useState('all'), [filtersOpen, setFiltersOpen] = useState(false)
  const [reach, setReach] = useState(LIST_STEP), [found, setFound] = useState(null), [jump, setJump] = useState(null), [quote, setQuote] = useState(null), [resent, setResent] = useState(() => new Set())
  const [healthOpen, setHealthOpen] = useState(() => { try { return localStorage.getItem('whatsapp-health-panel-minimized') === '0' } catch { return false } })
  const [dismissedAlert, setDismissedAlert] = useState(''), [notice, setNotice] = useState(null), [viewers, setViewers] = useState(EMPTY)
  const [suggestOpp, setSuggestOpp] = useState(null), [suggestBusy, setSuggestBusy] = useState(false), [dialog, setDialog] = useState(null), [dragging, setDragging] = useState(false)
  const draftKey = `wa-drafts:${user?.id || ''}`
  const [drafts, setDrafts] = useState(() => readDrafts(draftKey))
  const composerRef = useRef(null), presenceRef = useRef(null), viewingRef = useRef(null), peekRef = useRef(null), currentRef = useRef(null)

  useEffect(() => {
    const media = window.matchMedia(NARROW), onMedia = () => setNarrow(media.matches), onVisible = () => setPageVisible(!document.hidden)
    media.addEventListener('change', onMedia); document.addEventListener('visibilitychange', onVisible)
    return () => { media.removeEventListener('change', onMedia); document.removeEventListener('visibilitychange', onVisible); clearTimeout(peekRef.current) }
  }, [])

  const numberById = useMemo(() => new Map(numbers.map(number => [number.id, number])), [numbers])
  const available = useMemo(() => numbers.filter(isWhatsAppNumberAvailable), [numbers])
  const unavailable = useMemo(() => numbers.filter(number => number.active && !number.archived_at && !isWhatsAppNumberAvailable(number)), [numbers])
  const health = useMemo(() => buildWhatsAppNumberHealth(numbers, messages), [numbers, messages])
  const memberLabel = useMemo(() => new Map(members.map(member => [member.user_id, (member.member_email || '').split('@')[0] || member.member_email])), [members])
  const responsibleId = useCallback(conversation => conversation.assignedUserId || numberById.get(conversation.numberId)?.assigned_user_id || null, [numberById])
  const ownerName = useCallback(conversation => { const id = responsibleId(conversation); return id ? memberLabel.get(id) || 'Responsável' : null }, [memberLabel, responsibleId])

  const conversations = useMemo(() => {
    let list = applyConversationFilters(allConversations, filterMode)
    if (filterNumber !== 'all') list = list.filter(conversation => conversation.numberId === filterNumber)
    if (filterResponsible !== 'all') list = list.filter(conversation => (responsibleId(conversation) || 'unassigned') === filterResponsible)
    return search.trim() ? list.filter(conversation => conversationMatches(conversation, search)) : list
  }, [allConversations, filterMode, filterNumber, filterResponsible, responsibleId, search])
  useEffect(() => { setReach(LIST_STEP) }, [filterMode, filterNumber, filterResponsible, search])
  useEffect(() => { if (filterNumber !== 'all' && !available.some(number => number.id === filterNumber)) setFilterNumber('all') }, [filterNumber, available])

  // Quando o WhatsApp revela o código privado de alguém, a conversa troca de chave.
  const previousCurrent = currentRef.current
  const current = selected.key ? allConversations.find(conversation => conversation.key === selected.key)
    || (previousCurrent?.key === selected.key && previousCurrent.contactPhone && allConversations.find(conversation => !conversation.isGroup && conversation.numberId === previousCurrent.numberId && conversation.contactPhone === previousCurrent.contactPhone)) || null : null
  currentRef.current = current || previousCurrent
  useEffect(() => { if (current && current.key !== selected.key) setSelected(state => ({ ...state, key:current.key })) }, [current, selected.key])

  // No celular a conversa é uma tela: o botão Voltar do aparelho retorna à lista.
  const chatOpen = Boolean(current) && (!narrow || new URLSearchParams(location.search).has('conversa'))
  const viewingKey = chatOpen ? current.key : null
  viewingRef.current = viewingKey
  const replyNumber = current ? available.find(number => number.id === current.numberId) || null : null
  const history = (current && threads.get(current.key)) || undefined

  const conversationsRef = useRef(allConversations)
  conversationsRef.current = allConversations
  const openConversation = useCallback(key => {
    const conversation = conversationsRef.current.find(item => item.key === key)
    clearTimeout(peekRef.current)
    setSelected(state => state.key === key && !conversation?.unreadCount ? state : { key, unread:conversation?.unreadCount || 0 })
    setQuote(null); setJump(null); setDialog(null)
    if (window.matchMedia(NARROW).matches) navigate('?conversa=aberta', { state:{ waConversation:key, waPushed:true } })
  }, [navigate])
  const closeConversation = useCallback(() => {
    if (!window.matchMedia(NARROW).matches) setSelected({ key:null, unread:0 })
    else if (location.state?.waPushed) navigate(-1)
    else navigate(location.pathname, { replace:true })
  }, [location.pathname, location.state, navigate])
  // Parar o mouse numa conversa já adianta o carregamento dela.
  const peek = useCallback(key => {
    clearTimeout(peekRef.current)
    if (key) peekRef.current = setTimeout(() => { const conversation = conversationsRef.current.find(item => item.key === key); if (conversation) loadThread(conversation) }, 120)
  }, [loadThread])

  useEffect(() => { inbox.setOpen(chatOpen ? current : null) })
  useEffect(() => { if (chatOpen && !history?.loaded && !history?.loading && !history?.error) loadThread(current, { limit:Math.min(300, Math.max(60, selected.unread + 20)) }) }, [chatOpen, current, history, loadThread, selected.unread])
  useEffect(() => { if (jump && chatOpen && history?.loaded && !history.loading && !history.done && !history.error && Date.parse(history.floor) > Date.parse(jump.at)) loadThread(current, { until:jump.at }) }, [jump, chatOpen, current, history, loadThread])
  // Só conta como lida quando a conversa está na tela e a aba está à vista.
  useEffect(() => { if (chatOpen && pageVisible && current.unreadCount) markRead(current) }, [chatOpen, pageVisible, current?.key, current?.unreadCount, current?.last.id, markRead])

  const thread = useMemo(() => {
    if (!current) return EMPTY
    const saved = history?.loaded ? loadedThread(current.items, history.floor).map(item => resent.has(item.id) ? { ...item, resent:true } : item) : EMPTY
    const sending = pendingOutbox(outbox.outbox, current.items, current.key)
    return sending.length ? [...saved, ...sending] : saved
  }, [current, history?.loaded, history?.floor, outbox.outbox, resent])

  // Busca também dentro das mensagens que ainda não foram baixadas.
  useEffect(() => {
    const query = search.trim()
    setFound(null)
    if (query.length < 3) return undefined
    let active = true
    const timer = setTimeout(async () => { const { data } = await searchWhatsAppMessages(query); if (active) setFound(data || []) }, 300)
    return () => { active = false; clearTimeout(timer) }
  }, [search])
  const byKey = useMemo(() => new Map(allConversations.map(conversation => [conversation.key, conversation])), [allConversations])
  const foundMessages = useMemo(() => (found || []).flatMap(message => { const conversation = byKey.get(messageConversationKey(message, aliases)); return conversation && !message.deleted_at ? [{ message, conversation }] : [] }), [found, byKey, aliases])

  // Nome e foto do que está à vista. A espera junta os pedidos, mas não recomeça
  // a cada mudança: o histórico pode levar minutos carregando sem pausa.
  const wantedRef = useRef(EMPTY), profileTimerRef = useRef(null), requestRef = useRef(requestProfiles)
  requestRef.current = requestProfiles
  useEffect(() => {
    const online = new Set(available.map(number => number.id))
    const seen = current?.isGroup ? current.items.filter(message => message.direction === 'inbound').slice(0, 80) : []
    wantedRef.current = [...(current ? [current] : []), ...conversations.slice(0, reach)]
      .map(conversation => ({ numberId:conversation.numberId, address:conversationAddress(conversation) }))
      .concat(seen.map(message => ({ numberId:message.whatsapp_number_id, address:participantAddress(message) })))
      .filter(target => online.has(target.numberId))
    if (profileTimerRef.current) return
    profileTimerRef.current = setTimeout(() => { profileTimerRef.current = null; requestRef.current(wantedRef.current) }, 400)
  }, [conversations, current, reach, available, requestProfiles])
  useEffect(() => () => { clearTimeout(profileTimerRef.current); profileTimerRef.current = null }, [])
  const participantPhoto = useCallback(message => profiles.get(profileKey(message.whatsapp_number_id, participantAddress(message)))?.photo_url, [profiles])

  // Quem mais da equipe está com a mesma conversa aberta.
  const presence = useCallback(() => ({ user_id:user.id, display_name:user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Atendente', conversation_key:viewingRef.current }), [user])
  useEffect(() => {
    if (!ownerId || !user?.id) return undefined
    const channel = supabase.channel(`whatsapp-presence-${ownerId}`, { config:{ presence:{ key:user.id } } })
    const refresh = () => setViewers(normalizeWhatsAppPresence(channel.presenceState(), user.id))
    channel.on('presence', { event:'sync' }, refresh).on('presence', { event:'join' }, refresh).on('presence', { event:'leave' }, refresh)
      .subscribe(async status => { if (status === 'SUBSCRIBED') { await channel.track(presence()); refresh() } })
    presenceRef.current = channel
    return () => { presenceRef.current = null; setViewers(EMPTY); supabase.removeChannel(channel) }
  }, [ownerId, user?.id])
  useEffect(() => { presenceRef.current?.track(presence()) }, [viewingKey, presence])
  const currentViewers = viewers.filter(viewer => viewer.conversationKey === current?.key)

  useEffect(() => {
    let active = true; setSuggestOpp(null)
    if (!current?.patientId && !current?.contactId) return undefined
    ;(async () => {
      const query = supabase.from('opportunities').select('id, stage, suggested_stage, suggested_reason, suggested_confidence, suggestion_status').eq('status', 'aberto').order('created_at', { ascending:false }).limit(1)
      const { data } = await (current.contactId ? query.eq('contact_id', current.contactId) : query.eq('patient_id', current.patientId)).maybeSingle()
      if (active && data?.suggestion_status === 'pending' && data.suggested_stage) setSuggestOpp(data)
    })()
    return () => { active = false }
  }, [current?.contactId, current?.patientId])
  async function answerSuggestion(action, failure) {
    if (!suggestOpp || suggestBusy) return
    setSuggestBusy(true)
    const { error:nextError } = await action(suggestOpp)
    nextError ? setError(failure) : setSuggestOpp(null)
    setSuggestBusy(false)
  }

  // Funções estáveis: sem isso, cada letra digitada redesenharia todas as mensagens.
  const liveRef = useRef({})
  liveRef.current = { current, replyNumber, outbox }
  const send = useCallback(payload => {
    const { current:target, replyNumber:number, outbox:queue } = liveRef.current
    if (!target || !number) return
    const saved = target.items.filter(item => !item.local).sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))[0]
    queue.send({ ...payload, key:target.key, numberId:number.id, target:{ patientId:target.patientId, contactId:target.contactId, phone:target.phone, chatLid:target.chatLid, contactPhone:target.contactPhone, isGroup:target.isGroup, conversationMessageId:saved?.id } })
  }, [])
  const canReply = Boolean(replyNumber)
  const actions = useMemo(() => ({
    onReply:canReply ? setQuote : null,
    onReact:canReply ? async (message, emoji) => {
      const local = { ...message, id:`local-reaction-${message.id}`, client_request_id:null, provider_message_id:null, direction:'outbound', msg_type:'text', media_url:null, body:emoji ? `Reação: ${emoji}` : '[Reação]', reaction_emoji:emoji || null, reaction_target_provider_message_id:message.provider_message_id, status:'sent', created_at:new Date().toISOString() }
      inbox.addLocal(local)
      try { const { messageId } = await whatsappRequest('react', { body:{ messageId:message.id, emoji } }); if (messageId) await refreshMessages([messageId]) } catch (nextError) { setError(`A reação não foi enviada: ${nextError.message}`) }
      inbox.dropLocal(local.id)
    } : null,
    onRetry:canReply ? message => {
      if (message.local) { liveRef.current.outbox.retry(message); return }
      if (message.msg_type && message.msg_type !== 'text') { setError('Para reenviar um arquivo, anexe-o de novo.'); return }
      setResent(ids => new Set(ids).add(message.id)); send({ text:message.body })
    } : null,
    onDiscard:outbox.discard,
    onFindQuote:async providerId => {
      const { data } = await selectWhatsAppMessages(query => query.eq('provider_message_id', providerId).limit(1))
      data?.[0] ? setJump({ id:data[0].id, at:data[0].created_at }) : setNotice('A mensagem respondida não está no histórico salvo.')
    },
  }), [canReply, inbox.addLocal, inbox.dropLocal, outbox.discard, refreshMessages, send, setError])
  const loadOlder = useCallback(() => { const target = liveRef.current.current; if (target) loadThread(target, threads.get(target.key)?.loaded ? { older:true } : {}) }, [loadThread, threads])

  const currentKey = current?.key
  const saveDraft = useCallback(text => setDrafts(previous => {
    if ((previous[currentKey] || '') === text) return previous
    const next = { ...previous }
    text.trim() ? next[currentKey] = text : delete next[currentKey]
    try { sessionStorage.setItem(draftKey, JSON.stringify(next)) } catch { /* sem espaço: o rascunho vale só nesta tela */ }
    return next
  }), [currentKey, draftKey])
  async function saveReply(title, body) {
    const { data, error:nextError } = await createSavedReply(ownerId, title, body)
    if (nextError) setError(`A resposta rápida não foi salva: ${nextError.message}`)
    else if (data) inbox.setSavedReplies(items => [...items, data].sort((left, right) => left.title.localeCompare(right.title)))
  }

  async function refreshAll() {
    setError(null); renewProfiles()
    void whatsappRequest('process-media-queue', { method:'GET' }).catch(() => {})
    if (isAdmin) void whatsappRequest('sync-chat-identities').catch(() => {})
    await inbox.load({ silent:true })
  }
  async function syncToday(whatsappNumberId) {
    inbox.setRefreshing(true); setError(null); setNotice(null)
    try {
      const result = await whatsappRequest('sync-today', { body:{ whatsappNumberId } })
      void whatsappRequest('process-media-queue', { method:'GET' }).catch(() => {})
      await inbox.load({ silent:true })
      const imported = result.imported || 0
      setNotice(imported ? `${imported} ${imported === 1 ? 'mensagem de hoje recuperada' : 'mensagens de hoje recuperadas'}.` : 'Nenhuma mensagem de hoje estava faltando.')
    } catch (nextError) { setError(nextError.message) }
    inbox.setRefreshing(false)
  }
  function toggleHealth() { setHealthOpen(open => { try { localStorage.setItem('whatsapp-health-panel-minimized', open ? '1' : '0') } catch { /* preferência opcional */ } return !open }) }
  async function leaveUnread() { const target = current; closeConversation(); setSelected({ key:null, unread:0 }); await inbox.markUnread(target) }

  if (loading) return <div className="wa-loading"><span className="wa-spinner" />Carregando conversas…</div>

  const offline = health.filter(item => !isWhatsAppNumberAvailable(item.number))
  const healthSummary = offline.length ? `${offline.map(item => item.number.label).join(', ')} ${offline.length > 1 ? 'desconectados' : 'desconectado'}` : health.length > 1 ? `${health.length} números conectados` : `${health[0]?.number.label} conectado`
  const alertKey = unavailable.map(number => `${number.id}:${number.connection_state || ''}`).join('|')
  const unreadTotal = allConversations.filter(conversation => conversation.unreadCount && !conversation.archived).length
  const tabs = [['service','Atendimentos'],['unread','Não lidas'],['leads','Leads'],['patients','Pacientes'],['groups','Grupos'],...(allConversations.some(conversation => conversation.archived) || filterMode === 'archived' ? [['archived','Arquivadas']] : [])]
  const filtering = filterNumber !== 'all' || filterResponsible !== 'all'
  // Só vale destacar quem está sem responsável quando a clínica distribui conversas.
  const usesResponsible = allConversations.some(ownerName)
  const openSettings = () => navigate('/app/settings?tab=whatsapp')
  const title = current ? conversationTitle(current) : ''
  const drop = replyNumber ? {
    onDragOver:event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } },
    onDragLeave:event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) },
    onDrop:event => { if (event.dataTransfer.files.length) { event.preventDefault(); composerRef.current?.addFiles(event.dataTransfer.files) } setDragging(false) },
  } : {}
  const previewOf = message => { const text = previewText(message), group = byKey.get(messageConversationKey(message, aliases))?.isGroup; return message.direction === 'outbound' ? `Você${message.reaction_target_provider_message_id ? '' : ':'} ${text}` : group ? `${participantIdentity(message).primary}: ${text}` : text }

  return <div className={`wa-inbox ${chatOpen ? 'wa-has-chat' : 'wa-show-list'}`}>
    <aside className="wa-sidebar">
      <div className="wa-sidebar-top">
        <div className="wa-sidebar-title">
          <span className="wa-brand-icon" aria-label="WhatsApp"><WhatsAppGlyph size={22} title="" /></span>
          <div><h2>Conversas</h2><small>{allConversations.length}{complete ? '' : '+'} {allConversations.length === 1 ? 'conversa' : 'conversas'}</small></div>
          <button type="button" className={`wa-icon-button ${refreshing ? 'is-spinning' : ''}`} onClick={refreshAll} disabled={refreshing} title="Atualizar mensagens, nomes e fotos" aria-label="Atualizar conversas"><Icon name="refresh"/></button>
        </div>
        <div className="wa-search-row">
          <label className="wa-search"><Icon name="search"/><input value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setSearch('') }} placeholder="Buscar conversa ou mensagem"/>{search && <button type="button" onClick={() => setSearch('')} aria-label="Limpar busca"><Icon name="close"/></button>}</label>
          <button type="button" className={`wa-icon-button wa-filter-toggle ${filtering ? 'is-active' : ''}`} onClick={() => filtering ? (setFilterNumber('all'), setFilterResponsible('all'), setFiltersOpen(false)) : setFiltersOpen(open => !open)} aria-expanded={filtersOpen || filtering} title={filtering ? 'Limpar filtros' : 'Filtrar por número ou equipe'} aria-label={filtering ? 'Limpar filtros' : 'Filtrar conversas'}><Icon name={filtering ? 'close' : 'filter'}/></button>
        </div>
        {(filtersOpen || filtering) && <div className="wa-filters">
          <label>Número<select value={filterNumber} onChange={event => setFilterNumber(event.target.value)} title="Filtrar por número"><option value="all">Todos os números</option>{available.map(number => <option key={number.id} value={number.id}>{number.label}</option>)}</select></label>
          {isAdmin && <label>Responsável<select value={filterResponsible} onChange={event => setFilterResponsible(event.target.value)} title="Monitorar por responsável"><option value="all">Toda a equipe</option>{members.map(member => <option key={member.user_id} value={member.user_id}>{memberLabel.get(member.user_id)}</option>)}<option value="unassigned">Sem responsável</option></select></label>}
        </div>}
        <div className="wa-queue-tabs" role="group" aria-label="Mostrar">{tabs.map(([id, label]) => <button type="button" key={id} aria-pressed={filterMode === id} className={filterMode === id ? 'is-active' : ''} onClick={() => setFilterMode(id)}>{label}{id === 'unread' && unreadTotal > 0 && <b aria-hidden="true">{unreadTotal}</b>}</button>)}</div>
      </div>
      <div className="wa-conversation-list" aria-label="Lista de conversas" onScroll={event => { const box = event.currentTarget; if (box.scrollHeight - box.scrollTop - box.clientHeight < 600 && reach < conversations.length) setReach(reach + LIST_STEP) }}>
        {!conversations.length && !foundMessages.length && <div className="wa-list-empty"><strong>{search || filtering ? found === null && search.trim().length > 2 ? 'Buscando…' : 'Nenhuma conversa encontrada' : 'Nada por aqui agora'}</strong><span>{search || filtering ? 'Mude a busca ou limpe os filtros.' : 'As conversas desta lista aparecem aqui assim que chegarem.'}</span></div>}
        {conversations.slice(0, reach).map(conversation => {
          const owner = ownerName(conversation)
          return <ConversationRow key={conversation.key} id={conversation.key} title={conversationTitle(conversation)} avatarName={conversation.avatarName} photo={conversation.photo} isGroup={conversation.isGroup} time={fmtConversationTime(conversation.last.created_at)}
            preview={previewOf(conversation.last)} draft={conversation.key !== viewingKey ? drafts[conversation.key] : ''} unread={conversation.unreadCount} active={conversation.key === current?.key} kind={conversation.kind}
            number={numbers.length > 1 ? numberById.get(conversation.numberId)?.label : null} owner={owner} unowned={isAdmin && usesResponsible && !owner} onOpen={openConversation} onPeek={peek}/>
        })}
        {foundMessages.length > 0 && <section className="wa-found" aria-label="Mensagens encontradas"><h3>Mensagens</h3>{foundMessages.map(({ message, conversation }) => <button type="button" key={message.id} onClick={() => { openConversation(conversation.key); setJump({ id:message.id, at:message.created_at }) }}>
          <span className="wa-conversation-line"><strong>{conversationTitle(conversation)}</strong><time>{fmtConversationTime(message.created_at)}</time></span><span className="wa-found-text">{previewOf(message)}</span></button>)}</section>}
      </div>
      {health.length > 0 && <div className={`wa-health ${offline.length ? 'has-offline' : ''}`} aria-label="Situação dos números">
        <button type="button" className="wa-health-summary" onClick={toggleHealth} aria-expanded={healthOpen}><i/><span>{healthSummary}</span><Icon name={healthOpen ? 'down' : 'up'}/></button>
        {healthOpen && <ul>{health.map(item => {
          const online = isWhatsAppNumberAvailable(item.number)
          return <li key={item.number.id} className={online ? '' : 'is-offline'}><i/><div><strong>{item.number.label}</strong><small>{online ? (item.ageMinutes == null ? 'Conectado, nenhuma mensagem recebida ainda' : `Última recebida: ${healthAgeLabel(item.ageMinutes).toLowerCase()}`) : item.status === 'connecting' ? 'Conectando…' : 'Desconectado'}</small></div>{online ? <button type="button" onClick={() => syncToday(item.number.id)} disabled={refreshing} title="Buscar no WhatsApp as mensagens de hoje que não apareceram aqui" aria-label={`Recuperar mensagens de hoje de ${item.number.label}`}>Recuperar hoje</button> : isAdmin && <button type="button" onClick={openSettings}>Reconectar</button>}</li>
        })}</ul>}
      </div>}
    </aside>
    <section className="wa-chat" {...drop}>
      {/* No celular a lista já mostra o número desconectado; aqui tiraria espaço da conversa. */}
      {!narrow && unavailable.length > 0 && dismissedAlert !== alertKey && <div className="wa-error" role="alert"><p><strong>{unavailable.map(number => number.label).join(', ')}</strong> {unavailable.length > 1 ? 'estão desconectados' : 'está desconectado'}. Mensagens novas não chegam aqui até reconectar.{!isAdmin && ' Peça a um administrador.'}</p>{isAdmin && <button type="button" onClick={openSettings}>Reconectar</button>}<button type="button" onClick={() => setDismissedAlert(alertKey)}>Agora não</button></div>}
      {realtimeState === 'offline' && <div className="wa-notice" role="status"><p>A atualização ao vivo caiu. As conversas estão sendo atualizadas a cada 30 segundos.</p></div>}
      {notice && <div className="wa-success" role="status"><p>{notice}</p><button type="button" className="is-icon" onClick={() => setNotice(null)} aria-label="Fechar aviso"><Icon name="close"/></button></div>}
      {error && <div className="wa-error" role="alert"><p>{error}</p><button type="button" className="is-icon" onClick={() => setError(null)} aria-label="Fechar erro"><Icon name="close"/></button></div>}
      {!chatOpen ? <div className="wa-chat-empty"><WhatsAppGlyph size={44} title="" /><h3>Escolha uma conversa</h3><p>O histórico e o campo de resposta aparecem aqui.</p></div> : <>
      <header className="wa-chat-header">
        <button type="button" className="wa-icon-button wa-back" onClick={closeConversation} aria-label="Voltar para conversas"><Icon name="back"/></button>
        <Avatar name={current.avatarName} photo={current.photo} icon={current.isGroup ? 'group' : 'user'}/>
        <div className="wa-chat-person">
          <strong>{conversationTitle(current)}</strong>
          <span>{current.isGroup ? 'Conversa em grupo' : !current.contactPhone ? 'Telefone oculto pelo WhatsApp' : current.name ? formatPhone(current.contactPhone) : 'Sem nome salvo'}</span>
          {currentViewers.length > 0 && <span className="wa-collision-notice" role="status" title="Outra pessoa da equipe está com esta conversa aberta">{whatsappPresenceLabel(currentViewers)}</span>}
        </div>
        <div className="wa-chat-tags"><span className={`is-${current.kind}`}>{CONVERSATION_KIND_LABEL[current.kind]}</span>{ownerName(current) && <span><Icon name="user"/>{ownerName(current)}</span>}</div>
        {current.items.some(item => item.direction === 'inbound') && <button type="button" className="wa-icon-button" onClick={leaveUnread} title="Marcar como não lida" aria-label="Marcar como não lida"><Icon name="unread"/></button>}
        {!current.isGroup && (current.patientId || current.contactId) && <div className="wa-contact-actions">
          {current.patientId ? <button type="button" onClick={() => navigate(`/app/patients?patient=${current.patientId}`)} title="Abrir a ficha do paciente" aria-label="Abrir ficha do paciente"><Icon name="patient"/><span className="wa-action-label">Ficha</span></button> : <>
          {current.kind === 'contact' && <button type="button" className="is-main" onClick={() => setDialog('lead')} title="Criar uma oportunidade no CRM" aria-label="Registrar oportunidade"><Icon name="plus"/><span className="wa-action-label">Oportunidade</span></button>}
          <button type="button" className={current.kind === 'lead' ? 'is-main' : ''} onClick={() => setDialog('patient')} title="Cadastrar ou vincular a um paciente" aria-label="Registrar como paciente"><Icon name="user"/><span className="wa-action-label">Paciente</span></button></>}
        </div>}
      </header>
      {suggestOpp && <div className="wa-suggestion"><SuggestionBox opp={suggestOpp} disabled={suggestBusy} onAccept={() => answerSuggestion(confirmSuggestion, 'Não foi possível aplicar a sugestão.')} onReject={() => answerSuggestion(dismissSuggestion, 'Não foi possível descartar a sugestão.')}/></div>}
      <WhatsAppThread key={`thread-${current.key}`} title={title} isGroup={current.isGroup} messages={thread} history={history} onLoadOlder={loadOlder} unreadOnOpen={selected.unread} actions={actions} participantPhoto={participantPhoto} jump={jump}/>
      {replyNumber
        ? <WhatsAppComposer key={`composer-${current.key}`} ref={composerRef} draft={drafts[current.key]} onDraft={saveDraft} onSend={send} onError={setError} quote={quote} onCancelQuote={() => setQuote(null)} savedReplies={savedReplies} onSaveReply={saveReply} footer={<div className="wa-reply-number"><span>Respondendo por</span> <strong>{replyNumber.label}</strong></div>}/>
        : <div className="wa-composer"><div className="wa-reply-unavailable"><p><strong>O número desta conversa está indisponível.</strong> {isAdmin ? 'Reconecte-o para responder. Assim ninguém responde pelo número errado.' : 'Peça a um administrador para reconectá-lo.'}</p>{isAdmin && <button type="button" onClick={openSettings}>Abrir conexões</button>}</div></div>}
      {dragging && <div className="wa-drop" aria-hidden="true">Solte para anexar</div>}
    </>}</section>
    <WhatsAppContactDialogs kind={dialog} conversation={current} ownerId={ownerId} onClose={() => setDialog(null)} onSaved={() => inbox.load({ silent:true })}/>
  </div>
}
