/**
 * V6-12 — the Stats destination and the Wrapped recap.
 *
 * The data layer is covered in `tests/stats.test.ts`; this file pins what the
 * user sees: loading / disabled / empty / error states, the range selector,
 * the honesty of the listening-time figure, the nav CTA targets, and the
 * Wrapped dialog's keyboard behaviour and local export actions.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import Stats from '#lib/components/Stats.svelte';
import { i18n, t } from '#lib/i18n';

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** A snapshot entry `hoursAgo` old, with the backend's wire field names. */
function entry(
  hoursAgo: number,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    started_at: new Date(Date.now() - hoursAgo * HOUR).toISOString(),
    title: 'A Track',
    artist: 'An Artist',
    duration_ms: 180_000,
    ...overrides
  };
}

function snapshot(entries: Record<string, unknown>[], enabled = true) {
  return { entries, total: entries.length, enabled };
}

/** A 2D context stub the poster can draw onto under jsdom. */
function stubCanvas() {
  const ctx = {
    fillStyle: '',
    font: '',
    textBaseline: 'top',
    fillRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 8 }) as TextMetrics)
  };
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: vi.fn(() => ctx)
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value: vi.fn((callback: BlobCallback) => callback(new Blob(['png'], { type: 'image/png' })))
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:recap')
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn()
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return ctx;
}

function stubClipboard() {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText }
  });
  return writeText;
}

beforeEach(() => {
  invoke.mockReset();
  void i18n.set('en');
  stubCanvas();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Stats view — states', () => {
  it('shows the loading state, then the summary for the default 30-day range', async () => {
    let resolve!: (value: unknown) => void;
    invoke.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    const { container } = render(Stats);
    expect(container.querySelector('[role="status"]')?.textContent).toContain(t('stats.loading'));
    // The skip-link target and the focusable heading are part of the contract
    // every shell view keeps.
    const root = container.querySelector('.stats') as HTMLElement;
    expect(root.id).toBe('main-content');
    expect(root.getAttribute('tabindex')).toBe('-1');
    expect(container.querySelector('h1[data-view-heading]')?.getAttribute('tabindex')).toBe('-1');

    resolve(snapshot([entry(1), entry(2), entry(3)]));
    await waitFor(() => expect(container.textContent).toContain(t('stats.topArtists')));
    expect(invoke).toHaveBeenCalledWith('get_listening_history');
    expect(container.querySelector('[data-range-label]')?.textContent).toBe(t('stats.range30'));
  });

  it('offers the opt-in CTA when history is off and nothing is stored', async () => {
    invoke.mockResolvedValue(snapshot([], false));
    const onnavigate = vi.fn();
    const { container } = render(Stats, { props: { onnavigate } });

    await waitFor(() => expect(container.textContent).toContain(t('stats.disabledTitle')));
    expect(container.textContent).toContain(t('stats.disabledBody'));
    const cta = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(t('stats.disabledAction'))
    ) as HTMLButtonElement;
    expect(cta).toBeTruthy();
    await fireEvent.click(cta);
    expect(onnavigate).toHaveBeenCalledWith('settings');
  });

  it('keeps charting a stored history while capture is off, and says so', async () => {
    invoke.mockResolvedValue(snapshot([entry(1), entry(2)], false));
    const { container } = render(Stats);

    await waitFor(() => expect(container.textContent).toContain(t('stats.disabledBanner')));
    // The banner is the warning, not a replacement for the data.
    expect(container.querySelector('[data-top-artists]')).not.toBeNull();
    expect(container.textContent).toContain(t('stats.topArtists'));
  });

  it('shows the empty state with a route back to Now', async () => {
    invoke.mockResolvedValue(snapshot([]));
    const onnavigate = vi.fn();
    const { container } = render(Stats, { props: { onnavigate } });

    await waitFor(() => expect(container.textContent).toContain(t('stats.emptyTitle')));
    const go = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(t('stats.goNow'))
    ) as HTMLButtonElement;
    await fireEvent.click(go);
    expect(onnavigate).toHaveBeenCalledWith('dashboard');
  });

  it('surfaces a load failure and retries it', async () => {
    invoke.mockRejectedValueOnce(new Error('history file unreadable'));
    const { container } = render(Stats);

    await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.textContent).toContain(t('stats.error'));

    invoke.mockResolvedValue(snapshot([entry(1)]));
    const retry = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(t('stats.retry'))
    ) as HTMLButtonElement;
    await fireEvent.click(retry);
    await waitFor(() => expect(container.textContent).toContain(t('stats.topArtists')));
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('treats a missing snapshot as an empty, enabled history', async () => {
    invoke.mockResolvedValue(null);
    const { container } = render(Stats);
    await waitFor(() => expect(container.textContent).toContain(t('stats.emptyTitle')));
  });
});

