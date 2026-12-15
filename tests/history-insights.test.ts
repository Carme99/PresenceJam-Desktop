/**
 * V6-08 — History page pure maths.
 *
 * Filters, day grouping, summary stats, the weekly recap and the two export
 * helpers, all driven with an explicit `nowMs` so no test depends on the wall
 * clock or the machine's time zone beyond "local days are local".
 */
import { describe, it, expect } from 'vitest';
import {
  buildWeeklyRecap,
  distinctArtists,
  durationParts,
  entrySourceBucket,
  filterEntries,
  formatClockDuration,
  groupByDay,
  localDayKey,
  sortNewestFirst,
  startOfLocalDay,
  startOfLocalWeek,
  startedAtMs,
  summarise
} from '#lib/utils/historyInsights';
import { downloadBlob, historyExportFilename } from '#lib/utils/download';
import { recapImageFilename, readRecapPalette } from '#lib/utils/historyRecapImage';
import type { ListeningEntry } from '#lib/types-generated/ListeningEntry';

function entry(overrides: Partial<ListeningEntry> & { started_at: string }): ListeningEntry {
  return {
    title: 'A Track',
    artist: 'An Artist',
    album: null,
    context: null,
    device: null,
    duration_ms: null,
    track_id: null,
    source: null,
    ...overrides
  };
}

/** Local wall-clock ISO instant for a given local day/hour. */
function localIso(year: number, month: number, day: number, hour = 12, minute = 0): string {
  return new Date(year, month - 1, day, hour, minute, 0, 0).toISOString();
}

const NOW = new Date(2026, 4, 14, 15, 0, 0, 0).getTime(); // Thu 14 May 2026, local

describe('startedAtMs / sortNewestFirst', () => {
  it('parses instants and parks unparsable ones last', () => {
    expect(startedAtMs(entry({ started_at: '2026-01-01T00:00:00Z' }))).toBe(
      Date.parse('2026-01-01T00:00:00Z')
    );
    expect(Number.isNaN(startedAtMs(entry({ started_at: 'not-a-date' })))).toBe(true);
  });

  it('sorts newest first and keeps unparsable entries stable at the end', () => {
    const sorted = sortNewestFirst([
      entry({ started_at: 'nope', title: 'bad one' }),
      entry({ started_at: '2026-01-01T10:00:00Z', title: 'older' }),
      entry({ started_at: 'also bad', title: 'bad two' }),
      entry({ started_at: '2026-01-02T10:00:00Z', title: 'newer' })
    ]);
    expect(sorted.map((e) => e.title)).toEqual(['newer', 'older', 'bad one', 'bad two']);
  });
});

describe('entrySourceBucket', () => {
  it('buckets a missing source onto the Spotify poll hook', () => {
    expect(entrySourceBucket(entry({ started_at: '2026-01-01T00:00:00Z' }))).toBe('spotify');
    expect(
      entrySourceBucket(entry({ started_at: '2026-01-01T00:00:00Z', source: '  ' }))
    ).toBe('spotify');
  });

  it('recognises Spotify and the local media-session sources', () => {
    for (const source of ['spotify', 'Spotify API', 'SPOTIFY']) {
      expect(entrySourceBucket(entry({ started_at: '2026-01-01T00:00:00Z', source }))).toBe(
        'spotify'
      );
    }
    for (const source of ['mpris', 'smtc', 'this-computer', 'local']) {
      expect(entrySourceBucket(entry({ started_at: '2026-01-01T00:00:00Z', source }))).toBe(
        'computer'
      );
    }
  });
});

