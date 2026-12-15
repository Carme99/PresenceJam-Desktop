/**
 * V6-08 — Studio History page.
 *
 * The page owns four things this suite pins down: the day-grouped timeline and
 * its client-side filters, the honest summary stats, the weekly recap with its
 * in-app PNG export, and the destructive/retention actions against the V6-11
 * listening-history commands. The pure maths lives in
 * `history-insights.test.ts`; this file drives the component.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import History from '#lib/components/History.svelte';
import { configStore, defaultConfig } from '#lib/stores/config';
import { i18n, t, type TKey } from '#lib/i18n';
import { localDayKey, startOfLocalWeek } from '#lib/utils/historyInsights';
import type { AppConfig } from '#lib/types';
import type { ListeningEntry } from '#lib/types-generated/ListeningEntry';
import type { ListeningHistorySnapshot } from '#lib/types-generated/ListeningHistorySnapshot';

type InvokeArgs = Record<string, unknown> | undefined;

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

/**
 * Fixtures are anchored to the current local week, not a fixed calendar date:
 * the page asks the real clock for "this week" and for the date-range cutoff, so
 * a hardcoded May 2026 fixture would land outside both on any other day.
 */
const WEEK_START = startOfLocalWeek(Date.now());
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function at(ms: number): string {
  return new Date(ms).toISOString();
}

// Tuesday of the current week: newer than the Monday play, so the timeline's
// first day group is predictable whichever day of the week the suite runs on.
const NEWEST_DAY = WEEK_START + DAY_MS;
const TODAY_PLAY = NEWEST_DAY + 9 * HOUR_MS;
const TODAY_SECOND = NEWEST_DAY + 8 * HOUR_MS;
const MIDWEEK_PLAY = WEEK_START + 20 * HOUR_MS;
const OLD_PLAY = WEEK_START - 60 * DAY_MS;

let snapshot: ListeningHistorySnapshot;
let storeConfig: AppConfig;
let exportText: string;
let failNextLoad: boolean;

function configWithHistory(): AppConfig {
  const cfg = structuredClone(defaultConfig);
  cfg.history = { enabled: true, retention_days: 365, max_entries: 50_000 };
  return cfg;
}

