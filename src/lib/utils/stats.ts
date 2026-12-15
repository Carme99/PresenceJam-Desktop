/**
 * Pure aggregation helpers for the Stats page and the Wrapped recap (V6-12).
 *
 * Everything here is derived on the client from the local, opt-in listening
 * history (`get_listening_history` → `ListeningHistorySnapshot`). There is no
 * new IPC, no network and no telemetry: these functions only transform the
 * entries the backend already read off this device.
 *
 * Two rules shape the whole module:
 *
 * 1. **Every field is untrusted.** Entries come out of a JSONL file that the
 *    user (or a crash, or a half-written append) can leave malformed, and the
 *    Rust loader only guarantees that a line parsed as a `ListeningEntry`.
 *    `normalizeEntries` therefore accepts `unknown`, drops anything without a
 *    parseable `started_at`, and never lets a `NaN` reach a count.
 * 2. **Never invent a duration.** A play without a usable `duration_ms`
 *    contributes to every *count*, but contributes `0` to listening time;
 *    `knownDurationEntries` / `plays` is the coverage the UI must disclose
 *    instead of extrapolating a track length.
 *
 * Time bucketing is deterministic: callers pass an explicit `utcOffsetMinutes`
 * so the same entries always produce the same hours/days/weeks. The page
 * passes the device's current offset (`-new Date().getTimezoneOffset()`), so
 * the clock reads in local time; tests pass `0` and get UTC.
 */

/** Range the page can show. `all` honours the backend's retention pruning. */
export type StatsRange = '7' | '30' | '90' | 'all';

/** Range order for the selector. */
export const STATS_RANGES: readonly StatsRange[] = ['7', '30', '90', 'all'] as const;

/** Days back from "now" for each bounded range (absent for `all`). */
export const RANGE_DAYS: Readonly<Record<Exclude<StatsRange, 'all'>, number>> = {
  '7': 7,
  '30': 30,
  '90': 90
};

/** How many trailing weeks the weekly chart shows. */
export const WEEK_COUNT = 8;

/** Default length of the top-artist / top-track lists. */
export const TOP_LIMIT = 5;

/**
 * Compile-time drift guard: the ts-rs `ListeningEntry` emitted from the Rust
 * struct must stay assignable to the defensive input shape below. The input
 * type is deliberately looser (every field optional, `unknown` at runtime)
 * because the JSONL store can hand back malformed lines, so it is mirrored
 * here rather than imported; this assertion is what keeps the mirror honest.
 */
type ListeningEntryDriftGuard = import('#lib/types-generated/ListeningEntry').ListeningEntry extends ListeningEntryInput
  ? true
  : never;
/** Exported only so the compile-time guard is a live export, not dead code. */
export const LISTENING_ENTRY_SHAPE_MATCHES: ListeningEntryDriftGuard = true;

/** One listening entry as it arrives over IPC — every field defensive. */
export interface ListeningEntryInput {
  started_at?: string | null;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  context?: string | null;
  device?: string | null;
  duration_ms?: number | null;
  track_id?: string | null;
  source?: string | null;
}

/** The `get_listening_history` snapshot, as far as this module cares. */
export interface ListeningHistorySnapshotInput {
  entries?: ListeningEntryInput[] | null;
  total?: number | null;
  enabled?: boolean | null;
}

/** An entry after validation: a definite instant, trimmed text, optional bits. */
export interface NormalizedEntry {
  /** Play start, epoch milliseconds (UTC). */
  startedAt: number;
  /** Track / episode title (may be empty when the source reported none). */
  title: string;
  /** Artist / show name (may be empty when the source reported none). */
  artist: string;
  /** Track length in milliseconds, only when a positive finite number. */
  durationMs: number | null;
  /** Playback source name, only when a non-empty string. */
  source: string | null;
}

/** One artist and how many plays it accounts for. */
export interface ArtistCount {
  /** Case-folded identity used for grouping and ordering. */
  key: string;
  /** Display spelling (deterministic: the smallest spelling seen). */
  name: string;
  count: number;
}

/** One track and how many plays it accounts for. */
export interface TrackCount {
  /** Case-folded `title\x1fartist` identity. */
  key: string;
  title: string;
  artist: string;
  count: number;
}

/** One trailing week bucket (Monday-start, oldest first in `weekly`). */
export interface WeekBucket {
  /** Day index (days since 1970-01-01) of the week's Monday. */
  startDay: number;
  /** `YYYY-MM-DD` of that Monday, in the caller's offset. */
  date: string;
  count: number;
}

/** A day and how many plays landed on it. */
export interface DayCount {
  /** `YYYY-MM-DD` in the caller's offset. */
  date: string;
  count: number;
}

