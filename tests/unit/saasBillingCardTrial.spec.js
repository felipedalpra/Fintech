import { expect, test } from '@playwright/test'
import { buildAsaasCardCheckoutPayload, updateAsaasBillingCustomer } from '../../api/_lib/billingProvider.js'
import { continuationDate, endSubscription, firstChargeDate, parseBillingAddress, publicSubscription, statusFromPayments, syncCardAccount } from '../../api/_lib/saasBilling.js'

const NOW = new Date('2026-12-24T15:00:00Z')

function fakeAdmin(account) {
  const updates = []
  return { updates, from:() => ({ update:patch => { updates.push(patch); const chain = { eq:() => chain, select:() => chain, single:async () => ({ data:{ ...account, ...patch }, error:null }) }; return chain } }) }
}
function fakeConfig(subscriptions, payments = []) {
  return { apiKey:'k', environment:'sandbox', fetchImpl:async url => ({ ok:true, status:200, text:async () => JSON.stringify({ data:String(url).includes('/subscriptions?') ? subscriptions : payments }) }) }
}
const base = { user_id:'dono', access_policy:'cartao', status:'card_pending', asaas_customer_id:'cus_1', asaas_subscription_id:null, card_registered_at:null, trial_started_at:null, first_due_date:'2027-01-23' }
const subscription = { id:'sub_1', status:'ACTIVE', billingType:'CREDIT_CARD' }

test('primeira cobrança é em 30 dias, no fuso de São Paulo, e só no primeiro uso', () => {
  expect(firstChargeDate({ trialUsed:false, now:NOW })).toBe('2027-01-23')
  expect(firstChargeDate({ trialUsed:false, now:new Date('2026-12-25T01:30:00Z') })).toBe('2027-01-23')
  expect(firstChargeDate({ trialUsed:true, now:NOW })).toBe('2026-12-25')
})

test('checkout pede só cartão, é recorrente e leva a data da primeira cobrança', () => {
  const payload = buildAsaasCardCheckoutPayload({ customerId:'cus_1', amount:500, firstDueDate:'2027-01-23', externalReference:'saas:dono', returnUrl:'https://x.test/app/dashboard', itemImage:'img' })
  expect(payload.billingTypes).toEqual(['CREDIT_CARD'])
  expect(payload.chargeTypes).toEqual(['RECURRENT'])
  expect(payload.subscription).toEqual({ cycle:'MONTHLY', nextDueDate:'2027-01-23' })
  expect(payload.items[0]).toMatchObject({ quantity:1, value:500 })
  expect(payload.callback.successUrl).toBe('https://x.test/app/dashboard?cartao=ok')
  expect(() => buildAsaasCardCheckoutPayload({ customerId:'cus_1', amount:0, firstDueDate:'2027-01-23' })).toThrow('Valor')
})

test('endereço é obrigatório e segue para o cadastro do Asaas', async () => {
  const body = { zip:'74000-000', street:' Rua das Flores ', number:'10', district:'Centro' }
  const address = parseBillingAddress(body)
  expect(address).toEqual({ zip:'74000000', street:'Rua das Flores', number:'10', district:'Centro' })
  for (const [key, message] of [['zip', 'CEP'], ['street', 'rua'], ['number', 'número'], ['district', 'bairro']]) expect(() => parseBillingAddress({ ...body, [key]:'' })).toThrow(message)
  let sent
  await updateAsaasBillingCustomer({ apiKey:'k', environment:'sandbox', fetchImpl:async (url, options) => { sent = { url, method:options.method, body:JSON.parse(options.body) }; return { ok:true, status:200, text:async () => '{}' } } }, 'cus_1', { contact:{ name:'Pessoa', document:'52998224725', email:'a@b.co', phone:'' }, address })
  expect(sent).toMatchObject({ method:'PUT', body:{ postalCode:'74000000', address:'Rua das Flores', addressNumber:'10', province:'Centro' } })
  expect(sent.url).toContain('/customers/cus_1')
})

