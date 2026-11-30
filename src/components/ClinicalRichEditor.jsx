import { useEffect, useRef, useState } from 'react'
import { C, base } from '../theme.js'
import { clinicalHtmlToText, sanitizeClinicalHtml } from '../lib/clinicalRichText.js'
import './ClinicalRichEditor.css'

const DEFAULT_MODELS = [
  { id:'soap', label:'Estrutura SOAP', html:'<p><strong>Subjetivo:</strong> </p><p><strong>Objetivo:</strong> </p><p><strong>Avaliação:</strong> </p><p><strong>Plano:</strong> </p>' },
  { id:'post-op', label:'Pós-operatório', html:'<p><strong>Queixa:</strong> </p><p><strong>Exame:</strong> </p><p><strong>Conduta e orientações:</strong> </p><p><strong>Retorno:</strong> </p>' },
]

export function ClinicalRichEditor({ value = '', onChange, label = 'Conteúdo', placeholder = 'Escreva o registro clínico…', models = DEFAULT_MODELS, minHeight = 190 }) {
  const editorRef = useRef(null)
  const [preview, setPreview] = useState(false)

  useEffect(() => {
    if (!editorRef.current || editorRef.current.innerHTML === value) return
    editorRef.current.innerHTML = sanitizeClinicalHtml(value)
  }, [value])

  function execute(command, commandValue = null) {
    editorRef.current?.focus()
    document.execCommand(command, false, commandValue)
    onChange?.(editorRef.current?.innerHTML || '')
  }

  function insertModel(model) {
    editorRef.current?.focus()
    document.execCommand('insertHTML', false, sanitizeClinicalHtml(model.html))
    onChange?.(editorRef.current?.innerHTML || '')
  }

  const plainText = clinicalHtmlToText(value)

  return (
    <div className="clinical-rich-editor">
      <div className="clinical-rich-editor__label" style={base.label}>{label} <span style={{ color:C.red }}>*</span></div>
      <div className="clinical-rich-editor__toolbar" role="toolbar" aria-label="Formatação do registro">
        <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => execute('bold')} aria-label="Negrito"><strong>B</strong></button>
        <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => execute('italic')} aria-label="Itálico"><em>I</em></button>
        <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => execute('underline')} aria-label="Sublinhado"><u>U</u></button>
        <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => execute('insertUnorderedList')} aria-label="Lista">• Lista</button>
        <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => execute('formatBlock', 'blockquote')} aria-label="Citação">❝</button>
        <span className="clinical-rich-editor__separator" />
        {models.map(model => <button key={model.id} type="button" onClick={() => insertModel(model)}>{model.label}</button>)}
        <span className="clinical-rich-editor__separator" />
        <button type="button" onClick={() => execute('undo')} aria-label="Desfazer">↶</button>
        <button type="button" onClick={() => execute('redo')} aria-label="Refazer">↷</button>
        <button type="button" className="clinical-rich-editor__preview" onClick={() => setPreview(current => !current)}>{preview ? 'Editar' : 'Visualizar'}</button>
      </div>
      {preview ? (
        <div className="clinical-rich-editor__preview-pane" aria-label="Pré-visualização documental" dangerouslySetInnerHTML={{ __html:sanitizeClinicalHtml(value) }} />
      ) : (
        <div
          ref={editorRef}
          className="clinical-rich-editor__content"
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={label}
          placeholder={placeholder}
          data-placeholder={placeholder}
          style={{ minHeight }}
          onInput={event => onChange?.(sanitizeClinicalHtml(event.currentTarget.innerHTML))}
          onBlur={event => onChange?.(sanitizeClinicalHtml(event.currentTarget.innerHTML))}
        />
      )}
      <div className="clinical-rich-editor__footer">{plainText.length.toLocaleString('pt-BR')} caracteres · o histórico original permanece imutável após salvar</div>
    </div>
  )
}