/** One playback source and its play count (`name` is `''` when unreported). */
export interface SourceCount {
  key: string;
  name: string;
  count: number;
}

/** Everything the Stats page and Wrapped read. */
export interface StatsSummary {
  /** Plays in the summarised set. */
  plays: number;
  /** Sum of the *known* durations only — never an estimate. */
  knownDurationMs: number;
  /** How many plays carried a known duration. */
  knownDurationEntries: number;
  distinctArtists: number;
  distinctTracks: number;
  topArtists: ArtistCount[];
  topTracks: TrackCount[];
  /** Plays per hour of day (24 entries, index = hour). */
  hourly: number[];
  /** Busiest hour, earliest hour on a tie; `null` when there are no plays. */
  peakHour: number | null;
  /** Trailing `WEEK_COUNT` weeks, oldest first. */
  weekly: WeekBucket[];
  /** Busiest day, earliest day on a tie; `null` when there are no plays. */
  busiestDay: DayCount | null;
  /** Play counts per source, only when at least one play named a source. */
  sources: SourceCount[];
  /** True when any play carried a `source`. */
  hasSourceData: boolean;
}

/** An empty summary — the shape a no-data render reads. */
export function emptySummary(): StatsSummary {
  return {
    plays: 0,
    knownDurationMs: 0,
    knownDurationEntries: 0,
    distinctArtists: 0,
    distinctTracks: 0,
    topArtists: [],
    topTracks: [],
    hourly: new Array<number>(24).fill(0),
    peakHour: null,
    weekly: [],
    busiestDay: null,
    sources: [],
    hasSourceData: false
  };
}

const MS_PER_DAY = 86_400_000;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const HOURS_PER_DAY = 24;
const DAYS_PER_WEEK = 7;

/** Positive modulo, so negative day indices still bucket correctly. */
function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/** Trim a string-ish field; `''` for anything that is not a string. */
function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** A duration is usable only when it is a positive, finite number. */
function positiveDuration(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Validate and trim raw entries.
 *
 * Drops non-arrays, non-objects and entries whose `started_at` does not parse
 * to a finite instant — a play with no credible time cannot be placed in a
 * range, an hour or a week. The remaining fields are optional by construction:
 * a missing artist or duration simply does not contribute to that aggregate.
 */
export function normalizeEntries(input: unknown): NormalizedEntry[] {
  if (!Array.isArray(input)) return [];
  const out: NormalizedEntry[] = [];
  for (const raw of input) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as ListeningEntryInput;
    const startedAt = typeof entry.started_at === 'string' ? Date.parse(entry.started_at) : NaN;
    if (!Number.isFinite(startedAt)) continue;
    out.push({
      startedAt,
      title: text(entry.title),
      artist: text(entry.artist),
      durationMs: positiveDuration(entry.duration_ms),
      source: text(entry.source) || null
    });
  }
  return out;
}

/**
 * Inclusive start instant for a bounded range, or `null` for `all`.
 * The boundary itself is inside the range (`started_at >= cutoff`), matching
 * the backend's retention rule.
 */
export function rangeCutoff(range: StatsRange, nowMs: number): number | null {
  if (range === 'all') return null;
  return nowMs - RANGE_DAYS[range] * MS_PER_DAY;
}

/** Entries whose start falls inside `range`, relative to `nowMs`. */
export function filterByRange(
  entries: readonly NormalizedEntry[],
  range: StatsRange,
  nowMs: number
): NormalizedEntry[] {
  const cutoff = rangeCutoff(range, nowMs);
  if (cutoff === null) return [...entries];
  return entries.filter((entry) => entry.startedAt >= cutoff);
}

/** Earliest and latest play instants, or `null` for an empty set. */
export function dateBounds(
  entries: readonly NormalizedEntry[]
): { earliest: number; latest: number } | null {
  if (entries.length === 0) return null;
  let earliest = entries[0].startedAt;
  let latest = entries[0].startedAt;
  for (const entry of entries) {
    if (entry.startedAt < earliest) earliest = entry.startedAt;
    if (entry.startedAt > latest) latest = entry.startedAt;
  }
  return { earliest, latest };
}

/** Offset-shifted day index (days since 1970-01-01 in the caller's zone). */
export function dayIndexOf(instantMs: number, utcOffsetMinutes = 0): number {
  return Math.floor((instantMs + utcOffsetMinutes * MS_PER_MINUTE) / MS_PER_DAY);
}

/** Offset-shifted hour of day (0–23). */
export function hourOf(instantMs: number, utcOffsetMinutes = 0): number {
  const shifted = instantMs + utcOffsetMinutes * MS_PER_MINUTE;
  return mod(Math.floor(shifted / MS_PER_HOUR), HOURS_PER_DAY);
}

