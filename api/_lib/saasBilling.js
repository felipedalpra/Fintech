import crypto from 'crypto'
import { createClient } from '@supabase/supabase-js'
import { getBillingCycle } from '../../src/billing/plans.js'
import { CHECKOUT_ITEM_IMAGE } from './checkoutItemImage.js'
import { enforceRateLimit, rateLimitResponse } from './securityControls.js'
import {
  findAsaasCustomer,
  createAsaasCustomer,
  updateAsaasBillingCustomer,
  findAsaasSubscription,
  createAsaasSubscription,
  findNextAsaasSubscriptionPayment,
  createAsaasCardCheckout,
  listActiveCardSubscriptions,
  cancelAsaasSubscription,
  cancelAsaasPayment,
  listAsaasSubscriptionPayments,
} from './billingProvider.js'

// Assinatura SaaS: a Zentri Tech cobra a clínica pelo uso do SurgiMetrics.
// Não confundir com `api/_lib/billing.js`, onde a clínica cobra seus próprios pacientes.

const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  try { return JSON.parse(req.body || '{}') } catch { return {} }
}

function bearer(req) {
  const value = req.headers.authorization || req.headers.Authorization || ''
  return value.startsWith('Bearer ') ? value.slice(7) : ''
}

function clients(token = '') {
  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) throw new Error('Supabase do servidor não configurado.')
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth:{ persistSession:false, autoRefreshToken:false } })
  const scoped = createClient(supabaseUrl, supabaseAnonKey, {
    auth:{ persistSession:false, autoRefreshToken:false },
    ...(token ? { global:{ headers:{ Authorization:`Bearer ${token}` } } } : {}),
  })
  return { admin, scoped }
}

function isEnabled() {
  return String(process.env.SAAS_BILLING_ENABLED || '').toLowerCase() === 'true'
}

function asaasConfig() {
  const apiKey = String(process.env.SAAS_BILLING_ASAAS_API_KEY || '').trim()
  if (!apiKey) throw new Error('Cobrança por cartão ainda não está configurada. Fale com a Zentri Tech.')
  const environment = process.env.SAAS_BILLING_ASAAS_ENVIRONMENT === 'production' ? 'production' : 'sandbox'
  return { apiKey, environment }
}

async function requireAdminOwner(req) {
  const token = bearer(req)
  if (!token) throw Object.assign(new Error('Sessão ausente.'), { statusCode:401 })
  const { admin, scoped } = clients(token)
  const { data:userData, error:userError } = await scoped.auth.getUser(token)
  if (userError || !userData?.user) throw Object.assign(new Error('Sessão inválida.'), { statusCode:401 })
  const { data:resolvedOwnerId, error:ownerError } = await scoped.rpc('data_owner_id')
  if (ownerError) throw Object.assign(new Error('Não foi possível identificar a clínica.'), { statusCode:403 })
  // Conta nova ainda não tem clínica: ela só é criada depois do cartão.
  const ownerId = resolvedOwnerId || userData.user.id
  if (userData.user.id !== ownerId) {
    const { data:membership } = await admin.from('clinic_members').select('role, clinics!inner(owner_id)')
      .eq('user_id', userData.user.id).eq('clinics.owner_id', ownerId).maybeSingle()
    if (membership?.role !== 'admin') throw Object.assign(new Error('Somente administradores configuram o pagamento da assinatura.'), { statusCode:403 })
  }
  return { admin, user:userData.user, ownerId }
}