test('situação vem das cobranças reais e ignora a cobrança futura', () => {
  const today = '2027-02-10'
  expect(statusFromPayments([{ status:'PENDING', dueDate:'2027-02-23' }], today)).toBeNull()
  expect(statusFromPayments([{ status:'CONFIRMED', dueDate:'2027-01-23' }, { status:'PENDING', dueDate:'2027-02-23' }], today)).toEqual({ status:'active', next_due_date:'2027-02-23' })
  expect(statusFromPayments([{ status:'RECEIVED', dueDate:'2027-01-31' }], today)).toEqual({ status:'active', next_due_date:'2027-02-28' })
  expect(statusFromPayments([{ status:'OVERDUE', dueDate:'2027-01-23', invoiceUrl:'u' }], today)).toEqual({ status:'past_due', next_due_date:'2027-01-23', invoice_url:'u' })
})

test('cartão confirmado libera o teste uma única vez', async () => {
  const admin = fakeAdmin(base)
  const result = await syncCardAccount({ admin, account:base, config:fakeConfig([subscription], [{ status:'PENDING', dueDate:'2027-01-23' }]), now:NOW })
  expect(result).toMatchObject({ status:'trialing', asaas_subscription_id:'sub_1', next_due_date:'2027-01-23', trial_ends_at:'2027-01-23T23:59:59-03:00' })
  expect(result.card_registered_at).toBeTruthy()
  const again = fakeAdmin(result)
  await syncCardAccount({ admin:again, account:result, config:fakeConfig([subscription], [{ status:'PENDING', dueDate:'2027-01-23' }]), now:new Date('2027-01-10T12:00:00Z') })
  expect(again.updates[0].trial_started_at).toBeUndefined()
  expect(again.updates[0].card_registered_at).toBeUndefined()
})

test('sem assinatura no Asaas nada é liberado; assinatura removida vira cancelada', async () => {
  const pending = fakeAdmin(base)
  expect(await syncCardAccount({ admin:pending, account:base, config:fakeConfig([]), now:NOW })).toBe(base)
  expect(pending.updates).toEqual([])
  const registered = { ...base, status:'active', asaas_subscription_id:'sub_1', card_registered_at:'x' }
  expect((await syncCardAccount({ admin:fakeAdmin(registered), account:registered, config:fakeConfig([]), now:NOW })).status).toBe('canceled')
})

test('conta livre nunca é alterada por este fluxo', async () => {
  const free = { ...base, access_policy:'livre', status:'active' }
  const admin = fakeAdmin(free)
  expect(await syncCardAccount({ admin, account:free, config:fakeConfig([subscription]), now:NOW })).toBe(free)
  expect(admin.updates).toEqual([])
})

// Asaas em memória: remover a assinatura muda o que as próximas consultas devolvem.
function memoryAsaas({ subscriptions, payments = {}, keepPaymentsOnDelete = false }) {
  const state = { subscriptions:[...subscriptions], payments:structuredClone(payments), calls:[] }
  const reply = (data, ok = true) => ({ ok, status:ok ? 200 : 404, text:async () => JSON.stringify(data) })
  return { state, config:{ apiKey:'k', environment:'sandbox', fetchImpl:async (url, { method }) => {
    const { pathname, searchParams } = new URL(url)
    const id = pathname.split('/').pop()
    if (method === 'DELETE') {
      state.calls.push(id)
      if (pathname.includes('/subscriptions/')) {
        if (!state.subscriptions.some(item => item.id === id)) return reply({ errors:[{ description:'não encontrada' }] }, false)
        state.subscriptions = state.subscriptions.filter(item => item.id !== id)
        if (!keepPaymentsOnDelete) state.payments[id] = (state.payments[id] || []).filter(item => item.status === 'CONFIRMED')
      } else for (const key of Object.keys(state.payments)) state.payments[key] = state.payments[key].filter(item => item.id !== id)
      return reply({ deleted:true })
    }
    return reply({ data:pathname.endsWith('/subscriptions') ? state.subscriptions : state.payments[searchParams.get('subscription')] || [] })
  } } }
}
const paying = { ...base, status:'active', asaas_subscription_id:'sub_1', card_registered_at:'x', trial_started_at:'x', next_due_date:'2027-03-23', first_due_date:'2027-03-23', card_change_started_at:'2027-03-10T12:00:00Z' }
const swapped = { id:'sub_2', status:'ACTIVE', billingType:'CREDIT_CARD', dateCreated:'2027-03-10' }
const march = new Date('2027-03-10T15:00:00Z')

