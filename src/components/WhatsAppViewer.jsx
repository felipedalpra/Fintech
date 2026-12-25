import { useEffect, useRef, useState } from 'react'
import { WaIcon } from './WhatsAppInboxParts.jsx'

// Foto em tela cheia, sem sair da conversa. <dialog> já cuida do foco e do Esc.
export function WhatsAppViewer({ image, onClose }) {
  const dialogRef = useRef(null)
  useEffect(() => { if (image) dialogRef.current?.showModal() }, [image])
  if (!image) return null
  return <dialog ref={dialogRef} className="wa-viewer" aria-label="Foto" onClose={onClose} onClick={event => { if (event.target.tagName !== 'IMG') dialogRef.current?.close() }}>
    <div className="wa-viewer-bar"><span>{image.caption}</span>
      <a href={image.url} target="_blank" rel="noreferrer" onClick={event => event.stopPropagation()}>Abrir original</a>
      <button type="button" aria-label="Fechar foto"><WaIcon name="close"/></button></div>
    <img src={image.url} alt={image.caption || 'Foto da conversa'}/>
  </dialog>
}

const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const SPEEDS = [1, 1.5, 2]
let playing = null

export function WhatsAppAudio({ url, onError }) {
  const audioRef = useRef(null), resumeRef = useRef(null)
  const [active, setActive] = useState(false), [time, setTime] = useState(0), [duration, setDuration] = useState(0), [speed, setSpeed] = useState(1)
  useEffect(() => {
    const audio = audioRef.current
    return () => { audio?.pause(); if (playing === audio) playing = null }
  }, [])
  // Um áudio por vez, como no WhatsApp.
  function toggle() {
    const audio = audioRef.current
    if (!audio.paused) { audio.pause(); return }
    if (playing && playing !== audio) playing.pause()
    playing = audio
    audio.playbackRate = speed
    audio.play().catch(() => setActive(false))
  }
  function changeSpeed() {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]
    setSpeed(next); audioRef.current.playbackRate = next
  }
  function readDuration(event) {
    const audio = event.currentTarget
    if (Number.isFinite(audio.duration)) setDuration(audio.duration)
    // Áudio gravado no navegador vem sem duração: ir ao fim faz o navegador descobri-la.
    else if (resumeRef.current == null) { resumeRef.current = audio.currentTime; audio.currentTime = 1e7 }
    if (resumeRef.current != null && Number.isFinite(audio.duration)) { audio.currentTime = resumeRef.current; resumeRef.current = null }
  }
  return <span className="wa-audio">
    <audio ref={audioRef} src={url} preload="metadata" onLoadedMetadata={readDuration} onDurationChange={readDuration} onError={onError}
      onPlay={() => setActive(true)} onPause={() => setActive(false)} onTimeUpdate={event => { if (resumeRef.current == null) setTime(event.currentTarget.currentTime) }} onEnded={event => { event.currentTarget.currentTime = 0; setTime(0) }}/>
    <button type="button" className="wa-audio-play" onClick={toggle} aria-label={active ? 'Pausar áudio' : 'Ouvir áudio'}><WaIcon name={active ? 'pause' : 'play'}/></button>
    <input type="range" min="0" max={duration || 1} step="0.1" value={Math.min(time, duration || 1)} disabled={!duration} aria-label="Posição do áudio" aria-valuetext={`${clock(time)} de ${clock(duration)}`} style={{ '--wa-played':`${duration ? time / duration * 100 : 0}%` }} onChange={event => { audioRef.current.currentTime = Number(event.target.value); setTime(Number(event.target.value)) }}/>
    <span className="wa-audio-time">{clock(active || time ? time : duration)}</span>
    <button type="button" className="wa-audio-speed" onClick={changeSpeed} aria-label={`Velocidade ${String(speed).replace('.', ',')} vezes`}>{String(speed).replace('.', ',')}x</button>
  </span>
}
