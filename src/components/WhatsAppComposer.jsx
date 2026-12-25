import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { WaIcon as Icon } from './WhatsAppInboxParts.jsx'
import { Modal, Btn, FInput } from './UI.jsx'
import { mediaTypeFromMime } from '../lib/whatsappMediaTypes.js'
import { quotedLabel } from '../lib/whatsappInboxFormat.js'

const EMOJI_GROUPS = [
  { id:'recent', label:'Mais usados', icon:'🕘', items:['😊','😂','❤️','👍','🙏','🎉','😍','🥰','😉','😁','🤗','👏','💚','✅','👋','🙌','🌟','🔥','💪','💜'] },
  { id:'faces', label:'Carinhas', icon:'😊', items:['😀','😃','😄','😁','😆','😅','😂','🤣','😊','😇','🙂','🙃','😉','😌','😍','🥰','😘','😗','😙','😚','😋','😛','😜','🤪','😝','🤑','🤗','🤭','🤔','🤐','🤨','😐','😑','😶','😏','😒','😴','🤒','🤕','🤢','🤧','🥵','🥶','🥴','😵','🤯','🤠','😎','🤓','🧐','😕','😟','🙁','☹️','😮','😲','😳','🥺','😥','😢','😭','😱'] },
  { id:'gestures', label:'Gestos', icon:'👍', items:['👋','🤚','🖐️','✋','🖖','👌','🤌','🤏','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','☝️','👍','👎','✊','👊','🤛','🤜','👏','🙌','👐','🤲','🤝','🙏','✍️','💅','💪','👂','👃','🧠','🫀','🫁','🦷','👀'] },
  { id:'hearts', label:'Afeto', icon:'❤️', items:['❤️','🧡','💛','💚','💙','💜','🤎','🖤','🤍','💔','❤️‍🔥','❣️','💕','💞','💓','💗','💖','💘','💝','💟','💌','💋','🌹','🌻','🌷','🌺','🌸','🌼','💐','🌟','✨'] },
  { id:'life', label:'Objetos e saúde', icon:'🩺', items:['📅','📆','⏰','⌚','📱','💻','⌨️','📞','📧','📌','📍','📊','📈','📉','💰','💳','🧾','💊','💉','🩸','🩹','🩺','🩻','🫁','🧪','🧬','🔬','🧴','🧼','🏥','🏠','🚗','🚕','✈️','✅','⚠️','❌','❓','❗','💡','🎯','🏆','🎁','🎉'] },
]
const MAX_FILE_BYTES = 16 * 1024 * 1024
const ACCEPT = 'image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip'
const TYPE_NAME = { image:'Foto', video:'Vídeo', audio:'Áudio', document:'Documento' }
const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
const size = bytes => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

