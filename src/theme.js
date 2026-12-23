const palettes = {
  dark: {
    bg:'#04231A', surface:'#072E22', card:'#0C3A2C', cardHover:'#134636',
    border:'#134636', borderBright:'#3E8A6C', accent:'#A6CDB6', accentLight:'#BAD8C6',
    onAction:'#073B2C', green:'#7EDB98', result:'#D4F572', red:'#F07070', yellow:'#E8A23A',
    purple:'#A97BD0', cyan:'#BAD8C6', text:'#EEF3EC', textSub:'#9FB3A8', textDim:'#7A8E84',
    action:'#A6CDB6', link:'#BAD8C6', focus:'#BAD8C6', highlight:'#D4F572',
    glass:'rgba(243,245,238,0.08)',
  },
  light: {
    bg:'#F3F5EE', surface:'#FFFFFF', card:'#FFFFFF', cardHover:'#E8EDE3',
    border:'#D8E0D4', borderBright:'#A6CDB6', accent:'#0F5A45', accentLight:'#0B4A39',
    onAction:'#FFFFFF', green:'#1F7A3E', result:'#4A6A00', red:'#C53B3B', yellow:'#A8610F',
    purple:'#8A4FA8', cyan:'#0F5A45', text:'#073B2C', textSub:'#5B6B63', textDim:'#7A8E84',
    action:'#0F5A45', link:'#0B4A39', focus:'#A6CDB6', highlight:'#4A6A00',
    glass:'rgba(232,237,227,0.78)',
  },
}

function createBase(colors) {
  return {
    card: { background:colors.card, border:`1px solid ${colors.border}`, borderRadius:16, padding:24 },
    label: { fontSize:11, fontWeight:700, color:colors.textSub, letterSpacing:'0.1em', textTransform:'uppercase', marginBottom:6, display:'block' },
    input: { width:'100%', background:colors.surface, border:`1px solid ${colors.border}`, borderRadius:10, padding:'9px 13px', color:colors.text, fontSize:14, outline:'none', fontFamily:'inherit', boxSizing:'border-box', transition:'border-color 0.2s, background 0.2s, color 0.2s' },
  }
}

export const C = { ...palettes.dark }
export const base = createBase(C)

export function getStoredTheme() {
  if (typeof window === 'undefined') return 'dark'
  return window.localStorage.getItem('surgimetrics_theme') || window.localStorage.getItem('surgiflow_theme') || 'dark'
}

export function applyTheme(mode = 'dark') {
  const next = palettes[mode] || palettes.dark
  Object.assign(C, next)
  Object.assign(base, createBase(next))

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = mode
    document.documentElement.style.colorScheme = mode === 'light' ? 'light' : 'dark'
    document.body.style.background = next.bg
    document.body.style.color = next.text
  }

  if (typeof window !== 'undefined') {
    window.localStorage.setItem('surgimetrics_theme', mode)
    window.localStorage.removeItem('surgiflow_theme')
  }
}

if (typeof window !== 'undefined') {
  applyTheme(getStoredTheme())
}
