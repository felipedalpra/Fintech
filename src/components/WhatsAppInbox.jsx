import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase.js'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { SuggestionBox } from './OpportunityPipeline.jsx'
import { confirmSuggestion, dismissSuggestion } from '../lib/opportunitySuggestion.js'
import { uploadWhatsAppMedia, mediaTypeFromMime } from '../lib/whatsappUpload.js'
import { conversationKind, CONVERSATION_KIND_LABEL } from '../lib/crmContact.js'
import { convertContactToPatient, createWhatsAppContactLead } from '../lib/crmContactActions.js'
import { Modal, Btn, FInput } from './UI.jsx'
import { PatientSelector } from './PatientSelector.jsx'
import { WhatsAppGlyph } from './WhatsAppGlyph.jsx'
import { WhatsAppThread } from './WhatsAppThread.jsx'
import { WaIcon as Icon, WhatsAppAvatar as Avatar } from './WhatsAppInboxParts.jsx'
import { applyConversationFilters, createSavedReply, loadConversationStates, loadSavedReplies, operationalConversationKey, saveConversationState, unreadCountForConversation } from '../lib/operationalWorkspace.js'
import { isWhatsAppNumberAvailable } from '../lib/whatsappNumberAvailability.js'
import { buildWhatsAppNumberHealth, healthAgeLabel } from '../lib/whatsappHealth.js'
import { normalizeWhatsAppPresence, whatsappPresenceLabel } from '../lib/whatsappPresence.js'
import { chunkWhatsAppMessageIds, historicalPageTargetsConversation, mergeWhatsAppMessageRows, reconcileWhatsAppMessageRows, reconcileWhatsAppMessageWindow, removeWhatsAppMessageRow, shouldStartHistoricalLoad, whatsappLoadIsCurrent, whatsappNumberScopeChanged, WHATSAPP_REALTIME_BATCH_MS, WHATSAPP_REALTIME_FALLBACK_POLL_MS } from '../lib/whatsappInboxSync.js'
import { conversationTitle, fmtConversationTime, formatPhone, isGroupPhone, participantIdentity, previewText } from '../lib/whatsappInboxFormat.js'
import { conversationAddress, groupMembersLabel, participantAddress, profileKey, trustedGroupName } from '../lib/whatsappChatProfiles.js'
import { useWhatsAppChatProfiles } from './useWhatsAppChatProfiles.js'
import './WhatsAppInbox.css'

const EMOJI_GROUPS = [
  { id:'recent', label:'Mais usados', icon:'🕘', items:['😊','😂','❤️','👍','🙏','🎉','😍','🥰','😉','😁','🤗','👏','💚','✅','👋','🙌','🌟','🔥','💪','💜'] },
  { id:'faces', label:'Carinhas', icon:'😊', items:['😀','😃','😄','😁','😆','😅','😂','🤣','😊','😇','🙂','🙃','😉','😌','😍','🥰','😘','😗','😙','😚','😋','😛','😜','🤪','😝','🤑','🤗','🤭','🤔','🤐','🤨','😐','😑','😶','😏','😒','😴','🤒','🤕','🤢','🤧','🥵','🥶','🥴','😵','🤯','🤠','😎','🤓','🧐','😕','😟','🙁','☹️','😮','😲','😳','🥺','😥','😢','😭','😱'] },
  { id:'gestures', label:'Gestos', icon:'👍', items:['👋','🤚','🖐️','✋','🖖','👌','🤌','🤏','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','☝️','👍','👎','✊','👊','🤛','🤜','👏','🙌','👐','🤲','🤝','🙏','✍️','💅','💪','👂','👃','🧠','🫀','🫁','🦷','👀'] },
  { id:'hearts', label:'Afeto', icon:'❤️', items:['❤️','🧡','💛','💚','💙','💜','🤎','🖤','🤍','💔','❤️‍🔥','❣️','💕','💞','💓','💗','💖','💘','💝','💟','💌','💋','🌹','🌻','🌷','🌺','🌸','🌼','💐','🌟','✨'] },
  { id:'life', label:'Objetos e saúde', icon:'🩺', items:['📅','📆','⏰','⌚','📱','💻','⌨️','📞','📧','📌','📍','📊','📈','📉','💰','💳','🧾','💊','💉','🩸','🩹','🩺','🩻','🫁','🧪','🧬','🔬','🧴','🧼','🏥','🏠','🚗','🚕','✈️','✅','⚠️','❌','❓','❗','💡','🎯','🏆','🎁','🎉'] },
]

const THREAD_PAGE_SIZE = 100
// A Inbox deve abrir rápido e carregar o histórico antigo sob demanda.
// Antes cada número trazia até 500 mensagens no primeiro paint.
const CONVERSATION_PAGE_SIZE = 100
const UNNUMBERED_CONVERSATION_PAGE_SIZE = 50
const NARROW = '(max-width: 820px)' // o mesmo corte do CSS
const E2E_BYPASS_AUTH = import.meta.env.VITE_E2E_BYPASS_AUTH === 'true'
// provider_message_id é o que liga a reação à mensagem que a recebeu.
const MEDIA_REACTION_COLUMNS = 'provider_message_id, msg_type, media_url, media_mime, reaction_emoji, reaction_target_provider_message_id'
const CONTACT_MESSAGE_COLUMNS = `id, phone, direction, body, status, created_at, patient_id, contact_id, whatsapp_number_id, ${MEDIA_REACTION_COLUMNS}, is_group, chat_name, chat_photo, sender_name, sender_phone, sender_lid, sender_photo, chat_lid, contact_phone, patients(full_name), crm_contacts(id, full_name, phone, status, patient_id)`
const FULL_MESSAGE_COLUMNS = `id, phone, direction, body, status, created_at, patient_id, whatsapp_number_id, ${MEDIA_REACTION_COLUMNS}, is_group, chat_name, chat_photo, sender_name, sender_phone, sender_lid, sender_photo, chat_lid, contact_phone, patients(full_name)`
const ROUTING_MESSAGE_COLUMNS = `id, phone, direction, body, status, created_at, patient_id, whatsapp_number_id, ${MEDIA_REACTION_COLUMNS}, is_group, chat_name, chat_photo, sender_name, sender_phone, sender_photo, chat_lid, contact_phone, patients(full_name)`
const IDENTITY_MESSAGE_COLUMNS = `id, phone, direction, body, status, created_at, patient_id, whatsapp_number_id, ${MEDIA_REACTION_COLUMNS}, is_group, chat_name, chat_photo, sender_name, sender_phone, sender_photo, patients(full_name)`
const LEGACY_MESSAGE_COLUMNS = `id, phone, direction, body, status, created_at, patient_id, whatsapp_number_id, ${MEDIA_REACTION_COLUMNS}, patients(full_name)`
const PRE_REACTION_MESSAGE_COLUMNS = 'id, phone, direction, body, status, created_at, patient_id, whatsapp_number_id, msg_type, media_url, media_mime, patients(full_name)'

async function selectWhatsAppMessages(configureQuery) {
  const columnSets = [CONTACT_MESSAGE_COLUMNS, FULL_MESSAGE_COLUMNS, ROUTING_MESSAGE_COLUMNS, IDENTITY_MESSAGE_COLUMNS, LEGACY_MESSAGE_COLUMNS, PRE_REACTION_MESSAGE_COLUMNS]
  let result = null
  for (const columns of columnSets) {
    result = await configureQuery(supabase.from('whatsapp_messages').select(columns))
    if (!['PGRST200', 'PGRST204', '42703'].includes(result.error?.code)) return result
  }
  return result
}

async function selectMessageWindow(availableNumbers) {
  const scopes = availableNumbers.length
    ? [...availableNumbers.map(number => ({ id:number.id, limit:CONVERSATION_PAGE_SIZE })), { id:null, limit:UNNUMBERED_CONVERSATION_PAGE_SIZE }]
    : [{ id:null, limit:CONVERSATION_PAGE_SIZE }]
  const results = await Promise.all(scopes.map(scope => selectWhatsAppMessages(query => {
    const scoped = scope.id ? query.eq('whatsapp_number_id', scope.id) : query.is('whatsapp_number_id', null)
    return scoped.order('created_at', { ascending:false }).limit(scope.limit)
  })))
  const error = results.find(result => result.error)?.error || null
  const rows = error ? [] : Array.from(new Map(results.flatMap(result => result.data || []).map(message => [message.id, message])).values())
  // Um scope "capped" devolveu exatamente o limite pedido: pode haver histórico mais
  // antigo fora desta janela, que não deve ser tratado como removido ao reconciliar.
  const cappedScopeIds = error ? new Set() : new Set(
    scopes.filter((scope, index) => (results[index].data?.length || 0) === scope.limit).map(scope => scope.id),
  )
  return { rows:rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)), error, cappedScopeIds }
}

function messageScopeRows(rows, numberId) {
  return (rows || []).filter(message => numberId ? message.whatsapp_number_id === numberId : !message.whatsapp_number_id)
}

function oldestMessageTimestamp(rows) {
  return (rows || []).reduce((oldest, message) => {
    if (!oldest || Date.parse(message.created_at) < Date.parse(oldest)) return message.created_at
    return oldest
  }, null)
}