beforeEach(() => {
  void i18n.set('en');
  storeConfig = configWithHistory();
  configStore.set(storeConfig);
  exportText = 'started_at,title\n2026-05-14T09:00:00Z,Morning Song\n';
  failNextLoad = false;
  snapshot = {
    entries: [
      entry({
        started_at: at(TODAY_PLAY),
        title: 'Morning Song',
        artist: 'Alpha',
        album: 'First Light',
        context: 'Focus Mix',
        device: 'Desk',
        duration_ms: 185_000
      }),
      entry({
        started_at: at(TODAY_SECOND),
        title: 'Second Song',
        artist: 'Beta',
        duration_ms: 120_000
      }),
      entry({
        started_at: at(MIDWEEK_PLAY),
        title: 'Older Song',
        artist: 'Gamma',
        duration_ms: null,
        source: 'mpris'
      }),
      entry({
        started_at: at(OLD_PLAY),
        title: 'Ancient Song',
        artist: 'Delta'
      })
    ],
    total: 4,
    enabled: true
  };

  invoke.mockReset();
  invoke.mockImplementation(async (command: string, args?: InvokeArgs) => {
    switch (command) {
      case 'get_listening_history': {
        if (failNextLoad) {
          failNextLoad = false;
          throw new Error('backend down');
        }
        return snapshot;
      }
      case 'update_config': {
        const patch = (args?.patch ?? {}) as { history?: Record<string, unknown> };
        if (patch.history) {
          storeConfig = {
            ...storeConfig,
            history: { ...storeConfig.history, ...patch.history }
          } as AppConfig;
        }
        return storeConfig;
      }
      case 'clear_listening_history':
        snapshot = { ...snapshot, entries: [], total: 0 };
        return null;
      case 'export_listening_history':
        return exportText;
      default:
        return undefined;
    }
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function statValue(container: HTMLElement, label: string): string | undefined {
  for (const stat of [...container.querySelectorAll('.ui-stat')]) {
    if (stat.querySelector('.ui-stat__label')?.textContent?.trim() === label) {
      return stat.querySelector('.ui-stat__value')?.textContent?.trim();
    }
  }
  return undefined;
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((button) =>
    button.textContent?.includes(text)
  ) as HTMLButtonElement | undefined;
}

function radio(container: HTMLElement, name: string, value: string): HTMLInputElement {
  const input = container.querySelector(`input[name="${name}"][value="${value}"]`);
  expect(input, `${name}=${value} radio`).not.toBeNull();
  return input as HTMLInputElement;
}

describe('History page opt-in and empty states', () => {
  it('shows the opt-in empty state when capture is off, and turns capture on', async () => {
    snapshot = { entries: [], total: 0, enabled: false };
    configStore.set({ ...storeConfig, history: { ...storeConfig.history, enabled: false } });
    const { container } = render(History);

    await waitFor(() => expect(container.textContent).toContain(t('history.disabledTitle')));
    expect(container.textContent).toContain(t('history.disabledBody'));
    // The switch reflects the snapshot, and the retention controls are still
    // reachable so the store can be configured before the first play.
    expect(
      (container.querySelector('.ui-switch__input') as HTMLInputElement).checked
    ).toBe(false);
    expect(container.querySelector('#history-retention-days')).not.toBeNull();

    const turnOn = buttonByText(container, t('history.disabledAction'));
    expect(turnOn).toBeTruthy();
    await fireEvent.click(turnOn as HTMLButtonElement);

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('update_config', {
        patch: { history: { enabled: true } }
      })
    );
    await waitFor(() =>
      expect((container.querySelector('.ui-switch__input') as HTMLInputElement).checked).toBe(true)
    );
  });

  it('shows the friendly empty state when capture is on but nothing is recorded', async () => {
    snapshot = { entries: [], total: 0, enabled: true };
    const onnavigate = vi.fn();
    const { container } = render(History, { props: { onnavigate } });

    await waitFor(() => expect(container.textContent).toContain(t('history.emptyTitle')));
    expect(container.textContent).toContain(t('history.emptyBody'));
    const go = buttonByText(container, t('history.goNow'));
    expect(go).toBeTruthy();
    await fireEvent.click(go as HTMLButtonElement);
    expect(onnavigate).toHaveBeenCalledWith('dashboard');
    // The heading contract the shell's navigation focus relies on.
    const heading = container.querySelector('h1[data-view-heading]') as HTMLElement;
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect((container.querySelector('.history') as HTMLElement).id).toBe('main-content');
  });

  it('keeps existing entries visible with a capture-off banner', async () => {
    snapshot = { ...snapshot, enabled: false };
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    expect(container.textContent).toContain(t('history.captureOffTitle'));
    expect(container.textContent).toContain(t('history.captureOffBody'));
  });
});

describe('History page error state', () => {
  it('shows the alert with details and recovers through Retry', async () => {
    failNextLoad = true;
    const { container } = render(History);

    await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.textContent).toContain(t('history.error'));
    expect(container.textContent).toContain(t('history.errorDetails'));
    const details = container.querySelector('.history__error details') as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector('.history__error-detail')?.textContent).toContain('backend down');

    const retry = buttonByText(container, t('history.retry'));
    await fireEvent.click(retry as HTMLButtonElement);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    expect(container.querySelector('.history__error')).toBeNull();
  });
});

describe('History page timeline', () => {
  it('renders local day headers and one row per play, newest first', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    const days = [...container.querySelectorAll('.day')];
    expect(days).toHaveLength(3);
    const firstHeader = days[0].querySelector('.day__header') as HTMLElement;
    expect(firstHeader.querySelector('time')?.getAttribute('datetime')).toBe(
      localDayKey(NEWEST_DAY)
    );
    expect(firstHeader.textContent).toContain(
      new Date(NEWEST_DAY).toLocaleDateString('en', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      })
    );
    expect(firstHeader.textContent).toContain(t('history.playCount_other').replace('{count}', '2'));

    const rows = [...days[0].querySelectorAll('.track')];
    expect(rows[0].querySelector('.track__title')?.textContent).toBe('Morning Song');
    expect(rows[0].querySelector('.track__artist')?.textContent).toBe('Alpha');
    expect(rows[0].querySelector('.track__meta')?.textContent).toBe('First Light · Focus Mix · Desk');
    expect(rows[0].querySelector('.track__duration')?.textContent).toBe('3:05');
    // Absent fields render nothing rather than an empty separator.
    expect(rows[1].querySelector('.track__meta')).toBeNull();
    expect(rows[1].querySelector('.track__duration')?.textContent).toBe('2:00');
    // A 9:00 local start formats through the active locale.
    expect(rows[0].querySelector('.track__time')?.textContent).toContain('09');
  });

  it('shows a coarse note when the backend holds more plays than were loaded', async () => {
    snapshot = { ...snapshot, total: 40 };
    const { container } = render(History);
    await waitFor(() => expect(container.textContent).toContain('Showing the latest 4 of 40'));
  });
});

