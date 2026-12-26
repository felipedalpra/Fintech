// Resultados dos anúncios do Meta, em termos de clínica. Puro: a tela e a Íris usam as MESMAS
// contas, para nunca responderem números diferentes sobre o mesmo período.
//
// Contato = conversa iniciada (WhatsApp, Instagram ou Messenger) + cadastro em formulário.
// A maior parte dos anúncios de clínica leva para conversa; contar só o formulário fazia uma
// campanha com 116 conversas aparecer como "zero resultado".
import { sumActions } from './metaActions.js'

export const CONVERSATION_ACTION = 'onsite_conversion.messaging_conversation_started_7d'

const num = value => Number(value) || 0
const ratio = (a, b) => (b > 0 ? a / b : null)

export function conversationsOf(row) {
  let total = 0
  for (const action of row?.actions || []) if (action?.action_type === CONVERSATION_ACTION) total += num(action.value)
  return total
}

const EMPTY = { spend:0, impressions:0, clicks:0, leads:0, conversations:0, missingDetail:0 }

function accumulate(target, row) {
  target.spend += num(row.spend)
  target.impressions += num(row.impressions)
  target.clicks += num(row.clicks)
  target.leads += num(row.leads)
  target.conversations += conversationsOf(row)
  // Linha antiga, gravada antes de guardarmos as ações: as conversas dela são desconhecidas.
  if (!Array.isArray(row.actions) && num(row.spend) > 0) target.missingDetail += 1
  return target
}

// Taxas e custos sem denominador são null ("—"), nunca zero.
function withRates(total) {
  const contacts = total.leads + total.conversations
  const ctr = ratio(total.clicks, total.impressions)
  const cpm = ratio(total.spend, total.impressions)
  return {
    ...total, contacts,
    ctr:ctr == null ? null : ctr * 100,
    cpc:ratio(total.spend, total.clicks),
    cpm:cpm == null ? null : cpm * 1000,
    costPerContact:ratio(total.spend, contacts),
  }
}

export const totalAds = (rows = []) => withRates((rows || []).reduce(accumulate, { ...EMPTY }))

export function groupAds(rows = []) {
  const groups = new Map()
  for (const row of rows || []) {
    if (!groups.has(row.ref_id)) groups.set(row.ref_id, { ref_id:row.ref_id, campaign_id:row.campaign_id ?? null, ...EMPTY })
    accumulate(groups.get(row.ref_id), row)
  }
  return [...groups.values()].map(withRates)
}

