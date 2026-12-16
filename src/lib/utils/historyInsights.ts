/**
 * V6-08 — History page maths.
 *
 * Pure, dependency-free helpers behind `History.svelte`: filtering, day
 * grouping, the summary stats and the weekly recap (totals, top artists /
 * tracks, hour-of-day listening clock). Everything here takes entries that are
 * already loaded from `get_listening_history` and an explicit `nowMs`, so the
 * page has no clock or network dependency and every rule is unit-testable
 * without mounting the component.
 *
 * Time zone: the day buckets and the recap week are **local** days, matching
 * the date headers the user reads. The store itself writes UTC instants
 * (`started_at`), so the same entry can land in a different day bucket for two
 * users — which is the correct answer for a page that says "today".
 */
import type { ListeningEntry } from '#lib/types-generated/ListeningEntry';

/** Date-range filter values, as the segmented control names them. */
export type RangeFilter = 'all' | '7' | '30';

/** Source filter values, as the segmented control names them. */
export type SourceFilter = 'all' | 'spotify' | 'computer' | 'unknown';

/** Where a play came from, plus plays whose source was not recorded. */
export type SourceBucket = 'spotify' | 'computer' | 'unknown';

export interface ListeningFilters {
  query: string;
  range: RangeFilter;
  source: SourceFilter;
  nowMs: number;
}

/** One local day of plays, newest day first, plays newest first. */
export interface DayGroup {
  /** Local `YYYY-MM-DD`, used as the stable key and the `<time datetime>`. */
  key: string;
  /** Local midnight of that day, for the formatted header. */
  startMs: number;
  entries: ListeningEntry[];
}

export interface BusiestDay {
  key: string;
  startMs: number;
  count: number;
}

export interface ListeningSummary {
  plays: number;
  artistCount: number;
  /** Sum of every reported `duration_ms`; `0` when none carried one. */
  durationMs: number;
  /** How many of `plays` carried a duration — the honesty denominator. */
  timedPlays: number;
  busiestDay: BusiestDay | null;
}

export interface RankedName {
  name: string;
  count: number;
}

export interface RankedTrack {
  title: string;
  artist: string;
  count: number;
}

export interface ListeningRecap {
  /** Local Monday 00:00 of the current week. */
  weekStart: number;
  /** Local midnight after the current week's Sunday. */
  weekEnd: number;
  plays: number;
  durationMs: number;
  timedPlays: number;
  artistCount: number;
  topArtists: RankedName[];
  topTracks: RankedTrack[];
  /** 24 buckets, local hour of day → play count. */
  hours: number[];
}

const RANGE_DAYS: Record<RangeFilter, number | null> = { all: null, '7': 7, '30': 30 };

/** Parsed start instant in ms, or `NaN` when the stored value is unusable. */
export function startedAtMs(entry: ListeningEntry): number {
  const raw = entry.started_at;
  if (typeof raw !== 'string') return Number.NaN;
  return Date.parse(raw);
}

/**
 * Bucket a play by its recorded source.
 *
 * `ListeningEntry.source` is reserved for per-source capture; the current
 * single-source hook writes `None` on every captured entry, so a missing value
 * is bucketed as `unknown` rather than claiming to be Spotify. Explicit
 * Spotify values map to Spotify; anything else the OS media session reports
 * (MPRIS on Linux, SMTC on Windows) is this computer.
 */
export function entrySourceBucket(entry: ListeningEntry): SourceBucket {
  const raw = (entry.source ?? '').trim().toLowerCase();
  if (raw === '') return 'unknown';
  if (raw.includes('spotify')) return 'spotify';
  return 'computer';
}

/**
 * Newest first, with unparsable timestamps last but stable (their relative
 * order is the store's, which is what the backend handed us). The snapshot is
 * already ordered; this makes the page independent of that promise.
 */
export function sortNewestFirst(entries: ListeningEntry[]): ListeningEntry[] {
  return entries
    .map((entry, index) => ({ entry, index, time: startedAtMs(entry) }))
    .sort((a, b) => {
      const aValid = Number.isFinite(a.time);
      const bValid = Number.isFinite(b.time);
      if (aValid && bValid && a.time !== b.time) return b.time - a.time;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return a.index - b.index;
    })
    .map((item) => item.entry);
}

/**
 * Local midnight `days` calendar days before the day `ms` falls in. Uses
 * calendar arithmetic (`setDate`), so a DST transition inside the span cannot
 * shift the boundary by an hour.
 */
export function startOfLocalDaysAgo(ms: number, days: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date.getTime();
}

/** Search + range + source, applied client-side to already-loaded entries. */
export function filterEntries(
  entries: ListeningEntry[],
  filters: ListeningFilters
): ListeningEntry[] {
  const query = filters.query.trim().toLowerCase();
  const days = RANGE_DAYS[filters.range];
  const cutoff =
    days === null ? Number.NEGATIVE_INFINITY : startOfLocalDaysAgo(filters.nowMs, days);
  return sortNewestFirst(entries).filter((entry) => {
    if (filters.source !== 'all' && entrySourceBucket(entry) !== filters.source) return false;
    if (days !== null) {
      const time = startedAtMs(entry);
      // An entry with no usable instant cannot be shown to be inside the
      // window, so a bounded range excludes it rather than guessing.
      if (!Number.isFinite(time) || time < cutoff) return false;
    }
    if (query === '') return true;
    const haystack = [entry.title, entry.artist, entry.album ?? ''].join(' ').toLowerCase();
    return haystack.includes(query);
  });
}

