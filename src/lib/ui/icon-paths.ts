/**
 * One monoline icon family (DESIGN.md §Components).
 * Every glyph is a 24×24 stroke path rendered with `currentColor`.
 * No emoji, no external sprites.
 */
export const ICON_PATHS = {
  now: ['M3 12h4l2.5-7 4.5 14 2.5-7H21'],
  history: [
    'M3 12a9 9 0 1 0 3-6.7L3 8',
    'M3 3v5h5',
    'M12 7v5l3 2'
  ],
  stats: ['M4 20V10', 'M10 20V4', 'M16 20v-6', 'M22 20H2'],
  settings: ['M4 6h16', 'M4 12h16', 'M4 18h16', 'M8 4v4', 'M16 10v4', 'M10 16v4'],
  logs: ['M6 4h9l4 4v12H6z', 'M15 4v4h4', 'M9 12h6', 'M9 16h6'],
  diagnostics: ['M4 13h4l2-5 4 10 2-5h4'],
  about: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 11v5', 'M12 7.5h.01'],
  play: ['M7 4l12 8-12 8z'],
  pause: ['M8 5v14', 'M16 5v14'],
  refresh: [
    'M20 11a8 8 0 0 0-14.9-3',
    'M4 4v4h4',
    'M4 13a8 8 0 0 0 14.9 3',
    'M20 20v-4h-4'
  ],
  check: ['M5 12l4.5 4.5L19 7'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  'chevron-down': ['M6 9l6 6 6-6'],
  'chevron-right': ['M9 6l6 6-6 6'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  warning: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17h.01'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 11v5', 'M12 8h.01'],
  error: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M9 9l6 6', 'M15 9l-6 6'],
  lock: ['M6 11h12v9H6z', 'M9 11V8a3 3 0 0 1 6 0v3'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 13v6H5V6h6'],
  sun: [
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
    'M12 2v2',
    'M12 20v2',
    'M4.9 4.9l1.4 1.4',
    'M17.7 17.7l1.4 1.4',
    'M2 12h2',
    'M20 12h2',
    'M4.9 19.1l1.4-1.4',
    'M17.7 6.3l1.4-1.4'
  ],
  moon: ['M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z'],
  search: ['M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13', 'M15.5 15.5L20 20'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6', 'M14 11v6'],
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M14 6l4 4'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  snooze: ['M6 17h12l-1.5-2V9a4.5 4.5 0 0 0-9 0v6z', 'M10 20h4'],
  spotify: [
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
    'M8 10c3-1 5.5-.7 8 .8',
    'M8.5 13c2.5-.8 4.6-.5 6.7.7',
    'M9 15.7c2-.6 3.6-.4 5.2.4'
  ],
  teams: ['M4 5h8v4H4z', 'M6 9v10h4V9', 'M13 10h6v8h-6z', 'M16 10V7'],
  music: [
    'M9 18V6l10-2v12',
    'M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
    'M19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0'
  ],
  link: [
    'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5',
    'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5'
  ],
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
  eye: [
    'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z',
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6'
  ],
  'eye-off': [
    'M4 4l16 16',
    'M9 5.2A11 11 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.8',
    'M6.2 7.2A17 17 0 0 0 2 18s3.5 6 10 6a11 11 0 0 0 5-1.2'
  ],
  logout: ['M10 4H5v16h5', 'M14 8l4 4-4 4', 'M18 12H9'],
  'arrow-up': ['M12 19V5', 'M6 11l6-6 6 6'],
  'arrow-down': ['M12 5v14', 'M6 13l6 6 6-6'],
  download: ['M12 4v10', 'M7 9l5 5 5-5', 'M5 20h14']
} as const;

export type IconName = keyof typeof ICON_PATHS;
