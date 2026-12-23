import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { C } from '../theme.js'
import { Btn } from './UI.jsx'
import { ClinicalAnamnesis } from './ClinicalAnamnesis.jsx'
import { ClinicalDocuments } from './ClinicalDocuments.jsx'
import { ClinicalIntake } from './ClinicalIntake.jsx'
import { ClinicalAssets } from './ClinicalAssets.jsx'
import { ClinicalTreatmentPlan } from './ClinicalTreatmentPlan.jsx'
import { ClinicalProtocols } from './ClinicalProtocols.jsx'
import { ClinicalIcon } from './ClinicalIcons.jsx'
import { WhatsAppGlyph } from './WhatsAppGlyph.jsx'
import { MedicalRecord } from './MedicalRecord.jsx'
import { isProfessionalIdentitySyncConfirmed, resolveDocumentAuthor } from '../lib/clinicalDocuments.js'
import {
  ClinicalDocumentsCenter,
  ClinicalEncountersView,
  ClinicalPatientSummary,
  ClinicalPatientTimeline,
  ClinicalPatientsView,
  ClinicalPendingView,
  ClinicalTodayInsights,
} from './ClinicalWorkspaceViews.jsx'
import { supabase } from '../lib/supabase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { canIssueClinicalPrescription } from '../lib/roleAccess.js'
import { fetchClinicalOwnerProfile, fetchSecureProfile } from '../lib/secureProfileClient.js'
import { formatDateBR, today, uid } from '../utils.js'
import {
  buildClinicalDaySchedule,
  millisecondsUntilNextLocalDay,
  patientAge,
  patientInitials,
  resolveSchedulePatient,
} from '../lib/clinicalWorkspace.js'
import { buildClinicalWorkspaceIndex } from '../lib/clinicalWorkspaceIndex.js'
import { emptyClinicalWorkspaceSources, loadClinicalWorkspaceSources } from '../lib/clinicalWorkspaceIndexClient.js'
import { buildProtocolAnamnesisDraft } from '../lib/clinicalProtocols.js'
import { buildClinicalPatientIdentity } from '../lib/clinicalPatientIdentity.js'
import { mergeClinicalEncounterPatch } from '../lib/clinicalEncounterDraft.js'
import {
  finalizeClinicalEncounter,
  getClinicalEncounter,
  linkClinicalEncounterSource,
  loadClinicalEncounterContext,
  saveClinicalEncounter,
  startOrResumeClinicalEncounter,
} from '../lib/clinicalEncounterClient.js'
import './ClinicalRecords.css'
import './ClinicalRecordsReadability.css'
import './ClinicalRevamp.css'
import './ClinicalConsultationWorkspace.css'
import { ClinicalConsultationWorkspace } from './ClinicalConsultationWorkspace.jsx'
import { ClinicalEncounterDraftTool } from './ClinicalEncounterDraftTool.jsx'

const CLINICAL_MODULE_ROUTES = {
  today:'clinical-records',
  encounters:'clinical-encounters',
  patients:'clinical-patients',
  pending:'clinical-pending',
  protocols:'clinical-protocols',
  documents:'clinical-documents',
}

const CLINICAL_TABS = [
  { id:'overview', label:'Resumo' },
  { id:'record', label:'Prontuário' },
  { id:'timeline', label:'Linha do tempo' },
  { id:'summary', label:'Anamnese' },
  { id:'intake', label:'Pré-anamnese e termos' },
  { id:'prescriptions', label:'Exames e receitas' },
  { id:'files', label:'Fotos e documentos' },
  { id:'treatment', label:'Plano e retorno' },
]

