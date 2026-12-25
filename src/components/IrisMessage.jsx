import { AssistantVisualizations } from './AssistantVisualizations.jsx'
import { ChatIcon } from './IrisChatIcons.jsx'
import { describeAction, formatPeriod } from '../lib/irisActionSummary.js'

export function IrisMessage({ message, data, copied, busy, onCopy, onShare, onFeedback, onConfirm, onRefuse }) {
  if (message.role === 'user') return <div className="iris-user" data-role="user">{message.content}</div>
  const meta = message.meta || {}
  const limited = meta.mode === 'limited' || meta.source === 'fallback'
  return <div className="iris-answer">
    <MarkdownMessage content={meta.baseContent ?? message.content} />
    <AssistantVisualizations visualizations={(meta.evidence || []).flatMap(item => item.visualizations || [])} />
    {meta.pendingAction && <ActionCard action={meta.pendingAction} data={data} busy={busy} onConfirm={onConfirm} onRefuse={onRefuse} />}
    {meta.outcome && <p className={`iris-outcome is-${meta.outcome.tone}`} role="status">{meta.outcome.text}</p>}
    {limited && <p className="iris-outcome is-warning">Resposta limitada, sem consultar a IA.{meta.reason ? ` ${meta.reason}` : ''}</p>}
    <Evidence evidence={meta.evidence} />
    <div className="iris-tools">
      <button type="button" onClick={onCopy} aria-label={copied ? 'Resposta copiada' : 'Copiar resposta'} title={copied ? 'Copiado' : 'Copiar resposta'}><ChatIcon name={copied ? 'check' : 'copy'} /></button>
      <button type="button" onClick={onShare} aria-label="Compartilhar resposta" title="Compartilhar resposta"><ChatIcon name="share" /></button>
      <button type="button" onClick={() => onFeedback(1)} aria-label="Resposta útil" title="Resposta útil" aria-pressed={meta.feedback === 1}><ChatIcon name="up" /></button>
      <button type="button" onClick={() => onFeedback(-1)} aria-label="Resposta não útil" title="Resposta não útil" aria-pressed={meta.feedback === -1}><ChatIcon name="down" /></button>
    </div>
  </div>
}

function ActionCard({ action, data, busy, onConfirm, onRefuse }) {
  const { title, rows, unidentified } = describeAction(action, data)
  const available = action.available !== false
  return <div className="iris-action">
    <h3>{title}</h3>
    <p>{available ? 'Confira antes de confirmar. Nada foi salvo ainda.' : 'Esta ação ainda não está disponível nesta versão.'}</p>
    {unidentified && available && <p className="iris-action__alert">Não consegui mostrar aqui qual é o registro. Confirme só se a mensagem acima deixar isso claro.</p>}
    {rows.length > 0 && <dl>{rows.map(row => <div key={row.key}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>}
    {available && <div className="iris-action__buttons">
      <button type="button" className="iris-solid" onClick={onConfirm} disabled={busy}>{busy ? 'Executando…' : 'Confirmar ação'}</button>
      <button type="button" className="iris-ghost" onClick={onRefuse} disabled={busy}>Recusar</button>
    </div>}
  </div>
}

function Evidence({ evidence = [] }) {
  const items = Array.isArray(evidence) ? evidence.filter(item => item?.highlights?.length || item?.period || item?.recordCount) : []
  if (!items.length) return null
  return <details className="iris-evidence">
    <summary>De onde vieram os números</summary>
    {items.map((item, index) => <div key={`${item.tool || item.label}-${index}`}>
      <strong>{item.label || 'Dados consultados'}</strong>
      {item.period && <span>Período: {formatPeriod(item.period)}</span>}
      {item.recordCount ? <span>Registros considerados: {item.recordCount}</span> : null}
      {item.calculation && <span>Conta feita: {item.calculation}</span>}
      {[...(item.details || []), ...(item.highlights || [])].map((detail, position) => <span key={`${detail.key}-${position}`}>{detail.label}: {formatEvidenceValue(detail)}</span>)}
    </div>)}
  </details>
}

function formatEvidenceValue(item) { const numeric = Number(item.value); if (!Number.isFinite(numeric)) return String(item.value); return /percent|margem/i.test(item.key || '') ? `${numeric}%` : ['revenue', 'totalExpenses', 'netProfit', 'cashBalance', 'cashFlow', 'cashIn', 'cashOut', 'receivablesOpen', 'payablesOpen', 'projectedBalance', 'profit', 'averageTicket', 'target'].includes(item.key) ? new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' }).format(numeric) : new Intl.NumberFormat('pt-BR', { maximumFractionDigits:2 }).format(numeric) }

function MarkdownMessage({ content }) {
  const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let paragraph = []
  let list = []
  let listType = ''
  let code = []
  let inCode = false
  const flushParagraph = () => { if (paragraph.length) { blocks.push(<p key={`p-${blocks.length}`}>{inlineMarkdown(paragraph.join(' '))}</p>); paragraph = [] } }
  const flushList = () => { if (!list.length) return; const Tag = listType === 'ordered' ? 'ol' : 'ul'; blocks.push(<Tag key={`list-${blocks.length}`}>{list.map((item, index) => <li key={`${index}-${item}`}>{inlineMarkdown(item)}</li>)}</Tag>); list = []; listType = '' }
  lines.forEach((line, index) => {
    if (/^\s*```/.test(line)) { flushParagraph(); flushList(); if (inCode) { blocks.push(<pre key={`code-${index}`}><code>{code.join('\n')}</code></pre>); code = [] } inCode = !inCode; return }
    if (inCode) { code.push(line); return }
    if (!line.trim()) { flushParagraph(); flushList(); return }
    const heading = line.match(/^\s{0,3}(#{1,3})\s+(.+)$/)
    if (heading) { flushParagraph(); flushList(); blocks.push(<div key={`h-${index}`} className="iris-md__heading">{inlineMarkdown(heading[2])}</div>); return }
    const bullet = line.match(/^\s*[-*•]\s+(.+)$/)
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/)
    if (bullet || ordered) { flushParagraph(); const nextType = ordered ? 'ordered' : 'unordered'; if (listType && listType !== nextType) flushList(); listType = nextType; list.push((bullet || ordered)[1]); return }
    if (/^\s*>\s?/.test(line)) { flushParagraph(); flushList(); blocks.push(<blockquote key={`quote-${index}`}>{inlineMarkdown(line.replace(/^\s*>\s?/, ''))}</blockquote>); return }
    flushList(); paragraph.push(line.trim())
  })
  if (inCode) blocks.push(<pre key={`code-final`}><code>{code.join('\n')}</code></pre>)
  flushParagraph(); flushList()
  return <div className="iris-md">{blocks}</div>
}

function inlineMarkdown(value) {
  const tokens = String(value).split(/(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|\[[^\]]+\]\([^)]*\))/g).filter(Boolean)
  return tokens.map((token, index) => {
    if (/^`[^`]+`$/.test(token)) return <code key={index}>{token.slice(1, -1)}</code>
    if (/^\*\*[^*]+\*\*$/.test(token) || /^__[^_]+__$/.test(token)) return <strong key={index}>{token.slice(2, -2)}</strong>
    if (/^\*[^*]+\*$/.test(token) || /^_[^_]+_$/.test(token)) return <em key={index}>{token.slice(1, -1)}</em>
    const link = token.match(/^\[([^\]]+)\]\(([^)]*)\)$/)
    if (link && /^https?:\/\//i.test(link[2])) return <a key={index} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>
    return <span key={index}>{token}</span>
  })
}
