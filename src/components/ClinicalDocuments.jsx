import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { today, uid } from '../utils.js'
import {
  buildClinicalDocumentRpcArgs,
  clinicalDocumentDefaults,
  clinicalDocumentTypeLabel,
  CLINICAL_DOCUMENT_TYPES,
  hasCompletePatientAddress,
  patientResidentialAddress,
  professionalRegistration,
  PRESCRIPTION_ITEM_CATEGORIES,
} from '../lib/clinicalDocuments.js'
import { Btn } from './UI.jsx'
import { loadClinicalProtocols } from '../lib/clinicalProtocolClient.js'
import { applyProtocolToDocumentDraft, buildClinicalProtocolRpcArgs } from '../lib/clinicalProtocols.js'
import { buildClinicalDocumentTemplate, defaultClinicalDocumentTemplateName } from '../lib/clinicalDocumentTemplates.js'
import { AutoGrowTextarea } from './AutoGrowTextarea.jsx'
import { MemedPrescriptionPanel } from './MemedPrescriptionPanel.jsx'
import { getMemedStatus } from '../lib/memedClient.js'
import { applyMemedEvents, clinicalDocumentSignature, isMemedDocument, MEMED_EVENT_COLUMNS, MEMED_STATE_EVENTS } from '../lib/memedDocumentState.js'
import { ClinicalDocumentViewer } from './ClinicalDocumentViewer.jsx'

const { EXAM_REQUEST, SIMPLE_PRESCRIPTION } = CLINICAL_DOCUMENT_TYPES
const NO_MEMED = { integration:{ available:false }, linked:false }

async function fetchDocuments(patientId, ownerId) {
  const { data, error } = await supabase
    .from('clinical_documents')
    .select('*')
    .is('archived_at', null)
    .eq('patient_id', patientId)
    .eq('user_id', ownerId)
    .in('document_type', [EXAM_REQUEST, SIMPLE_PRESCRIPTION, 'memed_prescription'])
    .is('provider_deleted_at', null)
    // Arquivado some das telas, mas permanece integro no banco: documento de
    // prontuario nao e apagado (CFM/LGPD).
    .order('created_at', { ascending:false })
  if (error) throw error
  return data || []
}

async function fetchDocumentBundle(patientId, ownerId) {
  const documents = await fetchDocuments(patientId, ownerId)
  const memedIds = documents.filter(isMemedDocument).map(document => document.id)
  if (!memedIds.length) return { documents }
  const { data:events, error } = await supabase.from('clinical_document_provider_events')
    .select(MEMED_EVENT_COLUMNS).eq('user_id', ownerId).in('document_id', memedIds).in('event_type', MEMED_STATE_EVENTS)
  if (error) throw error
  return { documents:applyMemedEvents(documents, events) }
}

function dateLabel(value) {
  if (!value) return 'Data não informada'
  return new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR')
}

function documentLines(record) {
  const data = record.document_data || {}
  if (isMemedDocument(record)) return (data.prescription?.items || []).map(item => ({ name:item.name, detail:item.directions }))
  if (record.document_type === SIMPLE_PRESCRIPTION) return (data.items || []).map(item => ({ name:[item.medication, item.presentation].filter(Boolean).join(' '), detail:item.directions }))
  return data.exams?.length ? [{ name:data.exams.join(', ') }] : []
}

function DocumentSummary({ record }) {
  const lines = documentLines(record).filter(line => line.name)
  if (!lines.length) return <p>Sem itens informados.</p>
  return <ul>{lines.slice(0, 3).map((line, index) => <li key={index}><strong>{line.name}</strong>{line.detail && <span>{line.detail}</span>}</li>)}{lines.length > 3 && <li><span>e mais {lines.length - 3}</span></li>}</ul>
}

