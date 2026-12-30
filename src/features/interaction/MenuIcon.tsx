const paths = {
  wand: 'M10 3l2.3 6.7L19 12l-6.7 2.3L10 21l-2.3-6.7L1 12l6.7-2.3z M19 2v6m-3-3h6',
  watch: 'M2 12Q12-3 22 12Q12 27 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4',
  edit: 'M4 16L17 3l4 4L8 20l-5 1z M14 6l4 4',
  reset: 'M4 10a8 8 0 1 1 1 7 M4 4v6h6',
  copy: 'M9 9h12v12H9z M5 15H3V3h12v2',
  check: 'M4 12l5 5L20 6',
  close: 'M5 5l14 14M19 5L5 19',
  compress: 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
  cut: 'M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 8l13 12M8 16L21 4',
  send: 'M3 10l18-7-7 18-3-8z M11 13L21 3',
  volume: 'M3 9h4l5-5v16l-5-5H3z M16 8q4 4 0 8 M19 5q6 7 0 14',
  mute: 'M3 9h4l5-5v16l-5-5H3z M16 9l6 6m0-6-6 6',
  stop: 'M5 5h14v14H5z',
  bag: 'M4 8h16l1 13H3z M8 10V6a4 4 0 0 1 8 0v4',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  play: 'M6 4l13 8-13 8z',
  pause: 'M8 5v14M16 5v14',
  prev: 'M5 5v14M19 5L8 12l11 7z',
  next: 'M19 5v14M5 5l11 7-11 7z',
  chat: 'M4 4h16v12H10l-6 4z M8 9h8 M8 12h5',
  talk: 'M4 10v4m4-8v12m4-15v18m4-14v10m4-7v4',
  snip: 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5M8 12h8m-4-4v8',
  alarm: 'M20 13a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M12 9v4l3 2 M3 6l4-4m10 0 4 4',
  pose: 'M14 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M4 7l8 3 8-3m-8 3v4l-5 7m5-7 5 7',
  music: 'M9 17V6l11-3v12m-11 2a3 3 0 1 1-6 0 3 3 0 1 1 6 0m11-2a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hub: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zm6 10h4v4h-4z',
  hide: 'M3 3l18 18M9.5 5.3Q11 5 12 5c6 0 10 7 10 7s-1 2-3.2 4M6 6.8C3.4 8.8 2 12 2 12s4 7 10 7q2.6 0 4.8-1.3M10 10a3 3 0 0 0 4 4',
};

export function MenuIcon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="inline-block shrink-0 align-middle" stroke="currentColor"
    strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}
