/**
 * V6-12 — the pure aggregation layer behind Stats and Wrapped.
 *
 * These helpers are the whole data contract of the feature: everything the
 * page prints is derived here from the local listening history, so the tests
 * pin the honesty rules (only known durations are summed, malformed entries
 * are dropped) and the determinism rules (count desc, name asc, earliest
 * bucket on a tie) rather than the rendering.
 */
import { describe, it, expect } from 'vitest';
import {
  dateBounds,
  dateOfDayIndex,
  dayIndexOf,
  durationCoverage,
  durationMinutes,
  durationParts,
  emptySummary,
  filterByRange,
  hourLabel,
  hourOf,
  normalizeEntries,
  peakHour,
  rangeCutoff,
  RANGE_DAYS,
  sourceCounts,
  STATS_RANGES,
  summarize,
  topArtists,
  topTracks,
  WEEK_COUNT,
  weekStartDayIndex,
  weeklyCounts,
  type ListeningEntryInput,
  type NormalizedEntry
} from '#lib/utils/stats';
import { drawWrappedPoster, posterFileName, wrapLines, type PosterContext } from '#lib/utils/wrappedPoster';

/** Fixed anchor: Sunday 2026-03-15 12:00 UTC. That week's Monday is 03-09. */
const NOW = Date.parse('2026-03-15T12:00:00Z');
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

function raw(overrides: Partial<ListeningEntryInput> = {}): ListeningEntryInput {
  return {
    started_at: '2026-03-15T10:00:00Z',
    title: 'A Track',
    artist: 'An Artist',
    duration_ms: 180_000,
    ...overrides
  };
}

function entry(overrides: Partial<NormalizedEntry> = {}): NormalizedEntry {
  return {
    startedAt: NOW - HOUR,
    title: 'A Track',
    artist: 'An Artist',
    durationMs: 180_000,
    source: null,
    ...overrides
  };
}

