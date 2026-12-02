import { useEffect, useRef } from 'react'

const COMMANDS = [
  ['bold', 'Negrito', 'B'],
  ['italic', 'Itálico', 'I'],
  ['underline', 'Sublinhado', 'U'],
]

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function sanitizeHtml(value) {
  if (!value) return ''
  if (typeof window === 'undefined' || !window.DOMParser) return escapeHtml(value)
  const document = new window.DOMParser().parseFromString(String(value), 'text/html')
  const allowed = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'P', 'BR', 'DIV'])
  document.body.querySelectorAll('*').forEach(element => {
    if (!allowed.has(element.tagName)) {
      element.replaceWith(...Array.from(element.childNodes))
      return
    }
    Array.from(element.attributes).forEach(attribute => element.removeAttribute(attribute.name))
  })
  return document.body.innerHTML
}

function storedValueToHtml(value) {
  const text = String(value || '')
  if (!text) return ''
  if (/<(?:b|strong|i|em|u|ul|ol|li|p|br|div)\b/i.test(text)) return sanitizeHtml(text)
  return escapeHtml(text).replace(/\r?\n/g, '<br>')
}

export function ClinicalRichTextEditor({ value = '', onChange, ariaLabel, placeholder, minHeight = 170 }) {
  const editorRef = useRef(null)

  useEffect(() => {
    const editor = editorRef.current
    if (!editor || document.activeElement === editor) return
    const nextHtml = storedValueToHtml(value)
    if (editor.innerHTML !== nextHtml) editor.innerHTML = nextHtml
  }, [value])

  function emitChange(event) {
    const html = sanitizeHtml(event.currentTarget.innerHTML)
    onChange?.(html === '<br>' ? '' : html)
  }

  function run(command, commandValue = null) {
    editorRef.current?.focus()
    document.execCommand(command, false, commandValue)
    if (editorRef.current) emitChange({ currentTarget:editorRef.current })
  }

  return <div className="clinical-rich-editor">
    <div className="clinical-rich-editor__toolbar" role="toolbar" aria-label={`Formatação de ${ariaLabel}`}>
      {COMMANDS.map(([command, label, mark]) => <button key={command} type="button" title={label} aria-label={label} onMouseDown={event => event.preventDefault()} onClick={() => run(command)}><span aria-hidden="true">{mark}</span></button>)}
      <span className="clinical-rich-editor__separator" aria-hidden="true" />
      <button type="button" title="Lista com marcadores" aria-label="Lista com marcadores" onMouseDown={event => event.preventDefault()} onClick={() => run('insertUnorderedList')}><span aria-hidden="true">•≡</span></button>
      <button type="button" title="Limpar formatação" aria-label="Limpar formatação" onMouseDown={event => event.preventDefault()} onClick={() => run('removeFormat')}><span aria-hidden="true">Tx</span></button>
    </div>
    <div ref={editorRef} className="clinical-rich-editor__content" contentEditable suppressContentEditableWarning role="textbox" aria-label={ariaLabel} aria-multiline="true" data-placeholder={placeholder} style={{ minHeight }} onInput={emitChange} />
    <small className="clinical-rich-editor__hint">Texto livre com formatação. O conteúdo continua como rascunho até a revisão médica.</small>
  </div>
}
