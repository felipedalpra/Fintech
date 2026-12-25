import { useCallback, useEffect, useState } from 'react'
import { whatsappRequest } from '../lib/whatsappInboxApi.js'

const PRIVATE_PREFIXES = ['storage://wa-media-inbound/', 'storage://wa-media/']

export function isPrivateWhatsAppMedia(url) {
  return PRIVATE_PREFIXES.some(prefix => String(url || '').startsWith(prefix))
}

// Uma conversa pode ter dezenas de fotos: os pedidos do mesmo instante viram um
// só, e o endereço (válido por 5 min) é reaproveitado ao voltar para a conversa.
const cache = new Map(), waiting = new Map()
let timer = null

async function flush() {
  timer = null
  const ids = [...waiting.keys()].slice(0, 50), jobs = new Map(ids.map(id => [id, waiting.get(id)]))
  ids.forEach(id => waiting.delete(id))
  if (waiting.size) timer = setTimeout(flush, 0)
  try {
    const { urls = {}, expiresIn = 300 } = await whatsappRequest('media-url', { body:{ messageIds:ids } })
    for (const [id, job] of jobs) {
      if (!urls[id]) { job.reject(new Error('Mídia indisponível.')); continue }
      cache.set(id, { url:urls[id], expires:Date.now() + (expiresIn - 30) * 1000 })
      job.resolve(urls[id])
    }
  } catch (error) { for (const job of jobs.values()) job.reject(error) }
}

export function signedWhatsAppMediaUrl(messageId, { fresh = false } = {}) {
  const known = cache.get(messageId)
  if (!fresh && known && known.expires > Date.now()) return Promise.resolve(known.url)
  if (!waiting.has(messageId)) {
    const job = {}
    job.promise = new Promise((resolve, reject) => { Object.assign(job, { resolve, reject }) })
    waiting.set(messageId, job)
    timer ||= setTimeout(flush, 20)
  }
  return waiting.get(messageId).promise
}

// children(url, onError): quando o endereço vence no meio do uso, pede outro uma vez.
export function WhatsAppMedia({ message, children, fallback = null, loading = fallback }) {
  const reference = message?.media_url || '', privateMedia = isPrivateWhatsAppMedia(reference)
  const [url, setUrl] = useState(() => privateMedia ? '' : reference), [failed, setFailed] = useState(false), [retried, setRetried] = useState(false)

  useEffect(() => {
    let active = true
    setFailed(false); setRetried(false); setUrl(privateMedia ? '' : reference)
    if (privateMedia) signedWhatsAppMediaUrl(message.id).then(next => { if (active) setUrl(next) }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [message?.id, reference, privateMedia])

  const onError = useCallback(() => {
    if (!privateMedia || retried) { setFailed(true); return }
    setRetried(true)
    signedWhatsAppMediaUrl(message.id, { fresh:true }).then(setUrl, () => setFailed(true))
  }, [message?.id, privateMedia, retried])

  if (failed) return fallback
  if (!url) return loading
  return children(url, onError)
}
