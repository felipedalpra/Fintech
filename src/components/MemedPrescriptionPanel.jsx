import { useEffect, useState } from 'react'
import { getMemedToken, recordMemedEvent } from '../lib/memedClient.js'

function digits(value) { return String(value || '').replace(/\D/g, '') }
function dateBR(value) {
  if (!value) return undefined
  const [year, month, day] = String(value).slice(0, 10).split('-')
  return year && month && day ? `${day}/${month}/${year}` : undefined
}

export function MemedPrescriptionPanel({ patient, encounterId = '', scriptUrl, onClose, onRecorded }) {
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')

  useEffect(() => {
    let disposed = false
    let script
    async function boot() {
      try {
        const { token } = await getMemedToken()
        if (disposed) return
        const containerId = `memed-prescricao-${patient.id}`
        script = document.createElement('script')
        script.src = scriptUrl
        script.dataset.token = token
        script.dataset.container = containerId
        script.addEventListener('load', async () => {
          try {
            const hub = window.MdHub
            if (!hub?.command?.send) throw new Error('Módulo oficial da Memed não carregou corretamente.')
            await hub.command.send('plataforma.prescricao', 'setPaciente', {
              idExterno:patient.id,
              nome:patient.full_name,
              sexo:patient.sex || 'Não informado',
              ...(digits(patient.cpf) ? { cpf:digits(patient.cpf) } : {}),
              ...(dateBR(patient.date_of_birth) ? { data_nascimento:dateBR(patient.date_of_birth) } : {}),
              ...(digits(patient.phone) ? { telefone:digits(patient.phone) } : {}),
              ...(patient.email ? { email:patient.email } : {}),
              ...(patientResidentialAddress(patient) ? { endereco:patientResidentialAddress(patient) } : {}),
              ...(patient.address_city ? { cidade:patient.address_city } : {}),
            })
            if (disposed) return
            const eventApi = window.MdHub?.event
            eventApi?.add?.('prescricaoImpressa', payload => {
              Promise.resolve(recordMemedEvent({ patientId:patient.id, encounterId, eventType:'prescricaoImpressa', payload }))
                .then(result => { if (!disposed) onRecorded?.(result) }).catch(() => {})
            })
            eventApi?.add?.('prescricaoExcluida', prescriptionId => {
              Promise.resolve(recordMemedEvent({ patientId:patient.id, encounterId, eventType:'prescricaoExcluida', payload:{ prescriptionUuid:prescriptionId } }))
                .then(result => { if (!disposed) onRecorded?.(result) }).catch(() => {})
            })
            await hub.module?.show?.('plataforma.prescricao')
            if (!disposed) setStatus('ready')
          } catch (bootError) {
            if (!disposed) { setStatus('error'); setError(bootError.message || 'Não foi possível abrir a prescrição Memed.') }
          }
        })
        script.addEventListener('error', () => { if (!disposed) { setStatus('error'); setError('Não foi possível carregar o módulo oficial da Memed.') } })
        document.body.appendChild(script)
      } catch (bootError) {
        if (!disposed) { setStatus('error'); setError(bootError.message || 'Não foi possível obter a sessão da Memed.') }
      }
    }
    boot()
    return () => {
      disposed = true
      try { window.MdHub?.command?.send?.('plataforma.sdk', 'logout') } catch {}
      script?.remove()
    }
  }, [encounterId, patient, scriptUrl, onRecorded])

  return <div className="clinical-document-create-modal" role="dialog" aria-modal="true" aria-labelledby="memed-prescription-title">
    <div className="clinical-sign-document-dialog" style={{ maxWidth: '1180px', width:'min(96vw, 1180px)' }}>
      <header><div><span>Prescrição médica · Memed</span><h3 id="memed-prescription-title">Nova prescrição</h3><p>Paciente: {patient.full_name}. O certificado e a assinatura são tratados pelo módulo oficial.</p></div><button type="button" onClick={onClose} aria-label="Fechar">×</button></header>
      <div className="clinical-sign-document-dialog__body">
        {status === 'loading' && <div className="clinical-loading">Carregando o módulo oficial da Memed…</div>}
        {status === 'error' && <div className="clinical-form-error" role="alert">{error}</div>}
        <div id={`memed-prescricao-${patient.id}`} style={{ minWidth:'820px', minHeight:'700px', width:'100%' }} />
      </div>
    </div>
  </div>
}

function patientResidentialAddress(patient = {}) {
  return [
    [patient.address_street, patient.address_number].filter(Boolean).join(', '),
    patient.address_complement, patient.address_district,
    [patient.address_city, patient.address_state].filter(Boolean).join(' / '),
  ].filter(Boolean).join(' · ')
}
