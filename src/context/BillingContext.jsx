import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ensureBillingAccount, fetchBillingAccess } from '../lib/billingStore.js'
import { useAuth } from './AuthContext.jsx'

const BillingContext = createContext(null)
const E2E_BYPASS_AUTH = import.meta.env.VITE_E2E_BYPASS_AUTH === 'true'

export function BillingProvider({ children }) {
  const { user } = useAuth()
  const [billing, setBilling] = useState(null)
  const [loading, setLoading] = useState(true)
  const [access, setAccess] = useState(null)
  const [error, setError] = useState('')
  const lastUserIdRef = useRef(null)

  useEffect(() => {
    if (E2E_BYPASS_AUTH) {
      // Permite que testes e2e simulem uma clínica com preço contratado diferente do
      // padrão (ex.: ajustado pela Zentri Tech em /zentri-admin) sem precisar de backend.
      const overrideCents = typeof window !== 'undefined' ? window.sessionStorage.getItem('surgimetrics_e2e_contracted_cents') : null
      setBilling({
        status:'active',
        selected_plan:'mensal',
        ...(overrideCents ? { contracted_monthly_value_cents:Number(overrideCents) } : {}),
      })
      const e2eAccess = typeof window !== 'undefined' ? window.localStorage.getItem('surgimetrics_e2e_billing_access') : null
      setAccess(e2eAccess ? JSON.parse(e2eAccess) : null)
      setLoading(false)
      setError('')
      return
    }

    let active = true

    async function bootstrap(attempt = 0) {
      if (!user?.id) {
        setBilling(null)
        setAccess(null)
        setLoading(false)
        lastUserIdRef.current = null
        return
      }

      if (attempt === 0) {
        const isSameUser = lastUserIdRef.current === user.id
        if (!isSameUser) setLoading(true)
        setError('')
      }

      try {
        const account = await ensureBillingAccount()
        if (!active) return
        setBilling(account)
        // Se a consulta falhar, ninguém é bloqueado: uma instabilidade não pode parar a clínica.
        fetchBillingAccess().then(next => { if (active) setAccess(next) }).catch(() => {})
        lastUserIdRef.current = user.id
        if (active) setLoading(false)
      } catch (nextError) {
        if (!active) return
        if (attempt < 2) {
          setTimeout(() => bootstrap(attempt + 1), 1000 * Math.pow(2, attempt))
          return
        }
        setError(nextError.message || 'Nao foi possivel carregar o billing da conta.')
        setLoading(false)
      }
    }

    bootstrap()
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id])

  const value = useMemo(() => ({
    billing,
    access,
    billingLoading:loading,
    billingError:error,
    async refreshBilling() {
      if (!user) return null
      const account = await ensureBillingAccount()
      setBilling(account)
      return account
    },
    async refreshAccess() {
      const next = await fetchBillingAccess()
      setAccess(next)
      return next
    },
  }), [billing, access, error, loading, user])

  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>
}

export function useBilling() {
  const context = useContext(BillingContext)
  if (!context) throw new Error('useBilling must be used within BillingProvider')
  return context
}
