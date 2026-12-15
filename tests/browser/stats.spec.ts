import { expect, test, type Page } from '@playwright/test';

/**
 * V6-12 — the Stats destination and the Wrapped recap in a real browser.
 *
 * Geometry is a real-layout contract: at 600, 760 and 1200 the rail stays
 * present, the page never needs horizontal scrolling, the content column
 * stays inside its 860px cap, and the destination heading receives focus.
 * The recap is exercised end to end: it opens, the range selector re-filters,
 * the canvas is painted (non-blank pixels), the PNG path produces no page
 * errors, and Escape returns to the Stats page.
 */
const WIDTHS = [
  { width: 600, height: 700 },
  { width: 760, height: 860 },
  { width: 1200, height: 860 }
] as const;

const TRACK = {
  id: 'track-1',
  title: 'A Track',
  artist: 'An Artist',
  album: 'An Album',
  album_art_url: null,
  duration_ms: 200000,
  progress_ms: 1000,
  is_playing: true
};

/** Three plays inside the last week and one ten days back, built at page load. */
function listeningFixture(): unknown {
  const now = Date.now();
  const hours = (h: number) => new Date(now - h * 3_600_000).toISOString();
  return {
    entries: [
      { started_at: hours(1), title: 'Top Track', artist: 'Top Artist', duration_ms: 240000, source: 'spotify' },
      { started_at: hours(2), title: 'Top Track', artist: 'Top Artist', duration_ms: 240000 },
      { started_at: hours(30), title: 'Other Track', artist: 'Other Artist', duration_ms: null },
      { started_at: hours(240), title: 'Old Track', artist: 'Old Artist', duration_ms: 180000 }
    ],
    total: 4,
    enabled: true
  };
}

async function openApp(page: Page): Promise<void> {
  await page.addInitScript(
    ({ track, listening }) => {
      localStorage.setItem('presencejam:locale', 'en');
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      const listeners = new Map<string, (...args: unknown[]) => void>();
      (window as unknown as { __pjEmit?: (event: string, payload: unknown) => void }).__pjEmit = (
        event,
        payload
      ) => {
        listeners.get(event)?.({ event, id: 1, payload });
      };
      const internals = {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback(callback: (...args: unknown[]) => void): number {
          const id = ++callbackId;
          callbacks.set(id, callback);
          return id;
        },
        async invoke(command: string, args?: Record<string, unknown>): Promise<unknown> {
          if (command === 'plugin:event|listen') {
            const event = String(args?.event ?? '');
            const callback = callbacks.get(Number(args?.handler));
            if (event && callback) listeners.set(event, callback);
            return args?.handler ?? callbackId;
          }
          if (command === 'plugin:event|unlisten') return null;
          if (command === 'is_onboarding_complete') return true;
          if (command === 'load_config') throw new Error('mock load_config fallback');
          if (command === 'get_sync_status') {
            return {
              is_syncing: false,
              current_track: track,
              spotify_connected: true,
              teams_connected: true,
              presence_paused: false
            };
          }
          if (command === 'get_listening_history') return listening;
          if (command === 'get_presence_history') return [];
          if (command === 'get_spotify_granted_scopes') {
            return ['user-modify-playback-state', 'user-read-playback-state'];
          }
          if (command === 'get_teams_granted_scopes') {
            return ['Presence.Read', 'Presence.ReadWrite'];
          }
          if (command === 'get_recent_logs') return [];
          if (command === 'get_diagnostics_snapshot') return null;
          if (command === 'load_manual_status_command') return null;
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
    { track: TRACK, listening: listeningFixture() }
  );

  await page.goto('/');
  await expect(page.locator('.dashboard')).toBeVisible();
}

async function emitNavigate(page: Page, target: string): Promise<void> {
  await page.evaluate((view) => {
    (window as unknown as { __pjEmit?: (event: string, payload: unknown) => void }).__pjEmit?.(
      'navigate',
      view
    );
  }, target);
}

async function openStats(page: Page): Promise<void> {
  await openApp(page);
  await page.locator('button[aria-label="Stats"]').click();
  await expect(page.locator('.stats')).toBeVisible();
  await expect(page.locator('.stats .ui-stat__value').first()).toBeVisible();
}

async function expectNoPageScroll(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollHeight: document.documentElement.scrollHeight,
    clientHeight: document.documentElement.clientHeight
  }));
  expect(metrics.scrollWidth, `${label}: horizontal page scroll`).toBeLessThanOrEqual(
    metrics.clientWidth
  );
  expect(metrics.scrollHeight, `${label}: vertical page scroll`).toBeLessThanOrEqual(
    metrics.clientHeight
  );
}

