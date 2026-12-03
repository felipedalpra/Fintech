import { useEffect, useState } from 'react'
import { C } from '../theme.js'
import { Btn } from './UI.jsx'
import { getMemedStatus, linkMemedPrescriber } from '../lib/memedClient.js'

export function MemedIntegrationSettings() {
  const [state, setState] = useState({ integration:{ available:false }, linked:false })
  const [identifier, setIdentifier] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => { getMemedStatus().then(setState).catch(() => setState({ integration:{ available:false }, linked:false })) }, [])
  async function link() {
    setBusy(true); setMessage('')
    try { const next = await linkMemedPrescriber(identifier); setState(next); setMessage('Conta Memed vinculada. O token é atualizado automaticamente ao abrir uma prescrição.') }
    catch (error) { setMessage(error.message || 'Não foi possível vincular a conta Memed.') }
    finally { setBusy(false) }
  }
  return <SectionCard title="Prescrição médica Memed" subtitle="A Memed é o provedor principal de prescrições médicas. As chaves ficam somente no backend e a BRy continua separada para assinaturas genéricas.">
    <div style={{ display:'grid', gap:12 }}>
      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
        <MiniStatus label="Ambiente" value={state.integration?.available ? 'Homologação disponível' : 'Desativada'} />
        <MiniStatus label="Prescritor" value={state.linked ? 'Vinculado' : 'Não vinculado'} />
        <MiniStatus label="BRy" value="Preservada" />
      </div>
      {state.integration?.available && !state.linked && <div style={{ display:'grid', gap:8, maxWidth:560 }}>
        <label style={{ display:'grid', gap:6, color:C.textSub, fontSize:12, fontWeight:700 }}>Identificador da conta existente (CPF, external ID ou CRM + UF)<input value={identifier} onChange={event => setIdentifier(event.target.value)} placeholder="Ex.: 12345678901 ou 12345SP" style={{ padding:'11px 12px', border:`1px solid ${C.border}`, borderRadius:10, background:C.surface, color:C.text }} /></label>
        <div><Btn disabled={busy || !identifier.trim()} onClick={link}>{busy ? 'Validando…' : 'Vincular conta existente'}</Btn></div>
      </div>}
      {!state.integration?.available && <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6 }}>A Memed permanece desligada até as credenciais oficiais de homologação serem configuradas no backend. O fluxo atual de receita simples e a integração BRy continuam disponíveis.</div>}
      {message && <div role="status" style={{ color:message.startsWith('Conta') ? C.green : C.red, fontSize:13 }}>{message}</div>}
    </div>
  </SectionCard>
}

function SectionCard({ title, subtitle, children }) {
  return <section style={{ border:`1px solid ${C.border}`, borderRadius:16, padding:18, background:C.bg }}><h4 style={{ margin:'0 0 5px', color:C.text, fontSize:16 }}>{title}</h4><p style={{ margin:'0 0 15px', color:C.textSub, fontSize:13, lineHeight:1.6 }}>{subtitle}</p>{children}</section>
}
function MiniStatus({ label, value }) { return <span style={{ display:'inline-flex', flexDirection:'column', gap:2, padding:'8px 10px', border:`1px solid ${C.border}`, borderRadius:10, color:C.textSub, fontSize:11 }}><b style={{ color:C.text, fontSize:12 }}>{value}</b>{label}</span> }
