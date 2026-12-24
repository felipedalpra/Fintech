import { useEffect, useId, useState } from 'react'
import { C, base } from '../theme.js'
import { validationMessage } from '../lib/formValidation.js'

function isLightHexColor(hex) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return false
  const raw = hex.slice(1)
  const normalized = raw.length === 3
    ? raw.split('').map(char => char + char).join('')
    : raw
  if (normalized.length !== 6) return false
  const r = Number.parseInt(normalized.slice(0, 2), 16)
  const g = Number.parseInt(normalized.slice(2, 4), 16)
  const b = Number.parseInt(normalized.slice(4, 6), 16)
  if ([r, g, b].some(Number.isNaN)) return false
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.72
}

// Inject skeleton animation once
if (typeof document !== 'undefined') {
  const id = 'surgimetrics-skeleton-styles'
  if (!document.getElementById(id)) {
    const el = document.createElement('style')
    el.id = id
    el.textContent = `
      @keyframes skeletonPulse {
        0%, 100% { opacity: 0.5; }
        50% { opacity: 1; }
      }
    `
    document.head.appendChild(el)
  }
}

// `data-testid` é encaminhado de propósito: sem isso o atributo era descartado em silêncio e os
// testes que miravam um Card nunca encontravam o elemento.
export function Card({ children, style, className, glow, onClick, title, ariaLabel, 'data-testid':testId, 'data-tour':tourId }) {
  const lightTheme = isLightHexColor(C.bg)
  const defaultShadow = lightTheme ? '0 10px 26px rgba(15,23,42,0.08)' : '0 2px 16px rgba(0,0,0,0.5)'
  const glowShadow = lightTheme
    ? `0 0 0 1px ${glow}40, 0 12px 26px rgba(15,23,42,0.08)`
    : `0 0 32px ${glow}`
  const interactive = typeof onClick === 'function'
  return <div
    className={className}
    onClick={onClick}
    onKeyDown={interactive ? event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onClick(event)
      }
    } : undefined}
    role={interactive ? 'button' : undefined}
    tabIndex={interactive ? 0 : undefined}
    title={title}
    aria-label={ariaLabel}
    data-tour={tourId} data-testid={testId}
    style={{ ...base.card, boxShadow: glow ? glowShadow : defaultShadow, cursor:interactive ? 'pointer' : undefined, ...style }}
  >{children}</div>
}

export function Btn({ children, onClick, variant='primary', disabled, style, ...buttonProps }) {
  const v = {
    primary:{ background:C.accent,       color:C.onAction || '#fff',    border:'none' },
    ghost:  { background:'transparent',  color:C.textSub, border:`1px solid ${C.border}` },
    danger: { background:C.red+'20',     color:C.red,     border:`1px solid ${C.red}40` },
    success:{ background:C.green+'20',   color:C.green,   border:`1px solid ${C.green}40` },
    warn:   { background:C.yellow+'20',  color:C.yellow,  border:`1px solid ${C.yellow}40` },
  }[variant]
  return (
    <button {...buttonProps} onClick={onClick} disabled={disabled}
      style={{ ...v, padding:'9px 18px', borderRadius:10, fontSize:13, fontWeight:600,
        cursor:disabled?'not-allowed':'pointer', opacity:disabled?0.5:1,
        fontFamily:'inherit', transition:'opacity 0.15s', whiteSpace:'nowrap', ...style }}
      onMouseEnter={e=>{ if(!disabled) e.currentTarget.style.opacity='0.8' }}
      onMouseLeave={e=>{ e.currentTarget.style.opacity='1' }}>
      {children}
    </button>
  )
}

