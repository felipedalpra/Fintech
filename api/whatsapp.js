// api/whatsapp.js — endpoint consolidado de WhatsApp (1 função serverless, limite Hobby da Vercel).
// Multi-número: cada número (whatsapp_numbers) tem suas credenciais Z-API, lidas no servidor.
// Roteado por ?action=message (enviar, autenticado) | ?action=webhook (receber do provider).
//   webhook por número: /api/whatsapp?action=webhook&number=<id>&token=<webhook_secret>
import { createClient } from '@supabase/supabase-js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  configureProviderWebhook,
  connectEvolutionInstance,
  createEvolutionInstance,
  downloadProviderMedia,
  listProviderChats,
  listProviderMessages,
  logoutProviderInstance,
  providerAvailable,
  providerReady,
  resolveProviderPhoneLids,
  sendProviderMedia,
  sendProviderReaction,
  sendProviderText,
  testProviderConnection,
  whatsappProvider,
  fetchProviderChatProfile,
} from './_lib/whatsappProvider.js'
import { refreshChatProfiles } from './_lib/whatsappChatProfiles.js'
import { evolutionConfig, evolutionInstanceMissing } from './_lib/evolutionClient.js'
import { buildConnectionHealthPatch, connectionHealthOrderFilter, parseEvolutionConnectionState, shouldProcessWebhookPayload } from './_lib/evolutionConnection.js'
import { isReplayableWebhookEvent, WEBHOOK_REPLAY_MAX_AGE_MS, WEBHOOK_REPLAY_MAX_ATTEMPTS } from './_lib/whatsappWebhookQueue.js'
import {
  matchPatientId,
  clinicWhatsAppMediaPath,
  normalizePhone,
  normalizeWhatsAppAddress,
  normalizeWhatsAppLid,
  parseEvolutionMessageChange,
  parseProviderIncomingMessage,
  parseProviderMessageStatuses,
  providerWebhookMetadata,
  redactWebhookPayload,
} from './_lib/whatsapp.js'
import { shouldRunAI, buildSuggestionInput, parseSuggestionResult } from './_lib/stageSuggest.js'
import { classifyStageWithAI } from './_lib/stageSuggestClient.js'
import { conversationReferenceMatches, existingSendRequestAction, normalizeWhatsAppRequestId, payloadCollisionAction, providerFailureIsDefinitive, whatsappSendRequestFingerprint } from './_lib/whatsappSendRequest.js'
import { parseLeadgenWebhook, verifyWebhookSignature, mapLeadFields, fetchLeadData } from './_lib/meta.js'
import { decryptPayload, encryptPayload } from './_lib/secureProfile.js'
import { signState, verifyState } from './_lib/oauthState.js'
import {
  buildMetaAuthUrl,
  computeMetaTokenExpiresAt,
  exchangeMetaCode,
  exchangeMetaLongLivedToken,
  fetchMetaGrantedAdAccounts,
  fetchMetaGrantedPages,
  getMetaOAuthConfig,
  isMetaOAuthConfigured,
  resolveMetaConnectionSelection,
  revokeMetaToken,
} from './_lib/metaOAuth.js'
import { clearMetaDataCache, fetchMetaAudience, shouldClearMetaCache, syncMetaInsights, validateMetaSyncRange } from './_lib/metaInsights.js'
import { enforceRateLimit, rateLimitResponse, recordSecurityEvent } from './_lib/securityControls.js'
import { runWhatsAppAutomations, todayInBRT } from './_lib/whatsappAutomations.js'

export const config = {
  api: {
    // A assinatura da Meta é calculada sobre os bytes exatos recebidos.
    // Como este endpoint também atende WhatsApp, o corpo é lido e convertido abaixo para todos os POSTs.
    bodyParser: false,
  },
}

const MAX_BODY_BYTES = 1_000_000
const MAX_WHATSAPP_MEDIA_BYTES = 16 * 1024 * 1024
const INBOUND_MEDIA_BUCKET = 'wa-media-inbound'
const INBOUND_MEDIA_PREFIX = `storage://${INBOUND_MEDIA_BUCKET}/`
const OUTBOUND_MEDIA_BUCKET = 'wa-media'
const MEDIA_PENDING_MARKER = '[whatsapp-media-pending]'
const MEDIA_PROCESSING_MARKER = '[whatsapp-media-processing]'
const MEDIA_QUEUE_MAX_ATTEMPTS = 5
const QUEUE_EVENT_FIELDS = 'id, user_id, whatsapp_number_id, payload, attempts, processing_status, error_message, received_at'
// Uma função interrompida no meio do download deixa o evento "em andamento". O
// limite da função é 60 s: depois de 10 min ninguém mais está trabalhando nele.
const MEDIA_PROCESSING_STALE_MS = 10 * 60 * 1000
const DEFAULT_WHATSAPP_WEBHOOK_BASE = 'https://www.surgimetrics.com.br/api/whatsapp?action=webhook'
const NUMBER_PROVIDER_FIELDS = 'id, user_id, label, phone, active, assigned_user_id, instance_url, api_token, webhook_secret, provider, provider_instance_name, connection_state, connected_at, last_health_at, last_webhook_at, last_webhook_event, webhook_verified_at, archived_at'
const MESSAGE_IDENTITY_FIELDS = ['is_group', 'chat_name', 'chat_photo', 'sender_name', 'sender_phone', 'sender_lid', 'sender_photo', 'chat_lid', 'contact_phone']
const PREVIOUS_MESSAGE_IDENTITY_FIELDS = MESSAGE_IDENTITY_FIELDS.filter(field => field !== 'sender_lid')

function withoutContactId(row) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'contact_id'))
}

function withoutMessageIdentity(row) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !MESSAGE_IDENTITY_FIELDS.includes(key)))
}

function withoutSenderLid(row) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'sender_lid'))
}

function withoutReactionFields(row) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !['reaction_emoji', 'reaction_target_provider_message_id'].includes(key)))
}

const QUOTE_FIELDS = ['quoted_provider_message_id', 'quoted_text']
function withoutQuoteFields(row) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !QUOTE_FIELDS.includes(key)))
}

function withoutProvider(row) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'provider'))
}

function missingMessageIdentitySchema(error) {
  return ['PGRST204', '42703'].includes(error?.code) && MESSAGE_IDENTITY_FIELDS.some(field => String(error.message || '').includes(field))
}

function missingMessageFields(error, fields) {
  return ['PGRST204', '42703'].includes(error?.code) && fields.some(field => String(error.message || '').includes(field))
}

function whatsappWebhookBase() {
  return String(process.env.WHATSAPP_WEBHOOK_BASE_URL || DEFAULT_WHATSAPP_WEBHOOK_BASE).trim()
}

function webhookUrlFor(number) {
  const url = new URL(whatsappWebhookBase())
  url.searchParams.set('action', 'webhook')
  url.searchParams.set('number', number.id)
  // Z-API não suporta header customizado; Evolution recebe o segredo no header.
  if (whatsappProvider(number) === 'zapi' && number.webhook_secret) url.searchParams.set('token', number.webhook_secret)
  return url.toString()
}

function providerColumnsMissing(error) {
  return ['PGRST204', '42703'].includes(error?.code)
    && ['provider', 'provider_instance_name', 'connection_state', 'archived_at'].some(field => String(error.message || '').includes(field))
}

function withLegacyProvider(number) {
  return number ? { provider: 'zapi', provider_instance_name: null, connection_state: 'unknown', archived_at: null, ...number } : number
}

// Campos que ?action=list-numbers manda pro navegador. Função nomeada e testada à
// parte justamente porque um campo esquecido aqui (ex.: archived_at) não dá erro
// nenhum — só faz a tela nunca enxergar a mudança, mesmo com o backend salvando
// certo. instance_url/api_token (segredos Z-API) e user_id (interno) ficam de fora
// de propósito.
export function serializeWhatsAppNumberForClient(number) {
  return {
    id: number.id,
    label: number.label,
    phone: number.phone,
    active: number.active,
    // Evolution autentica por header configurado no backend; o navegador não
    // precisa nem deve receber esse segredo. Z-API legado ainda usa o token na
    // URL exibida ao administrador.
    webhook_secret: whatsappProvider(number) === 'zapi' ? number.webhook_secret : null,
    assigned_user_id: number.assigned_user_id,
    provider: whatsappProvider(number),
    provider_instance_name: number.provider_instance_name,
    connection_state: number.connection_state,
    connected_at: number.connected_at,
    last_health_at: number.last_health_at,
    last_webhook_at: number.last_webhook_at,
    last_webhook_event: number.last_webhook_event,
    webhook_verified_at: number.webhook_verified_at,
    archived_at: number.archived_at,
  }
}

async function getWhatsAppNumber(supabase, id) {
  let result = await supabase.from('whatsapp_numbers').select(NUMBER_PROVIDER_FIELDS).eq('id', id).maybeSingle()
  if (providerColumnsMissing(result.error)) {
    result = await supabase.from('whatsapp_numbers')
      .select('id, user_id, label, phone, active, assigned_user_id, instance_url, api_token, webhook_secret')
      .eq('id', id)
      .maybeSingle()
  }
  return { ...result, data: withLegacyProvider(result.data) }
}

async function listWhatsAppNumbers(supabase, ownerId, { activeOnly = false } = {}) {
  let query = supabase.from('whatsapp_numbers').select(NUMBER_PROVIDER_FIELDS).eq('user_id', ownerId)
  if (activeOnly) query = query.eq('active', true)
  let result = await query
  if (providerColumnsMissing(result.error)) {
    query = supabase.from('whatsapp_numbers')
      .select('id, user_id, label, phone, active, assigned_user_id, instance_url, api_token, webhook_secret')
      .eq('user_id', ownerId)
    if (activeOnly) query = query.eq('active', true)
    result = await query
  }
  return { ...result, data: (result.data || []).map(withLegacyProvider) }
}

async function resolveClinicAdmin(supabase, user, ownerId) {
  if (user.id === ownerId) return true
  const { data: clinic } = await supabase.from('clinics').select('id').eq('owner_id', ownerId).maybeSingle()
  if (!clinic) return false
  const { data: adminMember } = await supabase.from('clinic_members')
    .select('id').eq('user_id', user.id).eq('clinic_id', clinic.id).eq('role', 'admin').maybeSingle()
  return Boolean(adminMember)
}

async function resolveWhatsAppManager(supabase, user, ownerId) {
  if (user.id === ownerId) return true
  const { data: clinic } = await supabase.from('clinics').select('id').eq('owner_id', ownerId).maybeSingle()
  if (!clinic) return false
  const { data: manager } = await supabase.from('clinic_members')
    .select('id').eq('user_id', user.id).eq('clinic_id', clinic.id).in('role', ['admin', 'gestao']).maybeSingle()
  return Boolean(manager)
}

async function authenticatedWhatsAppUser(req) {
  const auth = await authenticatedUser(req)
  if (auth.error) return auth
  return { ...auth, canManageAll: await resolveWhatsAppManager(auth.supabase, auth.user, auth.ownerId) }
}

function numberAccessDenied(number, auth) {
  return !number || number.user_id !== auth.ownerId || (!auth.canManageAll && number.assigned_user_id !== auth.user.id)
}

function evolutionInstanceName(ownerId) {
  const ownerPrefix = String(ownerId || '').replace(/-/g, '').slice(0, 10)
  const suffix = randomUUID().replace(/-/g, '').slice(0, 12)
  return `surgimetrics_${ownerPrefix}_${suffix}`
}

function secureWebhookSecret() {
  return randomBytes(32).toString('hex')
}

// Compatibilidade de deploy: se o código chegar antes da migração aditiva, a
// mensagem ainda é persistida no formato antigo em vez de ser perdida.
async function insertWhatsAppMessage(supabase, row, { selectId = false } = {}) {
  const run = payload => {
    let query = supabase.from('whatsapp_messages').insert(payload)
    if (selectId) query = query.select('id').single()
    return query
  }
  let payload = row
  let result = await run(payload)
  if (missingMessageFields(result.error, ['provider'])) {
    payload = withoutProvider(payload)
    result = await run(payload)
  }
  // Deploy tolerante à ordem: se só a coluna nova ainda não existe, preserva
  // todos os demais metadados de conversa/remetente já suportados pelo banco.
  if (missingMessageFields(result.error, ['contact_id'])) {
    payload = withoutContactId(payload)
    result = await run(payload)
  }
  if (missingMessageFields(result.error, ['sender_lid'])) {
    payload = withoutSenderLid(payload)
    result = await run(payload)
  }
  if (missingMessageFields(result.error, PREVIOUS_MESSAGE_IDENTITY_FIELDS)) {
    payload = withoutMessageIdentity(payload)
    result = await run(payload)
  }
  if (missingMessageFields(result.error, ['reaction_emoji', 'reaction_target_provider_message_id'])) {
    payload = withoutReactionFields(payload)
    result = await run(payload)
  }
  if (missingMessageFields(result.error, QUOTE_FIELDS)) {
    payload = withoutQuoteFields(payload)
    result = await run(payload)
  }
  return result
}

function webhookDedupKey(provider, eventType, rawBody, body) {
  const source = rawBody?.length ? rawBody : Buffer.from(JSON.stringify(body || {}))
  return createHash('sha256').update(provider).update('\n').update(eventType).update('\n').update(source).digest('hex')
}

function webhookEventTableMissing(error) {
  return ['42P01', 'PGRST204', 'PGRST205'].includes(error?.code)
    && String(error?.message || '').includes('whatsapp_webhook_events')
}