function defaultNextDueDate() {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

export function resolveFirstDueDate(value) {
  const raw = String(value || '').slice(0, 10)
  if (!raw) return defaultNextDueDate()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw Object.assign(new Error('Data da primeira cobrança inválida.'), { statusCode:400 })
  const todayKey = new Date().toISOString().slice(0, 10)
  if (raw < todayKey) throw Object.assign(new Error('A data da primeira cobrança não pode ser no passado.'), { statusCode:400 })
  return raw
}

async function resolveCoupon(admin, couponCode) {
  if (!couponCode) return null
  const { data, error } = await admin.from('saas_billing_coupons').select('*').eq('code', couponCode).maybeSingle()
  if (error) throw error
  if (!data || !data.active) throw Object.assign(new Error('Cupom inválido ou inativo.'), { statusCode:400 })
  if (data.expires_at && new Date(data.expires_at) < new Date()) throw Object.assign(new Error('Cupom expirado.'), { statusCode:400 })
  if (data.max_redemptions != null && data.redemptions >= data.max_redemptions) {
    throw Object.assign(new Error('Cupom já atingiu o limite de usos.'), { statusCode:400 })
  }
  return data
}

async function handleStatus(req, res) {
  return res.status(200).json({ enabled:isEnabled() })
}

function parseContact(body) {
  const contact = {
    name:String(body.name || '').trim().slice(0, 200),
    document:String(body.document || '').replace(/\D/g, '').slice(0, 14),
    email:String(body.email || '').trim().toLowerCase().slice(0, 254),
    phone:String(body.phone || '').replace(/\D/g, '').slice(0, 13),
  }
  const fail = message => { throw Object.assign(new Error(message), { statusCode:400 }) }
  if (!contact.name) fail('Informe o nome do responsável pelo pagamento.')
  if (![11, 14].includes(contact.document.length)) fail('Informe um CPF ou CNPJ válido.')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact.email)) fail('Informe um e-mail válido.')
  return contact
}

export function parseBillingAddress(body) {
  const text = (value, max) => String(value || '').trim().slice(0, max)
  const address = {
    zip:String(body.zip || '').replace(/\D/g, ''),
    street:text(body.street, 160),
    number:text(body.number, 20),
    district:text(body.district, 80),
  }
  const fail = message => { throw Object.assign(new Error(message), { statusCode:400 }) }
  if (address.zip.length !== 8) fail('Informe o CEP com 8 números.')
  if (!address.street) fail('Informe a rua.')
  if (!address.number) fail('Informe o número do endereço.')
  if (!address.district) fail('Informe o bairro.')
  return address
}

async function saveContact(admin, ownerId, contact) {
  const { data, error } = await admin.from('billing_accounts').update({
    billing_contact_name:contact.name,
    billing_contact_document:contact.document,
    billing_contact_email:contact.email,
    billing_contact_phone:contact.phone || null,
    updated_at:new Date().toISOString(),
  }).eq('user_id', ownerId).select('*').single()
  if (error) throw error
  return data
}

async function handleSaveContact(req, res) {
  const { admin, ownerId } = await requireAdminOwner(req)
  return res.status(200).json({ account:await saveContact(admin, ownerId, parseContact(readBody(req))) })
}

