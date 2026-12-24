import { useEffect, useMemo, useRef, useState } from 'react'
import { C, base } from '../theme.js'
import { NavIcon } from './NavIcon.jsx'
import { AssistantVisualizations } from './AssistantVisualizations.jsx'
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

const QUICK_QUESTIONS = ['Qual foi meu lucro este mês?', 'Qual procedimento é mais lucrativo?', 'O que preciso fazer esta semana?']
const INITIAL_MESSAGE = { role:'assistant', content:'Sou o copiloto do SurgiMetrics. Posso responder sobre lucro, caixa, metas, riscos e previsões.', meta:{ source:'local', mode:'welcome', reason:'', evidence:[] } }

export function CopilotWidget({ data, onAgendaChanged }) {
  const isMobile = typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  const [open, setOpen] = useState(false)
  // O cérebro é necessário apenas para uma conversa aberta. Montá-lo no boot
  // fazia cada tela recalcular todo o contexto financeiro sem o usuário usar a IA.
  const brain = useMemo(() => (open ? buildFinancialBrain(data) : null), [data, open])
  const [loaded, setLoaded] = useState(false)
  const [loadingConversations, setLoadingConversations] = useState(false)
  const [conversations, setConversations] = useState([])
  const [activeConversationId, setActiveConversationId] = useState('')
  const [conversationMenuId, setConversationMenuId] = useState('')
  const [renamingId, setRenamingId] = useState('')
  const [renameValue, setRenameValue] = useState('')
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [messages, setMessages] = useState([INITIAL_MESSAGE])
  const [copiedMessageId, setCopiedMessageId] = useState('')
  const [feedbackBusyId, setFeedbackBusyId] = useState('')
  const [actionBusyId, setActionBusyId] = useState('')
  const [auditEvents, setAuditEvents] = useState([])
  const [showAudit, setShowAudit] = useState(false)
  const [loadingAudit, setLoadingAudit] = useState(false)
  const bottomRef = useRef(null)

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior:'smooth' }) }, [messages, open, sending])

  const loadConversations = async () => {
    if (loaded || loadingConversations) return
    setLoadingConversations(true)
    try { const result = await getFinancialConversations(); setConversations(sortConversations(result.conversations || [])) }
    catch { /* mantém o modo limitado */ }
    finally { setLoaded(true); setLoadingConversations(false) }
  }

  // Pedido de fora do chat (apresentação guiada): sempre abre, nunca fecha.
  useEffect(() => {
    const openFromShow = () => { setOpen(true); loadConversations() }
    window.addEventListener('surgimetrics:open-copilot', openFromShow)
    return () => window.removeEventListener('surgimetrics:open-copilot', openFromShow)
  })

  const openCopilot = () => { setOpen(current => !current); if (!open) loadConversations() }

  const selectConversation = async conversation => {
    if (!conversation?.id || conversation.id === activeConversationId || sending) return
    setConversationMenuId(''); setActiveConversationId(conversation.id); setMessages([INITIAL_MESSAGE])
    try {
      const result = await getFinancialConversationMessages(conversation.id)
      const restored = (result.messages || []).map(message => ({
        id:message.id,
        role:message.role,
        content:message.content,
        meta:message.role === 'assistant' ? { source:message.source, mode:message.mode, reason:message.reason, evidence:message.evidence || [], requestId:message.request_id, messageId:message.id, persisted:true, feedback:message.feedback ?? null } : undefined,
      }))
      setMessages([INITIAL_MESSAGE, ...restored])
    } catch { /* a saudação permite continuar mesmo se a memória estiver indisponível */ }
  }

  const newConversation = async () => {
    if (sending) return
    try {
      const result = await createFinancialConversation()
      const conversation = result.conversation
      setConversations(current => sortConversations([conversation, ...current.filter(item => item.id !== conversation.id)]))
      setConversationMenuId(''); setActiveConversationId(conversation.id); setMessages([INITIAL_MESSAGE])
    } catch { setActiveConversationId(''); setMessages([INITIAL_MESSAGE]) }
  }

  const renameConversation = async conversation => {
    const title = renameValue.trim()
    if (!title || !conversation?.id) return
    try {
      const result = await updateFinancialConversation('rename-conversation', { conversationId:conversation.id, title })
      replaceConversation(result.conversation)
      setRenamingId(''); setConversationMenuId('')
    } catch { /* mantém o nome anterior e deixa o usuário tentar novamente */ }
  }

  const togglePin = async conversation => {
    try {
      const result = await updateFinancialConversation('pin-conversation', { conversationId:conversation.id, isPinned:!conversation.is_pinned })
      replaceConversation(result.conversation); setConversationMenuId('')
    } catch { /* mantém o estado anterior */ }
  }

  const removeConversation = async conversation => {
    if (!conversation?.id || !window.confirm(`Excluir a conversa “${conversation.title || 'Nova conversa'}”?`)) return
    try {
      await deleteFinancialConversation(conversation.id)
      const remaining = conversations.filter(item => item.id !== conversation.id)
      setConversations(sortConversations(remaining)); setConversationMenuId('')
      if (conversation.id === activeConversationId) {
        setActiveConversationId(''); setMessages([INITIAL_MESSAGE])
        if (remaining[0]) selectConversation(remaining[0])
      }
    } catch { /* a conversa permanece visível se a exclusão falhar */ }
  }

  const replaceConversation = conversation => setConversations(current => sortConversations(current.map(item => item.id === conversation.id ? { ...item, ...conversation } : item)))

  const loadAudit = async () => {
    if (loadingAudit) return
    setLoadingAudit(true)
    try { const result = await getFinancialAssistantAudit(); setAuditEvents(Array.isArray(result.events) ? result.events : []) }
    catch { setAuditEvents([]) }
    finally { setLoadingAudit(false) }
  }

  const send = async presetQuestion => {
    const question = (presetQuestion || input).trim()
    if (!question || sending) return
    let conversationId = activeConversationId
    if (!conversationId) {
      try {
        const created = await createFinancialConversation(); conversationId = created.conversation.id
        setActiveConversationId(conversationId); setConversations(current => sortConversations([created.conversation, ...current]))
      } catch { /* uma resposta local ainda pode ser exibida */ }
    }
    const history = messages
    setMessages(current => [...current, { role:'user', content:question }]); setInput(''); setSending(true)
    try {
      const result = await queryFinancialAssistant({ question, brain, history, conversationId })
      const localMessageId = createLocalMessageId()
      setMessages(current => [...current, { id:localMessageId, role:'assistant', content:result.answer, meta:{ source:result.source, mode:result.mode, reason:result.reason, evidence:result.evidence, requestId:result.requestId, question, messageId:result.assistantMessageId || '', persisted:Boolean(result.assistantMessageId), feedback:null, pendingAction:result.pendingAction || null } }])
      if (result.conversation) replaceConversation(result.conversation)
    } finally { setSending(false) }
  }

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
      const suffix = refreshError ? `\n\n✅ Ação executada com sucesso. ⚠️ ${refreshError}` : '\n\n✅ Ação executada com sucesso.'
      setMessages(current => current.map(item => item === message ? { ...item, content:`${item.content}${suffix}`, meta:{ ...item.meta, pendingAction:null, actionResult:result } } : item))
    } catch (error) {
      setMessages(current => current.map(item => item === message ? { ...item, content:`${item.content}\n\n⚠️ ${error.message || 'Não foi possível executar a ação.'}`, meta:{ ...item.meta, actionError:true } } : item))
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
    setMessages(current => current.map(item => item === message ? { ...item, content:`${item.content}\n\n↩️ Ação recusada. Nenhum dado foi alterado.`, meta:{ ...item.meta, pendingAction:null, actionRefused:true } } : item))
    setActionBusyId('')
  }

  const copyMessage = async message => {
    try { await navigator.clipboard.writeText(message.content); setCopiedMessageId(message.id || message.meta?.messageId || message.content); setTimeout(() => setCopiedMessageId(''), 1800) } catch { /* clipboard bloqueado pelo navegador */ }
  }

  const shareMessage = async message => {
    const title = 'Resposta do copiloto financeiro'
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
    const sameMessage = item => (item.id || item.meta?.messageId) === localMessageId
    setMessages(current => current.map(item => sameMessage(item) ? { ...item, meta:{ ...item.meta, feedback:next } } : item))
    if (!persistedMessageId) return
    setFeedbackBusyId(localMessageId)
    try { await saveFinancialMessageFeedback(persistedMessageId, next) }
    catch { setMessages(current => current.map(item => sameMessage(item) ? { ...item, meta:{ ...item.meta, feedback:previous } } : item)) }
    finally { setFeedbackBusyId('') }
  }

  const pinned = conversations.filter(item => item.is_pinned)
  const recent = conversations.filter(item => !item.is_pinned)

  return <>
    <button type="button" data-tour="coruja" onClick={openCopilot} style={{ position:'fixed', right:24, bottom:isMobile ? 'calc(74px + env(safe-area-inset-bottom))' : 24, width:62, height:62, borderRadius:20, border:`1px solid ${C.borderBright}`, background:C.surface, display:'grid', placeItems:'center', padding:6, cursor:'pointer', boxShadow:'0 18px 45px rgba(15, 23, 42, 0.35)', zIndex:60 }} title={open ? 'Fechar copiloto' : 'Abrir copiloto'}><img src="/assets/coruja-analitica.png" alt="Coruja analítica SurgiMetrics" style={{ width:'100%', height:'100%', objectFit:'cover', borderRadius:14 }} /></button>
    {open && <div style={{ position:'fixed', right:24, bottom:isMobile ? 'calc(148px + env(safe-area-inset-bottom))' : 98, width:'min(820px, calc(100vw - 32px))', height:isMobile ? 'min(700px, calc(100vh - 220px))' : 'min(700px, calc(100vh - 140px))', borderRadius:24, border:`1px solid ${C.borderBright}`, background:C.card, boxShadow:'0 26px 80px rgba(15, 23, 42, 0.45)', zIndex:60, display:'flex', flexDirection:'column', overflow:'hidden' }}>
      <header style={{ padding:'16px 18px', borderBottom:`1px solid ${C.border}`, background:`radial-gradient(circle at top right, ${C.cyan}22, transparent 40%), linear-gradient(180deg, ${C.surface}, ${C.card})` }}><div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:12 }}><div style={{ display:'flex', alignItems:'center', gap:10 }}><AssistantPortrait /><div><div style={{ fontSize:11, color:C.textSub, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.08em' }}>Copiloto financeiro</div><div style={{ color:C.text, fontWeight:800, marginTop:3 }}>Coruja analítica do SurgiMetrics</div></div></div><button type="button" onClick={() => setOpen(false)} style={iconButtonStyle}>×</button></div></header>
      <div style={{ display:'grid', gridTemplateColumns:isMobile ? '1fr' : '250px 1fr', minHeight:0, flex:1 }}>
        <aside style={{ borderRight:isMobile ? 'none' : `1px solid ${C.border}`, borderBottom:isMobile ? `1px solid ${C.border}` : 'none', padding:12, overflowY:'auto', maxHeight:isMobile ? 190 : 'none', background:C.card }}>
          <button type="button" onClick={newConversation} style={{ width:'100%', padding:'10px 12px', borderRadius:10, border:`1px solid ${C.accent}66`, background:`${C.accent}18`, color:C.text, cursor:'pointer', fontWeight:700, fontSize:12, textAlign:'left' }}>＋ Nova conversa</button>
          <button type="button" onClick={() => { setShowAudit(current => !current); if (!showAudit) loadAudit() }} style={{ width:'100%', marginTop:8, padding:'9px 12px', borderRadius:10, border:`1px solid ${showAudit ? C.accent : C.border}`, background:showAudit ? `${C.accent}18` : 'transparent', color:showAudit ? C.text : C.textSub, cursor:'pointer', fontWeight:700, fontSize:12, textAlign:'left' }}>◷ Auditoria do agente</button>
          {showAudit && <AuditPanel events={auditEvents} loading={loadingAudit} onRefresh={loadAudit} />}
          {!showAudit && <>
          <div style={sectionLabel}>Fixadas</div>
          {pinned.map(item => <ConversationRow key={item.id} conversation={item} active={item.id === activeConversationId} menuOpen={conversationMenuId === item.id} renaming={renamingId === item.id} renameValue={renameValue} onSelect={selectConversation} onMenu={() => setConversationMenuId(conversationMenuId === item.id ? '' : item.id)} onRenameStart={() => { setRenamingId(item.id); setRenameValue(item.title || '') }} onRenameChange={setRenameValue} onRename={() => renameConversation(item)} onPin={() => togglePin(item)} onDelete={() => removeConversation(item)} />)}
          {pinned.length === 0 && <div style={emptySection}>Nenhuma conversa fixada.</div>}
          <div style={sectionLabel}>Recentes</div>
          {recent.map(item => <ConversationRow key={item.id} conversation={item} active={item.id === activeConversationId} menuOpen={conversationMenuId === item.id} renaming={renamingId === item.id} renameValue={renameValue} onSelect={selectConversation} onMenu={() => setConversationMenuId(conversationMenuId === item.id ? '' : item.id)} onRenameStart={() => { setRenamingId(item.id); setRenameValue(item.title || '') }} onRenameChange={setRenameValue} onRename={() => renameConversation(item)} onPin={() => togglePin(item)} onDelete={() => removeConversation(item)} />)}
          {!conversations.length && <div style={emptySection}>{loadingConversations ? 'Carregando conversas...' : 'Suas conversas aparecerão aqui.'}</div>}
          </>}
        </aside>
        <section style={{ minWidth:0, minHeight:0, display:'flex', flexDirection:'column', overflow:'hidden' }}>
          <div style={{ padding:'10px 12px', display:'flex', gap:7, flexWrap:'wrap', borderBottom:`1px solid ${C.border}` }}>{QUICK_QUESTIONS.map(item => <button key={item} type="button" onClick={() => send(item)} style={{ padding:'6px 9px', borderRadius:999, border:`1px solid ${C.border}`, background:C.surface, color:C.textSub, fontSize:11, cursor:'pointer' }}>{item}</button>)}</div>
          <div style={{ flex:1, minHeight:0, overflowY:'auto', overscrollBehavior:'contain', WebkitOverflowScrolling:'touch', padding:18, display:'flex', flexDirection:'column', gap:14 }}>{messages.map((message, index) => <MessageBubble key={`${message.id || message.role}-${index}`} message={message} copied={copiedMessageId === (message.id || message.meta?.messageId || message.content)} onCopy={() => copyMessage(message)} onShare={() => shareMessage(message)} onFeedback={feedback => giveFeedback(message, feedback)} onConfirmAction={() => confirmAgendaAction(message)} onRefuseAction={() => refuseAgendaAction(message)} actionBusy={actionBusyId === (message.id || message.meta?.messageId || message.content)} />)}{sending && <div style={assistantBubbleStyle}>Analisando os dados...</div>}<div ref={bottomRef} /></div>
          <div style={{ padding:14, borderTop:`1px solid ${C.border}`, display:'flex', gap:10 }}><textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} rows={2} placeholder="Pergunte ao copiloto" style={{ ...base.input, flex:1, resize:'none', padding:'10px 12px', fontSize:13, lineHeight:1.5 }} /><button type="button" onClick={() => send()} disabled={!input.trim() || sending} style={{ minWidth:78, borderRadius:12, border:'none', background:C.accent, color:'#fff', cursor:sending ? 'not-allowed' : 'pointer', opacity:sending ? 0.6 : 1, fontWeight:700 }}>Enviar</button></div>
        </section>
      </div>
    </div>}
  </>
}

