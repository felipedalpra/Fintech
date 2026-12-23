import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { today, uid } from '../utils.js'
import {
  buildClinicalDocumentRpcArgs,
  clinicalDocumentDefaults,
  clinicalDocumentTypeLabel,
  CLINICAL_DOCUMENT_TYPES,
  hasCompletePatientAddress,
  openClinicalDocumentPrint,
  patientResidentialAddress,
  professionalRegistration,
  PRESCRIPTION_ITEM_CATEGORIES,
} from '../lib/clinicalDocuments.js'
import { Btn } from './UI.jsx'
import { getMemedDocumentLink } from '../lib/memedClient.js'
import { loadClinicalProtocols } from '../lib/clinicalProtocolClient.js'
import { applyProtocolToDocumentDraft, buildClinicalProtocolRpcArgs } from '../lib/clinicalProtocols.js'
import { buildClinicalDocumentTemplate, defaultClinicalDocumentTemplateName } from '../lib/clinicalDocumentTemplates.js'
import { AutoGrowTextarea } from './AutoGrowTextarea.jsx'
import { MemedPrescriptionPanel } from './MemedPrescriptionPanel.jsx'
import { getMemedStatus } from '../lib/memedClient.js'
import { clinicalSignerReadiness } from '../lib/clinicalSignature.js'

const { EXAM_REQUEST, SIMPLE_PRESCRIPTION } = CLINICAL_DOCUMENT_TYPES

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
  return { documents }
}

function dateLabel(value) {
  if (!value) return 'Data não informada'
  return new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR')
}

function DocumentSummary({ record }) {
  const data = record.document_data || {}
  if (record.provider === 'memed' || data.provider === 'memed' || record.document_type === 'memed_prescription') {
    const items = data.prescription?.items || []
    return <>{items.map(item => [item.name, item.directions].filter(Boolean).join(' — ')).filter(Boolean).join(' · ') || 'Prescrição Memed emitida'}</>
  }
  if (record.document_type === SIMPLE_PRESCRIPTION) {
    return <>{(data.items || []).map(item => [item.medication, item.presentation, item.directions].filter(Boolean).join(' — ')).filter(Boolean).join(' · ') || 'Receita sem itens disponíveis'}</>
  }
  return <>{(data.exams || []).join(', ') || 'Pedido sem exames disponíveis'}</>
}

