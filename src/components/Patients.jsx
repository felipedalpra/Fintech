import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { C, base } from '../theme.js'
import { fmt, formatDateBR, today } from '../utils.js'
import { Card, Btn, FInput, Modal, ConfirmModal, Badge, Pager } from './UI.jsx'
import { paginate } from '../lib/listPagination.js'
import { WhatsAppChat } from './WhatsAppChat.jsx'
import { BudgetDocuments } from './BudgetDocuments.jsx'
import { FilterBar } from './FilterBar.jsx'
import { ListExportButton } from './ListExportButton.jsx'
import { PatientOriginCard, PatientOriginFields } from './PatientOrigin.jsx'
import { savePersonOrigin } from '../lib/patientOriginStore.js'
import { EMPTY_ORIGIN, hasOriginAnswer } from '../lib/patientOrigin.js'
import { supabase } from '../lib/supabase.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { initials, avatarColor } from '../lib/avatar.js'
import { uploadPatientPhoto, signedPatientPhotoUrl, removePatientPhoto } from '../lib/patientPhoto.js'
import { buildPatientSaveRpcArgs, confirmedPatientSave } from '../lib/patientPersistence.js'
import { AutoGrowTextarea } from './AutoGrowTextarea.jsx'
import { FIELD_STANDARDS, validateContactIdentity, isValidPhone } from '../lib/formFieldStandards.js'
import { procedureDisplayName } from '../lib/customProcedure.js'
import { confirmedReceiptMatches } from '../lib/revenueReceiptMatch.js'
import { surgeryMoney } from '../lib/surgeryRevenueSettlement.js'
import { RevenueSurgerySettlement } from './RevenueSurgerySettlement.jsx'
import { SurgeryRegistrationHelp } from './SurgeryRegistrationHelp.jsx'
import { buildPatientLinkedRevenues, buildPatientReceivables } from '../lib/patientReceivables.js'
import { applyReceivableSettlement } from '../lib/receivablePaymentSettlement.js'
import { paymentScheduleFlow } from '../lib/paymentScheduleFlow.js'
import { PAYMENT_METHODS } from '../lib/paymentMethods.js'

const SEX_OPTIONS = [
  { v: '', l: 'Não informado' },
  { v: 'F', l: 'Feminino' },
  { v: 'M', l: 'Masculino' },
  { v: 'outro', l: 'Outro' },
]

const CIVIL_STATUS_OPTIONS = [
  { v: '', l: 'Não informado' },
  { v: 'solteiro', l: 'Solteiro(a)' },
  { v: 'casado', l: 'Casado(a)' },
  { v: 'divorciado', l: 'Divorciado(a)' },
  { v: 'viuvo', l: 'Viúvo(a)' },
  { v: 'uniao_estavel', l: 'União estável' },
]

const DRAWER_TAB_LABELS = { resumo:'Resumo', pessoal:'Dados', anamnese:'Anamnese', financeiro:'Financeiro', whatsapp:'WhatsApp' }

const emptyForm = {
  full_name: '',
  cpf: '',
  date_of_birth: '',
  sex: '',
  civil_status: '',
  profession: '',
  phone: '',
  email: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  address_street: '',
  address_number: '',
  address_complement: '',
  address_district: '',
  address_city: '',
  address_state: '',
  address_zip: '',
  start_date: today(),
  chief_complaint: '',
  hda: '',
  previous_surgeries: '',
  hospitalizations: '',
  chronic_diseases: '',
  allergies: '',
  current_medications: '',
  smoking: '',
  alcohol: '',
  physical_activity: '',
  family_history: '',
  gynecological_history: '',
  clinical_notes: '',
  consent_signed: false,
  consent_date: '',
}

