const paths = {
  arrow: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  out: '<path d="M6 18 18 6H7m11 0v11"/>',
  back: '<path d="M20 12H4m7 7-7-7 7-7"/>',
  play: '<path d="M7 4.9a1 1 0 0 1 1.5-.9l12 7.1a1 1 0 0 1 0 1.8l-12 7.1a1 1 0 0 1-1.5-.9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>',
  moon: '<path d="M20.7 14.2A9 9 0 0 1 9.8 3.3a9 9 0 1 0 10.9 10.9Z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.5 12h19"/>',
  menu: '<path d="M3 7h18M3 17h18"/>',
  close: '<path d="m6 6 12 12m0-12L6 18"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2.5"/><path d="M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  expand: '<path d="M3.5 9V3.5H9M15 3.5h5.5V9m0 6v5.5H15m-6 0H3.5V15"/>',
  home: '<path d="M3 10.5 12 3l9 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-5v-7h-5v7h-5A1.5 1.5 0 0 1 3 19.5z"/>',
  user: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/>',
  card: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M2 9h20M6 15h4"/>',
  coins: '<ellipse cx="9" cy="6.5" rx="6.5" ry="3.5"/><path d="M2.5 6.5V15c0 2 3 3.5 6.5 3.5m-6.5-8C2.5 12.4 5.5 14 9 14m6.5-7.5v2"/><circle cx="16.5" cy="16" r="5"/>',
  panel: '<rect x="3" y="3" width="7" height="10" rx="1.5"/><rect x="14" y="3" width="7" height="6" rx="1.5"/><rect x="3" y="17" width="7" height="4" rx="1.5"/><rect x="14" y="13" width="7" height="8" rx="1.5"/>',
  code: '<path d="m7 7-5 5 5 5m10 0 5-5-5-5M14 3l-4 18"/>',
  terminal: '<path d="m4 6 6 6-6 6m8 0h8"/>',
  github: '<path fill="currentColor" stroke="none" d="M12 .7a11.6 11.6 0 0 0-3.67 22.61c.58.1.79-.25.79-.56v-2.2c-3.23.7-3.91-1.37-3.91-1.37-.53-1.34-1.29-1.7-1.29-1.7-1.06-.73.08-.71.08-.71 1.17.08 1.78 1.19 1.78 1.19 1.04 1.77 2.72 1.26 3.39.96.1-.75.41-1.26.74-1.55-2.58-.29-5.29-1.29-5.29-5.74 0-1.27.45-2.3 1.19-3.11-.12-.29-.52-1.47.11-3.07 0 0 .97-.31 3.19 1.19a11.1 11.1 0 0 1 5.8 0c2.22-1.5 3.19-1.19 3.19-1.19.63 1.6.23 2.78.11 3.07a4.5 4.5 0 0 1 1.19 3.11c0 4.46-2.72 5.44-5.31 5.73.42.36.79 1.07.79 2.16v3.23c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z"/>',
}

export const icon = name => `<svg class="icon icon-${name}" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">${paths[name]}</svg>`

const marks = [
  ['TanStack Start','<path d="M6 25.5h20M8 25.5c4-4 12-4 16 0M16 22c3-5 3-8 1-13M17 10Q11 1 6 10l8-1q-8 1-7 8l9-6q-1 7 5 7l-3-7 9 3q-1-6-8-6 4-3 7-1-3-6-9 3Z"/>'],
  ['React','<circle cx="16" cy="16" r="2.8" fill="currentColor" stroke="none"/><ellipse cx="16" cy="16" rx="15" ry="5.6"/><ellipse cx="16" cy="16" rx="15" ry="5.6" transform="rotate(60 16 16)"/><ellipse cx="16" cy="16" rx="15" ry="5.6" transform="rotate(120 16 16)"/>'],
  ['TypeScript','<rect fill="currentColor" x="2" y="2" width="28" height="28" rx="4" stroke="none"/><text x="6.5" y="25.4" font-family="Arial,sans-serif" font-weight="bold" font-size="16" letter-spacing="-.8" fill="var(--paper)" stroke="none">TS</text>'],
  ['Better Auth','<path fill="currentColor" stroke="none" d="M1 6h10v20H1zM11 12h10V6h10v20H21v-7H11z"/>'],
  ['Drizzle','<path stroke-width="4.6" d="m3 18 5-9m3 15 5-9m1 1 5-9m2 16 5-9"/>'],
  ['Cloudflare','<path fill="currentColor" stroke="none" d="M1 22v-2q.5-4 5-4-.9-2 1-3.2 1.5-1 3 .5A8 8 0 0 1 26 16l-1.5 2H12l9 1.1L23 21l-.6 1zm23 0 .5-2 1.8-1.2-1.3-.5 1.7-2.5a5.5 5.5 0 0 1 4.5 6.2Z"/>'],
]
export const stack = marks.map(([name, art])=>`<li><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${art}</svg>${name}</li>`).join('')