describe('History page filters', () => {
  it('searches title, artist and album and reports the match count', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    expect(container.querySelector('.history__filter-summary')?.textContent?.trim()).toBe(
      '4 of 4 plays'
    );

    const input = container.querySelector('#history-search') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'beta' } });
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(1));
    expect(container.querySelector('.track__title')?.textContent).toBe('Second Song');
    expect(container.querySelector('.history__filter-summary')?.textContent?.trim()).toBe(
      '1 of 4 plays'
    );

    const clear = buttonByText(container, t('history.filtersClear'));
    await fireEvent.click(clear as HTMLButtonElement);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    expect(input.value).toBe('');
  });

  it('narrows by date range and shows the no-match state', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    await fireEvent.change(radio(container, 'history-range', '7'));
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(3));

    await fireEvent.change(radio(container, 'history-range', '30'));
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(3));

    const input = container.querySelector('#history-search') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'nothing matches this' } });
    await waitFor(() => expect(container.textContent).toContain(t('history.noMatchesTitle')));
    expect(container.textContent).toContain(t('history.noMatchesBody'));
  });

  it('filters plays by their recorded source, with unsourced plays as Unknown', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    await fireEvent.change(radio(container, 'history-source', 'computer'));
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(1));
    expect(container.querySelector('.track__title')?.textContent).toBe('Older Song');

    // The three plays with no recorded source are Unknown, not Spotify.
    await fireEvent.change(radio(container, 'history-source', 'unknown'));
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(3));

    await fireEvent.change(radio(container, 'history-source', 'spotify'));
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(0));
  });
});

describe('History page stats', () => {
  it('reports plays, distinct artists, summed time and the busiest day', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    expect(statValue(container, t('history.statsPlays'))).toBe('4');
    expect(statValue(container, t('history.statsArtists'))).toBe('4');
    expect(statValue(container, t('history.statsTime'))).toBe('5 min');
    expect(statValue(container, t('history.statsBusiestDay'))).toBe(
      new Date(NEWEST_DAY).toLocaleDateString('en', { month: 'short', day: 'numeric' })
    );
  });

  it('says so when no play carried a duration', async () => {
    snapshot = {
      entries: [
        entry({ started_at: at(TODAY_PLAY), title: 'No timing', artist: 'Alpha' })
      ],
      total: 1,
      enabled: true
    };
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(1));
    expect(statValue(container, t('history.statsTime'))).toBe('—');
    expect(container.textContent).toContain(t('history.statsTimeUnknown'));
  });

  it('recomputes the stats over the filtered set only', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    const input = container.querySelector('#history-search') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'Older' } });
    await waitFor(() => expect(statValue(container, t('history.statsPlays'))).toBe('1'));
    expect(container.textContent).toContain(t('history.statsPlaysDetail', { total: 4 }));
  });

  it('does not claim all recorded when more plays exist than were loaded', async () => {
    snapshot = { ...snapshot, total: 10_000 };
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    expect(statValue(container, t('history.statsPlays'))).toBe('4');
    expect(container.textContent).toContain(t('history.statsPlaysDetail', { total: 10_000 }));
    expect(container.textContent).not.toContain(t('history.statsPlaysAllDetail'));
    expect(container.textContent).toContain(
      t('history.recapLoadedNote', { shown: 4, total: 10_000 })
    );
  });
});