export function ClinicalRecords({ data, setData, initialView = 'today' }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const { ownerId, clinicId, clinicName, isOwner, role, clinicalAccess, professionalName, professionalRegistration, professionalCouncil } = useUserRole()
  const [patients, setPatients] = useState([])
  const [selected, setSelected] = useState(null)
  const [moduleView, setModuleView] = useState(initialView)
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('overview')
  const [consultationWorkspace, setConsultationWorkspace] = useState(false)
  const [encounter, setEncounter] = useState(null)
  const [encounterStatus, setEncounterStatus] = useState('idle')
  const [selectedAppointment, setSelectedAppointment] = useState(null)
  const [encounterLinks, setEncounterLinks] = useState([])
  const [encounterDocuments, setEncounterDocuments] = useState({ total:0, signed:0, pending:0, attention:0, manual:0 })
  const [clinicalProfile, setClinicalProfile] = useState(null)
  const [anamnesisDraft, setAnamnesisDraft] = useState(null)
  const [protocolApplication, setProtocolApplication] = useState(null)
  const [documentDraftType, setDocumentDraftType] = useState('')
  const [assetDraftAction, setAssetDraftAction] = useState('')
  const [clinicalAccessStatus, setClinicalAccessStatus] = useState('idle')
  const [profileStatus, setProfileStatus] = useState('idle')
  const [openAttempt, setOpenAttempt] = useState(0)
  const [currentDate, setCurrentDate] = useState(today)
  const [secureProfile, setSecureProfile] = useState(null)
  const [identitySyncError, setIdentitySyncError] = useState('')
  const [secureProfileStatus, setSecureProfileStatus] = useState('loading')
  const [workspaceSources, setWorkspaceSources] = useState(emptyClinicalWorkspaceSources)
  const [workspaceStatus, setWorkspaceStatus] = useState('loading')
  // A ficha do paciente nao assina mais documento nenhum sozinha: ela so leva
  // para a central de assinatura (Clinico -> Documentos), que ja sabe abrir o
  // documento certo. Cada rota do modulo clinico monta um ClinicalRecords
  // novo (ver FinanceWorkspace.jsx) — estado local nao sobrevive a navegacao
  // entre "today"/"documents"/etc, por isso o id vem da URL (?sign=...), nao
  // de um setState chamado antes de navegar.
  const [autoOpenSignatureId, setAutoOpenSignatureId] = useState(() => new URLSearchParams(location.search).get('sign') || '')
  const openNewEncounter = new URLSearchParams(location.search).get('new') === '1'
  // Identificação profissional do documento.
  //
  // Era estado disputado por dois efeitos, e isso quebrava a emissão de duas
  // formas (31/10/2026): o perfil seguro só alimentava o autor quando
  // `isOwner`, então um administrador que NÃO é dono da clínica preenchia tudo
  // em Configurações e a tela clínica continuava dizendo "Profissional não
  // configurado"; e o efeito do vínculo de membro podia rodar depois e
  // sobrescrever um autor bom com vazio, porque o contexto resolve async.
  //
  // Agora é DERIVADO, com prioridade explícita: o perfil seguro é de quem está
  // logado (`fetchEncryptedProfile(user.id)`), então vale para qualquer perfil;
  // o vínculo de membro é a reserva. Um valor vazio nunca apaga um preenchido.
  const author = useMemo(() => resolveDocumentAuthor({
    secureProfile, professionalName, professionalRegistration, professionalCouncil,
  }), [secureProfile, professionalName, professionalRegistration, professionalCouncil])

  const searchWrapRef = useRef(null)
  const daySchedule = useMemo(() => buildClinicalDaySchedule(data, currentDate), [data, currentDate])
  const workspaceIndex = useMemo(() => buildClinicalWorkspaceIndex({
    ...workspaceSources,
    patients,
    data,
  }), [workspaceSources, patients, data])
  // Status de assinatura por PDF anexado, pronto do mesmo index que a central
  // (Clinico -> Documentos) usa. A ficha de Fotos e documentos so le daqui —
  // ela nao assina mais nada sozinha, so mostra o selo e leva pra central.
  const assetSignatureByAssetId = useMemo(() => Object.fromEntries(
    workspaceIndex.documents.filter(item => item.document_type === 'attached_pdf').map(item => [item.assetId, item]),
  ), [workspaceIndex])

  useEffect(() => {
    setModuleView(initialView)
    setSelected(null)
    setEncounter(null)
    setEncounterStatus('idle')
    setSelectedAppointment(null)
    setClinicalProfile(null)
    setProtocolApplication(null)
    setDocumentDraftType('')
    setAssetDraftAction('')
    setClinicalAccessStatus('idle')
    setProfileStatus('idle')
    setTab('overview')
  }, [initialView])

  useEffect(() => {
    if (!ownerId) return
    loadPatients()
    if (initialView === 'protocols') setWorkspaceStatus('ready')
    else loadWorkspaceIndex()
  }, [ownerId, initialView])

  useEffect(() => {
    const encounterId = new URLSearchParams(location.search).get('encounter')
    if (!encounterId || !patients.length || selected || encounterStatus === 'loading') return
    let active = true
    setEncounterStatus('loading')
    getClinicalEncounter(encounterId)
      .then(loadedEncounter => {
        if (!active) return
        const patient = patients.find(item => item.id === loadedEncounter.patient_id)
        if (!patient) throw new Error('O paciente deste atendimento não está disponível para esta clínica.')
        selectPatient(patient, 'overview', {
          appointment:loadedEncounter.source_id
            ? daySchedule.find(item => item.sourceId === loadedEncounter.source_id) || null
            : null,
        })
        setEncounter(loadedEncounter)
        setEncounterStatus('ready')
        // A URL de um atendimento sempre representa a tela completa do atendimento.
        // Mesmo finalizado, ele precisa abrir todas as etapas em modo de leitura;
        // cair na ficha simples fazia algumas contas (como a Sumary) enxergarem
        // apenas a aba de Anamnese.
        setConsultationWorkspace(true)
      })
      .catch(nextError => {
        if (!active) return
        setEncounterStatus('error')
        setError(nextError.message || 'Não foi possível recuperar o atendimento clínico.')
      })
    return () => { active = false }
  }, [location.search, patients, selected, encounterStatus, daySchedule])

  useEffect(() => {
    let active = true
    setSecureProfileStatus('loading')
    setIdentitySyncError('')
    Promise.allSettled([fetchSecureProfile(), fetchClinicalOwnerProfile()])
      .then(async ([currentResult, ownerResult]) => {
        if (!active) return
        const currentPayload = currentResult.status === 'fulfilled' ? currentResult.value : null
        const ownerPayload = ownerResult.status === 'fulfilled' ? ownerResult.value : null
        const effectiveProfile = ownerPayload?.profile || currentPayload?.profile || null
        setSecureProfile(effectiveProfile)
        const nextAuthor = {
          name:effectiveProfile?.doctor?.fullName || '',
          registration:effectiveProfile?.doctor?.registrationId || '',
          council:'CRM',
        }
        // O servidor resolve o autor do documento pelo banco (`clinical_author_
        // identity()`), que NAO le o perfil seguro -- ele e criptografado. Sem
        // copiar a identidade para uma coluna legivel, a emissao e recusada com
        // "Identidade profissional nao configurada", mesmo com tudo preenchido
        // em Configuracoes.
        //
        // Antes isso valia so para a DONA (update direto em `clinics`); um
        // administrador que nao e dono nao tinha caminho nenhum, porque a
        // policy de `clinic_members` so permite ler a propria linha. A RPC
        // grava a identidade de quem chamou, seja dona ou membro, e so as tres
        // colunas de identidade.
        if (isOwner && nextAuthor.name && nextAuthor.registration) {
          setSecureProfileStatus('syncing')
          const { data:identitySynced, error:syncError } = await supabase.rpc('sync_clinical_professional_identity', {
            p_name:nextAuthor.name,
            p_registration:nextAuthor.registration,
            p_council:nextAuthor.council,
          })
          if (!active) return
          if (!isProfessionalIdentitySyncConfirmed({ data:identitySynced, error:syncError })) {
            setIdentitySyncError(
              'A identidade profissional não pôde ser registrada para emissão. '
              + (syncError?.message || 'O banco não confirmou a atualização.'),
            )
            setSecureProfileStatus('sync-error')
            return
          }
          setIdentitySyncError('')
        }
        setSecureProfileStatus('ready')
      })
      .catch(() => {
        if (!active) return
        setSecureProfile(null)
        setSecureProfileStatus('error')
      })
    return () => { active = false }
  }, [clinicId, user?.id])

  useEffect(() => {
    const close = event => {
      if (!searchWrapRef.current?.contains(event.target)) setSearchOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  useEffect(() => {
    let timeoutId
    const scheduleNextDay = () => {
      timeoutId = window.setTimeout(() => {
        setCurrentDate(today())
        scheduleNextDay()
      }, millisecondsUntilNextLocalDay())
    }
    const syncVisibleDate = () => {
      if (!document.hidden) setCurrentDate(today())
    }
    scheduleNextDay()
    document.addEventListener('visibilitychange', syncVisibleDate)
    return () => {
      window.clearTimeout(timeoutId)
      document.removeEventListener('visibilitychange', syncVisibleDate)
    }
  }, [])

  useEffect(() => {
    if (!selected?.id || !ownerId) return
    let active = true
    setClinicalAccessStatus('auditing')
    setProfileStatus('loading')
    setClinicalProfile(null)
    setError('')
    Promise.resolve()
      .then(async () => {
        const { error:auditError } = await supabase.rpc('log_clinical_record_access', {
          p_patient_id:selected.id,
          p_action:'view_record',
        })
        if (auditError) throw new Error('Não foi possível auditar a abertura da ficha clínica.')
        if (!active) return
        setClinicalAccessStatus('ready')
        const { data:profile, error:profileError } = await supabase
          .from('patient_clinical_profiles')
          .select('*')
          .eq('patient_id', selected.id)
          .eq('user_id', ownerId)
          .maybeSingle()
        if (profileError) {
          if (active) {
            setProfileStatus('error')
            setError('Não foi possível carregar os alertas e a anamnese do paciente.')
          }
          return
        }
        if (active) {
          setClinicalProfile(profile || null)
          setProfileStatus('ready')
        }
      })
      .catch(nextError => {
        if (active) {
          setClinicalAccessStatus('error')
          setProfileStatus('error')
          setError(nextError.message || 'Não foi possível abrir a ficha clínica.')
        }
      })
    return () => { active = false }
  }, [selected?.id, ownerId, openAttempt])

  async function loadPatients() {
    setLoading(true)
    setError('')
    const { data:rows, error:loadError } = await supabase
      .from('patients')
      .select('id, full_name, cpf, date_of_birth, sex, phone, email, address_street, address_number, address_complement, address_district, address_city, address_state, address_zip, start_date, active')
      .eq('user_id', ownerId)
      .eq('active', true)
      .order('full_name')
    if (loadError) setError(loadError.message || 'Não foi possível carregar os pacientes.')
    setPatients(rows || [])
    setLoading(false)
  }

  async function loadWorkspaceIndex() {
    if (!ownerId) return
    setWorkspaceStatus('loading')
    const sources = await loadClinicalWorkspaceSources(ownerId)
    setWorkspaceSources(sources)
    setWorkspaceStatus('ready')
  }

  function selectPatient(patient, initialTab = 'overview', options = {}) {
    setModuleView('patient')
    setClinicalAccessStatus('auditing')
    setProfileStatus('loading')
    setClinicalProfile(null)
    setAnamnesisDraft(options.anamnesisDraft || null)
    setProtocolApplication(options.protocolApplication || null)
    setDocumentDraftType(options.documentType || '')
    setAssetDraftAction(options.assetAction || '')
    setSelectedAppointment(options.appointment || null)
    setEncounter(null)
    setEncounterStatus('idle')
    setConsultationWorkspace(false)
    setOpenAttempt(value => value + 1)
    setSelected(patient)
    setTab(initialTab)
    setSearch('')
    setSearchOpen(false)
    setError('')
  }

  async function enterConsultationWorkspace(patient = selected, options = {}) {
    if (!patient) return
    const appointment = options.appointment || (patient.id === selected?.id ? selectedAppointment : null)
    if (patient.id !== selected?.id) selectPatient(patient, 'overview', { appointment })
    setEncounterStatus('loading')
    setError('')
    try {
      const nextEncounter = await startOrResumeClinicalEncounter({
        patientId:patient.id,
        sourceType:options.sourceType || appointment?.kind || 'standalone',
        sourceId:options.sourceId || appointment?.sourceId || null,
        initialState:{ activeTool:'summary' },
      })
      setEncounter(nextEncounter)
      setEncounterStatus('ready')
      setConsultationWorkspace(true)
      navigate(`${location.pathname}?encounter=${encodeURIComponent(nextEncounter.id)}`, { replace:true })
    } catch (nextError) {
      setEncounterStatus('error')
      setError(nextError.message || 'Não foi possível iniciar o atendimento no servidor.')
    }
  }

  const autosaveEncounter = useCallback(async patch => {
    if (!encounter?.id) return null
    const saved = await saveClinicalEncounter(encounter.id, mergeClinicalEncounterPatch(encounter, patch), null)
    setEncounter(saved)
    return saved
  }, [encounter?.id])

  const linkEncounterSource = useCallback((sourceType, sourceId) => {
    if (!encounter?.id) return Promise.resolve(null)
    return linkClinicalEncounterSource(encounter.id, sourceType, sourceId).then(async result => {
      try {
        const context = await loadClinicalEncounterContext(encounter.id)
        setEncounterLinks(context.links)
        setEncounterDocuments(context.documents)
      } catch { /* o registro já foi salvo; a leitura pode ser refeita ao abrir o painel */ }
      return result
    })
  }, [encounter?.id])

  useEffect(() => {
    if (!encounter?.id) {
      setEncounterLinks([])
      setEncounterDocuments({ total:0, signed:0, pending:0, attention:0, manual:0 })
      return undefined
    }
    let active = true
    loadClinicalEncounterContext(encounter.id)
      .then(context => {
        if (!active) return
        setEncounterLinks(context.links)
        setEncounterDocuments(context.documents)
      })
      .catch(() => {
        if (!active) return
        setEncounterLinks([])
        setEncounterDocuments({ total:0, signed:0, pending:0, attention:0, manual:0 })
      })
    return () => { active = false }
  }, [encounter?.id])

  function applyProtocolToPatient({ patient, destination, version }) {
    const application = { id:uid(), destination, version }
    if (destination === 'anamnesis') {
      selectPatient(patient, 'summary', { anamnesisDraft:buildProtocolAnamnesisDraft(version) })
      return
    }
    selectPatient(patient, destination === 'treatment' ? 'treatment' : 'prescriptions', { protocolApplication:application })
  }

  function goToSignatureCenter(documentId) {
    // navigateModule('documents') remontaria este componente do zero (rota
    // diferente -> elemento ClinicalRecords diferente), então um setState
    // chamado antes da navegação nunca chegaria ao lado de lá. O id viaja na
    // própria URL para sobreviver à troca de instância.
    navigate(`/app/${CLINICAL_MODULE_ROUTES.documents}?sign=${encodeURIComponent(documentId)}`)
  }

  function openAppointment(item) {
    const patient = resolveSchedulePatient(item, patients)
    if (!patient) {
      setSearch(item.patientName === 'Paciente não identificado' ? '' : item.patientName)
      setSearchOpen(true)
      setError('Este atendimento não está vinculado a um paciente ativo. Selecione o cadastro correto pela busca; a agenda não abrirá prontuários automaticamente pelo nome.')
      return
    }
    selectPatient(patient, 'record', { appointment:item })
  }

  function navigateModule(view) {
    const route = CLINICAL_MODULE_ROUTES[view]
    if (!route) return
    setModuleView(view)
    setSelected(null)
    setClinicalProfile(null)
    setAnamnesisDraft(null)
    setProtocolApplication(null)
    setDocumentDraftType('')
    setAssetDraftAction('')
    setClinicalAccessStatus('idle')
    setProfileStatus('idle')
    setTab('overview')
    setConsultationWorkspace(false)
    setEncounter(null)
    setEncounterStatus('idle')
    setSelectedAppointment(null)
    setError('')
    navigate(`/app/${route}`)
  }

  function startStandaloneEncounter(patient) {
    enterConsultationWorkspace(patient, { sourceType:'standalone', sourceId:null })
  }

  function openClinicalTab(nextTab) {
    if (consultationWorkspace) {
      setConsultationWorkspace(false)
      if (location.search) navigate(location.pathname, { replace:true })
    }
    setTab(nextTab)
  }

  async function resumeEncounter(item) {
    if (!item?.id) return
    setSelected(null)
    setEncounter(null)
    setEncounterStatus('loading')
    setConsultationWorkspace(false)
    setError('')
    // Troca a rota no primeiro clique. Antes ela só mudava depois do RPC;
    // durante essa espera a Central permanecia na mesma tela e o usuário
    // precisava clicar novamente para perceber a retomada.
    navigate(`/app/clinical-encounters?encounter=${encodeURIComponent(item.id)}`, { replace:true })
    try {
      const loadedEncounter = await getClinicalEncounter(item.id)
      const patient = patients.find(patientRow => patientRow.id === loadedEncounter.patient_id)
      if (!patient) throw new Error('O paciente deste atendimento não está disponível para esta clínica.')
      selectPatient(patient, 'overview', {
        appointment:loadedEncounter.source_id
          ? daySchedule.find(appointment => appointment.sourceId === loadedEncounter.source_id) || null
          : null,
      })
      setEncounter(loadedEncounter)
      setEncounterStatus('ready')
      // Retomar pela Central deve abrir o workspace completo para qualquer conta.
      // O estado finalizado continua sendo tratado como somente leitura no workspace.
      setConsultationWorkspace(true)
      // A rota já foi definida antes da leitura; não é necessário um segundo
      // navigate que possa disputar a remontagem do módulo clínico.
    } catch (nextError) {
      setEncounterStatus('error')
      setError(nextError.message || 'Não foi possível recuperar o atendimento clínico.')
    }
  }

  const filteredPatients = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('pt-BR')
    if (!query) return patients.slice(0, 8)
    return patients.filter(patient => [patient.full_name, patient.phone, patient.email]
      .some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(query)))
      .slice(0, 12)
  }, [patients, search])

  const selectedAppointments = useMemo(() => {
    if (!selected) return []
    return daySchedule.filter(item => item.patientId === selected.id)
  }, [daySchedule, selected])
  const selectedIndex = selected ? workspaceIndex.patientItems.find(item => item.id === selected.id) : null
  const selectedTimeline = selected ? workspaceIndex.timelineByPatient.get(selected.id) || [] : []
  // O atendimento carregado é a fonte de verdade para a tela imersiva. O
  // booleano local pode ser perdido durante a remontagem da rota; se existe
  // um encontro, nunca devemos voltar silenciosamente para a ficha simples
  // (que mostra apenas a aba atualmente selecionada, normalmente Anamnese).
  const encounterRouteId = new URLSearchParams(location.search).get('encounter')
  const showConsultationWorkspace = consultationWorkspace || Boolean(encounter?.id && encounterRouteId === encounter.id)
  const themeVars = {
    '--clinical-bg':C.bg,
    '--clinical-surface':C.surface,
    '--clinical-card':C.card,
    '--clinical-hover':C.cardHover,
    '--clinical-border':C.border,
    '--clinical-border-bright':C.borderBright,
    '--clinical-text':C.text,
    '--clinical-sub':C.textSub,
    '--clinical-dim':C.textDim,
    '--clinical-accent':C.accent,
    '--clinical-green':C.green,
    '--clinical-yellow':C.yellow,
    '--clinical-red':C.red,
    '--clinical-purple':C.purple,
  }

  function renderConsultationTool(tool) {
    if (['body', 'nutrition', 'goals', 'energy', 'orientations', 'surgery', 'reports', 'certificates'].includes(tool.id)) {
      return <ClinicalEncounterDraftTool tool={tool} encounter={encounter} onAutosaveState={autosaveEncounter} initialProtocolApplication={protocolApplication?.destination === tool.id ? protocolApplication : null} onProtocolApplicationConsumed={() => setProtocolApplication(null)} />
    }
    if (tool.id === 'summary') {
      if (profileStatus === 'loading') return <div className="clinical-loading">Carregando anamnese…</div>
      if (profileStatus === 'error') return <div className="clinical-empty-panel">Anamnese indisponível no momento.</div>
      return <ClinicalAnamnesis patientId={selected.id} ownerId={ownerId} author={author} legacyProfile={clinicalProfile} initialDraft={anamnesisDraft} onDraftConsumed={() => setAnamnesisDraft(null)} encounterId={encounter?.id} onEncounterSource={linkEncounterSource} />
    }
    if (tool.id === 'record') return <MedicalRecord patientId={selected.id} userId={ownerId} actorId={user?.id} author={author} encounterId={encounter?.id} onEncounterSource={linkEncounterSource} />
    if (tool.id === 'prescription' || tool.id === 'exams') return <ClinicalDocuments key={`${selected.id}-${tool.id}`} patient={selected} ownerId={ownerId} viewerId={user?.id} author={author} profile={secureProfile} profileLoading={secureProfileStatus === 'loading' || secureProfileStatus === 'syncing' || Boolean(identitySyncError)} clinicName={clinicName} canPrescribe={canIssueClinicalPrescription(role, { clinicalAccess })} initialDocumentType={tool.id === 'exams' ? 'exam_request' : documentDraftType} onInitialDocumentTypeConsumed={() => setDocumentDraftType('')} initialProtocolApplication={protocolApplication?.destination === 'exams' || protocolApplication?.destination === 'prescription' ? protocolApplication : null} onProtocolApplicationConsumed={() => setProtocolApplication(null)} onDocumentCreated={loadWorkspaceIndex} onOpenSignatureCenter={goToSignatureCenter} encounterId={encounter?.id} onEncounterSource={linkEncounterSource} />
    if (tool.id === 'treatment') return <ClinicalTreatmentPlan patient={selected} ownerId={ownerId} data={data} setData={setData} initialProtocolApplication={protocolApplication?.destination === 'treatment' ? protocolApplication : null} onProtocolApplicationConsumed={() => setProtocolApplication(null)} encounterId={encounter?.id} onEncounterSource={linkEncounterSource} />
    if (tool.id === 'timeline') return <ClinicalPatientTimeline timeline={selectedTimeline} unavailableSources={workspaceSources.unavailableSources} loading={workspaceStatus === 'loading'} onRefresh={loadWorkspaceIndex} />
    if (tool.id === 'files') return <ClinicalAssets patient={selected} ownerId={ownerId} viewerId={user?.id} initialAction={assetDraftAction} onInitialActionConsumed={() => setAssetDraftAction('')} onAssetsChanged={loadWorkspaceIndex} assetSignatures={assetSignatureByAssetId} onOpenSignatureCenter={goToSignatureCenter} />
    return null
  }

  return (
    <div className="clinical-workspace" data-testid="clinical-records-page" style={themeVars}>
      <div className="clinical-toolbar">
        <div className="clinical-patient-search" ref={searchWrapRef}>
          <span aria-hidden="true" className="clinical-search-icon">⌕</span>
          <input
            value={search}
            onChange={event => { setSearch(event.target.value); setSearchOpen(true) }}
            onFocus={() => setSearchOpen(true)}
            placeholder="Buscar paciente por nome, tipo ou status"
            aria-label="Buscar paciente"
          />
          {searchOpen && (
            <div className="clinical-search-results" role="listbox" aria-label="Pacientes encontrados">
              {loading && <div className="clinical-search-empty">Carregando pacientes…</div>}
              {!loading && filteredPatients.length === 0 && <div className="clinical-search-empty">Nenhum paciente encontrado.</div>}
              {filteredPatients.map(patient => (
                <button key={patient.id} type="button" role="option" aria-selected={selected?.id === patient.id} onClick={() => selectPatient(patient, 'overview')}>
                  <PatientAvatar patient={patient} small />
                  <span><strong>{patient.full_name}</strong><small>{patient.phone || patient.email || 'Contato não informado'}</small></span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="clinical-toolbar-context"><span>{selected ? 'Ficha aberta' : 'Área clínica'}</span><strong>{selected?.full_name || 'Atendimentos'}</strong></div>
      </div>

      {error && <div className="clinical-alert" role="alert">{error}</div>}
      {identitySyncError && <div className="clinical-alert" role="alert">{identitySyncError}</div>}

      {moduleView === 'protocols' && <ClinicalProtocols ownerId={ownerId} patients={patients} canManage={isOwner || role === 'admin'} canPrescribe={canIssueClinicalPrescription(role, { clinicalAccess })} onApplyProtocol={applyProtocolToPatient} onClose={() => navigateModule('today')} />}
      {moduleView === 'encounters' && <ClinicalEncountersView index={workspaceIndex} patients={patients} loading={workspaceStatus === 'loading'} unavailableSources={workspaceSources.unavailableSources} openNew={openNewEncounter} onStartEncounter={startStandaloneEncounter} onResumeEncounter={resumeEncounter} onOpenPatient={selectPatient} onRefresh={loadWorkspaceIndex} />}
      {moduleView === 'today' && <>
        <ClinicalTodayInsights index={workspaceIndex} loading={workspaceStatus === 'loading'} unavailableSources={workspaceSources.unavailableSources} onNavigate={navigateModule} onRefresh={loadWorkspaceIndex} />
        <DayAgenda date={currentDate} schedule={daySchedule} data={data} patients={patients} loading={loading} onDateChange={setCurrentDate} onAppointment={openAppointment} onPatient={(patient) => selectPatient(patient, 'overview')} />
      </>}
      {moduleView === 'patients' && <ClinicalPatientsView index={workspaceIndex} loading={loading || workspaceStatus === 'loading'} unavailableSources={workspaceSources.unavailableSources} onOpenPatient={selectPatient} onRefresh={() => { loadPatients(); loadWorkspaceIndex() }} />}
      {moduleView === 'pending' && <ClinicalPendingView index={workspaceIndex} loading={workspaceStatus === 'loading'} unavailableSources={workspaceSources.unavailableSources} onOpenPatient={selectPatient} onRefresh={loadWorkspaceIndex} />}
      {moduleView === 'documents' && <ClinicalDocumentsCenter index={workspaceIndex} patients={patients} clinicName={clinicName} viewerId={user?.id} loading={workspaceStatus === 'loading'} unavailableSources={workspaceSources.unavailableSources} canPrescribe={canIssueClinicalPrescription(role, { clinicalAccess })} onCreateDocument={(patient, documentType) => selectPatient(patient, 'prescriptions', { documentType })} onAttachDocument={patient => selectPatient(patient, 'files', { assetAction:'upload-document' })} onOpenPatient={selectPatient} onRefresh={loadWorkspaceIndex} autoOpenDocumentId={autoOpenSignatureId} onAutoOpenDocumentConsumed={() => { setAutoOpenSignatureId(''); if (location.search) navigate(location.pathname, { replace:true }) }} />}
      {moduleView === 'patient' && selected && (
        <div className="clinical-patient-workspace">
          <PatientHeader patient={selected} profile={clinicalProfile} profileStatus={profileStatus} appointments={selectedAppointments} clinicName={clinicName} onOpenTab={openClinicalTab} onStartConsultation={() => enterConsultationWorkspace()} onStartPrescription={() => { openClinicalTab('prescriptions'); setDocumentDraftType('simple_prescription') }} consultationWorkspace={consultationWorkspace} />
          {clinicalAccessStatus === 'auditing' && <div className="clinical-loading">Abrindo ficha com auditoria…</div>}
          {clinicalAccessStatus === 'error' && <ClinicalOpenError onRetry={() => setOpenAttempt(value => value + 1)} />}
          {clinicalAccessStatus === 'ready' && (
            <nav className="clinical-tabs" aria-label="Ficha clínica do paciente">
              {CLINICAL_TABS.map(item => (
                <button key={item.id} type="button" className={tab === item.id && !showConsultationWorkspace ? 'is-active' : ''} onClick={() => openClinicalTab(item.id)}>
                  {item.label}
                </button>
              ))}
            </nav>
          )}
          {clinicalAccessStatus === 'ready' && showConsultationWorkspace && (
            <ClinicalConsultationWorkspace
              patient={selected}
              profile={clinicalProfile}
              profileStatus={profileStatus}
              appointments={selectedAppointments}
              timeline={selectedTimeline}
              encounter={encounter}
              encounterLinks={encounterLinks}
              encounterDocuments={encounterDocuments}
              ownerId={ownerId}
              canPrescribe={canIssueClinicalPrescription(role, { clinicalAccess })}
              onExit={() => {
                setConsultationWorkspace(false)
                if (location.search) navigate(location.pathname, { replace:true })
              }}
              onAutosaveState={autosaveEncounter}
              onApplyProtocol={(version, destination) => {
                setProtocolApplication({ id:uid(), destination, version })
              }}
              onFinish={async () => {
                const finalized = await finalizeClinicalEncounter(encounter.id)
                setEncounter(finalized)
                setEncounterStatus('ready')
                return finalized
              }}
              onOpenTab={tabId => {
                if (tabId === 'documents') {
                  navigateModule('documents')
                  return
                }
                setConsultationWorkspace(false)
                setTab(tabId)
                if (location.search) navigate(location.pathname, { replace:true })
              }}
              renderTool={renderConsultationTool}
              renderHistory={() => <div className="clinical-history-items">{selectedTimeline.slice(0, 5).map(item => <div key={item.id || `${item.date}-${item.label}`}><strong>{item.label}</strong><small>{item.date || 'Sem data'}</small></div>)}</div>}
            />
          )}
          {clinicalAccessStatus === 'ready' && !showConsultationWorkspace && (
            <>
              <div className="clinical-tab-content">
                {tab === 'overview' && <ClinicalPatientSummary profile={clinicalProfile} profileStatus={profileStatus} patientIndex={selectedIndex} timeline={selectedTimeline} workspaceLoading={workspaceStatus === 'loading'} unavailableSources={workspaceSources.unavailableSources} onOpenTab={setTab} onRefresh={loadWorkspaceIndex} />}
                {tab === 'record' && <MedicalRecord patientId={selected.id} userId={ownerId} actorId={user?.id} author={author} />}
                {tab === 'timeline' && <ClinicalPatientTimeline timeline={selectedTimeline} unavailableSources={workspaceSources.unavailableSources} loading={workspaceStatus === 'loading'} onRefresh={loadWorkspaceIndex} />}
                {tab === 'summary' && profileStatus === 'loading' && <div className="clinical-loading">Carregando anamnese…</div>}
                {tab === 'summary' && profileStatus === 'error' && <div className="clinical-empty-panel">Anamnese indisponível no momento.</div>}
                {tab === 'summary' && profileStatus === 'ready' && (
                  <ClinicalAnamnesis
                    patientId={selected.id}
                    ownerId={ownerId}
                    author={author}
                    legacyProfile={clinicalProfile}
                    initialDraft={anamnesisDraft}
                    onDraftConsumed={() => setAnamnesisDraft(null)}
                  />
                )}
                {tab === 'intake' && (
                  <ClinicalIntake
                    patient={selected}
                    ownerId={ownerId}
                    onUseDraft={draft => {
                      setAnamnesisDraft(draft)
                      setTab('summary')
                    }}
                  />
                )}
                {tab === 'prescriptions' && (
                  <ClinicalDocuments
                    key={selected.id}
                    patient={selected}
                    ownerId={ownerId}
                    viewerId={user?.id}
                    author={author}
                    profile={secureProfile}
                    profileLoading={secureProfileStatus === 'loading' || secureProfileStatus === 'syncing' || Boolean(identitySyncError)}
                    clinicName={clinicName}
                    canPrescribe={canIssueClinicalPrescription(role, { clinicalAccess })}
                    initialDocumentType={documentDraftType}
                    onInitialDocumentTypeConsumed={() => setDocumentDraftType('')}
                    initialProtocolApplication={protocolApplication?.destination === 'exams' || protocolApplication?.destination === 'prescription' ? protocolApplication : null}
                    onProtocolApplicationConsumed={() => setProtocolApplication(null)}
                    onDocumentCreated={loadWorkspaceIndex}
                    onOpenSignatureCenter={goToSignatureCenter}
                  />
                )}
                {tab === 'files' && <ClinicalAssets patient={selected} ownerId={ownerId} viewerId={user?.id} initialAction={assetDraftAction} onInitialActionConsumed={() => setAssetDraftAction('')} onAssetsChanged={loadWorkspaceIndex} assetSignatures={assetSignatureByAssetId} onOpenSignatureCenter={goToSignatureCenter} />}
                {tab === 'treatment' && <ClinicalTreatmentPlan patient={selected} ownerId={ownerId} data={data} setData={setData} initialProtocolApplication={protocolApplication?.destination === 'treatment' ? protocolApplication : null} onProtocolApplicationConsumed={() => setProtocolApplication(null)} />}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function shiftClinicalDate(date, amount) {
  const shifted = new Date(`${date}T12:00:00`)
  shifted.setDate(shifted.getDate() + amount)
  return shifted.toISOString().slice(0, 10)
}

function startOfClinicalWeek(date) {
  const current = new Date(`${date}T12:00:00`)
  const day = current.getDay() || 7
  current.setDate(current.getDate() - day + 1)
  return current.toISOString().slice(0, 10)
}

function clinicalDayShortLabel(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR', { weekday:'short', day:'2-digit', month:'2-digit' })
}

function DayAgenda({ date, schedule, data, patients, loading, onDateChange, onAppointment, onPatient }) {
  const [view, setView] = useState('day')
  const [typeFilter, setTypeFilter] = useState('all')
  const dateLabel = new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'long' })
  const filteredSchedule = schedule.filter(item => typeFilter === 'all' || item.kind === typeFilter)
  const weekStart = startOfClinicalWeek(date)
  const weekDays = Array.from({ length:7 }, (_, index) => shiftClinicalDate(weekStart, index))
  const weekSchedules = weekDays.map(day => ({ date:day, schedule:buildClinicalDaySchedule(data, day).filter(item => typeFilter === 'all' || item.kind === typeFilter) }))
  const todayDate = today()
  const totalWeekAppointments = weekSchedules.reduce((total, item) => total + item.schedule.length, 0)

  return (
    <section className="clinical-day" data-testid="clinical-day-agenda">
      <header className="clinical-day__header">
        <div><span>Agenda clínica</span><h2>{view === 'day' ? dateLabel : `Semana de ${clinicalDayShortLabel(weekStart)}`}</h2></div>
        <div className="clinical-day__controls">
          <div className="clinical-day__navigation" aria-label="Navegação da agenda">
            <button type="button" aria-label="Dia anterior" onClick={() => onDateChange(shiftClinicalDate(date, view === 'week' ? -7 : -1))}>←</button>
            <button type="button" className="is-today" onClick={() => onDateChange(todayDate)}>Hoje</button>
            <button type="button" aria-label="Próximo dia" onClick={() => onDateChange(shiftClinicalDate(date, view === 'week' ? 7 : 1))}>→</button>
          </div>
          <div className="clinical-day__views" role="tablist" aria-label="Visualização da agenda">
            <button type="button" role="tab" aria-selected={view === 'day'} className={view === 'day' ? 'is-active' : ''} onClick={() => setView('day')}>Dia</button>
            <button type="button" role="tab" aria-selected={view === 'week'} className={view === 'week' ? 'is-active' : ''} onClick={() => setView('week')}>Semana</button>
          </div>
          <div className="clinical-day__summary"><strong>{view === 'day' ? filteredSchedule.length : totalWeekAppointments}</strong><span>na agenda</span></div>
        </div>
      </header>

      <div className="clinical-agenda-filters" aria-label="Filtros da agenda">
        <span>Mostrar</span>
        {[['all', 'Todos'], ['consultation', 'Consultas'], ['surgery', 'Cirurgias']].map(([value, label]) => <button key={value} type="button" className={typeFilter === value ? 'is-active' : ''} onClick={() => setTypeFilter(value)}>{label}</button>)}
      </div>

      {view === 'day' && filteredSchedule.length > 0 ? (
        <div className="clinical-agenda-list">
          {filteredSchedule.map((item, index) => (
            <button key={item.id} type="button" onClick={() => onAppointment(item)} className="clinical-agenda-row">
              <span className="clinical-agenda-row__time">{item.time || '—'}</span>
              <span className={`clinical-agenda-row__marker is-${item.kind}`} />
              <span className="clinical-agenda-row__body"><strong>{item.patientName}</strong><small>{item.label} · {item.durationMinutes} min · {item.status}</small></span>
              <span className="clinical-agenda-row__position">{String(index + 1).padStart(2, '0')}</span>
              <span className="clinical-agenda-row__action">Abrir ficha →</span>
            </button>
          ))}
        </div>
      ) : view === 'week' ? (
        <div className="clinical-week-agenda" role="grid" aria-label="Agenda semanal">
          {weekSchedules.map(({ date:day, schedule:items }) => <div className={`clinical-week-day${day === todayDate ? ' is-today' : ''}`} role="gridcell" key={day}>
            <header><span>{clinicalDayShortLabel(day)}</span><strong>{items.length}</strong></header>
            <div>{items.length > 0 ? items.map(item => <button key={item.id} type="button" onClick={() => onAppointment(item)} className={`clinical-week-event is-${item.kind}`}><strong>{item.time || '—'}</strong><span>{item.patientName}</span><small>{item.label}</small></button>) : <span className="clinical-week-empty">Livre</span>}</div>
          </div>)}
        </div>
      ) : (
        <div className="clinical-agenda-empty">
          <div className="clinical-agenda-empty__icon"><ClinicalIcon name="check-circle" size={22} /></div>
          <div><strong>Nenhum atendimento nesta visualização</strong><span>Use a busca acima ou abra um dos pacientes recentes.</span></div>
        </div>
      )}

      {filteredSchedule.length === 0 && view === 'day' && !loading && patients.length > 0 && (
        <div className="clinical-recent-patients">
          <div className="clinical-section-label">Pacientes disponíveis</div>
          <div>
            {patients.slice(0, 6).map(patient => (
              <button key={patient.id} type="button" onClick={() => onPatient(patient)}>
                <PatientAvatar patient={patient} small />
                <span><strong>{patient.full_name}</strong><small>{patient.phone || 'Sem telefone'}</small></span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function PatientAvatar({ patient, small = false }) {
  return <span className={`clinical-avatar${small ? ' is-small' : ''}`} aria-hidden="true">{patientInitials(patient?.full_name)}</span>
}

function normalizeWhatsappPhone(value) {
  const digits = String(value || '').replace(/\D/g, '')
  if (!digits) return ''
  return digits.startsWith('55') ? digits : `55${digits}`
}

function PatientHeader({ patient, profile, profileStatus, appointments, clinicName, onOpenTab, onStartConsultation, onStartPrescription }) {
  const age = patientAge(patient.date_of_birth)
  const alertItems = [
    profile?.allergies ? { label:`Alergias: ${profile.allergies}`, tone:'danger' } : null,
    profile?.current_medications ? { label:`Em uso: ${profile.current_medications}`, tone:'warn' } : null,
  ].filter(Boolean)
  return (
    <header className="clinical-patient-header">
      <PatientAvatar patient={patient} />
      <div className="clinical-patient-header__identity">
        <div><h2>{patient.full_name}</h2><span>Paciente ativo</span></div>
        <p>{buildClinicalPatientIdentity({ ...patient, date_of_birth:patient.date_of_birth ? `${formatDateBR(patient.date_of_birth)}${age !== null ? ` · ${age} anos` : ''}` : '' }).map(item => <span key={item}>{item}</span>)}</p>
      </div>
      <div className="clinical-patient-header__alerts">
        {profileStatus === 'loading' && <span className="is-muted">Verificando alertas…</span>}
        {profileStatus === 'error' && <span className="is-warn">Alertas indisponíveis</span>}
        {profileStatus === 'ready' && alertItems.length === 0 && <span className="is-ok">Sem alertas registrados</span>}
        {profileStatus === 'ready' && alertItems.map(item => <span key={item.label} className={`is-${item.tone}`} title={item.label}>{item.label}</span>)}
      </div>
      <div className="clinical-patient-header__actions" aria-label="Ações rápidas do paciente">
        <button type="button" className="is-primary" onClick={onStartConsultation}>Iniciar atendimento</button>
        <button type="button" onClick={() => onOpenTab('record')}>+ Evolução</button>
        <button type="button" className="is-primary" onClick={onStartPrescription}>Prescrever</button>
        <button
          type="button"
          className="is-whatsapp"
          disabled={!normalizeWhatsappPhone(patient.phone)}
          title={patient.phone ? 'Abrir conversa no WhatsApp' : 'Paciente sem telefone cadastrado'}
          onClick={() => {
            const phone = normalizeWhatsappPhone(patient.phone)
            if (!phone) return
            const message = `Olá, ${String(patient.full_name || '').split(' ')[0]}. Tudo bem? Aqui é da ${clinicName || 'clínica'}. Como podemos ajudar?`
            window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
          }}
        ><WhatsAppGlyph size={13} /> WhatsApp</button>
      </div>
      <div className="clinical-patient-header__today"><span>Hoje</span><strong>{appointments[0]?.time || 'Sem horário'}</strong><small>{appointments[0]?.label || 'Ficha avulsa'}</small></div>
    </header>
  )
}

function ClinicalOpenError({ onRetry }) {
  return (
    <div className="clinical-empty-panel">
      <p>Os dados clínicos não foram abertos porque a auditoria não pôde ser confirmada.</p>
      <Btn variant="ghost" onClick={onRetry}>Tentar novamente</Btn>
    </div>
  )
}
