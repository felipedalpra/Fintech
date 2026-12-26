import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getMemedToken } from '../lib/memedClient.js'
import { hideMemedPrescription, isMemedEmbedded, MEMED_MIN_WIDTH, openMemedPrescription, placeMemedHost, subscribeMemed } from '../lib/memedModule.js'
import { supabase } from '../lib/supabase.js'
import { missingPatientFields, PATIENT_FIELD_LABELS } from '../lib/clinicalBriefing.js'
import { patientInitials } from '../lib/clinicalWorkspace.js'
import { ClinicalIcon } from './ClinicalIcons.jsx'
import './MemedPrescriptionPanel.css'

function digits(value) { return String(value || '').replace(/\D/g, '') }
function dateBR(value) {
  if (!value) return undefined
  const [year, month, day] = String(value).slice(0, 10).split('-')
  return year && month && day ? `${day}/${month}/${year}` : undefined
}

function patientResidentialAddress(patient = {}) {
  return [[patient.address_street, patient.address_number].filter(Boolean).join(', '), patient.address_complement, patient.address_district, [patient.address_city, patient.address_state].filter(Boolean).join(' / ')].filter(Boolean).join(' · ')
}

function missingLabels(patient) {
  return missingPatientFields(patient).map(field => PATIENT_FIELD_LABELS[field]).join(', ')
}

function buildMemedPatient(patient, environment) {
  if (!String(patient?.full_name || '').trim()) throw new Error('Complete o nome no cadastro do paciente.')
  if (missingPatientFields(patient).length) throw new Error(`Complete no cadastro do paciente: ${missingLabels(patient)}.`)
  return {
    idExterno:`surgimetrics-${environment === 'homologacao' ? 'hom-' : ''}${patient.id}`,
    nome:patient.full_name.trim(), sexo:patient.sex || 'Não informado',
    cpf:digits(patient.cpf), data_nascimento:dateBR(patient.date_of_birth),
    telefone:digits(patient.phone), email:patient.email.trim(),
    ...(patientResidentialAddress(patient) ? { endereco:patientResidentialAddress(patient) } : {}),
    ...(patient.address_city ? { cidade:patient.address_city } : {}),
  }
}

// Ocupa a área da ficha, ao lado do menu. Quando a janela é estreita ou o
// atendimento está em tela cheia, ocupa a janela inteira.
function stageRect() {
  const main = document.querySelector('main.surgi-main')?.getBoundingClientRect()
  const fullWidth = !main || document.body.dataset.clinicalConsultation === 'true' || main.width < MEMED_MIN_WIDTH
  return fullWidth ? { left:0, top:0 } : { left:Math.max(0, main.left), top:Math.max(0, main.top) }
}