function ConversationRow({ conversation, active, menuOpen, renaming, renameValue, onSelect, onMenu, onRenameStart, onRenameChange, onRename, onPin, onDelete }) {
  return <div style={{ position:'relative', display:'flex', alignItems:'center', gap:4, marginBottom:4 }}><button type="button" onClick={() => onSelect(conversation)} style={{ flex:1, minWidth:0, textAlign:'left', padding:'10px 9px', borderRadius:9, border:'none', background:active ? `${C.accent}22` : 'transparent', color:active ? C.text : C.textSub, cursor:'pointer', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', fontSize:12 }}>{renaming ? <input autoFocus value={renameValue} onChange={e => onRenameChange(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') onRename(); if (e.key === 'Escape') onRenameChange(conversation.title || '') }} onClick={e => e.stopPropagation()} style={{ ...base.input, width:'100%', padding:'3px 5px', fontSize:11 }} /> : conversation.title || 'Nova conversa'}</button><button type="button" onClick={onMenu} style={{ ...iconButtonStyle, width:28, height:28, fontSize:16 }} aria-label={`Ações da conversa ${conversation.title || ''}`}>•••</button>{menuOpen && <div style={{ position:'absolute', zIndex:3, right:0, top:34, width:150, padding:5, borderRadius:10, border:`1px solid ${C.borderBright}`, background:C.card, boxShadow:'0 12px 30px rgba(0,0,0,.25)' }}><MenuAction label="Renomear" onClick={onRenameStart} /><MenuAction label={conversation.is_pinned ? 'Desafixar' : 'Fixar'} onClick={onPin} /><MenuAction label="Excluir" danger onClick={onDelete} /></div>}</div>
}

