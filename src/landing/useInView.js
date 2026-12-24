import { useEffect, useRef, useState } from 'react'

// Marca quando o elemento aparece na tela. Com `once`, a animação toca uma única vez.
export function useInView({ threshold = 0.35, once = true } = {}) {
  const ref = useRef(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    if (!ref.current) return undefined
    if (typeof IntersectionObserver === 'undefined') { setInView(true); return undefined }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setInView(true); if (once) observer.disconnect() } else if (!once) setInView(false)
    }, { threshold })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [threshold, once])
  return [ref, inView]
}