async function beginWebhookEvent(supabase, number, metadata, req) {
  if (req.replayAuditId) return { duplicate: false, id: req.replayAuditId, receivedAt:req.replayAuditReceivedAt || null, retry: true }
  const provider = whatsappProvider(number)
  const dedupKey = webhookDedupKey(provider, metadata.eventType, req.rawBody, req.body)
  const result = await supabase.from('whatsapp_webhook_events').insert({
    user_id: number.user_id,
    whatsapp_number_id: number.id,
    provider,
    provider_instance: metadata.instanceName,
    event_type: metadata.eventType,
    dedup_key: dedupKey,
    payload: redactWebhookPayload(req.body || {}),
  }).select('id, received_at').single()
  if (result.error?.code === '23505') {
    const existingResult = await supabase.from('whatsapp_webhook_events')
      .select('id, processing_status, attempts, received_at')
      .eq('whatsapp_number_id', number.id)
      .eq('dedup_key', dedupKey)
      .maybeSingle()
    if (existingResult.error) throw existingResult.error
    const existing = existingResult.data
    if (!existing) return { duplicate: true, id: null, receivedAt:null }

    // Falhas explícitas sempre podem ser reprocessadas. Um evento que ficou em
    // `received` por mais de um minuto é retomado depois de provável interrupção
    // da função; entregas concorrentes recentes continuam idempotentes.
    const staleReceived = existing.processing_status === 'received'
      && Date.now() - Date.parse(existing.received_at) > 60_000
    if (existing.processing_status === 'failed' || staleReceived) {
      const retryResult = await supabase.from('whatsapp_webhook_events').update({
        processing_status: 'received',
        attempts: Number(existing.attempts || 1) + 1,
        error_message: null,
        processed_at: null,
      })
        .eq('id', existing.id)
        .in('processing_status', existing.processing_status === 'failed' ? ['failed'] : ['received'])
        .select('id')
        .maybeSingle()
      if (retryResult.error) throw retryResult.error
      if (retryResult.data?.id) return { duplicate: false, id: retryResult.data.id, receivedAt:existing.received_at, retry: true }
    }
    return { duplicate: true, id: null, receivedAt:existing.received_at }
  }
  if (webhookEventTableMissing(result.error)) return { duplicate: false, id: null, receivedAt:null }
  if (result.error) throw result.error
  return { duplicate: false, id: result.data?.id || null, receivedAt:result.data?.received_at || null }
}

async function finishWebhookEvent(supabase, id, status, errorMessage = null) {
  if (!id) return
  const result = await supabase.from('whatsapp_webhook_events').update({
    processing_status: status,
    processed_at: status === 'processed' || status === 'ignored' ? new Date().toISOString() : null,
    error_message: errorMessage ? String(errorMessage).slice(0, 1000) : null,
  }).eq('id', id)
  if (result.error) console.error('whatsapp webhook event status update error:', result.error.message)
  return result
}

// A fila antiga pode estar em produção antes da migration que adiciona os
// estados media_pending/media_processing. Nesse caso o CHECK do banco rejeita
// a transição, mas o webhook ainda precisa deixar uma marca recuperável; sem
// isso a mensagem fica eternamente como "[Áudio]" e parece ter sido recebida.
async function markMediaPending(supabase, eventId) {
  const statusResult = await supabase.from('whatsapp_webhook_events').update({
    processing_status:'media_pending', processed_at:null, error_message:null,
  }).eq('id', eventId).eq('processing_status', 'received').select('id').maybeSingle()
  if (!statusResult.error && statusResult.data?.id) return { mode:'status' }

  const fallback = await supabase.from('whatsapp_webhook_events').update({
    error_message:MEDIA_PENDING_MARKER, processed_at:null,
  }).eq('id', eventId).eq('processing_status', 'received').select('id').maybeSingle()
  if (fallback.error || !fallback.data?.id) {
    throw statusResult.error || fallback.error || new Error('Não foi possível reservar a mídia para processamento.')
  }
  console.error('whatsapp media queue migration missing; using compatibility marker')
  return { mode:'marker' }
}

function inboundMediaExtension(mimetype, fileName) {
  const supplied = String(fileName || '').split('.').pop()?.toLowerCase()
  if (/^[a-z0-9]{1,8}$/.test(supplied || '')) return supplied
  const byMime = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
    'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm',
    'video/mp4': 'mp4', 'application/pdf': 'pdf',
  }
  return byMime[String(mimetype || '').split(';')[0].toLowerCase()] || 'bin'
}

async function persistInboundMedia(supabase, number, parsed) {
  if (parsed.msgType === 'text') return null
  const provider = whatsappProvider(number)
  const source = provider === 'evolution' ? parsed.providerMediaMessage : parsed.mediaUrl
  if (!source) throw new Error(`Evento de mídia ${provider} sem conteúdo recuperável.`)
  const media = await downloadProviderMedia(number, source)
  const encoded = String(media.base64).replace(/^data:[^;]+;base64,/, '')
  const bytes = Buffer.from(encoded, 'base64')
  if (!bytes.length) throw new Error('A mídia recebida está vazia.')
  if (bytes.length > MAX_WHATSAPP_MEDIA_BYTES) {
    const error = new Error('A mídia recebida excede 16 MB.')
    error.code = 'WHATSAPP_MEDIA_TOO_LARGE'
    throw error
  }
  const mimetype = String(media.mimetype || parsed.mediaMime || 'application/octet-stream').split(';')[0]
  const stableId = String(parsed.providerMessageId || webhookDedupKey(provider, 'media', null, source))
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 120)
  const extension = inboundMediaExtension(mimetype, media.fileName)
  const path = `${number.user_id}/incoming/${number.id}/${stableId || randomUUID()}.${extension}`
  const upload = await supabase.storage.from(INBOUND_MEDIA_BUCKET).upload(path, bytes, {
    contentType: mimetype,
    upsert: true,
  })
  if (upload.error) throw new Error(`Não foi possível preservar a mídia recebida: ${upload.error.message}`)
  return { mediaUrl: `${INBOUND_MEDIA_PREFIX}${path}`, mediaMime: mimetype }
}

// Continua depois de responder ao provider. Sem isto a foto ou o áudio só era
// baixado quando um administrador estivesse com a tela aberta.
function runAfterResponse(work) {
  const task = Promise.resolve().then(work).catch(error => console.error('whatsapp background task error:', error?.message))
  const waitUntil = globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.waitUntil
  if (waitUntil) waitUntil(task)
  return task
}

// Reapresenta ao recebimento um evento que chegou, mas cuja gravação foi
// interrompida. O código da mensagem é único, então repetir não duplica nada.
async function replayStoredEvent(supabase, number, event) {
  const claimed = await supabase.from('whatsapp_webhook_events').update({
    processing_status:'received', attempts:Number(event.attempts || 1) + 1, error_message:null, processed_at:null,
  }).eq('id', event.id).eq('processing_status', event.processing_status).eq('attempts', event.attempts).select('id').maybeSingle()
  if (claimed.error || !claimed.data) return 'skipped'
  const response = replayResponse()
  await handleWebhook({
    method:'POST',
    query:{ action:'webhook', number:number.id },
    headers:{ 'x-webhook-token':number.webhook_secret },
    body:event.payload || {},
    rawBody:Buffer.from(JSON.stringify(event.payload || {})),
    replayAuditId:event.id,
    replayAuditReceivedAt:event.received_at,
  }, response)
  return response.statusCode < 300 ? 'recovered' : 'failed'
}

// Processa mídias fora do webhook. O provider recebe o ACK assim que a mensagem
// textual/metadada estiver persistida; o payload bruto continua disponível para
// recuperar a mídia sem depender de uma nova entrega da Evolution.
export async function processWhatsAppMediaQueue({ limit = 20, ownerId = null, eventId = null } = {}) {
  const supabase = adminSupabase()
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50)
  let mediaQuery = supabase.from('whatsapp_webhook_events')
    .select(QUEUE_EVENT_FIELDS)
    .eq('processing_status', 'media_pending')
  if (ownerId) mediaQuery = mediaQuery.eq('user_id', ownerId)
  if (eventId) mediaQuery = mediaQuery.eq('id', eventId)
  const result = await mediaQuery
    .order('received_at', { ascending: true })
    .limit(safeLimit)
  if (result.error) throw result.error

  // Eventos interrompidos ou com falha voltam para a fila. O limite de
  // tentativas impede que os mais antigos ocupem a fila para sempre e escondam
  // os seguintes (foi assim que centenas de mensagens deixaram de aparecer).
  const lookup = configure => {
    let query = configure(supabase.from('whatsapp_webhook_events').select(QUEUE_EVENT_FIELDS))
      .lt('attempts', MEDIA_QUEUE_MAX_ATTEMPTS)
    if (ownerId) query = query.eq('user_id', ownerId)
    return query.order('received_at', { ascending:true }).limit(safeLimit)
  }
  const ago = ms => new Date(Date.now() - ms).toISOString()
  const recovery = eventId ? [] : await Promise.all([
    lookup(query => query.eq('processing_status', 'received').eq('error_message', MEDIA_PENDING_MARKER)),
    lookup(query => query.eq('processing_status', 'received').is('error_message', null).lt('received_at', ago(MEDIA_PROCESSING_STALE_MS))),
    lookup(query => query.eq('processing_status', 'received').eq('error_message', MEDIA_PROCESSING_MARKER).lt('received_at', ago(MEDIA_PROCESSING_STALE_MS))),
    lookup(query => query.eq('processing_status', 'media_processing').lt('received_at', ago(MEDIA_PROCESSING_STALE_MS))),
    lookup(query => query.eq('processing_status', 'failed').gte('received_at', ago(7 * 24 * 60 * 60 * 1000))),
  ])
  const failedLookup = recovery.find(item => item.error)
  if (failedLookup) throw failedLookup.error
  const events = [...(result.data || []), ...recovery.flatMap(item => item.data || [])]
    .filter((event, index, rows) => rows.findIndex(candidate => candidate.id === event.id) === index)

  const summary = { claimed:0, processed:0, recovered:0, failed:0, skipped:0 }
  const startedAt = Date.now()
  for (const event of events) {
    // A função tem 60 s. O que sobrar fica para a próxima passada, sem perder nada.
    if (Date.now() - startedAt > 25_000) break
    try {
      const { data:number } = await getWhatsAppNumber(supabase, event.whatsapp_number_id)
      if (!number) throw new Error('Número do evento de mídia não encontrado.')
      const parsed = parseProviderIncomingMessage(number.provider, event.payload || {})
      const isMedia = parsed && parsed.msgType !== 'text' && parsed.providerMessageId
      const stored = isMedia ? await supabase.from('whatsapp_messages').select('id')
        .eq('whatsapp_number_id', number.id).eq('provider_message_id', parsed.providerMessageId).limit(1).maybeSingle() : null
      if (stored?.error) throw stored.error
      if (!isMedia || !stored.data) {
        if (event.processing_status === 'media_pending' || event.error_message === MEDIA_PENDING_MARKER) {
          await finishWebhookEvent(supabase, event.id, 'processed', 'Mídia não encontrada no payload; mensagem preservada.')
          summary.skipped += 1
          continue
        }
        const outcome = await replayStoredEvent(supabase, number, event)
        summary[outcome] += 1
        continue
      }

      // Quem mudar a contagem de tentativas primeiro fica com o evento.
      const attempts = Number(event.attempts || 0)
      const claimed = await supabase.from('whatsapp_webhook_events').update({
        processing_status:'media_processing', error_message:null, processed_at:null, attempts:attempts + 1,
      }).eq('id', event.id).eq('processing_status', event.processing_status).eq('attempts', attempts).select('id').maybeSingle()
      if (claimed.error || !claimed.data) continue
      summary.claimed += 1

      const persistedMedia = await persistInboundMedia(supabase, number, parsed)
      const messageUpdate = await supabase.from('whatsapp_messages').update({
        msg_type: parsed.msgType,
        media_url: persistedMedia?.mediaUrl || null,
        media_mime: persistedMedia?.mediaMime || parsed.mediaMime || null,
      }).eq('user_id', number.user_id)
        .eq('whatsapp_number_id', number.id)
        .eq('provider', number.provider)
        .eq('provider_message_id', parsed.providerMessageId)
        .select('id').maybeSingle()
      if (messageUpdate.error) throw messageUpdate.error
      if (!messageUpdate.data) throw new Error('Mensagem de mídia ainda não foi persistida.')
      await finishWebhookEvent(supabase, event.id, 'processed')
      summary.processed += 1
    } catch (error) {
      if (error?.code === 'WHATSAPP_MEDIA_TOO_LARGE') {
        await finishWebhookEvent(supabase, event.id, 'processed', error.message)
        summary.skipped += 1
      } else {
        await finishWebhookEvent(supabase, event.id, 'failed', error.message)
        summary.failed += 1
      }
    }
  }
  return summary
}

async function ensureWhatsAppContact(supabase, {
  ownerId, whatsappNumberId, identityKey, phone = null, chatLid = null,
  name = null, photo = null, patientId = null,
}) {
  if (!ownerId || !whatsappNumberId || !identityKey) return null
  const { data, error } = await supabase.rpc('ensure_crm_whatsapp_contact', {
    p_owner: ownerId,
    p_whatsapp_number: whatsappNumberId,
    p_identity_key: identityKey,
    p_phone: phone,
    p_chat_lid: chatLid,
    p_name: name,
    p_photo: photo,
    p_patient: patientId,
  })
  // Durante a janela entre deploy e migração, a mensagem continua sendo salva
  // pelo fallback de schema. O contato será materializado pelo backfill depois.
  if (error && !['PGRST202', '42883'].includes(error.code)) {
    console.error('whatsapp contact upsert error:', error.message)
  }
  return error ? null : data
}

async function hydrateRequestBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return

  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Request body too large')
      error.statusCode = 413
      throw error
    }
    chunks.push(buffer)
  }

  const rawBody = Buffer.concat(chunks)
  req.rawBody = rawBody
  if (!rawBody.length) {
    req.body = {}
    return
  }

  try {
    req.body = JSON.parse(rawBody.toString('utf8'))
  } catch {
    const error = new Error('Invalid JSON body')
    error.statusCode = 400
    throw error
  }
}

function adminSupabase() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  return createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY)
}

// Resolve o user_id do DONO dos dados (clínica) a partir do usuário autenticado.
async function resolveOwnerId(supabase, userId) {
  const { data: owned } = await supabase.from('clinics').select('owner_id').eq('owner_id', userId).maybeSingle()
  if (owned) return userId
  const { data: mem } = await supabase.from('clinic_members').select('clinic_id').eq('user_id', userId).maybeSingle()
  if (mem?.clinic_id) {
    const { data: c } = await supabase.from('clinics').select('owner_id').eq('id', mem.clinic_id).maybeSingle()
    if (c?.owner_id) return c.owner_id
  }
  return userId
}