/** `YYYY-MM-DD` for an offset-shifted day index. */
export function dateOfDayIndex(dayIndex: number): string {
  return new Date(dayIndex * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Day index of the Monday that starts the week containing `dayIndex`. */
export function weekStartDayIndex(dayIndex: number): number {
  // 1970-01-01 (index 0) was a Thursday, so Monday is index 4 within a week.
  return dayIndex - mod(dayIndex - 4, DAYS_PER_WEEK);
}

/** Counts map keyed by a case-folded identity, keeping a display spelling. */
interface Group {
  key: string;
  display: string;
  count: number;
}

/** Order groups by count desc, then by display spelling (deterministic). */
function byCountThenName<T extends { count: number }>(groups: T[], nameOf: (group: T) => string): T[] {
  return [...groups].sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    const left = nameOf(a);
    const right = nameOf(b);
    if (left === right) return 0;
    return left < right ? -1 : 1;
  });
}

function groupBy(
  entries: readonly NormalizedEntry[],
  keyOf: (entry: NormalizedEntry) => string,
  displayOf: (entry: NormalizedEntry) => string
): Map<string, Group> {
  const groups = new Map<string, Group>();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (key === '') continue;
    const display = displayOf(entry);
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, { key, display, count: 1 });
      continue;
    }
    existing.count += 1;
    // Deterministic display spelling regardless of input order: the smallest
    // spelling seen wins (never the newest or the first).
    if (display < existing.display) existing.display = display;
  }
  return groups;
}

/** Top artists by play count (case-folded grouping, count desc, name asc). */
export function topArtists(
  entries: readonly NormalizedEntry[],
  limit = TOP_LIMIT
): ArtistCount[] {
  if (limit <= 0) return [];
  const groups = groupBy(
    entries,
    (entry) => entry.artist.toLowerCase(),
    (entry) => entry.artist
  );
  return byCountThenName([...groups.values()], (group) => group.display)
    .slice(0, limit)
    .map((group) => ({ key: group.key, name: group.display, count: group.count }));
}

/** Top tracks by play count (case-folded title+artist identity). */
export function topTracks(entries: readonly NormalizedEntry[], limit = TOP_LIMIT): TrackCount[] {
  if (limit <= 0) return [];
  const groups = groupBy(
    entries,
    (entry) => (entry.title === '' ? '' : `${entry.title.toLowerCase()}\u001f${entry.artist.toLowerCase()}`),
    (entry) => entry.title
  );
  // A track is identified by title+artist, so the display pair comes from the
  // winning title's own entry rather than a separate spelling lottery.
  const artistByKey = new Map<string, string>();
  for (const entry of entries) {
    const key = `${entry.title.toLowerCase()}\u001f${entry.artist.toLowerCase()}`;
    const current = artistByKey.get(key);
    if (current === undefined || entry.artist < current) artistByKey.set(key, entry.artist);
  }
  const tracks: TrackCount[] = [...groups.values()].map((group) => ({
    key: group.key,
    title: group.display,
    artist: artistByKey.get(group.key) ?? '',
    count: group.count
  }));
  return byCountThenName(tracks, (track) => `${track.title}\u001f${track.artist}`).slice(0, limit);
}

/** Plays per hour of day, 24 buckets. */
export function hourlyCounts(
  entries: readonly NormalizedEntry[],
  utcOffsetMinutes = 0
): number[] {
  const hours = new Array<number>(HOURS_PER_DAY).fill(0);
  for (const entry of entries) {
    hours[hourOf(entry.startedAt, utcOffsetMinutes)] += 1;
  }
  return hours;
}

/** Busiest hour, earliest on a tie; `null` when nothing was played. */
export function peakHour(hourly: readonly number[]): number | null {
  let best: number | null = null;
  let bestCount = 0;
  for (let hour = 0; hour < hourly.length; hour += 1) {
    if (hourly[hour] > bestCount) {
      bestCount = hourly[hour];
      best = hour;
    }
  }
  return best;
}

/** Play counts per day, `YYYY-MM-DD` keys, insertion order irrelevant. */
export function dailyCounts(
  entries: readonly NormalizedEntry[],
  utcOffsetMinutes = 0
): Map<string, number> {
  const days = new Map<string, number>();
  for (const entry of entries) {
    const date = dateOfDayIndex(dayIndexOf(entry.startedAt, utcOffsetMinutes));
    days.set(date, (days.get(date) ?? 0) + 1);
  }
  return days;
}

/** Busiest day, earliest day on a tie; `null` when nothing was played. */
export function busiestDay(
  entries: readonly NormalizedEntry[],
  utcOffsetMinutes = 0
): DayCount | null {
  const days = dailyCounts(entries, utcOffsetMinutes);
  let best: DayCount | null = null;
  for (const [date, count] of days) {
    if (best === null || count > best.count || (count === best.count && date < best.date)) {
      best = { date, count };
    }
  }
  return best;
}