export function FInput({ label, value, onChange, type='text', placeholder, options, required, creatable, format, help, maxLength, min, max, inputMode, autoComplete, validator }) {
  const isNum = type === 'number'
  const [focused, setFocused] = useState(false)
  const [draft, setDraft] = useState('')
  const [touched, setTouched] = useState(false)
  const listId = useId()
  // O rótulo não estava ligado ao campo: nem `htmlFor`, nem envolvendo o input. Isso impedia
  // leitor de tela de anunciar o campo e tornava o formulário inalcançável por rótulo no teste.
  const fieldId = useId()

  const displayValue = () => {
    if (!isNum) return value
    if (focused) return draft
    const n = parseFloat(String(value))
    if (!value && value !== 0) return ''
    if (isNaN(n)) return ''
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }

  const handleFocus = e => {
    if (isNum) {
      const n = parseFloat(String(value))
      setDraft(!isNaN(n) && n !== 0 ? String(n).replace('.', ',') : '')
      setFocused(true)
    }
    e.currentTarget.style.borderColor = C.accent
  }

  const handleBlur = e => {
    if (isNum) {
      const raw = draft.replace(/\./g, '').replace(',', '.')
      onChange(parseFloat(raw) || 0)
      setDraft('')
      setFocused(false)
    }
    setTouched(true)
    e.currentTarget.style.borderColor = C.border
  }

  const fieldValidationMessage = touched && validator ? validationMessage(validator(value)) : ''

  return (
    <div style={{ display:'flex', flexDirection:'column' }}>
      {label && <label htmlFor={fieldId} style={base.label}>{label}{required&&<span style={{color:C.red}}> *</span>}</label>}
      {options && !creatable
        ? <select id={fieldId} value={value} required={required} onChange={e=>onChange(e.target.value)}
            style={{ ...base.input, appearance:'none', cursor:'pointer' }}>
            {options.map(o=><option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
        : <>
            <input
              id={fieldId}
              type={isNum ? 'text' : type}
              value={displayValue()}
              placeholder={placeholder}
              list={options && creatable ? listId : undefined}
              onChange={e => isNum ? setDraft(e.target.value) : onChange(format ? format(e.target.value) : e.target.value)}
              maxLength={maxLength}
              min={min}
              max={max}
              inputMode={isNum ? 'decimal' : inputMode}
              autoComplete={autoComplete}
              required={required}
              aria-invalid={Boolean(fieldValidationMessage)}
              style={{ ...base.input, borderColor:fieldValidationMessage ? C.red : C.border }}
              onFocus={handleFocus}
              onBlur={handleBlur} />
            {options && creatable && (
              <datalist id={listId}>
                {options.map(o=><option key={o.v} value={o.v} />)}
              </datalist>
            )}
          </>
      }
      {fieldValidationMessage ? <span role="alert" style={{ color:C.red, fontSize:11, marginTop:5 }}>{fieldValidationMessage}</span> : help ? <span style={{ color:C.textDim, fontSize:11, marginTop:5, lineHeight:1.45 }}>{help}</span> : null}
    </div>
  )
}

export function Progress({ val, max, color=C.accent, h=7 }) {
  const pct = Math.min(100, max>0?(val/max)*100:0)
  const done = pct>=100
  const lightTheme = isLightHexColor(C.bg)
  return (
    <div style={{ background:C.border, borderRadius:99, height:h, overflow:'hidden' }}>
      <div style={{ width:`${pct}%`, height:'100%', borderRadius:99, transition:'width 0.6s cubic-bezier(.4,0,.2,1)',
        background: done ? C.result : color,
        boxShadow: lightTheme ? 'none' : `0 0 8px ${done?C.green:color}88` }} />
    </div>
  )
}

export function Badge({ color, children, small }) {
  return (
    <span style={{ background:color+'22', color, border:`1px solid ${color}44`,
      borderRadius:6, padding:small?'2px 8px':'4px 12px',
      fontSize:small?11:12, fontWeight:700, letterSpacing:'0.04em', whiteSpace:'nowrap' }}>
      {children}
    </span>
  )
}

export function Modal({ open, onClose, title, children, width=520, closeOnBackdrop=true, trackDirty=true, expandable=false }) {
  const [dirty, setDirty] = useState(false)
  const [confirmingDiscard, setConfirmingDiscard] = useState(false)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (!open) {
      setDirty(false)
      setConfirmingDiscard(false)
      setExpanded(false)
    }
  }, [open])

  if (!open) return null
  const lightTheme = isLightHexColor(C.bg)

  // Fechar de forma "cancelada" (x, fundo, botao Cancelar) pede confirmacao se o usuario ja digitou algo.
  // Salvar fecha pelo onClose do pai, sem passar por aqui.
  function requestClose() {
    if (dirty) setConfirmingDiscard(true)
    else onClose()
  }

  function discard() {
    setConfirmingDiscard(false)
    setDirty(false)
    onClose()
  }

  function interceptCancel(e) {
    if (!dirty) return
    const button = e.target.closest?.('button')
    if (button && button.textContent.trim() === 'Cancelar') {
      e.preventDefault()
      e.stopPropagation()
      setConfirmingDiscard(true)
    }
  }

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.75)',
      display:'flex', alignItems:expanded?'stretch':'center', justifyContent:'center', zIndex:1000, padding:expanded?12:20 }}
      onClick={e=>closeOnBackdrop&&e.target===e.currentTarget&&requestClose()}>
      <div onInput={()=>trackDirty&&setDirty(true)} onChange={()=>trackDirty&&setDirty(true)} onClickCapture={trackDirty ? interceptCancel : undefined}
        style={{ background:C.card, border:`1px solid ${C.borderBright}`, borderRadius:20,
        padding:expanded?32:28, width:'100%', maxWidth:expanded?'none':width, maxHeight:expanded?'calc(100vh - 24px)':'90vh', overflowY:'auto',
        boxShadow: lightTheme ? '0 24px 60px rgba(15,23,42,0.18)' : '0 24px 80px rgba(0,0,0,0.7)' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:24 }}>
          <h3 style={{ margin:0, fontSize:18, fontWeight:700, color:C.text }}>{title}</h3>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            {expandable && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)} style={{ minHeight:32, padding:'0 11px', border:`1px solid ${C.border}`, borderRadius:8, background:C.surface, color:C.textSub, cursor:'pointer', fontFamily:'inherit', fontSize:12, fontWeight:700 }}>{expanded ? 'Reduzir' : 'Expandir'}</button>}
            <button onClick={requestClose} aria-label="Fechar" style={{ background:C.border, border:'none', color:C.textSub,
              width:32, height:32, borderRadius:8, cursor:'pointer', fontSize:18,
              display:'flex', alignItems:'center', justifyContent:'center' }}>×</button>
          </div>
        </div>
        {children}
      </div>
      {confirmingDiscard && (
        <div style={{ position:'absolute', inset:0, background:'rgba(0,0,0,0.5)', display:'flex',
          alignItems:'center', justifyContent:'center', padding:20, zIndex:1 }}>
          <div style={{ background:C.card, border:`1px solid ${C.borderBright}`, borderRadius:16,
            padding:24, width:'100%', maxWidth:380 }}>
            <h3 style={{ margin:'0 0 8px', fontSize:16, fontWeight:700, color:C.text }}>Descartar alterações?</h3>
            <p style={{ color:C.textSub, fontSize:13, margin:'0 0 20px' }}>
              Você preencheu informações que ainda não foram salvas. Se sair agora, elas serão perdidas.
            </p>
            <div style={{ display:'flex', gap:10, justifyContent:'flex-end', flexWrap:'wrap' }}>
              <Btn variant="ghost" onClick={()=>setConfirmingDiscard(false)}>Continuar editando</Btn>
              <Btn variant="danger" onClick={discard}>Descartar</Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function SkeletonBlock({ w = '100%', h = 16, radius = 8, style }) {
  return (
    <div style={{
      width: typeof w === 'number' ? w : w,
      height: typeof h === 'number' ? h : h,
      borderRadius: radius,
      background: C.border,
      animation: 'skeletonPulse 1.6s ease-in-out infinite',
      ...style,
    }} />
  )
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  message,
  title = 'Confirmar Exclusao',
  confirmLabel = 'Excluir',
  confirmVariant = 'danger',
  busy = false,
  closeOnConfirm = true,
}) {
  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={title} width={400}>
      <p style={{ color:C.textSub, marginBottom:24 }}>{message||'Tem certeza? Esta ação não pode ser desfeita.'}</p>
      <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
        <Btn variant="ghost" onClick={onClose} disabled={busy}>Cancelar</Btn>
        <Btn variant={confirmVariant} disabled={busy} onClick={()=>{ onConfirm(); if (closeOnConfirm) onClose() }}>{busy ? 'Salvando…' : confirmLabel}</Btn>
      </div>
    </Modal>
  )
}

