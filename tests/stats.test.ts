/**
 * V6-12 — the pure aggregation layer behind Stats and Wrapped.
 *
 * These helpers are the whole data contract of the feature: everything the
 * page prints is derived here from the local listening history, so the tests
 * pin the honesty rules (only known durations are summed, malformed entries
 * are dropped) and the determinism rules (count desc, name asc, earliest
 * bucket on a tie) rather than the rendering.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  calendarDateLabel,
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

// Local-time bucketing reads the host time zone, so pin it to UTC for every
// test; the DST cases below switch it inside `withTZ` and restore it.
let savedTZ: string | undefined;
beforeEach(() => {
  savedTZ = process.env.TZ;
  process.env.TZ = 'UTC';
});
afterEach(() => {
  if (savedTZ === undefined) delete process.env.TZ;
  else process.env.TZ = savedTZ;
});

/** Run `fn` with a deterministic host time zone, restoring the previous one. */
function withTZ(tz: string, fn: () => void): void {
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try {
    fn();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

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
  it('derives local day indices from the instant’s own local date', () => {
    const late = Date.parse('2026-03-15T23:30:00Z');
    const afterUtcMidnight = Date.parse('2026-03-16T02:30:00Z');
    withTZ('America/New_York', () => {
      // 23:30 UTC is still 15 March in New York (19:30 EDT)…
      expect(dayIndexOf(late)).toBe(dayIndexOf(Date.parse('2026-03-15T12:00:00Z')));
      // …and 02:30 UTC on the 16th is still 22:30 on the 15th locally.
      expect(dayIndexOf(afterUtcMidnight)).toBe(dayIndexOf(late));
      expect(dateOfDayIndex(dayIndexOf(late))).toBe('2026-03-15');
    });
    withTZ('UTC', () => {
      expect(dateOfDayIndex(dayIndexOf(afterUtcMidnight))).toBe('2026-03-16');
    });
  });

  it('reads hours in local time', () => {
    const instant = Date.parse('2026-03-15T23:30:00Z');
    withTZ('UTC', () => expect(hourOf(instant)).toBe(23));
    // 15 March 2026 is EDT (UTC-4) in New York.
    withTZ('America/New_York', () => expect(hourOf(instant)).toBe(19));
    // January is EST (UTC-5): 00:30 UTC is 19:30 the previous evening.
    withTZ('America/New_York', () =>
      expect(hourOf(Date.parse('2026-01-15T00:30:00Z'))).toBe(19)
    );
  });

  it('finds the Monday that starts a week', () => {
    const sunday = dayIndexOf(NOW);
    const monday = weekStartDayIndex(sunday);
    expect(dateOfDayIndex(monday)).toBe('2026-03-09');
    expect(dateOfDayIndex(weekStartDayIndex(monday))).toBe('2026-03-09');
    expect(dateOfDayIndex(weekStartDayIndex(monday + 6))).toBe('2026-03-09');
    expect(dateOfDayIndex(weekStartDayIndex(monday + 7))).toBe('2026-03-16');
  });

  it('buckets hours correctly across a spring-forward DST transition', () => {
    // America/New_York springs forward on 2026-03-08: 02:00 EST becomes 03:00 EDT.
    withTZ('America/New_York', () => {
      const at = (iso: string) => entry({ startedAt: Date.parse(iso) });
      const entries = [
        at('2026-03-08T04:30:00Z'), // 23:30 EST on 7 Mar
        at('2026-03-08T05:30:00Z'), // 00:30 EST on 8 Mar
        at('2026-03-08T06:30:00Z'), // 01:30 EST on 8 Mar
        at('2026-03-08T07:30:00Z') // 03:30 EDT on 8 Mar (02:00 does not exist)
      ];
      const hourly = summarize(entries, NOW).hourly;
      expect(hourly[23]).toBe(1);
      expect(hourly[0]).toBe(1);
      expect(hourly[1]).toBe(1);
      expect(hourly[2]).toBe(0);
      expect(hourly[3]).toBe(1);

      // The day before the transition belongs to 7 March despite the later
      // (summer) offset: a fixed EDT offset would have moved it to 8 March.
      const days = summarize(entries, NOW);
      expect(days.busiestDay).toEqual({ date: '2026-03-08', count: 3 });
      expect(dayIndexOf(entries[0].startedAt)).toBe(
        dayIndexOf(Date.parse('2026-03-07T12:00:00Z'))
      );
    });
  });

  it('buckets days, hours and weeks correctly across a fall-back transition', () => {
    // America/New_York falls back on 2026-11-01: 02:00 EDT becomes 01:00 EST.
    withTZ('America/New_York', () => {
      const at = (iso: string) => entry({ startedAt: Date.parse(iso) });
      const entries = [
        at('2026-11-01T04:30:00Z'), // 00:30 EDT on 1 Nov
        at('2026-11-01T05:30:00Z'), // 01:30 EDT on 1 Nov
        at('2026-11-01T06:30:00Z'), // 01:30 EST on 1 Nov (repeated hour)
        at('2026-11-01T07:30:00Z') // 02:30 EST on 1 Nov
      ];
      const now = Date.parse('2026-11-02T12:00:00Z');
      const summary = summarize(entries, now);
      expect(summary.hourly[0]).toBe(1);
      expect(summary.hourly[1]).toBe(2);
      expect(summary.hourly[2]).toBe(1);
      expect(summary.busiestDay).toEqual({ date: '2026-11-01', count: 4 });

      // A Sunday-evening local play stays in its own (previous) week when the
      // local date is the day before the transition.
      const sundayLate = entry({ startedAt: Date.parse('2026-10-31T04:30:00Z') }); // 00:30 EDT 31 Oct
      const weeks = weeklyCounts([sundayLate], now);
      const byDate = new Map(weeks.map((week) => [week.date, week.count]));
      expect(byDate.get('2026-10-26')).toBe(1);
      expect(summary.weekly.find((week) => week.date === '2026-10-26')?.count).toBe(4);
    });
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
    const summary = summarize([], NOW);
    // Explicit fields (not a self-referential copy of emptySummary), then the
    // weekly buckets spelled out separately so the dates and counts are pinned.
    expect(summary.plays).toBe(0);
    expect(summary.knownDurationMs).toBe(0);
    expect(summary.knownDurationEntries).toBe(0);
    expect(summary.distinctArtists).toBe(0);
    expect(summary.distinctTracks).toBe(0);
    expect(summary.topArtists).toEqual([]);
    expect(summary.topTracks).toEqual([]);
    expect(summary.hourly).toEqual(new Array(24).fill(0));
    expect(summary.peakHour).toBeNull();
    expect(summary.busiestDay).toBeNull();
    expect(summary.sources).toEqual([]);
    expect(summary.hasSourceData).toBe(false);
    expect(summary.weekly).toEqual([
      { startDay: 20472, date: '2026-01-19', count: 0 },
      { startDay: 20479, date: '2026-01-26', count: 0 },
      { startDay: 20486, date: '2026-02-02', count: 0 },
      { startDay: 20493, date: '2026-02-09', count: 0 },
      { startDay: 20500, date: '2026-02-16', count: 0 },
      { startDay: 20507, date: '2026-02-23', count: 0 },
      { startDay: 20514, date: '2026-03-02', count: 0 },
      { startDay: 20521, date: '2026-03-09', count: 0 }
    ]);
    expect(summary.weekly).toHaveLength(WEEK_COUNT);
    expect(emptySummary().weekly).toEqual([]);
  });

  it('sums only the known durations and reports the coverage', () => {
    const summary = summarize(
      [
        entry({ durationMs: 180_000 }),
        entry({ durationMs: 120_000 }),
        entry({ durationMs: null }),
        entry({ durationMs: null })
      ],
      NOW
    );
    expect(summary.plays).toBe(4);
    expect(summary.knownDurationMs).toBe(300_000);
    expect(summary.knownDurationEntries).toBe(2);
    expect(durationCoverage(summary)).toBe(0.5);
  });

  it('never implies a duration when nothing reported one', () => {
    const summary = summarize([entry({ durationMs: null })], NOW);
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
      NOW
    );
    expect(summary.distinctArtists).toBe(2);
    expect(summary.distinctTracks).toBe(2);
  });

  it('buckets plays into the local 24-hour clock', () => {
    const at = (iso: string) => entry({ startedAt: Date.parse(iso) });
    const summary = summarize(
      [at('2026-03-15T08:00:00Z'), at('2026-03-15T08:30:00Z'), at('2026-03-15T21:00:00Z')],
      NOW
    );
    expect(summary.hourly).toHaveLength(24);
    expect(summary.hourly[8]).toBe(2);
    expect(summary.hourly[21]).toBe(1);
    expect(summary.peakHour).toBe(8);

    // Same instants read in a +60-minute zone: the clock is 09:00 and 22:00.
    withTZ('Etc/GMT-1', () => {
      const shifted = summarize(
        [at('2026-03-15T08:00:00Z'), at('2026-03-15T08:30:00Z'), at('2026-03-15T21:00:00Z')],
        NOW
      );
      expect(shifted.hourly[9]).toBe(2);
      expect(shifted.peakHour).toBe(9);
    });
  });

  it('picks the earliest hour and day on a tie', () => {
    const summary = summarize(
      [
        entry({ startedAt: Date.parse('2026-03-10T05:00:00Z') }),
        entry({ startedAt: Date.parse('2026-03-12T19:00:00Z') }),
        entry({ startedAt: Date.parse('2026-03-14T09:00:00Z') })
      ],
      NOW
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
      NOW
    );
    const byDate = new Map(summary.weekly.map((week) => [week.date, week.count]));
    expect(summary.weekly).toHaveLength(8);
    expect(byDate.get('2026-03-09')).toBe(2);
    expect(byDate.get('2026-03-02')).toBe(1);
    expect(byDate.get('2026-01-19')).toBe(0);
    // The old play still counts everywhere else.
    expect(summary.plays).toBe(4);
    expect(weeklyCounts([], NOW, 0)).toEqual([]);
  });

  it('reports sources only when a play named one', () => {
    const unreported = summarize([entry(), entry()], NOW);
    expect(unreported.hasSourceData).toBe(false);
    expect(unreported.sources).toEqual([]);

    const mixed = summarize(
      [
        entry({ source: 'spotify' }),
        entry({ source: 'Spotify' }),
        entry({ source: 'local' }),
        entry()
      ],
      NOW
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

  it('formats a YYYY-MM-DD calendar date without shifting a day west of UTC', () => {
    const original = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      // A plain local formatter would read this as 14 Mar in New York; the
      // label must keep the calendar date the bucket name carries.
      expect(calendarDateLabel('2026-03-15', 'en')).toBe('Mar 15');
      expect(calendarDateLabel('2026-01-01', 'en')).toBe('Jan 1');
      expect(calendarDateLabel('2026-12-31', 'en')).toBe('Dec 31');
      expect(calendarDateLabel('not-a-date', 'en')).toBe('not-a-date');
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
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

  it('splits an unbroken overlong token so every painted right edge stays inside the column', () => {
    const width = 1080;
    const height = 1350;
    const pad = Math.round(width * 0.083);
    const token = 'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz';
    expect(token).not.toContain(' ');
    const { ctx, calls } = proportionalContext();
    drawWrappedPoster(
      ctx as unknown as PosterContext,
      {
        ...data,
        rows: [{ label: 'Top artist', value: token }]
      },
      palette
    );
    const texts = calls.filter((call) => call.op === 'text');
    expect(texts.length).toBeGreaterThan(0);
    // The token was broken into several lines, never painted whole.
    expect(texts.map((call) => call.text)).not.toContain(token);
    expect(
      texts.filter((call) => {
        const text = call.text ?? '';
        const trimmed = text.endsWith('…') ? text.slice(0, -1) : text;
        return trimmed.length > 1 && token.includes(trimmed);
      }).length
    ).toBeGreaterThan(1);
    for (const call of texts) {
      expect(call.x).toBeGreaterThanOrEqual(pad);
      expect((call.x ?? 0) + (call.width ?? 0)).toBeLessThanOrEqual(width - pad + 0.001);
    }
  });

  it('truncates with an ellipsis when a single line cannot fit', () => {
    const { ctx } = recordingContext();
    const lines = wrapLines(ctx as unknown as PosterContext, 'one two three four five', 1, 2);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines[lines.length - 1].endsWith('…')).toBe(true);
  });

  it('adds an ellipsis when maxLines drops lines whose last kept line fits', () => {
    // Char width is 10, so width 40 fits four characters: each word fits on
    // its own, but only two of the four lines survive maxLines = 2.
    const { ctx } = recordingContext();
    const lines = wrapLines(ctx as unknown as PosterContext, 'aaaa bbbb cccc dddd', 40, 2);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('aaaa');
    expect(lines[1].endsWith('…')).toBe(true);
    for (const line of lines) {
      expect(ctx.measureText(line).width).toBeLessThanOrEqual(40);
    }
  });

  it('adds an ellipsis when an overlong token splits into more chunks than maxLines', () => {
    // 10-char token at width 30 (3 chars per line) needs 4 chunks; only 2 fit.
    const { ctx } = recordingContext();
    const lines = wrapLines(ctx as unknown as PosterContext, 'ABCDEFGHIJ', 30, 2);
    expect(lines).toHaveLength(2);
    expect(lines[lines.length - 1].endsWith('…')).toBe(true);
    for (const line of lines) {
      expect(ctx.measureText(line).width).toBeLessThanOrEqual(30);
    }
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

/** A context whose measureText is proportional to the active font size. */
function proportionalContext() {
  const calls: {
    op: 'text' | 'rect';
    text?: string;
    x: number;
    y: number;
    width?: number;
    height?: number;
    fontSize?: number;
  }[] = [];
  const sizeOf = (font: string): number => Number(/(\d+)px/.exec(font)?.[1] ?? 0);
  const measure = (text: string, fontSize: number): number => text.length * fontSize * 0.58;
  const ctx = {
    fillStyle: '',
    font: '',
    textBaseline: 'top',
    fillRect(x: number, y: number, width: number, height: number) {
      calls.push({ op: 'rect', x, y, width, height });
    },
    fillText(text: string, x: number, y: number) {
      const fontSize = sizeOf(ctx.font);
      calls.push({ op: 'text', text, x, y, width: measure(text, fontSize), fontSize });
    },
    measureText(text: string) {
      return { width: measure(text, sizeOf(ctx.font)) } as TextMetrics;
    }
  };
  return { ctx, calls };
}

describe('wrapped poster — localized two-line layout', () => {
  const palette = {
    background: 'black',
    surface: 'grey',
    text: 'white',
    muted: 'grey',
    accent: 'white'
  };
  const localized = {
    kicker: 'PresenceJam Récapitulatif',
    title: 'Votre récapitulatif d’écoute de l’année dernière',
    subtitle: 'Les trente derniers jours',
    rows: [
      { label: 'Nombre de lectures', value: '1 284' },
      {
        label: 'Artiste principal',
        value: 'Un nom d’artiste particulièrement long qui doit passer sur deux lignes'
      },
      {
        label: 'Titre principal',
        value: 'Un titre de chanson très long — avec un artiste tout aussi long'
      },
      { label: 'Heure la plus active', value: '08:00' },
      { label: 'Jour le plus actif', value: '15 mars' },
      { label: 'Source principale', value: 'Spotify' },
      { label: 'Durée d’écoute connue', value: '42 h 17 min' }
    ],
    footer: 'PresenceJam — local listening recap'
  };

  it('keeps every line inside the content width and above the footer', () => {
    const width = 1080;
    const height = 1350;
    const pad = Math.round(width * 0.083);
    const { ctx, calls } = proportionalContext();
    drawWrappedPoster(ctx as unknown as PosterContext, localized, palette);

    const texts = calls.filter((call) => call.op === 'text');
    expect(texts.length).toBeGreaterThan(0);
    // The long localized title and values really did wrap onto two lines.
    expect(texts.map((call) => call.text)).not.toContain(localized.title);
    expect(texts.map((call) => call.text)).not.toContain(localized.rows[1].value);

    for (const call of texts) {
      expect(call.y).toBeGreaterThanOrEqual(0);
      expect(call.y).toBeLessThanOrEqual(height - 26);
      expect(call.x).toBeGreaterThanOrEqual(pad);
      // Not merely <= 1080: the right edge must sit inside the padded content
      // column, like the left edge does.
      expect((call.x ?? 0) + (call.width ?? 0)).toBeLessThanOrEqual(width - pad + 0.001);
    }

    // Footer lines are the ones anchored at the bottom; every other text line
    // must end above the footer block with the reserved gap.
    const footerTexts = texts.filter(
      (call) =>
        (call.text ?? '').split(/\s+/).every((word) =>
          ['PresenceJam', '—', 'local', 'listening', 'recap'].includes(word.replace(/,$/, ''))
        ) && (call.y ?? 0) > 900
    );
    expect(footerTexts.length).toBeGreaterThan(0);
    const footerTop = Math.min(...footerTexts.map((call) => call.y ?? 0));
    for (const call of texts) {
      if (footerTexts.includes(call)) continue;
      expect(call.y).toBeLessThanOrEqual(footerTop - 24);
    }

    // Dividers also stay inside the content column and above the footer.
    for (const rule of calls.filter((call) => call.op === 'rect' && call.y > 0)) {
      expect(rule.x).toBeGreaterThanOrEqual(pad);
      expect((rule.x ?? 0) + (rule.width ?? 0)).toBeLessThanOrEqual(width - pad + 0.001);
      expect(rule.y).toBeLessThanOrEqual(footerTop - 24);
    }
  });
});
