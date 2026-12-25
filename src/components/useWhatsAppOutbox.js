import { useCallback, useEffect, useRef, useState } from 'react'
import { uploadWhatsAppMedia } from '../lib/whatsappUpload.js'
import { whatsappRequest } from '../lib/whatsappInboxApi.js'

// Mensagens saindo. Elas aparecem na conversa na hora, em ordem, e só saem daqui
// quando a versão gravada chega. O mesmo código de envio vale para as repetições,
// então tentar de novo nunca manda a mensagem duas vezes.
export function useWhatsAppOutbox(ownerId, onSaved) {
  const [outbox, setOutbox] = useState([])
  const chainsRef = useRef(new Map()), aliveRef = useRef(true), savedRef = useRef(onSaved)
  savedRef.current = onSaved
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false } }, [])

  const patch = useCallback((requestId, change) => aliveRef.current && setOutbox(items => items.map(item => item.requestId === requestId ? { ...item, ...change } : item)), [])
  const remove = useCallback(requestId => aliveRef.current && setOutbox(items => items.filter(item => {
    if (item.requestId !== requestId) return true
    if (item.media_url?.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(item.media_url), 30_000)
    return false
  })), [])

  const deliver = useCallback(async item => {
    try {
      if (item.file && !item.uploaded) item.uploaded = await uploadWhatsAppMedia(item.file, ownerId, { type:item.msg_type })
      const { target, uploaded } = item
      const result = await whatsappRequest('message', { body:{
        patientId:target.patientId, contactId:target.contactId, phone:target.phone, chatLid:target.chatLid, contactPhone:target.contactPhone, isGroup:target.isGroup,
        conversationNumberId:target.conversationMessageId ? item.whatsapp_number_id : undefined, conversationMessageId:target.conversationMessageId,
        whatsappNumberId:item.whatsapp_number_id, requestId:item.requestId, quotedMessageId:item.quotedMessageId || undefined,
        ...(uploaded ? { type:uploaded.type, mediaUrl:uploaded.url, mediaMime:uploaded.mime, fileName:uploaded.fileName, caption:item.caption || '' } : { text:item.body }),
      } })
      if (result.pending) { patch(item.requestId, { status:'unconfirmed', error:'', uploaded:item.uploaded }); return }
      await savedRef.current?.(result.messageId)
      remove(item.requestId)
    } catch (error) {
      patch(item.requestId, { status:'failed', error:error.status || item.file && !item.uploaded ? error.message : 'Sem conexão com a internet.', uploaded:item.uploaded })
    }
  }, [ownerId, patch, remove])

  const enqueue = useCallback(item => {
    const previous = chainsRef.current.get(item.key) || Promise.resolve()
    const next = previous.then(() => deliver(item))
    chainsRef.current.set(item.key, next)
    return next
  }, [deliver])

  const send = useCallback(({ key, numberId, target, text = '', file = null, type = 'text', quoted = null }) => {
    const requestId = crypto.randomUUID()
    const item = {
      id:`local-${requestId}`, requestId, key, target, whatsapp_number_id:numberId, direction:'outbound', status:'pending', created_at:new Date().toISOString(),
      msg_type:type, body:file ? text || (type === 'document' ? file.name : '') : text, caption:file ? text : '', file, media_url:file ? URL.createObjectURL(file) : null,
      quotedMessageId:quoted?.id || null, quoted_provider_message_id:quoted?.provider_message_id || null, quoted_text:quoted?.body || null, phone:target.phone, is_group:target.isGroup, local:true,
    }
    setOutbox(items => [...items, item])
    enqueue(item)
  }, [enqueue])

  // "Não chegou": a pessoa conferiu no celular, então o servidor libera o reenvio.
  const retry = useCallback(async item => {
    patch(item.requestId, { status:'pending', error:'' })
    if (item.status === 'unconfirmed') {
      try {
        await whatsappRequest('resolve-send-request', { body:{ requestId:item.requestId, whatsappNumberId:item.whatsapp_number_id, resolution:'not_sent' } })
      } catch (error) {
        if (error.body?.messageId) { await savedRef.current?.(error.body.messageId); remove(item.requestId); return }
        patch(item.requestId, { status:'unconfirmed', error:error.message }); return
      }
    }
    enqueue({ ...item, status:'pending', error:'' })
  }, [enqueue, patch, remove])

  // Fechar a aba no meio de um envio interrompe o arquivo que ainda está subindo.
  const sending = outbox.some(item => item.status === 'pending')
  useEffect(() => {
    if (!sending) return undefined
    const warn = event => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [sending])

  return { outbox, send, retry, discard:remove }
}