async function authenticatedAdmin(req) {
  const authHeader = req.headers.authorization
  if (!authHeader?.startsWith('Bearer ')) {
    let admin = null
    try { admin = adminSupabase() } catch {}
    await recordSecurityEvent(admin, { eventType:'admin_access_denied', route:`/api/whatsapp?action=${String(req.query.action || '')}`, requestIp:req.headers['x-forwarded-for'], metadata:{ reason:'missing_auth' } })
    return { error: { status: 401, message: 'Missing auth' } }
  }
  const supabase = adminSupabase()
  const { data: { user } = {}, error: authError } = await supabase.auth.getUser(authHeader.slice(7))
  if (authError || !user) {
    await recordSecurityEvent(supabase, { eventType:'admin_access_denied', route:`/api/whatsapp?action=${String(req.query.action || '')}`, requestIp:req.headers['x-forwarded-for'], metadata:{ reason:'invalid_auth' } })
    return { error: { status: 401, message: 'Unauthorized' } }
  }
  const ownerId = await resolveOwnerId(supabase, user.id)
  if (!await resolveClinicAdmin(supabase, user, ownerId)) {
    await recordSecurityEvent(supabase, { eventType:'admin_access_denied', actorId:user.id, ownerId, route:`/api/whatsapp?action=${String(req.query.action || '')}`, requestIp:req.headers['x-forwarded-for'], metadata:{ reason:'insufficient_role' } })
    return { error: { status: 403, message: 'Somente administradores podem gerenciar a conexão.' } }
  }
  await recordSecurityEvent(supabase, { eventType:'admin_endpoint_access', actorId:user.id, ownerId, route:`/api/whatsapp?action=${String(req.query.action || '')}`, requestIp:req.headers['x-forwarded-for'] })
  return { supabase, user, ownerId }
}

async function authenticatedUser(req) {
  const authHeader = req.headers.authorization
  if (!authHeader?.startsWith('Bearer ')) return { error: { status: 401, message: 'Missing auth' } }
  const supabase = adminSupabase()
  const { data: { user } = {}, error: authError } = await supabase.auth.getUser(authHeader.slice(7))
  if (authError || !user) return { error: { status: 401, message: 'Unauthorized' } }
  const ownerId = await resolveOwnerId(supabase, user.id)
  return { supabase, user, ownerId }
}

export default async function handler(req, res) {
  try {
    await hydrateRequestBody(req)
  } catch (error) {
    return res.status(error.statusCode || 400).json({ error: error.message })
  }

  const action = req.query.action
  if (action === 'webhook' || action === 'meta-webhook' || action === 'message') {
    let securityAdmin = null
    try { securityAdmin = adminSupabase() } catch { /* ambiente de teste/configuração inicial */ }
    const limiter = await enforceRateLimit({
      admin:securityAdmin,
      req,
      scope:action === 'message' ? 'whatsapp-message' : action,
      identity:action === 'webhook'
        ? `number:${String(req.query.number || 'unknown')}`
        : String(req.headers.authorization || ''),
      limit:action === 'message' ? 60 : 120,
      windowSeconds:60,
    })
    if (rateLimitResponse(res, limiter)) {
      await recordSecurityEvent(securityAdmin, {
        eventType:'rate_limit_denied',
        severity:'warning',
        route:`/api/whatsapp?action=${action}`,
        metadata:{ scope:action === 'message' ? 'whatsapp-message' : action },
      })
      return
    }
  }
  if (action === 'webhook') return handleWebhook(req, res)
  if (action === 'message') return handleSend(req, res)
  if (action === 'react') return handleReact(req, res)
  if (action === 'resolve-send-request') return handleResolveSendRequest(req, res)
  if (action === 'test-connection') return handleTestConnection(req, res)
  if (action === 'provision-number') return handleProvisionNumber(req, res)
  if (action === 'connect-instance') return handleConnectInstance(req, res)
  if (action === 'set-number-active') return handleSetNumberActive(req, res)
  if (action === 'set-number-archived') return handleSetNumberArchived(req, res)
  if (action === 'list-numbers') return handleListNumbers(req, res)
  if (action === 'replay-webhook') return handleReplayWebhook(req, res)
  if (action === 'process-media-queue') return handleProcessMediaQueue(req, res)
  if (action === 'process-automations') return handleProcessAutomations(req, res)
  if (action === 'media-url') return handleMediaUrl(req, res)
  if (action === 'sync-chat-identities') return handleSyncChatIdentities(req, res)
  if (action === 'chat-profiles') return handleChatProfiles(req, res)
  if (action === 'sync-today') return handleSyncToday(req, res)
  if (action === 'meta-webhook') return handleMetaWebhook(req, res)
  if (action === 'meta-connect') return handleMetaConnect(req, res)
  if (action === 'meta-callback') return handleMetaOAuthCallback(req, res)
  if (action === 'meta-pending') return handleMetaPending(req, res)
  if (action === 'meta-select') return handleMetaSelect(req, res)
  if (action === 'meta-disconnect') return handleMetaDisconnect(req, res)
  if (action === 'meta-sync-range') return handleMetaSyncRange(req, res)
  if (action === 'meta-audience') return handleMetaAudience(req, res)
  return res.status(400).json({ error: 'Ação inválida.' })
}

async function canSendFromNumber(supabase, user, ownerId, number) {
  if (!number || number.user_id !== ownerId) return false
  if (user.id === ownerId || await resolveClinicAdmin(supabase, user, ownerId)) return true
  return number.assigned_user_id === user.id
}

async function handleResolveSendRequest(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })

  let requestId
  try { requestId = normalizeWhatsAppRequestId(req.body?.requestId) } catch (error) {
    return res.status(400).json({ error:error.message })
  }
  const whatsappNumberId = String(req.body?.whatsappNumberId || '')
  if (!whatsappNumberId || req.body?.resolution !== 'not_sent') {
    return res.status(400).json({ error:'Confirme explicitamente que a mensagem não foi enviada.' })
  }

  const numberResult = await getWhatsAppNumber(auth.supabase, whatsappNumberId)
  if (!await canSendFromNumber(auth.supabase, auth.user, auth.ownerId, numberResult.data)) {
    return res.status(403).json({ error:'Número indisponível para este perfil.' })
  }

  const recovered = await auth.supabase.from('whatsapp_messages')
    .select('id')
    .eq('user_id', auth.ownerId)
    .eq('client_request_id', requestId)
    .maybeSingle()
  if (recovered.data?.id) {
    await auth.supabase.from('whatsapp_send_requests').update({
      status:'persisted', whatsapp_message_id:recovered.data.id, error_message:null, updated_at:new Date().toISOString(),
    }).eq('user_id', auth.ownerId).eq('request_id', requestId)
    return res.status(409).json({ error:'A mensagem já consta no histórico e não será reenviada.', messageId:recovered.data.id })
  }

  const released = await auth.supabase.from('whatsapp_send_requests').update({
    status:'failed', error_message:'Usuário confirmou que a mensagem não foi enviada.', updated_at:new Date().toISOString(),
  })
    .eq('user_id', auth.ownerId)
    .eq('whatsapp_number_id', whatsappNumberId)
    .eq('request_id', requestId)
    .in('status', ['pending', 'unknown'])
    .select('id')
    .maybeSingle()
  if (released.error) return res.status(500).json({ error:'Não foi possível liberar a tentativa.' })
  if (!released.data) return res.status(409).json({ error:'Este envio já foi aceito, concluído ou liberado.' })
  return res.status(200).json({ ok:true, retryable:true })
}

// ---- Provisionar número na Evolution sem expor a chave global ao navegador ----
async function handleProvisionNumber(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedAdmin(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })

  const { supabase, ownerId } = auth
  const label = String(req.body?.label || '').trim()
  const phone = normalizePhone(req.body?.phone) || null
  if (label.length < 2 || label.length > 80) return res.status(400).json({ error: 'Informe um nome de 2 a 80 caracteres.' })

  try { evolutionConfig() } catch (error) {
    return res.status(503).json({ error: `Evolution ainda não configurada no servidor: ${error.message}` })
  }

  const { count, error: countError } = await supabase.from('whatsapp_numbers')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', ownerId)
    .eq('active', true)
  if (countError) return res.status(500).json({ error: 'Não foi possível conferir os números cadastrados.' })
  if ((count || 0) >= 3) return res.status(409).json({ error: 'A clínica já possui o limite de 3 números.' })

  const instanceName = evolutionInstanceName(ownerId)
  const webhookSecret = secureWebhookSecret()
  const { data: number, error: insertError } = await supabase.from('whatsapp_numbers').insert({
    user_id: ownerId,
    label,
    phone,
    active: false,
    provider: 'evolution',
    provider_instance_name: instanceName,
    webhook_secret: webhookSecret,
    connection_state: 'connecting',
  }).select('id, label, phone, active, assigned_user_id, provider, provider_instance_name, connection_state').single()
  if (insertError) {
    if (providerColumnsMissing(insertError)) return res.status(409).json({ error: 'Aplique primeiro whatsapp_evolution_provider_schema.sql.' })
    return res.status(500).json({ error: 'Não foi possível criar o número no SurgiMetrics.' })
  }

  const providerNumber = { ...number, user_id: ownerId, webhook_secret: webhookSecret }
  try {
    const result = await createEvolutionInstance(instanceName, {
      webhookUrl: webhookUrlFor(providerNumber),
      webhookSecret,
    })
    // A configuração enviada na criação varia entre releases da Evolution.
    // Grava como verificada somente depois de reler e comparar URL/eventos.
    await configureProviderWebhook(providerNumber, webhookUrlFor(providerNumber))
    const verified = await supabase.from('whatsapp_numbers').update({
      active: true,
      connection_state: result.state || 'connecting',
      last_health_at: new Date().toISOString(),
      webhook_verified_at: new Date().toISOString(),
    }).eq('id', number.id).select('id, active, connection_state').maybeSingle()
    if (verified.error || !verified.data?.active) {
      return res.status(409).json({ error: verified.error?.message || 'A instância foi criada, mas o número não pôde ser ativado.', numberId:number.id, retryable:true })
    }
    return res.status(201).json({ ok: true, number: { ...number, active:true, connection_state: result.state || 'connecting' }, qrcode: { base64: result.base64, code: result.code, pairingCode: result.pairingCode } })
  } catch (error) {
    await supabase.from('whatsapp_numbers').update({ active: false, connection_state: 'error', last_health_at: new Date().toISOString() }).eq('id', number.id)
    return res.status(502).json({
      error: `Número salvo, mas a instância ou o webhook não puderam ser confirmados: ${error.message}`,
      numberId: number.id,
      retryable: true,
    })
  }
}

async function handleConnectInstance(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedWhatsAppUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, ownerId } = auth
  const { data: number, error } = await getWhatsAppNumber(supabase, req.body?.whatsappNumberId)
  if (error || numberAccessDenied(number, auth)) return res.status(404).json({ error: 'Número não encontrado ou não atribuído à sua conta.' })
  if (whatsappProvider(number) !== 'evolution') return res.status(400).json({ error: 'Este número não usa Evolution API.' })

  try {
    // Registros legados podem não ter segredo. Ele só passa a valer depois que
    // o provider aceitar o webhook e o valor for persistido junto com a saúde.
    const recoveredSecret = number.webhook_secret || secureWebhookSecret()
    const providerNumber = { ...number, webhook_secret: recoveredSecret }
    let result
    try {
      result = await connectEvolutionInstance(providerNumber.provider_instance_name)
    } catch (error) {
      if (!evolutionInstanceMissing(error)) throw error
      result = await createEvolutionInstance(providerNumber.provider_instance_name, {
        webhookUrl: webhookUrlFor(providerNumber),
        webhookSecret: recoveredSecret,
      })
    }
    await configureProviderWebhook(providerNumber, webhookUrlFor(providerNumber))
    let state = 'connecting'
    try {
      const connection = await testProviderConnection(number)
      state = connection.state || (connection.connected ? 'open' : 'connecting')
    } catch { /* QR ainda aguardando leitura */ }
    const now = new Date().toISOString()
    const { count, error:countError } = await supabase.from('whatsapp_numbers')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', ownerId)
      .eq('active', true)
      .neq('id', number.id)
    if (countError) return res.status(500).json({ error: 'Não foi possível conferir o limite de números ativos.' })
    if (!number.active && Number(count || 0) >= 3) {
      const inactiveHealth = await supabase.from('whatsapp_numbers').update({
        active: false,
        webhook_secret: recoveredSecret,
        connection_state: state,
        last_health_at: now,
        webhook_verified_at: now,
        ...(state === 'open' ? { connected_at: now } : {}),
      }).eq('id', number.id)
      if (inactiveHealth.error) return res.status(500).json({ error: 'A instância foi recuperada, mas seu estado local não pôde ser salvo.' })
      return res.status(409).json({ error: 'A instância foi recuperada, mas a clínica já possui 3 números ativos. Desative um deles antes de ativar este.' })
    }
    const activated = await supabase.from('whatsapp_numbers').update({
      active: true,
      webhook_secret: recoveredSecret,
      connection_state: state,
      last_health_at: now,
      webhook_verified_at: now,
      ...(state === 'open' ? { connected_at: now } : {}),
    }).eq('id', number.id).select('id, active, connection_state').maybeSingle()
    if (activated.error || !activated.data?.active) {
      return res.status(409).json({ error: activated.error?.message || 'A instância foi recuperada, mas o número não pôde ser ativado.' })
    }
    return res.status(200).json({ ok: true, state, qrcode: { base64: result.base64, code: result.code, pairingCode: result.pairingCode } })
  } catch (connectError) {
    await supabase.from('whatsapp_numbers').update({ connection_state: 'error', last_health_at: new Date().toISOString() }).eq('id', number.id)
    return res.status(502).json({ error: connectError.message })
  }
}

async function handleSetNumberActive(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedWhatsAppUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, ownerId } = auth
  const { data: number, error } = await getWhatsAppNumber(supabase, req.body?.whatsappNumberId)
  if (error || numberAccessDenied(number, auth)) return res.status(404).json({ error: 'Número não encontrado ou não atribuído à sua conta.' })
  const active = req.body?.active === true
  if (active) {
    const { count, error: countError } = await supabase.from('whatsapp_numbers')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', ownerId)
      .eq('active', true)
      .neq('id', number.id)
    if (countError) return res.status(500).json({ error: 'Não foi possível conferir o limite de números.' })
    if (Number(count || 0) >= 3) return res.status(409).json({ error: 'A clínica já possui o limite de 3 números ativos.' })
    if (!providerReady(number)) return res.status(409).json({ error: 'Reconecte este número antes de ativá-lo.' })
    const recoveredSecret = number.webhook_secret || secureWebhookSecret()
    const providerNumber = { ...number, webhook_secret: recoveredSecret }
    try {
      await testProviderConnection(providerNumber)
      await configureProviderWebhook(providerNumber, webhookUrlFor(providerNumber))
    } catch (connectionError) {
      return res.status(409).json({ error: `Reconecte este número antes de ativá-lo: ${connectionError.message}` })
    }
    number.webhook_secret = recoveredSecret
  }
  const update = await supabase.from('whatsapp_numbers').update({
    active,
    ...(active ? { webhook_secret:number.webhook_secret, webhook_verified_at:new Date().toISOString() } : {}),
  }).eq('id', number.id).eq('user_id', ownerId)
  if (update.error) return res.status(500).json({ error: 'Não foi possível alterar o estado do número.' })
  return res.status(200).json({ ok: true, active })
}

