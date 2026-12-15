import { expect, test, type Page } from '@playwright/test';

/**
 * V6-08 — the Studio History page.
 *
 * Real-layout coverage for a page whose whole job is reading density: the
 * day-grouped timeline, the filter row, the stats cards and the weekly recap
 * must fit the shell at the declared 600x700 minimum, the 760x860 default and
 * the 1200x860 wide window without a horizontal scrollbar; the filters must
 * actually narrow the list; the opt-in state must explain itself and offer a
 * working switch; and "Save as PNG" must produce a real image download.
 */
const SIZES = [
  { label: '600x700 (declared minimum)', width: 600, height: 700 },
  { label: '760x860 (shipped default)', width: 760, height: 860 },
  { label: '1200x860 (wide)', width: 1200, height: 860 }
] as const;

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Plays relative to "now": two today, one a few days back, one long ago. */
function plays() {
  const now = Date.now();
  return [
    {
      started_at: new Date(now - 1 * HOUR).toISOString(),
      title: 'Morning Song',
      artist: 'Alpha',
      album: 'First Light',
      context: 'Focus Mix',
      device: 'Desk',
      duration_ms: 185000,
      track_id: null,
      source: null
    },
    {
      started_at: new Date(now - 2 * HOUR).toISOString(),
      title: 'Second Song',
      artist: 'Beta',
      album: null,
      context: null,
      device: null,
      duration_ms: 120000,
      track_id: null,
      source: null
    },
    {
      started_at: new Date(now - 3 * DAY).toISOString(),
      title: 'Midweek Song',
      artist: 'Gamma',
      album: 'Third',
      context: null,
      device: null,
      duration_ms: null,
      track_id: null,
      source: null
    },
    {
      started_at: new Date(now - 40 * DAY).toISOString(),
      title: 'Ancient Song',
      artist: 'Delta',
      album: null,
      context: null,
      device: null,
      duration_ms: null,
      track_id: null,
      source: 'mpris'
    }
  ];
}

interface OpenOptions {
  entries?: ReturnType<typeof plays>;
  enabled?: boolean;
}

async function openHistory(page: Page, options: OpenOptions = {}): Promise<void> {
  const entries = options.entries ?? plays();
  const enabled = options.enabled ?? true;
  await page.addInitScript(
    ({ selectedLocale, listening, captureEnabled }) => {
      localStorage.setItem('presencejam:locale', selectedLocale);
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      let config = {
        locale: selectedLocale,
        snooze_until: null,
        spotify: {
          client_id: '',
          client_secret_set: false,
          client_secret_state: 'absent',
          redirect_uri: 'presencejam://callback'
        },
        teams: {},
        polling: {},
        logging: {},
        notifications: {},
        updates: { channel: 'stable' },
        status_rules: { quiet_hours: [], track_rules: [] },
        history: {
          enabled: captureEnabled,
          retention_days: 365,
          max_entries: 50000
        },
        presence_profiles: [],
        active_profile: null
      };
      const invokes: Array<{ command: string; args?: Record<string, unknown> }> = [];
      (window as unknown as { __pjInvokes: typeof invokes }).__pjInvokes = invokes;
      const internals = {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback(callback: (...args: unknown[]) => void): number {
          const id = ++callbackId;
          callbacks.set(id, callback);
          return id;
        },
        async invoke(command: string, args?: Record<string, unknown>): Promise<unknown> {
          invokes.push({ command, args });
          if (command === 'plugin:event|listen') return callbackId;
          if (command === 'plugin:event|unlisten') return null;
          if (command === 'is_onboarding_complete') return true;
          if (command === 'load_config') return config;
          if (command === 'get_sync_status') {
            return {
              is_syncing: true,
              current_track: null,
              spotify_connected: true,
              teams_connected: true,
              presence_paused: false,
              presence_gated: false,
              last_posted_status: null
            };
          }
          if (command === 'get_presence_history') return [];
          if (command === 'get_listening_history') {
            return { entries: listening, total: listening.length, enabled: captureEnabled };
          }
          if (command === 'update_config') {
            const patch = (args?.patch ?? {}) as { history?: Record<string, unknown> };
            if (patch.history) {
              config = { ...config, history: { ...config.history, ...patch.history } };
            }
            return config;
          }
          if (command === 'clear_listening_history') return null;
          if (command === 'export_listening_history') return 'started_at,title\n';
          if (command === 'load_manual_status_command') return null;
          if (command === 'plugin:updater|check') return null;
          return null;
        }
      };
      Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
        configurable: true,
        value: { unregisterListener: () => undefined }
      });
      Object.defineProperty(window, '__TAURI_INTERNALS__', {
        configurable: true,
        value: internals
      });
    },
    { selectedLocale: 'en', listening: entries, captureEnabled: enabled }
  );

  await page.goto('/');
  await expect(page.locator('.shell .dashboard')).toBeVisible();
  await page.locator('button[aria-label="History"]').click();
  await expect(page.locator('.shell .history')).toBeVisible();
  // The page loads its snapshot asynchronously: wait for the loading paragraph
  // to go before measuring, or the first assertion reads the spinner state.
  await expect(page.locator('.history__loading')).toHaveCount(0);
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const history = document.querySelector('.history') as HTMLElement;
    const rail = document.querySelector('.shell__rail nav') as HTMLElement;
    const content = document.querySelector('.shell__content') as HTMLElement;
    const heading = document.querySelector('[data-view-heading]') as HTMLElement;
    const styles = getComputedStyle(heading);
    const saveButton = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save as PNG')
    ) as HTMLElement | null;
    return {
      documentScrollWidth: document.documentElement.scrollWidth,
      documentClientWidth: document.documentElement.clientWidth,
      historyScrollWidth: history.scrollWidth,
      historyClientWidth: history.clientWidth,
      railWidth: rail.getBoundingClientRect().width,
      railRight: rail.getBoundingClientRect().right,
      contentLeft: content.getBoundingClientRect().left,
      contentWidth: content.getBoundingClientRect().width,
      headingFocused: document.activeElement === heading,
      headingTabindex: heading.getAttribute('tabindex'),
      headingOutline: styles.outlineStyle,
      headingText: heading.textContent?.trim() ?? '',
      mainTargets: document.querySelectorAll('[id="main-content"]').length,
      statCount: document.querySelectorAll('.history .ui-stat').length,
      trackCount: document.querySelectorAll('.history .track').length,
      dayCount: document.querySelectorAll('.history .day').length,
      searchVisible: Boolean(document.querySelector('#history-search')),
      rangeGroup: Boolean(document.querySelector('[role="radiogroup"][aria-labelledby$="-label"]')),
      saveButtonHeight: saveButton?.getBoundingClientRect().height ?? 0,
      canvasWidth: (document.querySelector('canvas.recap__canvas') as HTMLCanvasElement | null)
        ?.width ?? 0
    };
  });
}