for (const size of WIDTHS) {
  test(`stats geometry and charts at ${size.width}x${size.height}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: size
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    try {
      await openStats(page);

      const geometry = await page.evaluate(() => {
        const rail = document.querySelector('.shell__rail nav') as HTMLElement;
        const content = document.querySelector('.shell__content') as HTMLElement;
        const heading = document.querySelector('.stats [data-view-heading]') as HTMLElement;
        const railRect = rail.getBoundingClientRect();
        const contentRect = content.getBoundingClientRect();
        const styles = getComputedStyle(heading);
        return {
          railVisible: railRect.width > 0 && railRect.height > 0,
          railRight: railRect.right,
          contentLeft: contentRect.left,
          contentWidth: contentRect.width,
          activeIsHeading: document.activeElement === heading,
          headingTabindex: heading.getAttribute('tabindex'),
          headingOutlineStyle: styles.outlineStyle,
          mainContent: document.querySelectorAll('[id="main-content"]').length,
          clockBars: document.querySelectorAll('[data-clock] .stats__clock-bar').length,
          weekBars: document.querySelectorAll('[data-weeks] li').length,
          unfinishedWrapped: document.querySelectorAll('[data-wrapped]').length
        };
      });

      expect(geometry.railVisible).toBe(true);
      expect(geometry.contentLeft).toBeGreaterThanOrEqual(geometry.railRight - 0.5);
      expect(geometry.contentWidth).toBeLessThanOrEqual(860);
      if (size.width === 1200) expect(geometry.contentWidth).toBeCloseTo(860, 0);
      expect(geometry.activeIsHeading).toBe(true);
      expect(geometry.headingTabindex).toBe('-1');
      expect(geometry.headingOutlineStyle).toBe('none');
      expect(geometry.mainContent).toBe(1);
      expect(geometry.clockBars).toBe(24);
      expect(geometry.weekBars).toBe(8);
      expect(geometry.unfinishedWrapped).toBe(0);

      // The range selector re-filters in place without leaving the shell.
      const plays = () => page.locator('.stats .ui-stat__value').first().textContent();
      expect(await plays()).toBe('4');
      await page.locator('.ui-segmented__item', { hasText: '7 days' }).click();
      await expect.poll(plays).toBe('3');
      await page.locator('.ui-segmented__item', { hasText: 'All time' }).click();
      await expect.poll(plays).toBe('4');

      await expectNoPageScroll(page, `stats@${size.width}`);
      expect(pageErrors, pageErrors.join('\n')).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test('wrapped recap opens, paints the poster and closes without errors', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  try {
    await openStats(page);

    await page.getByRole('button', { name: 'Open Wrapped' }).click();
    const dialog = page.locator('[data-wrapped]');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('role', 'dialog');
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.locator('h2')).toHaveText('Your listening recap');

    // Slides advance and the recap stays inside the viewport.
    await expect(dialog.locator('[data-wrapped-slide]')).toHaveAttribute('data-wrapped-slide', 'intro');
    await dialog.getByRole('button', { name: 'Next' }).click();
    await expect(dialog.locator('[data-wrapped-slide]')).toHaveAttribute('data-wrapped-slide', 'artist');
    await expectNoPageScroll(page, 'wrapped');

    // Saving paints the canvas and reports success; the bitmap is real.
    await dialog.getByRole('button', { name: 'Save as PNG' }).click();
    await expect(dialog.locator('[data-wrapped-feedback]')).toContainText('Saved your recap');
    const dataUrlLength = await page.evaluate(() => {
      const canvas = document.querySelector('[data-wrapped-canvas]') as HTMLCanvasElement;
      return canvas.toDataURL('image/png').length;
    });
    expect(dataUrlLength, 'the poster canvas must hold painted pixels').toBeGreaterThan(2000);

    // Escape closes the dialog and focus returns to the Stats page.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.stats')).toBeVisible();
    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
  } finally {
    await context.close();
  }
});

test('stats nav item is reachable by keyboard from the rail', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openApp(page);
    await emitNavigate(page, 'history');
    await expect(page.locator('.history')).toBeVisible();

    const statsItem = page.locator('button[aria-label="Stats"]');
    await statsItem.focus();
    await expect(statsItem).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.stats')).toBeVisible();
    await expect(statsItem).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.stats [data-view-heading]')).toBeFocused();
  } finally {
    await context.close();
  }
});