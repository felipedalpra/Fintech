const BASE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

const BRAND_ICONS = {
  dashboard:'icone-hoje.svg',
  procedures:'icone-cirurgias.svg',
  surgery:'icone-cirurgias.svg',
  consultations:'icone-agenda.svg',
  calendar:'icone-agenda.svg',
  finance:'icone-financeiro.svg',
  taxes:'icone-dre.svg',
  goals:'icone-metas.svg',
  reports:'icone-dre.svg',
  patients:'icone-pacientes.svg',
  clinico:'icone-prontuario.svg',
  chat:'icone-whatsapp.svg',
  tasks:'icone-tarefas.svg',
  settings:'icone-configuracoes.svg',
  billing:'icone-acesso-restrito.svg',
  funnel:'icone-relacionamento.svg',
  automacoes:'icone-alertas.svg',
}

export function NavIcon({ name, size = 14, style }) {
  if (BRAND_ICONS[name]) {
    return <img className="brand-nav-icon" src={`/assets/brand/icones/${BRAND_ICONS[name]}`} width={size} height={size} style={{ display:'block', flexShrink:0, objectFit:'contain', ...style }} alt="" aria-hidden="true" />
  }
  const props = { ...BASE, width: size, height: size, viewBox: '0 0 24 24', style: { display: 'block', flexShrink: 0, ...style }, 'aria-hidden': 'true' }

  switch (name) {
    case 'dashboard': return (
      <svg {...props}>
        <rect x="3" y="3" width="7" height="9" rx="1.5"/>
        <rect x="14" y="3" width="7" height="5" rx="1.5"/>
        <rect x="14" y="12" width="7" height="9" rx="1.5"/>
        <rect x="3" y="16" width="7" height="5" rx="1.5"/>
      </svg>
    )
    case 'procedures': return (
      <svg {...props}>
        <rect x="9" y="2" width="6" height="4" rx="1"/>
        <path d="M16 3.5H18a2 2 0 0 1 2 2V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2h2"/>
        <path d="M9 13h6"/>
        <path d="M12 10v6"/>
      </svg>
    )
    case 'surgery': return (
      <svg {...props}>
        <circle cx="6" cy="6" r="3"/>
        <circle cx="6" cy="18" r="3"/>
        <path d="m20 4-8.12 11.88"/>
        <path d="m14.47 14.48 5.53 5.52"/>
        <path d="m8.12 8.12 3.88 3.88"/>
      </svg>
    )
    case 'consultations': return (
      <svg {...props}>
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
      </svg>
    )
    case 'calendar': return (
      <svg {...props}>
        <rect x="3" y="4" width="18" height="18" rx="2"/>
        <path d="M16 2v4"/>
        <path d="M8 2v4"/>
        <path d="M3 10h18"/>
        <circle cx="8" cy="15" r="1" fill="currentColor" stroke="none"/>
        <circle cx="12" cy="15" r="1" fill="currentColor" stroke="none"/>
        <circle cx="16" cy="15" r="1" fill="currentColor" stroke="none"/>
        <circle cx="8" cy="19" r="1" fill="currentColor" stroke="none"/>
        <circle cx="12" cy="19" r="1" fill="currentColor" stroke="none"/>
      </svg>
    )
    case 'products': return (
      <svg {...props}>
        <path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/>
        <path d="M12 22V12"/>
        <path d="m3.3 7 8.7 5 8.7-5"/>
        <path d="m7.5 4.27 9 5.15"/>
      </svg>
    )
    case 'finance': return (
      <svg {...props}>
        <polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/>
        <polyline points="16 7 22 7 22 13"/>
      </svg>
    )
    case 'taxes': return (
      <svg {...props}>
        <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/>
        <path d="M14 2v4a2 2 0 0 0 2 2h4"/>
        <path d="m9 15 6-6"/>
        <circle cx="9.5" cy="10.5" r="1.5"/>
        <circle cx="14.5" cy="15.5" r="1.5"/>
      </svg>
    )
    case 'goals': return (
      <svg {...props}>
        <circle cx="12" cy="12" r="10"/>
        <circle cx="12" cy="12" r="6"/>
        <circle cx="12" cy="12" r="2"/>
      </svg>
    )
    case 'recurrences': return (
      <svg {...props}>
        <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
        <path d="M3 3v5h5"/>
      </svg>
    )
    case 'reports': return (
      <svg {...props}>
        <line x1="18" x2="18" y1="20" y2="10"/>
        <line x1="12" x2="12" y1="20" y2="4"/>
        <line x1="6" x2="6" y1="20" y2="14"/>
        <path d="M2 20h20"/>
      </svg>
    )
    case 'ai': return (
      <svg {...props}>
        <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3z"/>
        <path d="M5 3v4"/>
        <path d="M19 17v4"/>
        <path d="M3 5h4"/>
        <path d="M17 19h4"/>
      </svg>
    )
    case 'billing': return (
      <svg {...props}>
        <rect x="2" y="5" width="20" height="14" rx="2"/>
        <line x1="2" x2="22" y1="10" y2="10"/>
        <path d="M6 15h2"/>
        <path d="M10 15h4"/>
      </svg>
    )
    case 'patients': return (
      <svg {...props}>
        <circle cx="12" cy="8" r="4"/>
        <path d="M4 20c0-4 3.58-7 8-7s8 3 8 7"/>
      </svg>
    )
    case 'funnel': return (
      <svg {...props}>
        <path d="M3 4h18l-7 8v7l-4 2v-9z"/>
      </svg>
    )
    case 'clinico': return (
      <svg {...props}>
        <rect x="5" y="3" width="14" height="18" rx="2"/>
        <path d="M9 3h6v3H9z"/>
        <path d="M12 10v6"/>
        <path d="M9 13h6"/>
      </svg>
    )
    case 'automacoes': return (
      <svg {...props}>
        <path d="M13 2 4 14h7l-1 8 9-12h-7z"/>
      </svg>
    )
    case 'chat': return (
      <svg {...props} fill="currentColor" stroke="none">
        <path d="M12.04 2a9.84 9.84 0 0 0-8.4 14.96L2 22l5.2-1.61A9.93 9.93 0 1 0 12.04 2Zm0 17.92a8 8 0 0 1-4.08-1.12l-.29-.17-3.09.96 1-3-.19-.31a7.94 7.94 0 1 1 6.65 3.64Zm4.36-5.94c-.24-.12-1.41-.7-1.63-.77-.22-.08-.38-.12-.54.12-.16.24-.62.77-.76.93-.14.16-.28.18-.52.06-.24-.12-1.01-.37-1.92-1.19-.71-.63-1.19-1.42-1.33-1.66-.14-.24-.02-.37.1-.49.11-.11.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.54-1.3-.74-1.78-.2-.47-.4-.41-.54-.42h-.46c-.16 0-.42.06-.64.3-.22.24-.84.82-.84 2s.86 2.32.98 2.48c.12.16 1.69 2.58 4.1 3.62.57.25 1.02.4 1.37.51.58.18 1.1.15 1.51.09.46-.07 1.41-.58 1.61-1.14.2-.56.2-1.04.14-1.14-.06-.1-.22-.16-.46-.28Z"/>
      </svg>
    )
    case 'tasks': return (
      <svg {...props}>
        <path d="M9 11l3 3L22 4"/>
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
      </svg>
    )
    case 'settings': return (
      <svg {...props}>
        <line x1="21" x2="14" y1="4" y2="4"/>
        <line x1="10" x2="3" y1="4" y2="4"/>
        <line x1="21" x2="12" y1="12" y2="12"/>
        <line x1="8" x2="3" y1="12" y2="12"/>
        <line x1="21" x2="16" y1="20" y2="20"/>
        <line x1="12" x2="3" y1="20" y2="20"/>
        <circle cx="12" cy="4" r="2"/>
        <circle cx="10" cy="12" r="2"/>
        <circle cx="14" cy="20" r="2"/>
      </svg>
    )
    case 'copy': return (
      <svg {...props}>
        <rect x="9" y="9" width="11" height="11" rx="2" />
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
      </svg>
    )
    case 'share': return (
      <svg {...props}>
        <circle cx="18" cy="5" r="3" />
        <circle cx="6" cy="12" r="3" />
        <circle cx="18" cy="19" r="3" />
        <path d="m8.7 10.5 6.6-3.9M8.7 13.5l6.6 3.9" />
      </svg>
    )
    default: return (
      <svg {...props}>
        <circle cx="12" cy="12" r="5"/>
      </svg>
    )
  }
}
