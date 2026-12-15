/**
 * Local PNG export for the Wrapped recap (V6-12).
 *
 * The poster is drawn entirely on a `<canvas>` in the webview: no network, no
 * new dependency, no backend command. Colours are read from the live CSS
 * tokens by the caller, so the exported image matches the theme the user is
 * looking at instead of a hard-coded palette.
 *
 * `drawWrappedPoster` is kept separate from the component so the layout can be
 * exercised against a recording 2D context in jsdom, where a real canvas is
 * not available.
 */

/** The poster's own geometry, in canvas pixels. */
export interface PosterLayout {
  width: number;
  height: number;
}

/** The shipped poster size (a portrait card sized for a 1080-wide view). */
export const POSTER_LAYOUT: PosterLayout = { width: 1080, height: 1350 };

/** One label/value row of the poster. */
export interface PosterRow {
  label: string;
  value: string;
}

/** Everything the poster prints. All strings are already localized. */
export interface PosterData {
  /** Small uppercase line above the title. */
  kicker: string;
  /** Poster headline. */
  title: string;
  /** Range the recap covers (e.g. "Last 30 days"). */
  subtitle: string;
  /** Highlight rows, printed top to bottom. */
  rows: PosterRow[];
  /** Closing line. */
  footer: string;
}

/** Colours the caller resolves from the app's tokens. */
export interface PosterPalette {
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
}

/** Just the 2D-context surface the poster touches (keeps tests simple). */
export interface PosterContext {
  fillStyle: string;
  font: string;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): TextMetrics;
}

/** The font stack used for the poster (system faces only, no webfont). */
const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/**
 * Split `text` into lines that fit `maxWidth`, up to `maxLines` lines. An
 * over-long last line is truncated with an ellipsis so the poster never spills
 * outside its frame. Wrapping never throws when `measureText` is a stub that
 * returns zero width.
 */
export function wrapLines(
  ctx: PosterContext,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter((word) => word !== '');
  if (words.length === 0 || maxLines <= 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (current !== '' && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = word;
      if (lines.length === maxLines) break;
    } else {
      current = candidate;
    }
  }
  if (lines.length < maxLines && current !== '') lines.push(current);
  else if (current !== '' && lines.length > 0) {
    // The text did not fit: trim the final line and mark the ellipsis.
    let last = lines[lines.length - 1];
    while (last !== '' && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.replace(/\s*\S+$/, '');
    }
    lines[lines.length - 1] = `${last}…`;
  }
  return lines.slice(0, maxLines);
}

/**
 * Draw the recap poster onto `ctx`.
 *
 * Layout is fixed (no measurement of the surface beyond text widths), so a
 * truncated or unusually long artist name wraps rather than shifting every
 * following row off the card.
 */
export function drawWrappedPoster(
  ctx: PosterContext,
  data: PosterData,
  palette: PosterPalette,
  layout: PosterLayout = POSTER_LAYOUT
): void {
  const { width, height } = layout;
  const pad = Math.round(width * 0.083);
  const contentWidth = width - pad * 2;

  ctx.textBaseline = 'top';
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  // Accent spine down the left edge, the one piece of colour on the card.
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, 10, height);

  let y = pad;

  ctx.fillStyle = palette.muted;
  ctx.font = `600 26px ${FONT_STACK}`;
  for (const line of wrapLines(ctx, data.kicker.toUpperCase(), contentWidth, 1)) {
    ctx.fillText(line, pad, y);
    y += 38;
  }

  y += 18;
  ctx.fillStyle = palette.text;
  ctx.font = `700 76px ${FONT_STACK}`;
  const titleLines = wrapLines(ctx, data.title, contentWidth, 2);
  for (const line of titleLines) {
    ctx.fillText(line, pad, y);
    y += 88;
  }

  y += 10;
  ctx.fillStyle = palette.muted;
  ctx.font = `400 34px ${FONT_STACK}`;
  for (const line of wrapLines(ctx, data.subtitle, contentWidth, 2)) {
    ctx.fillText(line, pad, y);
    y += 46;
  }

  y += 54;
  for (const row of data.rows) {
    ctx.fillStyle = palette.muted;
    ctx.font = `600 26px ${FONT_STACK}`;
    ctx.fillText(row.label.toUpperCase(), pad, y);
    y += 36;

    ctx.fillStyle = palette.text;
    ctx.font = `600 52px ${FONT_STACK}`;
    for (const line of wrapLines(ctx, row.value, contentWidth, 2)) {
      ctx.fillText(line, pad, y);
      y += 58;
    }

    y += 16;
    ctx.fillStyle = palette.surface;
    ctx.fillRect(pad, y, contentWidth, 2);
    y += 46;
  }

  ctx.fillStyle = palette.muted;
  ctx.font = `400 26px ${FONT_STACK}`;
  ctx.fillText(data.footer, pad, height - pad - 26);
}

/** A filesystem-safe poster file name for `date` (`YYYY-MM-DD`). */
export function posterFileName(date: string): string {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : 'recap';
  return `presencejam-wrapped-${safe}.png`;
}