function MenuAction({ label, onClick, danger = false }) { return <button type="button" onClick={onClick} style={{ width:'100%', border:'none', background:'transparent', color:danger ? C.red : C.text, textAlign:'left', borderRadius:7, padding:'8px 9px', cursor:'pointer', fontSize:12 }}>{label}</button> }

function AuditPanel({ events, loading, onRefresh }) {
  return <div style={{ marginTop:10, padding:9, borderRadius:10, border:`1px solid ${C.border}`, background:`${C.surface}88` }}>
    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:6 }}><span style={{ color:C.textSub, fontWeight:800, fontSize:11 }}>Últimos eventos</span><button type="button" onClick={onRefresh} style={{ ...toolButtonStyle, width:'auto', padding:'3px 6px' }} aria-label="Atualizar auditoria">↻</button></div>
    {loading ? <div style={emptySection}>Carregando auditoria…</div> : events.length === 0 ? <div style={{ ...emptySection, padding:'8px 0 2px' }}>Nenhum evento registrado.</div> : <div style={{ display:'grid', gap:6, marginTop:7 }}>{events.slice(0, 20).map((event, index) => <div key={`${event.id || index}`} style={{ padding:'6px 7px', borderRadius:7, background:C.card, border:`1px solid ${C.border}` }}><div style={{ color:C.text, fontSize:10, fontWeight:700 }}>{auditEventLabel(event.entity_type || event.details?.event_type)}</div><div style={{ color:C.textDim, fontSize:9, marginTop:2 }}>{event.details?.action || event.details?.tool || 'conversa'} · {formatAuditTimestamp(event.created_at)}</div></div>)}</div>}
  </div>
}