/** Local-midnight instant for the day `ms` falls in. */
export function startOfLocalDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Local `YYYY-MM-DD` key for a day's local midnight. */
export function localDayKey(startMs: number): string {
  const date = new Date(startMs);
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Group plays into local day buckets, newest day first. Entries without a
 * usable instant share a trailing `unknown` bucket so they stay visible
 * instead of disappearing from the timeline.
 */
export function groupByDay(entries: ListeningEntry[]): DayGroup[] {
  const groups = new Map<string, DayGroup>();
  for (const entry of sortNewestFirst(entries)) {
    const time = startedAtMs(entry);
    const startMs = Number.isFinite(time) ? startOfLocalDay(time) : Number.NaN;
    const key = Number.isFinite(startMs) ? localDayKey(startMs) : 'unknown';
    let group = groups.get(key);
    if (!group) {
      group = { key, startMs, entries: [] };
      groups.set(key, group);
    }
    group.entries.push(entry);
  }
  return [...groups.values()];
}

/** Distinct artists, case-insensitively, keeping the first spelling seen. */
export function distinctArtists(entries: ListeningEntry[]): string[] {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const name = entry.artist.trim();
    if (name === '') continue;
    const key = name.toLowerCase();
    if (!seen.has(key)) seen.set(key, name);
  }
  return [...seen.values()];
}

/** Plays, distinct artists, honest duration total and the busiest day. */
export function summarise(entries: ListeningEntry[]): ListeningSummary {
  let durationMs = 0;
  let timedPlays = 0;
  for (const entry of entries) {
    const duration = entry.duration_ms;
    if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
      durationMs += duration;
      timedPlays += 1;
    }
  }
  const dayCounts = new Map<string, { startMs: number; count: number }>();
  for (const entry of entries) {
    const time = startedAtMs(entry);
    if (!Number.isFinite(time)) continue;
    const startMs = startOfLocalDay(time);
    const key = localDayKey(startMs);
    const current = dayCounts.get(key);
    if (current) current.count += 1;
    else dayCounts.set(key, { startMs, count: 1 });
  }
  let busiest: BusiestDay | null = null;
  for (const [key, value] of dayCounts) {
    if (busiest === null || value.count > busiest.count) {
      busiest = { key, startMs: value.startMs, count: value.count };
    }
  }
  return {
    plays: entries.length,
    artistCount: distinctArtists(entries).length,
    durationMs,
    timedPlays,
    busiestDay: busiest
  };
}

/** Local Monday 00:00 of the week containing `nowMs`. */
export function startOfLocalWeek(nowMs: number): number {
  const date = new Date(startOfLocalDay(nowMs));
  // `getDay()` is 0 for Sunday; a Monday-first week maps Sunday to 6.
  const offset = (date.getDay() + 6) % 7;
  // Calendar arithmetic lets the runtime normalise a DST boundary in the span.
  date.setDate(date.getDate() - offset);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Local Monday 00:00 of the week after the one starting `weekStart`. */
export function endOfLocalWeek(weekStart: number): number {
  const date = new Date(weekStart);
  date.setDate(date.getDate() + 7);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function rank<T>(counts: Map<string, T & { count: number }>, limit: number): T[] {
  return [...counts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

/**
 * This week's recap, from **every** loaded entry inside the week (not the
 * filtered view): a "this week" card that changed shape with the filters would
 * be a different question from the one it asks.
 */
export function buildWeeklyRecap(
  entries: ListeningEntry[],
  nowMs: number,
  limit = 3
): ListeningRecap {
  const weekStart = startOfLocalWeek(nowMs);
  const weekEnd = endOfLocalWeek(weekStart);
  const weekEntries = entries.filter((entry) => {
    const time = startedAtMs(entry);
    return Number.isFinite(time) && time >= weekStart && time < weekEnd;
  });
  const summary = summarise(weekEntries);

  const artistCounts = new Map<string, RankedName>();
  const trackCounts = new Map<string, RankedTrack>();
  const hours = new Array<number>(24).fill(0);
  for (const entry of weekEntries) {
    const artist = entry.artist.trim();
    if (artist !== '') {
      const key = artist.toLowerCase();
      const existing = artistCounts.get(key);
      if (existing) existing.count += 1;
      else artistCounts.set(key, { name: artist, count: 1 });
    }
    const title = entry.title.trim();
    if (title !== '') {
      const key = `${title.toLowerCase()}\u001f${artist.toLowerCase()}`;
      const existing = trackCounts.get(key);
      if (existing) existing.count += 1;
      else trackCounts.set(key, { title, artist, count: 1 });
    }
    const time = startedAtMs(entry);
    if (Number.isFinite(time)) hours[new Date(time).getHours()] += 1;
  }

  return {
    weekStart,
    weekEnd,
    plays: summary.plays,
    durationMs: summary.durationMs,
    timedPlays: summary.timedPlays,
    artistCount: summary.artistCount,
    topArtists: rank(artistCounts, limit),
    topTracks: rank(trackCounts, limit),
    hours
  };
}

/** `m:ss` for a track length; `—` when the duration is absent or unusable. */
export function formatClockDuration(durationMs: number | null | undefined): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    return '—';
  }
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${`${seconds}`.padStart(2, '0')}`;
}

/** Whole minutes in a duration total, for the `{minutes} min` label. */
export function durationParts(durationMs: number): { hours: number; minutes: number } {
  const totalMinutes = Math.max(0, Math.round(durationMs / 60_000));
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}