// ---- Remover/restaurar um número da tela sem apagar cadastro, mensagens ou histórico ----
// Remover desconecta a sessão na Evolution (best-effort) e marca archived_at; a lista
// padrão deixa de mostrar o número. Restaurar só limpa archived_at — o número volta a
// aparecer inativo e precisa do fluxo normal de "Conectar / novo QR" pra reconectar.
async function handleSetNumberArchived(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedWhatsAppUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, ownerId } = auth
  const { data: number, error } = await getWhatsAppNumber(supabase, req.body?.whatsappNumberId)
  if (error || numberAccessDenied(number, auth)) return res.status(404).json({ error: 'Número não encontrado ou não atribuído à sua conta.' })
  const archived = req.body?.archived === true

  if (!archived) {
    const restored = await supabase.from('whatsapp_numbers').update({ archived_at: null }).eq('id', number.id).eq('user_id', ownerId)
    if (restored.error) return res.status(500).json({ error: 'Não foi possível restaurar a conexão.' })
    return res.status(200).json({ ok: true, archived: false })
  }

  try {
    await logoutProviderInstance(number)
  } catch (logoutError) {
    // Best-effort: a instância pode já estar desconectada/apagada do lado da Evolution.
    // Isso nunca pode impedir o admin de limpar a tela do SurgiMetrics.
    console.error('whatsapp logout on archive error:', logoutError.message)
  }
  const archivedUpdate = await supabase.from('whatsapp_numbers').update({
    archived_at: new Date().toISOString(),
    active: false,
    connection_state: 'close',
  }).eq('id', number.id).eq('user_id', ownerId)
  if (archivedUpdate.error) return res.status(500).json({ error: 'Não foi possível remover a conexão.' })
  return res.status(200).json({ ok: true, archived: true })
}

async function handleListNumbers(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedWhatsAppUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, ownerId } = auth
  const result = await listWhatsAppNumbers(supabase, ownerId)
  if (result.error) return res.status(500).json({ error: 'Não foi possível carregar os números.' })
  const eventFields = 'id, whatsapp_number_id, event_type, processing_status, attempts, error_message, received_at'
  const staleCutoff = new Date(Date.now() - 60_000).toISOString()
  const replayCutoff = new Date(Date.now() - WEBHOOK_REPLAY_MAX_AGE_MS).toISOString()
  const eventResults = await Promise.all([
    supabase.from('whatsapp_webhook_events').select(eventFields).eq('user_id', ownerId).eq('processing_status', 'failed').lt('attempts', WEBHOOK_REPLAY_MAX_ATTEMPTS).gte('received_at', replayCutoff).order('received_at', { ascending:false }).limit(50),
    supabase.from('whatsapp_webhook_events').select(eventFields).eq('user_id', ownerId).eq('processing_status', 'ignored').not('error_message', 'is', null).lt('attempts', WEBHOOK_REPLAY_MAX_ATTEMPTS).gte('received_at', replayCutoff).order('received_at', { ascending:false }).limit(50),
    supabase.from('whatsapp_webhook_events').select(eventFields).eq('user_id', ownerId).eq('processing_status', 'received').lt('received_at', staleCutoff).lt('attempts', WEBHOOK_REPLAY_MAX_ATTEMPTS).gte('received_at', replayCutoff).order('received_at', { ascending:false }).limit(50),
  ])
  const eventError = eventResults.find(item => item.error)?.error
  const eventTableUnavailable = ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(eventError?.code)
  if (eventError && !eventTableUnavailable) return res.status(500).json({ error: 'Não foi possível carregar a fila de webhooks.' })
  const pendingEvents = eventError ? [] : eventResults
    .flatMap(item => item.data || [])
    .filter(event => isReplayableWebhookEvent(event))
    .sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at))
    .slice(0, 100)
  const visibleRows = auth.canManageAll ? (result.data || []) : (result.data || []).filter(number => number.assigned_user_id === auth.user.id)
  const visibleIds = new Set(visibleRows.map(number => number.id))
  const numbers = visibleRows.map(serializeWhatsAppNumberForClient)
  const visiblePendingEvents = pendingEvents.filter(event => visibleIds.has(event.whatsapp_number_id))
  res.setHeader('Cache-Control', 'private, no-store')
  return res.status(200).json({ numbers, pendingEvents:visiblePendingEvents })
}

// Reprocessamento explícito do inbox durável: recupera falhas de parser/provider
// sem depender de uma nova entrega externa e sem criar outro evento de auditoria.
async function handleReplayWebhook(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedWhatsAppUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, ownerId } = auth
  const eventId = String(req.body?.eventId || '').trim()
  if (!eventId) return res.status(400).json({ error: 'eventId é obrigatório.' })
  const { data: event, error } = await supabase.from('whatsapp_webhook_events')
    .select('id, user_id, whatsapp_number_id, payload, processing_status, attempts, error_message, received_at')
    .eq('id', eventId)
    .maybeSingle()
  if (error || !event || event.user_id !== ownerId) return res.status(404).json({ error: 'Evento não encontrado.' })
  const { data: eventNumber } = await getWhatsAppNumber(supabase, event.whatsapp_number_id)
  if (numberAccessDenied(eventNumber, auth)) return res.status(404).json({ error: 'Evento não atribuído à sua conta.' })
  if (!['failed', 'ignored', 'received'].includes(event.processing_status)) {
    return res.status(409).json({ error: 'Somente eventos falhos, ignorados ou interrompidos podem ser reprocessados.' })
  }
  if (event.processing_status === 'received' && Date.now() - Date.parse(event.received_at) <= 60_000) {
    return res.status(409).json({ error: 'Este evento ainda está sendo processado.' })
  }
  if (!isReplayableWebhookEvent(event)) {
    return res.status(409).json({ error: 'Este evento permanece no histórico, mas não é mais reprocessável.' })
  }
  const { data: number } = await getWhatsAppNumber(supabase, event.whatsapp_number_id)
  if (!number || number.user_id !== ownerId) return res.status(404).json({ error: 'Número do evento não encontrado.' })
  // Não bloquear aqui por `!number.active`: um evento connection.update preso é
  // exatamente o que precisa ser reprocessado pra destravar um número inativo (ver
  // handleWebhook). handleWebhook decide, por tipo de evento, o que pode seguir.
  const claimed = await supabase.from('whatsapp_webhook_events').update({
    processing_status: 'received',
    attempts: Number(event.attempts || 1) + 1,
    error_message: null,
    processed_at: null,
  }).eq('id', event.id).eq('processing_status', event.processing_status).select('id').maybeSingle()
  if (claimed.error || !claimed.data) return res.status(409).json({ error: 'O evento já está sendo reprocessado.' })
  return handleWebhook({
    method: 'POST',
    query: { action:'webhook', number:number.id },
    headers: { 'x-webhook-token':number.webhook_secret },
    body: event.payload || {},
    rawBody: Buffer.from(JSON.stringify(event.payload || {})),
    replayAuditId: event.id,
    replayAuditReceivedAt: event.received_at,
  }, res)
}

// ---- URL temporária para mídia recebida, após validar clínica e número ----
async function handleMediaUrl(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, user, ownerId } = auth
  // Uma conversa com 20 fotos pede tudo de uma vez, em vez de 20 chamadas.
  const batch = Array.isArray(req.body?.messageIds)
  const ids = [...new Set((batch ? req.body.messageIds : [req.body?.messageId]).map(id => String(id || '').trim()).filter(Boolean))].slice(0, 60)
  if (!ids.length) return res.status(400).json({ error: 'messageId é obrigatório.' })

  const { data: rows, error } = await supabase.from('whatsapp_messages')
    .select('id, user_id, whatsapp_number_id, media_url')
    .in('id', ids).eq('user_id', ownerId)
  if (error || (!batch && !rows?.length)) return res.status(404).json({ error: 'Mídia não encontrada.' })

  let allowed = rows
  if (user.id !== ownerId && !await resolveClinicAdmin(supabase, user, ownerId)) {
    const { data: mine } = await supabase.from('whatsapp_numbers').select('id').eq('user_id', ownerId).eq('assigned_user_id', user.id)
    const own = new Set((mine || []).map(number => number.id))
    allowed = rows.filter(message => !message.whatsapp_number_id || own.has(message.whatsapp_number_id))
  }
  if (!batch && !allowed.length) return res.status(403).json({ error: 'Você não tem acesso a esta conversa.' })

  const paths = { [INBOUND_MEDIA_BUCKET]:new Map(), [OUTBOUND_MEDIA_BUCKET]:new Map() }
  for (const message of allowed) {
    const reference = String(message.media_url || '')
    const inbound = clinicWhatsAppMediaPath(reference, ownerId, INBOUND_MEDIA_BUCKET)
    const outbound = clinicWhatsAppMediaPath(reference, ownerId, OUTBOUND_MEDIA_BUCKET)
    if (inbound?.startsWith(`${ownerId}/incoming/`)) paths[INBOUND_MEDIA_BUCKET].set(message.id, inbound)
    else if (!inbound && outbound) paths[OUTBOUND_MEDIA_BUCKET].set(message.id, outbound)
  }
  const urls = {}
  for (const [bucket, byMessage] of Object.entries(paths)) {
    if (!byMessage.size) continue
    const signed = await supabase.storage.from(bucket).createSignedUrls([...new Set(byMessage.values())], 300)
    if (signed.error) return res.status(502).json({ error: 'Não foi possível abrir a mídia agora.' })
    const byPath = new Map((signed.data || []).filter(item => item.signedUrl).map(item => [item.path, item.signedUrl]))
    for (const [id, path] of byMessage) if (byPath.has(path)) urls[id] = byPath.get(path)
  }
  res.setHeader('Cache-Control', 'private, no-store')
  if (batch) return res.status(200).json({ urls, expiresIn: 300 })
  if (!urls[ids[0]]) return res.status(400).json({ error: 'Referência de mídia inválida.' })
  return res.status(200).json({ url: urls[ids[0]], expiresIn: 300 })
}

// ---- Atualizar nomes/fotos de conversas existentes (sem nova função serverless) ----
function currentBrazilDayWindow(now = new Date()) {
  const shifted = new Date(now.getTime() - (3 * 60 * 60 * 1000))
  const date = shifted.toISOString().slice(0, 10)
  const start = new Date(`${date}T00:00:00-03:00`)
  return { start: start.getTime(), end: start.getTime() + 24 * 60 * 60 * 1000, date }
}

function replayResponse() {
  return {
    statusCode: 200,
    payload: null,
    status(code) { this.statusCode = code; return this },
    json(payload) { this.payload = payload; return payload },
    setHeader() {},
  }
}

async function handleSyncToday(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedAdmin(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, ownerId } = auth
  const requestedNumberId = String(req.body?.whatsappNumberId || '').trim()
  let query = supabase.from('whatsapp_numbers')
    .select(NUMBER_PROVIDER_FIELDS)
    .eq('user_id', ownerId)
    .eq('active', true)
    .eq('provider', 'evolution')
    .is('archived_at', null)
  if (requestedNumberId) query = query.eq('id', requestedNumberId)
  const { data: numbers, error } = await query.order('created_at', { ascending: true })
  if (error) return res.status(500).json({ error: 'Não foi possível carregar os números para sincronização.' })
  if (!numbers?.length) return res.status(404).json({ error: 'Nenhum número Evolution ativo foi selecionado.' })

  const window = currentBrazilDayWindow()
  const summary = { date:window.date, numbers:0, chatsScanned:0, providerMessages:0, imported:0, duplicates:0, failed:0 }
  for (const number of numbers) {
    summary.numbers += 1
    let rows
    try {
      rows = []
      const pageSize = 100
      const maxPages = 10
      for (let page = 1; page <= maxPages; page += 1) {
        const pageRows = await listProviderMessages(number, null, { start:window.start, end:window.end, page, offset:pageSize })
        rows.push(...(pageRows || []))
        if (!pageRows || pageRows.length < pageSize) break
      }
    } catch (syncError) {
      summary.failed += 1
      continue
    }
    summary.chatsScanned += new Set((rows || []).map(row => row?.key?.remoteJid).filter(Boolean)).size
    const providerIds = [...new Set((rows || []).map(row => row?.key?.id).filter(Boolean).map(String))]
    const existingProviderIds = new Set()
    for (let offset = 0; offset < providerIds.length; offset += 100) {
      const { data: existingRows } = await supabase.from('whatsapp_messages')
        .select('provider_message_id')
        .eq('whatsapp_number_id', number.id)
        .eq('provider', 'evolution')
        .in('provider_message_id', providerIds.slice(offset, offset + 100))
      for (const row of existingRows || []) existingProviderIds.add(String(row.provider_message_id))
    }
    for (const raw of rows || []) {
      const body = { event:'messages.upsert', instance:number.provider_instance_name, data:raw }
      const parsed = parseProviderIncomingMessage('evolution', body)
      const created = parsed?.createdAt ? Date.parse(parsed.createdAt) : NaN
      if (!parsed || !Number.isFinite(created) || created < window.start || created >= window.end) continue
      summary.providerMessages += 1
      if (parsed.providerMessageId && existingProviderIds.has(parsed.providerMessageId)) {
        summary.duplicates += 1
        continue
      }
      const response = replayResponse()
      await handleWebhook({
        method:'POST',
        query:{ action:'webhook', number:number.id },
        headers:{ 'x-webhook-token':number.webhook_secret },
        body,
        rawBody:Buffer.from(JSON.stringify(body)),
      }, response)
      if (response.statusCode >= 200 && response.statusCode < 300) {
        if (response.payload?.duplicate) summary.duplicates += 1
        else summary.imported += 1
      } else summary.failed += 1
    }
  }
  return res.status(200).json({ ok:true, ...summary })
}

// ---- Nome do grupo e fotos das conversas que estão na tela ----
async function handleChatProfiles(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, user, ownerId } = auth
  const { data: number } = await getWhatsAppNumber(supabase, String(req.body?.whatsappNumberId || ''))
  if (!await canSendFromNumber(supabase, user, ownerId, number)) return res.status(404).json({ error: 'Número não encontrado ou não atribuído à sua conta.' })
  if (!providerAvailable(number)) return res.status(200).json({ profiles: [], unavailable: true })
  try {
    const profiles = await refreshChatProfiles({ supabase, ownerId, number, addresses:req.body?.addresses, fetchProfile:fetchProviderChatProfile })
    return res.status(200).json({ profiles })
  } catch (error) {
    console.error('whatsapp chat profiles error:', error?.message)
    return res.status(502).json({ error: 'Não foi possível buscar nomes e fotos agora.' })
  }
}

