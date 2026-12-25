const PATHS = {
  back:'M15 5l-7 7 7 7', plus:'M12 5v14M5 12h14', close:'M6 6l12 12M18 6L6 18', check:'M5 12.5l4.5 4.5L19 7.5',
  history:'M4 6h16M4 12h16M4 18h10', expand:'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7', shrink:'M20 10h-6V4M14 10l6-6M4 14h6v6M10 14l-6 6',
  send:'M12 19V5M6 11l6-6 6 6', chat:'M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.6A7.5 7.5 0 1 1 20 11.5z', pencil:'M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z',
  copy:'M9 9h10v11H9zM5 15V4h10', share:'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7', more:'M5 12h.01M12 12h.01M19 12h.01',
  up:'M7 11v9H4v-9zM7 11l4-7c1.5 0 2.5 1 2.2 2.5L12.5 10H19a1.8 1.8 0 0 1 1.8 2.2l-1.3 6A2.3 2.3 0 0 1 17.200 20H7',
  down:'M7 13V4H4v9zM7 13l4 7c1.5 0 2.500-1 2.200-2.500L12.500 14H19a1.800 1.800 0 0 0 1.800-2.200l-1.300-6A2.300 2.300 0 0 0 17.200 4H7',
}

export function ChatIcon({ name }) {
  return <svg className="iris-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.75} strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>
}
