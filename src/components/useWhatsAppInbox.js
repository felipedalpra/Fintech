import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { loadConversationStates, loadSavedReplies, saveConversationState } from '../lib/operationalWorkspace.js'
import { chunkWhatsAppMessageIds, reconcileWhatsAppMessageRows, removeWhatsAppMessageRow, whatsappNumberScopeChanged, WHATSAPP_REALTIME_BATCH_MS, WHATSAPP_REALTIME_FALLBACK_POLL_MS } from '../lib/whatsappInboxSync.js'
import { buildConversations, conversationAliases, mergeLoadedRows, readInboxPage } from '../lib/whatsappInboxData.js'
import { loadInboxPage, loadRecentMessages, loadThreadPage, selectWhatsAppMessages, THREAD_PAGE_SIZE, whatsappRequest } from '../lib/whatsappInboxApi.js'

const FIRST_PAGE = 40, NEXT_PAGE = 300, RESYNC_PAGE = 200
const MEDIA_CHECK_MS = 15_000
const AWAY_MS = 60_000

// Dados da caixa de entrada. O banco entrega a lista de conversas pronta; as
// mensagens de uma conversa só são baixadas quando ela é aberta.
export function useWhatsAppInbox(ownerId, profiles) {
  const [messages, setMessages] = useState([]), [summaries, setSummaries] = useState(() => new Map())
  const [numbers, setNumbers] = useState([]), [members, setMembers] = useState([])
  const [states, setStates] = useState([]), [savedReplies, setSavedReplies] = useState([])
  const [threads, setThreads] = useState(() => new Map())
  const [loading, setLoading] = useState(true), [refreshing, setRefreshing] = useState(false), [complete, setComplete] = useState(false)
  const [error, setError] = useState(null), [realtimeState, setRealtimeState] = useState('connecting')
  const ownerRef = useRef(ownerId), generationRef = useRef(0), requestRef = useRef(0)
  const changesRef = useRef(0), changedRef = useRef(new Map())
  const pendingIdsRef = useRef(new Set()), batchTimerRef = useRef(null), mediaTimerRef = useRef(null)
  const numbersRef = useRef([]), threadsRef = useRef(threads), messagesRef = useRef(messages), openRef = useRef(null), realtimeRef = useRef('connecting')
  ownerRef.current = ownerId; threadsRef.current = threads; messagesRef.current = messages

  const patchThread = useCallback((key, change) => setThreads(current => new Map(current).set(key, { ...(current.get(key) || {}), ...change })), [])

  const loadThread = useCallback(async (conversation, { until = null, older = false, refresh = false, limit = THREAD_PAGE_SIZE } = {}) => {
    const { key } = conversation, state = threadsRef.current.get(key)
    if (state?.loading || (!refresh && state?.loaded && !older && !until) || (older && state?.done)) return
    const generation = generationRef.current, version = changesRef.current
    // Marcado já aqui: dois pedidos no mesmo instante não baixam a mesma página.
    threadsRef.current = new Map(threadsRef.current).set(key, { ...(state || {}), loading:true })
    patchThread(key, { loading:true, error:null })
    let floor = refresh ? null : state?.floor || null, done = false, pages = 0
    try {
      do {
        const size = until ? 500 : limit
        const { data, error:nextError } = await loadThreadPage(conversation, { before:floor, limit:size })
        if (generation !== generationRef.current) return
        if (nextError) throw nextError
        const rows = data || [], oldest = rows.at(-1)?.created_at || floor
        done = rows.length < size
        // Uma página inteira no mesmo instante: anda 1 ms para não ficar parada.
        const stuck = !done && floor && Date.parse(oldest) >= Date.parse(floor)
        const known = refresh && state?.loaded && rows.some(row => messagesRef.current.some(message => message.id === row.id && Date.parse(message.created_at) >= Date.parse(state.floor || 0)))
        setMessages(current => mergeLoadedRows(current, rows, changedRef.current, version))
        floor = stuck ? new Date(Date.parse(floor) - 1).toISOString() : oldest
        if (known) { floor = state.floor; done = state.done }
        pages += 1
      } while (until && !done && Date.parse(floor) >= Date.parse(until) && pages < 12)
      patchThread(key, { loading:false, loaded:true, floor, done })
    } catch (nextError) {
      patchThread(key, { loading:false, error:nextError.message || 'erro' })
    }
  }, [patchThread])

  const load = useCallback(async ({ silent = false, replace = false } = {}) => {
    if (!ownerRef.current) return
    const owner = ownerRef.current, generation = generationRef.current, request = ++requestRef.current, version = changesRef.current
    const current = () => owner === ownerRef.current && generation === generationRef.current && request === requestRef.current
    silent ? setRefreshing(true) : setLoading(true)
    if (!silent || replace) setComplete(false)
    const size = silent && !replace ? RESYNC_PAGE : FIRST_PAGE
    try {
      const [numberResult, memberResult, stateResult, replyResult, firstPage] = await Promise.all([
        supabase.from('whatsapp_numbers').select('id, label, phone, assigned_user_id, active, provider, connection_state, archived_at').order('created_at', { ascending:true }),
        supabase.rpc('clinic_team'), loadConversationStates(owner), loadSavedReplies(owner), loadInboxPage(size, 0),
      ])
      if (!current()) return
      const list = numberResult.data || []
      if (!numberResult.error) { numbersRef.current = list; setNumbers(list) }
      if (!memberResult.error) setMembers((memberResult.data || []).filter(member => member.user_id))
      if (!stateResult.error) setStates(stateResult.data || [])
      if (!replyResult.error) setSavedReplies(replyResult.data || [])
      let page = firstPage
      if (firstPage.missing) {
        const recent = await loadRecentMessages(list)
        if (!current()) return
        page = { data:[], rows:recent.data, error:recent.error }
      }
      if (page.error) throw page.error
      const apply = (data, reset) => {
        const { summaries:nextSummaries, rows } = readInboxPage(data)
        setMessages(previous => mergeLoadedRows(reset ? [] : previous, page.rows || rows, reset ? null : changedRef.current, version))
        setSummaries(previous => new Map([...(reset ? [] : previous), ...nextSummaries]))
      }
      apply(page.data, replace)
      setError(numberResult.error?.message || stateResult.error?.message || null)
      setLoading(false)
      // Depois de uma pausa na conexão, o que estava aberto pode ter ficado para trás.
      if (silent) {
        const open = openRef.current
        setThreads(previous => new Map(replace ? [] : [...previous].filter(([key]) => key === open?.key)))
        if (open) { if (replace) threadsRef.current = new Map(); void loadThread(open, { refresh:true }) }
      }
      if (!silent || replace) {
        for (let offset = size, data = page.data; data.length && !firstPage.missing;) {
          if (data.length < (offset === size ? size : NEXT_PAGE)) break
          const next = await loadInboxPage(NEXT_PAGE, offset)
          if (!current()) return
          if (next.error) throw next.error
          data = next.data; offset += NEXT_PAGE
          apply(data, false)
        }
        setComplete(true)
      }
    } catch (nextError) {
      if (current()) setError(`Não foi possível carregar as conversas: ${nextError?.message || 'verifique sua conexão'}.`)
    } finally {
      if (current()) { setLoading(false); setRefreshing(false) }
    }
  }, [loadThread])

  const recoverMedia = useCallback(() => whatsappRequest('process-media-queue', { method:'GET' }).catch(() => null), [])

  useEffect(() => {
    generationRef.current += 1; changesRef.current = 0; changedRef.current.clear(); numbersRef.current = []; openRef.current = null
    setMessages([]); setSummaries(new Map()); setThreads(new Map())
    if (!ownerId) return
    load(); void recoverMedia()
  }, [ownerId, load, recoverMedia])

  const refreshMessages = useCallback(async messageIds => {
    const generation = generationRef.current, rows = [], ids = chunkWhatsAppMessageIds(messageIds)
    if (!ids.length) return true
    for (const batch of ids) {
      const result = await selectWhatsAppMessages(query => query.in('id', batch))
      if (generation !== generationRef.current) return true
      if (result.error) return false
      rows.push(...(result.data || []))
    }
    for (const id of ids.flat()) { changesRef.current += 1; changedRef.current.set(id, changesRef.current) }
    setMessages(current => reconcileWhatsAppMessageRows(current, ids.flat(), rows))
    return true
  }, [])

  const onMessage = useCallback(payload => {
    const id = payload?.new?.id || payload?.old?.id
    if (!id) return
    if (payload.eventType === 'DELETE') {
      pendingIdsRef.current.delete(id); changesRef.current += 1; changedRef.current.set(id, changesRef.current)
      setMessages(current => removeWhatsAppMessageRow(current, id))
      return
    }
    // O servidor baixa a mídia sozinho; isto só cobre o caso de ele ter sido interrompido.
    if (payload.new?.msg_type && payload.new.msg_type !== 'text' && !payload.new.media_url && !mediaTimerRef.current) {
      mediaTimerRef.current = window.setTimeout(() => { mediaTimerRef.current = null; void recoverMedia() }, MEDIA_CHECK_MS)
    }
    pendingIdsRef.current.add(id)
    if (batchTimerRef.current) return
    batchTimerRef.current = window.setTimeout(async () => {
      const ids = [...pendingIdsRef.current]
      pendingIdsRef.current.clear(); batchTimerRef.current = null
      if (!await refreshMessages(ids)) void load({ silent:true })
    }, WHATSAPP_REALTIME_BATCH_MS)
  }, [load, recoverMedia, refreshMessages])

  const onState = useCallback(payload => {
    const row = payload?.new?.conversation_key ? payload.new : payload?.old
    if (!row?.conversation_key) return
    setStates(current => payload.eventType === 'DELETE'
      ? current.filter(state => state.conversation_key !== row.conversation_key)
      : [...current.filter(state => state.conversation_key !== row.conversation_key), { ...current.find(state => state.conversation_key === row.conversation_key), ...row }])
  }, [])

  const onNumber = useCallback(payload => {
    const row = payload?.new?.id ? payload.new : payload?.old
    if (!row?.id) return
    const previous = numbersRef.current.find(number => number.id === row.id)
    const scopeChanged = whatsappNumberScopeChanged(previous, payload)
    numbersRef.current = payload.eventType === 'DELETE'
      ? numbersRef.current.filter(number => number.id !== row.id)
      : previous ? numbersRef.current.map(number => number.id === row.id ? { ...number, ...row } : number) : [...numbersRef.current, row]
    setNumbers(numbersRef.current)
    // O número mudou de responsável: refaz tudo, para ninguém continuar vendo o que perdeu.
    if (scopeChanged) { generationRef.current += 1; void load({ silent:true, replace:true }) }
  }, [load])

  useEffect(() => {
    if (!ownerId) return undefined
    let active = true, generation = 0, reconnectTimer = null, attempt = 0, channels = [], hiddenAt = null, dropped = false
    const statusByTable = new Map()
    const setStatus = () => {
      const all = [...statusByTable.values()]
      const next = all.every(status => status === 'subscribed') ? 'subscribed' : all.includes('offline') ? 'offline' : 'connecting'
      if (next === 'offline') dropped = true
      // Voltou depois de cair: o que chegou nesse meio-tempo não foi avisado.
      if (next === 'subscribed' && dropped) { dropped = false; void load({ silent:true }) }
      realtimeRef.current = next; setRealtimeState(next)
    }
    const removeChannels = () => { const previous = channels; channels = []; previous.forEach(channel => { void supabase.removeChannel(channel) }) }
    const connect = () => {
      if (!active) return
      const current = ++generation
      removeChannels(); statusByTable.clear()
      const subscriptions = [['messages', 'whatsapp_messages', onMessage], ['states', 'whatsapp_conversation_states', onState], ['numbers', 'whatsapp_numbers', onNumber]]
      subscriptions.forEach(([key]) => statusByTable.set(key, 'connecting'))
      setStatus()
      channels = subscriptions.map(([key, table, handler]) => supabase.channel(`whatsapp-inbox-${ownerId}-${key}`)
        .on('postgres_changes', { event:'*', schema:'public', table, filter:`user_id=eq.${ownerId}` }, handler)
        .subscribe(status => {
          if (!active || current !== generation) return
          if (status === 'SUBSCRIBED') { statusByTable.set(key, 'subscribed'); attempt = 0; setStatus(); return }
          if (!['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) return
          statusByTable.set(key, 'offline'); setStatus()
          if (!reconnectTimer) reconnectTimer = window.setTimeout(() => { reconnectTimer = null; connect() }, Math.min(30_000, 1_000 * (2 ** attempt++)))
        }))
    }
    connect()
    const poll = window.setInterval(() => { if (realtimeRef.current === 'offline' && !document.hidden) void load({ silent:true }) }, WHATSAPP_REALTIME_FALLBACK_POLL_MS)
    // Computador suspenso ou aba esquecida: ao voltar, confere o que mudou.
    const onVisibility = () => {
      if (document.hidden) { hiddenAt = Date.now(); return }
      if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) void load({ silent:true })
      hiddenAt = null
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      window.clearTimeout(reconnectTimer); window.clearInterval(poll); window.clearTimeout(batchTimerRef.current); window.clearTimeout(mediaTimerRef.current)
      batchTimerRef.current = null; mediaTimerRef.current = null; pendingIdsRef.current.clear()
      document.removeEventListener('visibilitychange', onVisibility)
      removeChannels()
    }
  }, [load, onMessage, onNumber, onState, ownerId])

  const stateMap = useMemo(() => new Map(states.map(state => [state.conversation_key, state])), [states])
  const aliases = useMemo(() => conversationAliases(messages, summaries), [messages, summaries])
  const conversations = useMemo(() => buildConversations({ messages, summaries, states:stateMap, profiles, aliases }), [messages, summaries, stateMap, profiles, aliases])

  // Vale até a última mensagem que está na tela, e não o relógio do computador:
  // um relógio adiantado esconderia mensagens que ainda vão chegar.
  const markRead = useCallback(async conversation => {
    const patch = { last_read_at:conversation.last.created_at, marked_unread_at:null }
    setStates(current => [...current.filter(state => state.conversation_key !== conversation.key), { ...current.find(state => state.conversation_key === conversation.key), conversation_key:conversation.key, ...patch }])
    const result = await saveConversationState(ownerRef.current, conversation.key, patch, conversation.numberId)
    if (result.error) setError(`A leitura da conversa não foi salva: ${result.error.message}`)
  }, [])

  const markUnread = useCallback(async conversation => {
    const received = conversation.items.filter(item => item.direction === 'inbound' && !item.reaction_target_provider_message_id && !item.deleted_at).map(item => Date.parse(item.created_at))
    if (!received.length) return
    const patch = { marked_unread_at:new Date(Math.max(...received) - 1).toISOString() }
    setStates(current => [...current.filter(state => state.conversation_key !== conversation.key), { ...current.find(state => state.conversation_key === conversation.key), conversation_key:conversation.key, ...patch }])
    const result = await saveConversationState(ownerRef.current, conversation.key, patch, conversation.numberId)
    if (result.error) setError(`Não foi possível marcar como não lida: ${result.error.message}`)
  }, [])

  const setOpen = useCallback(conversation => { openRef.current = conversation }, [])
  const addLocal = useCallback(row => setMessages(current => mergeLoadedRows(current, [row], null, 0)), [])
  const dropLocal = useCallback(id => setMessages(current => removeWhatsAppMessageRow(current, id)), [])

  return { messages, conversations, aliases, numbers, members, savedReplies, setSavedReplies, threads, loading, refreshing, setRefreshing, complete, error, setError, realtimeState, load, loadThread, refreshMessages, markRead, markUnread, setOpen, addLocal, dropLocal }
}