describe('Stats view — aggregation on screen', () => {
  it('lists artists by count with deterministic tie order, and tracks with their artist', async () => {
    invoke.mockResolvedValue(
      snapshot([
        entry(1, { artist: 'Zed', title: 'Z Song' }),
        entry(2, { artist: 'Amy', title: 'B Song' }),
        entry(3, { artist: 'Amy', title: 'A Song' }),
        entry(4, { artist: 'Bob', title: 'C Song' })
      ])
    );
    const { container } = render(Stats);
    await waitFor(() => expect(container.querySelector('[data-top-artists]')).not.toBeNull());

    const artists = [...container.querySelectorAll('[data-top-artists] .stats__row')].map((row) =>
      row.textContent?.replace(/\s+/g, ' ').trim()
    );
    expect(artists?.[0]).toContain('Amy');
    expect(artists?.[0]).toContain('2');
    expect(artists?.[1]).toContain('Bob');
    expect(artists?.[2]).toContain('Zed');

    const tracks = [...container.querySelectorAll('[data-top-tracks] li')].map((row) =>
      row.textContent?.replace(/\s+/g, ' ').trim()
    );
    expect(tracks).toHaveLength(4);
    expect(tracks?.[0]).toContain('Amy');
  });

  it('draws a 24-hour clock and eight week bars', async () => {
    invoke.mockResolvedValue(snapshot([entry(1), entry(2), entry(30)]));
    const { container } = render(Stats);
    await waitFor(() => expect(container.querySelector('[data-clock]')).not.toBeNull());

    expect(container.querySelectorAll('[data-clock] .stats__clock-bar')).toHaveLength(24);
    expect(container.querySelectorAll('[data-weeks] li')).toHaveLength(8);
    // The clock's peak summary carries the readable version of the chart.
    expect(container.querySelector('[data-clock-peak]')?.textContent).toMatch(
      /^Busiest hour: \d{2}:00 with \d+ plays?$/
    );
  });

  it('sums only known durations and labels the coverage', async () => {
    invoke.mockResolvedValue(
      snapshot([
        entry(1, { duration_ms: 3_600_000 }),
        entry(2, { duration_ms: null }),
        entry(3, { duration_ms: 1_800_000 })
      ])
    );
    const { container } = render(Stats);
    await waitFor(() => expect(container.textContent).toContain(t('stats.listeningTime')));

    expect(container.textContent).toContain(t('stats.durationHoursMinutes', { hours: 1, minutes: 30 }));
    expect(container.textContent).toContain(t('stats.durationKnown', { known: 2, total: 3 }));
  });

  it('never shows a time figure when no play reported a length', async () => {
    invoke.mockResolvedValue(
      snapshot([entry(1, { duration_ms: null }), entry(2, { duration_ms: 0 })])
    );
    const { container } = render(Stats);
    await waitFor(() => expect(container.textContent).toContain(t('stats.durationNone')));
    expect(container.textContent).not.toContain(t('stats.durationHoursMinutes', { hours: 0, minutes: 0 }));
    expect(container.textContent).toContain('—');
  });

  it('shows a source split only when a play named a source', async () => {
    invoke.mockResolvedValue(snapshot([entry(1)]));
    const first = render(Stats);
    await waitFor(() => expect(first.container.textContent).toContain(t('stats.topArtists')));
    expect(first.container.querySelector('[data-sources]')).toBeNull();
    cleanup();

    invoke.mockResolvedValue(snapshot([entry(1, { source: 'spotify' }), entry(2)]));
    const second = render(Stats);
    await waitFor(() => expect(second.container.querySelector('[data-sources]')).not.toBeNull());
    expect(second.container.textContent).toContain('spotify');
  });

  it('drops malformed entries instead of rendering them', async () => {
    invoke.mockResolvedValue(
      snapshot([
        entry(1, { artist: 'Good' }),
        { started_at: 'not-a-date', title: 'Bad', artist: 'Bad' },
        { title: 'No start', artist: 'Ghost' }
      ])
    );
    const { container } = render(Stats);
    await waitFor(() => expect(container.querySelector('[data-top-artists]')).not.toBeNull());
    const plays = [...container.querySelectorAll('.ui-stat')][0]?.textContent;
    expect(plays).toContain('1');
    expect(container.textContent).not.toContain('Ghost');
  });
});