describe('History page weekly recap', () => {
  it('summarises this week and renders the listening clock', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    expect(container.textContent).toContain(t('history.recapTitle'));
    const clock = container.querySelector('.clock') as HTMLElement;
    expect(clock).not.toBeNull();
    expect(clock.querySelectorAll('.clock__slot')).toHaveLength(24);
    // Two plays on 14 May, one on 10 May all fall in the week of 11 May.
    expect(container.textContent).toContain(t('history.recapTopArtists'));
    expect(container.textContent).toContain(t('history.recapTopTracks'));
    const bars = [...clock.querySelectorAll('.clock__bar')];
    expect(bars.some((bar) => (bar as HTMLElement).style.height !== '2%')).toBe(true);
    // Every slot carries screen-reader text announcing the hour and count.
    const spoken = [...clock.querySelectorAll('.clock__slot .sr-only')];
    expect(spoken).toHaveLength(24);
    expect(spoken.every((node) => (node.textContent ?? '').trim().length > 0)).toBe(true);
  });

  it('shows the quiet-week empty state and disables the PNG action', async () => {
    snapshot = {
      entries: [entry({ started_at: at(OLD_PLAY), title: 'Long ago', artist: 'Delta' })],
      total: 1,
      enabled: true
    };
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(1));
    expect(container.textContent).toContain(t('history.recapEmpty'));
    const save = buttonByText(container, t('history.recapSavePng')) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });
});

describe('History page PNG export', () => {
  let anchorDownloads: string[];

  function stubCanvas() {
    const ctx = new Proxy(
      {
        measureText: (text: string) => ({ width: text.length * 10 }),
        canvas: { width: 1080, height: 1350 }
      },
      {
        get(target, prop) {
          if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
          return () => undefined;
        },
        set(target, prop, value) {
          (target as Record<string | symbol, unknown>)[prop] = value;
          return true;
        }
      }
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ctx as unknown as CanvasRenderingContext2D
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['png'], { type: 'image/png' }));
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,AAAA'
    );
  }

  beforeEach(() => {
    anchorDownloads = [];
    stubCanvas();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:recap');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      anchorDownloads.push(this.download);
    });
  });

  it('draws the recap canvas and saves it as a dated PNG', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    const canvas = container.querySelector('canvas.recap__canvas') as HTMLCanvasElement;
    expect(canvas).not.toBeNull();
    expect(canvas.width).toBe(1080);
    expect(canvas.height).toBe(1350);

    const save = buttonByText(container, t('history.recapSavePng')) as HTMLButtonElement;
    await fireEvent.click(save);

    await waitFor(() => expect(anchorDownloads).toHaveLength(1));
    expect(anchorDownloads[0]).toMatch(/^presencejam-week-\d{4}-\d{2}-\d{2}\.png$/);
    await waitFor(() => expect(container.textContent).toContain(t('history.recapSaved')));
    expect(canvas.getContext('2d')).not.toBeNull();
  });

  it('offers the drawn image with an instruction when the download is blocked', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    await fireEvent.click(
      buttonByText(container, t('history.recapSavePng')) as HTMLButtonElement
    );
    await waitFor(() => expect(container.textContent).toContain(t('history.recapSaveManual')));
    const fallback = container.querySelector('.recap__fallback') as HTMLImageElement;
    expect(fallback).not.toBeNull();
    expect(fallback.src).toContain('data:image/png');
  });
});

