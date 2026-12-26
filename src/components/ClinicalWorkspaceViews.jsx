import { useEffect, useMemo, useRef, useState } from 'react'
import { Btn } from './UI.jsx'
import { clinicalPendingLabel, clinicalTimelineLabel } from '../lib/clinicalWorkspaceIndex.js'
import { ClinicalDocumentViewer } from './ClinicalDocumentViewer.jsx'
import { ClinicalIrisBriefing } from './ClinicalIrisBriefing.jsx'

const dateLabel = (value, withTime = false) => {
  if (!value) return 'Não informado'
  const parsed = new Date(String(value).length === 10 ? `${value}T12:00:00` : value)
  if (Number.isNaN(parsed.getTime())) return 'Não informado'
  return parsed.toLocaleDateString('pt-BR', withTime ? { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' } : { day:'2-digit', month:'short', year:'numeric' })
}

const includesText = (values, query) => values.some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(query))

const clinicalSourceLabels = {
  records:'evoluções', anamneses:'anamneses', intakeRequests:'pré-anamneses',
  intakeSubmissions:'respostas de pré-anamnese', documents:'documentos',
  documentEvents:'situação das receitas', assets:'fotos e anexos', plans:'planos de tratamento', planVersions:'versões de planos',
  planStatuses:'status de planos', sessions:'sessões de tratamento', sessionEvents:'eventos de sessões',
  encounters:'atendimentos',
}

const documentTypeLabel = type => ({
  simple_prescription:'Receita simples',
  memed_prescription:'Prescrição',
  attached_pdf:'PDF anexado',
  exam_request:'Pedido de exames',
})[type] || 'Documento clínico'

function ClinicalDocumentAttachDialog({ patients, onCancel, onContinue }) {
  const [query, setQuery] = useState('')
  const [patientId, setPatientId] = useState('')
  const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR')
  const visiblePatients = patients.filter(patient => !normalizedQuery || includesText([patient.full_name, patient.phone, patient.email, patient.cpf], normalizedQuery)).slice(0, 30)
  const selectedPatient = patients.find(patient => patient.id === patientId)
  return (
    <div className="clinical-document-create-modal" role="dialog" aria-modal="true" aria-labelledby="clinical-attach-title" onKeyDown={event => { if (event.key === 'Escape') onCancel() }}>
      <div className="clinical-attach-dialog">
        <header><div><span>Anexar ao prontuário</span><h3 id="clinical-attach-title">Selecione o paciente</h3><p>O upload privado será aberto diretamente em Fotos e documentos.</p></div><button type="button" onClick={onCancel} aria-label="Fechar">×</button></header>
        <div className="clinical-attach-dialog__body">
          <label><span>Buscar paciente</span><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Nome, telefone, e-mail ou CPF" /></label>
          <div className="clinical-document-patient-list">
            {visiblePatients.map(patient => <button key={patient.id} type="button" className={patient.id === patientId ? 'is-active' : ''} onClick={() => setPatientId(patient.id)}><strong>{patient.full_name}</strong><span>{patient.phone || patient.email || patient.cpf || 'Contato não informado'}</span></button>)}
            {!visiblePatients.length && <p>Nenhum paciente encontrado.</p>}
          </div>
        </div>
        <footer><Btn variant="ghost" onClick={onCancel}>Cancelar</Btn><Btn disabled={!selectedPatient} onClick={() => onContinue(selectedPatient)}>Continuar para o upload</Btn></footer>
      </div>
    </div>
  )
}

function ClinicalDocumentCreateDialog({ patients, canPrescribe, onCancel, onContinue, returnFocusRef }) {
  const [query, setQuery] = useState('')
  const [patientId, setPatientId] = useState('')
  const [documentType, setDocumentType] = useState('exam_request')
  const dialogRef = useRef(null)
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel
  const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR')
  const visiblePatients = useMemo(() => patients
    .filter(patient => !normalizedQuery || includesText([patient.full_name, patient.phone, patient.email, patient.cpf], normalizedQuery))
    .slice(0, 30), [patients, normalizedQuery])
  const selectedPatient = patients.find(patient => patient.id === patientId) || null

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return undefined
    const focusFrame = window.requestAnimationFrame(() => dialog.querySelector('input')?.focus())
    const handleKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCancelRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    dialog.addEventListener('keydown', handleKeyDown)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      dialog.removeEventListener('keydown', handleKeyDown)
      returnFocusRef?.current?.querySelector('button')?.focus()
    }
  }, [returnFocusRef])

  return (
    <div ref={dialogRef} className="clinical-document-create-modal" role="dialog" aria-modal="true" aria-labelledby="clinical-document-create-title">
      <div>
        <header>
          <div>
            <span>Novo documento clínico</span>
            <h3 id="clinical-document-create-title">Para quem você quer emitir?</h3>
            <p>Escolha o paciente e o tipo. O formulário será aberto na ficha clínica e o documento ficará no prontuário.</p>
          </div>
          <button type="button" onClick={onCancel} aria-label="Fechar">×</button>
        </header>
        <div className="clinical-document-create-grid">
          <section>
            <label>
              <span>Buscar paciente</span>
              <input
                aria-label="Buscar paciente para o documento"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Nome, telefone, e-mail ou CPF"
                autoFocus
              />
            </label>
            <div className="clinical-document-patient-list">
              {visiblePatients.map(patient => (
                <button
                  key={patient.id}
                  type="button"
                  className={patient.id === patientId ? 'is-active' : ''}
                  onClick={() => setPatientId(patient.id)}
                >
                  <strong>{patient.full_name}</strong>
                  <span>{patient.phone || patient.email || patient.cpf || 'Contato não informado'}</span>
                </button>
              ))}
              {visiblePatients.length === 0 && <p>Nenhum paciente encontrado.</p>}
            </div>
          </section>
          <section>
            <span>Tipo de documento</span>
            <div className="clinical-document-type-list">
              <button type="button" className={documentType === 'exam_request' ? 'is-active' : ''} onClick={() => setDocumentType('exam_request')}>
                <strong>Pedido de exames</strong>
                <span>Solicitação de exames, indicação clínica e orientações.</span>
              </button>
              <button type="button" disabled={!canPrescribe} className={documentType === 'simple_prescription' ? 'is-active' : ''} onClick={() => setDocumentType('simple_prescription')}>
                <strong>Receita simples</strong>
                <span>{canPrescribe ? 'Medicamentos não controlados e modo de usar.' : 'Somente administradores clínicos podem emitir receitas.'}</span>
              </button>
            </div>
            {selectedPatient && (
              <div className="clinical-document-selected-patient">
                <span>Será salvo no prontuário de</span>
                <strong>{selectedPatient.full_name}</strong>
                <small>Você poderá revisar todas as informações antes de emitir.</small>
              </div>
            )}
          </section>
        </div>
        <footer>
          <Btn variant="ghost" onClick={onCancel}>Cancelar</Btn>
          <Btn disabled={!selectedPatient} onClick={() => onContinue(selectedPatient, documentType)}>Preencher documento</Btn>
        </footer>
      </div>
    </div>
  )
}