function formatAuditTimestamp(value) {
  if (!value) return 'agora'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('pt-BR', { dateStyle:'short', timeStyle:'short' })
}

function auditEventLabel(value) {
  return ({ question:'Pergunta', tool_used:'Tool consultada', action_prepared:'Ação preparada', action_confirmed:'Ação confirmada', action_refused:'Ação recusada' }[value] || value || 'Evento do agente')
}

function MessageBubble({ message, copied, onCopy, onShare, onFeedback, onConfirmAction, onRefuseAction, actionBusy }) {
  const isUser = message.role === 'user'
  if (isUser) return <div style={{ alignSelf:'flex-end', maxWidth:'88%' }}><div style={userBubbleStyle}>{message.content}</div></div>
  return <div style={{ alignSelf:'flex-start', maxWidth:'92%' }}><div style={assistantBubbleStyle}><MarkdownMessage content={message.content} /><AssistantVisualizations visualizations={(message.meta?.evidence || []).flatMap(item => item.visualizations || [])} />{message.meta?.pendingAction && <AgendaActionCard action={message.meta.pendingAction} onConfirm={onConfirmAction} onRefuse={onRefuseAction} busy={actionBusy} />}</div>{message.meta?.mode !== 'welcome' && <><EvidenceDetails evidence={message.meta?.evidence} /><div style={{ display:'flex', alignItems:'center', gap:4, marginTop:5, padding:'0 4px', color:C.textDim, fontSize:11 }}><button type="button" onClick={onCopy} style={toolButtonStyle} aria-label={copied ? 'Resposta copiada' : 'Copiar resposta'} title={copied ? 'Copiado' : 'Copiar resposta'}>{copied ? '✓' : <NavIcon name="copy" size={15} />}</button><button type="button" onClick={onShare} style={toolButtonStyle} aria-label="Compartilhar resposta" title="Compartilhar resposta"><NavIcon name="share" size={15} /></button><button type="button" onClick={() => onFeedback(1)} style={feedbackButtonStyle(message.meta?.feedback === 1, C.accentLight)} aria-label="Resposta útil" aria-pressed={message.meta?.feedback === 1} title="Resposta útil">👍</button><button type="button" onClick={() => onFeedback(-1)} style={feedbackButtonStyle(message.meta?.feedback === -1, C.red)} aria-label="Resposta não útil" aria-pressed={message.meta?.feedback === -1} title="Resposta não útil">👎</button><ResponseMeta meta={message.meta} /></div></>}</div>
}

