import { useState } from 'react'
import { C } from '../theme.js'
import { Btn } from './UI.jsx'
import { patientOptionLabel } from '../lib/patientNames.js'

const HINT = {
  full:'Paciente sugerido pelo nome',
  partial:'Só parte do nome confere — verifique antes de confirmar',
  ambiguous:'Mais de um cadastro possível — escolha o certo',
}

// Mostra o vínculo de uma entrada com o paciente. Nunca grava sozinho: toda ligação passa por um
// clique. O select só é montado quando aberto, porque uma planilha pode ter milhares de linhas.
export function RevenuePatientPicker({ patientId, suggestion, patients, onPick, disabled = false, rowLabel = '' }) {
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState('')
  const status = suggestion?.status || 'none'
  const candidates = suggestion?.candidates || []
  const single = ['full', 'partial'].includes(status) ? candidates[0] : null
  const linked = patientId ? patients.find(patient => patient.id === patientId) : null
  const row = { display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', marginTop:8 }
  const small = { padding:'5px 10px', fontSize:12 }
  const suffix = rowLabel ? ` ${rowLabel}` : ''

  async function pick(id) {
    const done = await onPick(id)
    if (done === false) return
    setOpen(false)
    setChoice('')
  }

  if (open) {
    const candidateIds = new Set(candidates.map(patient => patient.id))
    const others = patients.filter(patient => !candidateIds.has(patient.id))
    return (
      <div style={row}>
        <select aria-label={`Paciente da entrada${suffix}`} value={choice} disabled={disabled} onChange={event => setChoice(event.target.value)}
          style={{ background:C.input || C.surface, color:C.text, border:`1px solid ${C.border}`, borderRadius:8, padding:'7px 9px', fontSize:12.5, fontFamily:'inherit', maxWidth:'100%' }}>
          <option value="">Selecione o paciente…</option>
          {candidates.length > 0 && <optgroup label="Parecidos">{candidates.map(patient => <option key={patient.id} value={patient.id}>{patientOptionLabel(patient, patients)}</option>)}</optgroup>}
          <optgroup label="Todos os pacientes">{others.map(patient => <option key={patient.id} value={patient.id}>{patientOptionLabel(patient, patients)}</option>)}</optgroup>
        </select>
        <Btn onClick={() => pick(choice)} disabled={disabled || !choice} style={small}>Confirmar</Btn>
        {patientId && <Btn variant="ghost" onClick={() => pick(null)} disabled={disabled} style={small}>Deixar sem paciente</Btn>}
        <Btn variant="ghost" onClick={() => { setOpen(false); setChoice('') }} disabled={disabled} style={small}>Voltar</Btn>
      </div>
    )
  }

  if (patientId) {
    return (
      <div style={row}>
        <span style={{ color:C.green, fontSize:12, fontWeight:700 }}>✓ Paciente: {linked?.full_name || 'cadastro não encontrado na lista ativa'}</span>
        <Btn variant="ghost" onClick={() => setOpen(true)} disabled={disabled} style={small}>Trocar</Btn>
      </div>
    )
  }

  return (
    <div style={row}>
      {status !== 'none' && <span style={{ color:status === 'full' ? C.textSub : C.yellow, fontSize:12 }}>{HINT[status]}{single ? <>: <strong style={{ color:C.text }}>{single.full_name}</strong></> : ''}</span>}
      {single && <Btn variant="success" onClick={() => pick(single.id)} disabled={disabled} style={small}>Confirmar paciente</Btn>}
      <Btn variant="ghost" onClick={() => setOpen(true)} disabled={disabled} style={small}>{single ? 'Escolher outro' : 'Escolher paciente'}</Btn>
    </div>
  )
}
