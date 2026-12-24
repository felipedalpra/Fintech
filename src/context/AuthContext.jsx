import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { getAppOrigin, hasSupabaseEnv, supabase } from '../lib/supabase.js'

const AuthContext = createContext(null)
const E2E_BYPASS_AUTH = import.meta.env.VITE_E2E_BYPASS_AUTH === 'true'
const E2E_USER_ID = import.meta.env.VITE_E2E_USER_ID || 'e2e-user-id'
// Stopgap (02/12/2026): se o envio do código de verificação falhar (ex.: SMTP fora do ar),
// não bloqueia o acesso — a senha já foi conferida, então o risco de deixar entrar é baixo
// perto do risco de travar usuário real fora da plataforma. Login seguinte tenta de novo
// (não chama complete_email_login_verification aqui). Defina VITE_EMAIL_LOGIN_VERIFICATION_FAIL_OPEN=false
// na Vercel para voltar ao bloqueio estrito assim que o SMTP estiver confirmado funcionando.
const EMAIL_LOGIN_VERIFICATION_FAIL_OPEN = import.meta.env.VITE_EMAIL_LOGIN_VERIFICATION_FAIL_OPEN !== 'false'

export function mapAuthError(error, fallback) {
  const message = error?.message || ''
  if (/error sending/i.test(message)) return 'Não conseguimos enviar o e-mail agora. Tente novamente em alguns minutos.'
  if (/already registered/i.test(message)) return 'Já existe uma conta com este e-mail. Faça login.'
  if (/invalid login credentials/i.test(message)) return 'E-mail ou senha incorretos.'
  return message || fallback
}

function resolveVerifiedUser(session) {
  const nextUser = session?.user ?? null
  if (!nextUser?.email_confirmed_at) return null
  return nextUser
}

function isMissingEmailVerificationMigration(error) {
  return error?.code === 'PGRST202' || /email_login_verification_status|record_email_login|complete_email_login_verification|could not find the function/i.test(error?.message || '')
}