async function handleCheckout(req, res) {
  if (!isEnabled()) {
    return res.status(409).json({ error:'Cobrança por cartão ainda não está disponível nesta clínica. A Zentri Tech está configurando o novo provedor.' })
  }
  const { admin, ownerId } = await requireAdminOwner(req)
  const body = readBody(req)
  const planId = 'mensal'
  const couponCode = String(body.couponCode || '').trim().toUpperCase()
  const firstDueDate = resolveFirstDueDate(body.firstDueDate)

  const { data:account, error:accountError } = await admin.from('billing_accounts').select('*').eq('user_id', ownerId).maybeSingle()
  if (accountError) throw accountError
  if (!account) return res.status(409).json({ error:'Conta de cobrança não encontrada.' })
  // Contas com teste no cartão usam outro fluxo; aqui criaria uma segunda assinatura.
  if (account.access_policy === 'cartao') return res.status(409).json({ error:'Esta conta cadastra o cartão pela tela de início do período grátis.' })
  const { billing_contact_name:name, billing_contact_document:document, billing_contact_email:email, billing_contact_phone:phone } = account
  if (!name || !document || !email) {
    return res.status(400).json({ error:'Preencha nome, CPF/CNPJ e e-mail de cobrança antes de continuar.' })
  }

  const coupon = await resolveCoupon(admin, couponCode)
  if (coupon?.applicable_plans?.length && !coupon.applicable_plans.includes(planId)) {
    return res.status(400).json({ error:'Este cupom não é válido para o plano selecionado.' })
  }

  const cycle = getBillingCycle(planId)
  // Preço contratual por clínica (ex.: valor de entrada enquanto parte da plataforma
  // ainda não está pronta) sobrepõe o preço padrão do plano; ajustado pela Zentri em
  // /zentri-admin, nunca pela própria clínica.
  const amount = Number(account.contracted_monthly_value_cents ?? cycle.chargeAmountCents) / 100
  const config = asaasConfig()
  const externalReference = `saas:${ownerId}`

  let providerCustomerId = account.asaas_customer_id
  if (!providerCustomerId) {
    let customer = await findAsaasCustomer(config, externalReference)
    if (!customer) customer = await createAsaasCustomer(config, { id:ownerId, full_name:name, cpf:document, email, phone })
    if (!customer?.id) throw new Error('O Asaas não confirmou o cadastro do responsável pelo pagamento.')
    providerCustomerId = customer.id
  }

  let subscription = account.asaas_subscription_id ? null : await findAsaasSubscription(config, externalReference)
  if (!subscription && !account.asaas_subscription_id) {
    subscription = await createAsaasSubscription(config, {
      customerId:providerCustomerId,
      planId,
      amount,
      nextDueDate:firstDueDate,
      description:`Assinatura SurgiMetrics - ${cycle.label}`,
      externalReference,
      discount:coupon ? { value:Number(coupon.discount_value), type:coupon.discount_type } : null,
    })
    if (!subscription?.id) throw new Error('O Asaas não confirmou a criação da assinatura.')
  }

  const subscriptionId = subscription?.id || account.asaas_subscription_id
  // A assinatura em si nunca carrega link de pagamento; ele fica na cobrança (payment)
  // que o Asaas gera automaticamente para o ciclo atual.
  const payment = await findNextAsaasSubscriptionPayment(config, subscriptionId)
  const invoiceUrl = payment?.invoiceUrl || null

  const { data:updated, error:updateError } = await admin.from('billing_accounts').update({
    provider:'asaas',
    asaas_customer_id:providerCustomerId,
    asaas_subscription_id:subscriptionId,
    selected_plan:planId,
    coupon_code:coupon?.code || null,
    discount_type:coupon?.discount_type || null,
    discount_value:coupon ? Number(coupon.discount_value) : null,
    invoice_url:invoiceUrl,
    updated_at:new Date().toISOString(),
  }).eq('user_id', ownerId).select('*').single()
  if (updateError) throw updateError

  if (coupon && !account.coupon_code) {
    await admin.from('saas_billing_coupons').update({ redemptions:Number(coupon.redemptions || 0) + 1 }).eq('code', coupon.code)
  }

  if (!invoiceUrl) {
    // Assinatura criada mas a primeira cobrança ainda não tem link (raro): o Asaas
    // também envia o link de pagamento por e-mail/notificação ao responsável.
    return res.status(200).json({ account:updated, url:null })
  }
  return res.status(200).json({ account:updated, url:invoiceUrl })
}

// ---------------------------------------------------------------------------
// 30 dias grátis com cartão (clínicas com access_policy = 'cartao')

export const TRIAL_DAYS = 30

export function firstChargeDate({ trialUsed, now = new Date() }) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Sao_Paulo' }).format(now)
  const date = new Date(`${today}T12:00:00Z`)
  // Quem já usou o período grátis e volta a assinar é cobrado a partir de amanhã.
  date.setUTCDate(date.getUTCDate() + (trialUsed ? 1 : TRIAL_DAYS))
  return date.toISOString().slice(0, 10)
}

