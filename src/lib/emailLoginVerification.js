export const EMAIL_LOGIN_REVERIFY_DAYS = 10

export function emailLoginVerificationReason(state, now = new Date()) {
  if (!state?.first_login_verified_at) return 'first_login'
  if (!state?.last_login_at) return 'inactive_login'

  const lastLoginAt = new Date(state.last_login_at).getTime()
  const currentTime = new Date(now).getTime()
  if (!Number.isFinite(lastLoginAt) || !Number.isFinite(currentTime)) return 'inactive_login'

  const elapsedMs = currentTime - lastLoginAt
  const thresholdMs = EMAIL_LOGIN_REVERIFY_DAYS * 24 * 60 * 60 * 1000
  return elapsedMs >= thresholdMs ? 'inactive_login' : null
}

export function requiresEmailLoginVerification(state, now = new Date()) {
  const reason = emailLoginVerificationReason(state, now)
  return { required: Boolean(reason), reason }
}
