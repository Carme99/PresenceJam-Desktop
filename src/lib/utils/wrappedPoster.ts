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

/** Smallest scale the fit pass will shrink fonts and spacing to. */
const MIN_SCALE = 0.45;

/** Gap reserved between the last row and the footer block. */
const FOOTER_GAP = 24;

/** Footer baseline metrics (fixed, so the closing line stays legible). */
const FOOTER_FONT_SIZE = 26;
const FOOTER_LINE_HEIGHT = 34;
const FOOTER_MAX_LINES = 2;

/**
 * Shorten `text` until it fits `maxWidth` with a trailing ellipsis. Whole
 * trailing words are dropped first; if the remainder is one unbroken token
 * (or empty), characters are dropped one at a time so the painted right edge
 * can never exceed `maxWidth`.
 */
function truncateToWidth(
  ctx: PosterContext,
  text: string,
  maxWidth: number,
  forceEllipsis = false
): string {
  if (!forceEllipsis && ctx.measureText(text).width <= maxWidth) return text;
  // Already carries an ellipsis and fits: never double it.
  if (text.endsWith('…') && ctx.measureText(text).width <= maxWidth) return text;
  let last = text;
  while (last !== '' && ctx.measureText(`${last}…`).width > maxWidth) {
    const trimmed = last.replace(/\s+\S+$/, '');
    if (trimmed !== last) {
      last = trimmed;
    } else {
      const chars = Array.from(last);
      chars.pop();
      last = chars.join('');
    }
  }
  return `${last}…`;
}

/**
 * Break a single unbroken token wider than `maxWidth` into character chunks
 * that each fit on one line. A chunk that still overflows (a single glyph wider
 * than the column) is truncated with an ellipsis.
 */
function splitWordToWidth(ctx: PosterContext, word: string, maxWidth: number): string[] {
  const chunks: string[] = [];
  let chunk = '';
  for (const char of Array.from(word)) {
    const candidate = chunk + char;
    if (chunk !== '' && ctx.measureText(candidate).width > maxWidth) {
      chunks.push(chunk);
      chunk = char;
    } else {
      chunk = candidate;
    }
  }
  if (chunk !== '') chunks.push(chunk);
  return chunks.map((part) => truncateToWidth(ctx, part, maxWidth));
}

/**
 * Split `text` into lines that fit `maxWidth`, up to `maxLines` lines. A word
 * wider than the line is split character-by-character so an unbroken compound
 * name cannot paint past the right edge; an over-long last line (or an
 * over-wide chunk) is truncated with an ellipsis. Wrapping never throws when
 * `measureText` is a stub that returns zero width.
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
    if (ctx.measureText(word).width > maxWidth) {
      if (current !== '') {
        lines.push(current);
        current = '';
      }
      const chunks = splitWordToWidth(ctx, word, maxWidth);
      for (let i = 0; i < chunks.length - 1; i++) lines.push(chunks[i]);
      const lastChunk = chunks[chunks.length - 1] ?? '';
      // If truncation shortened the final chunk, close the line rather than
      // gluing the next word onto an ellipsis.
      if (lastChunk !== Array.from(word).join('') && chunks.length === 1) {
        if (lastChunk !== '') lines.push(lastChunk);
      } else {
        current = lastChunk;
      }
      continue;
    }
    const candidate = current === '' ? word : `${current} ${word}`;
    if (current !== '' && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current !== '') lines.push(current);
  if (lines.length <= maxLines) return lines;
  // The text did not fit: keep the first maxLines lines and trim the final
  // kept line until it fits alongside the ellipsis.
  const kept = lines.slice(0, maxLines);
  // Content was dropped, so the last kept line must visibly end with an
  // ellipsis even when its text alone fits `maxWidth`.
  kept[maxLines - 1] = truncateToWidth(ctx, kept[maxLines - 1], maxWidth, true);
  return kept;
}

type ColorKey = keyof PosterPalette;

type PlannedOp =
  | {
      kind: 'text';
      text: string;
      x: number;
      y: number;
      font: string;
      color: ColorKey;
    }
  | {
      kind: 'rule';
      x: number;
      y: number;
      width: number;
      height: number;
      color: ColorKey;
    };

interface PlannedRow {
  ops: PlannedOp[];
  endY: number;
}

interface LayoutAttempt {
  header: PlannedOp[];
  rows: PlannedRow[];
  headerEndY: number;
  endY: number;
}

function wrapAt(
  ctx: PosterContext,
  text: string,
  font: string,
  maxWidth: number,
  maxLines: number
): string[] {
  ctx.font = font;
  return wrapLines(ctx, text, maxWidth, maxLines);
}

/**
 * Build the text/rule operations for one scale factor. Measuring and wrapping
 * happen here at the exact font size the draw pass will use, so a long line
 * cannot be measured at one size and painted at another.
 */
