// Situação das receitas da Memed a partir dos eventos do provedor. O documento
// emitido é imutável no banco, então o arquivo, a assinatura e a exclusão ficam
// em `clinical_document_provider_events` e são somados aqui na leitura.
export const MEMED_EVENT_COLUMNS = 'id,document_id,event_type,signed:event_data->signed,pdf_asset_id:event_data->>pdf_asset_id'
export const MEMED_STATE_EVENTS = ['document_file', 'prescricaoExcluida']

export function isMemedDocument(document = {}) {
  return document.provider === 'memed' || document.document_type === 'memed_prescription' || document.document_data?.provider === 'memed'
}

export function applyMemedEvents(documents = [], events = []) {
  const deleted = new Set()
  const files = new Map()
  for (const event of events || []) {
    if (!event?.document_id) continue
    if (event.event_type === 'prescricaoExcluida') deleted.add(event.document_id)
    if (event.event_type === 'document_file') files.set(event.document_id, event)
  }
  return (documents || []).filter(document => !deleted.has(document.id)).map(document => {
    if (!isMemedDocument(document)) return document
    const file = files.get(document.id)
    return {
      ...document,
      memedSigned:file?.signed ?? document.document_data?.signed ?? null,
      memedAssetId:file?.pdf_asset_id || document.document_data?.pdf_asset_id || null,
    }
  })
}

// Só diz "assinada" quando a Memed confirmou.
export function clinicalDocumentSignature(document = {}) {
  if (!isMemedDocument(document)) return { status:'manual', label:'Disponível para impressão' }
  if (document.memedSigned === true) return { status:'signed', label:'Assinada digitalmente' }
  if (document.memedSigned === false) return { status:'unsigned', label:'Emitida, sem assinatura digital' }
  return { status:'issued', label:'Emitida pela Memed' }
}