describe('filterEntries', () => {
  const entries = [
    entry({
      started_at: localIso(2026, 5, 14, 9),
      title: 'Morning Song',
      artist: 'Alpha',
      album: 'First Light'
    }),
    entry({
      started_at: localIso(2026, 5, 10, 9),
      title: 'Mid Week',
      artist: 'Beta',
      album: 'Second'
    }),
    entry({
      started_at: localIso(2026, 3, 1, 9),
      title: 'Ancient Track',
      artist: 'Gamma',
      album: 'Old',
      source: 'mpris'
    })
  ];

  it('matches the query against title, artist and album, case-insensitively', () => {
    const run = (query: string) =>
      filterEntries(entries, { query, range: 'all', source: 'all', nowMs: NOW }).map(
        (e) => e.title
      );
    expect(run('morning')).toEqual(['Morning Song']);
    expect(run('BETA')).toEqual(['Mid Week']);
    expect(run('old')).toEqual(['Ancient Track']);
    expect(run('nothing here')).toEqual([]);
    expect(run('   ')).toEqual(['Morning Song', 'Mid Week', 'Ancient Track']);
  });

  it('drops entries outside the range window', () => {
    expect(
      filterEntries(entries, { query: '', range: '7', source: 'all', nowMs: NOW }).map(
        (e) => e.title
      )
    ).toEqual(['Morning Song', 'Mid Week']);
    expect(
      filterEntries(entries, { query: '', range: '30', source: 'all', nowMs: NOW }).map(
        (e) => e.title
      )
    ).toEqual(['Morning Song', 'Mid Week']);
    expect(
      filterEntries(entries, { query: '', range: 'all', source: 'all', nowMs: NOW })
    ).toHaveLength(3);
  });

  it('excludes an entry with no usable instant from a bounded range', () => {
    const withBad = [...entries, entry({ started_at: 'not-a-date', title: 'Broken' })];
    expect(
      filterEntries(withBad, { query: '', range: '7', source: 'all', nowMs: NOW }).map(
        (e) => e.title
      )
    ).toEqual(['Morning Song', 'Mid Week']);
    expect(
      filterEntries(withBad, { query: '', range: 'all', source: 'all', nowMs: NOW })
    ).toHaveLength(4);
  });

  it('separates Spotify from this computer', () => {
    expect(
      filterEntries(entries, { query: '', range: 'all', source: 'computer', nowMs: NOW }).map(
        (e) => e.title
      )
    ).toEqual(['Ancient Track']);
    expect(
      filterEntries(entries, { query: '', range: 'all', source: 'spotify', nowMs: NOW }).map(
        (e) => e.title
      )
    ).toEqual(['Morning Song', 'Mid Week']);
  });
});

describe('day grouping', () => {
  it('groups by local day, newest day first, plays newest first', () => {
    const groups = groupByDay([
      entry({ started_at: localIso(2026, 5, 13, 8), title: 'Yesterday early' }),
      entry({ started_at: localIso(2026, 5, 14, 18), title: 'Today late' }),
      entry({ started_at: localIso(2026, 5, 14, 7), title: 'Today early' }),
      entry({ started_at: localIso(2026, 5, 13, 22), title: 'Yesterday late' })
    ]);
    expect(groups.map((g) => g.key)).toEqual([
      localDayKey(startOfLocalDay(new Date(2026, 4, 14).getTime())),
      localDayKey(startOfLocalDay(new Date(2026, 4, 13).getTime()))
    ]);
    expect(groups[0].entries.map((e) => e.title)).toEqual(['Today late', 'Today early']);
    expect(groups[1].entries.map((e) => e.title)).toEqual(['Yesterday late', 'Yesterday early']);
  });

  it('collects unparsable instants into a single trailing unknown bucket', () => {
    const groups = groupByDay([
      entry({ started_at: 'bad', title: 'bad one' }),
      entry({ started_at: localIso(2026, 5, 14, 9) }),
      entry({ started_at: 'worse', title: 'bad two' })
    ]);
    expect(groups.map((g) => g.key)).toEqual([
      localDayKey(startOfLocalDay(new Date(2026, 4, 14).getTime())),
      'unknown'
    ]);
    expect(groups[1].entries).toHaveLength(2);
    expect(Number.isNaN(groups[1].startMs)).toBe(true);
  });
});

