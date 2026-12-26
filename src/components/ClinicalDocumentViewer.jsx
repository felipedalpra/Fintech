import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getMemedDocumentLink } from '../lib/memedClient.js'
import { buildClinicalDocumentPrintHtml, clinicalDocumentTypeLabel, patientResidentialAddress, professionalRegistration } from '../lib/clinicalDocuments.js'
import { clinicalDocumentSignature, isMemedDocument } from '../lib/memedDocumentState.js'
import { uploadWhatsAppMedia } from '../lib/whatsappUpload.js'
import { whatsappRequest } from '../lib/whatsappInboxApi.js'
import { isWhatsAppNumberAvailable } from '../lib/whatsappNumberAvailability.js'
import { formatPhone, isValidPhone } from '../lib/formFieldStandards.js'
import { ClinicalIcon } from './ClinicalIcons.jsx'
import { WhatsAppGlyph } from './WhatsAppGlyph.jsx'
import './ClinicalDocumentViewer.css'

function dateLabel(value) {
  return value ? new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : 'Data não informada'
}

async function fetchPdf(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('O arquivo não pôde ser carregado. Tente de novo em instantes.')
  const blob = await response.blob()
  if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('O arquivo recebido não é um PDF válido. Tente de novo em instantes.')
  if (blob.type.includes('pdf')) return blob
  return new Blob([blob], { type:'application/pdf' })
}

function fileNameFor(title, patientName) {
  return `${[title, patientName].filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}.pdf`
}