describe('History page export and clear', () => {
  let anchorDownloads: string[];

  beforeEach(() => {
    anchorDownloads = [];
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      anchorDownloads.push(this.download);
    });
  });

  it('exports through export_listening_history and saves the returned text', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    const select = container.querySelector('select') as HTMLSelectElement;
    await fireEvent.change(select, { target: { value: 'csv' } });
    await fireEvent.click(
      buttonByText(container, t('history.exportAction')) as HTMLButtonElement
    );

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('export_listening_history', { format: 'csv' })
    );
    await waitFor(() => expect(anchorDownloads).toHaveLength(1));
    expect(anchorDownloads[0]).toMatch(/^presencejam-history-\d{4}-\d{2}-\d{2}\.csv$/);
    await waitFor(() => expect(container.textContent).toContain(t('history.exportDone')));
  });

  it('requires a second confirmation before clearing and reloads afterwards', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    // First click only arms the destructive action.
    await fireEvent.click(
      buttonByText(container, t('history.clearAction')) as HTMLButtonElement
    );
    await waitFor(() => expect(container.textContent).toContain(t('history.clearConfirmTitle')));
    expect(container.textContent).toContain(
      t('history.clearConfirmBody').replace('{count}', '4')
    );
    expect(invoke).not.toHaveBeenCalledWith('clear_listening_history');

    await fireEvent.click(
      buttonByText(container, t('history.clearConfirmAction')) as HTMLButtonElement
    );
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('clear_listening_history'));
    await waitFor(() => expect(container.textContent).toContain(t('history.emptyTitle')));
  });

  it('cancels the confirmation without clearing anything', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    await fireEvent.click(
      buttonByText(container, t('history.clearAction')) as HTMLButtonElement
    );
    await waitFor(() => expect(container.textContent).toContain(t('history.clearConfirmTitle')));
    await fireEvent.click(
      buttonByText(container, t('history.clearCancel')) as HTMLButtonElement
    );
    await waitFor(() => expect(container.textContent).not.toContain(t('history.clearConfirmTitle')));
    expect(invoke).not.toHaveBeenCalledWith('clear_listening_history');
    expect(container.querySelectorAll('.track').length).toBe(4);
  });

  it('moves focus to the confirm action when arming and restores it on cancel', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    const trigger = buttonByText(container, t('history.clearAction')) as HTMLButtonElement;
    trigger.focus();
    await fireEvent.click(trigger);
    await waitFor(() => expect(container.textContent).toContain(t('history.clearConfirmTitle')));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        buttonByText(container, t('history.clearConfirmAction'))
      )
    );

    await fireEvent.click(
      buttonByText(container, t('history.clearCancel')) as HTMLButtonElement
    );
    await waitFor(() => expect(container.textContent).not.toContain(t('history.clearConfirmTitle')));
    await waitFor(() =>
      expect(document.activeElement).toBe(buttonByText(container, t('history.clearAction')))
    );
  });
});

describe('History page retention controls', () => {
  it('saves the retention pair through update_config with the clamp band', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    const days = container.querySelector('#history-retention-days') as HTMLInputElement;
    const max = container.querySelector('#history-retention-max') as HTMLInputElement;
    expect(days.value).toBe('365');
    expect(max.value).toBe('50000');
    expect(days.getAttribute('aria-describedby')).toBe('history-retention-days-hint');
    expect(max.getAttribute('aria-describedby')).toBe('history-retention-max-hint');
    expect(container.querySelector('#history-retention-days-hint')).not.toBeNull();
    expect(container.querySelector('#history-retention-max-hint')).not.toBeNull();

    await fireEvent.input(days, { target: { value: '30' } });
    await fireEvent.input(max, { target: { value: '1000' } });
    await fireEvent.click(
      buttonByText(container, t('history.retentionSave')) as HTMLButtonElement
    );

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('update_config', {
        patch: { history: { retention_days: 30, max_entries: 1000 } }
      })
    );
    await waitFor(() => expect(container.textContent).toContain(t('history.retentionSaved')));
    expect(get(configStore).history.retention_days).toBe(30);
  });

  it('refuses an out-of-band value without writing a config', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));

    await fireEvent.input(container.querySelector('#history-retention-days') as HTMLInputElement, {
      target: { value: '3' }
    });
    await fireEvent.click(
      buttonByText(container, t('history.retentionSave')) as HTMLButtonElement
    );

    await waitFor(() => expect(container.textContent).toContain(t('history.retentionInvalid')));
    expect(
      invoke.mock.calls.some(([command]) => command === 'update_config')
    ).toBe(false);
  });

  it('toggles capture through the switch', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    const toggle = container.querySelector('.ui-switch__input') as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await fireEvent.click(toggle);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('update_config', {
        patch: { history: { enabled: false } }
      })
    );
  });

  it('rolls the switch back and shows an error when update_config rejects', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    const toggle = container.querySelector('.ui-switch__input') as HTMLInputElement;
    expect(toggle.checked).toBe(true);

    invoke.mockRejectedValueOnce(new Error('refused'));
    await fireEvent.click(toggle);

    await waitFor(() => expect(container.textContent).toContain(t('history.recordFailed')));
    await waitFor(() =>
      expect((container.querySelector('.ui-switch__input') as HTMLInputElement).checked).toBe(true)
    );
    expect(container.textContent).not.toContain(t('history.recordOff'));
  });
});

describe('History page i18n', () => {
  it('re-renders in a second locale without losing the loaded plays', async () => {
    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.track').length).toBe(4));
    void i18n.set('fr');
    await waitFor(() =>
      expect(container.querySelector('h1')?.textContent).toBe(t('history.title' as TKey))
    );
    expect(container.querySelectorAll('.track').length).toBe(4);
    void i18n.set('en');
  });
});
