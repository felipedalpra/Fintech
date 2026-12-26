import { recordMemedEvent } from './memedClient.js'

// O módulo oficial da Memed é carregado uma única vez por página e vive num
// elemento fixo do <body>: mover ou recriar esse elemento recarrega o iframe e
// perde a receita em andamento. O painel só mostra, esconde e posiciona.
export const PRESCRIPTION_MODULE = 'plataforma.prescricao'
const MEMED_SCRIPT_ID = 'memed-prescricao-script'
const MEMED_CONTAINER_ID = 'memed-prescricao'
// Tamanho mínimo que a Memed exige para funcionar dentro da página.
export const MEMED_MIN_WIDTH = 820
export const MEMED_MIN_HEIGHT = 700
const MEMED_COLOR = '#0F5A45'

let scriptPromise = null
let moduleInitPromise = null
let listenersRegistered = false
let loadedOwnerId = ''
let embedded = false
// A receita pertence ao paciente enviado por último ao módulo. O contexto só
// muda junto com esse envio: fechar o painel logo depois de emitir não pode
// fazer a receita ficar fora do prontuário.
let activeContext = null
let subscriber = null

export const isMemedEmbedded = () => embedded

function memedHost() {
  let host = document.getElementById('memed-host')
  if (host) return host
  host = document.createElement('div')
  host.id = 'memed-host'
  host.className = 'memed-host'
  const container = document.createElement('div')
  container.id = MEMED_CONTAINER_ID
  container.className = 'memed-host__frame'
  host.appendChild(container)
  document.body.appendChild(host)
  return host
}

export function placeMemedHost(rect) {
  const host = document.getElementById('memed-host')
  if (!host) return
  if (!rect) {
    host.classList.remove('is-visible')
    host.setAttribute('aria-hidden', 'true')
    host.setAttribute('inert', '')
    return
  }
  Object.assign(host.style, { left:`${rect.left}px`, top:`${rect.top}px`, width:`${rect.width}px`, height:`${rect.height}px` })
  host.classList.add('is-visible')
  host.removeAttribute('aria-hidden')
  host.removeAttribute('inert')
}

function waitForHub(timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    const check = () => {
      if (window.MdHub?.command?.send && window.MdSinapsePrescricao?.event?.add) { resolve(window.MdHub); return }
      if (Date.now() - startedAt > timeoutMs) { reject(new Error('Módulo oficial da Memed não carregou corretamente.')); return }
      window.setTimeout(check, 100)
    }
    check()
  })
}

export function ensureMemedScript(scriptUrl, token, ownerId = '') {
  // O módulo guarda o prescritor com que foi aberto. Trocar de clínica sem
  // recarregar emitiria a receita em nome do médico errado.
  if (scriptPromise && loadedOwnerId !== ownerId) {
    return Promise.reject(new Error('A clínica mudou desde que a Memed foi aberta. Recarregue a página para prescrever com o profissional certo.'))
  }
  if (scriptPromise) return scriptPromise
  loadedOwnerId = ownerId
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    if (token) script.dataset.token = token
    script.dataset.color = MEMED_COLOR
    embedded = window.innerWidth >= MEMED_MIN_WIDTH + 40
    if (embedded) {
      memedHost()
      script.dataset.container = MEMED_CONTAINER_ID
    }
    script.id = MEMED_SCRIPT_ID
    script.type = 'text/javascript'
    script.src = scriptUrl
    script.addEventListener('load', () => waitForHub().then(resolve, reject), { once:true })
    script.addEventListener('error', () => {
      script.remove()
      reject(new Error('Não foi possível carregar o módulo oficial da Memed.'))
    }, { once:true })
    document.head.appendChild(script)
  })
  scriptPromise.catch(() => { scriptPromise = null })
  return scriptPromise
}

export async function recordForContext(context, eventType, payload) {
  if (!context) return
  const notify = message => { if (subscriber?.patientId === context.patientId) subscriber.onEvent(message) }
  notify({ status:'recording', eventType })
  try {
    const result = await recordMemedEvent({ patientId:context.patientId, encounterId:context.encounterId, eventType, payload })
    notify({ status:'success', eventType, result })
  } catch (error) {
    notify({ status:'error', eventType, error, retry:() => recordForContext(context, eventType, payload) })
  }
}

function addListeners(hub) {
  if (listenersRegistered) return
  if (typeof hub.event?.add !== 'function') throw new Error('A API de eventos da Memed não ficou disponível.')
  hub.event.add('prescricaoImpressa', payload => { recordForContext(activeContext, 'prescricaoImpressa', payload) })
  hub.event.add('prescricaoExcluida', prescriptionId => { recordForContext(activeContext, 'prescricaoExcluida', { prescriptionUuid:prescriptionId }) })
  listenersRegistered = true
}

function registerMemedLifecycle(hub, workplace) {
  if (!moduleInitPromise) {
    moduleInitPromise = new Promise((resolve, reject) => {
      const sdk = window.MdSinapsePrescricao
      sdk.event.add('core:moduleHide', module => {
        const name = module?.moduleName || module?.name
        if (name === PRESCRIPTION_MODULE) subscriber?.onHide?.()
      })
      sdk.event.add('core:moduleInit', async module => {
        if (module?.name !== PRESCRIPTION_MODULE) return
        try {
          addListeners(hub)
          // O local de trabalho é opcional e às vezes a Memed não responde a
          // ele; não pode bloquear a abertura da prescrição.
          if (workplace) {
            await Promise.race([
              Promise.resolve(hub.command.send(PRESCRIPTION_MODULE, 'setWorkplace', workplace)).catch(() => null),
              new Promise(done => window.setTimeout(done, 1500)),
            ])
          }
          resolve()
        } catch (error) { reject(error) }
      })
    })
  }
  // O tempo esgotado não descarta a espera: a próxima tentativa aproveita o
  // módulo se ele terminar de iniciar nesse meio-tempo.
  return Promise.race([
    moduleInitPromise,
    new Promise((_, reject) => window.setTimeout(() => reject(new Error('A Memed está demorando para abrir. Tente novamente.')), 45000)),
  ])
}

export async function openMemedPrescription({ scriptUrl, token, ownerId, workplace, patient, context, isCurrent = () => true }) {
  const hub = await ensureMemedScript(scriptUrl, token, ownerId)
  const lifecycle = registerMemedLifecycle(hub, workplace)
  await lifecycle
  if (!isCurrent()) return false
  await hub.command.send(PRESCRIPTION_MODULE, 'setPaciente', patient)
  activeContext = context
  if (!isCurrent()) return false
  await hub.module?.show?.(PRESCRIPTION_MODULE)
  return true
}

export function subscribeMemed(next) {
  subscriber = next
  return () => { if (subscriber === next) subscriber = null }
}

export function hideMemedPrescription() {
  placeMemedHost(null)
  if (embedded) return
  // Tela cheia (celular): quem cobre a página é a própria Memed.
  Promise.resolve(window.MdHub?.module?.hide?.(PRESCRIPTION_MODULE)).catch(() => {})
}
