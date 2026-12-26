import { useEffect, useMemo, useRef, useState } from 'react'
import { IrisMessage } from './IrisMessage.jsx'
import { IrisHistory } from './IrisHistory.jsx'
import { ChatIcon } from './IrisChatIcons.jsx'
import { buildFinancialBrain } from '../ai/financialBrain.js'
import {
  createFinancialConversation,
  deleteFinancialConversation,
  executeAgendaAction,
  getFinancialAssistantAudit,
  getFinancialConversationMessages,
  getFinancialConversations,
  queryFinancialAssistant,
  recordAssistantActionDecision,
  saveFinancialMessageFeedback,
  updateFinancialConversation,
} from '../lib/aiClient.js'
import './IrisChat.css'

const QUESTIONS = ['Qual foi meu lucro este mês?', 'Quais pacientes têm pagamento em atraso?', 'O que tenho na agenda esta semana?']
// Pedidos que gravam: só preenchem a caixa, para a pessoa completar.
const REQUESTS = [
  { label:'Marcar uma consulta', text:'Marque uma consulta para ' },
  { label:'Registrar um recebimento', text:'Registre o recebimento de ' },
  { label:'Lançar uma despesa', text:'Lance uma despesa de ' },
]
const INITIAL_MESSAGE = { role:'assistant', content:'Sou a Íris, a assistente do SurgiMetrics. Posso responder sobre lucro, caixa, metas, riscos e previsões.', meta:{ source:'local', mode:'welcome', reason:'', evidence:[] } }