async function handleSyncChatIdentities(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const authHeader = req.headers.authorization
  if (!authHeader?.startsWith('Bearer ')) return res.status(401).json({ error: 'Missing auth' })

  const supabase = adminSupabase()
  const { data: { user } = {}, error: authErr } = await supabase.auth.getUser(authHeader.slice(7))
  if (authErr || !user) return res.status(401).json({ error: 'Unauthorized' })
  const ownerId = await resolveOwnerId(supabase, user.id)
  const [{ data: numbers, error: numberError }, storedResult, { data: patients, error: patientError }] = await Promise.all([
    listWhatsAppNumbers(supabase, ownerId, { activeOnly: true }),
    supabase.from('whatsapp_messages').select('phone, whatsapp_number_id, patient_id, is_group, chat_lid, contact_phone').eq('user_id', ownerId).order('created_at', { ascending:false }).limit(2000),
    supabase.from('patients').select('id, phone').eq('user_id', ownerId),
  ])
  if (numberError || patientError) return res.status(500).json({ error: 'Não foi possível carregar as conversas para sincronização.' })
  if (missingMessageIdentitySchema(storedResult.error)) {
    return res.status(200).json({ ok: true, schemaReady: false, updated: 0 })
  }
  if (storedResult.error) return res.status(500).json({ error: 'Não foi possível carregar as conversas para sincronização.' })
  const stored = storedResult.data || []

  const storedByNumber = new Map()
  for (const message of stored) {
    if (!message.phone || !message.whatsapp_number_id) continue
    if (!storedByNumber.has(message.whatsapp_number_id)) storedByNumber.set(message.whatsapp_number_id, [])
    storedByNumber.get(message.whatsapp_number_id).push(message)
  }

  let updated = 0
  for (const number of numbers || []) {
    if (!providerReady(number)) continue
    const numberMessages = storedByNumber.get(number.id) || []
    const actualPhones = numberMessages.flatMap(message => {
      if (message.is_group) return []
      const explicit = String(message.contact_phone || '').replace(/\D/g, '')
      if (explicit) return [explicit]
      const address = String(message.phone || '')
      const digits = address.replace(/\D/g, '')
      // O produto opera com telefones brasileiros (12/13 dígitos com DDI).
      // IDs numéricos maiores deixados pelo parser antigo são LIDs sem sufixo.
      return !/@lid$/i.test(address) && digits.length >= 10 && digits.length <= 13 ? [digits] : []
    })
    let chats = []
    try { chats = await listProviderChats(number) } catch { continue }
    let aliases = []
    try { aliases = await resolveProviderPhoneLids(number, actualPhones, { chats }) } catch { /* metadados ainda podem ser sincronizados */ }

    for (const alias of aliases) {
      const lidDigits = alias.lid.replace(/\D/g, '')
      const phoneVariants = [...new Set([alias.inputPhone, alias.outputPhone, alias.lid, lidDigits].filter(Boolean))]
      const patientId = matchPatientId(patients || [], alias.outputPhone)
      const patch = { chat_lid: alias.lid, contact_phone: alias.outputPhone }
      if (patientId) patch.patient_id = patientId
      const [byAddress, byLid] = await Promise.all([
        supabase.from('whatsapp_messages').update(patch)
          .eq('user_id', ownerId).eq('whatsapp_number_id', number.id).eq('is_group', false).in('phone', phoneVariants),
        supabase.from('whatsapp_messages').update(patch)
          .eq('user_id', ownerId).eq('whatsapp_number_id', number.id).eq('is_group', false).eq('chat_lid', alias.lid),
      ])
      if (byAddress.error || byLid.error) return res.status(500).json({ error: 'Não foi possível reconciliar os identificadores das conversas.' })
      updated += 1
    }

    const updates = []
    for (const chat of chats) {
      const chatAddress = chat?.phone || chat?.remoteJid || chat?.id || ''
      const digits = String(chatAddress).replace(/\D/g, '')
      const isGroup = chat?.isGroup === true || /(?:-group|@g\.us)$/i.test(String(chatAddress)) || (whatsappProvider(number) === 'zapi' && digits.length > 15)
      const matchingAlias = aliases.find(alias => alias.inputPhone === digits || alias.outputPhone === digits || alias.lid.replace(/\D/g, '') === digits)
      const variants = [...new Set(numberMessages.flatMap(message => {
        const messageDigits = String(message.phone || '').replace(/\D/g, '')
        const messageLid = String(message.chat_lid || '').replace(/\D/g, '')
        const aliasesMatch = matchingAlias && [matchingAlias.inputPhone, matchingAlias.outputPhone, matchingAlias.lid.replace(/\D/g, '')].includes(messageDigits)
        return messageDigits === digits || messageLid === digits || aliasesMatch ? [message.phone] : []
      }))]
      if (!variants.length) continue
      let photo = null
      try { const url = new URL(String(chat?.profileThumbnail || chat?.profilePicUrl || '')); if (url.protocol === 'https:') photo = url.toString() } catch { /* sem foto válida */ }
      const patch = { is_group: isGroup }
      // Na Evolution o nome que acompanha um grupo pode ser o de um participante.
      const chatName = isGroup && whatsappProvider(number) === 'evolution' ? '' : String(chat?.name || chat?.pushName || '')
      if (chatName) patch.chat_name = chatName
      if (photo) patch.chat_photo = photo
      if (isGroup) {
        patch.phone = normalizeWhatsAppAddress(chatAddress, true)
        patch.patient_id = null
      }
      updates.push(supabase.from('whatsapp_messages').update(patch)
        .eq('user_id', ownerId).eq('whatsapp_number_id', number.id).in('phone', variants))
    }
    const results = await Promise.all(updates)
    const schemaMissing = results.find(result => missingMessageIdentitySchema(result.error))
    if (schemaMissing) return res.status(200).json({ ok: true, schemaReady: false, updated: 0 })
    const failed = results.find(result => result.error)
    if (failed) return res.status(500).json({ error: 'Não foi possível atualizar os nomes e fotos das conversas.' })
    updated += results.length
  }
  return res.status(200).json({ ok: true, schemaReady: true, updated })
}

// ---- Testar conexão do provedor (autenticado e restrito a admin da clínica) ----
// Z-API legado ainda pode testar credenciais antes de salvar. Evolution usa a
// instância server-side já criada, sem expor a chave global.
async function handleTestConnection(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedWhatsAppUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, ownerId } = auth

  const { whatsappNumberId, instanceUrl: suppliedUrl, apiToken: suppliedToken } = req.body || {}
  let number = null
  let storedNumber = null
  let testingCandidate = false
  if (whatsappNumberId) {
    const stored = await getWhatsAppNumber(supabase, whatsappNumberId)
    storedNumber = stored.data
    number = storedNumber
    if (numberAccessDenied(number, auth)) return res.status(404).json({ error: 'Número não encontrado ou não atribuído à sua conta.' })
    if (whatsappProvider(number) === 'zapi' && (suppliedUrl || suppliedToken)) {
      testingCandidate = true
      number = {
        ...number,
        instance_url: suppliedUrl || number.instance_url,
        api_token: suppliedToken || number.api_token,
        // O candidato usa um segredo próprio: se a persistência falhar, seus
        // callbacks serão recusados e a integração antiga continua intacta.
        webhook_secret: secureWebhookSecret(),
      }
    }
  } else if (auth.canManageAll) {
    number = withLegacyProvider({ instance_url: suppliedUrl, api_token: suppliedToken, webhook_secret:secureWebhookSecret() })
  } else {
    return res.status(403).json({ error: 'Selecione o número de WhatsApp atribuído à sua conta.' })
  }
  if (number?.id && !number.webhook_secret) number = { ...number, webhook_secret:secureWebhookSecret() }

  const restoreStoredWebhook = async () => {
    if (!testingCandidate) return true
    if (!storedNumber?.webhook_secret) {
      await supabase.from('whatsapp_numbers').update({ active:false, connection_state:'error' }).eq('id', storedNumber.id)
      return false
    }
    try {
      await configureProviderWebhook(storedNumber, webhookUrlFor(storedNumber))
      return true
    } catch (restoreError) {
      console.error('zapi webhook rollback failed:', restoreError.message)
      await supabase.from('whatsapp_numbers').update({ active:false, connection_state:'error' }).eq('id', storedNumber.id)
      return false
    }
  }

  let result
  try {
    result = await testProviderConnection(number)
  } catch (error) {
    // Um candidato inválido não pode derrubar as credenciais atualmente salvas.
    if (number?.id && !testingCandidate) await supabase.from('whatsapp_numbers').update({ active:false, connection_state:'close', last_health_at:new Date().toISOString() }).eq('id', number.id)
    return res.status(502).json({ error: error.message })
  }
  if (number.id) {
    const now = new Date().toISOString()
    try {
      await configureProviderWebhook(number, webhookUrlFor(number))
      const verified = await supabase.from('whatsapp_numbers').update({
        connection_state: result.state || 'open',
        connected_at: now,
        last_health_at: now,
        webhook_verified_at: now,
        active: true,
        webhook_secret: number.webhook_secret,
        ...(whatsappProvider(number) === 'zapi' && suppliedUrl ? { instance_url:result.instanceUrl || number.instance_url } : {}),
        ...(whatsappProvider(number) === 'zapi' && suppliedToken ? { api_token:number.api_token } : {}),
      }).eq('id', number.id).select('id, active').maybeSingle()
      if (verified.error || !verified.data?.active) {
        const restored = await restoreStoredWebhook()
        return res.status(restored ? 409 : 502).json({
          error: restored
            ? (verified.error?.message || 'A nova conexão não pôde ser salva; a configuração anterior foi restaurada.')
            : 'A nova conexão não pôde ser salva e o webhook anterior não pôde ser restaurado. O número foi desativado por segurança.',
        })
      }
    } catch (error) {
      // Falha de candidato mantém credenciais, segredo e estado antigos. Se a
      // própria integração salva falhou, ela é desativada para não aparentar saúde.
      const restored = await restoreStoredWebhook()
      if (!testingCandidate) await supabase.from('whatsapp_numbers').update({ active:false, webhook_verified_at:null }).eq('id', number.id)
      return res.status(502).json({
        error: testingCandidate && !restored
          ? `A nova configuração falhou e o webhook anterior não pôde ser restaurado. O número foi desativado por segurança: ${error.message}`
          : `Conexão ativa, mas o webhook não foi confirmado: ${error.message}`,
        connected: true,
      })
    }
  }
  return res.status(200).json({
    ok: true,
    connected: true,
    provider: whatsappProvider(number),
    state: result.state || 'open',
    sentByMeEnabled: true,
    webhookConfigured: Boolean(number.id),
    ...(result.instanceUrl ? { instanceUrl: result.instanceUrl } : {}),
  })
}

// ---- Meta Ads: conexão OAuth ("Login do Facebook para empresas") ----
// Mesmo padrão do Google Agenda (api/google/calendar.js): state HMAC assinada, token sempre
// criptografado, frontend nunca lê nem escreve token. Fica aqui (não em api/meta.js) pelo mesmo
// motivo do webhook/sync acima — teto de 12 funções serverless do Vercel Hobby (já no limite).

