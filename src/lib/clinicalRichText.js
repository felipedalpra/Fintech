const ALLOWED_TAGS = new Set(['DIV', 'P', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'UL', 'OL', 'LI', 'BLOCKQUOTE'])

export function sanitizeClinicalHtml(value) {
  const source = String(value || '')
  if (typeof document === 'undefined') return source.replace(/[<>]/g, character => character === '<' ? '&lt;' : '&gt;')
  const container = document.createElement('div')
  container.innerHTML = source
  const nodes = [...container.querySelectorAll('*')]
  nodes.reverse().forEach(node => {
    if (!ALLOWED_TAGS.has(node.tagName)) {
      node.replaceWith(document.createTextNode(node.textContent || ''))
      return
    }
    for (const attribute of [...node.attributes]) node.removeAttribute(attribute.name)
  })
  return container.innerHTML
}

export function clinicalHtmlToText(value) {
  if (typeof document === 'undefined') return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  const container = document.createElement('div')
  container.innerHTML = sanitizeClinicalHtml(value)
  return (container.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}