describe('Stats view — range selector', () => {
  it('narrows the summary to the selected range', async () => {
    invoke.mockResolvedValue(
      snapshot([entry(2), entry(10 * 24), entry(40 * 24)])
    );
    const { container } = render(Stats);
    await waitFor(() => expect(container.querySelector('[data-range-label]')).not.toBeNull());

    const plays = () => container.querySelector('.ui-stat__value')?.textContent?.trim();
    // 40 days ago is outside the default 30-day range.
    expect(plays()).toBe('2');

    await fireEvent.click(container.querySelector('input[value="7"]') as HTMLInputElement);
    await tick();
    expect(plays()).toBe('1');
    expect(container.querySelector('[data-range-label]')?.textContent).toBe(t('stats.range7'));

    await fireEvent.click(container.querySelector('input[value="90"]') as HTMLInputElement);
    await tick();
    expect(plays()).toBe('3');
  });

  it('says the range is empty instead of drawing an empty axis', async () => {
    invoke.mockResolvedValue(snapshot([entry(40 * 24)]));
    const { container } = render(Stats);
    await waitFor(() => expect(container.textContent).toContain(t('stats.noDataForRange')));
    expect(container.textContent).toContain(t('stats.noDataForRangeHint'));
    expect(container.querySelector('[data-clock]')).toBeNull();

    // Widening the range brings the play back.
    await fireEvent.click(container.querySelector('input[value="90"]') as HTMLInputElement);
    await tick();
    expect(container.querySelector('[data-clock]')).not.toBeNull();
  });
});