export function MemedPrescriptionPanel({ patient, clinicalProfile = null, profileStatus = 'ready', ownerId = '', encounterId = '', scriptUrl, environment = 'homologacao', profile, clinicName, onClose, onRecorded, onPatientSaved, onViewDocument }) {
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [recording, setRecording] = useState({ status:'idle' })
  const [patientData, setPatientData] = useState(patient)
  const [savingPatient, setSavingPatient] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [rect, setRect] = useState(stageRect)
  const slotRef = useRef(null)
  const backRef = useRef(null)
  const callbacks = useRef({})
  callbacks.current = { onClose, onRecorded, onPatientSaved }
  const live = useRef({})
  live.current = { status, recording:recording.status }

  useEffect(() => {
    const previousFocus = document.activeElement
    backRef.current?.focus()
    document.body.dataset.memedOpen = 'true'
    const unsubscribe = subscribeMemed({
      patientId:patient.id,
      // A própria Memed se fecha ao concluir. Sem receita emitida, volta para a
      // ficha; com receita, mantém a confirmação na tela.
      onHide:() => {
        if (live.current.status !== 'ready') return
        if (live.current.recording === 'idle') callbacks.current.onClose?.()
        else setStatus('closed')
      },
      onEvent:event => {
        setRecording(event)
        if (event.status === 'success') callbacks.current.onRecorded?.(event.result)
      },
    })
    return () => {
      unsubscribe()
      hideMemedPrescription()
      delete document.body.dataset.memedOpen
      if (previousFocus?.isConnected) previousFocus.focus?.()
    }
  }, [patient.id])

  useEffect(() => {
    let disposed = false
    async function boot() {
      setError('')
      if (missingPatientFields(patientData).length) {
        setStatus('needs-patient-data')
        return
      }
      setStatus('loading')
      try {
        const { token } = await getMemedToken()
        if (disposed) return
        const clinic = profile?.clinic || {}
        const opened = await openMemedPrescription({
          scriptUrl, token, ownerId,
          workplace:{
            id:'surgimetrics-clinica',
            nome:clinicName || clinic.tradeName || clinic.legalName || 'SurgiMetrics',
            endereco:clinic.addressLine || '', cidade:clinic.city || '', uf:clinic.state || '', telefone:clinic.phone || '',
          },
          patient:buildMemedPatient(patientData, environment),
          context:{ patientId:patientData.id, encounterId },
          isCurrent:() => !disposed,
        })
        if (opened && !disposed) setStatus('ready')
      } catch (bootError) {
        if (!disposed) { setStatus('error'); setError(bootError.message || 'Não foi possível abrir a prescrição Memed.') }
      }
    }
    boot()
    return () => { disposed = true }
    // Perfil e nome da clínica só alimentam a abertura; mudar depois não pode
    // reabrir o módulo e apagar a receita em andamento.
  }, [patientData.id, attempt, scriptUrl, environment, ownerId, encounterId])

  // O módulo vive fora do React; acompanha o espaço reservado para ele aqui.
  useLayoutEffect(() => {
    const place = () => {
      setRect(current => {
        const next = stageRect()
        return next.left === current.left && next.top === current.top ? current : next
      })
      const slot = slotRef.current?.getBoundingClientRect()
      placeMemedHost(status === 'ready' && isMemedEmbedded() && slot ? slot : null)
    }
    place()
    const observer = new ResizeObserver(place)
    if (slotRef.current) observer.observe(slotRef.current)
    window.addEventListener('resize', place)
    return () => { observer.disconnect(); window.removeEventListener('resize', place) }
  }, [status, recording.status, rect.left, rect.top])

  const updatePatientField = (field, value) => setPatientData(current => ({ ...current, [field]:value }))

  async function saveMissingPatientData(event) {
    event.preventDefault()
    if (missingPatientFields(patientData).length) {
      setError(`Preencha: ${missingLabels(patientData)}.`)
      return
    }
    setSavingPatient(true)
    setError('')
    try {
      const { data:saved, error:saveError } = await supabase.from('patients')
        .update({
          email:String(patientData.email || '').trim(),
          phone:digits(patientData.phone),
          date_of_birth:String(patientData.date_of_birth || '').slice(0, 10),
          cpf:digits(patientData.cpf),
        })
        .eq('id', patientData.id)
        .select('id, full_name, cpf, date_of_birth, sex, phone, email, address_street, address_number, address_complement, address_district, address_city, address_state, address_zip')
        .single()
      if (saveError) throw saveError
      setPatientData(current => ({ ...current, ...saved }))
      callbacks.current.onPatientSaved?.(saved)
      setAttempt(value => value + 1)
    } catch (saveError) {
      setError(saveError?.message || 'Não foi possível salvar os dados do paciente.')
    } finally {
      setSavingPatient(false)
    }
  }

  const emitted = recording.status === 'success' && recording.eventType === 'prescricaoImpressa'

  return createPortal(<section className="memed-stage" role="dialog" aria-labelledby="memed-prescription-title" style={{ left:rect.left, top:rect.top }} data-testid="memed-stage">
    <header className="memed-stage__bar">
      <button ref={backRef} type="button" className="memed-stage__back" onClick={onClose}><ClinicalIcon name="back" size={18} />Voltar à ficha</button>
      <div className="memed-stage__patient">
        <span aria-hidden="true">{patientInitials(patientData.full_name)}</span>
        <div><h2 id="memed-prescription-title">Nova prescrição</h2><p>Para <strong>{patientData.full_name}</strong></p></div>
      </div>
      <div className="memed-stage__safety" aria-label="Alertas do paciente">
        {profileStatus === 'loading' && <p>Verificando alergias…</p>}
        {profileStatus === 'error' && <p className="is-danger"><strong>Alergias:</strong> não foi possível consultar. Confirme com o paciente.</p>}
        {profileStatus === 'ready' && <>
          <p className={clinicalProfile?.allergies ? 'is-danger' : ''}><strong>Alergias:</strong> {clinicalProfile?.allergies || 'nenhuma registrada'}</p>
          <p><strong>Em uso:</strong> {clinicalProfile?.current_medications || 'nada registrado'}</p>
        </>}
      </div>
    </header>

    {recording.status === 'recording' && <div className="memed-stage__notice" role="status"><ClinicalIcon name="spinner" size={18} /><p>Guardando no prontuário…</p></div>}
    {emitted && <div className="memed-stage__notice is-ok" role="status">
      <ClinicalIcon name="check-circle" size={20} />
      <p><strong>Receita guardada no prontuário.</strong>{recording.result?.pdfStored === false ? ' O arquivo da Memed ainda não chegou; ele é buscado quando você abrir a receita.' : ''}</p>
      {onViewDocument && recording.result?.documentId && <button type="button" onClick={() => onViewDocument(recording.result.documentId)}>Ver receita</button>}
    </div>}
    {recording.status === 'success' && !emitted && <div className="memed-stage__notice" role="status"><p>Exclusão registrada no prontuário.</p></div>}
    {recording.status === 'error' && <div className="memed-stage__notice is-bad" role="alert">
      <ClinicalIcon name="alert" size={20} />
      <p><strong>A Memed concluiu a ação, mas ela não foi salva no prontuário.</strong> {recording.error?.message}</p>
      <button type="button" onClick={() => recording.retry?.()}>Salvar de novo</button>
    </div>}

    <div className="memed-stage__body" ref={slotRef}>
      {status === 'needs-patient-data' && <form className="memed-stage__form" onSubmit={saveMissingPatientData}>
        <h3>Falta pouco para prescrever</h3>
        <p>A Memed exige estes dados. Eles ficam salvos no cadastro de {patientData.full_name}.</p>
        <div>
          <label>CPF<input inputMode="numeric" value={patientData.cpf || ''} onChange={event => updatePatientField('cpf', event.target.value)} autoComplete="off" /></label>
          <label>Data de nascimento<input type="date" value={patientData.date_of_birth || ''} onChange={event => updatePatientField('date_of_birth', event.target.value)} /></label>
          <label>Telefone com DDD<input type="tel" value={patientData.phone || ''} onChange={event => updatePatientField('phone', event.target.value)} autoComplete="off" /></label>
          <label>E-mail<input type="email" value={patientData.email || ''} onChange={event => updatePatientField('email', event.target.value)} autoComplete="off" /></label>
        </div>
        {error && <p className="memed-stage__form-error" role="alert">{error}</p>}
        <button type="submit" disabled={savingPatient}>{savingPatient ? 'Salvando…' : 'Salvar e prescrever'}</button>
      </form>}
      {status === 'loading' && <div className="memed-stage__state" role="status"><ClinicalIcon name="spinner" size={26} /><p>Abrindo a prescrição…</p></div>}
      {status === 'error' && <div className="memed-stage__state" role="alert"><ClinicalIcon name="alert" size={26} /><p>{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Tentar de novo</button></div>}
      {status === 'closed' && <div className="memed-stage__state"><p>A Memed fechou a prescrição.</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Fazer outra prescrição</button></div>}
      {status === 'ready' && !isMemedEmbedded() && <div className="memed-stage__state"><p>A prescrição está aberta em tela cheia pela Memed.</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Abrir de novo</button></div>}
    </div>
  </section>, document.body)
}
