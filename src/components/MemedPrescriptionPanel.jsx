import { useEffect, useState } from 'react'
import { getMemedToken, recordMemedEvent } from '../lib/memedClient.js'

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

function ensureMemedScript(scriptUrl, token) {
  if (window.MdHub?.command?.send) return Promise.resolve(window.MdHub)
  if (scriptPromise) return scriptPromise
  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.getElementById(MEMED_SCRIPT_ID)
    if (existing) {
      existing.remove()
      moduleInitPromise = null
      listenersRegistered = false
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
        await hub.command.send(PRESCRIPTION_MODULE, 'setWorkplace', workplace)
        resolve()
      }

      if (addListeners()) {
        finish().catch(reject)
        return
      }

      sdk.event.add('core:moduleInit', async module => {
        if (module?.name !== PRESCRIPTION_MODULE) return
        try { await finish() } catch (error) { reject(error) }
      })
    })
  }
  return moduleInitPromise
}

export function MemedPrescriptionPanel({ patient, encounterId = '', scriptUrl, environment = 'homologacao', profile, clinicName, onClose, onRecorded }) {
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [eventStatus, setEventStatus] = useState('idle')

  useEffect(() => {
    let disposed = false
    async function boot() {
      try {
        const { token } = await getMemedToken()
        if (disposed) return
        const clinic = profile?.clinic || {}
        const workplace = {
          id:'surgimetrics-clinica',
          nome:clinicName || clinic.tradeName || clinic.legalName || 'SurgiMetrics',
          endereco:clinic.addressLine || '', cidade:clinic.city || '', uf:clinic.state || '', telefone:clinic.phone || '',
        }
        const hub = await ensureMemedScript(scriptUrl, token)
        activeContext = { patientId:patient.id, encounterId, onRecorded, onEventStatus:(nextStatus, eventError) => {
          setEventStatus(nextStatus)
          if (nextStatus === 'error') setError(`A Memed confirmou a ação, mas o registro não foi salvo no prontuário. ${eventError?.message || 'Tente novamente ou feche e reabra a prescrição.'}`)
        } }
        const lifecycle = registerMemedLifecycle(hub, workplace)
        await hub.command.send(PRESCRIPTION_MODULE, 'setPaciente', {
          idExterno:`surgimetrics-${environment === 'homologacao' ? 'hom-' : ''}${patient.id}`,
          nome:patient.full_name, sexo:patient.sex || 'Não informado',
          ...(digits(patient.cpf) ? { cpf:digits(patient.cpf) } : {}),
          ...(dateBR(patient.date_of_birth) ? { data_nascimento:dateBR(patient.date_of_birth) } : {}),
          ...(digits(patient.phone) ? { telefone:digits(patient.phone) } : {}),
          ...(patient.email ? { email:patient.email } : {}),
          ...(patientResidentialAddress(patient) ? { endereco:patientResidentialAddress(patient) } : {}),
          ...(patient.address_city ? { cidade:patient.address_city } : {}),
        })
        await hub.module?.show?.(PRESCRIPTION_MODULE)
        await lifecycle
        if (!disposed) setStatus('ready')
      } catch (bootError) {
        if (!disposed) { setStatus('error'); setError(bootError.message || 'Não foi possível abrir a prescrição Memed.') }
      }
    }
    boot()
    return () => { disposed = true; if (activeContext?.patientId === patient.id) activeContext = null }
  }, [encounterId, patient, scriptUrl, environment, profile, clinicName, onRecorded])

  return <div className="clinical-document-create-modal" role="dialog" aria-modal="true" aria-labelledby="memed-prescription-title">
    <div className="clinical-sign-document-dialog" style={{ maxWidth:'1180px', width:'min(96vw, 1180px)' }}>
      <header><div><span>Prescrição médica · Memed</span><h3 id="memed-prescription-title">Nova prescrição</h3><p>Paciente selecionado: <strong>{patient.full_name}</strong>. Para trocar de paciente, feche esta janela e abra a prescrição na ficha correta.</p></div><button type="button" onClick={onClose} aria-label="Fechar">×</button></header>
      <div className="clinical-sign-document-dialog__body">
        <div role="status" aria-live="polite" style={{ marginBottom:'12px', padding:'12px 14px', border:'1px solid rgba(76, 143, 255, .35)', borderRadius:'10px', background:'rgba(31, 71, 135, .16)' }}>
          <strong>Como concluir</strong>
          <span style={{ display:'block', marginTop:'4px' }}>1. Pesquise e adicione o medicamento · 2. Preencha posologia e quantidade · 3. Clique em <strong>Gerar Prescrição</strong> dentro do módulo Memed e conclua a assinatura/entrega por lá.</span>
        </div>
        {status === 'loading' && <div className="clinical-loading">Carregando o módulo oficial da Memed…</div>}
        {status === 'error' && <div className="clinical-form-error" role="alert">{error}</div>}
        {eventStatus === 'recording' && <div className="clinical-loading" role="status">Receita emitida no Memed. Registrando o documento no prontuário…</div>}
        {eventStatus === 'error' && <div className="clinical-form-error" role="alert">{error}</div>}
        <div id="memed-prescricao" style={{ minWidth:'820px', minHeight:'700px', width:'100%' }} />
      </div>
    </div>
  </div>
}

function patientResidentialAddress(patient = {}) {
  return [[patient.address_street, patient.address_number].filter(Boolean).join(', '), patient.address_complement, patient.address_district, [patient.address_city, patient.address_state].filter(Boolean).join(' / ')].filter(Boolean).join(' · ')
}