// Todo documento do paciente abre aqui, sem sair da plataforma. `loadFileUrl`
// é usado por anexos, que registram a visualização na auditoria.
export function ClinicalDocumentViewer({ record, patient, ownerId = '', logoDataUrl = '', loadFileUrl = null, title:customTitle = '', onClose }) {
  const memed = !loadFileUrl && isMemedDocument(record)
  const internal = !memed && !loadFileUrl
  const [state, setState] = useState({ status:internal ? 'html' : 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [sharing, setSharing] = useState(false)
  const frameRef = useRef(null)
  const dialogRef = useRef(null)
  const loadFileUrlRef = useRef(loadFileUrl)
  loadFileUrlRef.current = loadFileUrl
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const title = customTitle || (memed ? 'Prescrição' : clinicalDocumentTypeLabel(record.document_type))
  const patientName = record.patient_name || record.patientName || patient?.full_name || 'Paciente'
  const items = memed ? record.document_data?.prescription?.items || [] : []
  const signature = memed ? clinicalDocumentSignature(state.signed === undefined ? record : { ...record, memedSigned:state.signed ?? record.memedSigned }) : null

  useEffect(() => {
    const previousFocus = document.activeElement
    const dialog = dialogRef.current
    dialog?.querySelector('[data-close]')?.focus()
    const keydown = event => {
      if (event.key === 'Escape') { event.stopPropagation(); onCloseRef.current(); return }
      if (event.key !== 'Tab') return
      const focusable = [...dialog.querySelectorAll('button:not([disabled]), a[href], select, textarea, iframe')]
      const first = focusable[0], last = focusable.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    dialog?.addEventListener('keydown', keydown)
    return () => { dialog?.removeEventListener('keydown', keydown); if (previousFocus?.isConnected) previousFocus.focus?.() }
  }, [])

  useEffect(() => {
    if (internal) return undefined
    let active = true
    let objectUrl = ''
    setState({ status:'loading' })
    async function load() {
      try {
        const link = memed ? await getMemedDocumentLink(record.id) : { kind:'pdf', url:await loadFileUrlRef.current() }
        if (!active) return
        if (link.kind === 'page') { setState({ status:'page', url:link.url, unlockCode:link.unlockCode, signed:link.signed }); return }
        if (!link.url) throw new Error('O arquivo não está disponível agora.')
        const blob = await fetchPdf(link.url)
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setState({ status:'pdf', blob, objectUrl, signed:link.signed })
      } catch (error) {
        if (active) setState({ status:'error', message:error.message || 'Não foi possível abrir o documento agora.' })
      }
    }
    load()
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [record.id, attempt])

  const html = internal ? buildClinicalDocumentPrintHtml({
    ...record,
    patient_name:patientName,
    patient_cpf:record.patient_cpf || patient?.cpf || '',
    patient_address:record.patient_address || patientResidentialAddress(patient || {}),
  }, { logoDataUrl }) : ''
  const fileName = record.file_name || fileNameFor(title, patientName)
  const print = () => { frameRef.current?.contentWindow?.focus(); frameRef.current?.contentWindow?.print() }

  return createPortal(<div className="doc-viewer" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section ref={dialogRef} className="doc-viewer__dialog" role="dialog" aria-modal="true" aria-labelledby="doc-viewer-title">
      <header>
        <div>
          <h2 id="doc-viewer-title">{title}</h2>
          <p>{patientName}, {dateLabel(record.issue_date || record.captured_on)}</p>
          {signature && <span className={`doc-status is-${signature.status}`}>{signature.label}</span>}
        </div>
        <button type="button" data-close onClick={onClose} aria-label="Fechar"><ClinicalIcon name="close" size={20} /></button>
      </header>

      <div className="doc-viewer__actions">
        {(state.status === 'pdf' || state.status === 'html') && <button type="button" className={state.status === 'html' ? 'is-primary' : ''} onClick={print}><ClinicalIcon name="print" size={18} />{state.status === 'html' ? 'Imprimir ou salvar PDF' : 'Imprimir'}</button>}
        {state.status === 'pdf' && <>
          <a href={state.objectUrl} download={fileName}><ClinicalIcon name="download" size={18} />Baixar</a>
          <button type="button" className="is-primary" aria-expanded={sharing} onClick={() => setSharing(value => !value)}><WhatsAppGlyph size={16} />Enviar pelo WhatsApp</button>
        </>}
      </div>

      {sharing && state.status === 'pdf' && <ShareByWhatsApp blob={state.blob} fileName={fileName} patient={patient} patientName={patientName} ownerId={ownerId} title={title} unsigned={signature?.status === 'unsigned'} onClose={() => setSharing(false)} />}

      <div className="doc-viewer__page">
        {state.status === 'loading' && <div className="doc-viewer__state" role="status"><ClinicalIcon name="spinner" size={26} /><p>Abrindo o documento…</p></div>}
        {state.status === 'pdf' && <>
          <iframe ref={frameRef} src={state.objectUrl} title={`${title} de ${patientName}`} />
          <a className="doc-viewer__mobile-open" href={state.objectUrl} target="_blank" rel="noopener">Abrir o PDF em tela cheia</a>
        </>}
        {state.status === 'html' && <iframe ref={frameRef} srcDoc={html} sandbox="allow-same-origin allow-modals" title={`${title} de ${patientName}`} />}
        {(state.status === 'page' || (state.status === 'error' && memed)) && <div className="doc-viewer__items">
          <p className="doc-viewer__note">{state.status === 'page' ? 'O PDF ainda não chegou da Memed. Estes são os itens guardados no prontuário.' : `${state.message} Estes são os itens guardados no prontuário.`}</p>
          {items.length > 0 ? <ol>{items.map((item, index) => <li key={`${item.id || 'item'}-${index}`}><strong>{item.name || 'Item sem nome'}</strong>{item.quantity ? <span>{[item.quantity, item.unit].filter(Boolean).join(' ')}</span> : null}{item.directions && <p>{item.directions}</p>}</li>)}</ol> : <p>A Memed não informou os itens desta receita.</p>}
          <p className="doc-viewer__author">{record.author_name} {professionalRegistration(record)}</p>
          <div>
            <button type="button" onClick={() => setAttempt(value => value + 1)}>Buscar o PDF de novo</button>
            {state.url && <a href={state.url} target="_blank" rel="noopener noreferrer">Abrir no site da Memed</a>}
          </div>
          {state.unlockCode && <p>Código de desbloqueio: <strong>{state.unlockCode}</strong></p>}
        </div>}
        {state.status === 'error' && !memed && <div className="doc-viewer__state" role="alert"><ClinicalIcon name="alert" size={26} /><p>{state.message}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Tentar de novo</button></div>}
      </div>
    </section>
  </div>, document.body)
}

const shareLabel = title => /prescri|receit/i.test(title) ? 'a sua receita' : /exame/i.test(title) ? 'o seu pedido de exames' : 'o seu documento'

// O envio é sempre um gesto de quem está atendendo: mostra para quem vai, por
// qual número, e só envia no botão.
function ShareByWhatsApp({ blob, fileName, patient, patientName, ownerId, title, unsigned, onClose }) {
  const phone = String(patient?.phone || '').replace(/\D/g, '')
  const phoneOk = Boolean(phone) && isValidPhone(patient.phone)
  const [numbers, setNumbers] = useState(null)
  const [numberId, setNumberId] = useState('')
  const [caption, setCaption] = useState(`Olá, ${patientName.trim().split(/\s+/)[0]}. Segue ${shareLabel(title)}.`)
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const attemptRef = useRef({ requestId:crypto.randomUUID(), uploaded:null })

  useEffect(() => {
    let active = true
    whatsappRequest('list-numbers').then(result => {
      if (!active) return
      const available = (result.numbers || []).filter(isWhatsAppNumberAvailable)
      setNumbers(available)
      setNumberId(available[0]?.id || '')
    }).catch(nextError => { if (active) { setNumbers([]); setError(nextError.message) } })
    return () => { active = false }
  }, [])

  async function send() {
    setStatus('sending')
    setError('')
    try {
      const current = attemptRef.current
      // Mesmo identificador na nova tentativa: o servidor não envia duas vezes.
      if (!current.uploaded) current.uploaded = await uploadWhatsAppMedia(new File([blob], fileName, { type:'application/pdf' }), ownerId, { type:'document' })
      const result = await whatsappRequest('message', { body:{
        patientId:patient.id, phone:patient.phone, whatsappNumberId:numberId, requestId:current.requestId,
        type:'document', mediaUrl:current.uploaded.url, mediaMime:'application/pdf', fileName, caption,
      } })
      setStatus(result.pending ? 'unconfirmed' : 'sent')
    } catch (nextError) {
      setStatus('idle')
      setError(nextError.message || 'Não foi possível enviar.')
    }
  }

  if (status === 'sent') return <div className="doc-share is-ok" role="status"><ClinicalIcon name="check-circle" size={20} /><p>Enviado para {patientName}. A conversa está em WhatsApp.</p><button type="button" onClick={onClose}>Fechar</button></div>
  if (status === 'unconfirmed') return <div className="doc-share" role="status"><p>O WhatsApp ainda não confirmou o envio. Confira a conversa antes de enviar de novo.</p><button type="button" onClick={onClose}>Fechar</button></div>
  if (!phoneOk) return <div className="doc-share" role="status"><p>{phone ? 'O telefone deste paciente parece incompleto.' : 'Este paciente não tem telefone.'} Corrija em Relacionamento, Pacientes, para enviar.</p></div>
  if (!numbers) return <div className="doc-share" role="status"><p>Verificando os números da clínica…</p></div>
  if (!numbers.length) return <div className="doc-share" role="alert"><p>{error || 'Nenhum número de WhatsApp disponível para você agora.'}</p></div>
  return <form className="doc-share" onSubmit={event => { event.preventDefault(); send() }}>
    <p>Enviar para <strong>{patientName}</strong> no número <strong>{formatPhone(patient.phone)}</strong>.</p>
    {unsigned && <p className="is-warn">A Memed informa que esta receita ainda não tem assinatura digital.</p>}
    <label>Sai pelo WhatsApp<select value={numberId} onChange={event => setNumberId(event.target.value)}>{numbers.map(number => <option key={number.id} value={number.id}>{number.label || formatPhone(number.phone_number || '')}</option>)}</select></label>
    <label>Mensagem<textarea rows="2" value={caption} maxLength={900} onChange={event => setCaption(event.target.value)} /></label>
    {error && <p className="is-bad" role="alert">{error}</p>}
    <div><button type="button" onClick={onClose}>Cancelar</button><button type="submit" className="is-primary" disabled={status === 'sending' || !numberId}>{status === 'sending' ? 'Enviando…' : 'Enviar agora'}</button></div>
  </form>
}
