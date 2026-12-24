import { expect, test } from '@playwright/test'
import { trustedAdminEmail, clinicOwnerIds, handlePlatformAdminRequest, listPlatformBillingAccounts } from '../../api/_lib/platformAdmin.js'

function mockRes() {
  const res = {
    statusCode: null,
    body: null,
    headers: {},
    status(code) { res.statusCode = code; return res },
    json(payload) { res.body = payload; return res },
    setHeader(key, value) { res.headers[key] = value },
  }
  return res
}

test('a central de cobrança considera somente os donos das clínicas', async () => {
  const ownerId = 'owner-1'
  const memberId = 'member-1'
  const calls = []
  const admin = {
    from(table) {
      calls.push(table)
      if (table === 'clinics') {
        return { select:async () => ({ data:[{ owner_id:ownerId }, { owner_id:ownerId }], error:null }) }
      }
      return {
        select() {
          return {
            in(column, values) {
              calls.push({ column, values })
              return {
                order:async () => ({
                  data:[{ user_id:ownerId }, { user_id:memberId }].filter(row => values.includes(row.user_id)),
                  error:null,
                }),
              }
            },
          }
        },
      }
    },
  }

  expect(clinicOwnerIds([{ owner_id:ownerId }, { owner_id:ownerId }, { owner_id:null }])).toEqual([ownerId])
  await expect(listPlatformBillingAccounts(admin)).resolves.toEqual([{ user_id:ownerId }])
  expect(calls).toContainEqual({ column:'user_id', values:[ownerId] })
})

test('sem sessão, responde 401 em vez de deixar a rejeição escapar (mesma classe de bug corrigida em saasBilling)', async () => {
  const req = { method: 'GET', headers: {}, body: {} }
  const res = mockRes()

  await expect(handlePlatformAdminRequest(req, res, 'platform-admin-list-accounts')).resolves.toBeDefined()
  expect(res.statusCode).toBe(401)
  expect(res.body.error).toContain('Sessão ausente')
})

test('método não suportado responde 405 em vez de crashar', async () => {
  const req = { method: 'DELETE', headers: {}, body: {} }
  const res = mockRes()

  await handlePlatformAdminRequest(req, res, 'platform-admin-list-accounts')
  expect(res.statusCode).toBe(405)
})

test('checagem de status (usada pelo roteador do frontend) nunca lança erro, mesmo sem sessão', async () => {
  const req = { method: 'GET', headers: {}, body: {} }
  const res = mockRes()

  await handlePlatformAdminRequest(req, res, 'platform-admin-status')
  expect(res.statusCode).toBe(200)
  expect(res.body).toEqual({ isPlatformAdmin: false })
})

test('conta criada sem confirmar o e-mail não vira administradora da plataforma', () => {
  expect(trustedAdminEmail({ email:'Admin@zentri.test', created_at:'2026-11-20T10:00:00Z' })).toBe('admin@zentri.test')
  expect(trustedAdminEmail({ email:'admin@zentri.test', created_at:'2026-12-24T19:00:00Z' })).toBe('')
  expect(trustedAdminEmail({ email:'admin@zentri.test' })).toBe('')
})
