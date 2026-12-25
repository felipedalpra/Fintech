import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { WhatsAppMedia } from './WhatsAppMedia.jsx'
import { WhatsAppAudio, WhatsAppViewer } from './WhatsAppViewer.jsx'
import { WaIcon, WhatsAppAvatar } from './WhatsAppInboxParts.jsx'
import { continuesPrevious, dateKey, dateLabel, fmtTime, isBigEmoji, isSticker, messageParts, participantIdentity, quotedLabel, reactionTargetId, styledParts, visibleBody } from '../lib/whatsappInboxFormat.js'
import { reactionsByTarget } from '../lib/whatsappInboxData.js'

const STATUS = { pending:['clock', 'Enviando'], failed:['alert', 'Falha no envio'], unconfirmed:['alert', 'Envio não confirmado'], read:['checks', 'Lida'], delivered:['checks', 'Entregue'] }
const MEDIA = { audio:'Áudio', image:'Imagem', video:'Vídeo', document:'Documento' }
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']
const NEAR_BOTTOM = 80
const MEDIA_GIVE_UP_MS = 24 * 3600_000

// Mensagens de uma conversa. Monte com key={conversa}: a posição da rolagem, o
// aviso de "não lidas" e o menu pertencem a uma conversa só.
export function WhatsAppThread({ title, isGroup = false, messages, history = {}, onLoadOlder, unreadOnOpen = 0, actions = {}, participantPhoto, jump, numberLabel }) {
  const scrollRef = useRef(null), contentRef = useRef(null), wrapRef = useRef(null)
  const stickRef = useRef(true), openedRef = useRef(false), distanceRef = useRef(0), edgesRef = useRef({}), jumpedRef = useRef(null), dividerRef = useRef(undefined)
  const [away, setAway] = useState(false), [fresh, setFresh] = useState(0), [menu, setMenu] = useState(null), [image, setImage] = useState(null), [marked, setMarked] = useState(null)
  const reactions = useMemo(() => reactionsByTarget(messages), [messages])
  const visible = useMemo(() => messages.filter(item => !reactionTargetId(item)), [messages])
  const loaded = Boolean(history.loaded)

  if (dividerRef.current === undefined && loaded) {
    dividerRef.current = unreadOnOpen ? visible.filter(item => item.direction === 'inbound' && !item.deleted_at).slice(-unreadOnOpen)[0]?.id || null : null
  }

  const loadOlder = useCallback(() => { if (loaded && !history.done && !history.loading) onLoadOlder?.() }, [loaded, history.done, history.loading, onLoadOlder])
  const toBottom = useCallback((behavior = 'auto') => {
    const box = scrollRef.current
    stickRef.current = true; setAway(false); setFresh(0)
    box?.scrollTo({ top:box.scrollHeight, behavior })
  }, [])

  function onScroll() {
    const box = scrollRef.current, distance = box.scrollHeight - box.scrollTop - box.clientHeight
    distanceRef.current = box.scrollHeight - box.scrollTop
    stickRef.current = distance <= NEAR_BOTTOM
    setAway(distance > 300)
    if (stickRef.current) setFresh(0)
    if (menu) setMenu(null)
    if (box.scrollTop < 400 && !history.error) loadOlder()
  }

  useLayoutEffect(() => {
    const box = scrollRef.current
    if (!box || !visible.length || !loaded) return
    const first = visible[0].id, last = visible.at(-1), before = edgesRef.current
    edgesRef.current = { first, last:last.id, count:visible.length }
    if (!openedRef.current) {
      openedRef.current = true
      const divider = box.querySelector('.wa-unread-divider')
      if (divider) box.scrollTop = divider.offsetTop - 60
      else box.scrollTop = box.scrollHeight
    } else if (before.last !== last.id && (stickRef.current || last.local)) toBottom()
    // Histórico entrou por cima: a mensagem que a pessoa lia continua no mesmo lugar.
    else if (before.first !== first) box.scrollTop = box.scrollHeight - distanceRef.current
    else if (before.last !== last.id && last.direction === 'inbound') setFresh(count => count + Math.max(1, visible.length - before.count))
    distanceRef.current = box.scrollHeight - box.scrollTop
    stickRef.current = box.scrollHeight - box.scrollTop - box.clientHeight <= NEAR_BOTTOM
  }, [visible, loaded, toBottom])

  // Fotos que terminam de abrir e o campo de resposta que cresce mudam a altura.
  useEffect(() => {
    const box = scrollRef.current
    const observer = new ResizeObserver(() => { if (stickRef.current && openedRef.current) box.scrollTop = box.scrollHeight })
    observer.observe(box); observer.observe(contentRef.current)
    return () => observer.disconnect()
  }, [])

  // Conversa curta demais para rolar: busca o resto sozinha.
  useEffect(() => {
    const box = scrollRef.current
    if (loaded && !history.error && box.clientHeight && box.scrollHeight <= box.clientHeight + 40) loadOlder()
  }, [loaded, visible.length, history.error, loadOlder])

  const showMessage = useCallback(id => {
    const row = scrollRef.current?.querySelector(`[data-message="${CSS.escape(id)}"]`)
    if (!row) return false
    stickRef.current = false
    row.scrollIntoView({ block:'center' })
    setMarked(id)
    return true
  }, [])
  useEffect(() => { if (jump && jumpedRef.current !== jump && loaded && showMessage(jump.id)) jumpedRef.current = jump }, [jump, visible, loaded, showMessage])
  useEffect(() => { if (!marked) return undefined; const timer = setTimeout(() => setMarked(null), 1800); return () => clearTimeout(timer) }, [marked])

  const openMenu = useCallback((message, bubble) => {
    const wrap = wrapRef.current.getBoundingClientRect(), box = bubble.getBoundingClientRect()
    const below = Math.min(box.bottom, wrap.bottom) - wrap.top + 6, fits = below + 190 < wrap.height
    setMenu({ message, trigger:bubble.querySelector('.wa-message-menu'), style:{ ...(fits ? { top:below } : { bottom:Math.max(8, wrap.bottom - Math.max(box.top, wrap.top) + 6 > wrap.height - 190 ? 8 : wrap.bottom - box.top + 6) }), ...(message.direction === 'outbound' ? { right:Math.max(8, wrap.right - box.right) } : { left:Math.max(8, box.left - wrap.left) }) } })
  }, [])
  const openQuote = useCallback(message => {
    const target = visible.find(item => item.provider_message_id === message.quoted_provider_message_id)
    if (!target || !showMessage(target.id)) actions.onFindQuote?.(message.quoted_provider_message_id)
  }, [visible, showMessage, actions])

  return <div className="wa-thread" ref={wrapRef}>
    <div ref={scrollRef} onScroll={onScroll} className="wa-messages" role="log" aria-label={`Mensagens com ${title}`} tabIndex="0"><div ref={contentRef}>
      <div className="wa-history-loader">{history.error
        ? <><span role="alert">Não foi possível carregar as mensagens.</span><button type="button" onClick={onLoadOlder}>Tentar de novo</button></>
        : !loaded ? <span role="status"><i className="wa-spinner"/>Carregando mensagens…</span>
        : history.done ? <span>Início do histórico salvo</span>
        : <button type="button" onClick={loadOlder} disabled={history.loading}>{history.loading ? 'Carregando histórico…' : 'Carregar mensagens anteriores'}</button>}</div>
      {visible.map((message, index) => {
        const previous = visible[index - 1], newDay = !previous || dateKey(previous.created_at) !== dateKey(message.created_at)
        const divider = dividerRef.current === message.id
        return <div key={message.requestId || message.client_request_id || message.id} className="wa-message-block">
          {newDay && <div className="wa-date-separator"><span>{dateLabel(message.created_at)}</span></div>}
          {divider && <div className="wa-unread-divider"><span>{unreadOnOpen === 1 ? '1 mensagem não lida' : `${unreadOnOpen} mensagens não lidas`}</span></div>}
          <MessageRow message={message} chained={!newDay && !divider && continuesPrevious(previous, message)} isGroup={isGroup} reaction={reactions.get(message.provider_message_id)} marked={marked === message.id}
            photo={isGroup && message.direction === 'inbound' ? participantPhoto?.(message) || message.sender_photo : null} label={numberLabel?.(message)} actions={actions} onMenu={openMenu} onQuote={openQuote} onImage={setImage}/>
        </div>
      })}
      {loaded && !visible.length && <p className="wa-thread-empty">Nenhuma mensagem ainda. Escreva a primeira abaixo.</p>}
    </div></div>
    {away && <button type="button" className="wa-to-bottom" onClick={() => toBottom('smooth')} aria-label={fresh ? `Ir para as mensagens novas: ${fresh}` : 'Ir para o fim da conversa'}>{fresh > 0 && <b>{fresh}</b>}<WaIcon name="down"/></button>}
    {menu && <MessageMenu {...menu} actions={actions} mine={reactions.get(menu.message.provider_message_id)?.mine} onClose={() => { const trigger = menu.trigger; setMenu(null); trigger?.focus({ preventScroll:true }) }}/>}
    <WhatsAppViewer image={image} onClose={() => setImage(null)}/>
  </div>
}