for (const size of SIZES) {
  test(`History page fits the Studio shell at ${size.label}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height }
    });
    const page = await context.newPage();
    try {
      await openHistory(page);
      const geometry = await measure(page);
      const label = size.label;

      expect(
        geometry.documentScrollWidth,
        `${label}: horizontal page scroll`
      ).toBeLessThanOrEqual(geometry.documentClientWidth);
      expect(
        geometry.historyScrollWidth,
        `${label}: History page horizontal overflow`
      ).toBeLessThanOrEqual(geometry.historyClientWidth);
      expect(geometry.railWidth, `${label}: rail missing`).toBeGreaterThanOrEqual(44);
      expect(geometry.contentLeft, `${label}: content overlaps rail`).toBeGreaterThanOrEqual(
        geometry.railRight - 0.5
      );
      expect(geometry.contentWidth, `${label}: content column too wide`).toBeLessThanOrEqual(860);
      expect(geometry.headingText, `${label}: heading`).toBe('History');
      expect(geometry.headingFocused, `${label}: heading not focused at load`).toBe(true);
      expect(geometry.headingTabindex, `${label}: heading tabindex`).toBe('-1');
      expect(geometry.headingOutline, `${label}: heading painted an outline`).toBe('none');
      expect(geometry.mainTargets, `${label}: #main-content count`).toBe(1);

      expect(geometry.statCount, `${label}: stats cards`).toBeGreaterThanOrEqual(4);
      expect(geometry.trackCount, `${label}: timeline rows`).toBe(4);
      expect(geometry.dayCount, `${label}: day groups`).toBeGreaterThanOrEqual(2);
      expect(geometry.searchVisible, `${label}: search input missing`).toBe(true);
      expect(geometry.rangeGroup, `${label}: segmented control missing`).toBe(true);
      // 24px is the floor for a real target; the kit's small button is 32.
      expect(geometry.saveButtonHeight, `${label}: Save as PNG too small`).toBeGreaterThanOrEqual(
        24
      );
      expect(geometry.canvasWidth, `${label}: recap canvas`).toBe(1080);
    } finally {
      await context.close();
    }
  });
}