function WorkspaceState({ loading, unavailableSources, onRefresh }) {
  if (loading) return <div className="clinical-index-state">Atualizando a visão clínica…</div>
  if (!unavailableSources?.length) return null
  return (
    <div className="clinical-index-warning" role="status">
      <span>Algumas informações clínicas ainda não estão disponíveis neste momento ({unavailableSources.map(source => clinicalSourceLabels[source] || source).join(', ')}). Os dados carregados continuam visíveis.</span>
      <Btn variant="ghost" onClick={onRefresh}>Tentar novamente</Btn>
    </div>
  )
}

export function ClinicalTodayInsights({ index, loading, unavailableSources, onNavigate, onRefresh }) {
  const incomplete = Boolean(unavailableSources?.length)
  const pending = loading || incomplete
  const urgent = index.pendingItems.filter(item => item.tone === 'danger').length
  const reviews = index.pendingItems.filter(item => item.kind === 'intake_review').length
  const returns = index.pendingItems.filter(item => item.kind === 'return').length
  return (
    <section className="clinical-today-insights clinical-cockpit" aria-label="Pulso clínico">
      <WorkspaceState loading={loading} unavailableSources={unavailableSources} onRefresh={onRefresh} />
      <header><div><span>Cockpit clínico</span><strong>Prioridades do dia</strong><small>Agenda, revisões e documentos em uma leitura rápida.</small></div><button type="button" onClick={() => onNavigate('pending')}>Abrir central de pendências →</button></header>
      <div className="clinical-insight-grid">
        <button type="button" onClick={() => onNavigate('pending')}><span>Críticas</span><strong>{pending ? '—' : urgent}</strong><small>{loading ? 'atualizando' : incomplete ? 'dados incompletos' : 'retornos ou sessões vencidas'}</small></button>
        <button type="button" onClick={() => onNavigate('pending')}><span>Para revisar</span><strong>{pending ? '—' : reviews}</strong><small>{loading ? 'atualizando' : incomplete ? 'dados incompletos' : 'pré-anamneses recebidas'}</small></button>
        <button type="button" onClick={() => onNavigate('pending')}><span>Retornos</span><strong>{pending ? '—' : returns}</strong><small>{loading ? 'atualizando' : incomplete ? 'dados incompletos' : 'sem novo atendimento vinculado'}</small></button>
        <button type="button" onClick={() => onNavigate('documents')}><span>Documentos</span><strong>{pending ? '—' : index.documentTotal}</strong><small>{loading ? 'atualizando' : incomplete ? 'dados incompletos' : 'emitidos e anexados ao prontuário'}</small></button>
      </div>
    </section>
  )
}