export function ClinicalDocuments({ patient, ownerId, viewerId = '', author, profile, profileLoading = false, clinicName, canPrescribe = false, initialDocumentType = '', onInitialDocumentTypeConsumed, initialProtocolApplication, onProtocolApplicationConsumed, onDocumentCreated, clinicalProfile = null, profileStatus = 'ready', onPatientSaved, encounterId = '', onEncounterSource }) {
  const [records, setRecords] = useState([])
  const [status, setStatus] = useState('loading')
  const [editingType, setEditingType] = useState('')
  const [requestId, setRequestId] = useState('')
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Arquivamento (soft delete) de documento emitido: some da tela, permanece
  // integro no banco. Documento de prontuario nao e apagado (CFM/LGPD).
  const [confirmArchiveFor, setConfirmArchiveFor] = useState('')
  const [archiveReason, setArchiveReason] = useState('')
  const [archiving, setArchiving] = useState(false)
  // O efeito que carrega os documentos ja sabe recarregar: mudar este token
  // e o que o dispara de novo, sem duplicar a logica de busca.
  const [reloadToken, setReloadToken] = useState(0)
  const [protocols, setProtocols] = useState([])
  const [editorExpanded, setEditorExpanded] = useState(false)
  const [selectedProtocolId, setSelectedProtocolId] = useState('')
  const [saveAsModel, setSaveAsModel] = useState(true)
  const [modelName, setModelName] = useState('')
  const [prescriptionTabs, setPrescriptionTabs] = useState([])
  const [activePrescriptionTab, setActivePrescriptionTab] = useState(0)
  // `null` enquanto não se sabe: decidir antes abriria o formulário interno para
  // uma clínica que prescreve pela Memed.
  const [memedStatus, setMemedStatus] = useState(canPrescribe ? null : NO_MEMED)
  const [memedOpen, setMemedOpen] = useState(false)
  const [viewing, setViewing] = useState(null)
  const recordsRef = useRef([])
  recordsRef.current = records

  useEffect(() => {
    if (!canPrescribe) return
    let active = true
    getMemedStatus().then(next => { if (active) setMemedStatus(next) }).catch(() => { if (active) setMemedStatus(NO_MEMED) })
    return () => { active = false }
  }, [canPrescribe, ownerId])
  const memedReady = Boolean(memedStatus?.integration?.available && memedStatus.linked)

  useEffect(() => {
    if (!editorExpanded) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [editorExpanded])

  useEffect(() => {
    let active = true
    setStatus('loading')
    setRecords([])
    setError('')
    fetchDocumentBundle(patient.id, ownerId)
      .then(({ documents }) => {
        if (!active) return
        setRecords(documents)
        setStatus('ready')
      })
      .catch((loadError) => {
        if (!active) return
        setStatus('error')
        console.error('[SurgiMetrics] erro ao carregar documentos clínicos', loadError)
        setError(loadError?.message
          ? `Não foi possível carregar os documentos clínicos. ${loadError.message}`
          : 'Não foi possível carregar os documentos clínicos.')
      })
    return () => { active = false }
  }, [patient.id, ownerId, reloadToken])

  useEffect(() => {
    let active = true
    loadClinicalProtocols(ownerId, { activeOnly:true }).then(rows => { if (active) setProtocols(rows) }).catch(() => { if (active) setProtocols([]) })
    return () => { active = false }
  }, [ownerId])

  useEffect(() => {
    if (!initialDocumentType || profileLoading || !memedStatus) return
    if (![EXAM_REQUEST, SIMPLE_PRESCRIPTION].includes(initialDocumentType)) {
      setError('Selecione um tipo de documento válido.')
      onInitialDocumentTypeConsumed?.()
      return
    }
    if (memedReady) setMemedOpen(true)
    else begin(initialDocumentType)
    onInitialDocumentTypeConsumed?.()
  }, [initialDocumentType, profileLoading, patient.id, memedStatus])

  useEffect(() => {
    if (!initialProtocolApplication || profileLoading) return
    const type = initialProtocolApplication.destination === 'prescription' ? SIMPLE_PRESCRIPTION : EXAM_REQUEST
    if (type === SIMPLE_PRESCRIPTION && !canPrescribe) {
      setError('Seu usuário precisa ter acesso clínico para emitir receitas.')
      onProtocolApplicationConsumed?.()
      return
    }
    const defaults = clinicalDocumentDefaults({ type, issueDate:today(), profile, clinicName })
    const protocolForm = applyProtocolToDocumentDraft(initialProtocolApplication.version, type, defaults)
    setEditingType(type)
    setRequestId(uid())
    setForm(protocolForm)
    setPrescriptionTabs(type === SIMPLE_PRESCRIPTION ? [{ id:uid(), form:protocolForm }] : [])
    setActivePrescriptionTab(0)
    setSelectedProtocolId(initialProtocolApplication.version.id || '')
    setSaveAsModel(false)
    setModelName(initialProtocolApplication.version.name || '')
    setError('')
    onProtocolApplicationConsumed?.()
  }, [initialProtocolApplication?.id, profileLoading, patient.id])

  const logoDataUrl = profile?.clinic?.logoDataUrl || ''
  const patientAddressComplete = hasCompletePatientAddress(patient)
  const patientAddress = patientResidentialAddress(patient)

  function begin(type) {
    if (type === SIMPLE_PRESCRIPTION && !canPrescribe) {
      setError('Seu usuário precisa ter acesso clínico para emitir receitas.')
      return
    }
    setEditingType(type)
    setRequestId(uid())
    const nextForm = clinicalDocumentDefaults({ type, issueDate:today(), profile, clinicName })
    setForm(nextForm)
    setPrescriptionTabs(type === SIMPLE_PRESCRIPTION ? [{ id:uid(), form:nextForm }] : [])
    setActivePrescriptionTab(0)
    setSelectedProtocolId('')
    setSaveAsModel(true)
    setModelName('')
    setError('')
    setEditorExpanded(false)
  }

  function setDraftForm(updater) {
    setForm(current => {
      const next = typeof updater === 'function' ? updater(current) : updater
      if (editingType === SIMPLE_PRESCRIPTION) {
        setPrescriptionTabs(tabs => tabs.map((tab, index) => index === activePrescriptionTab ? { ...tab, form:next } : tab))
      }
      return next
    })
  }

  function update(field, value) {
    setDraftForm(current => ({ ...current, [field]:value }))
  }

  function updateMedication(index, field, value) {
    setDraftForm(current => ({
      ...current,
      items:current.items.map((item, itemIndex) => itemIndex === index ? { ...item, [field]:value } : item),
    }))
  }

  function addMedication() {
    setDraftForm(current => ({ ...current, items:[...current.items, { category:'medication', medication:'', presentation:'', quantity:'', directions:'' }] }))
  }

  function applyProtocol(versionId) {
    setSelectedProtocolId(versionId)
    if (!versionId) {
      setDraftForm(clinicalDocumentDefaults({ type:editingType, issueDate:today(), profile, clinicName }))
      setSaveAsModel(true)
      setModelName('')
      return
    }
    const version = protocols.map(item => item.currentVersion).find(item => item?.id === versionId)
    if (!version) return
    setDraftForm(current => applyProtocolToDocumentDraft(version, editingType, current))
    setSaveAsModel(false)
    setModelName(version.name || '')
  }

  function removeMedication(index) {
    setDraftForm(current => ({ ...current, items:current.items.filter((_, itemIndex) => itemIndex !== index) }))
  }

  function addPrescriptionTab() {
    if (editingType !== SIMPLE_PRESCRIPTION) return
    const nextForm = clinicalDocumentDefaults({ type:SIMPLE_PRESCRIPTION, issueDate:today(), profile, clinicName })
    setPrescriptionTabs(current => [...current, { id:uid(), form:nextForm }])
    setActivePrescriptionTab(prescriptionTabs.length)
    setForm(nextForm)
    setSelectedProtocolId('')
    setSaveAsModel(true)
    setModelName('')
    setError('')
  }

  function selectPrescriptionTab(index) {
    if (index === activePrescriptionTab || !prescriptionTabs[index]) return
    setActivePrescriptionTab(index)
    setForm(prescriptionTabs[index].form)
    setSelectedProtocolId('')
    setSaveAsModel(false)
    setModelName('')
  }

  async function save() {
    if (saving) return
    setSaving(true)
    setError('')
    let issued = false
    try {
      const args = buildClinicalDocumentRpcArgs({
        patientId:patient.id,
        requestId,
        type:editingType,
        form,
        patient,
        author,
      })
      const { data:documentId, error:saveError } = await supabase.rpc('create_clinical_document', args)
      if (saveError) throw saveError
      issued = true
      let linkWarning = ''
      if (documentId && encounterId && onEncounterSource) {
        try { await onEncounterSource('clinical_document', documentId) } catch { linkWarning = ' O documento foi emitido, mas o vínculo com o atendimento será reprocessado.' }
      }
      let templateWarning = ''
      // A opção vem marcada por padrão: sem nome, ninguém pediu para salvar um modelo.
      if (saveAsModel && modelName.trim()) {
        try {
          const template = buildClinicalDocumentTemplate({ type:editingType, form, name:modelName })
          const templateArgs = buildClinicalProtocolRpcArgs({ protocolId:null, requestId:uid(), form:template })
          const { error:templateError } = await supabase.rpc('save_clinical_protocol', templateArgs)
          if (templateError) throw templateError
          const freshProtocols = await loadClinicalProtocols(ownerId, { activeOnly:true })
          setProtocols(freshProtocols)
        } catch (templateError) {
          templateWarning = ` O documento foi emitido, mas o modelo não foi salvo: ${templateError.message || 'tente novamente.'}`
        }
      }
      const keepPrescriptionEditor = editingType === SIMPLE_PRESCRIPTION && prescriptionTabs.length > 1
      if (keepPrescriptionEditor) {
        const remainingTabs = prescriptionTabs.filter((_, index) => index !== activePrescriptionTab)
        const nextIndex = Math.min(activePrescriptionTab, remainingTabs.length - 1)
        setPrescriptionTabs(remainingTabs)
        setActivePrescriptionTab(nextIndex)
        setForm(remainingTabs[nextIndex].form)
        setRequestId(uid())
        setSelectedProtocolId('')
        setSaveAsModel(true)
        setModelName('')
        setError([templateWarning, linkWarning, 'Receita emitida. Revise a próxima receita ou crie uma nova.'].filter(Boolean).join(' ').trim())
      } else {
        setEditingType('')
        setForm(null)
        setPrescriptionTabs([])
        setActivePrescriptionTab(0)
        setEditorExpanded(false)
      }
      const fresh = await fetchDocumentBundle(patient.id, ownerId)
      setRecords(fresh.documents)
      setStatus('ready')
      if (templateWarning || linkWarning) setError(`${templateWarning}${linkWarning}`.trim())
      Promise.resolve(onDocumentCreated?.()).catch(() => {})
    } catch (nextError) {
      if (issued) {
        setStatus('error')
        setError('O documento foi emitido, mas o histórico não pôde ser atualizado. Recarregue antes de tentar novamente.')
      } else {
        setError(nextError.message || 'Não foi possível emitir o documento.')
      }
    } finally {
      setSaving(false)
    }
  }

  async function retryLoad() {
    setReloadToken(value => value + 1)
  }

  async function refreshAfterMemed(result) {
    if (result?.documentId && encounterId && onEncounterSource) {
      try { await onEncounterSource('clinical_document', result.documentId) } catch { /* o documento já foi salvo; a leitura direta pelo encounter_id permanece disponível */ }
    }
    try {
      const fresh = await fetchDocumentBundle(patient.id, ownerId)
      setRecords(fresh.documents)
    } catch { setError('A receita foi guardada, mas a lista não atualizou. Abra a aba de novo para conferir.') }
    Promise.resolve(onDocumentCreated?.()).catch(() => {})
  }

  if (status === 'loading') return <div className="clinical-loading">Carregando exames e receitas…</div>
  if (status === 'error') {
    return <div className="clinical-empty-panel" role="alert">
      <strong>{error}</strong>
      <Btn variant="ghost" onClick={retryLoad}>Tentar carregar novamente</Btn>
    </div>
  }

  if (editingType && form) {
    return (
      <div className={`clinical-document-editor${editorExpanded ? ' is-expanded' : ''}`}>
        <header className="clinical-document-editor__header">
          <div><span>Novo documento</span><h3>{clinicalDocumentTypeLabel(editingType)}</h3></div>
          <div className="clinical-document-editor__header-actions">
            <label>Data de emissão<input type="date" value={form.issue_date} readOnly aria-readonly="true" /></label>
            <Btn variant="ghost" aria-expanded={editorExpanded} onClick={() => setEditorExpanded(value => !value)}>{editorExpanded ? 'Reduzir editor' : 'Expandir editor'}</Btn>
          </div>
        </header>

        {error && <div className="clinical-form-error" role="alert">{error}</div>}

        <div className="clinical-document-legal-note">
          Revise os dados antes de emitir. Depois, você pode abrir, imprimir ou salvar o documento em PDF nesta mesma aba.
        </div>

        {editingType === SIMPLE_PRESCRIPTION && prescriptionTabs.length > 0 && (
          <nav className="clinical-prescription-tabs" aria-label="Receitas deste atendimento" role="tablist">
            {prescriptionTabs.map((tab, index) => <button key={tab.id} type="button" role="tab" aria-selected={index === activePrescriptionTab} className={index === activePrescriptionTab ? 'is-active' : ''} onClick={() => selectPrescriptionTab(index)}>Receita {index + 1}</button>)}
            <button type="button" className="clinical-prescription-tabs__new" onClick={addPrescriptionTab}>+ Nova receita</button>
          </nav>
        )}

        <section className="clinical-document-template-controls">
          <label className="clinical-document-template-select"><span>Modelo salvo</span><select aria-label="Modelo de protocolo para o documento" value={selectedProtocolId} onChange={event => applyProtocol(event.target.value)}>
            <option value="">Preencher sem modelo</option>
            {protocols.filter(item => editingType === EXAM_REQUEST ? item.currentVersion.exam_kit?.length : item.currentVersion.medication_favorites?.length).map(item => <option key={item.currentVersion.id} value={item.currentVersion.id}>{item.currentVersion.name}</option>)}
          </select></label>
          <label className="clinical-document-template-checkbox"><input className="clinical-document-template-checkbox__input" type="checkbox" checked={saveAsModel} onChange={event => setSaveAsModel(event.target.checked)} /> <span>Salvar como modelo</span></label>
          <label className="clinical-document-template-name"><span>Nome do modelo</span><input aria-label="Nome do modelo" value={modelName} disabled={!saveAsModel} onChange={event => setModelName(event.target.value)} placeholder={defaultClinicalDocumentTemplateName(editingType)} /></label>
          {!saveAsModel && selectedProtocolId && <small>Este documento será emitido sem criar outro modelo.</small>}
        </section>

        {editingType === EXAM_REQUEST ? (
          <div className="clinical-document-fields">
            <label><span>Exames solicitados *</span><AutoGrowTextarea aria-label="Exames solicitados *" rows="7" minHeight={180} value={form.exams_text} onChange={event => update('exams_text', event.target.value)} placeholder={'Um exame por linha\nHemograma completo\nCoagulograma\nEletrocardiograma'} /></label>
            <label><span>Indicação clínica</span><AutoGrowTextarea aria-label="Indicação clínica" rows="3" minHeight={108} value={form.clinical_indication} onChange={event => update('clinical_indication', event.target.value)} placeholder="Hipótese ou contexto clínico pertinente" /></label>
            <label><span>Orientações ao paciente</span><AutoGrowTextarea aria-label="Orientações ao paciente" rows="3" minHeight={108} value={form.instructions} onChange={event => update('instructions', event.target.value)} placeholder="Jejum, prazo ou outras orientações" /></label>
          </div>
        ) : (
          <div className="clinical-prescription-editor">
            <div
              className={patientAddressComplete ? 'clinical-document-access-note' : 'clinical-document-warning'}
              data-testid="clinical-patient-address"
            >
              <strong>Endereço residencial do paciente (vem do cadastro):</strong>{' '}
              {patientAddressComplete ? patientAddress : 'incompleto — faltam rua, número, cidade e/ou estado.'}
              <br />
              <span>Para corrigir, acesse Relacionamento → Pacientes → Editar → Endereço. O endereço profissional da clínica é outro dado e aparece separadamente abaixo.</span>
            </div>
            <div className="clinical-document-warning"><strong>Somente receituário simples.</strong> Não inclua medicamentos controlados nem sujeitos à retenção nesta versão.</div>
            {form.items.map((item, index) => (
              <div className="clinical-medication-row" key={index}>
                <header><strong>Medicamento {index + 1}</strong>{form.items.length > 1 && <button type="button" onClick={() => removeMedication(index)}>Remover</button>}</header>
                <div>
                  <label><span>Categoria</span><select aria-label={`Categoria do item ${index + 1}`} value={item.category || 'medication'} onChange={event => updateMedication(index, 'category', event.target.value)}>{Object.entries(PRESCRIPTION_ITEM_CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                  <label><span>Medicamento *</span><input aria-label={`Medicamento ${index + 1} *`} value={item.medication} onChange={event => updateMedication(index, 'medication', event.target.value)} placeholder="Princípio ativo ou nome" /></label>
                  <label><span>Apresentação</span><input aria-label={`Apresentação ${index + 1}`} value={item.presentation} onChange={event => updateMedication(index, 'presentation', event.target.value)} placeholder="Concentração e forma" /></label>
                  <label><span>Quantidade</span><input aria-label={`Quantidade ${index + 1}`} value={item.quantity} onChange={event => updateMedication(index, 'quantity', event.target.value)} placeholder="Ex.: 1 caixa" /></label>
                  <label className="is-wide"><span>Modo de usar *</span><AutoGrowTextarea aria-label={`Modo de usar ${index + 1} *`} rows="2" minHeight={92} value={item.directions} onChange={event => updateMedication(index, 'directions', event.target.value)} placeholder="Via, dose, frequência e duração, sem abreviações ambíguas" /></label>
                </div>
              </div>
            ))}
            <Btn variant="ghost" onClick={addMedication}>+ Adicionar medicamento</Btn>
            <label className="clinical-confirmation"><input type="checkbox" checked={form.simple_prescription_confirmed} onChange={event => update('simple_prescription_confirmed', event.target.checked)} /><span>Confirmo que esta receita não contém medicamento controlado nem sujeito à retenção.</span></label>
          </div>
        )}

        <section className="clinical-document-issuer">
          <h4>Identificação profissional e endereço da clínica</h4>
          <p><strong>{author.name || 'Profissional não configurado'}</strong> · {author.council || 'CRM'} {author.registration || 'não informado'}</p>
          {editingType === SIMPLE_PRESCRIPTION && <p>Estes dados identificam o profissional e a clínica; não substituem o endereço residencial do paciente.</p>}
          <div>
            <label><span>Telefone ou e-mail profissional *</span><input aria-label="Telefone ou e-mail profissional *" value={form.issuer_contact} onChange={event => update('issuer_contact', event.target.value)} /></label>
            <label><span>Endereço profissional *</span><input aria-label="Endereço profissional *" value={form.issuer_address} onChange={event => update('issuer_address', event.target.value)} /></label>
            <label><span>Nome da clínica</span><input aria-label="Nome da clínica" value={form.clinic_name} onChange={event => update('clinic_name', event.target.value)} /></label>
          </div>
        </section>

        <footer className="clinical-document-actions">
          <p>Depois de emitido, o registro fica imutável no histórico. Para corrigir, emita um novo documento.</p>
          <div><Btn variant="ghost" disabled={saving} onClick={() => { setEditorExpanded(false); setEditingType(''); setForm(null); setError('') }}>Cancelar</Btn><Btn disabled={saving} onClick={save}>{saving ? 'Emitindo…' : 'Emitir documento'}</Btn></div>
        </footer>
      </div>
    )
  }

  // Arquivar NAO e apagar: a linha permanece integra no banco, com quem
  // arquivou e quando. Documento de prontuario tem guarda obrigatoria.
  async function archiveDocument(record) {
    setArchiving(true)
    setError('')
    try {
      const { error:archiveError } = await supabase.rpc('archive_clinical_document', {
        p_document_id:record.id,
        p_reason:archiveReason.trim() || null,
      })
      if (archiveError) throw archiveError
      setConfirmArchiveFor('')
      setArchiveReason('')
      setReloadToken(current => current + 1)
      if (onDocumentCreated) onDocumentCreated()
    } catch (caught) {
      setError(caught.message || 'Não foi possível arquivar este documento.')
    } finally {
      setArchiving(false)
    }
  }

  const statusKnown = memedStatus !== null
  return (
    <div className="ficha-docs clinical-documents">
      <header className="ficha-docs__head">
        <div><h3>Receitas e exames</h3><p>{records.length} registro{records.length === 1 ? '' : 's'} no histórico</p></div>
        {!statusKnown ? <p role="status">Verificando a prescrição…</p>
          : memedReady ? <Btn data-testid="clinical-open-memed" disabled={profileLoading} onClick={() => setMemedOpen(true)}>Prescrever</Btn>
            : <div><Btn variant="ghost" disabled={profileLoading} onClick={() => begin(EXAM_REQUEST)}>Pedido de exames</Btn>{canPrescribe && <Btn disabled={profileLoading} onClick={() => begin(SIMPLE_PRESCRIPTION)}>Nova receita</Btn>}</div>}
      </header>

      {error && <div className="clinical-form-error" role="alert">{error}</div>}
      {profileLoading && <p className="ficha-docs__note">Carregando dados profissionais e o timbre da clínica…</p>}
      {!canPrescribe && <p className="ficha-docs__note">Receitas podem ser emitidas por usuários com acesso clínico. Você ainda pode consultar o histórico e emitir pedidos de exames.</p>}
      {canPrescribe && memedStatus?.integration?.available && !memedStatus.linked && <p className="ficha-docs__note">A Memed está disponível para esta clínica. Vincule o profissional responsável em Configurações.</p>}

      {records.length === 0 ? (
        <div className="clinical-empty-panel"><strong>Nenhum documento emitido</strong><p>Tudo o que for prescrito para {patient.full_name} aparece aqui.</p></div>
      ) : (
        <div className="ficha-docs__list">
          {records.map(record => {
            const canArchive = record.created_by === viewerId || canPrescribe
            const signature = clinicalDocumentSignature(record)
            const isExam = record.document_type === EXAM_REQUEST && !isMemedDocument(record)
            return <article key={record.id} data-testid={`clinical-document-${record.id}`}>
              <div className="ficha-docs__when"><strong>{isMemedDocument(record) ? 'Prescrição' : clinicalDocumentTypeLabel(record.document_type)}</strong><time dateTime={record.issue_date}>{dateLabel(record.issue_date)}</time><span className={`doc-status is-${signature.status}`} data-testid="clinical-signature-status">{signature.label}</span></div>
              <div className="ficha-docs__what"><DocumentSummary record={record} /><small>{record.author_name}, {professionalRegistration(record)}</small></div>
              <div className="ficha-docs__actions">
                <Btn variant="ghost" onClick={() => setViewing(record)}>{isExam ? 'Ver pedido' : 'Ver receita'}</Btn>
                {canArchive && confirmArchiveFor !== record.id && <button type="button" className="ficha-docs__archive" disabled={archiving} onClick={() => { setConfirmArchiveFor(record.id); setArchiveReason('') }}>Arquivar</button>}
              </div>
              {canArchive && confirmArchiveFor === record.id && (
                <div className="ficha-docs__confirm" role="group" aria-label="Arquivar documento">
                  <p>O documento sai da lista, mas <strong>permanece no banco</strong>: documento de prontuário não é apagado. Fica registrado quem arquivou e quando.</p>
                  <input type="text" aria-label="Motivo do arquivamento" placeholder="Motivo (opcional)" value={archiveReason} maxLength={300} onChange={event => setArchiveReason(event.target.value)} />
                  <div>
                    <Btn variant="ghost" disabled={archiving} onClick={() => { setConfirmArchiveFor(''); setArchiveReason('') }}>Cancelar</Btn>
                    <Btn variant="danger" disabled={archiving} onClick={() => archiveDocument(record)}>{archiving ? 'Arquivando…' : 'Arquivar'}</Btn>
                  </div>
                </div>
              )}
            </article>
          })}
        </div>
      )}
      {memedOpen && <MemedPrescriptionPanel patient={patient} clinicalProfile={clinicalProfile} profileStatus={profileStatus} ownerId={ownerId} encounterId={encounterId} scriptUrl={memedStatus.integration?.scriptUrl} environment={memedStatus.integration?.environment} profile={profile} clinicName={clinicName} onClose={() => setMemedOpen(false)} onPatientSaved={onPatientSaved} onRecorded={refreshAfterMemed} onViewDocument={documentId => { const record = recordsRef.current.find(item => item.id === documentId); setMemedOpen(false); if (record) setViewing(record) }} />}
      {viewing && <ClinicalDocumentViewer record={viewing} patient={patient} ownerId={ownerId} logoDataUrl={logoDataUrl} onClose={() => setViewing(null)} />}
    </div>
  )
}