async function loadOlderConversationPages(availableNumbers, initialRows, onPage) {
  const scopes = availableNumbers.length ? [...availableNumbers.map(number => number.id), null] : [null]
  for (const numberId of scopes) {
    const pageSize = numberId ? CONVERSATION_PAGE_SIZE : UNNUMBERED_CONVERSATION_PAGE_SIZE
    const initialScopeRows = messageScopeRows(initialRows, numberId)
    if (initialScopeRows.length < pageSize) continue
    let cursor = oldestMessageTimestamp(initialScopeRows)
    while (cursor) {
      const result = await selectWhatsAppMessages(query => {
        const scoped = numberId ? query.eq('whatsapp_number_id', numberId) : query.is('whatsapp_number_id', null)
        return scoped.lt('created_at', cursor).order('created_at', { ascending:false }).limit(pageSize)
      })
      if (result.error) throw result.error
      const rows = result.data || []
      if (!rows.length) break
      onPage(rows)
      if (rows.length < pageSize) break
      const nextCursor = oldestMessageTimestamp(rows)
      if (!nextCursor || nextCursor === cursor) break
      cursor = nextCursor
    }
  }
}

const conversationKey = operationalConversationKey

export function WhatsAppInbox() {
  const { user } = useAuth()
  const { ownerId, role, isOwner } = useUserRole()
  const isAdmin = isOwner || role === 'admin'
  const [messages, setMessages] = useState([]), [numbers, setNumbers] = useState([]), [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true), [refreshing, setRefreshing] = useState(false), [historicalLoading, setHistoricalLoading] = useState(false), [error, setError] = useState(null)
  const [dismissedUnavailableAlertKey, setDismissedUnavailableAlertKey] = useState('')
  const [syncNotice, setSyncNotice] = useState(null)
  const [realtimeState, setRealtimeState] = useState('connecting')
  const [conversationViewers, setConversationViewers] = useState([])
  const [selectedPhone, setSelectedPhone] = useState(null), [search, setSearch] = useState('')
  const [mobileListOpen, setMobileListOpen] = useState(true), [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches)
  const [filterNumber, setFilterNumber] = useState('all'), [filterResponsible, setFilterResponsible] = useState('all')
  const [healthPanelMinimized, setHealthPanelMinimized] = useState(() => {
    try { return typeof window !== 'undefined' && window.localStorage.getItem('whatsapp-health-panel-minimized') !== '0' } catch { return true }
  })
  const [filterMode, setFilterMode] = useState('service'), [conversationStates, setConversationStates] = useState([])
  const [savedReplies, setSavedReplies] = useState([]), [repliesOpen, setRepliesOpen] = useState(false), [replyTitle, setReplyTitle] = useState(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const navigate = useNavigate()
  const { profiles, request:requestProfiles, renew:renewProfiles } = useWhatsAppChatProfiles(ownerId)
  const [listReach, setListReach] = useState(30)
  const [replyText, setReplyText] = useState(''), [showEmoji, setShowEmoji] = useState(false), [emojiGroup, setEmojiGroup] = useState('recent')
  const [replyNumberId, setReplyNumberId] = useState(''), [sending, setSending] = useState(false), [uploading, setUploading] = useState(false), [recording, setRecording] = useState(false)
  const [pendingSend, setPendingSend] = useState(null)
  const [suggestOpp, setSuggestOpp] = useState(null), [suggestBusy, setSuggestBusy] = useState(false)
  const [contactModal, setContactModal] = useState(null), [contactBusy, setContactBusy] = useState(false), [contactError, setContactError] = useState(null)
  const [contactName, setContactName] = useState(''), [leadTitle, setLeadTitle] = useState(''), [selectedPatientId, setSelectedPatientId] = useState('')
  const [olderMessages, setOlderMessages] = useState([]), [olderConversationKey, setOlderConversationKey] = useState(null)
  const [loadingOlder, setLoadingOlder] = useState(false), [hasOlder, setHasOlder] = useState(true)
  const messagesRef = useRef(null), fileRef = useRef(null), textRef = useRef(null), recRef = useRef(null), chunksRef = useRef([])
  const presenceChannelRef = useRef(null)
  const currentConversationRef = useRef(null)
  const viewingKeyRef = useRef(null)
  const pendingScrollRestoreRef = useRef(null)
  const autoScrollConversationRef = useRef(null)
  const classificationConversationRef = useRef(null)
  const textSendRequestRef = useRef(null)
  const numbersRef = useRef([])
  const pendingRealtimeIdsRef = useRef(new Set())
  const realtimeBatchTimerRef = useRef(null)
  const realtimeStatusRef = useRef('connecting')
  const messageChangeCounterRef = useRef(0)
  const messageChangedVersionRef = useRef(new Map())
  const activeOwnerIdRef = useRef(ownerId)
  const scopeGenerationRef = useRef(0)
  const fullLoadRequestRef = useRef(0)
  const messageWindowRequestRef = useRef(0)
  const historicalLoadRequestRef = useRef(0)
  const historicalLoadScopeRef = useRef(-1)
  activeOwnerIdRef.current = ownerId

  useEffect(() => {
    const media = window.matchMedia(NARROW)
    const update = () => setNarrow(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const startHistoricalLoad = useCallback((availableNumbers, initialRows, scopeGeneration) => {
    // O backfill completo já roda uma vez por scope (ownerId/números); repeti-lo a cada
    // refresh de 30s é trabalho redundante (e multiplica o risco de erro de rede) sem
    // trazer histórico novo, já que o realtime cobre inserções/edições depois disso.
    if (!shouldStartHistoricalLoad(historicalLoadScopeRef.current, scopeGeneration)) return Promise.resolve()
    historicalLoadScopeRef.current = scopeGeneration
    const historicalRequest = ++historicalLoadRequestRef.current
    setHistoricalLoading(true)
    return loadOlderConversationPages(availableNumbers, initialRows, rows => {
      if (historicalRequest !== historicalLoadRequestRef.current || scopeGeneration !== scopeGenerationRef.current) return
      const container = messagesRef.current
      if (container && currentConversationRef.current && container.scrollHeight > container.clientHeight
        && historicalPageTargetsConversation(rows, currentConversationRef.current, conversationKey)) {
        pendingScrollRestoreRef.current = { key:currentConversationRef.current, scrollHeight:container.scrollHeight, scrollTop:container.scrollTop }
      }
      setMessages(currentRows => mergeWhatsAppMessageRows(currentRows, rows))
    }).catch(nextError => {
      if (historicalLoadScopeRef.current === scopeGeneration) historicalLoadScopeRef.current = -1
      if (historicalRequest === historicalLoadRequestRef.current && scopeGeneration === scopeGenerationRef.current) {
        setError(`Não foi possível carregar todo o histórico de conversas: ${nextError.message}`)
      }
    }).finally(() => {
      if (historicalRequest === historicalLoadRequestRef.current && scopeGeneration === scopeGenerationRef.current) setHistoricalLoading(false)
    })
  }, [])

  const load = useCallback(async ({ silent=false }={}) => {
    const loadOwnerId = ownerId
    const scopeGeneration = scopeGenerationRef.current
    const fullLoadRequest = ++fullLoadRequestRef.current
    const messageWindowRequest = ++messageWindowRequestRef.current
    const versionAtLoadStart = messageChangeCounterRef.current
    silent ? setRefreshing(true) : setLoading(true)
    try {
      const [numRes, memRes, stateRes, replyRes] = await Promise.all([
        supabase.from('whatsapp_numbers').select('id, label, phone, assigned_user_id, active, provider, connection_state, archived_at').order('created_at', { ascending:true }),
        supabase.rpc('clinic_team'),
        loadConversationStates(ownerId),
        loadSavedReplies(ownerId),
      ])
      const availableNumbers = numRes.data ?? []
      const messageWindow = await selectMessageWindow(availableNumbers)
      if (!whatsappLoadIsCurrent(
        { ownerId:loadOwnerId, scopeGeneration, requestId:fullLoadRequest },
        { ownerId:activeOwnerIdRef.current, scopeGeneration:scopeGenerationRef.current, requestId:fullLoadRequestRef.current },
      )) return
      if (messageWindow.error) setError(messageWindow.error.message)
      else {
        numbersRef.current = availableNumbers
        if (messageWindowRequest === messageWindowRequestRef.current) {
          setMessages(currentRows => reconcileWhatsAppMessageWindow(
            currentRows,
            messageWindow.rows,
            messageChangedVersionRef.current,
            versionAtLoadStart,
            messageWindow.cappedScopeIds,
          ))
        }
        setNumbers(availableNumbers)
        setMembers((memRes.data ?? []).filter(member => member.user_id))
        setConversationStates(stateRes.data || [])
        setSavedReplies(replyRes.data || [])
        setError(numRes.error?.message || stateRes.error?.message || replyRes.error?.message || null)
        startHistoricalLoad(availableNumbers, messageWindow.rows, scopeGeneration)
      }
    } catch (nextError) {
      setError(nextError?.message || 'Não foi possível atualizar as conversas do WhatsApp.')
    } finally {
      setLoading(false); setRefreshing(false)
    }
  }, [ownerId, startHistoricalLoad])
  useEffect(() => {
    activeOwnerIdRef.current = ownerId
    scopeGenerationRef.current += 1
    fullLoadRequestRef.current += 1
    messageWindowRequestRef.current += 1
    historicalLoadRequestRef.current += 1
    numbersRef.current = []
    messageChangeCounterRef.current = 0
    messageChangedVersionRef.current.clear()
    if (ownerId) load()
  }, [ownerId, load])

  const reloadMessageWindow = useCallback(async ({ silent=true }={}) => {
    const loadOwnerId = activeOwnerIdRef.current
    const scopeGeneration = scopeGenerationRef.current
    const messageWindowRequest = ++messageWindowRequestRef.current
    const versionAtLoadStart = messageChangeCounterRef.current
    if (silent) setRefreshing(true)
    const result = await selectMessageWindow(numbersRef.current)
    if (!whatsappLoadIsCurrent(
      { ownerId:loadOwnerId, scopeGeneration, requestId:messageWindowRequest },
      { ownerId:activeOwnerIdRef.current, scopeGeneration:scopeGenerationRef.current, requestId:messageWindowRequestRef.current },
    )) return true
    if (result.error) setError(result.error.message)
    else {
      setMessages(currentRows => reconcileWhatsAppMessageWindow(
        currentRows,
        result.rows,
        messageChangedVersionRef.current,
        versionAtLoadStart,
        result.cappedScopeIds,
      ))
      startHistoricalLoad(numbersRef.current, result.rows, scopeGeneration)
    }
    if (silent) setRefreshing(false)
    return !result.error
  }, [startHistoricalLoad])

  const refreshMessagesByIds = useCallback(async messageIds => {
    const loadOwnerId = activeOwnerIdRef.current
    const scopeGeneration = scopeGenerationRef.current
    const batches = chunkWhatsAppMessageIds(messageIds)
    if (!batches.length) return true
    const requestedIds = batches.flat()
    const rows = []
    for (const ids of batches) {
      const result = await selectWhatsAppMessages(query => query.in('id', ids))
      if (!whatsappLoadIsCurrent(
        { ownerId:loadOwnerId, scopeGeneration },
        { ownerId:activeOwnerIdRef.current, scopeGeneration:scopeGenerationRef.current },
      )) return true
      if (result.error) {
        setError(`Não foi possível atualizar as novas mensagens: ${result.error.message}`)
        return false
      }
      rows.push(...(result.data || []))
    }
    for (const messageId of requestedIds) {
      messageChangeCounterRef.current += 1
      messageChangedVersionRef.current.set(messageId, messageChangeCounterRef.current)
    }
    setMessages(currentRows => reconcileWhatsAppMessageRows(currentRows, requestedIds, rows))
    return true
  }, [])

  const processPendingMedia = useCallback(async () => {
    const { data:sessionData } = await supabase.auth.getSession()
    const token = sessionData.session?.access_token
    if (!token) return false
    const response = await fetch('/api/whatsapp?action=process-media-queue', {
      headers:{ Authorization:`Bearer ${token}` },
    })
    return response.ok
  }, [])

  // Também tenta recuperar mídias já persistidas ao abrir o Inbox. Sem esta
  // chamada, uma mensagem antiga dependia do polling de 30 segundos ou de um
  // clique manual em Atualizar para deixar de aparecer como apenas "[Áudio]".
  useEffect(() => {
    if (!ownerId) return undefined
    let active = true
    void processPendingMedia().then(processed => {
      if (active && processed) load({ silent:true })
    })
    return () => { active = false }
  }, [ownerId, processPendingMedia, load])

  const queueRealtimeMessage = useCallback(payload => {
    const messageId = payload?.new?.id || payload?.old?.id
    if (!messageId) return
    if (payload.eventType === 'DELETE') {
      pendingRealtimeIdsRef.current.delete(messageId)
      messageChangeCounterRef.current += 1
      messageChangedVersionRef.current.set(messageId, messageChangeCounterRef.current)
      setMessages(currentRows => removeWhatsAppMessageRow(currentRows, messageId))
      return
    }
    const mediaPending = payload?.new?.msg_type && payload.new.msg_type !== 'text' && !payload.new.media_url
    if (mediaPending) {
      void processPendingMedia().then(processed => {
        if (processed && !document.hidden) reloadMessageWindow()
      })
    }
    pendingRealtimeIdsRef.current.add(messageId)
    if (realtimeBatchTimerRef.current) return
    realtimeBatchTimerRef.current = window.setTimeout(async () => {
      const ids = Array.from(pendingRealtimeIdsRef.current)
      pendingRealtimeIdsRef.current.clear()
      realtimeBatchTimerRef.current = null
      const refreshed = await refreshMessagesByIds(ids)
      if (!refreshed && !document.hidden) await reloadMessageWindow()
    }, WHATSAPP_REALTIME_BATCH_MS)
  }, [processPendingMedia, refreshMessagesByIds, reloadMessageWindow])

  const applyRealtimeConversationState = useCallback(payload => {
    const row = payload?.new || payload?.old
    if (!row?.conversation_key) return
    setConversationStates(currentRows => {
      if (payload.eventType === 'DELETE') return currentRows.filter(current => current.conversation_key !== row.conversation_key)
      const found = currentRows.some(current => current.conversation_key === row.conversation_key)
      return found
        ? currentRows.map(current => current.conversation_key === row.conversation_key ? { ...current, ...row } : current)
        : [...currentRows, row]
    })
  }, [])

  const applyRealtimeNumber = useCallback(payload => {
    const row = payload?.new || payload?.old
    if (!row?.id) return
    const previous = numbersRef.current.find(current => current.id === row.id)
    const scopeChanged = whatsappNumberScopeChanged(previous, payload)
    if (scopeChanged) {
      scopeGenerationRef.current += 1
      messageWindowRequestRef.current += 1
    }
    setNumbers(currentRows => {
      const nextRows = payload.eventType === 'DELETE'
        ? currentRows.filter(current => current.id !== row.id)
        : currentRows.some(current => current.id === row.id)
          ? currentRows.map(current => current.id === row.id ? { ...current, ...row } : current)
          : [...currentRows, row]
      numbersRef.current = nextRows
      return nextRows
    })
    if (scopeChanged) load({ silent:true })
  }, [load])

  async function refreshConversations() {
    setRefreshing(true); setError(null); renewProfiles()
    try {
      const { data:sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (token) {
        const mediaResponse = await fetch('/api/whatsapp?action=process-media-queue', {
          headers:{ Authorization:`Bearer ${token}` },
        })
        const mediaResult = await mediaResponse.json().catch(() => ({}))
        if (!mediaResponse.ok) throw new Error(mediaResult.error || 'Não foi possível recuperar as mídias pendentes do WhatsApp.')
        const response = await fetch('/api/whatsapp?action=sync-chat-identities', {
          method:'POST',
          headers:{ Authorization:`Bearer ${token}` },
        })
        const result = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(result.error || 'Não foi possível atualizar nomes e fotos do WhatsApp.')
        if (result.schemaReady === false) throw new Error('A atualização de identidade do WhatsApp ainda precisa ser aplicada no banco.')
      }
    } catch (nextError) {
      setError(nextError.message)
    }
    await load({ silent:true })
  }
  async function syncToday(requestedNumberId = filterNumber) {
    if (requestedNumberId === 'all') {
      setError('Selecione um número específico no filtro para recuperar as mensagens de hoje.')
      return
    }
    setRefreshing(true); setError(null); setSyncNotice(null)
    try {
      const { data:sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) throw new Error('Sua sessão expirou. Entre novamente para recuperar as mensagens.')
      const response = await fetch('/api/whatsapp?action=sync-today', {
        method:'POST',
        headers:{ Authorization:`Bearer ${token}`, 'Content-Type':'application/json' },
        body:JSON.stringify({ whatsappNumberId:requestedNumberId }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || 'Não foi possível recuperar as mensagens de hoje.')
      const mediaResponse = await fetch('/api/whatsapp?action=process-media-queue', {
        headers:{ Authorization:`Bearer ${token}` },
      })
      const mediaResult = await mediaResponse.json().catch(() => ({}))
      if (!mediaResponse.ok) throw new Error(mediaResult.error || 'Mensagens recuperadas, mas não foi possível abrir as mídias pendentes.')
      await load({ silent:true })
      setSyncNotice(`${result.imported || 0} mensagem(ns) recuperada(s) de hoje${result.duplicates ? `; ${result.duplicates} já estava(m) no painel` : ''}.`)
    } catch (nextError) {
      setError(nextError.message)
    } finally {
      setRefreshing(false)
    }
  }
  useEffect(() => {
    if (!ownerId) return undefined
    let active = true
    let generation = 0
    let reconnectTimer = null
    let reconnectAttempt = 0
    let channels = []
    const statusByTable = new Map()
    const subscriptions = [
      ['messages', 'whatsapp_messages', queueRealtimeMessage],
      ['states', 'whatsapp_conversation_states', applyRealtimeConversationState],
      ['numbers', 'whatsapp_numbers', applyRealtimeNumber],
    ]
    const setAggregateStatus = () => {
      const statuses = Array.from(statusByTable.values())
      const next = statuses.length && statuses.every(status => status === 'subscribed')
        ? 'subscribed'
        : statuses.some(status => status === 'offline')
          ? 'offline'
          : 'connecting'
      realtimeStatusRef.current = next
      setRealtimeState(next)
    }
    const removeChannels = () => {
      const previous = channels
      channels = []
      previous.forEach(channel => { void supabase.removeChannel(channel) })
    }
    const scheduleReconnect = () => {
      if (!active || reconnectTimer) return
      const delay = Math.min(30_000, 1_000 * (2 ** reconnectAttempt))
      reconnectAttempt += 1
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null
        connect()
      }, delay)
    }
    function connect() {
      if (!active) return
      const currentGeneration = ++generation
      removeChannels()
      statusByTable.clear()
      subscriptions.forEach(([key]) => statusByTable.set(key, 'connecting'))
      setAggregateStatus()
      channels = subscriptions.map(([key, table, handler]) => supabase
        .channel(`whatsapp-inbox-${ownerId}-${key}`)
        .on('postgres_changes', { event:'*', schema:'public', table, filter:`user_id=eq.${ownerId}` }, handler)
        .subscribe(status => {
          if (!active || currentGeneration !== generation) return
          if (status === 'SUBSCRIBED') {
            statusByTable.set(key, 'subscribed')
            reconnectAttempt = 0
            setAggregateStatus()
          } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
            statusByTable.set(key, 'offline')
            setAggregateStatus()
            scheduleReconnect()
          }
        }))
    }
    connect()
    const authorizationPoll = window.setInterval(() => {
      // O Realtime já entrega novas mensagens. O fallback só deve trabalhar
      // quando a conexão realmente estiver offline, evitando reloads completos
      // a cada ciclo mesmo com o canal conectado.
      if (realtimeStatusRef.current === 'offline' && !document.hidden) {
        void processPendingMedia().then(() => load({ silent:true }))
      }
    }, WHATSAPP_REALTIME_FALLBACK_POLL_MS)
    return () => {
      active = false
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      window.clearInterval(authorizationPoll)
      if (realtimeBatchTimerRef.current) window.clearTimeout(realtimeBatchTimerRef.current)
      realtimeBatchTimerRef.current = null
      pendingRealtimeIdsRef.current.clear()
      removeChannels()
      realtimeStatusRef.current = 'connecting'
      setRealtimeState('connecting')
    }
  }, [applyRealtimeConversationState, applyRealtimeNumber, load, ownerId, processPendingMedia, queueRealtimeMessage])

  const numberLabel = useMemo(() => Object.fromEntries(numbers.map(number => [number.id, number.label])), [numbers])
  const numberOwner = useMemo(() => Object.fromEntries(numbers.map(number => [number.id, number.assigned_user_id || null])), [numbers])
  const selectableNumbers = useMemo(() => numbers.filter(isWhatsAppNumberAvailable), [numbers])
  const unavailableActiveNumbers = useMemo(() => numbers.filter(number => number.active && !number.archived_at && !isWhatsAppNumberAvailable(number)), [numbers])
  const numberHealth = useMemo(() => buildWhatsAppNumberHealth(numbers, messages), [numbers, messages])
  function toggleHealthPanel() {
    setHealthPanelMinimized(current => {
      const next = !current
      try { window.localStorage.setItem('whatsapp-health-panel-minimized', next ? '1' : '0') } catch {}
      return next
    })
  }
  const unavailableAlertKey = unavailableActiveNumbers.map(number => `${number.id}:${number.connection_state || 'sem-estado'}`).join('|')
  useEffect(() => {
    if (!unavailableAlertKey) {
      setDismissedUnavailableAlertKey('')
      return
    }
    if (dismissedUnavailableAlertKey && dismissedUnavailableAlertKey !== unavailableAlertKey) setDismissedUnavailableAlertKey('')
  }, [unavailableAlertKey, dismissedUnavailableAlertKey])
  const memberLabel = useMemo(() => Object.fromEntries(members.map(member => [member.user_id, (member.member_email || '').split('@')[0] || member.member_email])), [members])
  const stateMap = useMemo(() => new Map(conversationStates.map(state => [state.conversation_key, state])), [conversationStates])
  const ownerName = useCallback((numberId, assignedUserId) => { const id = assignedUserId || (numberId ? numberOwner[numberId] : null); return id ? (memberLabel[id] || 'Responsável') : null }, [numberOwner, memberLabel])
  const allConversations = useMemo(() => {
    const grouped = new Map()
    for (const message of messages) {
      const isGroup = message.is_group === true || isGroupPhone(message.phone)
      const contact = message.crm_contacts || null
      const key = conversationKey(message)
      if (!grouped.has(key)) grouped.set(key, {
        key,
        phone:isGroup ? message.phone : (message.chat_lid || message.contact_phone || message.phone),
        chatLid:message.chat_lid || null,
        contactPhone:message.contact_phone || (!/@lid$/i.test(String(message.phone || '')) ? message.phone : null),
        last:message,
        name:isGroup ? null : (message.patients?.full_name || contact?.full_name || message.chat_name || null),
        photo:message.chat_photo || (!isGroup ? message.sender_photo : null) || null,
        patientId:isGroup ? null : (message.patient_id || contact?.patient_id || null),
        contactId:isGroup ? null : (message.contact_id || contact?.id || null),
        contactStatus:isGroup ? null : (contact?.status || null),
        numberId:message.whatsapp_number_id,
        isGroup,
        items:[],
      })
      const conversation = grouped.get(key)
      if (new Date(message.created_at) > new Date(conversation.last.created_at)) conversation.last = message
      if (!conversation.chatLid && message.chat_lid) { conversation.chatLid = message.chat_lid; conversation.phone = message.chat_lid }
      if (!conversation.contactPhone && message.contact_phone) conversation.contactPhone = message.contact_phone
      if (!conversation.name && !isGroup) conversation.name = (message.patients?.full_name || contact?.full_name || message.chat_name)
      if (!conversation.photo) conversation.photo = message.chat_photo || (!isGroup ? message.sender_photo : null)
      if (!conversation.patientId) conversation.patientId = message.patient_id || contact?.patient_id || null
      if (!conversation.contactId) conversation.contactId = message.contact_id || contact?.id || null
      if (!conversation.contactStatus && contact?.status) conversation.contactStatus = contact.status
      conversation.items.push(message)
    }
    return Array.from(grouped.values()).map(conversation => {
      const state = stateMap.get(conversation.key)
      const profile = profiles.get(profileKey(conversation.numberId, conversationAddress(conversation)))
      const groupName = conversation.isGroup ? (profile?.name || trustedGroupName(conversation.items)) : null
      return {
        ...conversation,
        name: conversation.isGroup ? (groupName || groupMembersLabel(conversation.items)) : conversation.name,
        avatarName: conversation.isGroup ? groupName : conversation.name,
        photo: profile ? profile.photo_url : conversation.photo,
        kind: conversationKind({ isGroup:conversation.isGroup, patientId:conversation.patientId, contactStatus:conversation.contactStatus }),
        assignedUserId:state?.assigned_user_id || null,
        unreadCount:unreadCountForConversation(conversation.items, state),
        archived:Boolean(state?.archived_at),
      }
    })
  }, [messages, stateMap, profiles])
  const conversations = useMemo(() => {
    let list = applyConversationFilters(allConversations, filterMode)
    if (filterNumber !== 'all') list = list.filter(conversation => conversation.items.some(message => message.whatsapp_number_id === filterNumber))
    if (filterResponsible !== 'all') list = list.filter(conversation => { const id = conversation.assignedUserId || (conversation.numberId ? numberOwner[conversation.numberId] : null); return filterResponsible === 'unassigned' ? !id : id === filterResponsible })
    const query = search.trim().toLocaleLowerCase('pt-BR')
    if (query) list = list.filter(conversation => `${conversation.name || ''} ${conversation.phone} ${previewText(conversation.last) || ''} ${conversation.items.map(item => `${item.sender_name || ''} ${item.sender_phone || ''} ${item.sender_lid || ''}`).join(' ')}`.toLocaleLowerCase('pt-BR').includes(query))
    return list
  }, [allConversations, filterMode, filterNumber, filterResponsible, numberOwner, search])
  const current = allConversations.find(conversation => conversation.key === selectedPhone) || null
  // Pede nome e foto do que está à vista. A espera junta os pedidos, mas não
  // recomeça a cada mudança: o histórico pode levar minutos carregando sem pausa.
  const wantedProfilesRef = useRef([]), profileTimerRef = useRef(null)
  useEffect(() => {
    const online = new Set(selectableNumbers.map(number => number.id))
    const seen = current?.isGroup ? current.items.filter(message => message.direction === 'inbound').slice(0, 80) : []
    wantedProfilesRef.current = [...(current ? [current] : []), ...conversations.slice(0, listReach)]
      .map(conversation => ({ numberId:conversation.numberId, address:conversationAddress(conversation) }))
      .concat(seen.map(message => ({ numberId:message.whatsapp_number_id, address:participantAddress(message) })))
      .filter(target => online.has(target.numberId))
  }, [conversations, current, listReach, selectableNumbers])
  const requestProfilesRef = useRef(requestProfiles)
  requestProfilesRef.current = requestProfiles
  useEffect(() => {
    if (profileTimerRef.current) return
    profileTimerRef.current = setTimeout(() => { profileTimerRef.current = null; requestProfilesRef.current(wantedProfilesRef.current) }, 400)
  }, [conversations, current, listReach, selectableNumbers, requestProfiles])
  useEffect(() => () => { clearTimeout(profileTimerRef.current); profileTimerRef.current = null }, [])
  const participantPhoto = message => profiles.get(profileKey(message.whatsapp_number_id, participantAddress(message)))?.photo_url
  // No celular a lista cobre a conversa: ela só conta como vista depois de aberta.
  const chatVisible = !narrow || !mobileListOpen
  const viewingKey = chatVisible ? current?.key || null : null
  viewingKeyRef.current = viewingKey
  currentConversationRef.current = current?.key || null
  const currentReplyNumber = current ? selectableNumbers.find(number => number.id === current.numberId) || null : null
  const currentViewers = useMemo(
    () => conversationViewers.filter(viewer => viewer.conversationKey === current?.key),
    [conversationViewers, current?.key],
  )
  useEffect(() => {
    if (!ownerId || !user?.id) return undefined
    const channel = supabase.channel(`whatsapp-presence-${ownerId}`, { config:{ presence:{ key:user.id } } })
    const refreshPresence = () => setConversationViewers(normalizeWhatsAppPresence(channel.presenceState(), user.id))
    channel
      .on('presence', { event:'sync' }, refreshPresence)
      .on('presence', { event:'join' }, refreshPresence)
      .on('presence', { event:'leave' }, refreshPresence)
      .subscribe(async status => {
        if (status !== 'SUBSCRIBED') return
        await channel.track({
          user_id:user.id,
          display_name:user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Atendente',
          conversation_key:viewingKeyRef.current,
        })
        refreshPresence()
      })
    presenceChannelRef.current = channel
    return () => {
      presenceChannelRef.current = null
      setConversationViewers([])
      supabase.removeChannel(channel)
    }
  }, [ownerId, user?.id])
  useEffect(() => {
    const channel = presenceChannelRef.current
    if (!channel || !user?.id) return
    channel.track({
      user_id:user.id,
      display_name:user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Atendente',
      conversation_key:viewingKey,
    })
  }, [viewingKey, user?.id])
  const thread = useMemo(() => {
    if (!current) return []
    const history = olderConversationKey === current.key ? olderMessages : []
    const unique = new Map([...current.items, ...history].map(message => [message.id, message]))
    return Array.from(unique.values()).sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
  }, [current, olderConversationKey, olderMessages])
  useEffect(() => {
    if (!selectedPhone && conversations[0]) {
      setSelectedPhone(conversations[0].key)
      return
    }
    if (selectedPhone && !allConversations.some(c => c.key === selectedPhone)) {
      if (classificationConversationRef.current === selectedPhone) return
      setSelectedPhone(conversations[0]?.key || null)
    }
  }, [allConversations, conversations, selectedPhone])
  useEffect(() => {
    setOlderMessages([])
    setOlderConversationKey(selectedPhone)
    setHasOlder(true)
    setLoadingOlder(false)
    pendingScrollRestoreRef.current = null
    autoScrollConversationRef.current = selectedPhone
  }, [selectedPhone, chatVisible])
  useEffect(() => {
    const container = messagesRef.current
    if (!container) return
    const restore = pendingScrollRestoreRef.current
    if (restore) {
      pendingScrollRestoreRef.current = null
      if (restore.key === selectedPhone) {
        container.scrollTop = container.scrollHeight - restore.scrollHeight + restore.scrollTop
        return
      }
    }
    const openedConversation = autoScrollConversationRef.current === selectedPhone
    const distanceFromBottom = container.scrollHeight - container.clientHeight - container.scrollTop
    const userIsNearBottom = distanceFromBottom <= 80
    if (openedConversation || userIsNearBottom) {
      container.scrollTo({ top:container.scrollHeight, behavior:openedConversation ? 'auto' : 'smooth' })
    }
    if (openedConversation) autoScrollConversationRef.current = null
  }, [thread.length, selectedPhone, chatVisible])
  useEffect(() => {
    if (!current) return
    setReplyNumberId(currentReplyNumber?.id || '')
    textSendRequestRef.current = null
    setPendingSend(null)
  }, [current?.key, currentReplyNumber?.id])
  useEffect(() => {
    if (filterNumber !== 'all' && !selectableNumbers.some(number => number.id === filterNumber)) setFilterNumber('all')
  }, [filterNumber, selectableNumbers])
  useEffect(() => { setShowEmoji(false); setRepliesOpen(false); setReplyTitle(null); setContactModal(null); setContactError(null); setSelectedPatientId(''); setPendingSend(null) }, [selectedPhone])
  useEffect(() => {
    if (!current || !chatVisible || !ownerId || !current.unreadCount) return
    const timestamp = new Date().toISOString()
    saveConversationState(ownerId, current.key, { last_read_at:timestamp, marked_unread_at:null }, current.numberId).then(result => {
      if (result.error) { setError(`A leitura da conversa não foi salva: ${result.error.message}`); return }
      setConversationStates(states => {
        const existing = states.find(state => state.conversation_key === current.key)
        const next = { ...(existing || {}), conversation_key:current.key, last_read_at:timestamp, marked_unread_at:null }
        return existing ? states.map(state => state.conversation_key === current.key ? next : state) : [...states, next]
      })
    })
  }, [current?.key, current?.last?.id, ownerId, chatVisible])
  useEffect(() => {
    let active = true; setSuggestOpp(null)
    if (!current?.patientId && !current?.contactId) return undefined
    ;(async () => {
      let query = supabase.from('opportunities').select('id, stage, suggested_stage, suggested_reason, suggested_confidence, suggestion_status').eq('status', 'aberto').order('created_at', { ascending:false }).limit(1)
      query = current.contactId ? query.eq('contact_id', current.contactId) : query.eq('patient_id', current.patientId)
      const { data } = await query.maybeSingle()
      if (active && data?.suggestion_status === 'pending' && data.suggested_stage) setSuggestOpp(data)
    })()
    return () => { active = false }
  }, [current?.contactId, current?.patientId])

  async function loadOlderMessages() {
    if (!current || loadingOlder || !hasOlder || !thread.length) return
    const container = messagesRef.current
    pendingScrollRestoreRef.current = container ? { key:current.key, scrollHeight:container.scrollHeight, scrollTop:container.scrollTop } : null
    setOlderConversationKey(current.key)
    setLoadingOlder(true); setError(null)
    const oldestTimestamp = thread[0].created_at
    const result = await selectWhatsAppMessages(query => {
      const numberScoped = current.numberId
        ? query.eq('whatsapp_number_id', current.numberId)
        : query.is('whatsapp_number_id', null)
      const scoped = numberScoped
        .lt('created_at', oldestTimestamp)
        .order('created_at', { ascending:false })
        .limit(THREAD_PAGE_SIZE)
      if (current.isGroup) return scoped.eq('phone', current.phone)
      if (current.chatLid) return scoped.eq('chat_lid', current.chatLid)
      if (current.contactPhone) return scoped.or(`phone.eq.${current.contactPhone},contact_phone.eq.${current.contactPhone}`)
      return scoped.eq('phone', current.phone)
    })
    if (result.error) {
      pendingScrollRestoreRef.current = null
      setError(`Não foi possível carregar as mensagens anteriores: ${result.error.message}`)
    } else {
      const batch = result.data ?? []
      if (!batch.length) pendingScrollRestoreRef.current = null
      setOlderMessages(existing => {
        const unique = new Map([...existing, ...batch].map(message => [message.id, message]))
        return Array.from(unique.values())
      })
      setHasOlder(batch.length === THREAD_PAGE_SIZE)
    }
    setLoadingOlder(false)
  }

  async function acceptSuggestion() { if (!suggestOpp || suggestBusy) return; setSuggestBusy(true); const { error:nextError } = await confirmSuggestion(suggestOpp); nextError ? setError('Não foi possível aplicar a sugestão.') : setSuggestOpp(null); setSuggestBusy(false) }
  async function rejectSuggestion() { if (!suggestOpp || suggestBusy) return; setSuggestBusy(true); const { error:nextError } = await dismissSuggestion(suggestOpp); nextError ? setError('Não foi possível descartar a sugestão.') : setSuggestOpp(null); setSuggestBusy(false) }
  async function postPayload(extra, target=current, sendingNumberId=replyNumberId) {
    const { data:sessionData } = E2E_BYPASS_AUTH ? { data:{ session:{ access_token:'e2e-token' } } } : await supabase.auth.getSession(); const token = sessionData.session?.access_token
    if (!token) throw new Error('Sessão inválida. Entre novamente.')
    const response = await fetch('/api/whatsapp?action=message', { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${token}` }, body:JSON.stringify({ patientId:target.patientId, contactId:target.contactId, phone:target.phone, chatLid:target.chatLid, contactPhone:target.contactPhone, isGroup:target.isGroup, conversationNumberId:target.numberId, conversationMessageId:target.last.id, whatsappNumberId:sendingNumberId, requestId:extra.requestId || crypto.randomUUID(), ...extra }) })
    const json = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(json.error || `HTTP ${response.status}`)
    if (!json.pending) {
      const refreshed = json.messageId ? await refreshMessagesByIds([json.messageId]) : false
      if (!refreshed) await reloadMessageWindow()
    }
    return json
  }
  async function saveReplyFromComposer() {
    const body = replyText.trim(), title = (replyTitle || '').trim()
    if (!body || !title) return
    const { data, error:nextError } = await createSavedReply(ownerId, title, body)
    if (nextError) { setError(`A resposta rápida não foi salva: ${nextError.message}`); setReplyTitle(null); return }
    if (data) setSavedReplies(items => [...items, data].sort((a, b) => a.title.localeCompare(b.title)))
    setReplyTitle(null)
  }
  function pickReply(reply) {
    setReplyText(reply.body); textSendRequestRef.current = null; setRepliesOpen(false)
    window.requestAnimationFrame(() => { const field = textRef.current; if (!field) return; field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight, 120)}px`; field.focus() })
  }
  async function retryMessage(message) {
    if (!message?.body || message.msg_type && message.msg_type !== 'text') { setError('O reenvio direto está disponível para mensagens de texto.'); return }
    setSending(true); setError(null)
    try { await postPayload({ text:message.body }) } catch (nextError) { setError(nextError.message) }
    setSending(false)
  }
  async function send(event) {
    event?.preventDefault?.(); const body = replyText.trim(); if (!body || !current || sending) return
    if (!replyNumberId) { setError('Nenhum número configurado. Acesse Configurações → WhatsApp.'); return }
    setSending(true); setError(null)
    const requestId = textSendRequestRef.current || crypto.randomUUID()
    textSendRequestRef.current = requestId
    try {
      const result = await postPayload({ text:body, requestId })
      if (result.pending) {
        setPendingSend({ requestId, whatsappNumberId:replyNumberId, payload:{ text:body }, target:current, kind:'text' })
        setError('O WhatsApp não confirmou o envio. Confira no celular antes de liberar uma nova tentativa.')
      } else { setPendingSend(null); textSendRequestRef.current = null; setReplyText(''); if (textRef.current) textRef.current.style.height = 'auto' }
    } catch (nextError) { setError(nextError.message) }
    setSending(false)
  }
  function resizeComposer(event) { setReplyText(event.target.value); textSendRequestRef.current = null; event.target.style.height = 'auto'; event.target.style.height = `${Math.min(event.target.scrollHeight, 120)}px` }
  function onComposerKeyDown(event) { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(event) } }
  async function sendMediaFile(file, type, target=current) {
    if (!target || uploading || sending) return
    if (!replyNumberId) { setError('Nenhum número configurado. Acesse Configurações → WhatsApp.'); return }
    setUploading(true); setError(null)
    let attempt = null
    try {
      const uploaded = await uploadWhatsAppMedia(file, ownerId, { type })
      const requestId = crypto.randomUUID()
      const payload = { type:uploaded.type, mediaUrl:uploaded.url, mediaMime:uploaded.mime, fileName:uploaded.fileName, caption:'' }
      attempt = { requestId, whatsappNumberId:replyNumberId, payload, target, kind:'media' }
      const result = await postPayload({ ...payload, requestId }, target)
      if (result.pending) {
        setPendingSend(attempt)
        setError('O WhatsApp não confirmou o envio do arquivo. Confira no celular antes de liberar uma nova tentativa.')
      } else setPendingSend(null)
    } catch (nextError) {
      if (attempt) setPendingSend(attempt)
      setError(attempt ? `${nextError.message} Confira no celular antes de liberar uma nova tentativa.` : nextError.message)
    }
    setUploading(false)
  }
  async function resolveAndRetryPending() {
    if (!pendingSend || sending || uploading) return
    setSending(true); setError(null)
    try {
      const { data:sessionData } = E2E_BYPASS_AUTH ? { data:{ session:{ access_token:'e2e-token' } } } : await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) throw new Error('Sessão inválida. Entre novamente.')
      const release = await fetch('/api/whatsapp?action=resolve-send-request', {
        method:'POST', headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${token}` },
        body:JSON.stringify({ requestId:pendingSend.requestId, whatsappNumberId:pendingSend.whatsappNumberId, resolution:'not_sent' }),
      })
      const released = await release.json().catch(() => ({}))
      if (!release.ok) throw new Error(released.error || `HTTP ${release.status}`)
      const result = await postPayload({ ...pendingSend.payload, requestId:pendingSend.requestId }, pendingSend.target, pendingSend.whatsappNumberId)
      if (result.pending) throw new Error('A nova tentativa também não foi confirmada. Confira novamente no celular.')
      if (pendingSend.kind === 'text') { textSendRequestRef.current = null; setReplyText(''); if (textRef.current) textRef.current.style.height = 'auto' }
      setPendingSend(null)
    } catch (nextError) { setError(nextError.message) }
    setSending(false)
  }
  function onPickFile(event) { const file = event.target.files?.[0]; event.target.value = ''; if (file) sendMediaFile(file, mediaTypeFromMime(file.type)) }
  async function toggleRecord() {
    if (recording) { recRef.current?.stop(); return }
    if (!current || !replyNumberId) { setError('Selecione uma conversa e um número para gravar.'); return }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) { setError('Gravação de áudio não é suportada neste navegador.'); return }
    const target = current
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio:true }); const mimeType = ['audio/ogg;codecs=opus','audio/webm;codecs=opus','audio/mp4','audio/webm'].find(type => { try { return MediaRecorder.isTypeSupported(type) } catch { return false } }); const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      chunksRef.current = []; recorder.ondataavailable = event => { if (event.data.size) chunksRef.current.push(event.data) }
      recorder.onstop = async () => { stream.getTracks().forEach(track => track.stop()); setRecording(false); const mime = recorder.mimeType || 'audio/webm'; const blob = new Blob(chunksRef.current, { type:mime }); if (blob.size) { const extension = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm'; await sendMediaFile(new File([blob], `voz-${Date.now()}.${extension}`, { type:mime }), 'audio', target) } }
      recRef.current = recorder; recorder.start(); setRecording(true)
    } catch { setError('Não foi possível acessar o microfone.') }
  }
  function appendEmoji(emoji) { setReplyText(text => text + emoji); window.requestAnimationFrame(() => textRef.current?.focus()) }
  function openContactModal(type) {
    setContactModal(type)
    setContactName(current?.name || formatPhone(current?.contactPhone || current?.phone) || '')
    setLeadTitle('')
    setSelectedPatientId('')
    setContactError(null)
  }
  async function addContactToFunnel() {
    if (!current?.contactId || contactBusy) return
    const conversationKey = current.key
    classificationConversationRef.current = conversationKey
    setContactBusy(true); setContactError(null)
    const result = await createWhatsAppContactLead(current.contactId, leadTitle)
    setContactBusy(false)
    if (result.error) { classificationConversationRef.current = null; setContactError(result.error); return }
    setContactModal(null)
    await reloadMessageWindow()
    setSelectedPhone(conversationKey)
    classificationConversationRef.current = null
  }
  async function convertCurrentContact(patientId = null) {
    if (!current?.contactId || contactBusy) return
    if (!patientId && !contactName.trim()) { setContactError('Informe o nome do novo paciente.'); return }
    setContactBusy(true); setContactError(null)
    const result = await convertContactToPatient(current.contactId, { patientId, name:contactName })
    setContactBusy(false)
    if (result.error) { setContactError(result.error); return }
    setContactModal(null)
    await reloadMessageWindow()
  }
  function openConversation(key) { textSendRequestRef.current = null; setSelectedPhone(key); setMobileListOpen(false) }
  function returnToConversationList() { setMobileListOpen(true); setShowEmoji(false); setRepliesOpen(false) }
  if (loading) return <div className="wa-loading"><span className="wa-spinner" />Carregando conversas…</div>
  const activeEmojiGroup = EMOJI_GROUPS.find(group => group.id === emojiGroup) || EMOJI_GROUPS[0]

  const offline = numberHealth.filter(item => !isWhatsAppNumberAvailable(item.number))
  const healthSummary = offline.length ? `${offline.map(item => item.number.label).join(', ')} ${offline.length > 1 ? 'desconectados' : 'desconectado'}` : numberHealth.length > 1 ? `${numberHealth.length} números conectados` : `${numberHealth[0]?.number.label} conectado`
  const unreadTotal = allConversations.filter(conversation => conversation.unreadCount && !conversation.archived).length
  const tabs = [['service','Atendimentos'],['unread','Não lidas'],['leads','Leads'],['patients','Pacientes'],['groups','Grupos'],...(allConversations.some(conversation => conversation.archived) || filterMode === 'archived' ? [['archived','Arquivadas']] : [])]
  const filtering = filterNumber !== 'all' || filterResponsible !== 'all'
  const showNumber = numbers.length > 1
  // Só vale destacar quem está sem responsável quando a clínica distribui conversas.
  const usesResponsible = allConversations.some(conversation => ownerName(conversation.numberId, conversation.assignedUserId))
  const openSettings = () => navigate('/app/settings?tab=whatsapp')
  const closePopovers = event => { if (event.key === 'Escape' && (showEmoji || repliesOpen)) { event.preventDefault(); setShowEmoji(false); setRepliesOpen(false); textRef.current?.focus() } }

  return <div className={`wa-inbox ${current && !mobileListOpen ? 'wa-has-chat' : 'wa-show-list'}`}>
    <aside className="wa-sidebar">
      <div className="wa-sidebar-top">
        <div className="wa-sidebar-title">
          <span className="wa-brand-icon" aria-label="WhatsApp"><WhatsAppGlyph size={22} title="" /></span>
          <div><h2>Conversas</h2><small>{historicalLoading ? 'Carregando histórico…' : `${allConversations.length} ${allConversations.length === 1 ? 'conversa' : 'conversas'}`}</small></div>
          <button type="button" className={`wa-icon-button ${refreshing ? 'is-spinning' : ''}`} onClick={refreshConversations} disabled={refreshing} title="Atualizar mensagens, nomes e fotos" aria-label="Atualizar conversas"><Icon name="refresh"/></button>
        </div>
        <div className="wa-search-row">
          <label className="wa-search"><Icon name="search"/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar conversa ou mensagem"/>{search && <button type="button" onClick={() => setSearch('')} aria-label="Limpar busca"><Icon name="close"/></button>}</label>
          <button type="button" className={`wa-icon-button wa-filter-toggle ${filtering ? 'is-active' : ''}`} onClick={() => filtering ? (setFilterNumber('all'), setFilterResponsible('all'), setFiltersOpen(false)) : setFiltersOpen(open => !open)} aria-expanded={filtersOpen || filtering} title={filtering ? 'Limpar filtros' : 'Filtrar por número ou equipe'} aria-label={filtering ? 'Limpar filtros' : 'Filtrar conversas'}><Icon name={filtering ? 'close' : 'filter'}/></button>
        </div>
        {(filtersOpen || filtering) && <div className="wa-filters">
          <label>Número<select value={filterNumber} onChange={event => setFilterNumber(event.target.value)} title="Filtrar por número"><option value="all">Todos os números</option>{selectableNumbers.map(number => <option key={number.id} value={number.id}>{number.label}</option>)}</select></label>
          {isAdmin && <label>Responsável<select value={filterResponsible} onChange={event => setFilterResponsible(event.target.value)} title="Monitorar por responsável"><option value="all">Toda a equipe</option>{members.map(member => <option key={member.user_id} value={member.user_id}>{memberLabel[member.user_id]}</option>)}<option value="unassigned">Sem responsável</option></select></label>}
        </div>}
        <div className="wa-queue-tabs" role="group" aria-label="Mostrar">{tabs.map(([id,label]) => <button type="button" key={id} aria-pressed={filterMode === id} className={filterMode === id ? 'is-active' : ''} onClick={() => setFilterMode(id)}>{label}{id === 'unread' && unreadTotal > 0 && <b aria-hidden="true">{unreadTotal}</b>}</button>)}</div>
      </div>
      <div className="wa-conversation-list" aria-label="Lista de conversas" onScroll={event => { const reach = Math.ceil((event.currentTarget.scrollTop + event.currentTarget.clientHeight) / 80) + 4; if (reach > listReach) setListReach(reach) }}>{conversations.length === 0 ? <div className="wa-list-empty"><strong>{search || filtering ? 'Nenhuma conversa encontrada' : 'Nada por aqui agora'}</strong><span>{search || filtering ? 'Mude a busca ou limpe os filtros.' : 'As conversas desta lista aparecem aqui assim que chegarem.'}</span></div> : conversations.map(conversation => {
        const responsible = ownerName(conversation.numberId, conversation.assignedUserId), active = conversation.key === selectedPhone
        const title = conversationTitle(conversation)
        const text = previewText(conversation.last)
        const preview = conversation.last.direction === 'outbound' ? `Você${conversation.last.reaction_emoji ? '' : ':'} ${text}` : conversation.isGroup ? `${participantIdentity(conversation.last).primary}: ${text}` : text
        return <button type="button" key={conversation.key} aria-current={active || undefined} className={`wa-conversation ${active ? 'is-active' : ''} ${conversation.unreadCount ? 'is-unread' : ''}`} onClick={() => openConversation(conversation.key)}>
          <Avatar name={conversation.avatarName} photo={conversation.photo} icon={conversation.isGroup ? 'group' : 'user'}/>
          <span className="wa-conversation-content">
            <span className="wa-conversation-line"><strong>{title}</strong><time>{fmtConversationTime(conversation.last.created_at)}</time></span>
            <span className="wa-conversation-line"><span className="wa-preview">{preview}</span>{conversation.unreadCount > 0 && <b className="wa-unread-badge" aria-label={`${conversation.unreadCount} não lidas`}>{conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}</b>}</span>
            <span className="wa-chips"><span className={`wa-chip-kind is-${conversation.kind}`}>{CONVERSATION_KIND_LABEL[conversation.kind]}</span>{showNumber && conversation.numberId && numberLabel[conversation.numberId] && <span>{numberLabel[conversation.numberId]}</span>}{responsible && <span className="wa-chip-owner">{responsible}</span>}{isAdmin && usesResponsible && !responsible && <span className="wa-chip-warning">Sem responsável</span>}</span>
          </span>
        </button>
      })}</div>
      {numberHealth.length > 0 && <div className={`wa-health ${offline.length ? 'has-offline' : ''}`} aria-label="Situação dos números">
        <button type="button" className="wa-health-summary" onClick={toggleHealthPanel} aria-expanded={!healthPanelMinimized}><i/><span>{healthSummary}</span><Icon name={healthPanelMinimized ? 'up' : 'down'}/></button>
        {!healthPanelMinimized && <ul>{numberHealth.map(item => {
          const online = isWhatsAppNumberAvailable(item.number)
          return <li key={item.number.id} className={online ? '' : 'is-offline'}><i/><div><strong>{item.number.label}</strong><small>{online ? (item.ageMinutes == null ? 'Conectado, nenhuma mensagem recebida ainda' : `Última recebida: ${healthAgeLabel(item.ageMinutes).toLowerCase()}`) : item.status === 'connecting' ? 'Conectando…' : 'Desconectado'}</small></div>{online ? <button type="button" onClick={() => syncToday(item.number.id)} disabled={refreshing} title="Buscar no WhatsApp as mensagens de hoje que não apareceram aqui" aria-label={`Recuperar mensagens de hoje de ${item.number.label}`}>Recuperar hoje</button> : isAdmin && <button type="button" onClick={openSettings}>Reconectar</button>}</li>
        })}</ul>}
      </div>}
    </aside>
    <section className="wa-chat">
      {/* No celular a lista já mostra o número desconectado; aqui tiraria espaço da conversa. */}
      {!narrow && unavailableActiveNumbers.length > 0 && dismissedUnavailableAlertKey !== unavailableAlertKey && <div className="wa-error" role="alert"><p><strong>{unavailableActiveNumbers.map(number => number.label).join(', ')}</strong> {unavailableActiveNumbers.length > 1 ? 'estão desconectados' : 'está desconectado'}. Mensagens novas não chegam aqui até reconectar.{!isAdmin && ' Peça a um administrador.'}</p>{isAdmin && <button type="button" onClick={openSettings}>Reconectar</button>}<button type="button" onClick={() => setDismissedUnavailableAlertKey(unavailableAlertKey)}>Agora não</button></div>}
      {realtimeState === 'offline' && <div className="wa-notice" role="status"><p>A atualização ao vivo caiu. As conversas estão sendo atualizadas a cada 30 segundos.</p></div>}
      {syncNotice && <div className="wa-success" role="status"><p>{syncNotice}</p><button type="button" className="is-icon" onClick={() => setSyncNotice(null)} aria-label="Fechar aviso"><Icon name="close"/></button></div>}
      {error && <div className="wa-error" role="alert"><p>{error}</p>{pendingSend && <button type="button" onClick={resolveAndRetryPending} disabled={sending || uploading}>Confirmo que não chegou e tentar novamente</button>}<button type="button" className="is-icon" onClick={() => setError(null)} aria-label="Fechar erro"><Icon name="close"/></button></div>}
      {!current ? <div className="wa-chat-empty"><WhatsAppGlyph size={44} title="" /><h3>Escolha uma conversa</h3><p>O histórico e o campo de resposta aparecem aqui.</p></div> : <>
      <header className="wa-chat-header">
        <button type="button" className="wa-icon-button wa-back" onClick={returnToConversationList} aria-label="Voltar para conversas"><Icon name="back"/></button>
        <Avatar name={current.avatarName} photo={current.photo} icon={current.isGroup ? 'group' : 'user'}/>
        <div className="wa-chat-person">
          <strong>{current.name || (current.isGroup ? 'Grupo sem nome' : 'Contato do WhatsApp')}</strong>
          <span>{current.isGroup ? 'Conversa em grupo' : (current.contactPhone ? formatPhone(current.contactPhone) : 'Telefone oculto pelo WhatsApp')}</span>
          {currentViewers.length > 0 && <span className="wa-collision-notice" role="status" title="Outra pessoa da equipe está com esta conversa aberta">{whatsappPresenceLabel(currentViewers)}</span>}
        </div>
        <div className="wa-chat-tags"><span className={`is-${current.kind}`}>{CONVERSATION_KIND_LABEL[current.kind]}</span>{ownerName(current.numberId, current.assignedUserId) && <span><Icon name="user"/>{ownerName(current.numberId, current.assignedUserId)}</span>}</div>
        {!current.isGroup && current.contactId && ['contact','lead'].includes(current.kind) && <div className="wa-contact-actions">
          {current.kind === 'contact' && <button type="button" className="is-main" onClick={() => openContactModal('lead')} title="Criar uma oportunidade no CRM" aria-label="Registrar oportunidade"><Icon name="plus"/><span className="wa-action-label">Oportunidade</span></button>}
          <button type="button" className={current.kind === 'lead' ? 'is-main' : ''} onClick={() => openContactModal('patient')} title="Cadastrar ou vincular a um paciente" aria-label="Registrar como paciente"><Icon name="user"/><span className="wa-action-label">Paciente</span></button>
        </div>}
      </header>
      {suggestOpp && <div className="wa-suggestion"><SuggestionBox opp={suggestOpp} disabled={suggestBusy} onAccept={acceptSuggestion} onReject={rejectSuggestion}/></div>}
      <WhatsAppThread ref={messagesRef} conversation={current} thread={thread} hasOlder={hasOlder} loadingOlder={loadingOlder} onLoadOlder={loadOlderMessages} onRetry={retryMessage} participantPhoto={participantPhoto} retryDisabled={sending || uploading || !currentReplyNumber}/>
      <form className="wa-composer" onSubmit={send} onKeyDown={closePopovers}>{!currentReplyNumber
        ? <div className="wa-reply-unavailable"><p><strong>O número desta conversa está indisponível.</strong> {isAdmin ? 'Reconecte-o para responder. Assim ninguém responde pelo número errado.' : 'Peça a um administrador para reconectá-lo.'}</p>{isAdmin && <button type="button" onClick={openSettings}>Abrir conexões</button>}</div>
        : <>
        <div className="wa-composer-row">
          <input ref={fileRef} type="file" accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip" hidden onChange={onPickFile}/>
          <button type="button" className="wa-icon-button" onClick={() => fileRef.current?.click()} disabled={uploading || recording} title="Anexar foto, vídeo ou documento" aria-label="Anexar arquivo"><Icon name="attach"/></button>
          <div className="wa-popover-anchor">
            <button type="button" className={`wa-icon-button ${showEmoji ? 'is-active' : ''}`} onClick={() => { setRepliesOpen(false); setShowEmoji(value => !value) }} aria-expanded={showEmoji} title="Emoji" aria-label="Inserir emoji"><Icon name="smile"/></button>
            {showEmoji && <div className="wa-popover wa-emoji-picker"><div className="wa-emoji-tabs">{EMOJI_GROUPS.map(group => <button key={group.id} type="button" aria-pressed={emojiGroup === group.id} onClick={() => setEmojiGroup(group.id)} title={group.label}>{group.icon}</button>)}</div><h3>{activeEmojiGroup.label}</h3><div className="wa-emoji-grid">{activeEmojiGroup.items.map((emoji, index) => <button key={`${emoji}-${index}`} type="button" onClick={() => appendEmoji(emoji)} aria-label={emoji}>{emoji}</button>)}</div></div>}
          </div>
          <div className="wa-popover-anchor">
            <button type="button" className={`wa-icon-button ${repliesOpen ? 'is-active' : ''}`} onClick={() => { setShowEmoji(false); setRepliesOpen(open => !open) }} aria-expanded={repliesOpen} title="Respostas rápidas" aria-label="Respostas rápidas"><Icon name="bolt"/></button>
            {repliesOpen && <div className="wa-popover wa-replies"><h3>Respostas rápidas</h3>{savedReplies.length ? <ul>{savedReplies.map(reply => <li key={reply.id}><button type="button" onClick={() => pickReply(reply)}><strong>{reply.title}</strong><span>{reply.body}</span></button></li>)}</ul> : <p>Escreva uma mensagem que você repete muito e salve aqui para usar com um toque.</p>}<button type="button" className="wa-replies-save" disabled={!replyText.trim()} onClick={() => { setRepliesOpen(false); setReplyTitle('') }}><Icon name="plus"/>Salvar o texto que está escrito</button></div>}
          </div>
          <textarea ref={textRef} rows="1" value={replyText} onChange={resizeComposer} onKeyDown={onComposerKeyDown} placeholder={uploading ? 'Enviando arquivo…' : recording ? 'Gravando áudio…' : 'Responder...'} aria-label="Mensagem" disabled={sending || uploading || recording}/>
          {replyText.trim()
            ? <button type="submit" className="wa-send-button" disabled={sending || uploading || recording} aria-label="Enviar mensagem" title="Enviar">{sending ? <span className="wa-spinner"/> : <Icon name="send"/>}</button>
            : <button type="button" className={`wa-send-button ${recording ? 'is-recording' : 'is-quiet'}`} onClick={toggleRecord} disabled={uploading} title={recording ? 'Parar e enviar' : 'Gravar áudio'} aria-label={recording ? 'Parar gravação' : 'Gravar áudio'}><Icon name={recording ? 'stop' : 'mic'}/></button>}
        </div>
        <div className="wa-reply-number"><span>Respondendo por</span> <strong>{currentReplyNumber.label}</strong></div>
        </>}
      </form>
    </>}</section>
    <Modal open={replyTitle !== null} onClose={() => setReplyTitle(null)} title="Salvar resposta rápida" width={440} trackDirty={false}>
      <form className="wa-contact-modal" onSubmit={event => { event.preventDefault(); saveReplyFromComposer() }}>
        <p className="wa-reply-sample">{replyText}</p>
        <FInput label="Nome para encontrar depois" value={replyTitle || ''} onChange={setReplyTitle} placeholder="Ex.: Endereço da clínica" />
        <div className="wa-contact-modal-actions"><Btn type="button" variant="ghost" onClick={() => setReplyTitle(null)}>Cancelar</Btn><Btn type="submit" disabled={!(replyTitle || '').trim()}>Salvar resposta</Btn></div>
      </form>
    </Modal>
    <Modal open={contactModal === 'lead'} onClose={() => !contactBusy && setContactModal(null)} title="Registrar oportunidade" width={440}>
      <div className="wa-contact-modal">
        <p>Será criada uma oportunidade em <strong>Primeiro contato</strong>. Isso não cadastra a pessoa como paciente.</p>
        {contactError && <div className="wa-contact-modal-error" role="alert">{contactError}</div>}
        <FInput label="Interesse / oportunidade" value={leadTitle} onChange={setLeadTitle} placeholder="Ex.: Rinoplastia" />
        <div className="wa-contact-modal-actions"><Btn variant="ghost" onClick={() => setContactModal(null)} disabled={contactBusy}>Cancelar</Btn><Btn onClick={addContactToFunnel} disabled={contactBusy}>{contactBusy ? 'Registrando…' : 'Registrar oportunidade'}</Btn></div>
      </div>
    </Modal>
    <Modal open={contactModal === 'patient'} onClose={() => !contactBusy && setContactModal(null)} title="Registrar como paciente" width={480}>
      <div className="wa-contact-modal">
        <p>Crie um paciente somente após confirmar a identidade, ou vincule esta conversa a um cadastro existente.</p>
        {contactError && <div className="wa-contact-modal-error" role="alert">{contactError}</div>}
        <FInput label="Nome do novo paciente" value={contactName} onChange={setContactName} placeholder="Nome completo" />
        <Btn onClick={() => convertCurrentContact()} disabled={contactBusy || !contactName.trim()}>{contactBusy ? 'Salvando…' : 'Criar novo paciente'}</Btn>
        <div className="wa-contact-divider"><span>ou vincule a um cadastro existente</span></div>
        <PatientSelector userId={ownerId} value={selectedPatientId} onChange={id => setSelectedPatientId(id)} label="Paciente existente" />
        <div className="wa-contact-modal-actions"><Btn variant="ghost" onClick={() => setContactModal(null)} disabled={contactBusy}>Cancelar</Btn><Btn onClick={() => convertCurrentContact(selectedPatientId)} disabled={contactBusy || !selectedPatientId}>Vincular selecionado</Btn></div>
      </div>
    </Modal>
  </div>
}
