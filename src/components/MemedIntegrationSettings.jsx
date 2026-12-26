import { useEffect, useState } from 'react'
import { C } from '../theme.js'
import { Btn } from './UI.jsx'
import { getMemedStatus, linkMemedPrescriber, registerMemedPrescriber, createMemedPrescriber, previewMemedHistory, importMemedHistory } from '../lib/memedClient.js'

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
  const today = new Date().toISOString().slice(0, 10)
  const historyStartYear = Number(today.slice(0, 4)) - 10
  const [historyPeriod, setHistoryPeriod] = useState({ initialDate:`${historyStartYear}-01-01`, finalDate:today })
  const [history, setHistory] = useState(null)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyImporting, setHistoryImporting] = useState(false)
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
  async function previewHistory() {
    setHistoryBusy(true); setHistory(null); setMessage('')
    try { setHistory(await previewMemedHistory(historyPeriod)) }
    catch (error) { setMessage(error.message || 'Não foi possível consultar o histórico da Memed.') }
    finally { setHistoryBusy(false) }
  }
  async function importHistory() {
    setHistoryImporting(true); setMessage('')
    try {
      const result = await importMemedHistory(historyPeriod)
      setHistory(previous => previous ? { ...previous, alreadyImported:(previous.alreadyImported || 0) + result.imported.length + result.skipped.length, importable:0 } : previous)
      setMessage(`Histórico importado: ${result.imported.length} receita(s) vinculada(s), ${result.skipped.length} já existente(s) e ${result.conflicts.length} sem correspondência segura.`)
    } catch (error) { setMessage(error.message || 'Não foi possível importar o histórico da Memed.') }
    finally { setHistoryImporting(false) }
  }
  return <SectionCard title="Conta Memed da clínica" subtitle="Vincule uma única conta Memed para a clínica. Depois do vínculo, todos os usuários com acesso clínico poderão emitir prescrições por este prescritor nos atendimentos.">
    <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr)', gap:12 }}>
      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
        <MiniStatus label="Serviço" value={state.integration?.available ? 'Disponível' : 'Indisponível'} />
        <MiniStatus label="Prescritor da clínica" value={state.linked ? 'Vinculado' : 'Ainda não conectado'} />
      </div>
      {state.integration?.available && state.linked && !editingLink && <div><Btn variant="ghost" onClick={() => { setEditingLink(true); setMessage('Informe o CPF ou CRM com UF do profissional que deve substituir o vínculo atual.') }}>Trocar profissional</Btn></div>}
      {state.integration?.available && (!state.linked || editingLink) && <div style={{ display:'grid', gap:8, maxWidth:560 }}>
        <label style={{ display:'grid', gap:6, color:C.textSub, fontSize:12, fontWeight:700 }}>CPF ou CRM com UF<input value={identifier} onChange={event => setIdentifier(event.target.value)} placeholder="Ex.: 123.456.789-01 ou CRM-GO 12345" style={{ padding:'11px 12px', border:`1px solid ${C.border}`, borderRadius:10, background:C.surface, color:C.text }} /></label>
        <div style={{ color:C.textDim, fontSize:12, lineHeight:1.5 }}>Use os dados do próprio profissional, com o CRM ativo. A busca só acha contas já ligadas ao SurgiMetrics, não as criadas no site ou aplicativo da Memed.</div>
        <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}><Btn disabled={busy || !identifier.trim()} onClick={link}>{busy ? 'Conectando…' : state.linked ? 'Salvar profissional' : 'Conectar profissional'}</Btn>{state.linked && <Btn variant="ghost" disabled={busy || creating} onClick={() => { setEditingLink(false); setMessage('') }}>Cancelar</Btn>}</div>
        {canRegister && <div style={{ border:`1px solid ${C.border}`, borderRadius:10, padding:12, color:C.textSub, fontSize:13, lineHeight:1.5 }}>{message && <p role="status" style={{ margin:'0 0 8px', color:C.text }}>{message}</p>}Complete os dados no Perfil profissional e cadastre por aqui.<div style={{ display:'flex', gap:10, flexWrap:'wrap', alignItems:'center', marginTop:10 }}><Btn disabled={registering} onClick={register}>{registering ? 'Cadastrando na Memed…' : 'Cadastrar e vincular pelos dados do Perfil'}</Btn><a href="/app/settings?tab=perfil" style={{ color:C.blue, fontWeight:700, fontSize:13 }}>Abrir Perfil profissional</a></div>{registerErrorCode === 'MEMED_PRESCRIBER_FIELD_REQUIRED' && <div style={{ marginTop:10, color:C.red, fontSize:12 }}>O cadastro usa os campos do Perfil: nome, CPF, data de nascimento, sexo, CRM/UF, e-mail, telefone e especialidade. O erro acima informa qual campo ainda falta.</div>}</div>}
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
      {message && !canRegister && <div role="status" style={{ color:/^(Conta|Prescritor|Histórico)/.test(message) ? C.green : C.red, fontSize:13 }}>{message}</div>}
      {state.integration?.available && <ExistingAccountGuide linked={state.linked} />}
      {state.integration?.available && state.linked && <SectionCard title="Importar histórico da Memed" subtitle="Traz receitas já emitidas para o prontuário dos pacientes. A plataforma só vincula automaticamente quando encontra uma correspondência única por CPF, telefone, e-mail ou nome exato; nenhum paciente novo é criado sem sua revisão.">
        <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr)', gap:12 }}>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap:10, maxWidth:560 }}>
            <label style={{ display:'grid', gap:6, color:C.textSub, fontSize:12, fontWeight:700 }}>De<input type="date" value={historyPeriod.initialDate} onChange={event => setHistoryPeriod(previous => ({ ...previous, initialDate:event.target.value }))} style={{ padding:'11px 12px', border:`1px solid ${C.border}`, borderRadius:10, background:C.surface, color:C.text }} /></label>
            <label style={{ display:'grid', gap:6, color:C.textSub, fontSize:12, fontWeight:700 }}>Até<input type="date" value={historyPeriod.finalDate} onChange={event => setHistoryPeriod(previous => ({ ...previous, finalDate:event.target.value }))} style={{ padding:'11px 12px', border:`1px solid ${C.border}`, borderRadius:10, background:C.surface, color:C.text }} /></label>
          </div>
          <div><Btn variant="ghost" disabled={historyBusy || historyImporting} onClick={previewHistory}>{historyBusy ? 'Consultando histórico…' : 'Verificar histórico'}</Btn></div>
          {history && <div style={{ display:'grid', gap:10 }}>
            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}><MiniStatus label="Encontradas" value={history.found} /><MiniStatus label="Prontas para importar" value={history.importable} /><MiniStatus label="Já importadas" value={history.alreadyImported} /><MiniStatus label="Precisam de revisão" value={history.conflicts} /></div>
            {!history.found && history.outsideSelectedPeriod && <div style={{ border:`1px solid ${C.border}`, borderRadius:10, padding:10, color:C.textSub, fontSize:12, lineHeight:1.5 }}>A conta Memed respondeu com histórico, mas a receita mais recente encontrada é de <b style={{ color:C.text }}>{history.latestIssueDate}</b>, fora do período selecionado. Amplie o campo “De” e consulte novamente.</div>}
            {!history.found && !history.outsideSelectedPeriod && <div style={{ border:`1px solid ${C.border}`, borderRadius:10, padding:10, color:C.textSub, fontSize:12, lineHeight:1.5 }}>A Memed não retornou prescrições nesse período. Tente um período mais amplo. Se as receitas foram feitas na conta antiga do profissional, ligue as duas contas primeiro, como explicado acima.</div>}
            {history.rows?.filter(row => row.match !== 'exact').slice(0, 8).map(row => <div key={row.externalId} style={{ border:`1px solid ${C.border}`, borderRadius:10, padding:10, color:C.textSub, fontSize:12 }}><b style={{ color:C.text }}>{row.patientName || 'Paciente não identificado'}</b> · {row.issueDate}<div>{row.match === 'ambiguous' ? 'Mais de um paciente correspondeu; não foi importada.' : row.alreadyImported ? 'Receita já está no prontuário.' : 'Nenhum paciente correspondente; cadastre ou confira os dados antes de importar.'}</div></div>)}
            <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}><Btn disabled={historyImporting || !history.importable} onClick={importHistory}>{historyImporting ? 'Importando receitas…' : `Importar ${history.importable} receita(s)`}</Btn><span style={{ color:C.textDim, fontSize:12 }}>A importação é idempotente e não duplica receitas.</span></div>
          </div>}
        </div>
      </SectionCard>}
    </div>
  </SectionCard>
}

