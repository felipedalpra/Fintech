import { useEffect, useState } from 'react'
import { convertContactToPatient, createWhatsAppContactLead } from '../lib/crmContactActions.js'
import { formatPhone } from '../lib/whatsappInboxFormat.js'
import { Modal, Btn, FInput } from './UI.jsx'
import { PatientSelector } from './PatientSelector.jsx'

// Transformar um contato em oportunidade ou em paciente, sempre com confirmação.
export function WhatsAppContactDialogs({ kind, conversation, ownerId, onClose, onSaved }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [name, setName] = useState(''), [title, setTitle] = useState(''), [patientId, setPatientId] = useState('')
  useEffect(() => {
    setError(null); setTitle(''); setPatientId('')
    setName(conversation?.name || formatPhone(conversation?.contactPhone || conversation?.phone) || '')
  }, [kind, conversation?.key])

  async function run(action) {
    if (!conversation?.contactId || busy) return
    setBusy(true); setError(null)
    const result = await action()
    setBusy(false)
    if (result.error) { setError(result.error); return }
    onClose(); onSaved()
  }
  const close = () => { if (!busy) onClose() }
  const convert = existing => run(() => convertContactToPatient(conversation.contactId, { patientId:existing, name }))
  return <>
    <Modal open={kind === 'lead'} onClose={close} title="Registrar oportunidade" width={440}>
      <div className="wa-contact-modal">
        <p>Será criada uma oportunidade em <strong>Primeiro contato</strong>. Isso não cadastra a pessoa como paciente.</p>
        {error && <div className="wa-contact-modal-error" role="alert">{error}</div>}
        <FInput label="Interesse / oportunidade" value={title} onChange={setTitle} placeholder="Ex.: Rinoplastia" />
        <div className="wa-contact-modal-actions"><Btn variant="ghost" onClick={close} disabled={busy}>Cancelar</Btn><Btn onClick={() => run(() => createWhatsAppContactLead(conversation.contactId, title))} disabled={busy}>{busy ? 'Registrando…' : 'Registrar oportunidade'}</Btn></div>
      </div>
    </Modal>
    <Modal open={kind === 'patient'} onClose={close} title="Registrar como paciente" width={480}>
      <div className="wa-contact-modal">
        <p>Crie um paciente somente após confirmar a identidade, ou vincule esta conversa a um cadastro existente.</p>
        {error && <div className="wa-contact-modal-error" role="alert">{error}</div>}
        <FInput label="Nome do novo paciente" value={name} onChange={setName} placeholder="Nome completo" />
        <Btn onClick={() => convert(null)} disabled={busy || !name.trim()}>{busy ? 'Salvando…' : 'Criar novo paciente'}</Btn>
        <div className="wa-contact-divider"><span>ou vincule a um cadastro existente</span></div>
        <PatientSelector userId={ownerId} value={patientId} onChange={setPatientId} label="Paciente existente" />
        <div className="wa-contact-modal-actions"><Btn variant="ghost" onClick={close} disabled={busy}>Cancelar</Btn><Btn onClick={() => convert(patientId)} disabled={busy || !patientId}>Vincular selecionado</Btn></div>
      </div>
    </Modal>
  </>
}