export function CopilotWidget({ data, onAgendaChanged }) {
  const [open, setOpen] = useState(false)
  // O cérebro é necessário apenas para uma conversa aberta. Montá-lo no boot
  // fazia cada tela recalcular todo o contexto financeiro sem o usuário usar a IA.
  const brain = useMemo(() => (open ? buildFinancialBrain(data) : null), [data, open])
  const [loaded, setLoaded] = useState(false)
  const [loadingConversations, setLoadingConversations] = useState(false)
  const [conversations, setConversations] = useState([])
  const [activeConversationId, setActiveConversationId] = useState('')
  const [view, setView] = useState('chat')
  const [wide, setWide] = useState(false)
  const [notice, setNotice] = useState('')
  const [restoring, setRestoring] = useState(false)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [messages, setMessages] = useState([INITIAL_MESSAGE])
  const [copiedMessageId, setCopiedMessageId] = useState('')
  const [feedbackBusyId, setFeedbackBusyId] = useState('')
  const [actionBusyId, setActionBusyId] = useState('')
  const [pendingQuestion, setPendingQuestion] = useState('')
  const [auditEvents, setAuditEvents] = useState([])
  const [loadingAudit, setLoadingAudit] = useState(false)
  const threadRef = useRef(null)
  const inputRef = useRef(null)
  const launcherRef = useRef(null)
  const wasOpen = useRef(false)
  const activeRef = useRef('')
  activeRef.current = activeConversationId

  // Leva a última pergunta ao topo: a resposta é lida do começo, não do fim.
  useEffect(() => {
    const thread = threadRef.current
    const last = thread && [...thread.querySelectorAll('[data-role="user"]')].pop()
    if (last) thread.scrollTo({ top:last.offsetTop - 16, behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [messages.length, open, sending, view, restoring])

  useEffect(() => {
    if (open && view === 'chat' && window.matchMedia('(min-width: 1024px)').matches) inputRef.current?.focus()
    if (!open && wasOpen.current) launcherRef.current?.focus({ preventScroll:true })
    wasOpen.current = open
  }, [open, view, activeConversationId])

  useEffect(() => {
    const field = inputRef.current
    if (!field) return
    field.style.height = 'auto'
    field.style.height = `${Math.min(field.scrollHeight, 160)}px`
  }, [input, open, view])

  const loadConversations = async () => {
    if (loaded || loadingConversations) return
    setLoadingConversations(true)
    try { const result = await getFinancialConversations(); setConversations(sortConversations(result.conversations || [])) }
    catch { /* mantém o modo limitado */ }
    finally { setLoaded(true); setLoadingConversations(false) }
  }

  // Pedido de fora do chat (apresentação guiada, tela de Anúncios): sempre abre, nunca fecha.
  // Com `detail.question`, a pergunta já segue em uma conversa nova.
  useEffect(() => {
    const openFromShow = event => { setOpen(true); loadConversations(); if (event.detail?.question) setPendingQuestion(event.detail.question) }
    const closeFromShow = () => setOpen(false)
    window.addEventListener('surgimetrics:open-copilot', openFromShow)
    window.addEventListener('surgimetrics:close-copilot', closeFromShow)
    return () => {
      window.removeEventListener('surgimetrics:open-copilot', openFromShow)
      window.removeEventListener('surgimetrics:close-copilot', closeFromShow)
    }
  })

  const openCopilot = () => { setOpen(true); loadConversations() }

  const selectConversation = async conversation => {
    if (!conversation?.id || sending) return
    setView('chat'); setNotice('')
    if (conversation.id === activeConversationId) return
    setActiveConversationId(conversation.id); activeRef.current = conversation.id
    setMessages([INITIAL_MESSAGE]); setRestoring(true)
    try {
      const result = await getFinancialConversationMessages(conversation.id)
      if (activeRef.current !== conversation.id) return
      const restored = (result.messages || []).map(message => ({
        id:message.id,
        role:message.role,
        content:message.content,
        meta:message.role === 'assistant' ? { source:message.source, mode:message.mode, reason:message.reason, evidence:message.evidence || [], requestId:message.request_id, messageId:message.id, persisted:true, feedback:message.feedback ?? null } : undefined,
      }))
      setMessages([INITIAL_MESSAGE, ...restored])
    } catch { if (activeRef.current === conversation.id) setNotice('Não foi possível abrir as mensagens desta conversa. Tente de novo em instantes.') }
    finally { if (activeRef.current === conversation.id) setRestoring(false) }
  }

  // A conversa só é gravada quando a primeira pergunta é enviada.
  const newConversation = () => {
    if (sending) return
    activeRef.current = ''
    setActiveConversationId(''); setMessages([INITIAL_MESSAGE]); setRestoring(false); setNotice(''); setView('chat')
  }

  const renameConversation = async (conversation, value) => {
    const title = value.trim()
    if (!title) return false
    try { replaceConversation((await updateFinancialConversation('rename-conversation', { conversationId:conversation.id, title })).conversation); setNotice(''); return true }
    catch { setNotice('Não foi possível renomear a conversa. O nome anterior foi mantido.'); return false }
  }

  const togglePin = async conversation => {
    try { replaceConversation((await updateFinancialConversation('pin-conversation', { conversationId:conversation.id, isPinned:!conversation.is_pinned })).conversation); setNotice('') }
    catch { setNotice('Não foi possível fixar ou desafixar a conversa.') }
  }

  const removeConversation = async conversation => {
    try {
      await deleteFinancialConversation(conversation.id)
      setConversations(current => current.filter(item => item.id !== conversation.id)); setNotice('')
      if (conversation.id === activeRef.current) { activeRef.current = ''; setActiveConversationId(''); setMessages([INITIAL_MESSAGE]); setRestoring(false) }
    } catch { setNotice('Não foi possível excluir a conversa. Ela continua na lista.') }
  }

  const replaceConversation = conversation => setConversations(current => sortConversations(current.map(item => item.id === conversation.id ? { ...item, ...conversation } : item)))

  const loadAudit = async () => {
    if (loadingAudit) return
    setLoadingAudit(true)
    try { const result = await getFinancialAssistantAudit(); setAuditEvents(Array.isArray(result.events) ? result.events : []) }
    catch { setAuditEvents([]) }
    finally { setLoadingAudit(false) }
  }

  const send = async (presetQuestion, { fresh = false } = {}) => {
    const question = (presetQuestion || input).trim()
    if (!question || sending || (restoring && !fresh)) return
    setNotice('')
    if (fresh) { activeRef.current = ''; setActiveConversationId(''); setRestoring(false); setView('chat') }
    let conversationId = fresh ? '' : activeConversationId
    if (!conversationId) {
      try {
        const created = await createFinancialConversation(); conversationId = created.conversation.id
        setActiveConversationId(conversationId); setConversations(current => sortConversations([created.conversation, ...current]))
      } catch { /* uma resposta local ainda pode ser exibida */ }
    }
    const history = fresh ? [INITIAL_MESSAGE] : messages
    setMessages([...history, { role:'user', content:question }]); if (!fresh) setInput(''); setSending(true)
    try {
      const result = await queryFinancialAssistant({ question, brain, history, conversationId })
      const localMessageId = createLocalMessageId()
      setMessages(current => [...current, { id:localMessageId, role:'assistant', content:result.answer, meta:{ source:result.source, mode:result.mode, reason:result.reason, evidence:result.evidence, requestId:result.requestId, question, messageId:result.assistantMessageId || '', persisted:Boolean(result.assistantMessageId), feedback:null, pendingAction:result.pendingAction || null } }])
      if (result.conversation) replaceConversation(result.conversation)
    } finally { setSending(false) }
  }

  // Espera o contexto (`brain`) existir: ele só é montado com a conversa aberta.
  useEffect(() => {
    if (!pendingQuestion || !brain || sending) return
    setPendingQuestion('')
    send(pendingQuestion, { fresh:true })
  }, [pendingQuestion, brain, sending])

  const confirmAgendaAction = async message => {
    const action = message.meta?.pendingAction
    if (!action?.action || actionBusyId) return
    const messageId = message.id || message.meta?.messageId || message.content
    setActionBusyId(messageId)
    try {
      const confirmationToken = `copilot:${String(messageId)}`
      const result = await executeAgendaAction(action.action, { ...action.details, confirmation_token:confirmationToken })
      let refreshError = ''
      try { await onAgendaChanged?.() } catch (error) { refreshError = error.message || 'A Agenda será atualizada ao recarregar a página.' }
      const suffix = refreshError ? `Ação executada com sucesso. ${refreshError}` : 'Ação executada com sucesso.'
      setMessages(current => current.map(item => sameMessage(item, message) ? settle(item, refreshError ? 'warning' : 'success', suffix, { pendingAction:null, actionResult:result }) : item))
    } catch (error) {
      setMessages(current => current.map(item => sameMessage(item, message) ? settle(item, 'error', error.message || 'Não foi possível executar a ação.', { actionError:true }) : item))
    } finally { setActionBusyId('') }
  }

  const refuseAgendaAction = async message => {
    const action = message.meta?.pendingAction
    if (!action?.action || actionBusyId) return
    const messageId = message.id || message.meta?.messageId || message.content
    setActionBusyId(messageId)
    try {
      await recordAssistantActionDecision({ decision:'refused', agendaAction:action.action, details:action.details || {}, conversationId:activeConversationId })
    } catch { /* a recusa local continua válida mesmo se o log estiver indisponível */ }
    setMessages(current => current.map(item => sameMessage(item, message) ? settle(item, 'neutral', 'Ação recusada. Nenhum dado foi alterado.', { pendingAction:null, actionRefused:true }) : item))
    setActionBusyId('')
  }

  const copyMessage = async message => {
    try { await navigator.clipboard.writeText(message.content); setCopiedMessageId(message.id || message.meta?.messageId || message.content); setTimeout(() => setCopiedMessageId(''), 1800) } catch { /* clipboard bloqueado pelo navegador */ }
  }

  const shareMessage = async message => {
    const title = 'Resposta da Íris'
    if (navigator.share) {
      try { await navigator.share({ title, text:message.content }); return } catch { return }
    }
    copyMessage(message)
  }

  const giveFeedback = async (message, feedback) => {
    const localMessageId = message.id || message.meta?.messageId
    const persistedMessageId = message.meta?.persisted ? (message.meta?.messageId || message.id) : ''
    if (!localMessageId || feedbackBusyId) return
    const previous = message.meta?.feedback ?? null
    const next = previous === feedback ? null : feedback
    const isTarget = item => (item.id || item.meta?.messageId) === localMessageId
    setMessages(current => current.map(item => isTarget(item) ? { ...item, meta:{ ...item.meta, feedback:next } } : item))
    if (!persistedMessageId) return
    setFeedbackBusyId(localMessageId)
    try { await saveFinancialMessageFeedback(persistedMessageId, next) }
    catch { setMessages(current => current.map(item => isTarget(item) ? { ...item, meta:{ ...item.meta, feedback:previous } } : item)) }
    finally { setFeedbackBusyId('') }
  }

  const thread = messages.filter(message => message.meta?.mode !== 'welcome')
  const isWelcome = thread.length === 0 && !sending && !restoring && !notice
  const title = conversations.find(item => item.id === activeConversationId)?.title
  const showHistory = () => { setNotice(''); setView('history'); loadAudit() }
  const complete = text => { setInput(text); inputRef.current?.focus() }
  const onPanelKey = event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    if (view === 'history') setView('chat'); else setOpen(false)
  }

  if (!open) return <button ref={launcherRef} type="button" className="iris-launcher" data-tour="iris" onClick={openCopilot} title="Falar com a Íris" aria-label="Falar com a Íris"><img src="/assets/iris/rosto.svg" alt="" /></button>

  return <div className={`iris-chat${wide ? ' is-wide' : ''}`} role="dialog" aria-label="Conversa com a Íris" onKeyDown={onPanelKey}>
    <header className="iris-chat__top">
      <div className="iris-chat__bar">
        {view === 'history'
          ? <button type="button" onClick={() => setView('chat')}><ChatIcon name="back" />Voltar à conversa</button>
          : <button type="button" onClick={showHistory}><ChatIcon name="history" />Conversas</button>}
        {(view === 'history' || !isWelcome) && <button type="button" onClick={newConversation} disabled={sending}><ChatIcon name="plus" />Nova conversa</button>}
        <span />
        <button type="button" className="is-icon iris-chat__resize" onClick={() => setWide(current => !current)} aria-pressed={wide} aria-label={wide ? 'Reduzir a conversa' : 'Ampliar a conversa'} title={wide ? 'Reduzir' : 'Ampliar'}><ChatIcon name={wide ? 'shrink' : 'expand'} /></button>
        <button type="button" className="is-icon" onClick={() => setOpen(false)} aria-label="Fechar a conversa" title="Fechar"><ChatIcon name="close" /></button>
      </div>
      {view === 'chat' && (isWelcome
        ? <div className="iris-chat__hello"><div><h2>O que vamos resolver agora?</h2><p>Eu sou a Íris. Consulto os dados da clínica e deixo registros prontos para você conferir.</p></div><img src="/assets/iris/explicando.svg" alt="" /></div>
        : <div className="iris-chat__who"><img src="/assets/iris/rosto.svg" alt="" /><h2>{title && title !== 'Nova conversa' ? title : 'Íris'}</h2></div>)}
    </header>

    {view === 'history'
      ? <IrisHistory conversations={conversations} activeId={activeConversationId} loading={loadingConversations} notice={notice} events={auditEvents} loadingEvents={loadingAudit} onSelect={selectConversation} onRename={renameConversation} onPin={togglePin} onDelete={removeConversation} />
      : <>
        <div className="iris-chat__thread" ref={threadRef}>
          {isWelcome && <div className="iris-start">
            <h3>Pergunte</h3>
            <ul>{QUESTIONS.map(item => <li key={item}><button type="button" onClick={() => send(item)}><ChatIcon name="chat" />{item}</button></li>)}</ul>
            <h3>Peça para eu fazer</h3>
            <p>Você completa a frase, confere os dados e só então confirma.</p>
            <ul>{REQUESTS.map(item => <li key={item.label}><button type="button" onClick={() => complete(item.text)}><ChatIcon name="pencil" />{item.label}</button></li>)}</ul>
          </div>}
          {notice && <p className="iris-outcome is-error" role="alert">{notice}</p>}
          {restoring && <p className="iris-wait" role="status">Abrindo a conversa…</p>}
          {thread.map((message, index) => <IrisMessage key={`${message.id || message.role}-${index}`} message={message} data={data} copied={copiedMessageId === keyOf(message)} busy={actionBusyId === keyOf(message)} onCopy={() => copyMessage(message)} onShare={() => shareMessage(message)} onFeedback={value => giveFeedback(message, value)} onConfirm={() => confirmAgendaAction(message)} onRefuse={() => refuseAgendaAction(message)} />)}
          {sending && <p className="iris-wait" role="status"><i /><i /><i />Consultando os dados da clínica</p>}
        </div>
        <form className="iris-composer" onSubmit={event => { event.preventDefault(); send() }}>
          <div>
            <textarea ref={inputRef} rows={1} value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} placeholder="Pergunte ou peça algo à Íris" aria-label="Mensagem para a Íris" />
            <button type="submit" disabled={!input.trim() || sending || restoring} aria-label="Enviar" title="Enviar"><ChatIcon name="send" /></button>
          </div>
          <p>A Íris só grava depois que você confirma.</p>
        </form>
      </>}
  </div>
}

const keyOf = message => message.id || message.meta?.messageId || message.content
const sameMessage = (item, message) => item === message || (Boolean(item.id) && item.id === message.id)
// O resultado também entra no conteúdo: é o que a IA lê como histórico.
function settle(item, tone, text, meta) {
  return { ...item, content:`${item.content}\n\n${text}`, meta:{ ...item.meta, baseContent:item.meta?.baseContent ?? item.content, outcome:{ tone, text }, ...meta } }
}
function sortConversations(items) { return [...items].sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned)) || new Date(b.updated_at || 0) - new Date(a.updated_at || 0)) }
function createLocalMessageId() { return `local-${Date.now()}-${Math.random().toString(36).slice(2)}` }