test('filters narrow the timeline by search, range and source', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openHistory(page);
    await expect(page.locator('.history .track')).toHaveCount(4);
    await expect(page.locator('.history__filter-summary')).toHaveText('4 of 4 plays');

    await page.getByLabel('Search').fill('beta');
    await expect(page.locator('.history .track')).toHaveCount(1);
    await expect(page.locator('.history .track__title')).toHaveText('Second Song');
    await expect(page.locator('.history__filter-summary')).toHaveText('1 of 4 plays');

    await page.getByRole('button', { name: 'Clear filters' }).first().click();
    await expect(page.locator('.history .track')).toHaveCount(4);

    // 7 days drops the 40-day-old play.
    await page.locator('.ui-segmented__item', { hasText: '7 days' }).click();
    await expect(page.locator('.history .track')).toHaveCount(3);
    await expect(page.locator('.history .track__title', { hasText: 'Ancient Song' })).toHaveCount(0);

    // Only one play came from this computer's media session.
    await page.locator('.ui-segmented__item', { hasText: 'All time' }).click();
    await expect(page.locator('.history .track')).toHaveCount(4);
    await page.locator('.ui-segmented__item', { hasText: 'This computer' }).click();
    await expect(page.locator('.history .track')).toHaveCount(1);
    await expect(page.locator('.history .track__title')).toHaveText('Ancient Song');

    // A query with no match states it and offers the same reset action.
    await page.getByLabel('Search').fill('nothing matches this');
    await expect(page.locator('.history')).toContainText('No plays match these filters');
    await page.getByRole('button', { name: 'Clear filters' }).first().click();
    await expect(page.locator('.history .track')).toHaveCount(4);
  } finally {
    await context.close();
  }
});

test('the opt-in state explains itself and turns capture on', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openHistory(page, { entries: [], enabled: false });
    await expect(page.locator('.history')).toContainText('History is off');
    await expect(page.locator('.history')).toContainText(
      'PresenceJam can keep a private log of what you played'
    );
    const toggle = page.locator('.ui-switch__input');
    await expect(toggle).not.toBeChecked();

    await page.getByRole('button', { name: 'Turn on history' }).click();
    await expect(toggle).toBeChecked();
    await expect(page.locator('.history')).toContainText('Nothing recorded yet');

    const invokes = await page.evaluate(
      () => (window as unknown as { __pjInvokes: Array<{ command: string; args?: unknown }> }).__pjInvokes
    );
    const patch = invokes.find((call) => call.command === 'update_config');
    expect(patch, 'update_config was called').toBeTruthy();
    expect(JSON.stringify(patch?.args)).toContain('"enabled":true');
  } finally {
    await context.close();
  }
});

test('Save as PNG downloads the drawn weekly recap', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 760, height: 860 },
    acceptDownloads: true
  });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await openHistory(page);
    const canvasPixels = await page.evaluate(() => {
      const canvas = document.querySelector('canvas.recap__canvas') as HTMLCanvasElement;
      return { width: canvas.width, height: canvas.height };
    });
    expect(canvasPixels).toEqual({ width: 1080, height: 1350 });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Save as PNG' }).click()
    ]);
    expect(download.suggestedFilename()).toMatch(/^presencejam-week-\d{4}-\d{2}-\d{2}\.png$/);
    const path = await download.path();
    expect(path, 'download wrote a file').toBeTruthy();

    // The drawing ran for real: a blank canvas compresses to a few hundred bytes.
    const drawn = await page.evaluate(() => {
      const canvas = document.querySelector('canvas.recap__canvas') as HTMLCanvasElement;
      return canvas.toDataURL('image/png').length;
    });
    expect(drawn).toBeGreaterThan(5000);
    await expect(page.locator('.recap__message')).toContainText('Recap image saved.');
    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('History exposes labelled filters, one main landmark and real focus states', async ({
  browser
}) => {
  const context = await browser.newContext({
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openHistory(page);

    await expect(page.getByLabel('Search')).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Date range' })).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Source' })).toBeVisible();
    await expect(page.getByRole('status').first()).toBeVisible();

    // Keyboard: the segmented control is a real radio group, so arrow keys move
    // the selection and the timeline follows.
    await page.getByRole('radio', { name: 'All time' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.history__filter-summary')).toHaveText('3 of 4 plays');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.history__filter-summary')).toHaveText('3 of 4 plays');

    // The clear action appears only while a filter is active.
    await expect(page.getByRole('button', { name: 'Clear filters' }).first()).toBeVisible();
    const buttons = await page.evaluate(() =>
      [...document.querySelectorAll('.history button')].map((button) => ({
        name: (button.textContent ?? '').trim() || button.getAttribute('aria-label') || '',
        height: button.getBoundingClientRect().height
      }))
    );
    for (const button of buttons) {
      expect(button.name, 'every button has an accessible name').not.toBe('');
      expect(button.height, `${button.name} target height`).toBeGreaterThanOrEqual(24);
    }
  } finally {
    await context.close();
  }
});