function MessageMenu({ message, style, actions, mine, onClose }) {
  const ref = useRef(null), closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    ref.current.querySelector('button')?.focus({ preventScroll:true })
    const outside = event => { if (!ref.current?.contains(event.target)) closeRef.current() }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  const run = action => () => { onClose(); action() }
  const text = visibleBody(message), known = Boolean(message.provider_message_id)
  return <div ref={ref} className="wa-message-options" style={style} role="group" aria-label="Opções da mensagem" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
    {actions.onReact && known && <div className="wa-reaction-picker">{REACTIONS.map(emoji => <button type="button" key={emoji} aria-pressed={mine === emoji} aria-label={mine === emoji ? `Remover reação ${emoji}` : `Reagir com ${emoji}`} onClick={run(() => actions.onReact(message, mine === emoji ? '' : emoji))}>{emoji}</button>)}</div>}
    {actions.onReply && known && <button type="button" onClick={run(() => actions.onReply(message))}><WaIcon name="reply"/>Responder</button>}
    {text && <button type="button" onClick={run(() => navigator.clipboard?.writeText(text).catch(() => {}))}><WaIcon name="copy"/>Copiar texto</button>}
  </div>
}

const MessageRow = memo(function MessageRow({ message, chained, isGroup, reaction, marked, photo, label, actions, onMenu, onQuote, onImage }) {
  const bubbleRef = useRef(null), pressRef = useRef(null)
  const outbound = message.direction === 'outbound', deleted = Boolean(message.deleted_at)
  const participant = isGroup && !outbound ? participantIdentity(message) : null
  const text = visibleBody(message), type = message.msg_type || 'text'
  const bare = !deleted && (isSticker(message) && message.media_url || type === 'text' && !message.quoted_provider_message_id && isBigEmoji(text))
  const hasMenu = !deleted && !message.local && (message.provider_message_id && (actions.onReply || actions.onReact) || text)
  const endPress = () => { clearTimeout(pressRef.current); pressRef.current = null }
  useEffect(() => endPress, [])
  const failed = message.status === 'failed' || message.status === 'unconfirmed'
  // No toque, segurar a mensagem abre as opções.
  const press = hasMenu ? {
    onPointerDown:event => { if (event.pointerType !== 'mouse') pressRef.current = setTimeout(() => onMenu(message, bubbleRef.current), 450) },
    onPointerUp:endPress, onPointerCancel:endPress, onPointerMove:event => { if (Math.abs(event.movementX) + Math.abs(event.movementY) > 6) endPress() },
    onContextMenu:event => { if (matchMedia('(pointer: coarse)').matches) event.preventDefault() },
  } : {}
  return <div data-message={message.id} className={`wa-message-row ${outbound ? 'outbound' : 'inbound'} ${chained ? 'is-chained' : ''} ${reaction && !deleted ? 'has-reaction' : ''} ${marked ? 'is-marked' : ''}`}>
    {participant && <WhatsAppAvatar className="wa-participant-avatar" name={participant.primary} photo={photo}/>}
    <div ref={bubbleRef} {...press} className={`wa-bubble ${outbound ? 'outbound' : 'inbound'} ${failed ? 'is-failed' : ''} ${bare ? 'is-bare' : ''}`}>
      {participant && !chained && <span className="wa-participant-name">{participant.primary}{participant.secondary && <small>{participant.secondary}</small>}</span>}
      {deleted ? <span className="wa-message-text is-deleted">{outbound ? 'Você apagou esta mensagem' : 'Mensagem apagada por quem enviou'}</span> : <>
        {message.quoted_provider_message_id && <button type="button" className="wa-quote" onClick={() => onQuote(message)} aria-label={`Ir para a mensagem respondida: ${quotedLabel(message.quoted_text)}`}>{quotedLabel(message.quoted_text)}</button>}
        <MessageBody message={message} text={text} big={bare} onImage={onImage}/>
      </>}
      {reaction && !deleted && <span className="wa-reaction" aria-label={`Reação ${reaction.emojis.join(' ')}`}>{reaction.emojis.join('')}{reaction.total > 1 && <small>{reaction.total}</small>}</span>}
      <span className="wa-message-meta">{label && <span>{label}</span>}{message.edited_at && !deleted && <span title="O texto novo só aparece no celular: o WhatsApp não o entrega aqui.">Editada no celular</span>}<time>{fmtTime(message.created_at)}</time>{outbound && !deleted && <MessageStatus status={message.status}/>}</span>
      {hasMenu && <button type="button" className="wa-message-menu" onClick={() => onMenu(message, bubbleRef.current)} aria-label="Opções da mensagem"><WaIcon name="down"/></button>}
    </div>
    {failed && !message.resent && actions.onRetry && <div className="wa-retry" role="alert">
      <span>{message.status === 'unconfirmed' ? 'O WhatsApp não confirmou o envio. Confira no celular.' : message.error || 'Não foi enviada.'}</span>
      <button type="button" onClick={() => actions.onRetry(message)}>{message.status === 'unconfirmed' ? 'Não chegou, enviar de novo' : 'Tentar novamente'}</button>
      {message.local && <button type="button" onClick={() => actions.onDiscard(message.requestId)}>{message.status === 'unconfirmed' ? 'Chegou, tirar daqui' : 'Descartar'}</button>}
    </div>}
  </div>
})

