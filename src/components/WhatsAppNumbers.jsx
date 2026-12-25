import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { Btn, ConfirmModal, FInput } from './UI.jsx'
import { FIELD_STANDARDS } from '../lib/formFieldStandards.js'
import { formatPhone } from '../lib/whatsappInboxFormat.js'
import './WhatsAppSettings.css'

// Gerência dos números de WhatsApp Business da clínica (admin). Evolution usa
// chave global somente no backend; Z-API permanece disponível para rollback.
const WEBHOOK_BASE = 'https://www.surgimetrics.com.br/api/whatsapp?action=webhook'
const E2E_BYPASS_AUTH = import.meta.env.VITE_E2E_BYPASS_AUTH === 'true'

export function WhatsAppNumbers({ canManageAll = true }) {
  const { ownerId } = useUserRole()
  const [numbers, setNumbers] = useState([])
  const [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true)
  const [label, setLabel] = useState('')
  const [phone, setPhone] = useState('')
  const [provider, setProvider] = useState('evolution')
  const [instanceUrl, setInstanceUrl] = useState('')
  const [apiToken, setApiToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [editInstanceUrl, setEditInstanceUrl] = useState('')
  const [editApiToken, setEditApiToken] = useState('')
  const [connectionBusy, setConnectionBusy] = useState(null)
  const [connectionStatus, setConnectionStatus] = useState({})
  const [qrCode, setQrCode] = useState(null)
  const [pendingEvents, setPendingEvents] = useState([])
  const [replayBusy, setReplayBusy] = useState(null)
  const [archiveBusy, setArchiveBusy] = useState(null)
  const [confirmArchive, setConfirmArchive] = useState(null)

  async function load() {
    const [numResult, memRes] = await Promise.allSettled([
      whatsappApi('list-numbers', {}),
      canManageAll ? supabase.rpc('clinic_team') : Promise.resolve({ data:[], error:null }), // somente gestores precisam do roster para atribuir números
    ])
    if (numResult.status === 'fulfilled') {
      setNumbers(numResult.value.numbers || [])
      setPendingEvents(numResult.value.pendingEvents || [])
    }
    else setMsg({ type:'error', text:numResult.reason?.message || 'Não foi possível carregar os números.' })
    if (memRes.status === 'fulfilled' && !memRes.value.error) setMembers((memRes.value.data ?? []).filter(m => m.user_id))
    else setMsg(current => current || ({ type:'error', text:'Não foi possível carregar a equipe.' }))
    setLoading(false)
  }
  useEffect(() => { load() }, [canManageAll])

  async function whatsappApi(action, payload) {
    const accessToken = E2E_BYPASS_AUTH
      ? 'e2e-token'
      : (await supabase.auth.getSession()).data.session?.access_token
    if (!accessToken) throw new Error('Sessão inválida. Entre novamente.')
    const response = await fetch(`/api/whatsapp?action=${encodeURIComponent(action)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || `Falha na integração do WhatsApp (HTTP ${response.status}).`)
    return data
  }

  function testConnection(payload) {
    return whatsappApi('test-connection', payload)
  }

  // Define o responsável (dono) do número: equipe/gestão só veem as conversas dos números delas.
  async function assign(id, assigned_user_id) {
    const { error } = await supabase.from('whatsapp_numbers').update({ assigned_user_id: assigned_user_id || null }).eq('id', id)
    if (error) { setMsg({ type:'error', text:`Não foi possível atribuir o número: ${error.message}` }); return }
    setNumbers(prev => prev.map(x => x.id === id ? { ...x, assigned_user_id: assigned_user_id || null } : x))
  }

  async function add(e) {
    e.preventDefault()
    if (!label.trim() || (provider === 'zapi' && (!instanceUrl.trim() || !apiToken.trim()))) {
      setMsg({ type: 'error', text: provider === 'evolution' ? 'Informe o nome/função do número.' : 'Preencha label, URL da instância e token Z-API.' })
      return
    }
    setSaving(true)
    setMsg(null)
    if (provider === 'evolution') {
      try {
        const result = await whatsappApi('provision-number', { label: label.trim(), phone: phone.replace(/\D/g, '') || null })
        setQrCode({ numberId: result.number?.id, label: result.number?.label || label.trim(), ...(result.qrcode || {}) })
        setMsg({ type: 'success', text: `Instância de "${label.trim()}" criada. Escaneie o QR Code pelo WhatsApp Business.` })
        setLabel(''); setPhone('')
        await load()
      } catch (error) {
        setMsg({ type: 'error', text: error.message })
        await load()
      } finally {
        setSaving(false)
      }
      return
    }
    let connection
    try {
      connection = await testConnection({ instanceUrl: instanceUrl.trim(), apiToken: apiToken.trim() })
    } catch (error) {
      setSaving(false)
      setMsg({ type: 'error', text: error.message })
      return
    }
    const webhook_secret = (crypto?.randomUUID?.() || Math.random().toString(36).slice(2)).replace(/-/g, '')
    const { data: createdNumber, error } = await supabase.from('whatsapp_numbers').insert({
      user_id: ownerId,
      label: label.trim(),
      phone: phone.replace(/\D/g, '') || null,
      instance_url: connection.instanceUrl,
      api_token: apiToken.trim(),
      webhook_secret,
      provider: 'zapi',
      active: false,
    }).select('id').single()
    if (error) { setSaving(false); setMsg({ type: 'error', text: error.message }); return }
    try {
      await testConnection({ whatsappNumberId: createdNumber.id })
    } catch (error) {
      setSaving(false)
      setMsg({ type: 'error', text: `Número salvo, mas o webhook não foi confirmado: ${error.message}` })
      load()
      return
    }
    setSaving(false)
    setMsg({ type: 'success', text: `Número "${label.trim()}" adicionado e webhook configurado automaticamente.` })
    setLabel(''); setPhone(''); setInstanceUrl(''); setApiToken('')
    load()
  }

  function beginEdit(n) {
    setEditingId(n.id)
    setEditInstanceUrl('')
    setEditApiToken('')
    setMsg(null)
  }

  async function checkConnection(n) {
    setConnectionBusy(n.id)
    setMsg(null)
    try {
      await testConnection({ whatsappNumberId: n.id })
      setConnectionStatus(prev => ({ ...prev, [n.id]: { ok: true, text: 'Conectado, celular sincronizado' } }))
    } catch (error) {
      setConnectionStatus(prev => ({ ...prev, [n.id]: { ok: false, text: error.message } }))
      setMsg({ type: 'error', text: error.message })
    }
    setConnectionBusy(null)
  }

  async function connectEvolution(n) {
    setConnectionBusy(n.id)
    setMsg(null)
    try {
      const result = await whatsappApi('connect-instance', { whatsappNumberId: n.id })
      setQrCode({ numberId: n.id, label: n.label, ...(result.qrcode || {}) })
      setConnectionStatus(prev => ({ ...prev, [n.id]: { ok: result.state === 'open', text: result.state === 'open' ? 'Conectado' : 'Aguardando leitura do QR Code' } }))
      await load()
    } catch (error) {
      setConnectionStatus(prev => ({ ...prev, [n.id]: { ok: false, text: error.message } }))
      setMsg({ type: 'error', text: error.message })
    } finally {
      setConnectionBusy(null)
    }
  }

  // Com o QR aberto, acompanha a conexão sozinho até virar "open" (ou até o QR
  // expirar) — sem isso a tela fica presa em "aguardando QR" até alguém recarregar.
  useEffect(() => {
    if (!qrCode?.numberId) return undefined
    const numberId = qrCode.numberId
    const POLL_MS = 3000
    const MAX_ATTEMPTS = 40 // ~2min, cobre a janela normal de validade do QR
    let attempts = 0
    let cancelled = false

    const interval = setInterval(async () => {
      attempts += 1
      try {
        const result = await whatsappApi('list-numbers', {})
        if (cancelled) return
        setNumbers(result.numbers || [])
        setPendingEvents(result.pendingEvents || [])
        const updated = (result.numbers || []).find(x => x.id === numberId)
        if (updated?.active && updated.connection_state === 'open') {
          cancelled = true
          clearInterval(interval)
          setConnectionStatus(prev => ({ ...prev, [numberId]: { ok:true, text:'Conectado, celular sincronizado' } }))
          setMsg({ type:'success', text:`"${updated.label}" conectado com sucesso.` })
          setQrCode(null)
          return
        }
      } catch { /* tenta de novo no próximo ciclo; erro de rede pontual não encerra o acompanhamento */ }
      if (attempts >= MAX_ATTEMPTS && !cancelled) {
        cancelled = true
        clearInterval(interval)
        setConnectionStatus(prev => ({ ...prev, [numberId]: { ok:false, text:'QR Code expirado. Gere outro para conectar.' } }))
      }
    }, POLL_MS)

    return () => { cancelled = true; clearInterval(interval) }
  }, [qrCode?.numberId])

  async function saveConnection(n) {
    if (!editInstanceUrl.trim() || !editApiToken.trim()) {
      setMsg({ type: 'error', text: 'Informe novamente a URL da instância e o Client-Token.' })
      return
    }
    setConnectionBusy(n.id)
    setMsg(null)
    try {
      const connection = await testConnection({
        whatsappNumberId: n.id,
        instanceUrl: editInstanceUrl.trim(),
        apiToken: editApiToken.trim(),
      })
      setEditingId(null)
      setEditInstanceUrl('')
      setEditApiToken('')
      setConnectionStatus(prev => ({ ...prev, [n.id]: { ok: true, text: 'Conectado, celular sincronizado' } }))
      setMsg({ type: 'success', text: `Conexão de "${n.label}" testada e salva. Mensagens enviadas pelo WhatsApp também serão sincronizadas.` })
    } catch (error) {
      setConnectionStatus(prev => ({ ...prev, [n.id]: { ok: false, text: error.message } }))
      setMsg({ type: 'error', text: error.message })
    }
    setConnectionBusy(null)
  }

  async function toggleActive(n) {
    setConnectionBusy(n.id)
    setMsg(null)
    try {
      const result = await whatsappApi('set-number-active', { whatsappNumberId:n.id, active:!n.active })
      setNumbers(prev => prev.map(x => x.id === n.id ? { ...x, active:result.active } : x))
    } catch (error) {
      setMsg({ type:'error', text:error.message })
    } finally {
      setConnectionBusy(null)
    }
  }

  // Remove o número da lista principal sem apagar cadastro, mensagens ou histórico —
  // a sessão na Evolution é desconectada, mas o número pode ser restaurado depois e
  // reconectado pelo fluxo normal de "Conectar / novo QR".
  async function archiveNumber(n) {
    setArchiveBusy(n.id)
    setMsg(null)
    try {
      await whatsappApi('set-number-archived', { whatsappNumberId:n.id, archived:true })
      setConfirmArchive(null)
      setMsg({ type:'success', text:`"${n.label}" foi removido da lista. Clique em "Números removidos" para reconectar quando quiser.` })
      await load()
    } catch (error) {
      setMsg({ type:'error', text:error.message })
    } finally {
      setArchiveBusy(null)
    }
  }

  async function restoreNumber(n) {
    setArchiveBusy(n.id)
    setMsg(null)
    try {
      await whatsappApi('set-number-archived', { whatsappNumberId:n.id, archived:false })
      setMsg({ type:'success', text:`"${n.label}" voltou para a lista. Leia o QR Code para reconectar.` })
      await load()
    } catch (error) {
      setMsg({ type:'error', text:error.message })
    } finally {
      setArchiveBusy(null)
    }
  }

  async function replayPending(n) {
    const events = pendingEvents.filter(event => event.whatsapp_number_id === n.id)
    // Não bloqueia por número inativo: um connection.update preso é exatamente o que
    // destrava a reconexão (o backend decide, por tipo de evento, o que pode seguir).
    setReplayBusy(n.id)
    setMsg(null)
    try {
      for (const event of events) await whatsappApi('replay-webhook', { eventId:event.id })
      setMsg({ type:'success', text:`${events.length === 1 ? '1 mensagem recuperada' : `${events.length} mensagens recuperadas`}.` })
      await load()
    } catch (error) {
      setMsg({ type:'error', text:`A recuperação parou: ${error.message}` })
      await load()
    } finally {
      setReplayBusy(null)
    }
  }

  function webhookUrl(n) {
    return n.provider === 'evolution'
      ? `${WEBHOOK_BASE}&number=${n.id}`
      : `${WEBHOOK_BASE}&number=${n.id}&token=${n.webhook_secret || ''}`
  }
  function copy(text) {
    try { navigator.clipboard?.writeText(text); setMsg({ type: 'success', text: 'Endereço copiado.' }) } catch { /* ignore */ }
  }

  const qrImage = qrCode?.base64
    ? (String(qrCode.base64).startsWith('data:image/') ? qrCode.base64 : `data:image/png;base64,${qrCode.base64}`)
    : null
  const visibleNumbers = numbers.filter(n => !n.archived_at)
  const archivedNumbers = numbers.filter(n => n.archived_at)

  // Uma frase por número: a situação real, sem jargão.
  function situation(n) {
    const checked = connectionStatus[n.id]
    if (checked) return checked
    if (n.provider === 'evolution' && n.connection_state === 'connecting') return { ok:false, text:'Aguardando a leitura do QR Code' }
    if (n.provider === 'evolution' && n.connection_state !== 'open') return { ok:false, text:'Desconectado' }
    return n.active ? { ok:true, text:'Conectado' } : { off:true, text:'Desativado' }
  }
  const lastEvent = n => n.last_webhook_at ? new Date(n.last_webhook_at).toLocaleString('pt-BR', { dateStyle:'short', timeStyle:'short' }) : null

  return (
    <div className="wa-set">
      <h3>Números de WhatsApp</h3>
      <p className="wa-set-intro">{canManageAll
        ? 'Conecte os números de WhatsApp Business da clínica e escolha quem atende cada um.'
        : 'Aqui você conecta, reconecta ou remove o número de WhatsApp atribuído à sua conta.'}</p>

      {msg && <p className={`wa-set-message ${msg.type === 'error' ? 'is-error' : ''}`} role={msg.type === 'error' ? 'alert' : 'status'}>{msg.text}</p>}

      {qrCode && <div className="wa-set-qr" data-testid="evolution-qrcode">
        {qrImage && <img src={qrImage} alt={`QR Code de ${qrCode.label}`} />}
        <div>
          <h4>Conectar {qrCode.label}</h4>
          {qrImage || qrCode.pairingCode ? <ol><li>No celular, abra o WhatsApp Business.</li><li>Toque em Dispositivos conectados e em Conectar dispositivo.</li><li>Aponte a câmera para este código.</li></ol> : <p className="wa-set-soft">O QR Code ainda não ficou pronto. Gere outro em alguns segundos.</p>}
          {qrCode.pairingCode && <p>Ou digite o código <strong>{qrCode.pairingCode}</strong></p>}
          <button type="button" className="wa-set-link" onClick={() => setQrCode(null)}>Fechar</button>
        </div>
      </div>}

      {loading ? <p className="wa-set-soft">Carregando números…</p>
        : visibleNumbers.length === 0 ? <p className="wa-set-soft">Nenhum número conectado ainda.</p>
        : visibleNumbers.map(n => {
          const pending = pendingEvents.filter(event => event.whatsapp_number_id === n.id), state = situation(n), busy = connectionBusy === n.id, connected = state.ok
          return <section key={n.id} className="wa-set-item">
            <div className="wa-set-head">
              <div><h4>{n.label}</h4>{n.phone && <p className="wa-set-soft">{formatPhone(n.phone)}</p>}<p className={`wa-set-state ${state.ok ? 'is-ok' : state.off ? 'is-off' : ''}`}>{state.text}</p>{lastEvent(n) && <p className="wa-set-soft">Último sinal do WhatsApp em {lastEvent(n)}</p>}</div>
              <div className="wa-set-row">
                {n.provider === 'evolution'
                  ? <Btn variant={connected ? 'ghost' : 'primary'} disabled={busy} onClick={() => connectEvolution(n)}>{busy ? 'Aguarde…' : connected ? 'Gerar novo QR Code' : 'Conectar com QR Code'}</Btn>
                  : <Btn variant="ghost" onClick={() => editingId === n.id ? setEditingId(null) : beginEdit(n)}>{editingId === n.id ? 'Cancelar edição' : 'Editar conexão'}</Btn>}
                <Btn variant="ghost" disabled={busy} onClick={() => checkConnection(n)}>Testar conexão</Btn>
              </div>
            </div>

            {editingId === n.id && n.provider !== 'evolution' && <div className="wa-set-fields">
              <p className="wa-set-soft">Por segurança, os dados atuais não aparecem. Informe os dois de novo; a conexão é testada antes de salvar.</p>
              <FInput label="URL da instância Z-API" value={editInstanceUrl} onChange={setEditInstanceUrl} placeholder="https://api.z-api.io/instances/ID/token/TOKEN" />
              <FInput label="Client-Token Z-API" value={editApiToken} onChange={setEditApiToken} type="password" placeholder="token de segurança da conta" />
              <div className="wa-set-row"><Btn onClick={() => saveConnection(n)} disabled={busy}>{busy ? 'Testando…' : 'Testar e salvar'}</Btn></div>
            </div>}

            {canManageAll && <label className="wa-set-field">Quem atende
              <select value={n.assigned_user_id || ''} onChange={event => assign(n.id, event.target.value)}>
                <option value="">Só administradores</option>
                {members.map(m => <option key={m.user_id} value={m.user_id}>{m.member_email}</option>)}
              </select>
            </label>}

            {pending.length > 0 && <div className="wa-set-row wa-set-soft"><span>{pending.length === 1 ? '1 mensagem recebida não foi gravada.' : `${pending.length} mensagens recebidas não foram gravadas.`}</span>
              <button type="button" className="wa-set-link" disabled={replayBusy === n.id} onClick={() => replayPending(n)}>{replayBusy === n.id ? 'Recuperando…' : 'Recuperar agora'}</button></div>}

            <div className="wa-set-row" style={{ gap:22 }}>
              <button type="button" className="wa-set-link" disabled={busy} onClick={() => toggleActive(n)}>{n.active ? 'Desativar' : 'Ativar'}</button>
              <button type="button" className="wa-set-link is-danger" disabled={archiveBusy === n.id} onClick={() => setConfirmArchive(n)}>Remover conexão</button>
            </div>
            {canManageAll && <details className="wa-set-technical"><summary>Dados técnicos</summary>
              <p className="wa-set-soft">Serviço: {n.provider === 'evolution' ? 'Evolution' : 'Z-API'}. Endereço que recebe as mensagens:</p>
              <code>{webhookUrl(n)}</code><button type="button" className="wa-set-link" onClick={() => copy(webhookUrl(n))}>Copiar endereço</button></details>}
          </section>
        })}

      {archivedNumbers.length > 0 && <details className="wa-set-technical" style={{ marginTop:20 }}>
        <summary>Números removidos ({archivedNumbers.length})</summary>
        {archivedNumbers.map(n => <div key={n.id} className="wa-set-row" style={{ padding:'10px 0' }}>
          <span style={{ flex:'1 1 200px' }}><strong>{n.label}</strong>{n.phone && <span className="wa-set-soft"> {formatPhone(n.phone)}</span>}</span>
          <Btn variant="ghost" disabled={archiveBusy === n.id} onClick={() => restoreNumber(n)}>{archiveBusy === n.id ? 'Restaurando…' : 'Reconectar'}</Btn>
        </div>)}
      </details>}

      <ConfirmModal
        open={Boolean(confirmArchive)}
        onClose={() => setConfirmArchive(null)}
        onConfirm={() => archiveNumber(confirmArchive)}
        title="Remover conexão"
        message={confirmArchive ? `"${confirmArchive.label}" vai sair da lista e a sessão do WhatsApp será desconectada. O histórico de mensagens continua guardado e você pode reconectar esse número depois em "Números removidos".` : ''}
        confirmLabel="Remover"
        busy={archiveBusy === confirmArchive?.id}
      />

      {canManageAll && <form onSubmit={add} className="wa-set-add">
        <h4>Adicionar número</h4>
        <FInput label="Nome/função" value={label} onChange={setLabel} placeholder="Ex: Concierge" />
        <FInput label="Telefone (opcional)" value={phone} onChange={setPhone} placeholder="(11) 99999-0000" help="Com DDD."
          format={FIELD_STANDARDS.phone.format} maxLength={FIELD_STANDARDS.phone.maxLength} inputMode={FIELD_STANDARDS.phone.inputMode} validator={FIELD_STANDARDS.phone.validate} />
        <label className="wa-set-field">Serviço de conexão
          <select value={provider} onChange={event => setProvider(event.target.value)}><option value="evolution">QR Code (recomendado)</option><option value="zapi">Z-API (antigo)</option></select>
        </label>
        {provider === 'zapi' && <>
          <FInput label="URL da instância Z-API" value={instanceUrl} onChange={setInstanceUrl} placeholder="https://api.z-api.io/instances/ID/token/TOKEN" />
          <FInput label="Client-Token Z-API" value={apiToken} onChange={setApiToken} type="password" placeholder="token de segurança da conta" />
        </>}
        <div><Btn disabled={saving}>{saving ? 'Criando conexão…' : provider === 'evolution' ? 'Criar e mostrar QR Code' : 'Adicionar número Z-API'}</Btn></div>
      </form>}
    </div>
  )
}