function ClinicalStartEncounterDialog({ patients, onCancel, onContinue }) {
  const [query, setQuery] = useState('')
  const [patientId, setPatientId] = useState('')
  const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR')
  const visiblePatients = patients
    .filter(patient => !normalizedQuery || includesText([patient.full_name, patient.phone, patient.email, patient.cpf], normalizedQuery))
    .slice(0, 30)
  const selectedPatient = patients.find(patient => patient.id === patientId) || null

  return (
    <div className="clinical-document-create-modal" role="dialog" aria-modal="true" aria-labelledby="clinical-start-encounter-title">
      <div className="clinical-start-encounter-dialog">
        <header>
          <div>
            <span>Novo atendimento</span>
            <h3 id="clinical-start-encounter-title">Escolha o paciente</h3>
            <p>O mesmo atendimento será retomado se já houver uma sessão aberta para este paciente.</p>
          </div>
          <button type="button" onClick={onCancel} aria-label="Fechar">×</button>
        </header>
        <label className="clinical-start-encounter-search">
          <span>Buscar por nome, telefone, e-mail ou CPF</span>
          <input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Digite para buscar" />
        </label>
        <div className="clinical-start-encounter-list">
          {visiblePatients.map(patient => (
            <button key={patient.id} type="button" className={patient.id === patientId ? 'is-active' : ''} onClick={() => setPatientId(patient.id)}>
              <span className="clinical-index-avatar" aria-hidden="true">{String(patient.full_name || 'P').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span>
              <span><strong>{patient.full_name}</strong><small>{patient.phone || patient.email || 'Contato não informado'}</small></span>
              <span aria-hidden="true">›</span>
            </button>
          ))}
          {!visiblePatients.length && <p>Nenhum paciente encontrado.</p>}
        </div>
        <footer>
          <Btn variant="ghost" onClick={onCancel}>Cancelar</Btn>
          <Btn disabled={!selectedPatient} onClick={() => onContinue(selectedPatient)}>Iniciar atendimento</Btn>
        </footer>
      </div>
    </div>
  )
}

export function ClinicalEncountersView({ index, patients = [], loading, unavailableSources, onStartEncounter, onResumeEncounter, onOpenPatient, onRefresh, openNew = false }) {
  const incomplete = Boolean(unavailableSources?.length)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(openNew)
  const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR')
  const filters = [
    ['all', 'Todos'],
    ['active', 'Em andamento'],
    ['paused', 'Aguardando retomada'],
    ['finalized', 'Finalizados'],
  ]
  const rows = (index.encounterItems || []).filter(encounter => {
    if (filter !== 'all' && encounter.status !== filter) return false
    return !normalizedQuery || includesText([encounter.patientName, encounter.sourceLabel, encounter.statusLabel], normalizedQuery)
  })
  const counts = (index.encounterItems || []).reduce((result, encounter) => {
    result.all += 1
    if (result[encounter.status] !== undefined) result[encounter.status] += 1
    return result
  }, { all:0, active:0, paused:0, finalized:0 })

  useEffect(() => {
    if (openNew) setCreating(true)
  }, [openNew])

  return (
    <section className="clinical-index-page clinical-encounters-page" data-testid="clinical-encounters-view">
      <div className="clinico-bar">
        <label className="clinical-index-search"><span>Buscar atendimento</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Paciente, tipo ou status" /></label>
        <Btn onClick={() => setCreating(true)}>＋ Novo atendimento</Btn>
      </div>
      <WorkspaceState loading={loading} unavailableSources={unavailableSources} onRefresh={onRefresh} />
      <div className="clinical-encounter-metrics" role="group" aria-label="Filtrar atendimentos">
        {filters.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} className={filter === id ? 'is-active' : ''} onClick={() => setFilter(id)}><span>{label}</span><strong>{loading || incomplete ? '—' : counts[id]}</strong></button>)}
      </div>
      {!loading && !rows.length ? (
        <div className="clinical-empty-panel"><strong>{incomplete ? 'Não foi possível confirmar os atendimentos' : 'Nenhum atendimento nesta categoria'}</strong><p>{incomplete ? 'Tente novamente quando a fonte de atendimentos estiver disponível.' : 'Use “Novo atendimento” para começar uma consulta a partir de um paciente.'}</p></div>
      ) : (
        <div className="clinical-encounter-list">
          {rows.map(encounter => {
            const resumable = encounter.status === 'active' || encounter.status === 'paused'
            return (
              <article key={encounter.id} className={`clinical-encounter-row is-${encounter.status}`}>
                <span className="clinical-encounter-row__marker" aria-hidden="true" />
                <div className="clinical-encounter-row__patient"><strong>{encounter.patientName}</strong><small>{encounter.sourceLabel}, {dateLabel(encounter.occurredAt, true)}</small></div>
                <div className="clinical-encounter-row__status"><strong>{encounter.statusLabel}</strong><small>{encounter.status === 'finalized' ? `Finalizado em ${dateLabel(encounter.finalized_at, true)}` : `Último salvamento ${dateLabel(encounter.last_saved_at, true)}`}</small></div>
                <div className="clinical-encounter-row__actions">
                  {resumable && <button type="button" className="is-primary" onClick={() => onResumeEncounter(encounter)}>Retomar</button>}
                  <button type="button" onClick={() => onOpenPatient(patients.find(patient => patient.id === encounter.patient_id) || { id:encounter.patient_id, full_name:encounter.patientName }, 'overview')}>Abrir ficha</button>
                </div>
              </article>
            )
          })}
        </div>
      )}
      {creating && <ClinicalStartEncounterDialog patients={patients} onCancel={() => setCreating(false)} onContinue={patient => { setCreating(false); onStartEncounter(patient) }} />}
    </section>
  )
}

