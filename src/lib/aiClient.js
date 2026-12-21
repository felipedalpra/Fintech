import { answerFinancialQuestion } from '../ai/financialBrain.js'
import { supabase } from './supabase.js'

const E2E_BYPASS_AUTH = import.meta.env.VITE_E2E_BYPASS_AUTH === 'true'

export async function queryFinancialAssistant({ question, brain, history = [], conversationId = '' }) {
  const fallback = answerFinancialQuestion(question, brain)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 25_000)

  try {
    if (!supabase && !E2E_BYPASS_AUTH) throw new AssistantClientError('SESSION_REQUIRED', 'Supabase não configurado.')
    const session = E2E_BYPASS_AUTH ? { access_token:'e2e-token' } : (await supabase.auth.getSession()).data?.session
    if (!session?.access_token) {
      throw new AssistantClientError('SESSION_REQUIRED', 'Entre novamente para consultar os dados.')
    }

    const response = await fetch('/api/financial-assistant', {
      method:'POST',
      headers:{
        'Content-Type':'application/json',
        Authorization:`Bearer ${session.access_token}`,
      },
      body:JSON.stringify({
        question,
        conversationId:conversationId || undefined,
        history:history
          .filter(item => item?.role === 'user' || item?.role === 'assistant')
          .slice(-8)
          .map(item => ({ role:item.role, content:item.content })),
      }),
      signal:controller.signal,
    })

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      return {
        answer:fallback,
        source:'fallback',
        mode:'limited',
        reason:explainHttpError(response.status, payload?.code),
        evidence:[],
        requestId:payload?.requestId || '',
        conversationId,
        conversation:null,
        assistantMessageId:'',
      }
    }

    const payload = await response.json()
    return {
      answer:payload?.answer || fallback,
      source:'openai',
      mode:payload?.mode || 'conversational',
      reason:'',
      evidence:Array.isArray(payload?.evidence) ? payload.evidence : [],
      requestId:payload?.requestId || '',
      conversationId:payload?.conversationId || conversationId,
      conversation:payload?.conversation || null,
      assistantMessageId:payload?.assistantMessageId || '',
      pendingAction:payload?.pendingAction || null,
    }
  } catch (error) {
    const code = error?.name === 'AbortError' ? 'AI_TIMEOUT' : error?.code
    return {
      answer:fallback,
      source:'fallback',
      mode:'limited',
      reason:explainClientError(code),
      evidence:[],
      requestId:'',
      conversationId,
      conversation:null,
      assistantMessageId:'',
    }
  } finally {
    clearTimeout(timeout)
  }
}

export async function executeAgendaAction(agendaAction, details) {
  return financialAssistantRequest('', {
    method:'POST',
    body:JSON.stringify({ action:'execute-agenda-action', agendaAction, details, confirmed:true }),
  })
}

async function financialAssistantRequest(path, options = {}) {
  if (!supabase && !E2E_BYPASS_AUTH) throw new AssistantClientError('SESSION_REQUIRED', 'Supabase não configurado.')
  const session = E2E_BYPASS_AUTH ? { access_token:'e2e-token' } : (await supabase.auth.getSession()).data?.session
  if (!session?.access_token) throw new AssistantClientError('SESSION_REQUIRED', 'Entre novamente para consultar os dados.')
  const response = await fetch(`/api/financial-assistant${path}`, {
    ...options,
    headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${session.access_token}`, ...(options.headers || {}) },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new AssistantClientError(payload?.code || 'ASSISTANT_ERROR', payload?.error || 'Não foi possível consultar o assistente.')
  return payload
}

export async function getFinancialConversations() {
  return financialAssistantRequest('?action=conversations')
}

export async function getFinancialConversationMessages(conversationId) {
  return financialAssistantRequest(`?action=messages&conversationId=${encodeURIComponent(conversationId)}`)
}

export async function createFinancialConversation() {
  return financialAssistantRequest('', { method:'POST', body:JSON.stringify({ action:'create-conversation' }) })
}

export async function updateFinancialConversation(action, payload) {
  return financialAssistantRequest('', { method:'PATCH', body:JSON.stringify({ action, ...payload }) })
}

export async function deleteFinancialConversation(conversationId) {
  return financialAssistantRequest('', { method:'DELETE', body:JSON.stringify({ conversationId }) })
}

export async function saveFinancialMessageFeedback(messageId, feedback) {
  return financialAssistantRequest('', { method:'PATCH', body:JSON.stringify({ action:'feedback', messageId, feedback }) })
}

export async function getFinancialAssistantAudit() {
  return financialAssistantRequest('?action=audit')
}

export async function recordAssistantActionDecision({ decision = 'refused', agendaAction = '', details = {}, conversationId = '' } = {}) {
  return financialAssistantRequest('', {
    method:'POST',
    body:JSON.stringify({ action:'record-action-decision', decision, agendaAction, details, conversationId }),
  })
}

// Meta Ads: gera a análise por IA das campanhas do período. Reusa /api/financial-assistant
// (mode=meta-analysis). Retorna { items, generatedAt, model } | { empty:true } | { error }.
export async function requestMetaAnalysis({ period = 'month' } = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 25_000)
  try {
    if (!supabase) return { error: 'Supabase não configurado.' }
    const { data, error } = await supabase.auth.getSession()
    if (error || !data?.session?.access_token) return { error: 'Sua sessão expirou. Entre novamente.' }

    const response = await fetch('/api/financial-assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify({ mode: 'meta-analysis', period }),
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) return { error: explainHttpError(response.status, payload?.code) }
    return payload
  } catch (err) {
    return { error: err?.name === 'AbortError' ? 'A análise demorou demais. Tente novamente.' : 'Falha ao gerar a análise.' }
  } finally {
    clearTimeout(timeout)
  }
}

function explainHttpError(status, code = '') {
  if (status === 401) return 'Sua sessão expirou. Entre novamente para consultar os dados.'
  if (status === 429 || code === 'RATE_LIMITED') return 'O limite diário do assistente foi atingido.'
  if (status === 504 || code === 'AI_TIMEOUT') return 'A análise demorou demais. Tente novamente.'
  if (code === 'RATE_LIMIT_UNAVAILABLE') return 'A atualização do assistente ainda precisa ser ativada no banco.'
  if (status === 503) return 'O assistente avançado está temporariamente indisponível.'
  return 'Não foi possível consultar os dados agora.'
}

function explainClientError(code) {
  if (code === 'SESSION_REQUIRED') return 'Sua sessão expirou. Entre novamente para consultar os dados.'
  if (code === 'AI_TIMEOUT') return 'A análise demorou demais. Tente novamente.'
  if (typeof window !== 'undefined') {
    const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname)
    if (isLocal) {
      return 'Ambiente local sem função /api ativa. Use vercel dev ou teste na Vercel'
    }
  }
  return 'Falha ao chamar /api/financial-assistant'
}

class AssistantClientError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