test('troca de cartão encerra a assinatura antiga só depois da nova e mantém a data', async () => {
  const waiting = memoryAsaas({ subscriptions:[subscription], payments:{ sub_1:[{ id:'p1', status:'CONFIRMED', dueDate:'2027-02-23' }, { id:'p2', status:'PENDING', dueDate:'2027-03-23' }] } })
  const still = await syncCardAccount({ admin:fakeAdmin(paying), account:paying, config:waiting.config, now:march })
  expect(waiting.state.calls).toEqual([])
  expect(still).toMatchObject({ asaas_subscription_id:'sub_1', card_change_started_at:paying.card_change_started_at })

  const done = memoryAsaas({ subscriptions:[subscription, swapped], payments:{ sub_1:[{ id:'p1', status:'CONFIRMED', dueDate:'2027-02-23' }, { id:'p2', status:'PENDING', dueDate:'2027-03-23' }], sub_2:[{ id:'p3', status:'PENDING', dueDate:'2027-03-23' }] } })
  const result = await syncCardAccount({ admin:fakeAdmin(paying), account:paying, config:done.config, now:march })
  expect(done.state.calls).toEqual(['sub_1'])
  expect(result).toMatchObject({ asaas_subscription_id:'sub_2', status:'active', next_due_date:'2027-03-23', card_change_started_at:null })
})

test('se o cartão antigo já pagou o período, a assinatura nova é descartada para não cobrar em dobro', async () => {
  const asaas = memoryAsaas({ subscriptions:[subscription, swapped], payments:{ sub_1:[{ id:'p2', status:'CONFIRMED', dueDate:'2027-03-23' }], sub_2:[{ id:'p3', status:'PENDING', dueDate:'2027-03-23' }] } })
  const result = await syncCardAccount({ admin:fakeAdmin(paying), account:paying, config:asaas.config, now:new Date('2027-03-23T15:00:00Z') })
  expect(asaas.state.calls).toEqual(['sub_2'])
  expect(result).toMatchObject({ asaas_subscription_id:'sub_1', status:'active', next_due_date:'2027-04-23', card_change_started_at:null })
})

test('sem pedido de troca, outra assinatura do cliente não é tocada', async () => {
  const asaas = memoryAsaas({ subscriptions:[swapped, subscription], payments:{} })
  const account = { ...paying, card_change_started_at:null }
  expect((await syncCardAccount({ admin:fakeAdmin(account), account, config:asaas.config, now:march })).asaas_subscription_id).toBe('sub_1')
  expect(asaas.state.calls).toEqual([])
})

test('cancelar remove cobranças abertas, preserva as pagas e pode ser repetido', async () => {
  const asaas = memoryAsaas({ keepPaymentsOnDelete:true, subscriptions:[subscription], payments:{ sub_1:[{ id:'p1', status:'CONFIRMED', dueDate:'2027-02-23' }, { id:'p2', status:'PENDING', dueDate:'2027-03-23' }] } })
  await endSubscription(asaas.config, 'cus_1', 'sub_1')
  expect(asaas.state.payments.sub_1.map(item => item.id)).toEqual(['p1'])
  await endSubscription(asaas.config, 'cus_1', 'sub_1')
  expect(asaas.state.calls).toEqual(['sub_1', 'p2', 'sub_1'])
})

test('reativar ou trocar preserva o período garantido e nunca cobra no mesmo dia', () => {
  expect(continuationDate('2027-01-23', NOW)).toBe('2027-01-23')
  expect(continuationDate('2026-12-24', NOW)).toBe('2026-12-25')
  expect(continuationDate(null, NOW)).toBe('2026-12-25')
  expect(publicSubscription({ status:'trialing', trial_ends_at:'2027-01-24T02:59:59+00:00', next_due_date:'2027-01-23' }).inTrial).toBe(true)
  expect(publicSubscription({ status:'trialing', trial_ends_at:'2027-01-24T02:59:59+00:00', next_due_date:'2027-04-10' }).inTrial).toBe(false)
})
