import { forwardRef } from 'react'
import { WhatsAppMedia } from './WhatsAppMedia.jsx'
import { WaIcon, WhatsAppAvatar } from './WhatsAppInboxParts.jsx'
import { continuesPrevious, dateKey, dateLabel, fmtTime, messageParts, participantIdentity, reactionTargetId } from '../lib/whatsappInboxFormat.js'

const STATUS = { failed:['alert', 'Falha no envio'], read:['checks', 'Lida'], delivered:['checks', 'Entregue'] }
const PENDING = { audio:'Áudio recebido — processando…', image:'Imagem recebida — processando…', video:'Vídeo recebido — processando…', document:'Documento recebido — processando…' }

export const WhatsAppThread = forwardRef(function WhatsAppThread({ conversation, thread, hasOlder, loadingOlder, onLoadOlder, onRetry, retryDisabled, participantPhoto }, ref) {
  const reactions = new Map(thread.filter(item => reactionTargetId(item) && item.reaction_emoji).map(item => [reactionTargetId(item), item.reaction_emoji]))
  const visible = thread.filter(item => !reactionTargetId(item))
  return <div ref={ref} className="wa-messages" role="log" aria-label={`Mensagens com ${conversation.name || conversation.phone}`} tabIndex="0">
    <div className="wa-history-loader">{hasOlder
      ? <button type="button" onClick={onLoadOlder} disabled={loadingOlder}>{loadingOlder ? 'Carregando histórico…' : 'Carregar mensagens anteriores'}</button>
      : <span>Início do histórico salvo</span>}</div>
    {visible.map((message, index) => {
      const previous = visible[index - 1]
      const newDay = !previous || dateKey(previous.created_at) !== dateKey(message.created_at)
      const chained = !newDay && continuesPrevious(previous, message)
      const participant = participantIdentity(message)
      const reaction = reactions.get(message.provider_message_id)
      return <div key={message.id} className="wa-message-block">
        {newDay && <div className="wa-date-separator"><span>{dateLabel(message.created_at)}</span></div>}
        <div className={`wa-message-row ${message.direction} ${chained ? 'is-chained' : ''} ${reaction ? 'has-reaction' : ''}`}>
          {conversation.isGroup && message.direction === 'inbound' && <WhatsAppAvatar className="wa-participant-avatar" name={participant.primary} photo={participantPhoto?.(message) || message.sender_photo}/>}
          <div className={`wa-bubble ${message.direction} ${message.status === 'failed' ? 'is-failed' : ''}`}>
            {conversation.isGroup && message.direction === 'inbound' && !chained && <span className="wa-participant-name">{participant.primary}{participant.secondary && <small>{participant.secondary}</small>}</span>}
            <MessageBody message={message}/>
            {reaction && <span className="wa-reaction" aria-label={`Reação ${reaction}`}>{reaction}</span>}
            <span className="wa-message-meta"><time>{fmtTime(message.created_at)}</time>{message.direction === 'outbound' && <MessageStatus status={message.status}/>}</span>
          </div>
          {message.status === 'failed' && <button type="button" className="wa-retry" onClick={() => onRetry(message)} disabled={retryDisabled}>Não foi enviada. Tentar novamente</button>}
        </div>
      </div>
    })}
  </div>
})

function MessageStatus({ status }) {
  const [icon, title] = STATUS[status] || ['check', 'Enviada']
  return <span className={`wa-status is-${status}`} title={title}><WaIcon name={icon}/></span>
}

function MessageText({ text }) {
  return messageParts(text).map((part, index) => part.href ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a> : part.text)
}

function MessageBody({ message }) {
  const type = message.msg_type || 'text'
  const fallback = <span className="wa-message-text">{message.body ? <MessageText text={message.body}/> : (PENDING[type] || 'Mídia indisponível')}</span>
  if (!message.media_url || !PENDING[type]) return fallback
  const caption = message.body && <div className="wa-caption"><MessageText text={message.body}/></div>
  return <WhatsAppMedia message={message} fallback={fallback}>{url => {
    if (type === 'image') return <><a className="wa-media-link" href={url} target="_blank" rel="noreferrer"><img src={url} alt={message.body || 'Imagem recebida'} className="wa-media-image"/></a>{caption}</>
    if (type === 'video') return <><video controls src={url} className="wa-media-image"/>{caption}</>
    if (type === 'audio') return <audio controls src={url} className="wa-media-audio"/>
    return <a href={url} target="_blank" rel="noreferrer" className="wa-document"><WaIcon name="document"/><span><strong>{message.body || 'Documento'}</strong><small>Abrir arquivo</small></span></a>
  }}</WhatsAppMedia>
}
