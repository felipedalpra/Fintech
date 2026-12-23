import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { hasSupabaseEnv } from '../lib/supabase.js'
import { Btn, Card, FInput } from '../components/UI.jsx'
import { BrandLogo } from '../components/BrandLogo.jsx'
import { C, base } from '../theme.js'
import { BILLING_LABELS } from '../billing/plans.js'
import { FIELD_STANDARDS, isValidEmail } from '../lib/formFieldStandards.js'

const PASSWORD_POLICY = {
  minLength:8,
  upper:/[A-Z]/,
  lower:/[a-z]/,
  number:/\d/,
  special:/[^A-Za-z0-9]/,
}

export function LoginPage({ initialMode = 'login' }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { user, session, loading, signIn, signUp, requestPasswordReset, verifyEmailLoginCode, resendEmailLoginCode } = useAuth()
  const [mode, setMode] = useState(initialMode)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [emailVerification, setEmailVerification] = useState(null)
  const [form, setForm] = useState({ name:'', email:'', password:'' })

  const checkoutSummary = useMemo(() => {
    const cycle = searchParams.get('cycle')
    if (!cycle) return ''
    const cycleLabel = BILLING_LABELS[cycle] || 'Mensal'
    return `Plano SurgiMetrics selecionado: ${cycleLabel}. Confirme seu e-mail para acessar a plataforma.`
  }, [searchParams])

  useEffect(() => {
    setMode(initialMode)
  }, [initialMode])

  useEffect(() => {
    const email = searchParams.get('email')
    if (email) {
      setForm(current => ({ ...current, email }))
    }
  }, [searchParams])

  const isRegister = mode === 'register'
  const passwordChecks = useMemo(() => ({
    length:form.password.length >= PASSWORD_POLICY.minLength,
    upper:PASSWORD_POLICY.upper.test(form.password),
    lower:PASSWORD_POLICY.lower.test(form.password),
    number:PASSWORD_POLICY.number.test(form.password),
    special:PASSWORD_POLICY.special.test(form.password),
  }), [form.password])
  const passwordValid = Object.values(passwordChecks).every(Boolean)

  if (!hasSupabaseEnv) {
    return <SupabaseSetupScreen />
  }

  if (!loading && user) {
    return <Navigate to={location.state?.from || '/app/dashboard'} replace />
  }

  const onChange = (field, value) => {
    setForm(prev => ({ ...prev, [field]: value }))
    if (error) setError('')
    if (message) setMessage('')
  }

  const submit = async () => {
    if (!isValidEmail(form.email)) {
      setError('Informe um e-mail válido.')
      return
    }
    if (isRegister && !searchParams.get('cycle')) {
      const checkoutParams = new URLSearchParams()
      if (form.email) checkoutParams.set('email', form.email)
      navigate(`/checkout${checkoutParams.toString() ? `?${checkoutParams.toString()}` : ''}`)
      return
    }

    if (isRegister && !passwordValid) {
      setError('A senha precisa ter no mínimo 8 caracteres, com 1 letra maiúscula, 1 minúscula, 1 número e 1 caractere especial.')
      return
    }

    setBusy(true)
    setError('')
    setMessage('')

    try {
      if (isRegister) {
        await signUp({ ...form, billingCycle:searchParams.get('cycle') || 'mensal' })
        setMessage('Conta criada. Verifique seu e-mail e confirme o cadastro antes do primeiro login.')
        navigate(`/login${location.search}`, { replace:true })
      } else {
        const result = await signIn(form)
        if (result?.requiresEmailVerification) {
          setEmailVerification({ email:result.email, reason:result.reason, token:'' })
          setMessage('Enviamos um código de verificação para o seu e-mail.')
        } else {
          navigate(location.state?.from || '/app/dashboard', { replace: true })
        }
      }
    } catch (nextError) {
      setError(nextError.message)
    } finally {
      setBusy(false)
    }
  }

  const submitEmailVerification = async () => {
    if (!emailVerification?.token) {
      setError('Informe o código recebido por e-mail.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await verifyEmailLoginCode(emailVerification)
      navigate(location.state?.from || '/app/dashboard', { replace:true })
    } catch (nextError) {
      setError(nextError.message)
    } finally {
      setBusy(false)
    }
  }

  const resendEmailVerification = async () => {
    if (!emailVerification?.email) return
    setBusy(true)
    setError('')
    try {
      await resendEmailLoginCode(emailVerification.email)
      setMessage('Um novo código foi enviado para o seu e-mail.')
    } catch (nextError) {
      setError(nextError.message)
    } finally {
      setBusy(false)
    }
  }

  const forgotPassword = async () => {
    if (!form.email) {
      setError('Informe seu e-mail para recuperar a senha.')
      return
    }

    setBusy(true)
    setError('')
    setMessage('')

    try {
      await requestPasswordReset(form.email)
      setMessage('Link de recuperacao enviado. Abra o e-mail e siga o fluxo para redefinir a senha.')
    } catch (nextError) {
      setError(nextError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page-shell">
      <section className="login-hero-panel" aria-label="SurgiMetrics">
        <div className="login-hero-content">
          <div>
            <div className="login-brand-lockup">
              <BrandLogo size="sm" />
              <img className="login-brand-lime-symbol" src="/assets/brand/surgimetrics-simbolo-verde.svg" alt="" aria-hidden="true" />
            </div>
            <p className="login-brand-descriptor">Gestão para clínicas de cirurgia plástica</p>
          </div>
          <div className="login-tagline-wrap">
            <span className="login-lime-rule" aria-hidden="true" />
            <h2>A mesma precisão, fora do<br className="login-hero-break" /> centro cirúrgico.</h2>
          </div>
        </div>
      </section>

      <section className="login-form-panel">
        <Card className="login-card" style={{ width:'100%', maxWidth:420, padding:32 }}>
          <div className="login-form-heading">
            <h1>{isRegister ? 'Criar conta' : 'Entrar'}</h1>
            <Link to="/">Voltar ao site</Link>
          </div>
          {!isRegister && !emailVerification && <p className="login-form-subtitle">Use o e-mail cadastrado na clínica.</p>}

          {checkoutSummary && (
            <div style={{ background:C.green+'14', border:`1px solid ${C.green}33`, borderRadius:12, padding:'12px 14px', color:C.green, fontSize:13, marginBottom:16 }}>
              {checkoutSummary}
            </div>
          )}

          {emailVerification ? (
            <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
              <div style={{ background:C.accent+'14', border:`1px solid ${C.accent}44`, borderRadius:12, padding:'14px 16px', color:C.textSub, fontSize:13, lineHeight:1.6 }}>
                {emailVerification.reason === 'first_login'
                  ? 'Como este é o seu primeiro acesso, confirme o código enviado para o seu e-mail antes de entrar na plataforma.'
                  : 'Como passaram 10 dias desde o seu último login, confirme o código enviado para o seu e-mail.'}
              </div>
              <FInput label="Código de verificação" value={emailVerification.token} onChange={value => {
                setEmailVerification(current => ({ ...current, token:value.replace(/\D/g, '').slice(0, 8) }))
                if (error) setError('')
              }} placeholder="Digite o código recebido" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required />
              {error && (
                <div role="alert" style={{ background:C.red+'14', border:`1px solid ${C.red}33`, borderRadius:12, padding:'12px 14px', color:C.red, fontSize:13 }}>{error}</div>
              )}
              {message && (
                <div style={{ background:C.green+'14', border:`1px solid ${C.green}33`, borderRadius:12, padding:'12px 14px', color:C.green, fontSize:13 }}>{message}</div>
              )}
              <Btn className="login-submit" onClick={submitEmailVerification} disabled={busy || !emailVerification.token} style={{ justifyContent:'center', display:'inline-flex' }}>
                {busy ? 'Validando...' : 'Confirmar código'}
              </Btn>
              <button onClick={resendEmailVerification} disabled={busy} style={{ background:'transparent', border:'none', color:C.textSub, cursor:'pointer', fontFamily:'inherit', fontSize:13 }}>
                Reenviar código
              </button>
              <button onClick={() => { setEmailVerification(null); setMessage(''); setError('') }} disabled={busy} style={{ background:'transparent', border:'none', color:C.textDim, cursor:'pointer', fontFamily:'inherit', fontSize:13 }}>
                Voltar para o login
              </button>
            </div>
          ) : <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
            {isRegister && (
              <FInput label="Nome" value={form.name} onChange={value => onChange('name', value)} placeholder="Seu nome" required />
            )}
            <FInput label="E-mail" type="email" value={form.email} onChange={value => onChange('email', value)} placeholder="voce@empresa.com" required
              format={FIELD_STANDARDS.email.format} maxLength={FIELD_STANDARDS.email.maxLength} inputMode={FIELD_STANDARDS.email.inputMode} validator={FIELD_STANDARDS.email.validate} autoComplete="email" />
            <FInput label="Senha" value={form.password} onChange={value => onChange('password', value)} type="password" placeholder="8+ caracteres, com maiúscula, minúscula, número e especial" required />

            {isRegister && (
              <div style={{ padding:'12px 14px', borderRadius:12, border:`1px solid ${C.border}`, background:C.surface, display:'grid', gap:6 }}>
                <PasswordRule ok={passwordChecks.length}>Pelo menos 8 caracteres</PasswordRule>
                <PasswordRule ok={passwordChecks.upper}>1 letra maiúscula</PasswordRule>
                <PasswordRule ok={passwordChecks.lower}>1 letra minúscula</PasswordRule>
                <PasswordRule ok={passwordChecks.number}>1 número</PasswordRule>
                <PasswordRule ok={passwordChecks.special}>1 caractere especial</PasswordRule>
                <div style={{ color:C.textDim, fontSize:12, lineHeight:1.5, marginTop:2 }}>
                  O primeiro acesso só é liberado após confirmação do e-mail.
                </div>
              </div>
            )}

            {!emailVerification && error && (
              <div style={{ background:C.red+'14', border:`1px solid ${C.red}33`, borderRadius:12, padding:'12px 14px', color:C.red, fontSize:13 }}>
                {error}
              </div>
            )}

            {!emailVerification && message && (
              <div style={{ background:C.green+'14', border:`1px solid ${C.green}33`, borderRadius:12, padding:'12px 14px', color:C.green, fontSize:13 }}>
                {message}
              </div>
            )}

            {!user && session?.user && !session.user.email_confirmed_at && (
              <div style={{ background:C.yellow+'14', border:`1px solid ${C.yellow}33`, borderRadius:12, padding:'12px 14px', color:C.yellow, fontSize:13 }}>
                Cadastro criado, mas o acesso só é liberado após confirmar o e-mail. Abra sua caixa de entrada e clique no link de verificação.
              </div>
            )}

            <Btn className="login-submit" onClick={submit} disabled={busy || !form.email || !form.password || (isRegister && (!form.name || !passwordValid))} style={{ justifyContent:'center', display:'inline-flex' }}>
              {busy ? 'Processando...' : isRegister ? 'Criar conta' : 'Entrar'}
            </Btn>

            {!isRegister && (
              <button
                onClick={forgotPassword}
                disabled={busy}
                style={{ background:'transparent', border:'none', color:C.textSub, cursor:'pointer', fontFamily:'inherit', fontSize:13 }}
              >
                Esqueci minha senha
              </button>
            )}
          </div>}

          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginTop:20, paddingTop:20, borderTop:`1px solid ${C.border}` }}>
            <span style={{ fontSize:13, color:C.textDim }}>
              {isRegister ? 'Ja tem acesso?' : 'Ainda não usa o SurgiMetrics?'}
            </span>
            <Link
              to={isRegister ? '/login' : '/checkout'}
              style={{ color:C.accentLight, textDecoration:'none', fontSize:13, fontWeight:700 }}
            >
              {isRegister ? 'Fazer login' : 'Fale com a gente'}
            </Link>
          </div>
        </Card>
      </section>

    </div>
  )
}

function SupabaseSetupScreen() {
  return (
    <div style={{ minHeight:'100vh', display:'grid', placeItems:'center', background:C.bg, padding:24 }}>
      <Card style={{ width:'min(760px, 100%)' }}>
        <div style={{ fontSize:12, color:C.accentLight, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.08em', marginBottom:12 }}>Configuracao pendente</div>
        <h1 style={{ margin:'0 0 12px', fontSize:30 }}>Faltam as variaveis do Supabase.</h1>
        <p style={{ color:C.textSub, lineHeight:1.7, marginBottom:18 }}>
          Defina `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` e `VITE_APP_URL` em um arquivo `.env` para ativar autenticacao real, reset de senha e persistencia remota.
        </p>
        <pre style={{ ...base.card, overflowX:'auto', fontSize:13 }}>{`VITE_SUPABASE_URL=https://seu-projeto.supabase.co
VITE_SUPABASE_ANON_KEY=sua-chave-anon
VITE_APP_URL=https://sua-url-publica`}</pre>
      </Card>
    </div>
  )
}

function PasswordRule({ ok, children }) {
  return (
    <div style={{ display:'flex', alignItems:'center', gap:8, fontSize:12, color:ok ? C.green : C.textDim }}>
      <span style={{ width:16, textAlign:'center', fontWeight:700 }}>{ok ? '✓' : '•'}</span>
      <span>{children}</span>
    </div>
  )
}