function AgendaActionCard({ action, onConfirm, onRefuse, busy }) {
  const details = action.details || {}
  const label = { create_appointment:'Criar compromisso', reschedule_appointment:'Reagendar compromisso', cancel_appointment:'Cancelar compromisso', confirm_appointment:'Confirmar compromisso', send_appointment_reminder:'Enviar lembrete', register_receipt:'Registrar recebimento', register_payment:'Registrar pagamento', mark_installment_paid:'Marcar parcela como paga', reverse_receipt:'Estornar recebimento', create_expense:'Criar despesa', update_expense:'Corrigir despesa', cancel_expense:'Cancelar despesa', move_opportunity_stage:'Mover oportunidade', create_followup_task:'Criar follow-up' }[action.action] || 'Executar ação'
  const labels = { appointment_type:'tipo', date:'data', start_time:'horário', duration_minutes:'duração', patient_name:'paciente', consultation_type:'tipo de consulta', procedure_id:'ID do procedimento', procedure_name:'procedimento', create_procedure_if_missing:'cadastrar procedimento se não existir', reference_date:'data da consulta/cirurgia', description:'descrição', category:'categoria', amount:'valor', due_date:'vencimento', competence_date:'competência', payment_date:'pago em', payment_method:'forma de pagamento', status:'status', supplier_name:'fornecedor', expense_id:'ID da despesa', reason:'motivo', channel:'canal', message:'mensagem' }
  const financialLabels = { value:'valor da consulta', total_value:'valor da cirurgia', due_date:'vencimento', payment_method:'forma de pagamento', payment_status:'status financeiro', payment_date:'recebido em', invoice_issuance_percent:'NF (%)', payment_type:'forma/convênio', insurance:'convênio', hospital_cost:'hospital', anesthesia_cost:'anestesia', material_cost:'materiais', instrumentation_cost:'instrumentadora', prosthesis_cost:'prótese', other_costs:'outros custos', third_party_passthrough_value:'repasse direto', signal_amount:'sinal', signal_date:'data do sinal', signal_payment_method:'forma do sinal', payment_mode:'modo de pagamento', payment_schedule_mode:'cronograma', mix_method_a:'forma A', mix_method_b:'forma B', mix_amount_a:'valor A', mix_amount_b:'valor B', payments:'parcelas' }
  const formatValue = value => typeof value === 'number' ? `R$ ${value.toLocaleString('pt-BR', { minimumFractionDigits:2 })}` : value
  const hiddenKeys = new Set(['source_id', 'procedure_id', 'expense_id', 'financial_account_id', 'whatsapp_number_id', 'confirmation_token'])
  const entries = Object.entries(details).filter(([key]) => !hiddenKeys.has(key)).flatMap(([key, value]) => key === 'financial' && value ? Object.entries(value).map(([financialKey, financialValue]) => [financialLabels[financialKey] || financialKey, financialKey === 'payments' ? (financialValue || []).map(item => `${item.date} ${item.method} R$ ${Number(item.amount || 0).toLocaleString('pt-BR', { minimumFractionDigits:2 })}`).join(' | ') : financialValue]) : [[labels[key] || key, value]])
  const summary = entries.filter(([, value]) => value != null && value !== '').map(([key, value]) => `${key}: ${formatValue(value)}`).join(' · ')
  return <div style={{ marginTop:12, padding:12, borderRadius:12, border:`1px solid ${action.available === false ? C.yellow : C.accent}66`, background:`${action.available === false ? C.yellow : C.accent}12` }}><div style={{ color:C.text, fontWeight:800, fontSize:12 }}>{label}</div><div style={{ color:C.textSub, fontSize:12, lineHeight:1.5, marginTop:5 }}>{summary}</div>{action.available === false ? <div style={{ color:C.yellow, fontSize:12, marginTop:9 }}>Esta ação ainda não está disponível nesta versão.</div> : <div style={{ display:'flex', gap:7, flexWrap:'wrap', marginTop:10 }}><button type="button" onClick={onConfirm} disabled={busy} style={{ border:0, borderRadius:8, padding:'8px 11px', background:C.accent, color:'#fff', fontWeight:800, cursor:busy ? 'wait' : 'pointer', opacity:busy ? .65 : 1 }}>{busy ? 'Executando…' : 'Confirmar ação'}</button><button type="button" onClick={onRefuse} disabled={busy} style={{ border:`1px solid ${C.borderBright}`, borderRadius:8, padding:'8px 11px', background:'transparent', color:C.textSub, fontWeight:700, cursor:busy ? 'wait' : 'pointer' }}>Recusar</button></div>}</div>
}

