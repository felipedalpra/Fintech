import { useEffect, useId, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { hasSupabaseEnv } from '../lib/supabase.js'
import { Card } from '../components/UI.jsx'
import { CONTACT_LINK } from '../components/LegalPage.jsx'
import { C, base } from '../theme.js'
import { BILLING_LABELS } from '../billing/plans.js'
import { FIELD_STANDARDS, isValidEmail } from '../lib/formFieldStandards.js'
import './LoginPage.css'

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
    if (isRegister ? !form.name.trim() : !form.password) {
      setError(isRegister ? 'Informe seu nome.' : 'Informe sua senha.')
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
      setMessage('Link de recuperação enviado. Abra o e-mail e siga o fluxo para redefinir a senha.')
    } catch (nextError) {
      setError(nextError.message)
    } finally {
      setBusy(false)
    }
  }

  const note = (tone, children, role) => <div className={`login-note is-${tone}`} role={role}>{children}</div>

  return (
    <div className="login-page">
      <div className="login-stage">
        <section className="login-brand" aria-label="SurgiMetrics">
          <div>
            <Link to="/" className="login-brand__logo" aria-label="SurgiMetrics, voltar ao site">
              <img src="/assets/brand/surgimetrics-horizontal-off-white.svg" alt="SurgiMetrics" />
              <img className="login-brand__symbol" src="/assets/brand/surgimetrics-simbolo-lima.svg" alt="" aria-hidden="true" />
            </Link>
            <p className="login-brand__descriptor">Gestão para clínicas de cirurgia plástica</p>
          </div>
          <div className="login-brand__tagline">
            <span aria-hidden="true" />
            <p>A mesma precisão, <br />fora do centro cirúrgico.</p>
          </div>
        </section>

        <main className="login-card">
          <h1>{isRegister ? 'Criar conta' : 'Entrar'}</h1>
          {!isRegister && !emailVerification && <p className="login-card__subtitle">Use o e-mail cadastrado na clínica.</p>}
          {checkoutSummary && note('ok', checkoutSummary)}

          {emailVerification ? (
            <form className="login-form" noValidate onSubmit={event => { event.preventDefault(); submitEmailVerification() }}>
              {note('info', emailVerification.reason === 'first_login'
                ? 'Como este é o seu primeiro acesso, confirme o código enviado para o seu e-mail antes de entrar na plataforma.'
                : 'Como passaram 10 dias desde o seu último login, confirme o código enviado para o seu e-mail.')}
              <LoginField label="Código de verificação" value={emailVerification.token} onChange={value => {
                setEmailVerification(current => ({ ...current, token:value.replace(/\D/g, '').slice(0, 8) }))
                if (error) setError('')
              }} placeholder="Digite o código recebido" inputMode="numeric" autoComplete="one-time-code" maxLength={8} />
              {error && note('error', error, 'alert')}
              {message && note('ok', message, 'status')}
              <button type="submit" className="login-submit" disabled={busy || !emailVerification.token}>{busy ? 'Validando...' : 'Confirmar código'}</button>
              <button type="button" className="login-link" onClick={resendEmailVerification} disabled={busy}>Reenviar código</button>
              <button type="button" className="login-link is-quiet" onClick={() => { setEmailVerification(null); setMessage(''); setError('') }} disabled={busy}>Voltar para o login</button>
            </form>
          ) : (
            <form className="login-form" noValidate onSubmit={event => { event.preventDefault(); if (!busy) submit() }}>
              {isRegister && <LoginField label="Nome" value={form.name} onChange={value => onChange('name', value)} placeholder="Seu nome" autoComplete="name" />}
              <LoginField label="E-mail" type="email" value={form.email} onChange={value => onChange('email', FIELD_STANDARDS.email.format ? FIELD_STANDARDS.email.format(value) : value)} placeholder="voce@clinica.com.br" maxLength={FIELD_STANDARDS.email.maxLength} inputMode={FIELD_STANDARDS.email.inputMode} autoComplete="email" />
              <LoginField label="Senha" type="password" value={form.password} onChange={value => onChange('password', value)} autoComplete={isRegister ? 'new-password' : 'current-password'}
                help={isRegister ? '' : 'Mínimo de 8 caracteres, com maiúscula, número e símbolo.'} />

              {isRegister && (
                <div className="login-rules">
                  <PasswordRule ok={passwordChecks.length}>Pelo menos 8 caracteres</PasswordRule>
                  <PasswordRule ok={passwordChecks.upper}>1 letra maiúscula</PasswordRule>
                  <PasswordRule ok={passwordChecks.lower}>1 letra minúscula</PasswordRule>
                  <PasswordRule ok={passwordChecks.number}>1 número</PasswordRule>
                  <PasswordRule ok={passwordChecks.special}>1 caractere especial</PasswordRule>
                  <p>O primeiro acesso só é liberado após confirmação do e-mail.</p>
                </div>
              )}

              {error && note('error', error, 'alert')}
              {message && note('ok', message, 'status')}
              {!user && session?.user && !session.user.email_confirmed_at && note('warn', 'Cadastro criado, mas o acesso só é liberado após confirmar o e-mail. Abra sua caixa de entrada e clique no link de verificação.')}

              <button type="submit" className="login-submit" disabled={busy}>{busy ? 'Processando...' : isRegister ? 'Criar conta' : 'Entrar'}</button>
              {!isRegister && <button type="button" className="login-link" onClick={forgotPassword} disabled={busy}>Esqueci minha senha</button>}
            </form>
          )}

          <p className="login-card__footer">
            {isRegister
              ? <>Já tem acesso? <Link to="/login">Fazer login</Link></>
              : <>Ainda não usa o SurgiMetrics? <a href={CONTACT_LINK} target="_blank" rel="noreferrer">Fale com a gente</a></>}
          </p>
        </main>

        <p className="login-version">Zentri Tech · versão 2.0</p>
      </div>
    </div>
  )
}

function LoginField({ label, type = 'text', value, onChange, help, ...inputProps }) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const isPassword = type === 'password'
  return (
    <div className="login-field">
      <label htmlFor={id}>{label}</label>
      <div>
        <input id={id} type={isPassword && visible ? 'text' : type} value={value} onChange={event => onChange(event.target.value)} aria-describedby={help ? `${id}-help` : undefined} {...inputProps} />
        {isPassword && (
          <button type="button" onClick={() => setVisible(current => !current)} aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={visible}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" /><circle cx="12" cy="12" r="2.8" />{visible && <path d="M4 20 20 4" />}
            </svg>
          </button>
        )}
      </div>
      {help && <small id={`${id}-help`}>{help}</small>}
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
  return <div className={ok ? 'is-ok' : ''}><span aria-hidden="true">{ok ? '✓' : '•'}</span>{children}</div>
}