describe('normalizeEntries', () => {
  it('treats a non-array as an empty history', () => {
    expect(normalizeEntries(null)).toEqual([]);
    expect(normalizeEntries(undefined)).toEqual([]);
    expect(normalizeEntries({ entries: [] })).toEqual([]);
    expect(normalizeEntries('nope')).toEqual([]);
  });

  it('drops entries with no parseable start instant and keeps the rest', () => {
    const out = normalizeEntries([
      raw(),
      raw({ started_at: undefined }),
      raw({ started_at: 'not a date' }),
      raw({ started_at: '' }),
      null,
      'line',
      [1, 2]
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe('A Track');
  });

  it('trims text and keeps optional fields optional', () => {
    const out = normalizeEntries([
      raw({
        title: '  Song  ',
        artist: '\tBand ',
        album: 'Album',
        duration_ms: 1234,
        source: ' spotify '
      })
    ]);
    expect(out[0]).toEqual({
      startedAt: Date.parse('2026-03-15T10:00:00Z'),
      title: 'Song',
      artist: 'Band',
      durationMs: 1234,
      source: 'spotify'
    });
  });

  it('accepts only positive finite durations and never invents one', () => {
    const out = normalizeEntries([
      raw({ duration_ms: 0 }),
      raw({ duration_ms: -5 }),
      raw({ duration_ms: Number.NaN }),
      raw({ duration_ms: Number.POSITIVE_INFINITY }),
      raw({ duration_ms: null }),
      raw({ duration_ms: undefined }),
      raw({ title: 'Good', duration_ms: 60_000 })
    ]);
    expect(out.map((e) => e.durationMs)).toEqual([null, null, null, null, null, null, 60_000]);
  });

  it('treats a blank source as unreported', () => {
    expect(normalizeEntries([raw({ source: '   ' })])[0].source).toBeNull();
    expect(normalizeEntries([raw({ source: null })])[0].source).toBeNull();
  });

  it('parses offsets and keeps the instant exact', () => {
    const out = normalizeEntries([raw({ started_at: '2026-03-15T12:00:00+02:00' })]);
    expect(out[0].startedAt).toBe(Date.parse('2026-03-15T10:00:00Z'));
  });
});

describe('range filtering', () => {
  it('exposes 7 / 30 / 90 days plus all time', () => {
    expect(STATS_RANGES).toEqual(['7', '30', '90', 'all']);
    expect(RANGE_DAYS).toEqual({ '7': 7, '30': 30, '90': 90 });
  });

  it('computes an inclusive cutoff for bounded ranges and none for all', () => {
    expect(rangeCutoff('7', NOW)).toBe(NOW - 7 * DAY);
    expect(rangeCutoff('30', NOW)).toBe(NOW - 30 * DAY);
    expect(rangeCutoff('90', NOW)).toBe(NOW - 90 * DAY);
    expect(rangeCutoff('all', NOW)).toBeNull();
  });

  it('includes a play exactly on the cutoff and excludes one millisecond older', () => {
    const onCutoff = entry({ startedAt: NOW - 7 * DAY });
    const justOlder = entry({ startedAt: NOW - 7 * DAY - 1 });
    const inside = entry({ startedAt: NOW - DAY });
    expect(filterByRange([onCutoff, justOlder, inside], '7', NOW)).toHaveLength(2);
    expect(filterByRange([onCutoff, justOlder, inside], 'all', NOW)).toHaveLength(3);
  });

  it('does not mutate the input', () => {
    const entries = [entry()];
    const out = filterByRange(entries, 'all', NOW);
    out.pop();
    expect(entries).toHaveLength(1);
  });

  it('reports the earliest and latest play', () => {
    expect(dateBounds([])).toBeNull();
    expect(dateBounds([entry({ startedAt: NOW - 5 * HOUR }), entry({ startedAt: NOW - HOUR })])).toEqual({
      earliest: NOW - 5 * HOUR,
      latest: NOW - HOUR
    });
  });
});

describe('time bucketing', () => {
  it('derives day indices in the caller’s offset', () => {
    const instant = Date.parse('2026-03-15T23:30:00Z');
    expect(dayIndexOf(instant, 0)).toBe(dayIndexOf(Date.parse('2026-03-15T00:00:00Z'), 0));
    // +120 minutes pushes 23:30 UTC into the next local day.
    expect(dayIndexOf(instant, 120)).toBe(dayIndexOf(instant, 0) + 1);
    expect(dateOfDayIndex(dayIndexOf(instant, 120))).toBe('2026-03-16');
  });

  it('reads hours in the caller’s offset', () => {
    const instant = Date.parse('2026-03-15T23:30:00Z');
    expect(hourOf(instant, 0)).toBe(23);
    expect(hourOf(instant, 120)).toBe(1);
    expect(hourOf(instant, -60)).toBe(22);
    // Negative offsets that cross midnight stay inside 0–23.
    expect(hourOf(Date.parse('2026-03-15T00:30:00Z'), -60)).toBe(23);
  });

  it('finds the Monday that starts a week', () => {
    const sunday = dayIndexOf(NOW, 0);
    const monday = weekStartDayIndex(sunday);
    expect(dateOfDayIndex(monday)).toBe('2026-03-09');
    expect(dateOfDayIndex(weekStartDayIndex(monday))).toBe('2026-03-09');
    expect(dateOfDayIndex(weekStartDayIndex(monday + 6))).toBe('2026-03-09');
    expect(dateOfDayIndex(weekStartDayIndex(monday + 7))).toBe('2026-03-16');
  });
});

describe('top artists and tracks', () => {
  it('orders by play count, then by name ascending on a tie', () => {
    const entries = [
      entry({ artist: 'Zed' }),
      entry({ artist: 'Amy' }),
      entry({ artist: 'Amy' }),
      entry({ artist: 'Bob' })
    ];
    expect(topArtists(entries).map((artist) => [artist.name, artist.count])).toEqual([
      ['Amy', 2],
      ['Bob', 1],
      ['Zed', 1]
    ]);
  });

  it('groups case-insensitively but keeps a deterministic spelling', () => {
    const entries = [
      entry({ artist: 'radiohead' }),
      entry({ artist: 'Radiohead' }),
      entry({ artist: 'RADIOHEAD' })
    ];
    const [top] = topArtists(entries);
    expect(top.count).toBe(3);
    expect(top.name).toBe('RADIOHEAD');
    expect(top.key).toBe('radiohead');
  });

  it('ignores plays with no artist name and honours the limit', () => {
    const entries = [entry({ artist: '' }), entry({ artist: 'A' }), entry({ artist: 'B' })];
    expect(topArtists(entries)).toHaveLength(2);
    expect(topArtists(entries, 1)).toHaveLength(1);
    expect(topArtists(entries, 0)).toEqual([]);
  });

  it('identifies a track by title and artist together', () => {
    const entries = [
      entry({ title: 'Intro', artist: 'One' }),
      entry({ title: 'Intro', artist: 'Two' }),
      entry({ title: 'Intro', artist: 'One' })
    ];
    const tracks = topTracks(entries);
    expect(tracks.map((track) => [track.title, track.artist, track.count])).toEqual([
      ['Intro', 'One', 2],
      ['Intro', 'Two', 1]
    ]);
  });

  it('keeps the earliest title spelling on a tie', () => {
    const entries = [entry({ title: 'song', artist: 'X' }), entry({ title: 'Song', artist: 'X' })];
    const [track] = topTracks(entries);
    expect(track.count).toBe(2);
    expect(track.title).toBe('Song');
  });
});

describe('summarize', () => {
  it('returns an empty summary with eight empty weeks for no plays', () => {
    const summary = summarize([], NOW, 0);
    expect(summary).toEqual({ ...emptySummary(), weekly: summary.weekly });
    expect(summary.plays).toBe(0);
    expect(summary.peakHour).toBeNull();
    expect(summary.busiestDay).toBeNull();
    expect(summary.weekly).toHaveLength(WEEK_COUNT);
    expect(summary.weekly.every((week) => week.count === 0)).toBe(true);
    expect(summary.weekly[0].date).toBe('2026-01-19');
    expect(summary.weekly[WEEK_COUNT - 1].date).toBe('2026-03-09');
  });

  it('sums only the known durations and reports the coverage', () => {
    const summary = summarize(
      [
        entry({ durationMs: 180_000 }),
        entry({ durationMs: 120_000 }),
        entry({ durationMs: null }),
        entry({ durationMs: null })
      ],
      NOW,
      0
    );
    expect(summary.plays).toBe(4);
    expect(summary.knownDurationMs).toBe(300_000);
    expect(summary.knownDurationEntries).toBe(2);
    expect(durationCoverage(summary)).toBe(0.5);
  });

  it('never implies a duration when nothing reported one', () => {
    const summary = summarize([entry({ durationMs: null })], NOW, 0);
    expect(summary.knownDurationMs).toBe(0);
    expect(summary.knownDurationEntries).toBe(0);
    expect(durationCoverage(summary)).toBe(0);
    expect(durationCoverage({ plays: 0, knownDurationEntries: 0 })).toBe(0);
  });

  it('counts distinct artists and tracks case-insensitively', () => {
    const summary = summarize(
      [
        entry({ artist: 'Band', title: 'Song' }),
        entry({ artist: 'band', title: 'song' }),
        entry({ artist: 'Other', title: 'Song' })
      ],
      NOW,
      0
    );
    expect(summary.distinctArtists).toBe(2);
    expect(summary.distinctTracks).toBe(2);
  });

  it('buckets plays into the local 24-hour clock', () => {
    const at = (iso: string) => entry({ startedAt: Date.parse(iso) });
    const summary = summarize(
      [at('2026-03-15T08:00:00Z'), at('2026-03-15T08:30:00Z'), at('2026-03-15T21:00:00Z')],
      NOW,
      0
    );
    expect(summary.hourly).toHaveLength(24);
    expect(summary.hourly[8]).toBe(2);
    expect(summary.hourly[21]).toBe(1);
    expect(summary.peakHour).toBe(8);

    // Same instants, +60 minutes: the clock reads 09:00 and 22:00.
    const shifted = summarize(
      [at('2026-03-15T08:00:00Z'), at('2026-03-15T08:30:00Z'), at('2026-03-15T21:00:00Z')],
      NOW,
      60
    );
    expect(shifted.hourly[9]).toBe(2);
    expect(shifted.peakHour).toBe(9);
  });

  it('picks the earliest hour and day on a tie', () => {
    const summary = summarize(
      [
        entry({ startedAt: Date.parse('2026-03-10T05:00:00Z') }),
        entry({ startedAt: Date.parse('2026-03-12T19:00:00Z') }),
        entry({ startedAt: Date.parse('2026-03-14T09:00:00Z') })
      ],
      NOW,
      0
    );
    expect(summary.peakHour).toBe(5);
    expect(summary.busiestDay).toEqual({ date: '2026-03-10', count: 1 });
    expect(peakHour([0, 0, 0])).toBeNull();
  });

  it('counts the eight trailing weeks, oldest first', () => {
    const at = (iso: string) => entry({ startedAt: Date.parse(iso) });
    const summary = summarize(
      [
        at('2026-03-09T09:00:00Z'), // current week
        at('2026-03-10T09:00:00Z'), // current week
        at('2026-03-02T09:00:00Z'), // previous week
        at('2026-01-10T09:00:00Z') // older than the window
      ],
      NOW,
      0
    );
    const byDate = new Map(summary.weekly.map((week) => [week.date, week.count]));
    expect(summary.weekly).toHaveLength(8);
    expect(byDate.get('2026-03-09')).toBe(2);
    expect(byDate.get('2026-03-02')).toBe(1);
    expect(byDate.get('2026-01-19')).toBe(0);
    // The old play still counts everywhere else.
    expect(summary.plays).toBe(4);
    expect(weeklyCounts([], NOW, 0, 0)).toEqual([]);
  });

  it('reports sources only when a play named one', () => {
    const unreported = summarize([entry(), entry()], NOW, 0);
    expect(unreported.hasSourceData).toBe(false);
    expect(unreported.sources).toEqual([]);

    const mixed = summarize(
      [
        entry({ source: 'spotify' }),
        entry({ source: 'Spotify' }),
        entry({ source: 'local' }),
        entry()
      ],
      NOW,
      0
    );
    expect(mixed.hasSourceData).toBe(true);
    expect(mixed.sources).toEqual([
      { key: 'spotify', name: 'Spotify', count: 2 },
      { key: 'local', name: 'local', count: 1 }
    ]);
    expect(sourceCounts([entry()])).toEqual([]);
  });
});

describe('duration and label helpers', () => {
  it('splits a duration into hours and minutes', () => {
    expect(durationParts(0)).toEqual({ hours: 0, minutes: 0 });
    expect(durationParts(59_000)).toEqual({ hours: 0, minutes: 0 });
    expect(durationParts(90 * MINUTE)).toEqual({ hours: 1, minutes: 30 });
    expect(durationParts(Number.NaN)).toEqual({ hours: 0, minutes: 0 });
    expect(durationParts(-5)).toEqual({ hours: 0, minutes: 0 });
    expect(durationMinutes(90_000)).toBe(2);
    expect(durationMinutes(0)).toBe(0);
  });

  it('labels hours as HH:00', () => {
    expect(hourLabel(0)).toBe('00:00');
    expect(hourLabel(9)).toBe('09:00');
    expect(hourLabel(23)).toBe('23:00');
  });
});

/** A recording stub for the poster's 2D context. */
function recordingContext(widths: Record<string, number> = {}) {
  const calls: { op: string; args: unknown[] }[] = [];
  const ctx = {
    fillStyle: '',
    font: '',
    textBaseline: 'top',
    fillRect(...args: unknown[]) {
      calls.push({ op: 'fillRect', args });
    },
    fillText(...args: unknown[]) {
      calls.push({ op: 'fillText', args });
    },
    measureText(text: string) {
      return { width: widths[text] ?? text.length * 10 } as TextMetrics;
    }
  };
  return { ctx, calls };
}

describe('wrapped poster', () => {
  const data = {
    kicker: 'PresenceJam Wrapped',
    title: 'Your listening recap',
    subtitle: 'Last 30 days',
    rows: [
      { label: 'Plays', value: '128' },
      { label: 'Top artist', value: 'A Very Long Artist Name That Will Wrap' }
    ],
    footer: 'PresenceJam — local listening recap'
  };
  const palette = {
    background: 'black',
    surface: 'grey',
    text: 'white',
    muted: 'grey',
    accent: 'white'
  };

  it('paints a background, the accent spine and every value', () => {
    const { ctx, calls } = recordingContext();
    drawWrappedPoster(ctx as unknown as PosterContext, data, palette);
    expect(calls[0]).toEqual({ op: 'fillRect', args: [0, 0, 1080, 1350] });
    const texts = calls.filter((call) => call.op === 'fillText').map((call) => call.args[0]);
    expect(texts).toContain('PRESENCEJAM WRAPPED');
    expect(texts).toContain('Your listening recap');
    expect(texts).toContain('Last 30 days');
    expect(texts).toContain('PLAYS');
    expect(texts).toContain('128');
    expect(texts).toContain(data.footer);
  });

  it('wraps long values instead of running off the card', () => {
    const { ctx, calls } = recordingContext();
    drawWrappedPoster(ctx as unknown as PosterContext, data, palette);
    const valueWidths = calls
      .filter((call) => call.op === 'fillText' && String(call.args[0]).startsWith('A Very Long'))
      .map((call) => ctx.measureText(String(call.args[0])).width);
    expect(valueWidths.length).toBeGreaterThan(0);
    for (const width of valueWidths) expect(width).toBeLessThanOrEqual(1080);
  });

  it('truncates with an ellipsis when a single line cannot fit', () => {
    const { ctx } = recordingContext();
    const lines = wrapLines(ctx as unknown as PosterContext, 'one two three four five', 1, 2);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines[lines.length - 1].endsWith('…')).toBe(true);
  });

  it('returns no lines for empty text or a zero line budget', () => {
    const { ctx } = recordingContext();
    expect(wrapLines(ctx as unknown as PosterContext, '   ', 100, 2)).toEqual([]);
    expect(wrapLines(ctx as unknown as PosterContext, 'text', 100, 0)).toEqual([]);
  });

  it('names the file after a validated date only', () => {
    expect(posterFileName('2026-03-15')).toBe('presencejam-wrapped-2026-03-15.png');
    expect(posterFileName('../../etc/passwd')).toBe('presencejam-wrapped-recap.png');
    expect(posterFileName('')).toBe('presencejam-wrapped-recap.png');
  });
});