async function handleMetaConnect(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedAdmin(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const config = getMetaOAuthConfig()
  if (!isMetaOAuthConfigured(config)) return res.status(503).json({ error: 'Integração Meta Ads não configurada.' })
  const state = signState(auth.user.id, config.stateSecret)
  return res.status(200).json({ url: buildMetaAuthUrl(config, state) })
}

async function handleMetaOAuthCallback(req, res) {
  const config = getMetaOAuthConfig()
  const back = result => res.redirect(`${config.appUrl}/app/settings?meta=${result}`)
  try {
    if (req.query.error) return back('denied')
    const actorUserId = verifyState(String(req.query.state || ''), config.stateSecret)
    if (!actorUserId) return back('error')

    const supabase = adminSupabase()
    const ownerId = await resolveOwnerId(supabase, actorUserId)
    if (!await resolveClinicAdmin(supabase, { id: actorUserId }, ownerId)) return back('error')

    const shortToken = await exchangeMetaCode(config, String(req.query.code || ''))
    if (!shortToken.access_token) return back('error')
    const longToken = await exchangeMetaLongLivedToken(config, shortToken.access_token)
    if (!longToken.access_token) return back('error')

    const [pages, adAccounts] = await Promise.all([
      fetchMetaGrantedPages(config, longToken.access_token),
      fetchMetaGrantedAdAccounts(config, longToken.access_token),
    ])
    if (!pages.length) return back('no_page')

    // Lida com reconexão (login diferente do Facebook) trocando de conta de anúncios: sem isso,
    // o cache de campanhas/insights da conta ANTERIOR ficava pra sempre na tela, porque essas
    // tabelas não têm coluna ad_account_id (achado real, 14/11/2026).
    const { data: existingConn } = await supabase.from('meta_connections')
      .select('ad_account_id').eq('user_id', ownerId).maybeSingle()
    const previousAdAccountId = existingConn?.ad_account_id || null

    const base = {
      user_id: ownerId,
      connected_by: actorUserId,
      token_expires_at: computeMetaTokenExpiresAt(longToken.expires_in),
      updated_at: new Date().toISOString(),
    }

    const selection = resolveMetaConnectionSelection(pages, adAccounts)
    if (selection.autoConnect) {
      const page = pages.find(p => p.id === selection.pageId)
      const { error } = await supabase.from('meta_connections').upsert({
        ...base,
        page_id: selection.pageId,
        ad_account_id: selection.adAccountId,
        access_token_encrypted: encryptPayload({ pageToken: page.access_token, userToken: longToken.access_token }),
        status: 'conectado',
      }, { onConflict: 'user_id' })
      if (error) return back('error')
      if (shouldClearMetaCache(previousAdAccountId, selection.adAccountId)) await clearMetaDataCache(supabase, ownerId)
      // Sync inicial curto (não bloqueia a conexão se falhar/demorar) — o cron diário
      // completa a janela de 90 dias depois; isso só adianta os primeiros dias pro usuário ver algo na hora.
      try { await syncMetaInsights(supabase, { owner: ownerId, days: 7 }) } catch (e) { console.error('meta insights initial sync error:', e?.message) }
      return back('connected')
    }

    const { error } = await supabase.from('meta_connections').upsert({
      ...base,
      page_id: null,
      ad_account_id: null,
      // previousAdAccountId viaja junto pro handleMetaSelect decidir, na seleção final, se
      // precisa limpar o cache — aqui ainda não sabemos qual conta de anúncios vai ser escolhida.
      access_token_encrypted: encryptPayload({ userToken: longToken.access_token, pendingPages: pages, pendingAdAccounts: adAccounts, previousAdAccountId }),
      status: 'selecionando',
    }, { onConflict: 'user_id' })
    if (error) return back('error')
    return back('selecting')
  } catch (e) {
    console.error('meta oauth callback error:', e?.message)
    return back('error')
  }
}

async function handleMetaPending(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedAdmin(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { data: conn } = await auth.supabase.from('meta_connections')
    .select('access_token_encrypted, status').eq('user_id', auth.ownerId).maybeSingle()
  if (!conn || conn.status !== 'selecionando') return res.status(200).json({ pages: [], adAccounts: [] })
  const decrypted = decryptPayload(conn.access_token_encrypted)
  return res.status(200).json({
    pages: (decrypted?.pendingPages || []).map(p => ({ id: p.id, name: p.name })),
    adAccounts: (decrypted?.pendingAdAccounts || []).map(a => ({ id: a.id, name: a.name })),
  })
}

async function handleMetaSelect(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedAdmin(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const pageId = String(req.body?.pageId || '')
  const adAccountId = req.body?.adAccountId ? String(req.body.adAccountId) : null
  if (!pageId) return res.status(400).json({ error: 'Selecione uma Página.' })

  const { data: conn, error: readError } = await auth.supabase.from('meta_connections')
    .select('access_token_encrypted, status').eq('user_id', auth.ownerId).maybeSingle()
  if (readError || !conn || conn.status !== 'selecionando') {
    return res.status(409).json({ error: 'Nenhuma seleção pendente para esta clínica.' })
  }
  const decrypted = decryptPayload(conn.access_token_encrypted)
  const page = (decrypted?.pendingPages || []).find(p => p.id === pageId)
  if (!page) return res.status(400).json({ error: 'Página não encontrada na lista autorizada.' })
  if (adAccountId && !(decrypted?.pendingAdAccounts || []).some(a => a.id === adAccountId)) {
    return res.status(400).json({ error: 'Conta de anúncios não encontrada na lista autorizada.' })
  }

  const { error: writeError } = await auth.supabase.from('meta_connections').update({
    page_id: pageId,
    ad_account_id: adAccountId,
    access_token_encrypted: encryptPayload({ pageToken: page.access_token, userToken: decrypted.userToken }),
    status: 'conectado',
    updated_at: new Date().toISOString(),
  }).eq('user_id', auth.ownerId)
  if (writeError) return res.status(500).json({ error: 'Não foi possível salvar a seleção.' })
  if (shouldClearMetaCache(decrypted?.previousAdAccountId || null, adAccountId)) {
    await clearMetaDataCache(auth.supabase, auth.ownerId)
  }
  // Mesmo sync inicial curto do fluxo direto — só roda se escolheu uma Conta de Anúncios.
  if (adAccountId) {
    try { await syncMetaInsights(auth.supabase, { owner: auth.ownerId, days: 7 }) } catch (e) { console.error('meta insights initial sync error:', e?.message) }
  }
  return res.status(200).json({ ok: true })
}

async function handleMetaDisconnect(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedAdmin(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const config = getMetaOAuthConfig()
  const { data: conn } = await auth.supabase.from('meta_connections')
    .select('access_token_encrypted, ad_account_id').eq('user_id', auth.ownerId).maybeSingle()
  const decrypted = conn?.access_token_encrypted ? decryptPayload(conn.access_token_encrypted) : null
  if (decrypted?.userToken) await revokeMetaToken(config, decrypted.userToken)
  const { error } = await auth.supabase.from('meta_connections').delete().eq('user_id', auth.ownerId)
  if (error) return res.status(500).json({ error: 'Não foi possível desconectar.' })
  // Desconectar sem limpar o cache deixaria o dashboard mostrando os últimos dados sincronizados
  // pra sempre, mesmo sem nenhuma conexão ativa — ou, pior, os dados errados se reconectar com
  // outra conta de anúncios depois.
  if (conn?.ad_account_id) await clearMetaDataCache(auth.supabase, auth.ownerId)
  return res.status(200).json({ ok: true })
}

// Sync sob demanda pra um período arbitrário (ex.: "2026 inteiro"), diferente do cron diário
// e do sync inicial ao conectar, que só cobrem os últimos 90 dias. Autenticado pela sessão do
// próprio admin (não pelo CRON_SECRET) e sempre escopado ao dono que chamou — nunca aceita
// 'owner' arbitrário no body, ao contrário de handleMetaSync (uso interno do cron).
async function handleMetaSyncRange(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedAdmin(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })

  const since = String(req.body?.since || '')
  const until = String(req.body?.until || '')
  const todayIso = new Date().toISOString().slice(0, 10)
  const validation = validateMetaSyncRange(since, until, todayIso)
  if (!validation.ok) return res.status(400).json({ error: validation.error })

  // skipReach: período personalizado nunca grava Alcance/Frequência (a tela já mostra "—"
  // pra esses campos nesse modo) — evita sobrescrever o cache de month/30d/quarter com
  // números calculados a partir de um `until` que pode ser bem antigo.
  const summary = await syncMetaInsights(auth.supabase, { owner: auth.ownerId, since, until, skipReach: true, trigger: 'manual' })
  if (!summary.ok) return res.status(500).json({ error: summary.reason || 'Falha ao sincronizar.' })
  if (summary.failures > 0) {
    const detail = summary.details.find(d => d.error)?.error
    return res.status(502).json({ error: detail || 'Falha ao consultar o Meta para esse período.' })
  }
  return res.status(200).json({ ok: true, since, until })
}

async function handleMetaAudience(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  // Mesmo recorte da tela de Anúncios: administração e gestão.
  if (!await resolveWhatsAppManager(auth.supabase, auth.user, auth.ownerId)) return res.status(403).json({ error: 'Sem acesso aos anúncios.' })
  const since = String(req.query.since || '')
  const until = String(req.query.until || '')
  const validation = validateMetaSyncRange(since, until, new Date().toISOString().slice(0, 10))
  if (!validation.ok) return res.status(400).json({ error: validation.error })
  try {
    return res.status(200).json(await fetchMetaAudience(auth.supabase, auth.ownerId, { since, until }))
  } catch (error) {
    console.error('meta audience error:', auth.ownerId, error?.message)
    return res.status(502).json({ error: 'Não foi possível consultar o público no Meta.' })
  }
}

// ---- Meta Ads: webhook de Lead Ads (leadgen) → cria oportunidade no pipeline ----
// Fica aqui (e não em api/meta.js) por causa do teto de 12 funções serverless do Vercel Hobby.
// App único da Zentri: verificação por META_VERIFY_TOKEN (env); roteia o lead à clínica pelo page_id.
async function handleMetaWebhook(req, res) {
  // 1) Verificação do webhook (handshake do Meta).
  if (req.method === 'GET') {
    const mode = req.query['hub.mode']
    const token = req.query['hub.verify_token']
    const challenge = req.query['hub.challenge']
    if (mode === 'subscribe' && token && token === process.env.META_VERIFY_TOKEN) {
      return res.status(200).send(challenge)
    }
    return res.status(403).end()
  }
  if (req.method !== 'POST') return res.status(405).end()

  const appSecret = process.env.META_APP_SECRET
  const graphVersion = process.env.META_GRAPH_VERSION
  if (!appSecret || !graphVersion) {
    return res.status(503).json({ error: 'Meta integration is not configured' })
  }

  // 2) A assinatura é obrigatória e usa o corpo cru, antes de qualquer normalização do JSON.
  const signature = req.headers['x-hub-signature-256']
  if (!verifyWebhookSignature(req.rawBody, signature, appSecret)) {
    return res.status(401).json({ error: 'Invalid signature' })
  }

  const supabase = adminSupabase()
  const leads = parseLeadgenWebhook(req.body)
  const failedLeadIds = []
  for (const lead of leads) {
    try {
      // Descobre a clínica dona pela página do lead.
      const { data: conn, error: connectionError } = await supabase
        .from('meta_connections')
        .select('user_id, access_token_encrypted')
        .eq('page_id', lead.pageId)
        .in('status', ['conectado', 'expirando'])
        .maybeSingle()
      if (connectionError) throw connectionError
      const pageToken = conn?.access_token_encrypted ? decryptPayload(conn.access_token_encrypted)?.pageToken : null
      if (!pageToken) {
        console.warn('meta lead ignored: page is not configured', lead.pageId)
        continue
      }

      const full = await fetchLeadData(lead.leadgenId, pageToken, graphVersion)
      const fields = mapLeadFields(full?.field_data)
      const { error: rpcError } = await supabase.rpc('ensure_meta_lead', {
        p_owner: conn.user_id,
        p_meta_lead_id: lead.leadgenId,
        p_name: fields.name,
        p_phone: fields.phone,
        p_email: fields.email,
        p_campaign_id: lead.campaignId || full?.campaign_id || null,
        p_ad_id: lead.adId || full?.ad_id || null,
        p_form_id: lead.formId || full?.form_id || null,
      })
      if (rpcError) throw rpcError
    } catch (e) {
      failedLeadIds.push(lead.leadgenId)
      console.error('meta lead ingest error:', lead.leadgenId, e?.message)
    }
  }

  // Um erro transitório precisa chegar à Meta para que a entrega seja tentada novamente.
  if (failedLeadIds.length) {
    return res.status(500).json({ error: 'Meta lead ingest failed', failed: failedLeadIds.length })
  }
  return res.status(200).json({ ok: true })
}

async function handleProcessMediaQueue(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error:'Method not allowed' })
  const secret = process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET
  const headerSecret = req.headers['x-cron-secret'] || req.headers['X-Cron-Secret'] || ''
  const bearer = (req.headers.authorization || '').startsWith('Bearer ') ? req.headers.authorization.slice(7) : ''
  let ownerId = null
  const isCron = Boolean(secret && (headerSecret === secret || bearer === secret))
  if (!isCron) {
    // Recuperar mídia não é configuração: qualquer pessoa da equipe pode disparar.
    const auth = await authenticatedUser(req)
    if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
    ownerId = auth.ownerId
  }
  try {
    const summary = await processWhatsAppMediaQueue({ limit:req.query?.limit, ownerId })
    return res.status(200).json({ ok:true, ...summary })
  } catch (error) {
    console.error('whatsapp media queue error:', error?.message)
    return res.status(500).json({ error:'WhatsApp media queue failed' })
  }
}

async function handleProcessAutomations(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error:'Method not allowed' })
  const secret = process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET
  const headerSecret = req.headers['x-cron-secret'] || req.headers['X-Cron-Secret'] || ''
  const bearer = (req.headers.authorization || '').startsWith('Bearer ') ? req.headers.authorization.slice(7) : ''
  const isCron = Boolean(secret && (headerSecret === secret || bearer === secret))
  let ownerId = null
  if (!isCron) {
    const auth = await authenticatedAdmin(req)
    if (auth.error) return res.status(auth.error.status).json({ error:auth.error.message })
    ownerId = auth.ownerId
  }
  try {
    const summary = await runWhatsAppAutomations(adminSupabase(), { todayISO:todayInBRT(), ownerId, now:new Date() })
    return res.status(200).json({ ok:true, manual:!isCron, ...summary })
  } catch (error) {
    console.error('whatsapp automation process error:', error?.message)
    return res.status(500).json({ error:'WhatsApp automation process failed' })
  }
}

