import { useEffect, useState } from 'react'
import { C } from '../theme.js'
import { Modal, Btn, FInput } from './UI.jsx'
import { createManualLead } from '../lib/opportunityActions.js'
import { FIELD_STANDARDS, isValidPhone } from '../lib/formFieldStandards.js'
import { PatientOriginFields } from './PatientOrigin.jsx'
import { savePersonOrigin } from '../lib/patientOriginStore.js'
import { EMPTY_ORIGIN, ORIGIN_SOURCES, hasOriginAnswer, originLabel } from '../lib/patientOrigin.js'
import { useToast } from '../context/ToastContext.jsx'

// Lead manual: cria contato mínimo + oportunidade sem exigir paciente pré-cadastrado.
// Só o essencial — nome/telefone + procedimento de interesse, origem, responsável, valor.
const PROCEDURES = ['Rinoplastia', 'Mamoplastia', 'Abdominoplastia', 'Lipoaspiração', 'Blefaroplastia', 'Lifting facial', 'Prótese de mama', 'Outro']

export function NewLeadModal({ open, onClose, ownerId, members, stage = 'primeiro_contato', stageLabel = 'Primeiro contato', onCreated }) {
  const [form, setForm] = useState({ name: '', phone: '', title: '', responsible: '', value: '' })
  const [origin, setOrigin] = useState(EMPTY_ORIGIN)
  const { toast } = useToast()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  // Ao abrir, zera formulário e erro (não arrasta estado de uma abertura anterior).
  useEffect(() => {
    if (open) { setForm({ name: '', phone: '', title: '', responsible: '', value: '' }); setOrigin(EMPTY_ORIGIN); setError(null) }
  }, [open])

  const canSave = !!(form.name.trim() || form.phone.trim())
  const memberOpts = [{ v: '', l: 'Sem responsável' }, ...(members || []).map(m => ({ v: m.user_id, l: m.member_email || m.user_id }))]

  async function save() {
    if (!canSave || saving) return
    if (form.phone && !isValidPhone(form.phone)) { setError('Informe o telefone com DDD.'); return }
    setSaving(true); setError(null)
    const res = await createManualLead(ownerId, {
      name: form.name, phone: form.phone, title: form.title,
      source: originLabel(ORIGIN_SOURCES, origin.source), value: form.value, responsibleUserId: form.responsible, stage,
    })
    if (res.error) { setSaving(false); setError(res.error); return }
    // O lead já existe: a origem nunca o desfaz nem faz a pessoa criá-lo de novo. Quem já tinha
    // origem registrada continua com ela.
    if (hasOriginAnswer(origin)) {
      const saved = await savePersonOrigin({ patientId: res.opp.patient_id, contactId: res.opp.contact_id }, origin, { onlyMissing: true })
      if (saved.error) toast('O lead foi criado, mas os detalhes da origem não foram gravados. Complete na oportunidade.', 'warning', 7000)
      else if (origin.source && saved.row.source !== origin.source) toast(`Esta pessoa já tinha origem registrada (${originLabel(ORIGIN_SOURCES, saved.row.source)}), que foi mantida.`, 'info', 7000)
    }
    setSaving(false)
    setForm({ name: '', phone: '', title: '', responsible: '', value: '' })
    onCreated(res.opp)
  }

  const hint = { fontSize: 11, color: C.textDim }
  return (
    <Modal open={open} onClose={onClose} title="Novo lead" width={480}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ fontSize: 12.5, color: C.textSub, marginTop: -4 }}>Só o essencial — o resto completa depois. O lead cai no funil em <strong style={{ color: C.text }}>{stageLabel}</strong>.</div>
        <FInput label="Nome" value={form.name} onChange={v => set('name', v)} placeholder="Nome do lead" />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <FInput label="WhatsApp / Telefone" value={form.phone} onChange={v => set('phone', v)} placeholder="(51) 99999-9999"
            format={FIELD_STANDARDS.phone.format} maxLength={FIELD_STANDARDS.phone.maxLength} inputMode={FIELD_STANDARDS.phone.inputMode} validator={FIELD_STANDARDS.phone.validate} />
          <FInput label="Valor estimado" type="number" value={form.value} onChange={v => set('value', v)} placeholder="R$ 0,00" />
        </div>
        <FInput label="Procedimento de interesse" value={form.title} onChange={v => set('title', v)}
          options={PROCEDURES.map(p => ({ v: p, l: p }))} creatable placeholder="Ex.: Rinoplastia" />
        <PatientOriginFields value={origin} onChange={setOrigin} />
        <FInput label="Responsável" value={form.responsible} onChange={v => set('responsible', v)} options={memberOpts} />
        {error && <div style={{ color: C.red || '#D0683A', fontSize: 12 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
          <span style={hint}>{form.phone.trim() ? 'Se o telefone já for paciente, o lead é anexado a ele.' : ''}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
            <Btn onClick={save} disabled={saving || !canSave}>{saving ? 'Criando…' : 'Criar lead'}</Btn>
          </div>
        </div>
      </div>
    </Modal>
  )
}