export function ClinicalDocuments({ patient, ownerId, viewerId = '', author, profile, profileLoading = false, clinicName, canPrescribe = false, initialDocumentType = '', onInitialDocumentTypeConsumed, initialProtocolApplication, onProtocolApplicationConsumed, onDocumentCreated, onOpenSignatureCenter, encounterId = '', onEncounterSource }) {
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
  const [memedStatus, setMemedStatus] = useState({ integration:{ available:false }, linked:false })
  const [memedOpen, setMemedOpen] = useState(false)
  const [viewingMemedRecord, setViewingMemedRecord] = useState(null)

  useEffect(() => {
    if (!canPrescribe) return
    getMemedStatus().then(setMemedStatus).catch(() => setMemedStatus({ integration:{ available:false }, linked:false }))
  }, [canPrescribe, ownerId])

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
    if (!initialDocumentType || profileLoading) return
    if (![EXAM_REQUEST, SIMPLE_PRESCRIPTION].includes(initialDocumentType)) {
      setError('Selecione um tipo de documento válido.')
      onInitialDocumentTypeConsumed?.()
      return
    }
    if (memedStatus.integration?.available && memedStatus.linked && [EXAM_REQUEST, SIMPLE_PRESCRIPTION].includes(initialDocumentType)) setMemedOpen(true)
    else begin(initialDocumentType)
    onInitialDocumentTypeConsumed?.()
  }, [initialDocumentType, profileLoading, patient.id, memedStatus.integration?.available, memedStatus.linked])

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
  const groupedCount = useMemo(() => ({
    exams:records.filter(item => item.document_type === EXAM_REQUEST).length,
    prescriptions:records.filter(item => item.document_type === SIMPLE_PRESCRIPTION || item.provider === 'memed' || item.document_type === 'memed_prescription').length,
  }), [records])
  const signerReadiness = useMemo(() => clinicalSignerReadiness(profile), [profile])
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

  function print(record) {
    setError('')
    const printableRecord = record.provider === 'memed' ? { ...record, document_type:'memed_prescription' } : record
    if (!openClinicalDocumentPrint(printableRecord, { logoDataUrl })) {
      setError('O navegador bloqueou a janela de impressão. Libere pop-ups para imprimir ou salvar em PDF.')
    }
  }

  async function openMemedRecord(record) {
    const popup = window.open('about:blank', '_blank')
    if (!popup) {
      setError('O navegador bloqueou a abertura da receita Memed. Libere pop-ups e tente novamente.')
      return
    }
    try {
      const fresh = await getMemedDocumentLink(record.id)
      if (!fresh?.url) throw Object.assign(new Error('A Memed não retornou uma URL para esta receita.'), { code:'MEMED_DOCUMENT_URL_MISSING' })
      popup.opener = null
      popup.location.href = fresh.url
    } catch (nextError) {
      popup.close()
      if (nextError?.code === 'MEMED_DOCUMENT_URL_MISSING') {
        setError('')
        setViewingMemedRecord(record)
      } else {
        setError(nextError.message || 'Não foi possível abrir a receita Memed.')
      }
    }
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
          Revise os dados antes de emitir. Depois, você poderá imprimir o documento ou iniciar a assinatura eletrônica pela Central de Documentos.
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

  return (
    <div className="clinical-documents">
      <header className="clinical-documents__toolbar clinical-documents__hero">
        <div><span>Prontuário · Prescrição</span><strong>Receitas e pedidos de exames</strong><small>{records.length} registro{records.length === 1 ? '' : 's'} no histórico · {groupedCount.exams} exames · {groupedCount.prescriptions} receitas</small></div>
        <div className="clinical-documents__quick-actions"><Btn variant="ghost" disabled={profileLoading} onClick={() => memedStatus.integration?.available && memedStatus.linked ? setMemedOpen(true) : begin(EXAM_REQUEST)}>Pedido de exames</Btn>{canPrescribe && (memedStatus.integration?.available && memedStatus.linked ? <Btn data-testid="clinical-open-memed" disabled={profileLoading} onClick={() => setMemedOpen(true)}>Prescrever com Memed</Btn> : <Btn disabled={profileLoading} onClick={() => begin(SIMPLE_PRESCRIPTION)}>Nova receita</Btn>)}</div>
      </header>

      {error && <div className="clinical-form-error" role="alert">{error}</div>}
      {profileLoading && <div className="clinical-document-access-note">Carregando dados profissionais e o timbre da clínica…</div>}
      <div className="clinical-document-access-note">Escolha uma ação acima para emitir o documento e acompanhe tudo nesta ficha.</div>
      {!canPrescribe && <div className="clinical-document-access-note">Receitas podem ser emitidas por usuários com acesso clínico. Você ainda pode consultar o histórico e emitir pedidos de exames.</div>}
      {canPrescribe && memedStatus.integration?.available && !memedStatus.linked && <div className="clinical-document-access-note">A Memed está disponível para esta clínica. Vincule o profissional responsável em Configurações.</div>}

      {records.length === 0 ? (
        <div className="clinical-empty-panel"><strong>Nenhum documento emitido</strong><p>Crie pedidos de exames ou receitas simples sem sair da ficha do paciente.</p></div>
      ) : (
        <div className="clinical-document-history">
          {records.map(record => {
            const canArchive = record.created_by === viewerId || canPrescribe
            const isMemed = record.provider === 'memed' || record.document_data?.provider === 'memed' || record.document_type === 'memed_prescription'
            return <article key={record.id} data-testid={`clinical-document-${record.id}`}>
              <div className={`clinical-document-icon is-${isMemed ? 'memed_prescription' : record.document_type}`}>{isMemed || record.document_type === SIMPLE_PRESCRIPTION ? 'Rx' : 'Ex'}</div>
              <div className="clinical-document-history__body">
                <span>{clinicalDocumentTypeLabel(isMemed ? 'memed_prescription' : record.document_type)} · {dateLabel(record.issue_date)}</span>
                <strong><DocumentSummary record={record} /></strong>
                <small>{record.author_name} · {professionalRegistration(record)}</small>
                <small className="clinical-signature-status is-signed" data-testid="clinical-signature-status">{record.provider === 'memed' ? 'Assinado pela Memed' : 'Disponível para impressão'}</small>
                {record.provider === 'memed' && (
                  <div className="clinical-signature-actions">
                    <Btn variant="ghost" onClick={() => openMemedRecord(record)}>Ver receita</Btn>
                  </div>
                )}
              </div>
              {/* A via manual permanece sempre disponível, separada da digital. */}
              <Btn variant="ghost" onClick={() => print(record)}>Imprimir / salvar PDF</Btn>
              {canArchive && (confirmArchiveFor === record.id ? (
                <div className="clinical-signature-confirm" role="group" aria-label="Arquivar documento">
                  <span>O documento sai da lista, mas <strong>permanece no banco</strong> — documento de prontuário não é apagado. Fica registrado quem arquivou e quando.</span>
                  <input
                    type="text"
                    aria-label="Motivo do arquivamento"
                    placeholder="Motivo (opcional)"
                    value={archiveReason}
                    maxLength={300}
                    onChange={event => setArchiveReason(event.target.value)}
                  />
                  <div>
                    <Btn variant="ghost" disabled={archiving} onClick={() => { setConfirmArchiveFor(''); setArchiveReason('') }}>Cancelar</Btn>
                    <Btn variant="danger" disabled={archiving} onClick={() => archiveDocument(record)}>{archiving ? 'Arquivando…' : 'Arquivar'}</Btn>
                  </div>
                </div>
              ) : (
                <Btn variant="ghost" disabled={archiving} onClick={() => { setConfirmArchiveFor(record.id); setArchiveReason('') }}>Arquivar</Btn>
              ))}
            </article>
          })}
        </div>
      )}
      {viewingMemedRecord && (() => {
        const data = viewingMemedRecord.document_data?.prescription || {}
        const items = Array.isArray(data.items) ? data.items : []
        return <div className="clinical-document-create-modal" role="dialog" aria-modal="true" aria-labelledby="clinical-memed-details-title">
          <div className="clinical-memed-details-dialog">
            <header>
              <div><span>Receita digital · Memed</span><h3 id="clinical-memed-details-title">Receita emitida</h3><p>{viewingMemedRecord.patient_name || patient.full_name} · {dateLabel(viewingMemedRecord.issue_date)}</p></div>
              <button type="button" onClick={() => setViewingMemedRecord(null)} aria-label="Fechar">×</button>
            </header>
            <div className="clinical-memed-details-dialog__body">
              <div className="clinical-memed-details-meta"><span>Profissional</span><strong>{viewingMemedRecord.author_name || 'Profissional registrado'}</strong><small>{professionalRegistration(viewingMemedRecord)}</small></div>
              {items.length ? <ol className="clinical-memed-details-items">{items.map((item, index) => <li key={`${item.id || item.name || 'item'}-${index}`}><strong>{item.name || 'Medicamento não informado'}</strong>{(item.form || item.unit || item.quantity) && <small>{[item.form, item.unit, item.quantity].filter(Boolean).join(' · ')}</small>}{item.directions && <p><b>Modo de usar:</b> {item.directions}</p>}</li>)}</ol> : <div className="clinical-document-access-note">A Memed não devolveu os itens estruturados desta receita. Tente abrir novamente em alguns instantes.</div>}
              <div className="clinical-document-warning">A URL da receita não ficou disponível agora, mas os dados emitidos continuam registrados no prontuário.</div>
            </div>
            <footer><Btn variant="ghost" onClick={() => setViewingMemedRecord(null)}>Fechar</Btn></footer>
          </div>
        </div>
      })()}
      {memedOpen && <MemedPrescriptionPanel patient={patient} encounterId={encounterId} scriptUrl={memedStatus.integration?.scriptUrl} environment={memedStatus.integration?.environment} profile={profile} clinicName={clinicName} onClose={() => setMemedOpen(false)} onRecorded={async result => { if (result?.documentId && encounterId && onEncounterSource) { try { await onEncounterSource('clinical_document', result.documentId) } catch { /* o documento já foi salvo; a leitura direta pelo encounter_id permanece disponível */ } } const fresh = await fetchDocumentBundle(patient.id, ownerId); setRecords(fresh.documents); await Promise.resolve(onDocumentCreated?.()); setMemedOpen(false) }} />}
    </div>
  )
}
