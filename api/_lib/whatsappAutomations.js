// api/_lib/whatsappAutomations.js
// Motor das automações de saída de WhatsApp (lembrete + follow-up).
// Parte PURA (testável): addDays, formatBR, renderTemplate, planReminders, planFollowups.
// Parte orquestração: runWhatsAppAutomations(admin, { todayISO }) — lê fontes, agenda, envia.
// Idempotente: guard-log (índice único) antes de enviar. Fail-safe: nunca lança pra cima.
import { providerAvailable, sendProviderText, whatsappProvider } from './whatsappProvider.js'

// ---------- Puro ----------

// Soma n dias a uma data 'YYYY-MM-DD' sem drift de fuso (parse em UTC ao meio-dia).
export function addDays(iso, n) {
  const [y, m, d] = String(iso).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  dt.setUTCDate(dt.getUTCDate() + Number(n || 0))
  return dt.toISOString().slice(0, 10)
}

function clinicParts(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  }).formatToParts(now).map(part => [part.type, part.value]))
  return { date:`${parts.year}-${parts.month}-${parts.day}`, time:`${parts.hour}:${parts.minute}` }
}

function localMinute(date, time = '00:00') {
  const [year, month, day] = String(date).split('-').map(Number)
  const [hour, minute] = String(time).slice(0, 5).split(':').map(Number)
  return Date.UTC(year, (month || 1) - 1, day || 1, hour || 0, minute || 0) / 60000
}

export function reminderTarget(now, offsetMinutes) {
  const current = clinicParts(now)
  const target = new Date(localMinute(current.date, current.time) * 60000 + Number(offsetMinutes || 0) * 60000)
  return { date:target.toISOString().slice(0, 10), time:target.toISOString().slice(11, 16) }
}

export function isReminderDue(event, now, offsetMinutes) {
  if (!event?.start_time) return true
  const current = clinicParts(now)
  const appointment = localMinute(event.date, event.start_time)
  const currentMinute = localMinute(current.date, current.time)
  const difference = appointment - currentMinute
  // O GitHub Actions roda a cada 5 minutos. A janela absorve alguns minutos
  // de atraso do scheduler sem transformar o lembrete em um envio muito tardio.
  return Math.abs(difference - Number(offsetMinutes || 0)) <= 10
}

export function normalizeReminderOffsets(value, fallback = 1440) {
  const allowed = new Set([60, 120, 180, 360, 720, 1440, 2880, 10080])
  const values = Array.isArray(value) ? value : [value]
  const normalized = [...new Set(values.map(Number).filter(minutes => allowed.has(minutes)))].sort((a, b) => a - b)
  const safeFallback = allowed.has(Number(fallback)) ? Number(fallback) : 1440
  return normalized.length ? normalized : [safeFallback]
}

// 'YYYY-MM-DD' -> 'DD/MM/YYYY'.
export function formatBR(iso) {
  const [y, m, d] = String(iso).split('-')
  if (!y || !m || !d) return String(iso)
  return `${d}/${m}/${y}`
}

// Data de hoje em America/Sao_Paulo como 'YYYY-MM-DD'.
export function todayInBRT(now = new Date()) {
  // en-CA formata como YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
}

function firstName(full) {
  return String(full || '').trim().split(/\s+/)[0] || 'tudo bem'
}