export function ClinicalPatientsView({ index, loading, unavailableSources, onOpenPatient, onRefresh }) {
  const incomplete = Boolean(unavailableSources?.length)
  const pending = loading || incomplete
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR')
  const rows = useMemo(() => index.patientItems.filter(item => !normalizedQuery || includesText([item.full_name, item.phone, item.email], normalizedQuery)), [index.patientItems, normalizedQuery])
  return (
    <section className="clinical-index-page" data-testid="clinical-patients-view">
      <div className="clinico-bar"><label className="clinical-index-search"><span>Buscar paciente</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Nome, telefone ou e-mail" /></label></div>
      <WorkspaceState loading={loading} unavailableSources={unavailableSources} onRefresh={onRefresh} />
      {!loading && rows.length === 0 ? <div className="clinical-empty-panel">Nenhum paciente encontrado.</div> : (
        <div className="clinical-patient-index">
          {rows.map(patient => (
            <button key={patient.id} type="button" onClick={() => onOpenPatient(patient, 'overview')}>
              <span className="clinical-index-avatar" aria-hidden="true">{String(patient.full_name || 'P').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span>
              <span className="clinical-patient-index__identity"><strong>{patient.full_name}</strong><small>{patient.phone || patient.email || 'Contato não informado'}</small></span>
              <span><small>Último contato</small><strong>{loading ? 'Atualizando…' : incomplete ? 'Dados incompletos' : dateLabel(patient.lastCareAt)}</strong></span>
              <span><small>Próximo</small><strong>{patient.nextAppointment ? dateLabel(patient.nextAppointment.occurredAt, true) : 'Sem agenda'}</strong></span>
              <span className="clinical-patient-index__counts">{pending ? <i>{loading ? 'Atualizando' : 'Dados incompletos'}</i> : <><i>{patient.activePlanCount} plano{patient.activePlanCount === 1 ? '' : 's'}</i><i>{patient.documentCount} doc.</i><i>{patient.assetCount} arquivo{patient.assetCount === 1 ? '' : 's'}</i></>}</span>
              <span className={patient.pendingCount && !pending ? 'clinical-count-badge is-warn' : 'clinical-count-badge'}>{pending ? '—' : patient.pendingCount ? `${patient.pendingCount} pend.` : 'Em dia'}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export function ClinicalPendingView({ index, loading, unavailableSources, onOpenPatient, onRefresh }) {
  const incomplete = Boolean(unavailableSources?.length)
  const pending = loading || incomplete
  const [filter, setFilter] = useState('all')
  const [selectedId, setSelectedId] = useState('')
  const rows = index.pendingItems.filter(item => filter === 'all' || item.kind === filter)
  const selectedItem = index.pendingItems.find(item => item.id === selectedId)
  const filters = [
    ['all', 'Todas'], ['intake_review', 'Revisões'], ['intake_waiting', 'Aguardando paciente'], ['return', 'Retornos'],
    ['plan_review', 'Planos'], ['session_overdue', 'Sessões'],
  ]
  return (
    <section className="clinical-index-page" data-testid="clinical-pending-view">
      <WorkspaceState loading={loading} unavailableSources={unavailableSources} onRefresh={onRefresh} />
      <div className="clinico-filters" role="group" aria-label="Filtrar pendências">{filters.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} className={filter === id ? 'is-active' : ''} onClick={() => setFilter(id)}>{label}<span>{pending ? '…' : index.pendingItems.filter(item => id === 'all' || item.kind === id).length}</span></button>)}</div>
      {!loading && rows.length === 0 ? <div className="clinical-empty-panel"><strong>{incomplete ? 'Não foi possível confirmar as pendências' : 'Nenhuma pendência nesta categoria'}</strong><p>{incomplete ? 'Tente novamente depois que todas as fontes clínicas estiverem disponíveis.' : 'A fila é atualizada a partir de anamnese, agenda, planos e assinaturas.'}</p></div> : (
        <div className="clinical-work-queue">
          {rows.map(item => (
            <button key={item.id} type="button" onClick={() => setSelectedId(item.id)}>
              <span className={`clinical-queue-marker is-${item.tone}`} />
              <span><small>{clinicalPendingLabel(item.kind)}</small><strong>{item.title}</strong><em>{item.detail}</em></span>
              <span><strong>{item.patientName}</strong><small>{dateLabel(item.dueAt, true)}</small></span>
              <b>Revisar</b>
            </button>
          ))}
        </div>
      )}
      {selectedItem && <aside className="clinical-pending-drawer" role="dialog" aria-modal="true" aria-label="Detalhes da pendência">
        <button type="button" className="clinical-pending-drawer__backdrop" aria-label="Fechar detalhes" onClick={() => setSelectedId('')} />
        <div><header><span>{clinicalPendingLabel(selectedItem.kind)}</span><button type="button" onClick={() => setSelectedId('')} aria-label="Fechar">×</button></header><h3>{selectedItem.title}</h3><p>{selectedItem.detail}</p><dl><div><dt>Paciente</dt><dd>{selectedItem.patientName}</dd></div><div><dt>Prazo ou registro</dt><dd>{dateLabel(selectedItem.dueAt, true)}</dd></div></dl><footer><Btn variant="ghost" onClick={() => setSelectedId('')}>Voltar</Btn><Btn onClick={() => {
              const patient = index.patientItems.find(row => row.id === selectedItem.patientId)
              if (patient) onOpenPatient(patient, selectedItem.kind.startsWith('intake') ? 'intake' : selectedItem.kind === 'signature' ? 'prescriptions' : selectedItem.kind.includes('plan') || selectedItem.kind.includes('session') ? 'treatment' : 'overview')
            }}>Resolver na ficha</Btn></footer></div>
      </aside>}
    </section>
  )
}

const DOCUMENT_FILTERS = [
  ['all', 'Todos', () => true],
  ['prescriptions', 'Receitas', type => ['memed_prescription', 'simple_prescription'].includes(type)],
  ['exams', 'Exames', type => type === 'exam_request'],
  ['files', 'Anexos', type => type === 'attached_pdf'],
]

// Consulta da clínica inteira. Emitir acontece na ficha do paciente.
export function ClinicalDocumentsCenter({ index, patients = [], ownerId = '', loadAssetUrl, loading, unavailableSources, canPrescribe = false, onCreateDocument, onAttachDocument, onOpenPatient, onRefresh }) {
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const [filter, setFilter] = useState('all')
  const [viewing, setViewing] = useState(null)
  const createButtonRef = useRef(null)
  const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR')
  const matches = (index.documents || []).filter(document => !normalizedQuery || includesText([document.patientName, document.author_name, document.document_type, document.file_name, document.procedure_name], normalizedQuery))
  const rows = matches.filter(document => DOCUMENT_FILTERS.find(([id]) => id === filter)[2](document.document_type))
  const patientById = new Map((index.patientItems || []).map(patient => [patient.id, patient]))

  return <section className="clinical-index-page" data-testid="clinical-documents-center">
    <div className="clinico-bar">
      <label className="clinical-index-search"><span>Buscar documentos</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Paciente, profissional ou arquivo" /></label>
      <div className="clinico-bar__actions">
        <Btn variant="ghost" onClick={() => setAttaching(true)}>Anexar arquivo</Btn>
        <span ref={createButtonRef}><Btn onClick={() => setCreating(true)}>+ Novo documento</Btn></span>
      </div>
    </div>
    <div className="clinico-filters" role="group" aria-label="Filtrar por tipo">{DOCUMENT_FILTERS.map(([id, label, accepts]) => <button key={id} type="button" aria-pressed={filter === id} className={filter === id ? 'is-active' : ''} onClick={() => setFilter(id)}>{label}<span>{loading ? '…' : matches.filter(document => accepts(document.document_type)).length}</span></button>)}</div>
    <WorkspaceState loading={loading} unavailableSources={unavailableSources} onRefresh={onRefresh} />
    {!loading && rows.length === 0 ? <div className="clinical-empty-panel">Nenhum documento encontrado.</div> : <div className="clinical-documents-center-list clinico-list">
      {rows.map(document => {
        const patient = patientById.get(document.patient_id)
        const attached = document.document_type === 'attached_pdf'
        return <article key={document.id}>
          <div className="clinico-list__main"><strong>{document.patientName}</strong><span>{attached ? document.file_name : documentTypeLabel(document.document_type)}</span></div>
          <div className="clinico-list__meta"><span>{dateLabel(document.issue_date)}</span><span className={`doc-status is-${document.signature.status}`}>{attached ? 'Anexado ao prontuário' : document.signature.label}</span></div>
          <div className="clinico-list__actions">
            <button type="button" className="is-primary" onClick={() => setViewing(document)}>Ver documento</button>
            {patient && <button type="button" onClick={() => onOpenPatient?.(patient, document.destinationTab || 'prescriptions')}>Abrir ficha</button>}
          </div>
        </article>
      })}
    </div>}
    {viewing && <ClinicalDocumentViewer record={viewing} patient={patientById.get(viewing.patient_id)} ownerId={ownerId} title={viewing.document_type === 'attached_pdf' ? viewing.file_name : ''} loadFileUrl={viewing.document_type === 'attached_pdf' ? () => loadAssetUrl(viewing.assetId) : null} onClose={() => setViewing(null)} />}
    {creating && <ClinicalDocumentCreateDialog patients={patients} canPrescribe={canPrescribe} returnFocusRef={createButtonRef} onCancel={() => setCreating(false)} onContinue={(patient, documentType) => { setCreating(false); onCreateDocument?.(patient, documentType) }} />}
    {attaching && <ClinicalDocumentAttachDialog patients={patients} onCancel={() => setAttaching(false)} onContinue={patient => { setAttaching(false); onAttachDocument?.(patient) }} />}
  </section>
}

export function ClinicalPatientSummary({ patient, index, profile, profileStatus, patientIndex, timeline, workspaceLoading, unavailableSources, onOpenTab, onRefresh }) {
  const incomplete = Boolean(unavailableSources?.length)
  const pending = workspaceLoading || incomplete
  const recent = (timeline || []).slice(0, 5)
  return (
    <div className="clinical-patient-summary ficha-summary" data-testid="clinical-patient-summary">
      <WorkspaceState loading={workspaceLoading} unavailableSources={unavailableSources} onRefresh={onRefresh} />
      <div className="ficha-summary__grid">
        <ClinicalIrisBriefing patient={patient} index={index} patientIndex={patientIndex} profile={profile} profileStatus={profileStatus} loading={workspaceLoading} incomplete={incomplete} onOpenTab={onOpenTab} />
        <section className="ficha-summary__recent">
          <header><h3>Atividade recente</h3>{recent.length > 0 && <button type="button" onClick={() => onOpenTab('timeline')}>Ver linha do tempo</button>}</header>
          {recent.length ? <ol>{recent.map(event => <li key={event.id}><strong>{event.title}</strong><time>{dateLabel(event.occurredAt, true)}</time></li>)}</ol> : <p>{workspaceLoading ? 'Atualizando atividade clínica…' : incomplete ? 'Não foi possível confirmar toda a atividade clínica.' : 'Ainda não há atividade clínica registrada.'}</p>}
        </section>
      </div>
      <dl className="ficha-summary__facts">
        <div><dt>Último contato</dt><dd>{workspaceLoading ? 'Atualizando…' : incomplete ? 'Dados incompletos' : dateLabel(patientIndex?.lastCareAt)}</dd></div>
        <div><dt>Próximo compromisso</dt><dd>{patientIndex?.nextAppointment ? dateLabel(patientIndex.nextAppointment.occurredAt, true) : 'Sem agenda'}</dd></div>
        <div><dt>Planos ativos</dt><dd>{pending ? '—' : patientIndex?.activePlanCount || 0}</dd></div>
        <div className={patientIndex?.pendingCount && !pending ? 'is-warn' : ''}><dt>Pendências</dt><dd>{pending ? '—' : patientIndex?.pendingCount || 0}</dd></div>
      </dl>
    </div>
  )
}

export function ClinicalPatientTimeline({ timeline, unavailableSources, onRefresh, loading }) {
  const incomplete = Boolean(unavailableSources?.length)
  return (
    <div className="clinical-patient-timeline" data-testid="clinical-patient-timeline">
      <header><div><h3>Linha do tempo</h3><p>Tudo o que foi registrado para este paciente, do mais recente ao mais antigo.</p></div><Btn variant="ghost" disabled={loading} onClick={onRefresh}>{loading ? 'Atualizando…' : 'Atualizar'}</Btn></header>
      <WorkspaceState loading={loading} unavailableSources={unavailableSources} onRefresh={onRefresh} />
      {!loading && !timeline?.length ? <div className="clinical-empty-panel">{incomplete ? 'Não foi possível confirmar todo o histórico deste paciente.' : 'Ainda não há eventos clínicos para este paciente.'}</div> : timeline?.length ? <div className="clinical-timeline-list">
        {timeline.map(event => <article key={event.id}><span className={`clinical-timeline-dot is-${event.type}`} /><time>{dateLabel(event.occurredAt, true)}</time><div><small>{clinicalTimelineLabel(event.type)}</small><strong>{event.title}</strong><p>{event.detail}</p></div></article>)}
      </div> : null}
    </div>
  )
}
