/**
 * V6-08 — the in-app "Save as PNG" path for the weekly recap.
 *
 * Why a blob anchor rather than a native save dialog: the app ships no
 * filesystem or dialog Tauri plugin (`src-tauri/capabilities/default.json`
 * grants only core, updater and notification permissions), and the recap is
 * generated entirely in the webview from entries the backend already returned.
 * So the export is drawn on a `<canvas>` and handed to the browser through an
 * object URL on a hidden anchor with a `download` filename — no network, no new
 * dependency, no new IPC surface.
 *
 * When the webview refuses the anchor download (some WebKitGTK/WebView2
 * configurations do not wire a download handler), the caller reveals the drawn
 * canvas with a save-it-yourself message instead of failing silently. That
 * fallback is what keeps the button from being a dead control.
 */
import type { ListeningRecap } from './historyInsights';

export interface RecapPalette {
  background: string;
  foreground: string;
  muted: string;
  accent: string;
  border: string;
}

export interface RecapImageText {
  title: string;
  range: string;
  playsLabel: string;
  playsValue: string;
  timeLabel: string;
  timeValue: string;
  artistsLabel: string;
  artistsValue: string;
  topArtists: string;
  topTracks: string;
  clock: string;
  footer: string;
  empty: string;
}

/** Theme colours as painted, falling back to the Studio dark values. */
export function readRecapPalette(root: HTMLElement = document.documentElement): RecapPalette {
  const read = (name: string, fallback: string): string => {
    let value = '';
    try {
      value = getComputedStyle(root).getPropertyValue(name).trim();
    } catch {
      value = '';
    }
    return value === '' ? fallback : value;
  };
  return {
    background: read('--bg-base', '#0a0c0b'),
    foreground: read('--fg', '#e8ece9'),
    muted: read('--fg-muted', '#939e97'),
    accent: read('--accent', '#44d18a'),
    border: read('--border', '#252b28')
  };
}

export const RECAP_WIDTH = 1080;
export const RECAP_HEIGHT = 1350;

/** `presencejam-week-YYYY-MM-DD.png`, dated by the week's Monday (local). */
export function recapImageFilename(weekStartMs: number): string {
  const date = new Date(weekStartMs);
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `presencejam-week-${date.getFullYear()}-${month}-${day}.png`;
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}…`;
}

/**
 * Draw the recap onto `canvas` (sized by the caller to {@link RECAP_WIDTH} ×
 * {@link RECAP_HEIGHT}). Returns `false` when the canvas has no 2D context, so
 * the caller can report the failure instead of offering a blank image.
 */
export function drawRecapImage(
  canvas: HTMLCanvasElement,
  recap: ListeningRecap,
  text: RecapImageText,
  palette: RecapPalette
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const width = canvas.width;
  const height = canvas.height;
  const pad = Math.round(width * 0.075);
  const inner = width - pad * 2;

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  const family = '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
  const font = (size: number, weight: number) => `${weight} ${size}px ${family}`;

  // Header
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = palette.foreground;
  ctx.font = font(60, 700);
  ctx.fillText(fitText(ctx, text.title, inner), pad, pad + 60);

  ctx.fillStyle = palette.muted;
  ctx.font = font(28, 400);
  ctx.fillText(fitText(ctx, text.range, inner), pad, pad + 108);

  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, pad + 150);
  ctx.lineTo(width - pad, pad + 150);
  ctx.stroke();

  // Stat row: three columns.
  const statTop = pad + 220;
  const columns = [
    { label: text.playsLabel, value: text.playsValue },
    { label: text.timeLabel, value: text.timeValue },
    { label: text.artistsLabel, value: text.artistsValue }
  ];
  const columnWidth = inner / 3;
  columns.forEach((column, index) => {
    const x = pad + columnWidth * index;
    ctx.fillStyle = palette.muted;
    ctx.font = font(24, 600);
    ctx.fillText(fitText(ctx, column.label, columnWidth - 20), x, statTop);
    ctx.fillStyle = palette.foreground;
    ctx.font = font(54, 700);
    ctx.fillText(fitText(ctx, column.value, columnWidth - 20), x, statTop + 66);
  });

  const section = (headingY: number, heading: string): number => {
    ctx.fillStyle = palette.accent;
    ctx.font = font(24, 700);
    ctx.fillText(heading.toUpperCase(), pad, headingY);
    return headingY + 46;
  };

  // Top artists
  let y = section(statTop + 180, text.topArtists);
  ctx.font = font(32, 500);
  if (recap.topArtists.length === 0) {
    ctx.fillStyle = palette.muted;
    ctx.fillText(text.empty, pad, y);
    y += 44;
  } else {
    for (const artist of recap.topArtists) {
      ctx.fillStyle = palette.foreground;
      ctx.fillText(fitText(ctx, artist.name, inner - 120), pad, y);
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'right';
      ctx.fillText(`${artist.count}`, width - pad, y);
      ctx.textAlign = 'left';
      y += 44;
    }
  }

  // Top tracks
  y = section(y + 40, text.topTracks);
  ctx.font = font(30, 500);
  if (recap.topTracks.length === 0) {
    ctx.fillStyle = palette.muted;
    ctx.fillText(text.empty, pad, y);
  } else {
    for (const track of recap.topTracks) {
      ctx.fillStyle = palette.foreground;
      const line = track.artist ? `${track.title} — ${track.artist}` : track.title;
      ctx.fillText(fitText(ctx, line, inner - 120), pad, y);
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'right';
      ctx.fillText(`${track.count}`, width - pad, y);
      ctx.textAlign = 'left';
      y += 42;
    }
  }

  // Listening clock: 24 bars on a shared baseline.
  const clockTop = y + 40;
  const clockHeading = section(clockTop, text.clock);
  const baseline = height - pad - 60;
  const barWidth = (inner - 23 * 6) / 24;
  const maxHeight = Math.max(40, baseline - clockHeading - 30);
  const peak = Math.max(1, ...recap.hours);
  recap.hours.forEach((count, hour) => {
    const barHeight = count === 0 ? 2 : Math.max(4, (count / peak) * maxHeight);
    const x = pad + hour * (barWidth + 6);
    ctx.fillStyle = count === 0 ? palette.border : palette.accent;
    ctx.fillRect(x, baseline - barHeight, barWidth, barHeight);
  });
  ctx.fillStyle = palette.muted;
  ctx.font = font(20, 500);
  ctx.fillText('00', pad, baseline + 28);
  ctx.textAlign = 'right';
  ctx.fillText('23', width - pad, baseline + 28);
  ctx.textAlign = 'center';
  ctx.fillText('12', pad + inner / 2, baseline + 28);
  ctx.textAlign = 'left';

  // Footer
  ctx.fillStyle = palette.muted;
  ctx.font = font(22, 400);
  ctx.fillText(text.footer, pad, height - 24);

  return true;
}