// Campo de resposta. Monte com key={conversa}: rascunho, anexos e gravação são dela.
// Guarda o próprio texto para que digitar não redesenhe a conversa inteira.
export const WhatsAppComposer = forwardRef(function WhatsAppComposer({ draft = '', onDraft, onSend, onError, quote, onCancelQuote, savedReplies = [], onSaveReply, placeholder = 'Responder...', footer }, ref) {
  const [text, setText] = useState(draft), [files, setFiles] = useState([]), [popover, setPopover] = useState(null), [emojiGroup, setEmojiGroup] = useState('recent')
  const [replyTitle, setReplyTitle] = useState(null), [seconds, setSeconds] = useState(null)
  const textRef = useRef(null), fileRef = useRef(null), recorderRef = useRef(null), filesRef = useRef(files), draftRef = useRef(onDraft), mountedRef = useRef(true)
  filesRef.current = files; draftRef.current = onDraft
  const recording = seconds !== null

  const write = useCallback(value => { setText(value); draftRef.current?.(value) }, [])
  useLayoutEffect(() => { const field = textRef.current; if (field) { field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight, 140)}px` } }, [text, recording])
  // No celular, abrir a conversa não deve subir o teclado sozinho.
  useEffect(() => { if (!matchMedia('(pointer: coarse)').matches) textRef.current?.focus({ preventScroll:true }) }, [])
  useEffect(() => { if (quote) textRef.current?.focus({ preventScroll:true }) }, [quote])

  const addFiles = useCallback(list => {
    const incoming = [...(list || [])], tooBig = incoming.filter(file => file.size > MAX_FILE_BYTES)
    if (tooBig.length) onError(`${tooBig.map(file => file.name).join(', ')}: o limite é 16 MB por arquivo.`)
    const next = incoming.filter(file => file.size && file.size <= MAX_FILE_BYTES).map(file => {
      const type = mediaTypeFromMime(file.type)
      return { id:crypto.randomUUID(), file, type, url:type === 'image' ? URL.createObjectURL(file) : null }
    })
    if (next.length) { setFiles(current => [...current, ...next]); textRef.current?.focus({ preventScroll:true }) }
  }, [onError])
  useImperativeHandle(ref, () => ({ addFiles, focus:() => textRef.current?.focus() }), [addFiles])
  const dropFile = id => setFiles(current => current.filter(item => { if (item.id === id && item.url) URL.revokeObjectURL(item.url); return item.id !== id }))

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      filesRef.current.forEach(item => item.url && URL.revokeObjectURL(item.url))
      const recorder = recorderRef.current
      if (recorder) { recorder.discard = true; if (recorder.state !== 'inactive') recorder.stop() }
    }
  }, [])
  useEffect(() => {
    if (!recording) return undefined
    const started = Date.now(), timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 500)
    return () => clearInterval(timer)
  }, [recording])

  function submit(event) {
    event?.preventDefault?.()
    const body = text.trim()
    if (!body && !files.length || recording) return
    // A legenda vai no primeiro arquivo; áudio não aceita legenda, então o texto sai antes.
    const captioned = files[0] && files[0].type !== 'audio'
    if (body && !captioned) onSend({ text:body, quoted:quote })
    files.forEach((item, index) => onSend({ file:item.file, type:item.type, text:index === 0 && captioned ? body : '', quoted:index === 0 && (captioned || !body) ? quote : null }))
    files.forEach(item => item.url && URL.revokeObjectURL(item.url))
    setFiles([]); write(''); setPopover(null); onCancelQuote?.()
    textRef.current?.focus({ preventScroll:true })
  }
  function onKeyDown(event) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || matchMedia('(pointer: coarse)').matches) return
    event.preventDefault(); submit()
  }
  function insert(value) {
    const field = textRef.current, start = field?.selectionStart ?? text.length, end = field?.selectionEnd ?? start
    write(text.slice(0, start) + value + text.slice(end))
    requestAnimationFrame(() => { field?.focus({ preventScroll:true }); field?.setSelectionRange(start + value.length, start + value.length) })
  }
  function pickReply(reply) { write(text.trim() ? `${text.trimEnd()} ${reply.body}` : reply.body); setPopover(null); requestAnimationFrame(() => textRef.current?.focus()) }
  function onPaste(event) { const pasted = [...event.clipboardData.files]; if (pasted.length) { event.preventDefault(); addFiles(pasted) } }

  async function startRecording() {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) { onError('Este navegador não grava áudio.'); return }
    let stream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio:true }) } catch { onError('O navegador não liberou o microfone. Permita o uso do microfone para este site e tente de novo.'); return }
    if (!mountedRef.current) { stream.getTracks().forEach(track => track.stop()); return }
    const mimeType = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(type => MediaRecorder.isTypeSupported(type))
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined), chunks = [], quoted = quote
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    recorder.onstop = () => {
      stream.getTracks().forEach(track => track.stop()); recorderRef.current = null
      if (mountedRef.current) setSeconds(null)
      if (recorder.discard || !chunks.length) return
      const mime = recorder.mimeType || 'audio/webm', extension = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm'
      onSend({ file:new File(chunks, `voz-${Date.now()}.${extension}`, { type:mime }), type:'audio', text:'', quoted }); onCancelQuote?.()
    }
    recorderRef.current = recorder; recorder.start(); setSeconds(0); setPopover(null)
  }
  function stopRecording(discard) { const recorder = recorderRef.current; if (recorder && recorder.state !== 'inactive') { recorder.discard = discard; recorder.stop() } }

  async function saveReply() {
    const title = (replyTitle || '').trim()
    if (title && text.trim()) await onSaveReply(title, text.trim())
    setReplyTitle(null)
  }
  const group = EMOJI_GROUPS.find(item => item.id === emojiGroup)
  const canSend = Boolean(text.trim() || files.length)

  return <>
    <form className="wa-composer" onSubmit={submit} onKeyDown={event => { if (event.key !== 'Escape') return; if (popover) { event.preventDefault(); setPopover(null); textRef.current?.focus() } else if (quote) onCancelQuote() }}>
      {quote && <div className="wa-quote-bar"><Icon name="reply"/><span><strong>{quote.direction === 'outbound' ? 'Respondendo a você' : `Respondendo${quote.sender_name ? ` a ${quote.sender_name}` : ''}`}</strong><small>{quotedLabel(quote.body)}</small></span><button type="button" className="is-icon" onClick={onCancelQuote} aria-label="Cancelar resposta"><Icon name="close"/></button></div>}
      {files.length > 0 && <ul className="wa-attachments" aria-label="Arquivos para enviar">{files.map(item => <li key={item.id}>{item.url ? <img src={item.url} alt=""/> : <Icon name="document"/>}<span><strong>{item.file.name}</strong><small>{TYPE_NAME[item.type]}, {size(item.file.size)}</small></span><button type="button" className="is-icon" onClick={() => dropFile(item.id)} aria-label={`Remover ${item.file.name}`}><Icon name="close"/></button></li>)}</ul>}
      <div className="wa-composer-row">
        {recording ? <>
          <button type="button" className="wa-icon-button" onClick={() => stopRecording(true)} aria-label="Cancelar gravação" title="Descartar áudio"><Icon name="trash"/></button>
          <span className="wa-recording" role="status"><i/>Gravando <time>{clock(seconds)}</time></span>
          <button type="button" className="wa-send-button" onClick={() => stopRecording(false)} aria-label="Parar e enviar áudio" title="Enviar áudio"><Icon name="send"/></button>
        </> : <>
          <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={event => { addFiles(event.target.files); event.target.value = '' }}/>
          <button type="button" className="wa-icon-button" onClick={() => fileRef.current?.click()} title="Anexar foto, vídeo ou documento" aria-label="Anexar arquivo"><Icon name="attach"/></button>
          <div className="wa-popover-anchor">
            <button type="button" className={`wa-icon-button ${popover === 'emoji' ? 'is-active' : ''}`} onClick={() => setPopover(open => open === 'emoji' ? null : 'emoji')} aria-expanded={popover === 'emoji'} title="Emoji" aria-label="Inserir emoji"><Icon name="smile"/></button>
            {popover === 'emoji' && <div className="wa-popover wa-emoji-picker"><div className="wa-emoji-tabs">{EMOJI_GROUPS.map(item => <button key={item.id} type="button" aria-pressed={emojiGroup === item.id} onClick={() => setEmojiGroup(item.id)} title={item.label}>{item.icon}</button>)}</div><h3>{group.label}</h3><div className="wa-emoji-grid">{group.items.map((emoji, index) => <button key={`${emoji}-${index}`} type="button" onClick={() => insert(emoji)} aria-label={emoji}>{emoji}</button>)}</div></div>}
          </div>
          {onSaveReply && <div className="wa-popover-anchor">
            <button type="button" className={`wa-icon-button ${popover === 'replies' ? 'is-active' : ''}`} onClick={() => setPopover(open => open === 'replies' ? null : 'replies')} aria-expanded={popover === 'replies'} title="Respostas rápidas" aria-label="Respostas rápidas"><Icon name="bolt"/></button>
            {popover === 'replies' && <div className="wa-popover wa-replies"><h3>Respostas rápidas</h3>{savedReplies.length ? <ul>{savedReplies.map(reply => <li key={reply.id}><button type="button" onClick={() => pickReply(reply)}><strong>{reply.title}</strong><span>{reply.body}</span></button></li>)}</ul> : <p>Escreva uma mensagem que você repete muito e salve aqui para usar com um toque.</p>}<button type="button" className="wa-replies-save" disabled={!text.trim()} onClick={() => { setPopover(null); setReplyTitle('') }}><Icon name="plus"/>Salvar o texto que está escrito</button></div>}
          </div>}
          <textarea ref={textRef} rows="1" value={text} onChange={event => write(event.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} placeholder={files.length && files[0].type !== 'audio' ? 'Escreva uma legenda' : placeholder} aria-label="Mensagem"/>
          {canSend
            ? <button type="submit" className="wa-send-button" aria-label="Enviar mensagem" title="Enviar"><Icon name="send"/></button>
            : <button type="button" className="wa-send-button is-quiet" onClick={startRecording} title="Gravar áudio" aria-label="Gravar áudio"><Icon name="mic"/></button>}
        </>}
      </div>
      {footer}
    </form>
    <Modal open={replyTitle !== null} onClose={() => setReplyTitle(null)} title="Salvar resposta rápida" width={440} trackDirty={false}>
      <form className="wa-contact-modal" onSubmit={event => { event.preventDefault(); saveReply() }}>
        <p className="wa-reply-sample">{text}</p>
        <FInput label="Nome para encontrar depois" value={replyTitle || ''} onChange={setReplyTitle} placeholder="Ex.: Endereço da clínica" />
        <div className="wa-contact-modal-actions"><Btn type="button" variant="ghost" onClick={() => setReplyTitle(null)}>Cancelar</Btn><Btn type="submit" disabled={!(replyTitle || '').trim()}>Salvar resposta</Btn></div>
      </form>
    </Modal>
  </>
})