export function Patients({ data, setData, saveDataNow }) {
  const receiptMatches = useMemo(() => confirmedReceiptMatches(data || {}), [data])
  const { user } = useAuth()
  const { ownerId, clinicalAccess, canSettleRevenues, role } = useUserRole()
  const effectiveUserId = ownerId || user?.id
  const isMobile = typeof window !== 'undefined' ? window.innerWidth < 900 : false

  const [patients, setPatients] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ativos') // 'ativos' | 'arquivados' | 'todos'
  const [consentFilter, setConsentFilter] = useState('todos') // 'todos' | 'assinado' | 'pendente'
  const [sortBy, setSortBy] = useState('nome')                // 'nome' | 'recentes'
  const [page, setPage] = useState(1)
  const listTop = useRef(null)
  // Outra busca ou ordem é outra lista: volta ao começo dela.
  useEffect(() => { setPage(1) }, [search, statusFilter, consentFilter, sortBy])

  const [selected, setSelected] = useState(null)
  const [drawerTab, setDrawerTab] = useState('dados')

  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [newOrigin, setNewOrigin] = useState(EMPTY_ORIGIN)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [confirmArchiveId, setConfirmArchiveId] = useState(null)

  useEffect(() => {
    if (!effectiveUserId) return
    load()
  }, [effectiveUserId, clinicalAccess])

  // Deep link vindo de um alerta (sino/Dashboard): ?patient=<id>&tab=financeiro abre direto
  // a ficha certa na aba certa, em vez de só cair na lista.
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    if (loading) return
    const patientId = searchParams.get('patient')
    if (!patientId) return
    const match = patients.find(p => p.id === patientId)
    if (!match) return
    setSelected(match)
    setDrawerTab(searchParams.get('tab') || 'resumo')
    setSearchParams({}, { replace:true })
  }, [loading, patients, searchParams])

  async function load() {
    setLoading(true)
    setLoadError('')
    const [patientsResult, profileResult] = await Promise.all([
      supabase.from('patients').select('*').eq('user_id', effectiveUserId).order('full_name'),
      clinicalAccess
        ? supabase.from('patient_clinical_profiles').select('*').eq('user_id', effectiveUserId)
        : Promise.resolve({ data:[] }),
    ])
    if (patientsResult.error) {
      setPatients([])
      setLoadError('Não foi possível confirmar o cadastro dos pacientes. Nenhuma edição foi liberada para evitar perda de dados.')
      setLoading(false)
      return
    }
    if (clinicalAccess && profileResult.error) {
      setPatients([])
      setLoadError('Não foi possível confirmar os dados clínicos. A edição foi bloqueada para impedir que uma falha de leitura substitua informações existentes.')
      setLoading(false)
      return
    }
    const rows = patientsResult.data || []
    const profiles = new Map((profileResult.data || []).map(profile => [profile.patient_id, profile]))
    setPatients(rows.map(patient => ({ ...patient, ...(profiles.get(patient.id) || {}) })))
    setLoading(false)
  }

  function openAdd() {
    setForm(emptyForm)
    setNewOrigin(EMPTY_ORIGIN)
    setSaveError('')
    setEditingId(null)
    setShowForm(true)
  }

  function openEdit(p) {
    setSaveError('')
    setForm({
      full_name: p.full_name || '',
      cpf: p.cpf || '',
      date_of_birth: p.date_of_birth || '',
      sex: p.sex || '',
      civil_status: p.civil_status || '',
      profession: p.profession || '',
      phone: p.phone || '',
      email: p.email || '',
      emergency_contact_name: p.emergency_contact_name || '',
      emergency_contact_phone: p.emergency_contact_phone || '',
      address_street: p.address_street || '',
      address_number: p.address_number || '',
      address_complement: p.address_complement || '',
      address_district: p.address_district || '',
      address_city: p.address_city || '',
      address_state: p.address_state || '',
      address_zip: p.address_zip || '',
      start_date: p.start_date || today(),
      chief_complaint: p.chief_complaint || '',
      hda: p.hda || '',
      previous_surgeries: p.previous_surgeries || '',
      hospitalizations: p.hospitalizations || '',
      chronic_diseases: p.chronic_diseases || '',
      allergies: p.allergies || '',
      current_medications: p.current_medications || '',
      smoking: p.smoking || '',
      alcohol: p.alcohol || '',
      physical_activity: p.physical_activity || '',
      family_history: p.family_history || '',
      gynecological_history: p.gynecological_history || '',
      clinical_notes: p.clinical_notes || '',
      consent_signed: p.consent_signed || false,
      consent_date: p.consent_date || '',
    })
    setEditingId(p.id)
    setShowForm(true)
  }

  async function save() {
    if (!form.full_name.trim()) return
    const identityError = validateContactIdentity(form)
      || (form.emergency_contact_phone && !isValidPhone(form.emergency_contact_phone) ? 'Informe o telefone de emergência com DDD.' : '')
    if (identityError) { setSaveError(identityError); return }
    setSaving(true)
    setSaveError('')
    let savedPatient
    try {
      const args = buildPatientSaveRpcArgs({ patientId:editingId, form, includeClinical:clinicalAccess })
      const { data:saved, error:saveFailure } = await supabase.rpc('save_patient_with_clinical_profile', args)
      if (saveFailure) throw saveFailure
      savedPatient = confirmedPatientSave(saved, args)
    } catch (caught) {
      setSaveError(caught.message || 'Não foi possível confirmar o salvamento integral do paciente.')
      setSaving(false)
      return
    }
    setPatients(current => editingId
      ? current.map(patient => patient.id === savedPatient.id ? savedPatient : patient)
      : [...current, savedPatient].sort((a, b) => a.full_name.localeCompare(b.full_name)))
    if (selected?.id === savedPatient.id) setSelected(savedPatient)
    // O cadastro já está confirmado: se só a origem falhar, avisa e não pede para salvar de novo.
    if (!editingId && hasOriginAnswer(newOrigin)) {
      const { error } = await savePersonOrigin({ patientId:savedPatient.id }, newOrigin)
      if (error) setSaveError('O paciente foi salvo, mas a origem não foi gravada. Abra a ficha do paciente, aba Dados, para registrar.')
    }
    setSaving(false)
    setShowForm(false)
  }

  async function archivePatient(id) {
    setSaveError('')
    const { data:saved, error } = await supabase.from('patients')
      .update({ active:false })
      .eq('id', id)
      .eq('user_id', effectiveUserId)
      .select('id,active')
      .single()
    if (error || saved?.id !== id || saved.active !== false) {
      setSaveError('O paciente NÃO foi arquivado. O banco não confirmou a alteração; tente novamente.')
      return
    }
    // Mantém no estado como arquivado (não remove), para a visão Arquivados/Todos poder mostrar.
    setPatients(ps => ps.map(p => p.id === id ? { ...p, active: false } : p))
    if (selected?.id === id) setSelected(null)
  }

  async function reactivatePatient(id) {
    setSaveError('')
    const { data:saved, error } = await supabase.from('patients')
      .update({ active:true })
      .eq('id', id)
      .eq('user_id', effectiveUserId)
      .select('id,active')
      .single()
    if (error || saved?.id !== id || saved.active !== true) {
      setSaveError('O paciente NÃO foi reativado. O banco não confirmou a alteração; tente novamente.')
      return
    }
    setPatients(ps => ps.map(p => p.id === id ? { ...p, active: true } : p))
  }

  const q = search.toLowerCase().trim()
  const qDigits = search.replace(/\D/g, '')
  const filtered = patients
    .filter(p => {
      if (statusFilter === 'ativos' && p.active === false) return false
      if (statusFilter === 'arquivados' && p.active !== false) return false
      if (consentFilter === 'assinado' && !p.consent_signed) return false
      if (consentFilter === 'pendente' && p.consent_signed) return false
      if (q) {
        const byName = (p.full_name || '').toLowerCase().includes(q)
        const byCpf = qDigits && (p.cpf || '').replace(/\D/g, '').includes(qDigits)
        const byPhone = qDigits && (p.phone || '').replace(/\D/g, '').includes(qDigits)
        if (!byName && !byCpf && !byPhone) return false
      }
      return true
    })
    .sort((a, b) => sortBy === 'recentes'
      ? new Date(b.created_at || 0) - new Date(a.created_at || 0)
      : (a.full_name || '').localeCompare(b.full_name || ''))

  // Busca, filtros e ordem valem para todos os pacientes; só o resultado é dividido em páginas.
  const pageView = paginate(filtered, page)
  const goToPage = next => {
    setPage(next)
    listTop.current?.scrollIntoView({ block:'start' })
  }

  const exportExcel = async () => {
    const { exportPatientList } = await import('../lib/patientListExport.js')
    exportPatientList(filtered, { date:today(), sexOptions:SEX_OPTIONS, civilOptions:CIVIL_STATUS_OPTIONS, includeConsent:clinicalAccess })
  }

  const clearFilters = () => { setSearch(''); setStatusFilter('ativos'); setConsentFilter('todos'); setSortBy('nome') }

  // Financeiro tab: filter surgeries and consultations linked to selected patient
  const patientSurgeries = selected
    ? (data?.surgeries || []).filter(s => s.patientId === selected.id || s.patient_id === selected.id)
    : []
  const patientConsultations = selected
    ? (data?.consultations || []).filter(c => c.patientId === selected.id || c.patient_id === selected.id)
    : []
  const totalFinanceiro = [...patientSurgeries, ...patientConsultations].reduce(
    (sum, r) => sum + (r.totalValue || r.value || 0), 0
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Toolbar (filtros padrão) */}
      <FilterBar
        isMobile={isMobile}
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Buscar por nome, CPF ou telefone…"
        selects={[
          { label: 'Status', value: statusFilter, onChange: setStatusFilter, options: [
            { v: 'ativos', l: 'Ativos' }, { v: 'arquivados', l: 'Arquivados' }, { v: 'todos', l: 'Todos' },
          ] },
          ...(clinicalAccess ? [{ label: 'TCLE', value: consentFilter, onChange: setConsentFilter, options: [
            { v: 'todos', l: 'Todos' }, { v: 'assinado', l: 'Assinado' }, { v: 'pendente', l: 'Pendente' },
          ] }] : []),
          { label: 'Ordenar', value: sortBy, onChange: setSortBy, options: [
            { v: 'nome', l: 'Nome (A→Z)' }, { v: 'recentes', l: 'Mais recentes' },
          ] },
        ]}
        count={filtered.length}
        countLabel="paciente"
        onClear={clearFilters}
        right={<>
          <ListExportButton onExport={exportExcel} disabled={loading || Boolean(loadError) || filtered.length === 0} />
          <Btn onClick={openAdd} disabled={loading || Boolean(loadError)}>+ Novo paciente</Btn>
        </>}
      />

      {loadError && (
        <div role="alert" style={{ padding:'13px 15px', borderRadius:10, border:`1px solid ${C.red}55`, background:C.red + '0D', color:C.textSub, fontSize:12, lineHeight:1.6 }}>
          {loadError}
          <Btn variant="ghost" onClick={load} style={{ marginLeft:10 }}>Tentar novamente</Btn>
        </div>
      )}
      {saveError && !showForm && (
        <div role="alert" style={{ padding:'13px 15px', borderRadius:10, border:`1px solid ${C.red}55`, background:C.red + '0D', color:C.textSub, fontSize:12 }}>
          {saveError}
        </div>
      )}

      {/* Lista */}
      <div ref={listTop} style={{ scrollMarginTop:90, marginBottom:-20 }} />
      {loading ? (
        <div style={{ color: C.textDim, fontSize: 13, textAlign: 'center', padding: 32 }}>Carregando…</div>
      ) : !loadError && isMobile ? (
        // No celular, tabela de 5-6 colunas vira rolagem horizontal ilegível.
        // Cada paciente vira um cartão, igual a referência pedida pelo Felipe.
        filtered.length === 0 ? (
          <Card style={{ padding: 40, textAlign: 'center', color: C.textDim, fontSize: 13 }}>
            {search ? 'Nenhum paciente encontrado.' : 'Nenhum paciente cadastrado ainda.'}
          </Card>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {pageView.rows.map(p => (
              <Card key={p.id} onClick={() => { setSelected(p); setDrawerTab('resumo') }}
                style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, cursor: 'pointer', background: selected?.id === p.id ? C.accent + '10' : C.card }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 800, color: '#fff', background: avatarColor(p.full_name || p.id), flexShrink: 0 }}>{initials(p.full_name)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: C.text, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.full_name}</div>
                    <div style={{ fontSize: 12, color: C.textSub, marginTop: 1 }}>{p.phone || 'Sem telefone'}</div>
                  </div>
                  {clinicalAccess && (p.consent_signed
                    ? <Badge color={C.green} small>Assinado</Badge>
                    : <Badge color={C.yellow} small>Pendente</Badge>)}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: C.textSub, paddingTop: 10, borderTop: `1px solid ${C.border}` }}>
                  <span>{p.cpf || 'CPF não informado'}</span>
                  <span>{p.start_date ? formatDateBR(p.start_date) : '—'}</span>
                </div>
                <div style={{ display: 'flex', gap: 8 }} onClick={e => e.stopPropagation()}>
                  <Btn variant="ghost" onClick={() => openEdit(p)} style={{ flex: 1, minHeight: 38 }}>Editar</Btn>
                  {p.active === false
                    ? <Btn variant="ghost" onClick={() => reactivatePatient(p.id)} style={{ flex: 1, minHeight: 38 }}>Reativar</Btn>
                    : <Btn variant="danger" onClick={() => setConfirmArchiveId(p.id)} style={{ flex: 1, minHeight: 38 }}>Arquivar</Btn>}
                </div>
              </Card>
            ))}
            <Pager view={pageView} onPage={goToPage} label="pacientes" testId="patients-pager" />
          </div>
        )
      ) : !loadError && (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: `1px solid ${C.border}` }}>
                  {['Nome', 'CPF', 'Telefone', 'Início', ...(clinicalAccess ? ['TCLE'] : []), ''].map(h => (
                    <th key={h} style={{ padding: '14px 18px', textAlign: 'left', fontSize: 11, color: C.textSub, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={clinicalAccess ? 6 : 5} style={{ padding: 40, textAlign: 'center', color: C.textDim, fontSize: 13 }}>
                      {search ? 'Nenhum paciente encontrado.' : 'Nenhum paciente cadastrado ainda.'}
                    </td>
                  </tr>
                )}
                {pageView.rows.map(p => (
                  <tr
                    key={p.id}
                    style={{
                      borderBottom: `1px solid ${C.border}`,
                      cursor: 'pointer',
                      background: selected?.id === p.id ? C.accent + '10' : 'transparent',
                    }}
                    onClick={() => { setSelected(p); setDrawerTab('resumo') }}
                  >
                    <td style={{ padding: '13px 18px', color: C.text, fontWeight: 600 }}>{p.full_name}</td>
                    <td style={{ padding: '13px 18px', color: C.textSub, fontSize: 13 }}>{p.cpf || '—'}</td>
                    <td style={{ padding: '13px 18px', color: C.textSub, fontSize: 13 }}>{p.phone || '—'}</td>
                    <td style={{ padding: '13px 18px', color: C.textSub, fontSize: 13 }}>{p.start_date ? formatDateBR(p.start_date) : '—'}</td>
                    {clinicalAccess && <td style={{ padding: '13px 18px' }}>
                      {p.consent_signed
                        ? <Badge color={C.green} small>Assinado</Badge>
                        : <Badge color={C.yellow} small>Pendente</Badge>}
                    </td>}
                    <td style={{ padding: '13px 18px' }}>
                      <div style={{ display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>
                        <Btn variant="ghost" onClick={() => openEdit(p)} style={{ padding: '5px 10px', fontSize: 11 }}>Editar</Btn>
                        {p.active === false
                          ? <Btn variant="ghost" onClick={() => reactivatePatient(p.id)} style={{ padding: '5px 10px', fontSize: 11 }}>Reativar</Btn>
                          : <Btn variant="danger" onClick={() => setConfirmArchiveId(p.id)} style={{ padding: '5px 10px', fontSize: 11 }}>Arquivar</Btn>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pageView.needed && <div style={{ padding:'0 18px 16px' }}><Pager view={pageView} onPage={goToPage} label="pacientes" testId="patients-pager" /></div>}
        </Card>
      )}

      {/* Drawer lateral */}
      {selected && (
        <Drawer
          patient={selected}
          tab={drawerTab}
          onTabChange={setDrawerTab}
          onClose={() => setSelected(null)}
          onEdit={() => openEdit(selected)}
          userId={effectiveUserId}
          surgeries={patientSurgeries}
          consultations={patientConsultations}
          procedures={data?.procedures || []}
          extraRevenues={data?.extraRevenues || []}
          receiptMatches={receiptMatches}
          chartAccounts={data?.chartAccounts || []}
          totalFinanceiro={totalFinanceiro}
          clinicalAccess={clinicalAccess}
          canArchiveBudgetDocuments={role === 'admin' || role === 'gestao'}
          setData={setData}
          saveDataNow={saveDataNow}
          canLinkRevenues={role === 'admin' || role === 'gestao'}
          canSettleRevenues={canSettleRevenues}
          canSettlePayments={['admin', 'gestao', 'equipe', 'financeiro'].includes(role)}
        />
      )}

      {/* Form modal */}
      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={editingId ? 'Editar paciente' : 'Novo paciente'}
        width={720}
        expandable
      >
        <PatientForm
          form={form}
          setForm={setForm}
          onSave={save}
          onCancel={() => setShowForm(false)}
          saving={saving}
          clinicalAccess={clinicalAccess}
          error={saveError}
          editingId={editingId}
          newOrigin={newOrigin}
          setNewOrigin={setNewOrigin}
        />
      </Modal>

      <ConfirmModal
        open={!!confirmArchiveId}
        onClose={() => setConfirmArchiveId(null)}
        onConfirm={() => archivePatient(confirmArchiveId)}
        title="Arquivar paciente?"
        message="O paciente será removido da lista ativa. O prontuário e o histórico financeiro são preservados."
        confirmLabel="Arquivar"
      />
    </div>
  )
}

// Avatar do paciente com foto (privada, via URL assinada) + upload/trocar/remover. Cai pras
// iniciais quando não há foto. Estilos lidos de C dentro do componente (regra de dark mode).
function PatientPhoto({ patient, ownerId }) {
  const [path, setPath] = useState(patient.photo_path || null)
  const [url, setUrl] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const fileRef = useRef(null)

  useEffect(() => { setPath(patient.photo_path || null) }, [patient.id, patient.photo_path])
  useEffect(() => {
    let active = true
    setUrl(null) // some com a foto anterior na hora (não pisca a do paciente/foto antiga)
    if (!path) return undefined
    signedPatientPhotoUrl(path).then(u => { if (active) setUrl(u) }).catch(() => {})
    return () => { active = false }
  }, [path])

  async function onPick(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true); setErr('')
    const res = await uploadPatientPhoto(file, ownerId, patient.id)
    setBusy(false)
    if (res.error) { setErr(res.error); return }
    setPath(res.path)
    // reflete no objeto em memória para quem reusa `patient`
    patient.photo_path = res.path
  }
  async function onRemove() {
    setBusy(true); setErr('')
    const res = await removePatientPhoto(patient.id, path)
    setBusy(false)
    if (res.error) { setErr(res.error); return }
    setPath(null); patient.photo_path = null
  }

  const size = 56
  const link = { background: 'none', border: 'none', padding: 0, fontSize: 11.5, fontWeight: 700, color: C.accent, cursor: busy ? 'default' : 'pointer', fontFamily: 'inherit' }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flexShrink: 0 }}>
      {url
        ? <img src={url} alt={patient.full_name} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', border: `2px solid ${C.borderBright}` }} />
        : <div style={{ width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 20, fontWeight: 800, color: '#fff', background: avatarColor(patient.full_name || patient.id) }}>{initials(patient.full_name)}</div>}
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} onChange={onPick} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button type="button" style={link} disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? 'Enviando…' : (path ? 'Trocar' : '+ Foto')}</button>
        {path && !busy && <button type="button" style={{ ...link, color: C.textDim }} onClick={onRemove}>Remover</button>}
      </div>
      {err && <span style={{ fontSize: 10, color: C.red || '#D0683A', maxWidth: 110, textAlign: 'center' }}>{err}</span>}
    </div>
  )
}

