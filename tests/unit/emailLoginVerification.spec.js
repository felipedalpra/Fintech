import { expect, test } from '@playwright/test'
import { emailLoginVerificationReason, requiresEmailLoginVerification } from '../../src/lib/emailLoginVerification.js'

const now = new Date('2026-12-01T12:00:00.000Z')

test('exige verificação no primeiro login', () => {
  expect(requiresEmailLoginVerification({}, now)).toEqual({ required:true, reason:'first_login' })
})

test('exige verificação quando o último login completou 10 dias', () => {
  expect(emailLoginVerificationReason({ first_login_verified_at:'2026-11-01T12:00:00.000Z', last_login_at:'2026-11-21T12:00:00.000Z' }, now)).toBe('inactive_login')
})

test('não exige nova verificação antes de completar 10 dias', () => {
  expect(requiresEmailLoginVerification({ first_login_verified_at:'2026-11-01T12:00:00.000Z', last_login_at:'2026-11-21T12:00:01.000Z' }, now)).toEqual({ required:false, reason:null })
})