function MarkdownMessage({ content }) {
  const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let paragraph = []
  let list = []
  let listType = ''
  let code = []
  let inCode = false
  const flushParagraph = () => { if (paragraph.length) { blocks.push(<p key={`p-${blocks.length}`} style={markdownStyles.paragraph}>{inlineMarkdown(paragraph.join(' '))}</p>); paragraph = [] } }
  const flushList = () => { if (!list.length) return; const Tag = listType === 'ordered' ? 'ol' : 'ul'; blocks.push(<Tag key={`list-${blocks.length}`} style={markdownStyles[listType]}>{list.map((item, index) => <li key={`${index}-${item}`}>{inlineMarkdown(item)}</li>)}</Tag>); list = []; listType = '' }
  lines.forEach((line, index) => {
    if (/^\s*```/.test(line)) { flushParagraph(); flushList(); if (inCode) { blocks.push(<pre key={`code-${index}`} style={markdownStyles.code}><code>{code.join('\n')}</code></pre>); code = [] } inCode = !inCode; return }
    if (inCode) { code.push(line); return }
    if (!line.trim()) { flushParagraph(); flushList(); return }
    const heading = line.match(/^\s{0,3}(#{1,3})\s+(.+)$/)
    if (heading) { flushParagraph(); flushList(); blocks.push(<div key={`h-${index}`} style={markdownStyles.heading}>{inlineMarkdown(heading[2])}</div>); return }
    const bullet = line.match(/^\s*[-*•]\s+(.+)$/)
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/)
    if (bullet || ordered) { flushParagraph(); const nextType = ordered ? 'ordered' : 'unordered'; if (listType && listType !== nextType) flushList(); listType = nextType; list.push((bullet || ordered)[1]); return }
    if (/^\s*>\s?/.test(line)) { flushParagraph(); flushList(); blocks.push(<blockquote key={`quote-${index}`} style={markdownStyles.quote}>{inlineMarkdown(line.replace(/^\s*>\s?/, ''))}</blockquote>); return }
    flushList(); paragraph.push(line.trim())
  })
  if (inCode) blocks.push(<pre key={`code-final`} style={markdownStyles.code}><code>{code.join('\n')}</code></pre>)
  flushParagraph(); flushList()
  return <div style={markdownStyles.root}>{blocks}</div>
}

function inlineMarkdown(value) {
  const tokens = String(value).split(/(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|\[[^\]]+\]\([^)]*\))/g).filter(Boolean)
  return tokens.map((token, index) => {
    if (/^`[^`]+`$/.test(token)) return <code key={index} style={markdownStyles.inlineCode}>{token.slice(1, -1)}</code>
    if (/^\*\*[^*]+\*\*$/.test(token) || /^__[^_]+__$/.test(token)) return <strong key={index}>{token.slice(2, -2)}</strong>
    if (/^\*[^*]+\*$/.test(token) || /^_[^_]+_$/.test(token)) return <em key={index}>{token.slice(1, -1)}</em>
    const link = token.match(/^\[([^\]]+)\]\(([^)]*)\)$/)
    if (link && /^https?:\/\//i.test(link[2])) return <a key={index} href={link[2]} target="_blank" rel="noreferrer" style={{ color:C.accentLight }}>{link[1]}</a>
    return <span key={index}>{token}</span>
  })
}

