import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { C } from '../theme.js'
import { FInput } from './UI.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { loadPersonOrigin, loadReferrers, savePersonOrigin } from '../lib/patientOriginStore.js'
import {
  ORIGIN_SOURCES, ORIGIN_CHANNELS, FOLLOWED_FOR, changeOrigin, matchReferrer, originFromRow, referrerOptions,
} from '../lib/patientOrigin.js'

const withBlank = options => [{ v:'', l:'Não informado' }, ...options]
const TYPING_PAUSE_MS = 600

// As perguntas de origem, iguais em todas as telas. `typing` avisa que a mudança veio de texto livre.
export function PatientOriginFields({ value, onChange, excludePatientId }) {
  const { user } = useAuth()
  const { ownerId } = useUserRole()
  const clinicOwner = ownerId || user?.id
  const [referrers, setReferrers] = useState([])
  const asksReferrer = value.source === 'indicacao'

  useEffect(() => {
    if (!asksReferrer || !clinicOwner) return
    let active = true
    loadReferrers(clinicOwner).then(({ data }) => { if (active && data) setReferrers(data) }).catch(() => {})
    return () => { active = false }
  }, [asksReferrer, clinicOwner])

  const options = useMemo(() => referrerOptions(referrers, excludePatientId), [referrers, excludePatientId])
  const set = (patch, typing = false) => onChange(changeOrigin(value, patch), { typing })
  const grid = { display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap:14 }

  return (
    <div style={grid}>
      <FInput label="Como conheceu" value={value.source} onChange={source => set({ source })} options={withBlank(ORIGIN_SOURCES)} />
      {asksReferrer && (
        <FInput label="Quem indicou" value={options.find(option => option.id === value.referredByPatientId)?.label || value.referredByName}
          onChange={text => set(matchReferrer(options, text), true)} creatable options={options.map(option => ({ v:option.label, l:option.label }))}
          maxLength={120} placeholder="Paciente ou outro nome"
          help={value.referredByPatientId ? 'Paciente da clínica' : value.referredByName ? 'Nome de fora do cadastro' : undefined} />
      )}
      {value.source === 'instagram' && (
        <FInput label="Há quanto tempo segue" value={value.followedFor} onChange={followedFor => set({ followedFor })} options={withBlank(FOLLOWED_FOR)} />
      )}
      {value.source === 'outro' && (
        <FInput label="Qual" value={value.sourceDetail} onChange={sourceDetail => set({ sourceDetail }, true)} maxLength={120} placeholder="Ex.: evento, convênio" />
      )}
      <FInput label="Por onde falou primeiro" value={value.channel} onChange={channel => set({ channel })} options={withBlank(ORIGIN_CHANNELS)} />
    </div>
  )
}

// Mesmas perguntas, gravando sozinhas a cada resposta: a origem é da pessoa, não do formulário
// aberto, e nunca impede salvar a consulta ou a cirurgia. `onlyWhenMissing` some para quem já tem
// origem. Sem conseguir ler o que está gravado, não pergunta (mostra `fallback`).
export function PatientOriginCard(props) {
  const person = props.patientId || props.contactId
  return person ? <OriginCard key={person} {...props} /> : props.fallback || null
}

function OriginCard({ patientId, contactId, onlyWhenMissing = false, fallback = null, onAnswer, onSaved }) {
  const [state, setState] = useState('loading')
  const [origin, setOrigin] = useState(null)
  const [status, setStatus] = useState('')
  const queue = useRef(Promise.resolve())
  const pending = useRef(null)
  const timer = useRef(null)
  const mounted = useRef(true)
  const notify = useRef(onSaved)
  notify.current = onSaved

  useEffect(() => {
    let active = true
    loadPersonOrigin({ patientId, contactId }).then(({ row, error }) => {
      if (!active) return
      setOrigin(originFromRow(row))
      setState(error ? 'unavailable' : onlyWhenMissing && row?.source ? 'answered' : 'ready')
    }).catch(() => { if (active) setState('unavailable') })
    return () => { active = false }
  }, [patientId, contactId, onlyWhenMissing])

  // Uma gravação por vez e sempre a resposta mais recente: respostas rápidas não se sobrepõem.
  const flush = useCallback(() => {
    clearTimeout(timer.current)
    queue.current = queue.current.then(async () => {
      const next = pending.current
      if (!next) return
      pending.current = null
      const { row, error } = await savePersonOrigin({ patientId, contactId }, next)
      if (error) {
        if (!pending.current) pending.current = next
        if (mounted.current) setStatus('erro')
        return
      }
      if (!pending.current && mounted.current) setStatus('salvo')
      notify.current?.(row)
    })
  }, [patientId, contactId])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; if (pending.current) flush() }
  }, [flush])

  const change = (next, { typing }) => {
    setOrigin(next)
    onAnswer?.(next)
    setStatus('salvando')
    pending.current = next
    clearTimeout(timer.current)
    if (typing) timer.current = setTimeout(flush, TYPING_PAUSE_MS)
    else flush()
  }

  if (state === 'unavailable') return fallback
  if (state !== 'ready') return null
  return (
    <section aria-label="Como chegou até a clínica" data-testid="patient-origin" style={{ border:`1px solid ${C.border}`, borderRadius:12, background:C.surface, padding:'14px 16px 16px' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:10, marginBottom:12, flexWrap:'wrap' }}>
        <strong style={{ fontSize:13, color:C.text }}>Como chegou até a clínica</strong>
        <span role="status" style={{ fontSize:12, color:status === 'erro' ? C.red : C.textSub }}>
          {status === 'salvando' && 'Salvando…'}
          {status === 'salvo' && 'Salvo'}
          {status === 'erro' && <>Não foi gravado. <button type="button" onClick={() => { setStatus('salvando'); flush() }} style={{ background:'none', border:'none', padding:0, color:C.accent, fontWeight:700, cursor:'pointer', fontFamily:'inherit', fontSize:12, textDecoration:'underline' }}>Tentar de novo</button></>}
          {!status && onlyWhenMissing && 'Pergunta feita uma vez só'}
        </span>
      </div>
      <PatientOriginFields value={origin} onChange={change} excludePatientId={patientId} />
    </section>
  )
}