describe('Wrapped recap', () => {
  async function openWrapped(overrides: Record<string, unknown> = {}) {
    invoke.mockResolvedValue(
      snapshot([
        entry(1, { artist: 'Top Artist', title: 'Top Track', duration_ms: 600_000 }),
        entry(2, { artist: 'Top Artist', title: 'Top Track', duration_ms: 600_000 }),
        entry(3, { artist: 'Other', title: 'Other Track', duration_ms: null }),
        entry(4, { artist: 'Third Artist', title: 'Third Track', source: 'spotify' })
      ])
    );
    const rendered = render(Stats);
    await waitFor(() =>
      expect(rendered.container.textContent).toContain(t('stats.wrappedOpen'))
    );
    const trigger = [...rendered.container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(t('stats.wrappedOpen'))
    ) as HTMLButtonElement;
    await fireEvent.click(trigger);
    await waitFor(() => expect(document.querySelector('[data-wrapped]')).not.toBeNull());
    return { ...rendered, trigger, ...overrides };
  }

  it('opens a modal dialog with a slide per highlight and a canvas', async () => {
    await openWrapped();
    const dialog = document.querySelector('[data-wrapped]') as HTMLElement;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.querySelector('h2')?.textContent).toBe(t('wrapped.title'));
    // Intro, top artist, top track, clock, busiest day, sources.
    expect(dialog.querySelector('[data-wrapped-slide]')).not.toBeNull();
    expect(document.querySelector('[data-wrapped-canvas]')).not.toBeNull();
    // The first slide is the range at a glance…
    expect(dialog.querySelector('[data-wrapped-slide]')?.textContent).toContain(
      t('wrapped.introHeading')
    );
    // …and the top artist is its own slide, reached with Next.
    await fireEvent.click(
      [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
        button.textContent?.includes(t('wrapped.next'))
      ) as HTMLButtonElement
    );
    expect(document.querySelector('[data-wrapped]')?.textContent).toContain('Top Artist');
  });

  it('walks the slides and closes on Escape, returning focus to the trigger', async () => {
    const { trigger } = await openWrapped();
    const heading = () => document.querySelector('[data-wrapped-slide]')?.getAttribute('data-wrapped-slide');
    expect(heading()).toBe('intro');

    const next = [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
      button.textContent?.includes(t('wrapped.next'))
    ) as HTMLButtonElement;
    await fireEvent.click(next);
    expect(heading()).toBe('artist');

    await fireEvent.click(
      [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
        button.textContent?.includes(t('wrapped.back'))
      ) as HTMLButtonElement
    );
    expect(heading()).toBe('intro');

    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-wrapped]')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('saves a PNG through a blob download and reports it', async () => {
    await openWrapped();
    const save = [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
      button.textContent?.includes(t('wrapped.savePng'))
    ) as HTMLButtonElement;
    await fireEvent.click(save);

    await waitFor(() =>
      expect(document.querySelector('[data-wrapped-feedback]')?.textContent).toContain(
        t('wrapped.saved')
      )
    );
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
  });

  it('reports a failed export instead of leaving the button dead', async () => {
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: vi.fn((callback: BlobCallback) => callback(null))
    });
    await openWrapped();
    const save = [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
      button.textContent?.includes(t('wrapped.savePng'))
    ) as HTMLButtonElement;
    await fireEvent.click(save);
    await waitFor(() =>
      expect(document.querySelector('[data-wrapped-feedback]')?.textContent).toContain(
        t('wrapped.saveFailed')
      )
    );
  });

  it('copies a plain-text summary', async () => {
    const writeText = stubClipboard();
    await openWrapped();
    const share = [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
      button.textContent?.includes(t('wrapped.share'))
    ) as HTMLButtonElement;
    await fireEvent.click(share);

    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = String((writeText.mock.calls as unknown as [string][])[0][0]);
    expect(text).toContain(t('wrapped.kicker'));
    expect(text).toContain(t('stats.range30'));
    expect(text).toContain('Top Artist');
    expect(text).toContain(t('wrapped.posterFooter'));
    await waitFor(() =>
      expect(document.querySelector('[data-wrapped-feedback]')?.textContent).toContain(
        t('wrapped.copied')
      )
    );
  });

  it('reports a refused clipboard write', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error('denied');
        })
      }
    });
    await openWrapped();
    await fireEvent.click(
      [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
        button.textContent?.includes(t('wrapped.share'))
      ) as HTMLButtonElement
    );
    await waitFor(() =>
      expect(document.querySelector('[data-wrapped-feedback]')?.textContent).toContain(
        t('wrapped.copyFailed')
      )
    );
  });

  it('keeps Tab and Shift+Tab inside the dialog when focus is on its root', async () => {
    await openWrapped();
    const dialog = document.querySelector('[data-wrapped]') as HTMLElement;
    const items = [
      ...dialog.querySelectorAll<HTMLElement>(
        'button, [href], [tabindex]:not([tabindex="-1"])'
      )
    ].filter((element) => !element.hasAttribute('disabled'));
    expect(items.length).toBeGreaterThan(1);

    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(items[items.length - 1]);

    dialog.focus();
    await fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(items[0]);
  });

  it('has no Wrapped button when the range has no plays', async () => {
    invoke.mockResolvedValue(snapshot([entry(40 * 24)]));
    const { container } = render(Stats);
    await waitFor(() => expect(container.textContent).toContain(t('stats.noDataForRange')));
    expect(container.textContent).not.toContain(t('stats.wrappedOpen'));
  });

  it('shows an honest placeholder instead of 0 min when no play reported a length', async () => {
    const writeText = stubClipboard();
    const ctx = stubCanvas();
    invoke.mockResolvedValue(
      snapshot([
        entry(1, { artist: 'Top Artist', title: 'Top Track', duration_ms: null }),
        entry(2, { artist: 'Top Artist', title: 'Top Track', duration_ms: 0 })
      ])
    );
    const rendered = render(Stats);
    await waitFor(() =>
      expect(rendered.container.textContent).toContain(t('stats.wrappedOpen'))
    );
    const trigger = [...rendered.container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(t('stats.wrappedOpen'))
    ) as HTMLButtonElement;
    await fireEvent.click(trigger);
    await waitFor(() => expect(document.querySelector('[data-wrapped]')).not.toBeNull());

    const zeroMinutes = t('stats.durationMinutes', { minutes: 0 });
    const intro = document.querySelector('[data-wrapped-slide="intro"]') as HTMLElement;
    const values = [...intro.querySelectorAll('[data-wrapped-value]')].map((el) =>
      el.textContent?.trim()
    );
    expect(values).toContain('—');
    expect(intro.textContent).not.toContain(zeroMinutes);
    expect(intro.textContent).toContain(t('stats.durationNone'));

    await fireEvent.click(
      [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
        button.textContent?.includes(t('wrapped.share'))
      ) as HTMLButtonElement
    );
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = String((writeText.mock.calls as unknown as [string][])[0][0]);
    expect(text).toContain(`${t('stats.listeningTime')}: —`);
    expect(text).not.toContain(zeroMinutes);
    expect(text).toContain(t('stats.durationNone'));

    await fireEvent.click(
      [...document.querySelectorAll('[data-wrapped] button')].find((button) =>
        button.textContent?.includes(t('wrapped.savePng'))
      ) as HTMLButtonElement
    );
    await waitFor(() =>
      expect(document.querySelector('[data-wrapped-feedback]')?.textContent).toContain(
        t('wrapped.saved')
      )
    );
    const painted = (ctx.fillText as unknown as { mock: { calls: [string][] } }).mock.calls.map(
      (call) => call[0]
    );
    expect(painted).toContain('—');
    expect(painted).not.toContain(zeroMinutes);
  });
});
