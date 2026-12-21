import { useEffect, useState } from 'react'
import { getMemedToken, recordMemedEvent } from '../lib/memedClient.js'
import { supabase } from '../lib/supabase.js'

const PRESCRIPTION_MODULE = 'plataforma.prescricao'
const MEMED_SCRIPT_ID = 'memed-prescricao-script'
let scriptPromise = null
let moduleInitPromise = null
let listenersRegistered = false
let activeContext = null

function digits(value) { return String(value || '').replace(/\D/g, '') }
function dateBR(value) {
  if (!value) return undefined
  const [year, month, day] = String(value).slice(0, 10).split('-')
  return year && month && day ? `${day}/${month}/${year}` : undefined
}

function missingPatientFields(patient = {}) {
  const missing = []
  if (!String(patient.email || '').trim()) missing.push('email')
  if (digits(patient.phone).length < 10) missing.push('phone')
  if (!dateBR(patient.date_of_birth)) missing.push('date_of_birth')
  if (digits(patient.cpf).length !== 11) missing.push('cpf')
  return missing
}

function ensureMemedScript(scriptUrl, token) {
  if (window.MdHub?.command?.send) return Promise.resolve(window.MdHub)
  if (scriptPromise) return scriptPromise
  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.getElementById(MEMED_SCRIPT_ID)
    if (existing) {
      const ready = () => window.MdHub?.command?.send ? resolve(window.MdHub) : reject(new Error('Módulo oficial da Memed não carregou corretamente.'))
      if (window.MdHub?.command?.send) ready()
      else {
        existing.addEventListener('load', ready, { once:true })
        existing.addEventListener('error', () => reject(new Error('Não foi possível carregar o módulo oficial da Memed.')), { once:true })
      }
      return
    }
    const script = document.createElement('script')
    if (token) script.dataset.token = token
    const ready = () => window.MdHub?.command?.send ? resolve(window.MdHub) : reject(new Error('Módulo oficial da Memed não carregou corretamente.'))
    script.id = MEMED_SCRIPT_ID
    script.type = 'text/javascript'
    script.src = scriptUrl
    script.addEventListener('load', ready, { once:true })
    script.addEventListener('error', () => reject(new Error('Não foi possível carregar o módulo oficial da Memed.')), { once:true })
    document.head.appendChild(script)
  })
  scriptPromise.catch(() => { scriptPromise = null })
  return scriptPromise
}

function registerMemedLifecycle(hub, workplace) {
  if (!moduleInitPromise) {
    moduleInitPromise = new Promise((resolve, reject) => {
      const sdk = window.MdSinapsePrescricao
      if (!sdk?.event?.add) { reject(new Error('O ciclo de inicialização da Memed não está disponível.')); return }

      const addListeners = () => {
        if (listenersRegistered) return true
        if (typeof hub.event?.add !== 'function') return false
        hub.event.add('prescricaoImpressa', payload => {
          const context = activeContext
          if (!context) return
          context.onEventStatus?.('recording')
          Promise.resolve(recordMemedEvent({ patientId:context.patientId, encounterId:context.encounterId, eventType:'prescricaoImpressa', payload }))
            .then(result => context.onRecorded?.(result))
            .then(() => context.onEventStatus?.('success'))
            .catch(error => context.onEventStatus?.('error', error))
        })
        hub.event.add('prescricaoExcluida', prescriptionId => {
          const context = activeContext
          if (!context) return
          context.onEventStatus?.('recording')
          Promise.resolve(recordMemedEvent({ patientId:context.patientId, encounterId:context.encounterId, eventType:'prescricaoExcluida', payload:{ prescriptionUuid:prescriptionId } }))
            .then(result => context.onRecorded?.(result))
            .then(() => context.onEventStatus?.('success'))
            .catch(error => context.onEventStatus?.('error', error))
        })
        listenersRegistered = true
        return true
      }

      const finish = async () => {
        if (!addListeners()) throw new Error('A API de eventos da Memed não ficou disponível.')
        // O comando de local de trabalho não é suportado de forma consistente
        // pelo módulo oficial em produção. Ele não pode bloquear a abertura
        // da prescrição, então fica como uma tentativa opcional com timeout.
        if (workplace) {
          await Promise.race([
            Promise.resolve(hub.command.send(PRESCRIPTION_MODULE, 'setWorkplace', workplace)).catch(() => null),
            new Promise(resolve => window.setTimeout(resolve, 1500)),
          ])
        }
        resolve()
      }

      sdk.event.add('core:moduleInit', async module => {
        if (module?.name !== PRESCRIPTION_MODULE) return
        try { await finish() } catch (error) { reject(error) }
      })
    })
  }
  return moduleInitPromise
}