function addDays(iso, days) {
  const date = new Date(`${iso}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export const WEEKLY_AFTER_DAYS = 92

// Um ponto por dia, com os dias sem anúncio em zero. Em período longo, um ponto por semana.
export function adsSeries(rows = [], since, until) {
  const start = String(since || '').slice(0, 10)
  const end = String(until || '').slice(0, 10)
  if (!start || !end || end < start) return { unit:'day', points:[] }
  const days = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86400000) + 1
  const step = days > WEEKLY_AFTER_DAYS ? 7 : 1
  const buckets = []
  for (let day = start; day <= end; day = addDays(day, step)) {
    const last = addDays(day, step - 1)
    buckets.push({ date:day, end:last > end ? end : last, ...EMPTY })
  }
  for (const row of rows || []) {
    const day = String(row?.date || '').slice(0, 10)
    if (!day || day < start || day > end) continue
    const index = Math.floor(Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86400000) / step)
    accumulate(buckets[index], row)
  }
  return { unit:step === 7 ? 'week' : 'day', points:buckets.map(withRates) }
}

// Tipos que não se sobrepõem. "Engajamento" fica de fora: a Meta já inclui nele cliques,
// reações e vídeos, e somá-lo contaria a mesma pessoa duas ou três vezes.
const INTERACTIONS = [
  ['video_view', 'Assistiram ao vídeo (3 segundos ou mais)'],
  ['link_click', 'Clicaram no link do anúncio'],
  ['landing_page_view', 'Abriram a página do site'],
  ['post_reaction', 'Curtiram ou reagiram'],
  ['onsite_conversion.post_save', 'Salvaram a publicação'],
  ['comment', 'Comentaram'],
  ['post', 'Compartilharam'],
  ['onsite_conversion.messaging_user_depth_2_message_send', 'Continuaram a conversa depois da primeira resposta'],
]

export function adInteractions(rows = []) {
  const totals = sumActions(rows)
  return INTERACTIONS
    .filter(([type]) => num(totals.get(type)) > 0)
    .map(([type, label]) => ({ type, label, value:totals.get(type) }))
    .sort((a, b) => b.value - a.value)
}

const OBJECTIVES = {
  OUTCOME_ENGAGEMENT:'Engajamento', OUTCOME_LEADS:'Cadastros', OUTCOME_SALES:'Vendas', OUTCOME_TRAFFIC:'Tráfego',
  OUTCOME_AWARENESS:'Reconhecimento', OUTCOME_APP_PROMOTION:'Aplicativo', MESSAGES:'Mensagens', LEAD_GENERATION:'Cadastros',
  LINK_CLICKS:'Tráfego', CONVERSIONS:'Conversões', REACH:'Alcance', BRAND_AWARENESS:'Reconhecimento',
  VIDEO_VIEWS:'Vídeo', POST_ENGAGEMENT:'Engajamento', PAGE_LIKES:'Curtidas na página',
}
export const objectiveLabel = value => OBJECTIVES[value] || ''

const STATUS = { ACTIVE:'Ativo', PAUSED:'Pausado', ARCHIVED:'Arquivado', DELETED:'Excluído' }
export const adStatusLabel = value => STATUS[value] || ''

// Do cadastro no formulário do Meta até a cirurgia. Só conta vínculo real (a oportunidade guarda
// o id do lead do Meta) e só atendimento a partir do dia do cadastro: consulta anterior não veio
// do anúncio. `today` separa o que já aconteceu do que está marcado.
export function leadJourney({ leads = [], consultations = [], surgeries = [], today } = {}) {
  const live = row => row.payment_status !== 'cancelado'
  const after = (rows, lead) => rows.filter(row => live(row) && row.patient_id === lead.patient_id && String(row.date) >= String(lead.created_at).slice(0, 10))
  const summary = { leads:leads.length, answered:0, consulted:0, booked:0, operated:0 }
  for (const lead of leads) {
    if (lead.first_response_at) summary.answered += 1
    if (!lead.patient_id) continue
    const visits = after(consultations, lead)
    const operations = after(surgeries, lead)
    if (visits.length) summary.consulted += 1
    if (operations.some(row => String(row.date) <= today)) summary.operated += 1
    else if (operations.length) summary.booked += 1
  }
  return summary
}

const AGE_LABEL = { '65+':'65 ou mais' }
const PLATFORM = { facebook:'Facebook', instagram:'Instagram', messenger:'Messenger', audience_network:'Sites e apps parceiros', whatsapp:'WhatsApp', threads:'Threads' }

// Público que a Meta devolve por recorte. Mede por contatos; sem contato no período, por cliques.
export function audienceView({ age = null, platform = null, region = null } = {}) {
  const all = [age, platform, region].filter(Boolean).flat()
  const metric = all.some(row => totalAds([row]).contacts > 0) ? 'contacts' : 'clicks'
  const value = row => totalAds([row])[metric]
  const rank = (rows, label) => {
    if (!rows) return null
    const totals = new Map()
    for (const row of rows) { const key = label(row); if (key) totals.set(key, (totals.get(key) || 0) + value(row)) }
    const sum = [...totals.values()].reduce((a, b) => a + b, 0)
    return [...totals].filter(([, n]) => n > 0).map(([name, n]) => ({ name, value:n, share:n / sum })).sort((a, b) => b.value - a.value)
  }
  let ages = null
  if (age) {
    const groups = new Map()
    for (const row of age) {
      if (!row.age || row.age === 'Unknown') continue
      const group = groups.get(row.age) || { age:row.age, name:AGE_LABEL[row.age] || row.age.replace('-', ' a '), women:0, men:0, other:0 }
      group[row.gender === 'female' ? 'women' : row.gender === 'male' ? 'men' : 'other'] += value(row)
      groups.set(row.age, group)
    }
    ages = [...groups.values()].map(group => ({ ...group, value:group.women + group.men + group.other })).sort((a, b) => a.age.localeCompare(b.age))
    if (!ages.some(group => group.value > 0)) ages = []
  }
  return { metric, ages, platforms:rank(platform, row => PLATFORM[row.publisher_platform] || row.publisher_platform), regions:rank(region, row => (row.region === 'Unknown' ? '' : row.region)) }
}
