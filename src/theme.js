const palettes = {
  dark: {
    bg:'#04231A',
    surface:'#073B2C',
    card:'#0F5A45',
    cardHover:'#17694F',
    border:'#3E8A6C',
    borderBright:'#70B896',
    accent:'#3E8A6C',
    accentLight:'#8BD2B0',
    green:'#3FB585',
    result:'#C5F24A',
    red:'#E0733F',
    yellow:'#B38D1C',
    purple:'#A97BD0',
    cyan:'#5C8EE6',
    text:'#F3F5EE',
    textSub:'#CDE3D5',
    textDim:'#9CC2AE',
    glass:'rgba(243,245,238,0.08)',
  },
  light: {
    bg:'#F3F5EE',
    surface:'#E8EDE3',
    card:'#F3F5EE',
    cardHover:'#E0E8DC',
    border:'#B7C6B9',
    borderBright:'#8AA992',
    accent:'#0F5A45',
    accentLight:'#0F5A45',
    green:'#1E8A63',
    result:'#C5F24A',
    red:'#D0683A',
    yellow:'#B08A14',
    purple:'#8A4FA8',
    cyan:'#2F6FD0',
    text:'#073B2C',
    textSub:'#315C4B',
    textDim:'#5C806D',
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