// Navegação de páginas das listas longas. Some sozinha quando não há o que paginar.
// Estilos dentro do componente de propósito: constante no nível do módulo captaria C.* uma vez
// só e quebraria o dark mode (regra do projeto).
export function Pager({ view, onPage, label = 'lançamentos', testId }) {
  if (!view || !view.needed) return null
  const s = {
    wrap:{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, flexWrap:'wrap', marginTop:14 },
    info:{ color:C.textSub, fontSize:12 },
    nav:{ display:'flex', alignItems:'center', gap:8 },
    page:{ color:C.text, fontSize:12, fontWeight:700, minWidth:92, textAlign:'center' },
  }
  return (
    <div style={s.wrap} data-testid={testId}>
      <div style={s.info}>{view.from}–{view.to} de {view.total} {label}</div>
      <div style={s.nav}>
        <Btn variant="ghost" disabled={!view.hasPrevious} onClick={() => onPage(view.page - 1)} style={{ padding:'6px 12px', fontSize:12 }}>Anterior</Btn>
        <span style={s.page}>Página {view.page} de {view.totalPages}</span>
        <Btn variant="ghost" disabled={!view.hasNext} onClick={() => onPage(view.page + 1)} style={{ padding:'6px 12px', fontSize:12 }}>Próxima</Btn>
      </div>
    </div>
  )
}