describe('summarise', () => {
  it('counts plays, distinct artists and only the durations that were reported', () => {
    const summary = summarise([
      entry({ started_at: localIso(2026, 5, 14, 9), artist: 'Alpha', duration_ms: 180_000 }),
      entry({ started_at: localIso(2026, 5, 14, 10), artist: 'alpha ', duration_ms: 120_000 }),
      entry({ started_at: localIso(2026, 5, 13, 10), artist: 'Beta', duration_ms: null })
    ]);
    expect(summary.plays).toBe(3);
    expect(summary.artistCount).toBe(2);
    expect(summary.durationMs).toBe(300_000);
    expect(summary.timedPlays).toBe(2);
  });

  it('reports no duration rather than inventing one', () => {
    const summary = summarise([
      entry({ started_at: localIso(2026, 5, 14, 9) }),
      entry({ started_at: localIso(2026, 5, 14, 10), duration_ms: 0 })
    ]);
    expect(summary.durationMs).toBe(0);
    expect(summary.timedPlays).toBe(0);
  });

  it('finds the busiest day, first one winning a tie', () => {
    const summary = summarise([
      entry({ started_at: localIso(2026, 5, 12, 9) }),
      entry({ started_at: localIso(2026, 5, 13, 9) }),
      entry({ started_at: localIso(2026, 5, 13, 10) })
    ]);
    expect(summary.busiestDay?.count).toBe(2);
    expect(summary.busiestDay?.key).toBe(
      localDayKey(startOfLocalDay(new Date(2026, 4, 13).getTime()))
    );
  });

  it('returns no busiest day for an empty list', () => {
    expect(summarise([]).busiestDay).toBeNull();
    expect(summarise([]).plays).toBe(0);
  });
});

describe('distinctArtists', () => {
  it('de-duplicates case-insensitively and skips blanks', () => {
    expect(
      distinctArtists([
        entry({ started_at: '2026-01-01T00:00:00Z', artist: 'Alpha' }),
        entry({ started_at: '2026-01-01T00:00:00Z', artist: ' alpha ' }),
        entry({ started_at: '2026-01-01T00:00:00Z', artist: '   ' }),
        entry({ started_at: '2026-01-01T00:00:00Z', artist: 'Beta' })
      ])
    ).toEqual(['Alpha', 'Beta']);
  });
});