function ResponseMeta({ meta }) { const limited = meta?.mode === 'limited' || meta?.source === 'fallback'; const period = meta?.evidence?.map(item => item.period).filter(Boolean)[0] || ''; return <span style={{ marginLeft:4, color:limited ? C.yellow : C.textDim }}>{limited ? 'Modo limitado' : meta?.mode === 'tool_assisted' ? 'Dados consultados' : 'Resposta da IA'}{period ? ` · ${period.replace('/', ' a ')}` : ''}{limited && meta?.reason ? ` · ${meta.reason}` : ''}</span> }
function EvidenceDetails({ evidence = [] }) {
  const items = Array.isArray(evidence) ? evidence.filter(item => item?.highlights?.length || item?.period || item?.recordCount) : []
  if (!items.length) return null
  return <details style={{ marginTop:7, padding:'0 4px', color:C.textDim, fontSize:10 }}><summary style={{ cursor:'pointer', color:C.textSub, fontWeight:700 }}>Evidências dos dados</summary><div style={{ display:'grid', gap:5, marginTop:6 }}>{items.map((item, index) => <div key={`${item.tool || item.label}-${index}`} style={{ padding:'7px 8px', border:`1px solid ${C.border}`, borderRadius:8, background:`${C.surface}99` }}><div style={{ color:C.textSub, fontWeight:700 }}>{item.label || 'Dados consultados'}{item.period ? ` · ${item.period.replaceAll('/', ' a ')}` : ''}</div>{item.recordCount ? <div style={{ marginTop:2 }}>Registros considerados: {item.recordCount}</div> : null}{item.calculation ? <div style={{ marginTop:3, color:C.textSub }}>Fórmula: {item.calculation}</div> : null}{item.details?.length ? <div style={{ display:'flex', flexWrap:'wrap', gap:'3px 8px', marginTop:3 }}>{item.details.map(detail => <span key={`${detail.key}-${detail.label}`}>{detail.label}: {formatEvidenceValue(detail)}</span>)}</div> : null}{item.highlights?.length ? <div style={{ display:'flex', flexWrap:'wrap', gap:'3px 8px', marginTop:3 }}>{item.highlights.map(highlight => <span key={`${highlight.key}-${highlight.label}`}>{highlight.label}: {formatEvidenceValue(highlight)}</span>)}</div> : null}</div>)}</div></details>
}
function formatEvidenceValue(item) { const numeric = Number(item.value); if (!Number.isFinite(numeric)) return String(item.value); return /percent|margem/i.test(item.key || '') ? `${numeric}%` : ['revenue', 'totalExpenses', 'netProfit', 'cashBalance', 'cashFlow', 'cashIn', 'cashOut', 'receivablesOpen', 'payablesOpen', 'projectedBalance', 'profit', 'averageTicket', 'target'].includes(item.key) ? new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' }).format(numeric) : new Intl.NumberFormat('pt-BR', { maximumFractionDigits:2 }).format(numeric) }
  function AssistantPortrait() { return <div style={{ width:42, height:42, borderRadius:13, overflow:'hidden', border:`1px solid ${C.borderBright}`, background:C.surface }}><img loading="lazy" decoding="async" src="/assets/coruja-analitica.png" alt="Coruja analítica SurgiMetrics" style={{ width:'100%', height:'100%', objectFit:'cover' }} /></div> }
function sortConversations(items) { return [...items].sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned)) || new Date(b.updated_at || 0) - new Date(a.updated_at || 0)) }

