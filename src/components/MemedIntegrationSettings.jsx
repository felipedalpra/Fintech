import { useEffect, useState } from 'react'
import { C } from '../theme.js'
import { Btn } from './UI.jsx'
import { getMemedStatus, linkMemedPrescriber, registerMemedPrescriber, createMemedPrescriber } from '../lib/memedClient.js'

export function MemedIntegrationSettings() {
  const [state, setState] = useState({ integration:{ available:false }, linked:false })
  const [identifier, setIdentifier] = useState('')
  const [createForm, setCreateForm] = useState({ nome:'', sobrenome:'', cpf:'', data_nascimento:'', sexo:'', crm:'', uf:'', email:'', telefone:'', especialidade:'', external_id:'' })
  const [creating, setCreating] = useState(false)
  const [registering, setRegistering] = useState(false)
  const [canRegister, setCanRegister] = useState(false)
  const [registerErrorCode, setRegisterErrorCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [editingLink, setEditingLink] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => { getMemedStatus().then(setState).catch(() => setState({ integration:{ available:false }, linked:false })) }, [])
  async function link() {
    setBusy(true); setMessage('')
    try { const next = await linkMemedPrescriber(identifier); setState(next); setEditingLink(false); setCanRegister(false); setMessage('Conta Memed da clínica vinculada. Usuários com acesso clínico poderão emitir por este prescritor.') }
    catch (error) { setCanRegister(error.code === 'MEMED_PRESCRIBER_NOT_REGISTERED'); setMessage(error.message || 'Não foi possível vincular a conta Memed.') }
    finally { setBusy(false) }
  }
  async function register() {
    setRegistering(true); setMessage(''); setRegisterErrorCode('')
    try { const next = await registerMemedPrescriber(); setState(next); setEditingLink(false); setCanRegister(false); setMessage('Prescritor cadastrado e vinculado à conta Memed da clínica. Usuários com acesso clínico poderão emitir por ele.') }
    catch (error) { setRegisterErrorCode(error.code || ''); setMessage(error.message || 'Não foi possível cadastrar o profissional na Memed.') }
    finally { setRegistering(false) }
  }
  function updateCreateField(field, value) { setCreateForm(previous => ({ ...previous, [field]:value })) }
  async function create() {
    setCreating(true); setMessage('')
    try { const next = await createMemedPrescriber(createForm); setState(next); setEditingLink(false); setMessage('Prescritor de homologação cadastrado e vinculado.') }
    catch (error) { setMessage(error.message || 'Não foi possível cadastrar o prescritor de homologação.') }
    finally { setCreating(false) }
  }
  return <SectionCard title="Conta Memed da clínica" subtitle="Vincule uma única conta Memed para a clínica. Depois do vínculo, todos os usuários com acesso clínico poderão emitir prescrições por este prescritor nos atendimentos.">
    <div style={{ display:'grid', gap:12 }}>
      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
        <MiniStatus label="Serviço" value={state.integration?.available ? 'Disponível' : 'Indisponível'} />
        <MiniStatus label="Prescritor da clínica" value={state.linked ? 'Vinculado' : 'Ainda não conectado'} />
      </div>
      {state.integration?.available && state.linked && !editingLink && <div><Btn variant="ghost" onClick={() => { setEditingLink(true); setMessage('Informe o CPF ou CRM com UF do profissional que deve substituir o vínculo atual.') }}>Trocar profissional</Btn></div>}
      {state.integration?.available && (!state.linked || editingLink) && <div style={{ display:'grid', gap:8, maxWidth:560 }}>
        <label style={{ display:'grid', gap:6, color:C.textSub, fontSize:12, fontWeight:700 }}>CPF ou CRM com UF<input value={identifier} onChange={event => setIdentifier(event.target.value)} placeholder="Ex.: 12345678901 ou 12345SP" style={{ padding:'11px 12px', border:`1px solid ${C.border}`, borderRadius:10, background:C.surface, color:C.text }} /></label>
        <div style={{ color:C.textDim, fontSize:12, lineHeight:1.5 }}>Use os dados do próprio profissional. O cadastro precisa existir na Memed e o CRM deve estar ativo.</div>
        <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}><Btn disabled={busy || !identifier.trim()} onClick={link}>{busy ? 'Conectando…' : state.linked ? 'Salvar profissional' : 'Conectar profissional'}</Btn>{state.linked && <Btn variant="ghost" disabled={busy || creating} onClick={() => { setEditingLink(false); setMessage('') }}>Cancelar</Btn>}</div>
        {canRegister && <div style={{ border:`1px solid ${C.border}`, borderRadius:10, padding:12, color:C.textSub, fontSize:13, lineHeight:1.5 }}>A Memed não encontrou esse profissional para as credenciais da clínica. Complete os dados obrigatórios no Perfil profissional e tente cadastrar na conta de produção.<div style={{ display:'flex', gap:10, flexWrap:'wrap', alignItems:'center', marginTop:10 }}><Btn disabled={registering} onClick={register}>{registering ? 'Cadastrando na Memed…' : 'Cadastrar e vincular pelos dados do Perfil'}</Btn><a href="/app/settings?tab=perfil" style={{ color:C.blue, fontWeight:700, fontSize:13 }}>Abrir Perfil profissional</a></div>{registerErrorCode === 'MEMED_PRESCRIBER_FIELD_REQUIRED' && <div style={{ marginTop:10, color:C.red, fontSize:12 }}>O cadastro usa os campos do Perfil: nome, CPF, data de nascimento, sexo, CRM/UF, e-mail, telefone e especialidade. O erro acima informa qual campo ainda falta.</div>}</div>}
        {state.integration?.environment === 'homologacao' && <>
          <div style={{ borderTop:`1px solid ${C.border}`, marginTop:8, paddingTop:14, color:C.textSub, fontSize:13, lineHeight:1.5 }}>Ou cadastre um profissional de teste para experimentar o recurso.</div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
            {['nome','sobrenome','cpf','data_nascimento','crm','uf','email','telefone','especialidade','external_id'].map(field => <input key={field} value={createForm[field]} onChange={event => updateCreateField(field, event.target.value)} placeholder={{ nome:'Nome', sobrenome:'Sobrenome', cpf:'CPF (11 números)', data_nascimento:'Nascimento DD/MM/AAAA', crm:'CRM', uf:'UF', email:'E-mail', telefone:'Telefone', especialidade:'Especialidade', external_id:'External ID único' }[field]} style={{ padding:'10px 11px', border:`1px solid ${C.border}`, borderRadius:10, background:C.surface, color:C.text }} />)}
            <select value={createForm.sexo} onChange={event => updateCreateField('sexo', event.target.value)} style={{ padding:'10px 11px', border:`1px solid ${C.border}`, borderRadius:10, background:C.surface, color:C.text }}><option value="">Sexo</option><option value="F">Feminino</option><option value="M">Masculino</option></select>
          </div>
          <div><Btn disabled={creating || Object.values(createForm).some(value => !String(value).trim())} onClick={create}>{creating ? 'Cadastrando…' : 'Cadastrar e vincular prescritor'}</Btn></div>
        </>}
      </div>}
      {!state.integration?.available && <div style={{ color:C.textSub, fontSize:13, lineHeight:1.6 }}>A prescrição digital ficará disponível assim que a integração for ativada para sua clínica.</div>}
      {message && <div role="status" style={{ color:/^(Conta|Prescritor)/.test(message) ? C.green : C.red, fontSize:13 }}>{message}</div>}
    </div>
  </SectionCard>
}

function SectionCard({ title, subtitle, children }) {
  return <section style={{ border:`1px solid ${C.border}`, borderRadius:16, padding:18, background:C.bg }}><h4 style={{ margin:'0 0 5px', color:C.text, fontSize:16 }}>{title}</h4><p style={{ margin:'0 0 15px', color:C.textSub, fontSize:13, lineHeight:1.6 }}>{subtitle}</p>{children}</section>
}
function MiniStatus({ label, value }) { return <span style={{ display:'inline-flex', flexDirection:'column', gap:2, padding:'8px 10px', border:`1px solid ${C.border}`, borderRadius:10, color:C.textSub, fontSize:11 }}><b style={{ color:C.text, fontSize:12 }}>{value}</b>{label}</span> }