function oneMonthAfter(key) {
  const [year, month, day] = key.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

// Situação a partir das cobranças reais do Asaas. Cobrança futura não altera nada:
// o Asaas cria a do próximo ciclo com antecedência.
export function statusFromPayments(payments, today) {
  const due = (payments || []).filter(item => item?.dueDate && !item.deleted)
    .sort((a, b) => String(b.dueDate).localeCompare(String(a.dueDate)))
  const paid = item => ['CONFIRMED', 'RECEIVED'].includes(String(item.status || '').toUpperCase())
  const latest = due.find(item => paid(item) || item.dueDate < today)
  if (!latest) return null
  const next = due.filter(item => item.dueDate > latest.dueDate).pop()
  if (paid(latest)) return { status:'active', next_due_date:next?.dueDate || oneMonthAfter(latest.dueDate) }
  return { status:'past_due', next_due_date:latest.dueDate, invoice_url:latest.invoiceUrl || null }
}

async function updateAccount(admin, ownerId, patch) {
  const { data, error } = await admin.from('billing_accounts')
    .update({ ...patch, updated_at:new Date().toISOString() }).eq('user_id', ownerId).select('*').single()
  if (error) throw error
  return data
}

const saoPauloDate = date => new Intl.DateTimeFormat('en-CA', { timeZone:'America/Sao_Paulo' }).format(date)

// Encerra a assinatura e confere que nenhuma cobrança dela ficou aberta. Pode repetir.
export async function endSubscription(config, customerId, subscriptionId) {
  try {
    await cancelAsaasSubscription(config, subscriptionId)
  } catch (error) {
    // Outra chamada pode ter encerrado primeiro; só é erro se ela continua ativa.
    const active = await listActiveCardSubscriptions(config, customerId)
    if (active.some(item => item.id === subscriptionId)) throw error
  }
  const open = (await listAsaasSubscriptionPayments(config, subscriptionId))
    .filter(item => !item.deleted && ['PENDING', 'OVERDUE'].includes(String(item.status || '').toUpperCase()))
  for (const payment of open) await cancelAsaasPayment(config, payment.id)
}

// Fonte da verdade é o Asaas: serve para a volta do checkout, para o webhook e para
// "já paguei". Repetir não muda o resultado.
export async function syncCardAccount({ admin, account, config, now = new Date() }) {
  if (account.access_policy !== 'cartao' || !account.asaas_customer_id) return account
  const active = await listActiveCardSubscriptions(config, account.asaas_customer_id)
  const today = saoPauloDate(now)
  const current = active.find(item => item.id === account.asaas_subscription_id)
  const replacement = account.card_change_started_at ? active.find(item => item.id !== account.asaas_subscription_id) : null
  let subscription = current || active[0]
  const patch = {}

  if (current && replacement) {
    // Troca de cartão: o novo já foi aceito. Se a cobrança do período foi paga no cartão
    // antigo enquanto isso, manter a nova cobraria duas vezes; nesse caso fica a antiga.
    const state = statusFromPayments(await listAsaasSubscriptionPayments(config, current.id), today)
    const wouldDuplicate = state?.status === 'active' && state.next_due_date > account.first_due_date
    await endSubscription(config, account.asaas_customer_id, wouldDuplicate ? replacement.id : current.id)
    subscription = wouldDuplicate ? current : replacement
    patch.card_change_started_at = null
  } else if (replacement) {
    patch.card_change_started_at = null
  }

  if (!subscription) {
    if (account.card_registered_at && account.asaas_subscription_id && account.status !== 'canceled') {
      return updateAccount(admin, account.user_id, { status:'canceled', card_change_started_at:null })
    }
    return account
  }
  Object.assign(patch, { provider:'asaas', asaas_subscription_id:subscription.id })
  if (subscription.id !== account.asaas_subscription_id || !account.card_registered_at) {
    const firstDue = account.first_due_date || firstChargeDate({ trialUsed:Boolean(account.trial_started_at), now })
    Object.assign(patch, {
      status:['active', 'past_due'].includes(account.status) ? 'active' : 'trialing',
      card_registered_at:now.toISOString(),
      next_due_date:firstDue,
      invoice_url:null,
      ...(account.trial_started_at ? {} : { trial_started_at:now.toISOString(), trial_ends_at:`${firstDue}T23:59:59-03:00` }),
    })
  }
  const paymentState = statusFromPayments(await listAsaasSubscriptionPayments(config, subscription.id), today)
  if (paymentState) Object.assign(patch, { invoice_url:null }, paymentState)
  return updateAccount(admin, account.user_id, patch)
}

// Troca de cartão e reativação preservam o período já garantido; nunca cobram no mesmo dia.
export function continuationDate(nextDueDate, now = new Date()) {
  const tomorrow = firstChargeDate({ trialUsed:true, now })
  const next = String(nextDueDate || '').slice(0, 10)
  return next > tomorrow ? next : tomorrow
}

export function publicSubscription(account) {
  return {
    registered:Boolean(account.card_registered_at),
    status:account.status,
    nextDueDate:account.next_due_date,
    inTrial:account.status === 'trialing' && Boolean(account.trial_ends_at) && saoPauloDate(new Date(account.trial_ends_at)) === account.next_due_date,
    monthlyValueCents:account.contracted_monthly_value_cents ?? getBillingCycle('mensal').chargeAmountCents,
    invoiceUrl:account.invoice_url || null,
    cardChangePending:Boolean(account.card_change_started_at),
  }
}

async function openCardCheckout({ admin, config, account, firstDueDate, returnPath, extra = {} }) {
  const checkout = await createAsaasCardCheckout(config, {
    customerId:account.asaas_customer_id,
    amount:Number(account.contracted_monthly_value_cents ?? getBillingCycle('mensal').chargeAmountCents) / 100,
    firstDueDate,
    externalReference:`saas:${account.user_id}`,
    returnUrl:`${String(process.env.APP_URL || 'https://www.surgimetrics.com.br').replace(/\/$/, '')}${returnPath}`,
    itemImage:CHECKOUT_ITEM_IMAGE,
  })
  if (!checkout?.id || !checkout?.link) throw new Error('O Asaas não devolveu a página do cartão. Tente novamente.')
  await updateAccount(admin, account.user_id, { asaas_checkout_id:checkout.id, first_due_date:firstDueDate, ...extra })
  return checkout.link
}

async function loadCardAccount(admin, ownerId) {
  const { data, error } = await admin.from('billing_accounts').select('*').eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  if (!data) throw Object.assign(new Error('Conta de cobrança não encontrada. Recarregue a página.'), { statusCode:409 })
  if (data.access_policy !== 'cartao') throw Object.assign(new Error('Esta conta não precisa cadastrar cartão para usar o sistema.'), { statusCode:409 })
  return data
}

async function handleStartTrial(req, res) {
  if (!isEnabled()) return res.status(409).json({ error:'O cadastro do cartão está indisponível agora. Fale com a Zentri Tech.' })
  const { admin, ownerId } = await requireAdminOwner(req)
  const saved = await loadCardAccount(admin, ownerId)
  const body = readBody(req)
  // "Reativar" não repete o formulário: usa os dados de cobrança já guardados.
  const filled = Object.keys(body).length > 0
  const address = filled ? parseBillingAddress(body) : null
  const contact = parseContact(filled ? body : {
    name:saved.billing_contact_name, document:saved.billing_contact_document, email:saved.billing_contact_email, phone:saved.billing_contact_phone,
  })
  let account = await saveContact(admin, ownerId, contact)
  const config = asaasConfig()

  if (!account.asaas_customer_id) {
    // Mesma referência usada na criação, para um segundo clique reaproveitar o cadastro.
    const customer = await findAsaasCustomer(config, ownerId)
      || await createAsaasCustomer(config, { id:ownerId, full_name:contact.name, cpf:contact.document, email:contact.email, phone:contact.phone })
    if (!customer?.id) throw new Error('O Asaas não confirmou o cadastro do responsável pelo pagamento.')
    account = await updateAccount(admin, ownerId, { asaas_customer_id:customer.id })
  }

  // O endereço fica só no Asaas. "Reativar" usa o que já está lá.
  if (address) await updateAsaasBillingCustomer(config, account.asaas_customer_id, { contact, address })

  // Nunca abrir um segundo checkout para quem já tem assinatura ativa: cobraria em dobro.
  if ((await listActiveCardSubscriptions(config, account.asaas_customer_id)).length) {
    await syncCardAccount({ admin, account, config })
    return res.status(200).json({ registered:true, url:null })
  }

  const firstDueDate = account.trial_started_at ? continuationDate(account.next_due_date) : firstChargeDate({ trialUsed:false })
  const url = await openCardCheckout({ admin, config, account, firstDueDate, returnPath:'/app/dashboard' })
  return res.status(200).json({ registered:false, url })
}

async function handleSync(req, res) {
  const { admin, ownerId } = await requireAdminOwner(req)
  const account = await syncCardAccount({ admin, account:await loadCardAccount(admin, ownerId), config:asaasConfig() })
  return res.status(200).json(publicSubscription(account))
}

async function requireLiveSubscription(req) {
  const { admin, ownerId } = await requireAdminOwner(req)
  const config = asaasConfig()
  const account = await syncCardAccount({ admin, account:await loadCardAccount(admin, ownerId), config })
  if (!account.asaas_subscription_id || account.status === 'canceled') {
    throw Object.assign(new Error('Não há assinatura ativa nesta conta.'), { statusCode:409 })
  }
  return { admin, config, account }
}

async function handleChangeCard(req, res) {
  if (!isEnabled()) return res.status(409).json({ error:'O cadastro do cartão está indisponível agora. Fale com a Zentri Tech.' })
  const { admin, config, account } = await requireLiveSubscription(req)
  const url = await openCardCheckout({
    admin, config, account,
    firstDueDate:continuationDate(account.next_due_date),
    returnPath:'/app/billing',
    extra:{ card_change_started_at:new Date().toISOString() },
  })
  return res.status(200).json({ url })
}

async function handleCancel(req, res) {
  const { admin, config, account } = await requireLiveSubscription(req)
  await endSubscription(config, account.asaas_customer_id, account.asaas_subscription_id)
  const updated = await updateAccount(admin, account.user_id, { status:'canceled', invoice_url:null, card_change_started_at:null })
  return res.status(200).json(publicSubscription(updated))
}

async function findCardAccountByEvent(admin, body) {
  const lookups = [
    ['asaas_checkout_id', body?.checkout?.id],
    ['asaas_subscription_id', body?.payment?.subscription || body?.subscription?.id],
    ['asaas_customer_id', body?.checkout?.customer || body?.payment?.customer || body?.subscription?.customer],
  ]
  for (const [column, value] of lookups) {
    if (!value || typeof value !== 'string') continue
    const { data, error } = await admin.from('billing_accounts').select('*').eq(column, value).eq('access_policy', 'cartao').limit(1)
    if (error) throw error
    if (data?.[0]) return data[0]
  }
  return null
}

async function handleWebhook(req, res) {
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth:{ persistSession:false, autoRefreshToken:false } })
  const rateLimitResult = await enforceRateLimit({ admin, req, scope:'saas-billing-webhook', limit:120, windowSeconds:60 })
  if (rateLimitResponse(res, rateLimitResult)) return

  const expectedToken = String(process.env.SAAS_BILLING_WEBHOOK_TOKEN || '')
  const receivedToken = String(req.headers['asaas-access-token'] || '')
  if (!expectedToken || receivedToken !== expectedToken) return res.status(401).json({ error:'Webhook não autenticado.' })

  const body = readBody(req)
  const cardAccount = await findCardAccountByEvent(admin, body)
  if (cardAccount) {
    await syncCardAccount({ admin, account:cardAccount, config:asaasConfig() })
    return res.status(200).json({ ok:true })
  }

  const payment = body?.payment || {}
  const externalReference = String(payment.externalReference || '')
  if (!externalReference.startsWith('saas:')) return res.status(200).json({ ok:true, ignored:true })
  const ownerId = externalReference.slice('saas:'.length)
  const status = String(payment.status || '').toUpperCase()
  const paid = ['RECEIVED', 'CONFIRMED'].includes(status)
  const overdue = status === 'OVERDUE'

  const { error } = await admin.from('billing_accounts').update({
    status:paid ? 'active' : overdue ? 'past_due' : 'pending',
    next_due_date:payment.dueDate || null,
    last_event_at:new Date().toISOString(),
  }).eq('user_id', ownerId).eq('access_policy', 'livre')
  if (error) throw error
  return res.status(200).json({ ok:true })
}

