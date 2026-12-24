import { expect, test } from '@playwright/test'
import { buildAsaasCardCheckoutPayload } from '../../api/_lib/billingProvider.js'
import { firstChargeDate, statusFromPayments, syncCardAccount } from '../../api/_lib/saasBilling.js'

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