function Drawer({ patient, tab, onTabChange, onClose, onEdit, userId, surgeries, consultations, procedures, extraRevenues, receiptMatches, chartAccounts, totalFinanceiro, clinicalAccess, canArchiveBudgetDocuments, setData, saveDataNow, canLinkRevenues, canSettleRevenues, canSettlePayments }) {
  const isMobile = typeof window !== 'undefined' ? window.innerWidth < 900 : false
  const drawerTabs = ['resumo', 'pessoal', ...(clinicalAccess ? ['anamnese'] : []), 'financeiro', 'whatsapp']

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{
          position: 'fixed', inset: 0,
          background: 'rgba(0,0,0,0.4)',
          zIndex: 200,
        }}
      />
      {/* Panel */}
      <div style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        width: isMobile ? '100%' : 560,
        background: C.card,
        borderLeft: `1px solid ${C.borderBright}`,
        zIndex: 201,
        display: 'flex',
        flexDirection: 'column',
        overflowY: 'auto',
      }}>
        {/* Header */}
        <div style={{ padding: '20px 24px 0', borderBottom: `1px solid ${C.border}`, flexShrink: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center', minWidth: 0 }}>
              <PatientPhoto patient={patient} ownerId={userId} />
              <div style={{ minWidth: 0 }}>
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: C.text }}>{patient.full_name}</h3>
                {patient.start_date && (
                  <div style={{ fontSize: 12, color: C.textDim, marginTop: 4 }}>
                    Acompanhamento desde {formatDateBR(patient.start_date)}
                  </div>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Btn variant="ghost" onClick={onEdit} style={{ padding: '6px 12px', fontSize: 12 }}>Editar dados</Btn>
              <button
                onClick={onClose}
                style={{ background: C.border, border: 'none', color: C.textSub, width: 32, height: 32, borderRadius: 8, cursor: 'pointer', fontSize: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit' }}
              >×</button>
            </div>
          </div>

          {/* Tabs */}
          <div style={{ display: 'flex', gap: 4 }}>
            {drawerTabs.map(t => (
              <button
                key={t}
                onClick={() => onTabChange(t)}
                style={{
                  background: tab === t ? C.accent + '18' : 'transparent',
                  color: tab === t ? C.accent : C.textSub,
                  border: tab === t ? `1px solid ${C.accent}44` : '1px solid transparent',
                  borderBottom: 'none',
                  borderRadius: '8px 8px 0 0',
                  padding: '8px 16px',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {DRAWER_TAB_LABELS[t]}
              </button>
            ))}
          </div>
        </div>

        {/* Tab content */}
        <div style={{ padding: '20px 24px', flex: 1 }}>
          {tab === 'resumo' && (
            <ResumoTab
              patient={patient}
              userId={userId}
              surgeries={surgeries}
              consultations={consultations}
              procedures={procedures}
              totalFinanceiro={totalFinanceiro}
              clinicalAccess={clinicalAccess}
            />
          )}
          {tab === 'pessoal' && <PessoalTab patient={patient} />}
          {tab === 'anamnese' && clinicalAccess && <AnamneseTab patient={patient} />}
          {tab === 'financeiro' && (
            <FinanceiroTab
              patient={patient}
              ownerId={userId}
              canArchiveBudgetDocuments={canArchiveBudgetDocuments}
              surgeries={surgeries}
              consultations={consultations}
              procedures={procedures}
              extraRevenues={extraRevenues}
              receiptMatches={receiptMatches}
              chartAccounts={chartAccounts}
              total={totalFinanceiro}
              setData={setData}
              saveDataNow={saveDataNow}
              canLinkRevenues={canLinkRevenues}
              canSettleRevenues={canSettleRevenues}
              canSettlePayments={canSettlePayments}
            />
          )}
          {tab === 'whatsapp' && <WhatsAppChat patient={patient} />}
        </div>
      </div>
    </>
  )
}

function Field({ label, value }) {
  if (!value) return null
  return (
    <div>
      <div style={{ fontSize: 11, color: C.textDim, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13, color: C.text }}>{value}</div>
    </div>
  )
}

function TabSection({ title, children }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ fontSize: 10, color: C.textDim, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 10, paddingBottom: 6, borderBottom: `1px solid ${C.border}` }}>{title}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 16px' }}>{children}</div>
    </div>
  )
}

function ResumoTab({ patient, surgeries, consultations, procedures, totalFinanceiro, clinicalAccess }) {
  const sexLabel = { F: 'Feminino', M: 'Masculino', outro: 'Outro' }
  const referenceDate = today()
  const surgeryName = surgery => procedureDisplayName(surgery, procedures, 'Cirurgia')
  const consultationName = consultation => consultation.consultationType || 'Consulta'
  const upcomingSurgeries = surgeries.filter(item => item.date && item.date >= referenceDate)
  const completedSurgeries = surgeries.filter(item => item.date && item.date < referenceDate)
  const upcomingConsultations = consultations.filter(item => item.date && item.date >= referenceDate)
  const completedConsultations = consultations.filter(item => item.date && item.date < referenceDate)

  // Unified timeline
  const timeline = [
    ...surgeries.map(s => ({
      id: s.id, date: s.date, type: 'cirurgia',
      label: s.date >= referenceDate ? 'Próxima cirurgia' : 'Cirurgia realizada', desc: `${surgeryName(s)}${s.startTime ? ` · ${s.startTime}` : ''}`,
      color: C.cyan,
    })),
    ...consultations.map(c => ({
      id: c.id, date: c.date, type: 'consulta',
      label: c.date >= referenceDate ? 'Próxima consulta' : 'Consulta realizada', desc: `${consultationName(c)}${c.startTime ? ` · ${c.startTime}` : ''}`,
      color: C.green,
    })),
  ].filter(e => e.date).sort((a, b) => (b.date || '').localeCompare(a.date || ''))

  const age = patient.date_of_birth
    ? Math.floor((Date.now() - new Date(patient.date_of_birth)) / (365.25 * 24 * 3600 * 1000))
    : null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Quick info card */}
      <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 16px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 16px' }}>
        {age !== null && <Field label="Idade" value={`${age} anos`} />}
        {patient.sex && <Field label="Sexo" value={sexLabel[patient.sex] || patient.sex} />}
        {clinicalAccess && patient.chief_complaint && <Field label="Queixa principal" value={patient.chief_complaint} />}
        {patient.phone && <Field label="Telefone" value={patient.phone} />}
        {clinicalAccess && patient.allergies && <Field label="Alergias" value={patient.allergies} />}
        {clinicalAccess && patient.current_medications && <Field label="Medicamentos" value={patient.current_medications} />}
      </div>

      {/* Stats row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
        {[
          { label: 'Procedimentos', value: surgeries.length + consultations.length, color: C.cyan },
          { label: 'Total', value: fmt(totalFinanceiro), color: C.green },
        ].map(s => (
          <div key={s.label} style={{ background: s.color + '12', border: `1px solid ${s.color}30`, borderRadius: 10, padding: '10px 12px', textAlign: 'center' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: s.color }}>{s.value}</div>
            <div style={{ fontSize: 10, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.08em', marginTop: 2 }}>{s.label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <PatientEventSection title="Próximas cirurgias" items={upcomingSurgeries} color={C.cyan} empty="Nenhuma cirurgia futura cadastrada." renderTitle={surgeryName} renderDetail={item => <SurgeryMoney surgery={item} />} />
        <PatientEventSection title="Cirurgias realizadas" items={completedSurgeries} color={C.cyan} empty="Nenhuma cirurgia realizada cadastrada." renderTitle={surgeryName} renderDetail={item => <SurgeryMoney surgery={item} />} />
        <PatientEventSection title="Próximas consultas" items={upcomingConsultations} color={C.green} empty="Nenhuma consulta futura cadastrada." renderTitle={consultationName} />
        <PatientEventSection title="Consultas realizadas" items={completedConsultations} color={C.green} empty="Nenhuma consulta realizada cadastrada." renderTitle={consultationName} />
      </div>

      {/* TCLE */}
      {clinicalAccess && <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', background: patient.consent_signed ? C.green + '10' : C.yellow + '10', border: `1px solid ${patient.consent_signed ? C.green : C.yellow}33`, borderRadius: 8 }}>
        <div style={{ width: 8, height: 8, borderRadius: '50%', background: patient.consent_signed ? C.green : C.yellow, flexShrink: 0 }} />
        <span style={{ fontSize: 12, color: C.text }}>TCLE — {patient.consent_signed ? `Assinado${patient.consent_date ? ` em ${formatDateBR(patient.consent_date)}` : ''}` : 'Pendente'}</span>
      </div>}

      {/* Timeline */}
      <div>
        <div style={{ fontSize: 10, color: C.textDim, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 12, paddingBottom: 6, borderBottom: `1px solid ${C.border}` }}>Histórico</div>
        {timeline.length === 0 ? (
          <div style={{ color: C.textDim, fontSize: 13, textAlign: 'center', padding: '20px 0' }}>Nenhum registro ainda.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
            {timeline.map((e, i) => (
              <div key={e.id} style={{ display: 'flex', gap: 12, paddingBottom: 14, position: 'relative' }}>
                {/* Line */}
                {i < timeline.length - 1 && (
                  <div style={{ position: 'absolute', left: 11, top: 22, bottom: 0, width: 2, background: C.border }} />
                )}
                {/* Dot */}
                <div style={{ width: 22, height: 22, borderRadius: '50%', background: e.color + '20', border: `2px solid ${e.color}`, flexShrink: 0, marginTop: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <div style={{ width: 7, height: 7, borderRadius: '50%', background: e.color }} />
                </div>
                {/* Content */}
                <div style={{ flex: 1, paddingTop: 1 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 2 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: e.color, background: e.color + '15', borderRadius: 4, padding: '1px 6px' }}>{e.label}</span>
                    <span style={{ fontSize: 12, color: C.textDim }}>{formatDateBR(e.date)}</span>
                  </div>
                  {e.desc && <div style={{ fontSize: 12, color: C.textSub, lineHeight: 1.4, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{e.desc}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// Sempre derivado do cronograma da cirurgia, a mesma conta do Financeiro.
function SurgeryMoney({ surgery }) {
  const { total, paid, open, canceled } = surgeryMoney(surgery)
  if (!(total > 0)) return <div style={{ color: C.yellow, fontSize: 12, marginTop: 4 }}>Valor não informado</div>
  if (canceled) return <div style={{ color: C.textDim, fontSize: 12, marginTop: 4 }}>Valor {fmt(total)}</div>
  return (
    <div data-testid={`surgery-money-${surgery.id}`} style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', fontSize: 12, color: C.textSub, marginTop: 4 }}>
      <span>Valor <strong style={{ color: C.text }}>{fmt(total)}</strong></span>
      <span>Pago <strong style={{ color: C.green }}>{fmt(paid)}</strong></span>
      <span>Falta <strong style={{ color: open > 0 ? C.yellow : C.green }}>{fmt(open)}</strong></span>
    </div>
  )
}

function PatientEventSection({ title, items, color, empty, renderTitle, renderDetail }) {
  const ordered = [...items].sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.startTime || '').localeCompare(String(b.startTime || '')))
  return (
    <div>
      <div style={{ fontSize: 10, color: C.textDim, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 8, paddingBottom: 6, borderBottom: `1px solid ${C.border}` }}>{title}</div>
      {ordered.length === 0 ? (
        <div style={{ color: C.textDim, fontSize: 12, padding: '4px 0' }}>{empty}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {ordered.map(item => (
            <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '9px 10px', background: C.surface, border: `1px solid ${C.border}`, borderLeft: `3px solid ${color}`, borderRadius: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: C.text, fontSize: 13, fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{renderTitle(item)}</div>
                <div style={{ color: C.textDim, fontSize: 11, marginTop: 3 }}>{formatDateBR(item.date)}{item.startTime ? ` · ${item.startTime}` : ''}</div>
                {renderDetail?.(item)}
              </div>
              {item.paymentStatus && <Badge color={item.paymentStatus === 'pago' ? C.green : item.paymentStatus === 'cancelado' ? C.red : C.yellow} small>{item.paymentStatus}</Badge>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function PessoalTab({ patient }) {
  const sexLabel = { F: 'Feminino', M: 'Masculino', outro: 'Outro' }
  const civilLabel = { solteiro: 'Solteiro(a)', casado: 'Casado(a)', divorciado: 'Divorciado(a)', viuvo: 'Viúvo(a)', uniao_estavel: 'União estável' }

  return (
    <div>
      <div style={{ marginBottom:20 }}><PatientOriginCard patientId={patient.id} /></div>
      <TabSection title="Identificação">
        <Field label="Nome completo" value={patient.full_name} />
        <Field label="CPF" value={patient.cpf} />
        <Field label="Data de nascimento" value={patient.date_of_birth ? formatDateBR(patient.date_of_birth) : null} />
        <Field label="Sexo" value={sexLabel[patient.sex] || null} />
        <Field label="Estado civil" value={civilLabel[patient.civil_status] || null} />
        <Field label="Profissão" value={patient.profession} />
        <Field label="Início do acompanhamento" value={patient.start_date ? formatDateBR(patient.start_date) : null} />
      </TabSection>

      <TabSection title="Contato">
        <Field label="Telefone" value={patient.phone} />
        <Field label="E-mail" value={patient.email} />
        <Field label="Contato de emergência" value={patient.emergency_contact_name} />
        <Field label="Telefone emergência" value={patient.emergency_contact_phone} />
      </TabSection>

      {(patient.address_street || patient.address_city) && (
        <TabSection title="Endereço">
          <Field label="Logradouro" value={[patient.address_street, patient.address_number].filter(Boolean).join(', ')} />
          <Field label="Complemento" value={patient.address_complement} />
          <Field label="Bairro" value={patient.address_district} />
          <Field label="Cidade / UF" value={[patient.address_city, patient.address_state].filter(Boolean).join(' — ')} />
          <Field label="CEP" value={patient.address_zip} />
        </TabSection>
      )}
    </div>
  )
}

function AnamneseTab({ patient }) {
  const hasAnamnese = patient.chief_complaint || patient.hda || patient.chronic_diseases || patient.allergies || patient.current_medications || patient.previous_surgeries || patient.hospitalizations || patient.smoking || patient.alcohol || patient.physical_activity || patient.family_history || patient.gynecological_history || patient.clinical_notes

  if (!hasAnamnese) {
    return <div style={{ color: C.textDim, fontSize: 13, textAlign: 'center', padding: '32px 0' }}>Anamnese não preenchida ainda.</div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {patient.chief_complaint && <AnamneseField label="Queixa principal" value={patient.chief_complaint} />}
      {patient.hda && <AnamneseField label="HDA — História da doença atual" value={patient.hda} />}
      {patient.chronic_diseases && <AnamneseField label="Doenças crônicas" value={patient.chronic_diseases} />}
      {patient.allergies && <AnamneseField label="Alergias" value={patient.allergies} />}
      {patient.current_medications && <AnamneseField label="Medicamentos em uso" value={patient.current_medications} />}
      {patient.previous_surgeries && <AnamneseField label="Cirurgias anteriores" value={patient.previous_surgeries} />}
      {patient.hospitalizations && <AnamneseField label="Internações" value={patient.hospitalizations} />}
      {patient.smoking && <AnamneseField label="Tabagismo" value={patient.smoking} />}
      {patient.alcohol && <AnamneseField label="Etilismo" value={patient.alcohol} />}
      {patient.physical_activity && <AnamneseField label="Atividade física" value={patient.physical_activity} />}
      {patient.family_history && <AnamneseField label="Antecedentes familiares" value={patient.family_history} />}
      {patient.gynecological_history && <AnamneseField label="Antecedentes ginecológicos" value={patient.gynecological_history} />}
      {patient.clinical_notes && <AnamneseField label="Observações gerais" value={patient.clinical_notes} />}
    </div>
  )
}

function FinanceiroTab({ patient, ownerId, canArchiveBudgetDocuments, surgeries, consultations, procedures, extraRevenues = [], receiptMatches, chartAccounts = [], total, setData, saveDataNow, canLinkRevenues, canSettleRevenues, canSettlePayments }) {
  const navigate = useNavigate()
  const surgeryName = surgery => procedureDisplayName(surgery, procedures || [], 'Cirurgia')
  const [paymentState, setPaymentState] = useState(null)
  const [paymentError, setPaymentError] = useState('')

  const all = [
    ...surgeries.map(s => ({ ...s, tipo: 'Cirurgia', valor: s.totalValue || 0 })),
    ...consultations.map(c => ({ ...c, tipo: 'Consulta', valor: c.value || 0 })),
  ].sort((a, b) => (b.date || '').localeCompare(a.date || ''))

  const STATUS_COLOR = {
    pago: C.green, pendente: C.yellow, parcelado: C.cyan, cancelado: C.red, glosado: C.red,
  }

  const { lastPayment:lastScheduledPayment, pendingInstallments } = buildPatientReceivables(patient?.id, { surgeries, consultations, procedures: procedures || [] })
  const linked = buildPatientLinkedRevenues(patient?.id, { extraRevenues, surgeries, consultations, receiptMatches })
  const lastLinked = linked.items.find(item => item.received && item.date && !item.confirmedReceipt)
  // Sem isto a ficha diria "nenhum pagamento" para quem só tem recebimento vindo da planilha.
  const lastPayment = lastLinked && (!lastScheduledPayment || lastLinked.date > lastScheduledPayment.date)
    ? { date:lastLinked.date, amount:lastLinked.amount, method:lastLinked.method, label:lastLinked.description }
    : lastScheduledPayment
  const accountName = item => chartAccounts.find(account => account.id === item.chartAccountId)?.name
    || (/^[\d.]+$/.test(item.category) ? '' : item.category.split('›').pop().trim())

  const openPaymentForm = item => {
    setPaymentError('')
    setPaymentState({ item, paymentMethod: '', paymentDate: today() })
  }

  const confirmPayment = () => {
    if (!paymentState?.item) return
    if (!paymentState.paymentMethod) {
      setPaymentError('Informe a forma de pagamento.')
      return
    }
    if (!paymentState.paymentDate || paymentState.paymentDate > today()) {
      setPaymentError('Informe uma data de recebimento válida, que não seja futura.')
      return
    }
    setData(current => applyReceivableSettlement(current, paymentState.item, paymentState.paymentMethod, paymentState.paymentDate))
    setPaymentState(null)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <BudgetDocuments
        patient={patient}
        ownerId={ownerId}
        canArchive={canArchiveBudgetDocuments}
        patientPhone={patient?.phone}
      />

      <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 14px' }}>
        <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>Último pagamento</div>
        {lastPayment ? (
          <div style={{ fontSize: 13, color: C.text }}>
            <strong style={{ color: C.green }}>{fmt(lastPayment.amount)}</strong> · {lastPayment.label} · {formatDateBR(lastPayment.date)}
            {lastPayment.method ? ` · ${lastPayment.method}` : ''}
          </div>
        ) : (
          <div style={{ fontSize: 13, color: C.textDim }}>Nenhum pagamento registrado ainda.</div>
        )}
      </div>

      {pendingInstallments.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Pendente</div>
          {pendingInstallments.map(item => (
            <div key={item.id} style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <div style={{ fontSize: 13, color: C.text, fontWeight: 600 }}>
                  {item.label}
                  {item.installmentsTotal > 1 && ` · Parcela ${item.openInstallmentRows[0].installmentNumber}/${item.installmentsTotal}`}
                </div>
                <div style={{ fontSize: 12, color: C.textDim }}>Vencimento {item.dueDate ? formatDateBR(item.dueDate) : '—'}</div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 13, color: C.yellow, fontWeight: 700 }}>{fmt(item.value)}</span>
                {canSettlePayments && <Btn variant="ghost" onClick={() => navigate(`/app/finance?tab=receber&editSource=${item.source}&editSourceId=${item.sourceId}`)} style={{ padding: '5px 10px', fontSize: 12 }}>Editar</Btn>}
                {canSettlePayments && <Btn onClick={() => openPaymentForm(item)} style={{ padding: '5px 12px', fontSize: 12 }}>Marcar como pago</Btn>}
              </div>
            </div>
          ))}
        </div>
      )}

      {surgeries.length === 0 && linked.received > 0 && (
        <div data-testid="patient-missing-surgery" role="note" style={{ background: C.yellow + '12', border: `1px solid ${C.yellow}40`, borderRadius: 10, padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 240px', fontSize: 13, color: C.text, lineHeight: 1.45 }}>
            Há {fmt(linked.received)} em pagamentos, mas nenhuma cirurgia registrada. Se forem de uma cirurgia, registre-a para ver o valor total e quanto falta.
          </div>
          {canSettlePayments && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Btn onClick={() => navigate('/app/sales', { state: { newSurgeryFor: { id: patient.id, name: patient.full_name } } })} style={{ padding: '7px 12px', fontSize: 12 }}>Registrar cirurgia</Btn>
              <SurgeryRegistrationHelp received={linked.received} canSettle={canSettleRevenues} />
            </div>
          )}
        </div>
      )}

      {linked.items.length > 0 && (
        <div data-testid="patient-linked-revenues" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Recebimentos lançados no financeiro</div>
          <div style={{ fontSize: 12, color: C.textDim, lineHeight: 1.45 }}>
            {linked.received > 0
              ? <>Vindos da planilha ou lançados à mão. <strong style={{ color: C.green }}>{fmt(linked.received)}</strong> ainda sem ligação com uma cirurgia ou consulta: esse valor não diminui o que falta pagar.</>
              : 'Vindos da planilha ou lançados à mão.'}
          </div>
          {linked.possibleDuplicates > 0 && (
            <div role="note" style={{ fontSize: 12, color: C.yellow, lineHeight: 1.45 }}>
              {fmt(linked.possibleDuplicates)} pode ser o mesmo dinheiro já registrado na cirurgia ou consulta. Confira antes de somar.
            </div>
          )}
          {linked.items.map(item => (
            <div key={item.id} style={{ background: C.surface, border: `1px solid ${item.possibleDuplicate ? C.yellow : C.border}`, borderRadius: 10, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, color: C.text, fontWeight: 600, overflowWrap: 'anywhere' }}>{item.description}</div>
                <div style={{ fontSize: 12, color: C.textDim }}>
                  {[item.date ? formatDateBR(item.date) : '—', accountName(item), item.imported ? 'planilha' : ''].filter(Boolean).join(' · ')}
                </div>
                {item.confirmedReceipt && <div style={{ fontSize: 12, color: C.textSub, marginTop: 3 }}>{item.decision?.createdReceipt ? 'Abatido da' : 'Mesmo pagamento já registrado:'} {item.confirmedReceipt.label}{item.decision?.createdReceipt ? '' : ` em ${formatDateBR(item.confirmedReceipt.date)}`}. Conta uma vez só.</div>}
                {item.possibleDuplicate && <div style={{ fontSize: 12, color: C.yellow, marginTop: 3 }}>Possível repetido: {item.possibleDuplicate.label.toLowerCase()} tem o mesmo valor em {formatDateBR(item.possibleDuplicate.date)}</div>}
                {canLinkRevenues && item.possibleDuplicate && <Btn variant="ghost" onClick={() => navigate('/app/financial-import?view=repetidos')} style={{ padding: '5px 10px', fontSize: 12, marginTop: 8 }}>Conferir repetido</Btn>}
                {canSettleRevenues && item.received && !item.possibleDuplicate && (!item.confirmedReceipt || item.decision?.createdReceipt) && (
                  <RevenueSurgerySettlement revenue={extraRevenues.find(row => row.id === item.id)} surgeries={surgeries} surgeryName={surgeryName} saveDataNow={saveDataNow} />
                )}
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: 13, color: item.received ? C.green : C.yellow, fontWeight: 700 }}>{fmt(item.amount)}</div>
                {!item.received && <div style={{ fontSize: 11, color: C.yellow }}>pendente</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {all.length === 0 ? (
        <div style={{ color: C.textDim, fontSize: 13, textAlign: 'center', padding: '12px 0' }}>
          Nenhuma cirurgia ou consulta vinculada a este paciente ainda.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 13, color: C.textSub }}>
            Total acumulado: <strong style={{ color: C.green }}>{fmt(total)}</strong>
          </div>

          {all.map(r => {
            const flow = paymentScheduleFlow(r.valor, r)
            const installmentsTotal = (flow.paidInstallments?.length || 0) + (flow.openInstallments?.length || 0)
            const statusLabel = installmentsTotal > 1
              ? `${flow.paidInstallments?.length || 0}/${installmentsTotal} parcelas pagas`
              : (r.paymentStatus || 'pendente')
            return (
              <div key={r.id} style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, color: C.text, fontWeight: 600, overflowWrap: 'anywhere' }}>{r.tipo === 'Cirurgia' ? surgeryName(r) : r.tipo}</div>
                  <div style={{ fontSize: 12, color: C.textDim }}>{r.date ? formatDateBR(r.date) : '—'}</div>
                  {r.tipo === 'Cirurgia' && <SurgeryMoney surgery={r} />}
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {r.tipo !== 'Cirurgia' && <span style={{ fontSize: 13, color: C.green, fontWeight: 700 }}>{fmt(r.valor)}</span>}
                  <Badge color={STATUS_COLOR[r.paymentStatus] || C.textDim} small>{statusLabel}</Badge>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal open={!!paymentState} onClose={() => setPaymentState(null)} title="Confirmar recebimento" width={440}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ color: C.textSub, fontSize: 13 }}>
            {paymentState?.item ? `Recebimento de ${fmt(paymentState.item.value || 0)} — ${paymentState.item.label}.` : ''}
          </div>
          <FInput
            label="Forma de pagamento"
            value={paymentState?.paymentMethod || ''}
            onChange={value => setPaymentState(current => ({ ...(current || {}), paymentMethod: value }))}
            options={[{ v: '', l: 'Selecione…' }, ...PAYMENT_METHODS]}
            required
          />
          <FInput
            label="Data efetiva do recebimento"
            type="date"
            value={paymentState?.paymentDate || ''}
            max={today()}
            onChange={value => setPaymentState(current => ({ ...(current || {}), paymentDate: value }))}
            required
          />
          {paymentError && <div role="alert" style={{ color: C.red, fontSize: 12 }}>{paymentError}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Btn variant="ghost" onClick={() => setPaymentState(null)}>Cancelar</Btn>
            <Btn variant="success" onClick={confirmPayment}>Confirmar recebimento</Btn>
          </div>
        </div>
      </Modal>
    </div>
  )
}

const FORM_STEPS = [
  { id: 'identificacao', label: 'Identificação' },
  { id: 'contato',       label: 'Contato' },
  { id: 'endereco',      label: 'Endereço' },
  { id: 'clinico',       label: 'Clínico' },
  { id: 'anamnese',      label: 'Anamnese' },
  { id: 'tcle',          label: 'TCLE' },
  { id: 'revisao',       label: 'Revisão' },
]

function PatientForm({ form, setForm, onSave, onCancel, saving, clinicalAccess, error, editingId, newOrigin, setNewOrigin }) {
  const [step, setStep] = useState(0)
  const [cepStatus, setCepStatus] = useState('')
  const cepRequestRef = useRef(0)
  const isMobile = typeof window !== 'undefined' ? window.innerWidth < 900 : false
  const grid = { display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 14 }

  const fi = (field, label, opts = {}) => (
    <FInput
      key={field}
      label={label}
      value={form[field]}
      onChange={opts.onChange || (v => setForm(f => ({ ...f, [field]: v })))}
      type={opts.type || 'text'}
      placeholder={opts.placeholder}
      options={opts.options}
      required={opts.required}
      format={opts.standard?.format}
      maxLength={opts.standard?.maxLength}
      inputMode={opts.standard?.inputMode}
      validator={opts.standard?.validate}
      autoComplete={opts.autoComplete}
      help={opts.help}
    />
  )

  async function lookupCep(value) {
    const digits = String(value || '').replace(/\D/g, '')
    const requestId = cepRequestRef.current + 1
    cepRequestRef.current = requestId
    setForm(current => ({ ...current, address_zip: value }))
    if (digits.length !== 8) {
      setCepStatus('')
      return
    }

    setCepStatus('Buscando endereço…')
    try {
      const response = await fetch(`https://viacep.com.br/ws/${digits}/json/`)
      if (!response.ok) throw new Error('Falha na consulta do CEP.')
      const result = await response.json()
      if (requestId !== cepRequestRef.current) return
      if (result.erro) {
        setCepStatus('CEP não encontrado. Confira os números.')
        return
      }
      setForm(current => ({
        ...current,
        address_zip: value,
        address_street: result.logradouro || '',
        address_district: result.bairro || '',
        address_city: result.localidade || '',
        address_state: result.uf || '',
      }))
      setCepStatus('Endereço preenchido pelo CEP. Confira e complete o número.')
    } catch {
      if (requestId === cepRequestRef.current) setCepStatus('Não foi possível consultar o CEP agora. Preencha o endereço manualmente.')
    }
  }

  const formSteps = clinicalAccess
    ? FORM_STEPS
    : FORM_STEPS.filter(item => !['anamnese', 'tcle'].includes(item.id))
  const isLast = step === formSteps.length - 1
  const canSave = form.full_name.trim()

  const stepContent = {
    identificacao: (
      <div style={grid}>
        {fi('full_name', 'Nome completo', { required: true, placeholder: 'Nome completo do paciente' })}
        {fi('cpf', 'CPF', { placeholder: '000.000.000-00', standard:FIELD_STANDARDS.cpf, autoComplete:'off' })}
        {fi('date_of_birth', 'Data de nascimento', { type: 'date' })}
        {fi('sex', 'Sexo', { options: SEX_OPTIONS })}
        {fi('civil_status', 'Estado civil', { options: CIVIL_STATUS_OPTIONS })}
        {fi('profession', 'Profissão', { placeholder: 'Ex.: Professora, Engenheiro…' })}
      </div>
    ),
    contato: (
      <div style={{ display:'flex', flexDirection:'column', gap:18 }}>
      <div style={grid}>
        {fi('phone', 'Telefone', { placeholder: '(11) 99999-9999', standard:FIELD_STANDARDS.phone, autoComplete:'tel' })}
        {fi('email', 'E-mail', { type: 'email', placeholder: 'email@exemplo.com', standard:FIELD_STANDARDS.email, autoComplete:'email' })}
        {fi('emergency_contact_name', 'Contato de emergência', { placeholder: 'Nome' })}
        {fi('emergency_contact_phone', 'Telefone de emergência', { placeholder: '(11) 99999-9999', standard:FIELD_STANDARDS.phone, autoComplete:'tel' })}
      </div>
      {editingId
        ? <PatientOriginCard patientId={editingId} />
        : <section aria-label="Como chegou até a clínica" style={{ borderTop:`1px solid ${C.border}`, paddingTop:16 }}>
            <strong style={{ display:'block', fontSize:13, color:C.text, marginBottom:12 }}>Como chegou até a clínica</strong>
            <PatientOriginFields value={newOrigin} onChange={setNewOrigin} />
          </section>}
      </div>
    ),
    endereco: (
      <div style={grid}>
        {fi('address_zip', 'CEP', { placeholder: '00000-000', standard:FIELD_STANDARDS.cep, autoComplete:'postal-code', onChange:lookupCep, help:cepStatus })}
        {fi('address_street', 'Logradouro', { placeholder: 'Rua, Av., Praça…' })}
        {fi('address_number', 'Número', { placeholder: '123' })}
        {fi('address_complement', 'Complemento', { placeholder: 'Apto, Bloco…' })}
        {fi('address_district', 'Bairro')}
        {fi('address_city', 'Cidade')}
        {fi('address_state', 'UF', { placeholder: 'SP', standard:FIELD_STANDARDS.uf, autoComplete:'address-level1' })}
      </div>
    ),
    clinico: (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={grid}>
          {fi('start_date', 'Início do acompanhamento', { type: 'date' })}
        </div>
        {clinicalAccess && <AutoTextarea field="chief_complaint" label="Queixa principal" placeholder="Motivo da busca pelo atendimento…" form={form} setForm={setForm} />}
      </div>
    ),
    anamnese: (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <AutoTextarea field="hda" label="HDA — História da doença atual" placeholder="Descreva o histórico e evolução da queixa principal…" form={form} setForm={setForm} />
        <div style={grid}>
          <AutoTextarea field="chronic_diseases" label="Doenças crônicas" placeholder="HAS, DM, hipotireoidismo…" form={form} setForm={setForm} />
          <AutoTextarea field="allergies" label="Alergias" placeholder="Medicamentos, látex, outros…" form={form} setForm={setForm} />
        </div>
        <AutoTextarea field="current_medications" label="Medicamentos em uso" placeholder="Nome, dose e frequência de cada medicamento…" form={form} setForm={setForm} />
        <div style={grid}>
          <AutoTextarea field="previous_surgeries" label="Cirurgias anteriores" placeholder="Ex.: apendicectomia 2010, colecistectomia 2018…" form={form} setForm={setForm} />
          <AutoTextarea field="hospitalizations" label="Internações" placeholder="Motivo e ano…" form={form} setForm={setForm} />
        </div>
        <div style={grid}>
          {fi('smoking', 'Tabagismo', { placeholder: 'Nunca / Ex-tabagista (X anos) / Ativo (X cigarros/dia)' })}
          {fi('alcohol', 'Etilismo', { placeholder: 'Não / Social / Frequente' })}
          {fi('physical_activity', 'Atividade física', { placeholder: 'Tipo, frequência e intensidade…' })}
        </div>
        <div style={grid}>
          <AutoTextarea field="family_history" label="Antecedentes familiares" placeholder="Doenças cardiovasculares, câncer, diabetes…" form={form} setForm={setForm} />
          <AutoTextarea field="gynecological_history" label="Antecedentes ginecológicos" placeholder="G P A, última menstruação, contraceptivos…" form={form} setForm={setForm} />
        </div>
        <AutoTextarea field="clinical_notes" label="Observações gerais (opcional)" placeholder="Outras informações relevantes…" form={form} setForm={setForm} />
      </div>
    ),
    tcle: (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 16px', background: C.surface, borderRadius: 10, border: `1px solid ${C.border}` }}>
          <input
            type="checkbox"
            id="consent_signed"
            checked={form.consent_signed}
            onChange={e => setForm(f => ({ ...f, consent_signed: e.target.checked }))}
            style={{ width: 16, height: 16, cursor: 'pointer', flexShrink: 0, marginTop: 2 }}
          />
          <div>
            <label htmlFor="consent_signed" style={{ fontSize: 13, color: C.text, cursor: 'pointer', fontWeight: 600 }}>
              Termo de Consentimento Livre e Esclarecido assinado
            </label>
            <div style={{ fontSize: 12, color: C.textDim, marginTop: 4 }}>
              O paciente foi informado sobre os procedimentos, riscos e benefícios e concordou com o tratamento.
            </div>
          </div>
        </div>
        {form.consent_signed && (
          <div style={{ maxWidth: 240 }}>
            <FInput label="Data da assinatura" type="date" value={form.consent_date} onChange={v => setForm(f => ({ ...f, consent_date: v }))} />
          </div>
        )}
      </div>
    ),
    revisao: <RevisaoForm form={form} />,
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      {/* Step pills */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 24, flexWrap: 'wrap' }}>
        {formSteps.map((s, i) => {
          const active = i === step
          const done = i < step
          return (
            <button
              key={s.id}
              onClick={() => setStep(i)}
              style={{
                background: active ? C.accent : done ? C.accent + '20' : C.surface,
                color: active ? '#fff' : done ? C.accent : C.textDim,
                border: `1px solid ${active ? C.accent : done ? C.accent + '50' : C.border}`,
                borderRadius: 99,
                padding: '5px 12px',
                fontSize: 12,
                fontWeight: active ? 700 : 500,
                cursor: 'pointer',
                fontFamily: 'inherit',
                transition: 'all 0.15s',
              }}
            >
              {i + 1}. {s.label}
            </button>
          )
        })}
      </div>

      {/* Step content */}
      <div style={{ minHeight: 180 }}>
        {stepContent[formSteps[step].id]}
      </div>

      {error && <div role="alert" style={{ marginTop:12, color:C.red, fontSize:12, lineHeight:1.5 }}>{error}</div>}

      {/* Navigation */}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', marginTop: 24, paddingTop: 16, borderTop: `1px solid ${C.border}` }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <Btn variant="ghost" onClick={onCancel}>Cancelar</Btn>
          {step > 0 && <Btn variant="ghost" onClick={() => setStep(s => s - 1)}>← Anterior</Btn>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {!isLast && <Btn onClick={() => setStep(s => s + 1)}>Próximo →</Btn>}
          {isLast && (
            <Btn onClick={onSave} disabled={saving || !canSave}>
              {saving ? 'Salvando…' : 'Salvar paciente'}
            </Btn>
          )}
        </div>
      </div>
    </div>
  )
}

function RevisaoForm({ form }) {
  const sexLabel = { F: 'Feminino', M: 'Masculino', outro: 'Outro' }
  const civilLabel = { solteiro: 'Solteiro(a)', casado: 'Casado(a)', divorciado: 'Divorciado(a)', viuvo: 'Viúvo(a)', uniao_estavel: 'União estável' }

  function Block({ title, fields }) {
    const visible = fields.filter(f => f.value)
    if (!visible.length) return null
    return (
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 10, color: C.textDim, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 8, paddingBottom: 4, borderBottom: `1px solid ${C.border}` }}>{title}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 16px' }}>
          {visible.map(f => (
            <div key={f.label}>
              <div style={{ fontSize: 10, color: C.textDim, marginBottom: 1 }}>{f.label}</div>
              <div style={{ fontSize: 13, color: C.text, whiteSpace: 'pre-wrap' }}>{f.value}</div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div>
      <Block title="Identificação" fields={[
        { label: 'Nome', value: form.full_name },
        { label: 'CPF', value: form.cpf },
        { label: 'Nascimento', value: form.date_of_birth ? formatDateBR(form.date_of_birth) : '' },
        { label: 'Sexo', value: sexLabel[form.sex] || '' },
        { label: 'Estado civil', value: civilLabel[form.civil_status] || '' },
        { label: 'Profissão', value: form.profession },
      ]} />
      <Block title="Contato" fields={[
        { label: 'Telefone', value: form.phone },
        { label: 'E-mail', value: form.email },
        { label: 'Emergência', value: form.emergency_contact_name },
        { label: 'Tel. emergência', value: form.emergency_contact_phone },
      ]} />
      <Block title="Endereço" fields={[
        { label: 'Logradouro', value: [form.address_street, form.address_number].filter(Boolean).join(', ') },
        { label: 'Bairro', value: form.address_district },
        { label: 'Cidade / UF', value: [form.address_city, form.address_state].filter(Boolean).join(' — ') },
        { label: 'CEP', value: form.address_zip },
      ]} />
      <Block title="Clínico" fields={[
        { label: 'Início', value: form.start_date ? formatDateBR(form.start_date) : '' },
        { label: 'Queixa principal', value: form.chief_complaint },
      ]} />
      <Block title="Anamnese" fields={[
        { label: 'HDA', value: form.hda },
        { label: 'Doenças crônicas', value: form.chronic_diseases },
        { label: 'Alergias', value: form.allergies },
        { label: 'Medicamentos', value: form.current_medications },
        { label: 'Cirurgias anteriores', value: form.previous_surgeries },
        { label: 'Internações', value: form.hospitalizations },
        { label: 'Tabagismo', value: form.smoking },
        { label: 'Etilismo', value: form.alcohol },
        { label: 'Atividade física', value: form.physical_activity },
        { label: 'Antec. familiares', value: form.family_history },
        { label: 'Antec. ginecológicos', value: form.gynecological_history },
        { label: 'Observações', value: form.clinical_notes },
      ]} />
      <Block title="TCLE" fields={[
        { label: 'Status', value: form.consent_signed ? 'Assinado' : 'Pendente' },
        { label: 'Data', value: form.consent_date ? formatDateBR(form.consent_date) : '' },
      ]} />
    </div>
  )
}

function SectionTitle({ children }) {
  return (
    <div style={{ fontSize: 11, color: C.textDim, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 12 }}>
      {children}
    </div>
  )
}

function AutoTextarea({ field, label, placeholder, form, setForm }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <label style={base.label}>{label}</label>
      <AutoGrowTextarea
        value={form[field]}
        onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))}
        placeholder={placeholder}
        minHeight={104}
        style={{ ...base.input, fontFamily:'inherit', fontSize:14 }}
      />
    </div>
  )
}

function AnamneseField({ label, value }) {
  return (
    <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 12px' }}>
      <div style={{ fontSize: 10, color: C.textDim, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: 13, color: C.textSub, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{value}</div>
    </div>
  )
}