/**
 * Plays per trailing week, oldest first, ending with the week containing
 * `nowMs`. Entries older than the window are ignored (they still count
 * everywhere else).
 */
export function weeklyCounts(
  entries: readonly NormalizedEntry[],
  nowMs: number,
  utcOffsetMinutes = 0,
  weeks = WEEK_COUNT
): WeekBucket[] {
  if (weeks <= 0) return [];
  const currentWeek = weekStartDayIndex(dayIndexOf(nowMs, utcOffsetMinutes));
  const buckets: WeekBucket[] = [];
  const index = new Map<number, number>();
  for (let offset = weeks - 1; offset >= 0; offset -= 1) {
    const startDay = currentWeek - offset * DAYS_PER_WEEK;
    index.set(startDay, buckets.length);
    buckets.push({ startDay, date: dateOfDayIndex(startDay), count: 0 });
  }
  for (const entry of entries) {
    const startDay = weekStartDayIndex(dayIndexOf(entry.startedAt, utcOffsetMinutes));
    const slot = index.get(startDay);
    if (slot !== undefined) buckets[slot].count += 1;
  }
  return buckets;
}

/** Play counts per named source; empty when no entry named one. */
export function sourceCounts(entries: readonly NormalizedEntry[]): SourceCount[] {
  const groups = new Map<string, SourceCount>();
  for (const entry of entries) {
    if (entry.source === null) continue;
    const key = entry.source.toLowerCase();
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, { key, name: entry.source, count: 1 });
    } else {
      existing.count += 1;
      if (entry.source < existing.name) existing.name = entry.source;
    }
  }
  return byCountThenName([...groups.values()], (group) => group.name);
}

/**
 * The one entry point the page uses: summarise an already range-filtered set.
 * `nowMs` anchors the weekly window; `utcOffsetMinutes` shifts every time
 * bucket so the same input always renders the same clock.
 */
export function summarize(
  entries: readonly NormalizedEntry[],
  nowMs: number,
  utcOffsetMinutes = 0,
  limit = TOP_LIMIT
): StatsSummary {
  if (entries.length === 0) {
    return { ...emptySummary(), weekly: weeklyCounts(entries, nowMs, utcOffsetMinutes) };
  }
  let knownDurationMs = 0;
  let knownDurationEntries = 0;
  const artists = new Set<string>();
  const tracks = new Set<string>();
  for (const entry of entries) {
    if (entry.durationMs !== null) {
      knownDurationMs += entry.durationMs;
      knownDurationEntries += 1;
    }
    if (entry.artist !== '') artists.add(entry.artist.toLowerCase());
    if (entry.title !== '') tracks.add(`${entry.title.toLowerCase()}\u001f${entry.artist.toLowerCase()}`);
  }
  const hourly = hourlyCounts(entries, utcOffsetMinutes);
  const sources = sourceCounts(entries);
  return {
    plays: entries.length,
    knownDurationMs,
    knownDurationEntries,
    distinctArtists: artists.size,
    distinctTracks: tracks.size,
    topArtists: topArtists(entries, limit),
    topTracks: topTracks(entries, limit),
    hourly,
    peakHour: peakHour(hourly),
    weekly: weeklyCounts(entries, nowMs, utcOffsetMinutes),
    busiestDay: busiestDay(entries, utcOffsetMinutes),
    sources,
    hasSourceData: sources.length > 0
  };
}

/** Whole minutes of a duration (rounded to nearest minute, never negative). */
export function durationMinutes(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.round(ms / MS_PER_MINUTE);
}

/** Hours and leftover minutes of a duration, floored to the minute. */
export function durationParts(ms: number): { hours: number; minutes: number } {
  const total = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / MS_PER_MINUTE);
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** `HH:00` label for an hour index. */
export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

/**
 * Share of the plays that carried a known length, 0–1 (`0` for no plays).
 * The UI prints this instead of implying a total it cannot know.
 */
export function durationCoverage(summary: Pick<StatsSummary, 'plays' | 'knownDurationEntries'>): number {
  if (summary.plays <= 0) return 0;
  return summary.knownDurationEntries / summary.plays;
}

/**
 * Format a local calendar date (`YYYY-MM-DD`) for display.
 *
 * The string is parsed as UTC midnight, so the formatter must also read it in
 * UTC: formatting it in the device's time zone shifts the calendar day by one
 * for every device west of UTC.
 */
export function calendarDateLabel(date: string, locale: string): string {
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return date;
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  }).format(new Date(parsed));
}