const iconButtonStyle = { width:34, height:34, borderRadius:9, border:`1px solid ${C.border}`, background:'transparent', color:C.textSub, cursor:'pointer', fontSize:18, lineHeight:1 }
const sectionLabel = { color:C.textDim, fontSize:10, margin:'18px 6px 7px', textTransform:'uppercase', letterSpacing:'0.08em' }
const emptySection = { color:C.textDim, fontSize:11, lineHeight:1.5, padding:'0 6px' }
const userBubbleStyle = { padding:'12px 14px', borderRadius:'16px 16px 4px 16px', background:C.accent, border:`1px solid ${C.accent}55`, color:C.text, whiteSpace:'pre-wrap', fontSize:13, lineHeight:1.6 }
const assistantBubbleStyle = { padding:'12px 14px', borderRadius:'16px 16px 16px 4px', background:C.surface, border:`1px solid ${C.border}`, color:C.text, whiteSpace:'pre-wrap', fontSize:13, lineHeight:1.6 }
const markdownStyles = { root:{ whiteSpace:'normal' }, paragraph:{ margin:'0 0 10px' }, heading:{ fontWeight:800, fontSize:14, margin:'2px 0 8px' }, unordered:{ margin:'0 0 10px', paddingLeft:20 }, ordered:{ margin:'0 0 10px', paddingLeft:22 }, quote:{ margin:'0 0 10px', paddingLeft:10, borderLeft:`3px solid ${C.accent}`, color:C.textSub }, code:{ margin:'0 0 10px', padding:10, overflowX:'auto', borderRadius:8, background:'#0a1020', color:C.text, fontSize:12, whiteSpace:'pre-wrap' }, inlineCode:{ padding:'1px 4px', borderRadius:4, background:`${C.card}cc`, color:C.accentLight, fontSize:'0.92em' } }
const toolButtonStyle = { border:'none', background:'transparent', color:C.textDim, padding:'3px 5px', cursor:'pointer', fontSize:13, width:26, height:26, display:'grid', placeItems:'center', borderRadius:6 }
function feedbackButtonStyle(active, color) { return { border:`1px solid ${active ? color + '88' : 'transparent'}`, background:active ? `${color}22` : 'transparent', color:active ? color : C.textDim, borderRadius:6, padding:'3px 5px', cursor:'pointer', fontSize:13, lineHeight:1 } }
function createLocalMessageId() { return `local-${Date.now()}-${Math.random().toString(36).slice(2)}` }