// ---- Enviar (autenticado pelo app, por número escolhido) ----
async function handleSend(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const authHeader = req.headers.authorization
  if (!authHeader?.startsWith('Bearer ')) return res.status(401).json({ error: 'Missing auth' })

  const supabase = adminSupabase()
  const { data: { user } = {}, error: authErr } = await supabase.auth.getUser(authHeader.slice(7))
  if (authErr || !user) return res.status(401).json({ error: 'Unauthorized' })

  const { patientId, phone: rawPhone, contactPhone: rawContactPhone, chatLid: rawChatLid, isGroup: groupHint, text, whatsappNumberId, conversationNumberId, conversationMessageId, type, mediaUrl, mediaMime, caption, fileName, quotedMessageId } = req.body || {}
  let requestId
  try { requestId = normalizeWhatsAppRequestId(req.body?.requestId) } catch (error) {
    return res.status(400).json({ error:error.message })
  }
  const isGroup = groupHint === true || /(?:-group|@g\.us)$/i.test(String(rawPhone || ''))
  const phone = normalizeWhatsAppAddress(rawPhone, isGroup)
  const chatLid = isGroup ? null : (normalizeWhatsAppLid(rawChatLid) || normalizeWhatsAppLid(phone) || null)
  const contactPhone = isGroup ? null : (normalizePhone(rawContactPhone) || (!chatLid ? normalizePhone(phone) : '') || null)
  const isMedia = ['image', 'audio', 'video', 'document'].includes(type)
  if (!phone) return res.status(400).json({ error: 'phone é obrigatório' })
  if (!whatsappNumberId) return res.status(400).json({ error: 'whatsappNumberId é obrigatório' })
  if (conversationNumberId && conversationNumberId !== whatsappNumberId) {
    return res.status(409).json({ error:'Esta conversa pertence a outro número. Inicie um novo atendimento para trocar o remetente.' })
  }
  if (isMedia) {
    if (!mediaUrl) return res.status(400).json({ error: 'mediaUrl é obrigatório para mídia' })
  } else if (!text) {
    return res.status(400).json({ error: 'text é obrigatório' })
  }

  const ownerId = await resolveOwnerId(supabase, user.id)

  // Credenciais do número escolhido (deve pertencer à clínica).
  const { data: num } = await getWhatsAppNumber(supabase, whatsappNumberId)
  if (!num || num.user_id !== ownerId) return res.status(400).json({ error: 'Número inválido para esta clínica' })
  if (!providerAvailable(num)) return res.status(409).json({ error: 'Este número está inativo ou desconectado. Reconecte-o antes de enviar mensagens.' })

  if (conversationNumberId) {
    if (!conversationMessageId) return res.status(409).json({ error:'A referência desta conversa está incompleta. Recarregue o atendimento antes de responder.' })
    const { data:conversationReference, error:conversationError } = await supabase.from('whatsapp_messages')
      .select('id, whatsapp_number_id, phone, chat_lid, contact_phone, is_group')
      .eq('id', conversationMessageId)
      .eq('user_id', ownerId)
      .maybeSingle()
    if (conversationError || !conversationReferenceMatches(conversationReference, {
      whatsappNumberId,
      phone,
      chatLid,
      contactPhone,
      isGroup,
    })) {
      return res.status(409).json({ error:'A conversa não pertence a este número ou destinatário. Recarregue o atendimento antes de responder.' })
    }
  }

  // A citação precisa ser desta mesma conversa: nunca leva trecho de outra pessoa.
  let quoted = null
  if (quotedMessageId) {
    const { data } = await supabase.from('whatsapp_messages')
      .select('id, whatsapp_number_id, phone, chat_lid, contact_phone, is_group, provider_message_id, body, deleted_at')
      .eq('id', quotedMessageId).eq('user_id', ownerId).maybeSingle()
    if (!data?.provider_message_id || data.deleted_at || !conversationReferenceMatches(data, { whatsappNumberId, phone, chatLid, contactPhone, isGroup })) {
      return res.status(409).json({ error:'A mensagem citada não está mais disponível nesta conversa.' })
    }
    quoted = data
  }

  // Nunca confia no patientId vindo do navegador: o vínculo só é aceito se o
  // paciente pertencer à mesma clínica autenticada.
  let verifiedPatientId = null
  if (!isGroup && patientId) {
    const { data: patient } = await supabase.from('patients')
      .select('id')
      .eq('id', patientId)
      .eq('user_id', ownerId)
      .maybeSingle()
    if (!patient) return res.status(400).json({ error: 'Paciente inválido para esta clínica' })
    verifiedPatientId = patient.id
  }

  // Admin escopado À CLÍNICA (owner ou role='admin' nela). Não admin só envia pelos números dele.
  let isAdmin = user.id === ownerId
  if (!isAdmin) {
    const { data: clinic } = await supabase.from('clinics').select('id').eq('owner_id', ownerId).maybeSingle()
    if (clinic) {
      const { data: adminMem } = await supabase.from('clinic_members')
        .select('id').eq('user_id', user.id).eq('clinic_id', clinic.id).eq('role', 'admin').maybeSingle()
      isAdmin = !!adminMem
    }
  }
  if (!isAdmin && num.assigned_user_id !== user.id) {
    return res.status(403).json({ error: 'Este número não está atribuído a você.' })
  }

  if (!providerReady(num)) return res.status(502).json({ error: 'Número sem conexão de WhatsApp configurada' })

  // Mídia só pode apontar para o Storage da PRÓPRIA clínica (fecha URL externa/javascript: e cross-clínica).
  const mediaPath = isMedia ? clinicWhatsAppMediaPath(mediaUrl, ownerId, OUTBOUND_MEDIA_BUCKET) : null
  if (isMedia && !mediaPath) return res.status(400).json({ error: 'Referência de mídia inválida (fora do storage da clínica).' })
  let providerMediaUrl = null
  if (isMedia) {
    const signed = await supabase.storage.from(OUTBOUND_MEDIA_BUCKET).createSignedUrl(mediaPath, 900)
    if (signed.error || !signed.data?.signedUrl) return res.status(502).json({ error: 'Não foi possível liberar a mídia para envio.' })
    providerMediaUrl = signed.data.signedUrl
  }

  // O nome do arquivo identifica o documento no histórico quando não há legenda.
  const bodyText = isMedia ? (caption || (type === 'document' ? fileName : '') || '') : text
  const msgType = isMedia ? type : 'text'
  const contactId = isGroup ? null : await ensureWhatsAppContact(supabase, {
    ownerId,
    whatsappNumberId: num.id,
    identityKey: chatLid || contactPhone || phone,
    phone: contactPhone,
    chatLid,
    patientId: verifiedPatientId,
  })
  const insertBase = {
    user_id: ownerId, patient_id: verifiedPatientId, contact_id: contactId, phone, direction: 'outbound', body: bodyText,
    client_request_id: requestId,
    chat_lid: chatLid, contact_phone: contactPhone,
    is_group: isGroup,
    whatsapp_number_id: num.id, provider: whatsappProvider(num), msg_type: msgType, media_url: mediaUrl ?? null, media_mime: mediaMime ?? null,
    ...(quoted ? { quoted_provider_message_id: quoted.provider_message_id, quoted_text: String(quoted.body || '').slice(0, 500) || null } : {}),
  }

  const payloadHash = whatsappSendRequestFingerprint({
    ownerId,
    whatsappNumberId:num.id,
    patientId:verifiedPatientId,
    phone,
    chatLid,
    contactPhone,
    isGroup,
    msgType,
    bodyText,
    mediaUrl,
    mediaMime,
    fileName,
    quotedProviderMessageId:quoted?.provider_message_id,
  })
  const requestFields = 'id, whatsapp_number_id, payload_hash, status, provider_message_id, whatsapp_message_id'
  let { data:sendRequest, error:requestError } = await supabase.from('whatsapp_send_requests').insert({
    user_id:ownerId,
    whatsapp_number_id:num.id,
    request_id:requestId,
    payload_hash:payloadHash,
    provider:whatsappProvider(num),
    status:'pending',
  }).select(requestFields).single()

  if (requestError?.code === '23505') {
    let existingResult = await supabase.from('whatsapp_send_requests')
      .select(requestFields)
      .eq('user_id', ownerId)
      .eq('request_id', requestId)
      .maybeSingle()
    let matchedByPayload = false
    if (!existingResult.data && !existingResult.error) {
      // Nenhuma linha com este request_id: a colisão veio do índice parcial de
      // payload_hash, ou seja, outra aba/clique já está enviando o MESMO
      // conteúdo com um request_id diferente. Nunca chamamos o provedor aqui.
      existingResult = await supabase.from('whatsapp_send_requests')
        .select(requestFields)
        .eq('user_id', ownerId)
        .eq('payload_hash', payloadHash)
        .in('status', ['pending', 'accepted'])
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle()
      matchedByPayload = true
    }
    if (existingResult.error || !existingResult.data) return res.status(500).json({ error:'Não foi possível confirmar a tentativa anterior.' })
    sendRequest = existingResult.data
    if (matchedByPayload) {
      if (payloadCollisionAction(sendRequest, num.id) === 'conflict') {
        return res.status(409).json({ error:'Este identificador de envio já foi usado com outro conteúdo.' })
      }
      return res.status(202).json({ ok:true, pending:true, resolutionRequired:true })
    }
    const action = existingSendRequestAction(sendRequest, payloadHash)
    if (action === 'conflict' || sendRequest.whatsapp_number_id !== num.id) {
      return res.status(409).json({ error:'Este identificador de envio já foi usado com outro conteúdo.' })
    }
    if (action === 'reuse') return res.status(200).json({ ok:true, reused:true, messageId:sendRequest.whatsapp_message_id })
    if (action === 'wait') {
      const recovered = await supabase.from('whatsapp_messages')
        .select('id')
        .eq('user_id', ownerId)
        .eq('client_request_id', requestId)
        .maybeSingle()
      if (recovered.data?.id) {
        await supabase.from('whatsapp_send_requests').update({
          status:'persisted', whatsapp_message_id:recovered.data.id, error_message:null, updated_at:new Date().toISOString(),
        }).eq('id', sendRequest.id)
        return res.status(200).json({ ok:true, reused:true, messageId:recovered.data.id })
      }
      return res.status(202).json({ ok:true, pending:true, resolutionRequired:true })
    }
    if (action === 'retry') {
      const claimed = await supabase.from('whatsapp_send_requests').update({
        status:'pending', error_message:null, updated_at:new Date().toISOString(),
      }).eq('id', sendRequest.id).eq('status', 'failed').select(requestFields).maybeSingle()
      if (claimed.error) return res.status(500).json({ error:'Não foi possível retomar o envio.' })
      if (!claimed.data) return res.status(202).json({ ok:true, pending:true })
      sendRequest = claimed.data
    }
  } else if (requestError) {
    if (['42P01', 'PGRST204', 'PGRST205'].includes(requestError.code)) {
      return res.status(409).json({ error:'Aplique whatsapp_three_number_safety.sql antes de enviar mensagens.' })
    }
    return res.status(500).json({ error:'Não foi possível reservar o envio com segurança.' })
  }

  let providerId = sendRequest?.provider_message_id || null
  if (!providerId) {
    try {
      providerId = isMedia
        ? await sendProviderMedia(num, type, { to: phone, mediaUrl: providerMediaUrl, caption: caption || '', fileName: fileName || '', mediaMime: mediaMime || '', quotedId:quoted?.provider_message_id })
        : await sendProviderText(num, phone, text, { quotedId:quoted?.provider_message_id })
    } catch (err) {
      const definitiveFailure = providerFailureIsDefinitive(err?.statusCode)
      await supabase.from('whatsapp_send_requests').update({
        status:definitiveFailure ? 'failed' : 'unknown',
        error_message:String(err?.message || 'Falha no provedor').slice(0, 1000),
        updated_at:new Date().toISOString(),
      }).eq('id', sendRequest.id).eq('status', 'pending')
      if (!definitiveFailure) return res.status(202).json({ ok:true, pending:true, resolutionRequired:true })
      return res.status(502).json({ error:err.message })
    }
    const accepted = await supabase.from('whatsapp_send_requests').update({
      status:'accepted', provider_message_id:providerId, error_message:null, updated_at:new Date().toISOString(),
    }).eq('id', sendRequest.id).eq('status', 'pending')
    if (accepted.error) {
      // O provedor já devolveu um ID inequívoco. Persistimos o histórico mesmo
      // que este checkpoint falhe; o client_request_id recupera a tentativa.
      console.error('whatsapp send checkpoint error:', accepted.error.message)
    }
  }

  const { data: msg, error: insertError } = await insertWhatsAppMessage(
    supabase,
    { ...insertBase, status: 'sent', provider_message_id: providerId },
    { selectId: true },
  )

  if (insertError?.code === '23505') {
    let existingResult = await supabase.from('whatsapp_messages')
      .select('id')
      .eq('user_id', ownerId)
      .eq('client_request_id', requestId)
      .maybeSingle()
    if (!existingResult.data && !existingResult.error) existingResult = await supabase.from('whatsapp_messages')
      .select('id')
      .eq('user_id', ownerId)
      .eq('whatsapp_number_id', num.id)
      .eq('provider', whatsappProvider(num))
      .eq('provider_message_id', providerId)
      .maybeSingle()
    const { data:existing, error:existingError } = existingResult
    if (existingError || !existing) return res.status(500).json({ error: 'Mensagem enviada, mas o histórico não pôde ser confirmado.' })
    await supabase.from('whatsapp_send_requests').update({
      status:'persisted', whatsapp_message_id:existing.id, error_message:null, updated_at:new Date().toISOString(),
    }).eq('id', sendRequest.id)
    return res.status(200).json({ ok: true, reused:true, messageId: existing.id })
  }
  if (insertError) {
    await supabase.from('whatsapp_send_requests').update({
      status:'accepted', error_message:String(insertError.message || 'Falha no histórico').slice(0, 1000), updated_at:new Date().toISOString(),
    }).eq('id', sendRequest.id)
    return res.status(500).json({ error: 'Mensagem enviada, mas não foi possível salvá-la no histórico.' })
  }

  await supabase.from('whatsapp_send_requests').update({
    status:'persisted', whatsapp_message_id:msg?.id || null, error_message:null, updated_at:new Date().toISOString(),
  }).eq('id', sendRequest.id)

  return res.status(200).json({ ok: true, messageId: msg?.id })
}

// ---- Reagir a uma mensagem ----
async function handleReact(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await authenticatedUser(req)
  if (auth.error) return res.status(auth.error.status).json({ error: auth.error.message })
  const { supabase, user, ownerId } = auth
  const emoji = String(req.body?.emoji ?? '')
  if (emoji.length > 16 || /[\p{L}\p{N}\s<>]/u.test(emoji)) return res.status(400).json({ error: 'Reação inválida.' })
  const { data: target } = await supabase.from('whatsapp_messages')
    .select('id, whatsapp_number_id, phone, chat_lid, contact_phone, is_group, patient_id, contact_id, direction, provider_message_id, sender_lid, sender_phone, deleted_at')
    .eq('id', String(req.body?.messageId || '')).eq('user_id', ownerId).maybeSingle()
  if (!target?.provider_message_id || target.deleted_at) return res.status(404).json({ error: 'Esta mensagem não pode receber reação.' })
  const { data: number } = await getWhatsAppNumber(supabase, target.whatsapp_number_id)
  if (!await canSendFromNumber(supabase, user, ownerId, number)) return res.status(403).json({ error: 'Este número não está atribuído a você.' })
  if (!providerAvailable(number)) return res.status(409).json({ error: 'Este número está desconectado. Reconecte-o antes de reagir.' })
  const fromMe = target.direction === 'outbound'
  let providerId
  try {
    providerId = await sendProviderReaction(number, {
      to:target.phone, providerMessageId:target.provider_message_id, fromMe, emoji,
      participant:target.is_group && !fromMe ? (target.sender_lid || target.sender_phone) : null,
    })
  } catch (error) { return res.status(502).json({ error: error.message }) }
  const { data, error } = await insertWhatsAppMessage(supabase, {
    user_id:ownerId, patient_id:target.patient_id, contact_id:target.contact_id, phone:target.phone, chat_lid:target.chat_lid, contact_phone:target.contact_phone,
    is_group:target.is_group, direction:'outbound', body:emoji ? `Reação: ${emoji}` : '[Reação]', status:'sent', provider_message_id:providerId,
    whatsapp_number_id:number.id, provider:whatsappProvider(number), msg_type:'text',
    reaction_emoji:emoji || null, reaction_target_provider_message_id:target.provider_message_id,
  }, { selectId:true })
  if (error && error.code !== '23505') return res.status(500).json({ error: 'A reação foi enviada, mas não entrou no histórico.' })
  return res.status(200).json({ ok: true, messageId:data?.id || null })
}

