import { supabase } from './supabase.js'

const E2E_BYPASS_AUTH = import.meta.env.VITE_E2E_BYPASS_AUTH === 'true'

async function accessToken() {
  if (E2E_BYPASS_AUTH) return 'e2e-token'
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token || ''
}

async function billingFetch(action, { method = 'POST', body } = {}) {
  const token = await accessToken()
  if (!token) throw new Error('Sessão inválida. Entre novamente.')
  const response = await fetch(`/api/financial/analysis?action=${encodeURIComponent(action)}`, {
    method,
    headers:{
      Authorization:`Bearer ${token}`,
      ...(body ? { 'Content-Type':'application/json' } : {}),
    },
    ...(body ? { body:JSON.stringify(body) } : {}),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error || `Falha HTTP ${response.status}.`)
  return json
}

export const fetchBillingStatus = () => billingFetch('billing-status', { method:'GET' })
export const connectBillingProvider = payload => billingFetch('billing-connect', { body:payload })
export const createBillingCharge = payload => billingFetch('billing-create', { body:payload })
export const cancelBillingCharge = chargeId => billingFetch('billing-cancel', { body:{ chargeId } })
export const syncBillingCharge = chargeId => billingFetch('billing-sync', { body:{ chargeId } })

// Assinatura SaaS da plataforma (Zentri Tech cobrando a clínica via Asaas) permanece
// separada das cobranças clínicas acima (a clínica cobrando seus próprios pacientes).
export const fetchSaasBillingStatus = () => billingFetch('saas-billing-status', { method:'GET' })
export const saveSaasBillingContact = payload => billingFetch('saas-billing-save-contact', { body:payload })
export const startCardTrial = payload => billingFetch('saas-billing-start-trial', { body:payload })
export const changeSubscriptionCard = () => billingFetch('saas-billing-change-card', { body:{} })
export const cancelSubscription = () => billingFetch('saas-billing-cancel', { body:{} })
export const syncCardTrial = () => billingFetch('saas-billing-sync', { body:{} })
export const createSaasBillingCheckout = payload => billingFetch('saas-billing-checkout', { body:payload })

// Ferramenta interna da Zentri Tech para ajustar o preço contratado por clínica
// (ex.: preço de entrada enquanto parte da plataforma não está pronta). Enxerga
// contas de todas as clínicas; acesso restrito por e-mail no backend.
export const fetchPlatformAdminStatus = () => billingFetch('platform-admin-status', { method:'GET' })
export const fetchPlatformAdminAccounts = () => billingFetch('platform-admin-list-accounts', { method:'GET' })
export const setPlatformAdminAccountValue = payload => billingFetch('platform-admin-set-value', { body:payload })