function MessageStatus({ status }) {
  const [icon, title] = STATUS[status] || ['check', 'Enviada']
  return <span className={`wa-status is-${status}`} title={title} role="img" aria-label={title}><WaIcon name={icon}/></span>
}

function styled(parts) {
  return parts.map((part, index) => {
    if (!part.style) return part.text
    const Tag = part.style
    return <Tag key={index}>{part.children ? styled(part.children) : part.text}</Tag>
  })
}
function MessageText({ text }) {
  return messageParts(text).map((part, index) => part.href ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a> : <span key={index}>{styled(styledParts(part.text))}</span>)
}

function MessageBody({ message, text, big, onImage }) {
  const type = message.msg_type || 'text', label = MEDIA[type]
  if (!label) return <span className={`wa-message-text ${big ? 'is-big' : ''}`}><MessageText text={text}/></span>
  const caption = text && type !== 'document' && <div className="wa-caption"><MessageText text={text}/></div>
  if (!message.media_url) {
    const late = Date.now() - Date.parse(message.created_at) > MEDIA_GIVE_UP_MS
    const received = { audio:'recebido', image:'recebida', video:'recebido', document:'recebido' }[type]
    return <><span className="wa-message-text is-waiting">{late ? `${label} não disponível aqui. Veja no celular.` : `${label} ${received} — processando…`}</span>{(caption || type === 'document' && text) && <div className="wa-caption">{text}</div>}</>
  }
  const fallback = <><span className="wa-message-text is-waiting">{label} indisponível. Veja no celular.</span>{caption}</>
  return <WhatsAppMedia message={message} fallback={fallback} loading={<><span className={`wa-media-loading is-${type}`} role="status" aria-label={`Abrindo ${label.toLowerCase()}`}/>{caption}</>}>{(url, onError) => {
    if (isSticker(message)) return <img src={url} alt="Figurinha" className="wa-sticker" onError={onError}/>
    if (type === 'image') return <><button type="button" className="wa-media-link" onClick={() => onImage({ url, caption:text })} aria-label="Ampliar foto"><img src={url} alt={text || 'Foto recebida'} className="wa-media-image" loading="lazy" onError={onError}/></button>{caption}</>
    if (type === 'video') return <><video controls preload="metadata" src={url} className="wa-media-image" onError={onError}/>{caption}</>
    if (type === 'audio') return <><WhatsAppAudio url={url} onError={onError}/>{caption}</>
    return <a href={url} target="_blank" rel="noreferrer" className="wa-document"><WaIcon name="document"/><span><strong>{text || 'Documento'}</strong><small>Abrir arquivo</small></span></a>
  }}</WhatsAppMedia>
}