// Formata número como moeda BRL de forma determinística: 1234.5 -> 'R$ 1.234,50'.
export function formatBRL(value) {
  const n = Number(value || 0)
  const [intPart, decPart] = Math.abs(n).toFixed(2).split('.')
  const withThousands = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${n < 0 ? '-' : ''}R$ ${withThousands},${decPart}`
}

// Vencimento canônico de uma conta a receber (regime de VENCIMENTO, nunca competência/caixa).
// Replica exatamente o backfill de competence_date_migration.sql → robusto mesmo sem a migração.
export function receivableDueDate(row, source) {
  if (source === 'surgery') return row.due_date || row.date
  return row.due_date || row.forecast_payment_date || row.date
}

// Substitui {var} por valor; variáveis desconhecidas e faltantes viram ''.
export function renderTemplate(template, vars = {}) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) =>
    vars[key] == null ? '' : String(vars[key]),
  )
}

// Monta a lista de mensagens a enviar para uma data-alvo.
// events: [{ id, ref_type, patient_id, start_time, patients: { full_name, phone } }]
function planEvents({ events, template, targetDate, extraVars = {} }) {
  const out = []
  for (const e of events || []) {
    const phone = e.patients?.phone
    if (!phone) continue // sem telefone válido = não envia
    out.push({
      ref_type: e.ref_type,
      ref_id: e.id,
      patient_id: e.patient_id ?? null,
      phone,
      message: renderTemplate(template, {
        patient_name: firstName(e.patients?.full_name),
        date: formatBR(targetDate),
        time: e.start_time ? String(e.start_time).slice(0, 5) : '',
        ...extraVars,
      }),
    })
  }
  return out
}

export function planReminders({ events, template, targetDate }) {
  return planEvents({ events, template, targetDate })
}

export function planFollowups({ events, template, targetDate }) {
  return planEvents({ events, template, targetDate })
}

// Link de anamnese: como o lembrete, mas injeta {link} (base configurada pela clínica).
export function planAnamnese({ events, template, targetDate, link }) {
  return planEvents({ events, template, targetDate, extraVars: { link: link || '' } })
}

// Cobrança emitida cujo vencimento cai na data-alvo. Só cobranças ativas entram na consulta.
export function planPayments({ items, template, targetDueDate }) {
  const out = []
  for (const it of items || []) {
    if (it.due_date !== targetDueDate) continue
    const phone = it.patients?.phone
    if (!phone) continue
    out.push({
      ref_type: it.source,
      ref_id: it.id,
      patient_id: it.patient_id ?? null,
      phone,
      message: renderTemplate(template, {
        patient_name: firstName(it.patients?.full_name),
        value: formatBRL(it.value),
        date: formatBR(targetDueDate),
        payment_link:it.payment_link || '',
        pix_code:it.pix_payload || '',
        payment_type:it.billing_type === 'PIX' ? 'Pix' : 'boleto',
      }),
    })
  }
  return out
}

// ---------- Orquestração ----------

const EVENT_SELECT = 'id, date, start_time, patient_id, patients(full_name, phone)'
const AUTOMATION_RETRY_BASE_MS = 5 * 60 * 1000

export function automationRetryAction(log, now = Date.now()) {
  if (!log) return 'send'
  if (log.status === 'sent') return 'skip'
  // O provider já aceitou: falta apenas garantir o histórico local, nunca reenviar.
  if (log.provider_message_id) return 'persist'
  if (log.status !== 'failed') return 'skip'
  const attempts = Math.max(1, Number(log.attempts || 1))
  const delay = Math.min(24 * 60 * 60 * 1000, AUTOMATION_RETRY_BASE_MS * (2 ** Math.min(attempts - 1, 12)))
  const lastAttempt = Date.parse(log.last_attempt_at || log.created_at || 0)
  return Number.isFinite(lastAttempt) && now - lastAttempt >= delay ? 'send' : 'skip'
}

export function automationRetryNumber(log, numbers) {
  const original = (numbers || []).find(number => number.id === log?.whatsapp_number_id) || null
  if (!original) return null
  if (log?.provider_message_id) return original
  return providerAvailable(original) ? original : null
}

async function fetchEvents(admin, userId, targetDate, { consultations = true, surgeries = true } = {}) {
  const jobs = []
  if (consultations) jobs.push(admin.from('consultations').select(EVENT_SELECT).eq('user_id', userId).eq('date', targetDate).not('patient_id', 'is', null))
  else jobs.push(Promise.resolve({ data: [] }))
  if (surgeries) jobs.push(admin.from('surgeries').select(EVENT_SELECT).eq('user_id', userId).eq('date', targetDate).not('patient_id', 'is', null))
  else jobs.push(Promise.resolve({ data: [] }))

  const [cRes, sRes] = await Promise.all(jobs)
  return [
    ...((cRes.data || []).map(e => ({ ...e, ref_type: 'consultation' }))),
    ...((sRes.data || []).map(e => ({ ...e, ref_type: 'surgery' }))),
  ]
}

// Cobranças efetivamente emitidas e ainda ativas. Quando o webhook recebe/confirma, o status sai
// deste filtro e a régua para automaticamente, sem depender de leitura eventual do lançamento.
async function fetchReceivables(admin, userId) {
  const { data, error } = await admin.from('billing_charges')
    .select('id,billing_type,amount,due_date,invoice_url,bank_slip_url,pix_payload,patient_id,patients(full_name,phone)')
    .eq('user_id', userId)
    .in('status', ['pending','overdue'])
  if (error) throw error
  return (data || []).map(row => ({
    ...row,
    source:'billing_charge',
    value:Number(row.amount || 0),
    payment_link:row.bank_slip_url || row.invoice_url || '',
  }))
}

// Guard-log + envio de uma mensagem. Falhas conhecidas de provider voltam para
// a fila com backoff; provider_message_id significa “aceito externamente” e
// permite reparar só o histórico sem risco de reenvio.
async function dispatchOne(admin, { userId, number, item, automationType, targetDate, triggerOffsetMinutes = 0 }, summary) {
  const match = { user_id: userId, automation_type: automationType, ref_id: item.ref_id, target_date: targetDate, trigger_offset_minutes: Number(triggerOffsetMinutes) || 0 }
  const now = new Date().toISOString()

  // 1) Guarda o log ANTES de enviar.
  const { error: logErr } = await admin.from('whatsapp_automation_log').insert({
    ...match,
    ref_type: item.ref_type,
    phone: item.phone,
    patient_id: item.patient_id,
    whatsapp_number_id: number.id,
    provider: whatsappProvider(number),
    message_body: item.message,
    status: 'pending',
    attempts: 1,
    last_attempt_at: now,
  })
  let existing = null
  if (logErr) {
    if (logErr.code !== '23505') throw logErr
    const result = await admin.from('whatsapp_automation_log')
      .select('id,status,attempts,last_attempt_at,created_at,provider_message_id,whatsapp_number_id,provider')
      .match(match)
      .maybeSingle()
    if (result.error) throw result.error
    existing = result.data
    const action = automationRetryAction(existing)
    if (action === 'skip') { summary.skipped += 1; return }
    if (action === 'send') {
      const claimed = await admin.from('whatsapp_automation_log').update({
        status:'pending',
        attempts:Number(existing.attempts || 1) + 1,
        last_attempt_at:now,
        error_message:null,
      }).eq('id', existing.id).eq('status', 'failed').eq('attempts', Number(existing.attempts || 1)).select('id').maybeSingle()
      if (claimed.error) throw claimed.error
      if (!claimed.data) { summary.skipped += 1; return }
    }
  }

  let providerId = existing?.provider_message_id || null
  if (!providerId) {
    try {
      providerId = await sendProviderText(number, item.phone, item.message)
    } catch (err) {
      await admin.from('whatsapp_automation_log').update({
        status:'failed', error_message:String(err?.message || 'Falha no provider').slice(0, 1000),
      }).match(match)
      summary.failed += 1
      return
    }
    // Este checkpoint separa “provider aceitou” de “histórico persistiu”.
    // Mesmo se ele falhar, ainda tentamos gravar a mensagem e o update final.
    await admin.from('whatsapp_automation_log').update({
      status:'accepted', provider_message_id:providerId, provider_accepted_at:new Date().toISOString(), error_message:null,
    }).match(match)
  }

  const { error: messageError } = await admin.from('whatsapp_messages').insert({
    user_id: userId, patient_id: item.patient_id, phone: item.phone, direction: 'outbound',
    body: item.message, status: 'sent', provider_message_id: providerId,
    whatsapp_number_id: existing?.provider_message_id
      ? (existing.whatsapp_number_id || item.whatsapp_number_id || number.id)
      : number.id,
    provider: existing?.provider_message_id
      ? (existing.provider || item.provider || whatsappProvider(number))
      : whatsappProvider(number),
  })
  // Com notifySentByMe ativo, o webhook pode persistir a mesma mensagem antes
  // desta resposta de envio. A restrição única confirma que ela já está salva.
  if (messageError && messageError.code !== '23505') {
    await admin.from('whatsapp_automation_log').update({
      status:'accepted', provider_message_id:providerId, error_message:String(messageError.message || 'Falha no histórico').slice(0, 1000),
    }).match(match)
    summary.failed += 1
    return
  }
  const sent = await admin.from('whatsapp_automation_log').update({
    status:'sent', provider_message_id:providerId, error_message:null,
  }).match(match)
  if (sent.error) {
    summary.failed += 1
    throw sent.error
  }
  summary.sent += 1
}

// Reaproveita o mesmo guard-log e o mesmo checkpoint do cron para envios
// disparados manualmente pelo assistente.
export async function sendManualWhatsAppReminder(admin, { userId, number, item, targetDate }) {
  const summary = { sent:0, skipped:0, failed:0 }
  await dispatchOne(admin, { userId, number, item, automationType:'manual_reminder', targetDate, }, summary)
  return summary
}

async function retryAutomationBacklog(admin, userId, summary) {
  const result = await admin.from('whatsapp_automation_log')
    .select('ref_type,ref_id,target_date,trigger_offset_minutes,automation_type,patient_id,phone,message_body,whatsapp_number_id,provider,status,attempts,last_attempt_at,created_at,provider_message_id')
    .eq('user_id', userId)
    .in('status', ['failed', 'accepted'])
    .not('message_body', 'is', null)
    .order('created_at', { ascending:true })
    .limit(50)
  // Compatibilidade enquanto a migração aditiva ainda não chegou ao banco.
  if (['PGRST204', 'PGRST205', '42703', '42P01'].includes(result.error?.code)) return
  if (result.error) throw result.error
  const numberIds = [...new Set((result.data || []).map(log => log.whatsapp_number_id).filter(Boolean))]
  if (!numberIds.length) return
  let numberResult = await admin.from('whatsapp_numbers')
    .select('id, active, archived_at, connection_state, instance_url, api_token, provider, provider_instance_name')
    .eq('user_id', userId)
    .in('id', numberIds)
  if (['PGRST204', '42703'].includes(numberResult.error?.code)) {
    numberResult = await admin.from('whatsapp_numbers')
      .select('id, active, instance_url, api_token')
      .eq('user_id', userId)
      .in('id', numberIds)
  }
  if (numberResult.error) throw numberResult.error
  const numbers = (numberResult.data || []).map(number => ({ provider:'zapi', ...number }))
  for (const log of result.data || []) {
    const originalNumber = automationRetryNumber(log, numbers)
    if (!originalNumber) {
      summary.skipped += 1
      continue
    }
    await dispatchOne(admin, {
      userId,
      number:originalNumber,
      automationType:log.automation_type,
      targetDate:log.target_date,
      triggerOffsetMinutes:log.trigger_offset_minutes,
      item:{
        ref_type:log.ref_type,
        ref_id:log.ref_id,
        patient_id:log.patient_id,
        phone:log.phone,
        message:log.message_body,
        whatsapp_number_id:log.whatsapp_number_id,
        provider:log.provider,
      },
    }, summary)
  }
}

async function runForOwner(admin, auto, todayISO, summary, now = new Date()) {
  await retryAutomationBacklog(admin, auto.user_id, summary)
  // Sem número de envio configurado → pronto-pra-credencial: não envia nada (skip silencioso).
  if (!auto.whatsapp_number_id) return
  let numberResult = await admin
    .from('whatsapp_numbers')
    .select('id, active, archived_at, connection_state, instance_url, api_token, provider, provider_instance_name')
    .eq('id', auto.whatsapp_number_id)
    .eq('user_id', auto.user_id)
    .maybeSingle()
  if (['PGRST204', '42703'].includes(numberResult.error?.code)) {
    numberResult = await admin.from('whatsapp_numbers')
      .select('id, active, instance_url, api_token')
      .eq('id', auto.whatsapp_number_id)
      .eq('user_id', auto.user_id)
      .maybeSingle()
  }
  const number = numberResult.data ? { provider: 'zapi', ...numberResult.data } : null
  if (!number || !providerAvailable(number)) return

  // LEMBRETE: eventos de (hoje + days_before).
  if (auto.reminder_enabled) {
    const offsets = normalizeReminderOffsets(auto.reminder_offsets_minutes, Number(auto.reminder_offset_minutes || (Number(auto.reminder_days_before || 1) * 1440)))
    for (const offsetMinutes of offsets) {
      const targetDate = reminderTarget(now, offsetMinutes).date
      const events = await fetchEvents(admin, auto.user_id, targetDate)
      const planned = planReminders({ events:events.filter(event => isReminderDue(event, now, offsetMinutes)), template: auto.reminder_template, targetDate })
      for (const item of planned) {
        await dispatchOne(admin, { userId: auto.user_id, number, item, automationType: 'reminder', targetDate, triggerOffsetMinutes:offsetMinutes }, summary)
      }
    }
  }

  // FOLLOW-UP: consultas de (hoje − days_after).
  if (auto.followup_enabled) {
    const targetDate = addDays(todayISO, -auto.followup_days_after)
    const events = await fetchEvents(admin, auto.user_id, targetDate, { consultations: true, surgeries: false })
    const planned = planFollowups({ events, template: auto.followup_template, targetDate })
    for (const item of planned) {
      await dispatchOne(admin, { userId: auto.user_id, number, item, automationType: 'followup', targetDate }, summary)
    }
  }

  // LINK DE ANAMNESE: N dias antes da consulta, com o link configurado pela clínica.
  // Sem link configurado → pronto-pra-credencial: não envia (config fica salva).
  if (auto.anamnese_enabled && auto.anamnese_link) {
    const targetDate = addDays(todayISO, auto.anamnese_days_before)
    const events = await fetchEvents(admin, auto.user_id, targetDate, { consultations: true, surgeries: false })
    const planned = planAnamnese({ events, template: auto.anamnese_template, targetDate, link: auto.anamnese_link })
    for (const item of planned) {
      await dispatchOne(admin, { userId: auto.user_id, number, item, automationType: 'anamnese', targetDate }, summary)
    }
  }

  // COBRANÇA: contas a receber cujo VENCIMENTO cai em (hoje − offset). offset>0 = dias após o vencimento.
  if (auto.payment_enabled) {
    const targetDueDate = addDays(todayISO, -Number(auto.payment_offset_days || 0))
    const items = await fetchReceivables(admin, auto.user_id)
    const planned = planPayments({ items, template: auto.payment_template, targetDueDate })
    for (const item of planned) {
      await dispatchOne(admin, { userId: auto.user_id, number, item, automationType: 'payment', targetDate: targetDueDate }, summary)
    }
  }
}

// Ponto de entrada do cron/dispatch. Nunca lança: erro de um dono não afeta os outros nem o cron.
export async function runWhatsAppAutomations(admin, { todayISO, ownerId = null, now = new Date() } = {}) {
  const today = todayISO || todayInBRT()
  const summary = { owners: 0, sent: 0, skipped: 0, failed: 0 }

  let query = admin.from('whatsapp_automations').select('*')
  if (ownerId) query = query.eq('user_id', ownerId)
  const { data: autos, error } = await query
  if (error) { console.error('whatsapp automations load error:', error.message); return summary }

  for (const auto of autos || []) {
    summary.owners += 1
    try {
      await runForOwner(admin, auto, today, summary, now)
    } catch (e) {
      console.error('whatsapp automation owner error', auto.user_id, e?.message)
    }
  }
  return summary
}