// ---- Receber (webhook do provider, por número) ----
async function handleWebhook(req, res) {
  if (req.method === 'GET') {
    const challenge = req.query['hub.challenge']
    if (challenge) return res.status(200).send(challenge)
    return res.status(200).json({ ok: true })
  }
  if (req.method !== 'POST') return res.status(405).end()

  const numberId = req.query.number
  if (!numberId) return res.status(200).json({ ok: true })

  const supabase = adminSupabase()
  const { data: num } = await getWhatsAppNumber(supabase, numberId)
  if (!num) return res.status(200).json({ ok: true })

  // Valida o token do webhook deste número.
  const token = req.headers['x-webhook-token'] || req.query.token
  // Fail-closed: um registro legado/manual sem segredo nunca aceita callbacks.
  // A reconexão administrativa gera e confirma um segredo antes de reativá-lo.
  if (!num.webhook_secret) {
    await recordSecurityEvent(supabase, { eventType:'webhook_denied', ownerId:num.user_id, route:'/api/whatsapp?action=webhook', requestIp:req.headers['x-forwarded-for'], metadata:{ reason:'missing_secret', number_id:numberId } })
    return res.status(503).json({ error: 'Webhook secret is not configured' })
  }
  if (token !== num.webhook_secret) {
    await recordSecurityEvent(supabase, { eventType:'webhook_denied', ownerId:num.user_id, route:'/api/whatsapp?action=webhook', requestIp:req.headers['x-forwarded-for'], metadata:{ reason:'invalid_token', number_id:numberId } })
    return res.status(401).json({ error: 'Invalid webhook token' })
  }
  const provider = whatsappProvider(num)
  const metadata = providerWebhookMetadata(provider, req.body)
  if (provider === 'evolution' && metadata.instanceName && metadata.instanceName !== num.provider_instance_name) {
    return res.status(401).json({ error: 'Webhook instance mismatch' })
  }

  let audit
  try {
    audit = await beginWebhookEvent(supabase, num, metadata, req)
  } catch (error) {
    console.error('whatsapp webhook audit error:', error.message)
    return res.status(500).json({ error: 'Webhook could not be durably recorded' })
  }
  if (audit.duplicate) return res.status(200).json({ ok: true, duplicate: true })

  // A ordem relevante é a de chegada durável ao inbox, não o instante em que
  // cada função serverless terminou. Webhooks concorrentes podem concluir na
  // ordem inversa (ex.: `connecting` antigo depois de `open` novo).
  const receivedAt = audit.receivedAt || new Date().toISOString()
  const healthPatch = { last_webhook_at: receivedAt, last_webhook_event: metadata.eventType }
  const isConnectionUpdate = provider === 'evolution' && metadata.eventType === 'connection.update'
  if (isConnectionUpdate) {
    const state = parseEvolutionConnectionState(req.body)
    let canActivate = false
    if (state === 'open' && !num.active) {
      const { count } = await supabase.from('whatsapp_numbers')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', num.user_id)
        .eq('active', true)
        .neq('id', num.id)
      canActivate = Number(count || 0) < 3
    }
    Object.assign(healthPatch, buildConnectionHealthPatch(state, { now: receivedAt, wasActive: num.active, canActivate }))
  }
  // Eventos de ciclo de vida da conexão (connection.update) sempre atualizam o estado,
  // mesmo com o número inativo — sem isso, escanear o QR de um número inativo nunca
  // destrava a reconexão (o evento real chega e é descartado antes de ser lido).
  // Mensagens/status/automações continuam bloqueados enquanto o número não reativar.
  if (isConnectionUpdate) {
    // Compare-and-set no próprio UPDATE: se um evento mais novo já venceu a
    // corrida, o antigo não encontra linha e não consegue regredir `open` para
    // `connecting`. Replays antigos obedecem à mesma proteção.
    const connectionUpdate = await supabase.from('whatsapp_numbers')
      .update(healthPatch)
      .eq('id', num.id)
      .or(connectionHealthOrderFilter(receivedAt))
      .select('id')
      .maybeSingle()
    if (connectionUpdate.error) {
      await finishWebhookEvent(supabase, audit.id, 'failed', connectionUpdate.error.message)
      return res.status(500).json({ error: 'Connection state update failed' })
    }
    await finishWebhookEvent(supabase, audit.id, 'processed')
    return res.status(200).json({ ok:true, connectionUpdated:Boolean(connectionUpdate.data), stale:!connectionUpdate.data })
  }
  // Recuperar uma mensagem antiga não é um sinal novo do WhatsApp.
  if (num.active && !req.replayAuditId) {
    await supabase.from('whatsapp_numbers').update(healthPatch).eq('id', num.id)
  }

  if (!shouldProcessWebhookPayload({ wasActive: num.active, reactivated:false })) {
    await finishWebhookEvent(supabase, audit.id, 'ignored', 'Número inativo no recebimento.')
    return res.status(200).json({ ok: true, inactive: true })
  }

  // Atualiza o ciclo real da mensagem enviada (enviada → entregue → lida).
  // Nunca regride um status mais avançado se callbacks chegarem fora de ordem.
  const statusEvents = parseProviderMessageStatuses(provider, req.body)
  if (statusEvents.length) {
    for (const statusEvent of statusEvents) {
      const priorStatuses = {
        sent: ['sent'],
        delivered: ['sent'],
        read: ['sent', 'delivered'],
        failed: ['sent'],
      }[statusEvent.status]
      const { error } = await supabase.from('whatsapp_messages')
        .update({ status: statusEvent.status })
        .eq('user_id', num.user_id)
        .eq('whatsapp_number_id', num.id)
        .eq('provider', provider)
        .in('provider_message_id', statusEvent.providerMessageIds)
        .in('status', priorStatuses)
      if (error) {
        console.error('whatsapp status update error:', error.message)
        await finishWebhookEvent(supabase, audit.id, 'failed', error.message)
        return res.status(500).json({ error: 'Message status update failed' })
      }
    }
    await finishWebhookEvent(supabase, audit.id, 'processed')
    return res.status(200).json({ ok: true })
  }

  // Apagada para todos ou editada: marca a mensagem original, sem perder o texto.
  const change = provider === 'evolution' ? parseEvolutionMessageChange(req.body) : null
  if (change) {
    const { error } = await supabase.from('whatsapp_messages')
      .update({ [change.kind === 'deleted' ? 'deleted_at' : 'edited_at']: change.at || receivedAt })
      .eq('user_id', num.user_id).eq('whatsapp_number_id', num.id).in('provider_message_id', change.providerMessageIds)
    const failed = error && !missingMessageFields(error, ['deleted_at', 'edited_at'])
    await finishWebhookEvent(supabase, audit.id, failed ? 'failed' : 'processed', failed ? error.message : null)
    return failed ? res.status(500).json({ error: 'Message change failed' }) : res.status(200).json({ ok: true })
  }

  const parsed = parseProviderIncomingMessage(provider, req.body)
  if (!parsed) {
    await finishWebhookEvent(supabase, audit.id, 'ignored')
    return res.status(200).json({ ok: true })
  }

  // URLs dos providers são temporárias ou criptografadas. A mensagem é salva
  // primeiro e a cópia para o Storage privado fica na fila durável; assim um
  // download lento não impede a Evolution de confirmar o recebimento.
  const mediaPending = parsed.msgType !== 'text'
  if (mediaPending) parsed.mediaUrl = null

  const ownerUserId = num.user_id

  // Se o callback veio apenas com `@lid`, reutiliza o vínculo reconciliado por
  // uma sincronização anterior. A consulta é exata por clínica, número e LID;
  // nunca tenta adivinhar pelo nome exibido ou pelos últimos dígitos do LID.
  let historicalIdentity = null
  if (!parsed.isGroup && parsed.chatLid) {
    let identityResult = await supabase.from('whatsapp_messages')
      .select('patient_id, contact_id, contact_phone, chat_name, chat_photo')
      .eq('user_id', ownerUserId)
      .eq('whatsapp_number_id', num.id)
      .eq('chat_lid', parsed.chatLid)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (missingMessageFields(identityResult.error, ['contact_id'])) {
      identityResult = await supabase.from('whatsapp_messages')
        .select('patient_id, contact_phone, chat_name, chat_photo')
        .eq('user_id', ownerUserId)
        .eq('whatsapp_number_id', num.id)
        .eq('chat_lid', parsed.chatLid)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    }
    if (!missingMessageIdentitySchema(identityResult.error)) historicalIdentity = identityResult.data
  }
  const contactPhone = parsed.contactPhone || historicalIdentity?.contact_phone || null

  // Grupo nunca é paciente. Para conversa individual, o casamento permanece
  // estrito: ambiguidade de telefone não atribui a pessoa errada.
  let patientId = historicalIdentity?.patient_id || null
  if (!parsed.isGroup && !patientId && contactPhone) {
    const { data: patients } = await supabase.from('patients').select('id, phone').eq('user_id', ownerUserId)
    patientId = matchPatientId(patients || [], contactPhone)
  }

  // Toda conversa individual ganha um contato CRM. Isso é apenas identidade e
  // classificação: não cria paciente nem oportunidade automaticamente.
  const contactId = parsed.isGroup ? null : (historicalIdentity?.contact_id || await ensureWhatsAppContact(supabase, {
    ownerId: ownerUserId,
    whatsappNumberId: num.id,
    identityKey: parsed.chatLid || contactPhone || parsed.phone,
    phone: contactPhone,
    chatLid: parsed.chatLid,
    name: parsed.senderName || parsed.chatName || null,
    photo: parsed.chatPhoto || parsed.senderPhoto || null,
    patientId,
  }))

  // Um mesmo participante pode chegar ora com nome/telefone, ora somente com
  // participantLid. Reutiliza exclusivamente o vínculo exato já observado no
  // mesmo grupo e número da clínica; nunca tenta converter LID em telefone.
  let historicalSender = null
  if (parsed.isGroup && parsed.senderLid && (!parsed.senderName || !parsed.senderPhone)) {
    const { data, error } = await supabase.from('whatsapp_messages')
      .select('sender_name, sender_phone, sender_photo')
      .eq('user_id', ownerUserId)
      .eq('whatsapp_number_id', num.id)
      .eq('phone', parsed.phone)
      .eq('sender_lid', parsed.senderLid)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!missingMessageIdentitySchema(error)) historicalSender = data
  }

  const row = {
    user_id: ownerUserId, patient_id: patientId, contact_id: contactId, phone: parsed.phone, direction: parsed.direction,
    body: parsed.text, status: parsed.status, provider_message_id: parsed.providerMessageId,
    whatsapp_number_id: num.id, provider,
    chat_lid: parsed.chatLid,
    contact_phone: contactPhone,
    is_group: parsed.isGroup,
    chat_name: parsed.chatName || historicalIdentity?.chat_name || null,
    chat_photo: parsed.chatPhoto || historicalIdentity?.chat_photo || null,
    sender_name: parsed.senderName || historicalSender?.sender_name || null,
    sender_phone: parsed.senderPhone || historicalSender?.sender_phone || null,
    sender_lid: parsed.senderLid || null,
    sender_photo: parsed.senderPhoto || historicalSender?.sender_photo || null,
    msg_type: parsed.msgType || 'text', media_url: parsed.mediaUrl || null, media_mime: parsed.mediaMime || null,
    reaction_emoji: parsed.reactionEmoji || null,
    reaction_target_provider_message_id: parsed.reactionTargetProviderMessageId || null,
    quoted_provider_message_id: parsed.quotedProviderMessageId || null,
    quoted_text: parsed.quotedText || null,
  }
  if (parsed.createdAt) row.created_at = parsed.createdAt
  const { error } = await insertWhatsAppMessage(supabase, row)

  // 23505 = índice único (mensagem duplicada) → idempotente, ignora.
  if (error && error.code !== '23505') {
    console.error('whatsapp webhook insert error:', error.message)
    await finishWebhookEvent(supabase, audit.id, 'failed', error.message)
    return res.status(500).json({ error: 'Message persistence failed' })
  }
  if (error?.code === '23505') {
    await finishWebhookEvent(supabase, audit.id, 'ignored')
    return res.status(200).json({ ok: true, duplicate: true })
  }

  if (mediaPending) {
    await markMediaPending(supabase, audit.id)
    if (!req.replayAuditId) runAfterResponse(() => processWhatsAppMediaQueue({ eventId:audit.id }))
    return res.status(200).json({ ok:true, mediaQueued:true })
  }

  // IA sugere avanço de estágio (sugere e confirma). Nunca derruba o recebimento.
  // Mensagem recuperada dias depois não descreve o momento atual da pessoa.
  const recent = !parsed.createdAt || Date.now() - Date.parse(parsed.createdAt) < 24 * 60 * 60 * 1000
  if (recent && !parsed.isGroup && (patientId || contactId) && parsed.direction === 'inbound') {
    try {
      // A sugestão de estágio é opcional. O recebimento da mensagem não pode
      // ficar aguardando banco/IA por vários segundos, especialmente quando a
      // Evolution está entregando uma sequência de eventos.
      await Promise.race([
        maybeSuggestStage(supabase, ownerUserId, { patientId, contactId }, parsed),
        new Promise(resolve => setTimeout(resolve, 1200)),
      ])
    } catch (e) {
      console.error('stage suggestion error:', e?.message)
    }
  }

  await finishWebhookEvent(supabase, audit.id, 'processed')
  return res.status(200).json({ ok: true })
}

// Analisa a conversa e, se houver avanço claro, grava uma SUGESTÃO (pending) na oportunidade.
// A IA nunca move o funil — só o humano confirma. Barato: pré-filtro + cooldown antes de chamar a IA.
async function maybeSuggestStage(supabase, ownerUserId, { patientId, contactId }, parsed) {
  let oppQuery = supabase
    .from('opportunities')
    .select('id, stage, suggestion_status, suggested_at')
    .eq('user_id', ownerUserId)
    .eq('status', 'aberto')
    .order('created_at', { ascending: false })
    .limit(1)
  oppQuery = contactId ? oppQuery.eq('contact_id', contactId) : oppQuery.eq('patient_id', patientId)
  const { data: opp } = await oppQuery.maybeSingle()
  if (!opp) return

  // Cooldown: não re-sugere se já há sugestão pendente recente (evita spam e custo).
  const cooldownMin = Number(process.env.AI_SUGGEST_COOLDOWN_MIN || 10)
  if (opp.suggestion_status === 'pending' && opp.suggested_at) {
    const ageMin = (Date.now() - new Date(opp.suggested_at).getTime()) / 60000
    if (ageMin < cooldownMin) return
  }

  // Pré-filtro grátis: só chama a IA se a mensagem sinalizar um estágio à frente.
  if (!shouldRunAI(parsed.text, opp.stage)) return

  // Últimas mensagens da conversa (cronológicas) para a classificação.
  let recentQuery = supabase
    .from('whatsapp_messages')
    .select('direction, body, created_at')
    .eq('user_id', ownerUserId)
    .order('created_at', { ascending: false })
    .limit(12)
  recentQuery = contactId ? recentQuery.eq('contact_id', contactId) : recentQuery.eq('phone', parsed.phone)
  const { data: recent } = await recentQuery
  const messages = (recent || []).slice().reverse()

  const raw = await classifyStageWithAI(buildSuggestionInput(messages, opp.stage))
  const minConfidence = Number(process.env.AI_SUGGEST_MIN_CONFIDENCE || 0.7)
  const result = parseSuggestionResult(raw, { currentStage: opp.stage, minConfidence })
  if (!result) return

  await supabase
    .from('opportunities')
    .update({
      suggested_stage: result.stage,
      suggested_reason: result.reason,
      suggested_confidence: result.confidence,
      suggested_at: new Date().toISOString(),
      suggestion_status: 'pending',
    })
    .eq('id', opp.id)
}
