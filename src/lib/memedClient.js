import { supabase } from './supabase.js'

async function call(mode, body = {}) {
  const { data:{ session } = {} } = await supabase.auth.getSession()
  const response = await fetch('/api/secure-profile?action=memed', {
    method:'POST', headers:{ 'Content-Type':'application/json', ...(session?.access_token ? { Authorization:`Bearer ${session.access_token}` } : {}) },
    body:JSON.stringify({ mode, ...body }),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(payload.error || 'Não foi possível acessar a Memed.'), { code:payload.code, status:response.status })
  return payload
}

export const getMemedStatus = () => call('status')
export const linkMemedPrescriber = identifier => call('link', { identifier })
export const registerMemedPrescriber = () => call('register')
export const createMemedPrescriber = prescriber => call('create', { prescriber })
export const getMemedToken = () => call('token')
export const recordMemedEvent = (payload) => call('event', payload)
export const getMemedDocumentLink = documentId => call('document-link', { documentId })
export const previewMemedHistory = ({ initialDate, finalDate }) => call('history-preview', { initialDate, finalDate })
export const importMemedHistory = ({ initialDate, finalDate }) => call('history-import', { initialDate, finalDate })