function buildMemedPatient(patient, environment) {
  const missing = []
  if (!String(patient?.full_name || '').trim()) missing.push('nome completo')
  if (!String(patient?.email || '').trim()) missing.push('e-mail')
  if (digits(patient?.phone).length < 10) missing.push('telefone com DDD')
  if (!dateBR(patient?.date_of_birth)) missing.push('data de nascimento')
  if (digits(patient?.cpf).length !== 11) missing.push('CPF')
  if (missing.length) throw new Error(`Complete no cadastro do paciente: ${missing.join(', ')}.`)
  return {
    idExterno:`surgimetrics-${environment === 'homologacao' ? 'hom-' : ''}${patient.id}`,
    nome:patient.full_name.trim(), sexo:patient.sex || 'Não informado',
    cpf:digits(patient.cpf), data_nascimento:dateBR(patient.date_of_birth),
    telefone:digits(patient.phone), email:patient.email.trim(),
    ...(patientResidentialAddress(patient) ? { endereco:patientResidentialAddress(patient) } : {}),
    ...(patient.address_city ? { cidade:patient.address_city } : {}),
  }
}

export function MemedPrescriptionPanel({ patient, encounterId = '', scriptUrl, environment = 'homologacao', profile, clinicName, onClose, onRecorded }) {
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [eventStatus, setEventStatus] = useState('idle')
  const [patientData, setPatientData] = useState(patient)
  const [savingPatient, setSavingPatient] = useState(false)

  const updatePatientField = (field, value) => setPatientData(current => ({ ...current, [field]:value }))

  async function saveMissingPatientData(event) {
    event.preventDefault()
    const missing = missingPatientFields(patientData)
    if (missing.length) {
      setError(`Preencha: ${missing.map(field => ({ email:'e-mail', phone:'telefone com DDD', date_of_birth:'data de nascimento', cpf:'CPF' }[field])).join(', ')}.`)
      return
    }
    setSavingPatient(true)
    setError('')
    try {
      const changes = {
        email:String(patientData.email || '').trim(),
        phone:digits(patientData.phone),
        date_of_birth:String(patientData.date_of_birth || '').slice(0, 10),
        cpf:digits(patientData.cpf),
      }
      const { data:saved, error:saveError } = await supabase.from('patients')
        .update(changes)
        .eq('id', patientData.id)
        .select('id, full_name, cpf, date_of_birth, sex, phone, email, address_street, address_number, address_complement, address_district, address_city, address_state, address_zip')
        .single()
      if (saveError) throw saveError
      setPatientData(current => ({ ...current, ...saved }))
      setStatus('loading')
    } catch (saveError) {
      setError(saveError?.message || 'Não foi possível salvar os dados do paciente.')
    } finally {
      setSavingPatient(false)
    }
  }

  useEffect(() => {
    let disposed = false
    async function boot() {
      try {
        if (missingPatientFields(patientData).length) {
          setStatus('needs-patient-data')
          return
        }
        const { token } = await getMemedToken()
        if (disposed) return
        const clinic = profile?.clinic || {}
        const workplace = {
          id:'surgimetrics-clinica',
          nome:clinicName || clinic.tradeName || clinic.legalName || 'SurgiMetrics',
          endereco:clinic.addressLine || '', cidade:clinic.city || '', uf:clinic.state || '', telefone:clinic.phone || '',
        }
        const hub = await ensureMemedScript(scriptUrl, token)
        activeContext = { patientId:patientData.id, encounterId, onRecorded, onEventStatus:(nextStatus, eventError) => {
          setEventStatus(nextStatus)
          if (nextStatus === 'error') setError(`A Memed confirmou a ação, mas o registro não foi salvo no prontuário. ${eventError?.message || 'Tente novamente ou feche e reabra a prescrição.'}`)
        } }
        const lifecycle = registerMemedLifecycle(hub, workplace)
        await lifecycle
        await hub.command.send(PRESCRIPTION_MODULE, 'setPaciente', buildMemedPatient(patientData, environment))
        await hub.module?.show?.(PRESCRIPTION_MODULE)
        if (!disposed) setStatus('ready')
      } catch (bootError) {
        if (!disposed) { setStatus('error'); setError(bootError.message || 'Não foi possível abrir a prescrição Memed.') }
      }
    }
    boot()
    return () => { disposed = true; if (activeContext?.patientId === patientData.id) activeContext = null }
  }, [encounterId, patientData, scriptUrl, environment, profile, clinicName, onRecorded])

  return <div className="clinical-document-create-modal clinical-memed-prescription-modal" role="dialog" aria-modal="true" aria-labelledby="memed-prescription-title">
    <div className="clinical-sign-document-dialog clinical-memed-prescription-dialog">
      <header><div><span>Prescrição médica · Memed</span><h3 id="memed-prescription-title">Nova prescrição</h3><p>Paciente selecionado: <strong>{patient.full_name}</strong>. Para trocar de paciente, feche esta janela e abra a prescrição na ficha correta.</p></div><button type="button" onClick={onClose} aria-label="Fechar">×</button></header>
      <div className="clinical-sign-document-dialog__body clinical-memed-prescription-body">
        <div className="clinical-memed-prescription-help" role="status" aria-live="polite">
          <strong>Como concluir</strong>
          <span style={{ display:'block', marginTop:'4px' }}>1. Pesquise e adicione o medicamento · 2. Preencha posologia e quantidade · 3. Clique em <strong>Gerar Prescrição</strong> dentro do módulo Memed e conclua a assinatura/entrega por lá.</span>
        </div>
        {status === 'needs-patient-data' && <form className="clinical-memed-patient-data-form" onSubmit={saveMissingPatientData}>
          <strong>Complete os dados para abrir a Memed</strong>
          <p>Essas informações serão salvas no cadastro de <strong>{patientData.full_name}</strong> e usadas para iniciar a prescrição.</p>
          <div className="clinical-memed-patient-data-grid">
            <label>E-mail<input type="email" value={patientData.email || ''} onChange={event => updatePatientField('email', event.target.value)} autoComplete="email" /></label>
            <label>Telefone com DDD<input type="tel" value={patientData.phone || ''} onChange={event => updatePatientField('phone', event.target.value)} autoComplete="tel" /></label>
            <label>Data de nascimento<input type="date" value={patientData.date_of_birth || ''} onChange={event => updatePatientField('date_of_birth', event.target.value)} /></label>
            <label>CPF<input inputMode="numeric" value={patientData.cpf || ''} onChange={event => updatePatientField('cpf', event.target.value)} autoComplete="off" /></label>
          </div>
          <button type="submit" className="clinical-memed-patient-data-submit" disabled={savingPatient}>{savingPatient ? 'Salvando…' : 'Salvar e abrir Memed'}</button>
        </form>}
        {status === 'loading' && <div className="clinical-loading">Carregando o módulo oficial da Memed…</div>}
        {status === 'error' && <div className="clinical-form-error" role="alert">{error}</div>}
        {eventStatus === 'recording' && <div className="clinical-loading" role="status">Receita emitida no Memed. Registrando o documento no prontuário…</div>}
        {eventStatus === 'error' && <div className="clinical-form-error" role="alert">{error}</div>}
        <div id="memed-prescricao" className="clinical-memed-prescription-frame" />
      </div>
    </div>
  </div>
}

function patientResidentialAddress(patient = {}) {
  return [[patient.address_street, patient.address_number].filter(Boolean).join(', '), patient.address_complement, patient.address_district, [patient.address_city, patient.address_state].filter(Boolean).join(' / ')].filter(Boolean).join(' · ')
}