async function requestEmailLoginCode(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase()
  const { error } = await supabase.auth.signInWithOtp({
    email:normalizedEmail,
    options:{ shouldCreateUser:false },
  })
  if (error) throw new Error(mapAuthError(error, 'Nao foi possivel enviar o código por e-mail.'))
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [isRecoveryMode, setIsRecoveryMode] = useState(false)
  const authFlowRef = useRef('')

  useEffect(() => {
    if (E2E_BYPASS_AUTH) {
      // Páginas públicas (site e login) só aparecem para quem está fora da conta.
      if (window.localStorage.getItem('surgimetrics_e2e_signed_out') === 'true') {
        setLoading(false)
        return
      }
      const mockSession = {
        user:{
          id:E2E_USER_ID,
          email:'e2e@surgimetrics.local',
          created_at:window.localStorage.getItem('surgimetrics_e2e_created_at') || undefined,
          email_confirmed_at:'2026-01-01T00:00:00.000Z',
          user_metadata:{ name:'E2E User' },
        },
      }
      setSession(mockSession)
      setUser(mockSession.user)
      setLoading(false)
      return
    }

    if (!hasSupabaseEnv) {
      setLoading(false)
      return
    }

    let mounted = true

    async function bootstrap() {
      const { data, error } = await supabase.auth.getSession()
      if (!mounted) return

      if (error) {
        setLoading(false)
        return
      }

      setSession(data.session ?? null)
      setUser(resolveVerifiedUser(data.session))
      setLoading(false)
    }

    bootstrap()

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setIsRecoveryMode(event === 'PASSWORD_RECOVERY')
      setLoading(false)

      if (event === 'SIGNED_OUT') {
        setSession(null)
        setUser(null)
        return
      }

      if (!nextSession) {
        // Evita desmontagem por estados transitórios ao trocar de aba.
        return
      }

      setSession(nextSession)
      const verifiedUser = resolveVerifiedUser(nextSession)
      if (authFlowRef.current === 'password-check' || authFlowRef.current === 'email-verification') return
      // Mantem a mesma referencia quando o usuario nao mudou (ex.: refresh de token ao voltar para a aba).
      setUser(prevUser => {
        if (verifiedUser && prevUser?.id === verifiedUser.id) return prevUser
        return verifiedUser || prevUser || null
      })
    })

    return () => {
      mounted = false
      listener.subscription.unsubscribe()
    }
  }, [])

  const value = useMemo(() => ({
    session,
    user,
    loading,
    isRecoveryMode,
    async signIn({ email, password }) {
      if (!hasSupabaseEnv) throw new Error('Supabase nao configurado.')
      authFlowRef.current = 'password-check'
      const { data, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) {
        authFlowRef.current = ''
        throw new Error(mapAuthError(error, 'Nao foi possivel entrar.'))
      }
      if (!data?.user?.email_confirmed_at) {
        await supabase.auth.signOut()
        authFlowRef.current = ''
        throw new Error('Confirme seu e-mail antes de acessar a plataforma.')
      }

      const { data:statusData, error:statusError } = await supabase.rpc('email_login_verification_status')
      if (statusError && !isMissingEmailVerificationMigration(statusError)) {
        await supabase.auth.signOut()
        authFlowRef.current = ''
        throw new Error('Nao foi possivel validar a verificacao adicional. Tente novamente.')
      }

      if (statusData?.required) {
        try {
          await requestEmailLoginCode(email)
        } catch (requestError) {
          if (EMAIL_LOGIN_VERIFICATION_FAIL_OPEN) {
            authFlowRef.current = ''
            setSession(data.session ?? null)
            setUser(data.user)
            return { requiresEmailVerification:false, emailVerificationSendFailed:true }
          }
          await supabase.auth.signOut()
          authFlowRef.current = ''
          throw requestError
        }
        await supabase.auth.signOut()
        setSession(null)
        setUser(null)
        authFlowRef.current = 'email-verification'
        return { requiresEmailVerification:true, reason:statusData.reason || 'first_login', email }
      }

      if (!statusError) {
        const { error:recordError } = await supabase.rpc('record_email_login')
        if (recordError) {
          await supabase.auth.signOut()
          authFlowRef.current = ''
          throw new Error('Nao foi possivel registrar o acesso. Tente novamente.')
        }
      }

      authFlowRef.current = ''
      setSession(data.session ?? null)
      setUser(data.user)
      return { requiresEmailVerification:false }
    },
    async verifyEmailLoginCode({ email, token }) {
      if (!hasSupabaseEnv) throw new Error('Supabase nao configurado.')
      const normalizedEmail = String(email || '').trim().toLowerCase()
      const normalizedToken = String(token || '').replace(/\D/g, '').slice(0, 8)
      if (!normalizedEmail || normalizedToken.length < 6) throw new Error('Informe o código recebido por e-mail.')

      authFlowRef.current = 'email-verification'
      const { data, error } = await supabase.auth.verifyOtp({ email:normalizedEmail, token:normalizedToken, type:'email' })
      if (error || !data?.user?.email_confirmed_at) {
        throw new Error(mapAuthError(error, 'Código inválido ou expirado.'))
      }

      const { error:completeError } = await supabase.rpc('complete_email_login_verification')
      if (completeError && !isMissingEmailVerificationMigration(completeError)) {
        await supabase.auth.signOut()
        authFlowRef.current = ''
        throw new Error('Nao foi possivel concluir a verificacao. Tente novamente.')
      }

      authFlowRef.current = ''
      setSession(data.session ?? null)
      setUser(data.user)
      return data.user
    },
    async resendEmailLoginCode(email) {
      await requestEmailLoginCode(email)
    },
    async signUp({ name, email, password, billingCycle }) {
      if (!hasSupabaseEnv) throw new Error('Supabase nao configurado.')
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${getAppOrigin()}/login`,
          data: {
            name: name.trim(),
            selected_billing_cycle: billingCycle || 'mensal',
          },
        },
      })

      if (error) throw new Error(mapAuthError(error, 'Nao foi possivel criar a conta.'))
      // Com "Confirm email" desligado no Supabase, a conta já nasce com sessão e entra direto.
      // Com a opção ligada não vem sessão, e a pessoa confirma pelo link antes do primeiro login.
      const verifiedUser = resolveVerifiedUser(data?.session)
      if (!verifiedUser) return { signedIn:false }
      setSession(data.session)
      setUser(verifiedUser)
      return { signedIn:true }
    },
    async signOut() {
      if (!hasSupabaseEnv) return
      const { error } = await supabase.auth.signOut()
      if (error) throw new Error(mapAuthError(error, 'Nao foi possivel sair da conta.'))
    },
    async requestPasswordReset(email) {
      if (!hasSupabaseEnv) throw new Error('Supabase nao configurado.')
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${getAppOrigin()}/reset-password`,
      })

      if (error) throw new Error(mapAuthError(error, 'Nao foi possivel enviar o link de recuperacao.'))
    },
    async updatePassword(password) {
      if (!hasSupabaseEnv) throw new Error('Supabase nao configurado.')
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw new Error(mapAuthError(error, 'Nao foi possivel atualizar a senha.'))
      setIsRecoveryMode(false)
    },
  }), [session, user, loading, isRecoveryMode])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
