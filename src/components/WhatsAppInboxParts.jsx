import { useEffect, useState } from 'react'
import { initials } from '../lib/whatsappInboxFormat.js'

const PATHS = {
  search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', filter:'M4 7h16M7 12h10M10 17h4', close:'M6 6l12 12M18 6L6 18', refresh:'M20 5v5h-5M19.500 10A8 8 0 1 0 20 14',
  attach:'M20.500 11.500l-8.900 8.900a6 6 0 0 1-8.500-8.500l9.600-9.600a4 4 0 0 1 5.700 5.700l-9.700 9.700a2 2 0 1 1-2.800-2.800l8.900-8.900',
  smile:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 14s1.500 2 4 2 4-2 4-2M9 9h.01M15 9h.01', bolt:'M13 3L5 13.500h6L10 21l8-10.500h-6z',
  mic:'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3', stop:'M8 8h8v8H8z', send:'M12 19V5M6 11l6-6 6 6',
  document:'M6 3h8l4 4v14H6zM14 3v5h4M9 13h6M9 17h6', back:'M15 5l-7 7 7 7', user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 21a7.500 7.500 0 0 1 15 0', group:'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20a6.500 6.500 0 0 1 13 0M16 4.300a3.500 3.500 0 0 1 0 6.400M18 14a6.500 6.500 0 0 1 3.500 6', plus:'M12 5v14M5 12h14',
  up:'M6 15l6-6 6 6', down:'M6 9l6 6 6-6', check:'M5 12.500l4.500 4.500L19 7.500', checks:'M2 12.500l4.500 4.500L16 7.500M11.500 16l1 1L22 7.500', alert:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.500v5M12 16.200h.01',
  reply:'M10 6L4 12l6 6M4 12h9a7 7 0 0 1 7 7', copy:'M9 9h11v11H9zM5 15H4V4h11v1', trash:'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', play:'M8 5l11 7-11 7z', pause:'M9 5v14M15 5v14', clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.500V12l3 2', external:'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', unread:'M4 5h16v11H9l-5 4zM12 9v3', patient:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 21a7.500 7.500 0 0 1 9-7.300M18 14v7M14.500 17.500h7',
}

export function WaIcon({ name }) {
  return <svg className="wa-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]}/></svg>
}

export function WhatsAppAvatar({ name, photo, icon = 'user', className = '' }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [photo])
  return <span className={`wa-avatar ${className}`} aria-hidden="true">{photo && !failed
    ? <img src={photo} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>
    : initials(name) || <WaIcon name={icon}/>}</span>
}