export async function handleSaasBillingRequest(req, res, action) {
  try {
    if (action === 'saas-billing-status' && req.method === 'GET') return await handleStatus(req, res)
    if (action === 'saas-billing-save-contact' && req.method === 'POST') return await handleSaveContact(req, res)
    if (action === 'saas-billing-checkout' && req.method === 'POST') return await handleCheckout(req, res)
    if (action === 'saas-billing-start-trial' && req.method === 'POST') return await handleStartTrial(req, res)
    if (action === 'saas-billing-sync' && req.method === 'POST') return await handleSync(req, res)
    if (action === 'saas-billing-change-card' && req.method === 'POST') return await handleChangeCard(req, res)
    if (action === 'saas-billing-cancel' && req.method === 'POST') return await handleCancel(req, res)
    if (action === 'saas-billing-webhook' && req.method === 'POST') return await handleWebhook(req, res)
    res.setHeader('Allow', action === 'saas-billing-status' ? 'GET' : 'POST')
    return res.status(405).json({ error:'Método não permitido.' })
  } catch (error) {
    const status = Number(error?.statusCode || 0) || (/Asaas|cupom|CPF|e-mail|assinatura/i.test(error?.message || '') ? 400 : 500)
    return res.status(status).json({ error:error?.message || 'Não foi possível processar a assinatura.' })
  }
}
