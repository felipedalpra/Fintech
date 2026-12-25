import { useState } from 'react'
import { actionLabel } from '../lib/irisActionSummary.js'
import { ChatIcon } from './IrisChatIcons.jsx'

const EVENT_LABELS = { question:'Pergunta feita', greeting:'Saudação', scope_refused:'Pedido fora do que a Íris atende', tool_used:'Dados consultados', action_prepared:'Ação preparada', action_confirmed:'Ação confirmada', action_refused:'Ação recusada' }

export function IrisHistory({ conversations, activeId, loading, notice, events, loadingEvents, onSelect, onRename, onPin, onDelete }) {
  const [tab, setTab] = useState('conversations')
  const [openId, setOpenId] = useState('')
  const pinned = conversations.filter(item => item.is_pinned)
  const recent = conversations.filter(item => !item.is_pinned)
  const row = item => <ConversationRow key={item.id} conversation={item} active={item.id === activeId} expanded={openId === item.id} onToggle={() => setOpenId(openId === item.id ? '' : item.id)} onSelect={onSelect} onRename={onRename} onPin={onPin} onDelete={onDelete} />

  return <div className="iris-history">
    <div className="iris-history__tabs" role="group" aria-label="O que mostrar">
      <button type="button" aria-pressed={tab === 'conversations'} onClick={() => setTab('conversations')}>Conversas</button>
      <button type="button" aria-pressed={tab === 'events'} onClick={() => setTab('events')}>O que a Íris fez</button>
    </div>
    {notice && <p className="iris-outcome is-error" role="alert">{notice}</p>}
    {tab === 'conversations' ? <>
      {pinned.length > 0 && <><h3>Fixadas</h3><ul>{pinned.map(row)}</ul></>}
      {recent.length > 0 && <>{pinned.length > 0 && <h3>Recentes</h3>}<ul>{recent.map(row)}</ul></>}
      {!conversations.length && <p className="iris-history__empty">{loading ? 'Carregando conversas…' : 'As conversas ficam guardadas aqui depois da primeira pergunta.'}</p>}
    </> : loadingEvents ? <p className="iris-history__empty">Carregando registros…</p>
      : events.length === 0 ? <p className="iris-history__empty">Nada registrado ainda. Perguntas, consultas aos dados e ações confirmadas ou recusadas aparecem aqui.</p>
        : <ul className="iris-events">{events.slice(0, 20).map((event, index) => {
          const kind = event.entity_type || event.details?.event_type
          const detail = actionLabel(event.details?.action) || event.details?.question
          return <li key={event.id || index}><strong>{EVENT_LABELS[kind] || 'Registro da Íris'}</strong>{detail && <span>{detail}</span>}<time dateTime={event.created_at || undefined}>{formatWhen(event.created_at)}</time></li>
        })}</ul>}
  </div>
}

function ConversationRow({ conversation, active, expanded, onToggle, onSelect, onRename, onPin, onDelete }) {
  const [mode, setMode] = useState('')
  const [value, setValue] = useState('')
  const title = conversation.title || 'Nova conversa'
  const close = () => { setMode(''); if (expanded) onToggle() }

  if (expanded && mode === 'rename') return <li><form className="iris-rename" onSubmit={async event => { event.preventDefault(); if (await onRename(conversation, value)) close() }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
    <input autoFocus value={value} maxLength={120} onChange={event => setValue(event.target.value)} aria-label="Nome da conversa" />
    <button type="submit" className="iris-solid" disabled={!value.trim()}>Salvar nome</button>
    <button type="button" className="iris-ghost" onClick={close}>Cancelar</button>
  </form></li>

  return <li className={active ? 'is-active' : ''}>
    <div className="iris-row">
      <button type="button" className="iris-row__open" aria-current={active || undefined} onClick={() => onSelect(conversation)}><span>{title}</span>{conversation.updated_at && <time dateTime={conversation.updated_at}>{formatWhen(conversation.updated_at)}</time>}</button>
      <button type="button" className="iris-row__more" aria-expanded={expanded} aria-label={`Opções da conversa ${title}`} title="Opções" onClick={() => { setMode(''); onToggle() }}><ChatIcon name="more" /></button>
    </div>
    {expanded && (mode === 'delete'
      ? <div className="iris-row__actions"><p>Excluir esta conversa? Não dá para desfazer.</p><button type="button" className="is-danger" onClick={() => { close(); onDelete(conversation) }}>Excluir conversa</button><button type="button" onClick={close}>Manter</button></div>
      : <div className="iris-row__actions"><button type="button" onClick={() => { setValue(conversation.title || ''); setMode('rename') }}>Renomear</button><button type="button" onClick={() => { close(); onPin(conversation) }}>{conversation.is_pinned ? 'Desafixar' : 'Fixar no topo'}</button><button type="button" className="is-danger" onClick={() => setMode('delete')}>Excluir</button></div>)}
  </li>
}

function formatWhen(value) {
  if (!value) return 'agora'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' })
}