describe('weekly recap', () => {
  it('starts the week on local Monday 00:00', () => {
    // 2026-05-14 is a Thursday; the Monday of that week is 2026-05-11.
    const monday = startOfLocalWeek(NOW);
    expect(monday).toBe(new Date(2026, 4, 11, 0, 0, 0, 0).getTime());
    // A Sunday belongs to the week that started six days earlier.
    const sunday = new Date(2026, 4, 17, 12, 0, 0, 0).getTime();
    expect(startOfLocalWeek(sunday)).toBe(monday);
  });

  it('totals only this week, ranks artists/tracks and fills the hour clock', () => {
    const recap = buildWeeklyRecap(
      [
        entry({
          started_at: localIso(2026, 5, 11, 9),
          title: 'Song A',
          artist: 'Alpha',
          duration_ms: 200_000
        }),
        entry({
          started_at: localIso(2026, 5, 12, 9),
          title: 'Song A',
          artist: 'Alpha',
          duration_ms: 200_000
        }),
        entry({
          started_at: localIso(2026, 5, 13, 21),
          title: 'Song B',
          artist: 'Beta',
          duration_ms: null
        }),
        // Previous week: outside the recap.
        entry({ started_at: localIso(2026, 5, 4, 9), title: 'Old', artist: 'Gamma' })
      ],
      NOW
    );
    expect(recap.weekStart).toBe(new Date(2026, 4, 11, 0, 0, 0, 0).getTime());
    expect(recap.weekEnd).toBe(new Date(2026, 4, 18, 0, 0, 0, 0).getTime());
    expect(recap.plays).toBe(3);
    expect(recap.durationMs).toBe(400_000);
    expect(recap.timedPlays).toBe(2);
    expect(recap.artistCount).toBe(2);
    expect(recap.topArtists).toEqual([
      { name: 'Alpha', count: 2 },
      { name: 'Beta', count: 1 }
    ]);
    expect(recap.topTracks[0]).toEqual({ title: 'Song A', artist: 'Alpha', count: 2 });
    expect(recap.hours[9]).toBe(2);
    expect(recap.hours[21]).toBe(1);
    expect(recap.hours.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('limits the rankings and stays empty for a quiet week', () => {
    const recap = buildWeeklyRecap([], NOW);
    expect(recap.plays).toBe(0);
    expect(recap.topArtists).toEqual([]);
    expect(recap.topTracks).toEqual([]);
    expect(recap.hours).toHaveLength(24);
    expect(recap.hours.every((count) => count === 0)).toBe(true);
  });

  it('honours the ranking limit', () => {
    const recap = buildWeeklyRecap(
      ['A', 'B', 'C', 'D'].map((artist, index) =>
        entry({ started_at: localIso(2026, 5, 12, 9 + index), artist, title: `T${index}` })
      ),
      NOW,
      2
    );
    expect(recap.topArtists).toHaveLength(2);
    expect(recap.topTracks).toHaveLength(2);
  });
});

describe('duration formatting', () => {
  it('renders m:ss for a track length and an em dash when absent', () => {
    expect(formatClockDuration(185_000)).toBe('3:05');
    expect(formatClockDuration(59_000)).toBe('0:59');
    expect(formatClockDuration(null)).toBe('—');
    expect(formatClockDuration(0)).toBe('—');
    expect(formatClockDuration(undefined)).toBe('—');
  });

  it('splits a total into whole hours and minutes', () => {
    expect(durationParts(3_600_000)).toEqual({ hours: 1, minutes: 0 });
    expect(durationParts(5_400_000)).toEqual({ hours: 1, minutes: 30 });
    expect(durationParts(90_000)).toEqual({ hours: 0, minutes: 2 });
    expect(durationParts(0)).toEqual({ hours: 0, minutes: 0 });
  });
});

describe('export filenames', () => {
  it('dates the recap PNG by the week Monday', () => {
    expect(recapImageFilename(new Date(2026, 4, 11).getTime())).toBe(
      'presencejam-week-2026-05-11.png'
    );
  });

  it('dates a history export by the export day', () => {
    expect(historyExportFilename('json', new Date(2026, 0, 2).getTime())).toBe(
      'presencejam-history-2026-01-02.json'
    );
    expect(historyExportFilename('csv', new Date(2026, 0, 2).getTime())).toBe(
      'presencejam-history-2026-01-02.csv'
    );
  });
});

describe('downloadBlob', () => {
  it('creates an object URL, clicks a download anchor and revokes the URL', () => {
    const clicks: Array<{ href: string; download: string }> = [];
    const removed: string[] = [];
    const doc = {
      body: {
        appendChild: (node: { href: string; download: string }) => {
          clicks.push({ href: node.href, download: node.download });
          return node;
        }
      },
      createElement: () => ({
        href: '',
        download: '',
        rel: '',
        style: { display: '' },
        click() {
          /* recorded by appendChild */
        },
        remove() {
          removed.push('anchor');
        }
      })
    } as unknown as Document;
    const url = {
      createObjectURL: () => 'blob:presencejam',
      revokeObjectURL: () => undefined
    };
    expect(downloadBlob(new Blob(['x']), 'recap.png', { doc, url })).toBe(true);
    expect(clicks).toEqual([{ href: 'blob:presencejam', download: 'recap.png' }]);
    expect(removed).toEqual(['anchor']);
  });

  it('reports failure when the environment cannot create an object URL', () => {
    const doc = { body: { appendChild: () => undefined }, createElement: () => ({}) } as unknown as Document;
    const url = {
      createObjectURL: () => {
        throw new Error('blocked');
      },
      revokeObjectURL: () => undefined
    };
    expect(downloadBlob(new Blob(['x']), 'recap.png', { doc, url })).toBe(false);
  });
});

describe('readRecapPalette', () => {
  it('falls back to the Studio dark tokens when a property is missing', () => {
    const root = {
      style: undefined
    } as unknown as HTMLElement;
    // jsdom has no custom properties on the document element here, so every
    // read falls through to the documented dark defaults.
    const palette = readRecapPalette(root);
    expect(palette.background).toMatch(/^#|rgb/);
    expect(palette.foreground).toMatch(/^#|rgb/);
  });
});