// A conta criada no site ou app da Memed é separada da criada por um sistema
// parceiro. Só o próprio médico, com a senha dele, consegue ligar as duas.
function ExistingAccountGuide({ linked }) {
  return <SectionCard title="O profissional já tem conta na Memed?" subtitle="A conta criada no site ou aplicativo da Memed é separada da conta usada aqui. O próprio profissional liga as duas, com a senha dele.">
    <ol style={{ margin:0, paddingLeft:20, display:'grid', gap:8, color:C.text, fontSize:14, lineHeight:1.5 }}>
      {!linked && <li>Conecte ou cadastre o profissional no campo acima.</li>}
      <li>No computador, abra um paciente em Clínico e clique em “Prescrever”.</li>
      <li>No topo da tela da Memed, escolha “Entrar” e use o e-mail e a senha da conta antiga.</li>
      <li>Volte aqui e clique em “Verificar histórico”. Essa consulta não importa nada.</li>
    </ol>
    <p style={{ margin:'14px 0 0', color:C.textSub, fontSize:13, lineHeight:1.6 }}>A Memed traz os protocolos e as posologias salvas, mas não garante as receitas antigas. Se nenhuma aparecer, fale com o suporte da Memed. <b style={{ color:C.text }}>Não exclua nenhuma das contas:</b> isso apaga as receitas para sempre.</p>
  </SectionCard>
}

function SectionCard({ title, subtitle, children }) {
  return <section style={{ border:`1px solid ${C.border}`, borderRadius:16, padding:18, background:C.bg }}><h4 style={{ margin:'0 0 5px', color:C.text, fontSize:16 }}>{title}</h4><p style={{ margin:'0 0 15px', color:C.textSub, fontSize:13, lineHeight:1.6 }}>{subtitle}</p>{children}</section>
}
function MiniStatus({ label, value }) { return <span style={{ display:'inline-flex', flexDirection:'column', gap:2, padding:'8px 10px', border:`1px solid ${C.border}`, borderRadius:10, color:C.textSub, fontSize:11 }}><b style={{ color:C.text, fontSize:12 }}>{value}</b>{label}</span> }