function buildAttempt(
  ctx: PosterContext,
  data: PosterData,
  pad: number,
  contentWidth: number,
  scale: number
): LayoutAttempt {
  const px = (base: number): number => Math.max(8, Math.round(base * scale));
  const scaled = (base: number): number => Math.round(base * scale);

  let y = pad;
  const header: PlannedOp[] = [];

  const kickerFont = `600 ${px(26)}px ${FONT_STACK}`;
  const kickerLH = scaled(38);
  for (const line of wrapAt(ctx, data.kicker.toUpperCase(), kickerFont, contentWidth, 1)) {
    header.push({ kind: 'text', text: line, x: pad, y, font: kickerFont, color: 'muted' });
    y += kickerLH;
  }
  y += scaled(18);

  const titleFont = `700 ${px(76)}px ${FONT_STACK}`;
  const titleLH = scaled(88);
  for (const line of wrapAt(ctx, data.title, titleFont, contentWidth, 2)) {
    header.push({ kind: 'text', text: line, x: pad, y, font: titleFont, color: 'text' });
    y += titleLH;
  }
  y += scaled(10);

  const subtitleFont = `400 ${px(34)}px ${FONT_STACK}`;
  const subtitleLH = scaled(46);
  for (const line of wrapAt(ctx, data.subtitle, subtitleFont, contentWidth, 2)) {
    header.push({ kind: 'text', text: line, x: pad, y, font: subtitleFont, color: 'muted' });
    y += subtitleLH;
  }
  y += scaled(54);

  const headerEndY = y;

  const rows: PlannedRow[] = [];
  for (const row of data.rows) {
    const ops: PlannedOp[] = [];

    const labelFont = `600 ${px(26)}px ${FONT_STACK}`;
    const labelLH = scaled(36);
    for (const line of wrapAt(ctx, row.label.toUpperCase(), labelFont, contentWidth, 1)) {
      ops.push({ kind: 'text', text: line, x: pad, y, font: labelFont, color: 'muted' });
      y += labelLH;
    }

    const valueFont = `600 ${px(52)}px ${FONT_STACK}`;
    const valueLH = scaled(58);
    for (const line of wrapAt(ctx, row.value, valueFont, contentWidth, 2)) {
      ops.push({ kind: 'text', text: line, x: pad, y, font: valueFont, color: 'text' });
      y += valueLH;
    }

    y += scaled(16);
    ops.push({
      kind: 'rule',
      x: pad,
      y,
      width: contentWidth,
      height: Math.max(1, scaled(2)),
      color: 'surface'
    });
    y += scaled(46);

    rows.push({ ops, endY: y });
  }

  return { header, rows, headerEndY, endY: y };
}

/**
 * Draw the recap poster onto `ctx`.
 *
 * The footer is wrapped and anchored to the bottom padding; the header and
 * rows are then scaled uniformly (fonts, line heights and gaps) until they fit
 * the space between the top padding and the footer block, so a localized
 * two-line title or a long artist name can never spill into the footer or off
 * the bottom of the card.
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

  const footerFont = `400 ${FOOTER_FONT_SIZE}px ${FONT_STACK}`;
  const footerLines = wrapAt(ctx, data.footer, footerFont, contentWidth, FOOTER_MAX_LINES);
  const footerTop =
    height - pad - (footerLines.length > 0 ? footerLines.length * FOOTER_LINE_HEIGHT : 0);
  const bodyBottom = (footerLines.length > 0 ? footerTop : height - pad) - FOOTER_GAP;

  // Find the largest scale whose header + rows fit above the footer. Step in
  // hundredths so every font size stays crisp rather than landing on a
  // random float.
  let scale = 1;
  let attempt = buildAttempt(ctx, data, pad, contentWidth, scale);
  while (attempt.endY > bodyBottom && scale > MIN_SCALE) {
    scale = Math.max(MIN_SCALE, Math.round((scale - 0.02) * 100) / 100);
    attempt = buildAttempt(ctx, data, pad, contentWidth, scale);
  }
  // Last-resort guard: if even the minimum scale is too tall for an extreme
  // row count, drop trailing rows rather than paint over the footer.
  while (attempt.rows.length > 0 && attempt.endY > bodyBottom) {
    attempt.rows.pop();
    attempt.endY =
      attempt.rows.length > 0
        ? attempt.rows[attempt.rows.length - 1].endY
        : attempt.headerEndY;
  }
  const rows = attempt.rows.map((row) => row.ops);

  ctx.textBaseline = 'top';
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  // Accent spine down the left edge, the one piece of colour on the card.
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, 10, height);

  const paint = (ops: readonly PlannedOp[]): void => {
    for (const op of ops) {
      ctx.fillStyle = palette[op.color];
      if (op.kind === 'text') {
        ctx.font = op.font;
        ctx.fillText(op.text, op.x, op.y);
      } else {
        ctx.fillRect(op.x, op.y, op.width, op.height);
      }
    }
  };

  paint(attempt.header);
  for (const ops of rows) paint(ops);

  ctx.fillStyle = palette.muted;
  ctx.font = footerFont;
  footerLines.forEach((line, index) => {
    ctx.fillText(line, pad, footerTop + index * FOOTER_LINE_HEIGHT);
  });
}

/** A filesystem-safe poster file name for `date` (`YYYY-MM-DD`). */
export function posterFileName(date: string): string {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : 'recap';
  return `presencejam-wrapped-${safe}.png`;
}
