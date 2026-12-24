import { useEffect, useRef } from 'react'

const CELL = 56

// Malha da marca que responde ao cursor: as células próximas acendem e pulsos percorrem as linhas.
// Para fora da tela o desenho pausa; com "reduzir movimento" fica só a malha parada.
export function PrecisionGrid() {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!context) return undefined
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const host = canvas.parentElement
    const cells = new Map()
    let width = 0, height = 0, frame = 0, visible = true, last = 0, pulses = []

    const newPulse = () => {
      const horizontal = Math.random() > .4
      const lines = Math.max(1, Math.floor((horizontal ? height : width) / CELL))
      return { horizontal, line:(1 + Math.floor(Math.random() * lines)) * CELL, at:-Math.random() * 700, speed:130 + Math.random() * 130 }
    }
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = host.clientWidth; height = host.clientHeight
      canvas.width = width * ratio; canvas.height = height * ratio
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      pulses = still ? [] : Array.from({ length:width < 700 ? 3 : 7 }, newPulse)
      draw(0)
    }
    const draw = seconds => {
      context.clearRect(0, 0, width, height)
      context.strokeStyle = 'rgba(166,205,182,.085)'
      context.lineWidth = 1
      context.beginPath()
      for (let x = CELL; x < width; x += CELL) { context.moveTo(x + .5, 0); context.lineTo(x + .5, height) }
      for (let y = CELL; y < height; y += CELL) { context.moveTo(0, y + .5); context.lineTo(width, y + .5) }
      context.stroke()
      cells.forEach((cell, key) => {
        cell.life -= seconds * 1.1
        if (cell.life <= 0) { cells.delete(key); return }
        context.fillStyle = `rgba(62,138,108,${cell.life * .34})`
        context.fillRect(cell.x + 1, cell.y + 1, CELL - 1, CELL - 1)
      })
      pulses.forEach((pulse, index) => {
        pulse.at += pulse.speed * seconds
        const limit = pulse.horizontal ? width : height
        if (pulse.at > limit + 160) { pulses[index] = newPulse(); return }
        const tail = pulse.at - 130
        const gradient = pulse.horizontal ? context.createLinearGradient(tail, 0, pulse.at, 0) : context.createLinearGradient(0, tail, 0, pulse.at)
        gradient.addColorStop(0, 'rgba(197,242,74,0)')
        gradient.addColorStop(1, 'rgba(197,242,74,.62)')
        context.fillStyle = gradient
        if (pulse.horizontal) context.fillRect(tail, pulse.line, 130, 1.5)
        else context.fillRect(pulse.line, tail, 1.5, 130)
      })
    }
    const loop = now => {
      frame = 0
      if (!visible || still) return
      draw(Math.min(.05, (now - last) / 1000)); last = now
      frame = requestAnimationFrame(loop)
    }
    const start = () => { if (!frame && !still) { last = performance.now(); frame = requestAnimationFrame(loop) } }
    const light = event => {
      const box = canvas.getBoundingClientRect()
      const column = Math.floor((event.clientX - box.left) / CELL), row = Math.floor((event.clientY - box.top) / CELL)
      ;[[0, 0, 1], [1, 0, .4], [-1, 0, .4], [0, 1, .4], [0, -1, .4]].forEach(([dx, dy, life]) => {
        const key = `${column + dx}:${row + dy}`
        cells.set(key, { x:(column + dx) * CELL, y:(row + dy) * CELL, life:Math.max(life, cells.get(key)?.life || 0) })
      })
    }
    const sizeObserver = new ResizeObserver(resize)
    const viewObserver = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) start() })
    resize(); start()
    sizeObserver.observe(host); viewObserver.observe(host)
    if (!still) host.addEventListener('pointermove', light)
    return () => { cancelAnimationFrame(frame); sizeObserver.disconnect(); viewObserver.disconnect(); host.removeEventListener('pointermove', light) }
  }, [])

  return <canvas ref={canvasRef} className="lp-grid" aria-hidden="true" />
}
