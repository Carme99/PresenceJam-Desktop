import { expect, test, type Page } from '@playwright/test';

/**
 * V6 Studio — the app shell geometry at the shipped and preview widths.
 *
 * The shell wraps History, Settings, Logs, Diagnostics and About with a left
 * NavRail, a top strip and an 860px-capped content column. Browser geometry is
 * a real-layout contract: at 600, 760 and 1200 the rail must stay present, the
 * page must not need horizontal scrolling, the content column must not exceed
 * its max width, and the destination heading must still receive programmatic
 * focus without a painted outline.
 */
const WIDTHS = [600, 760, 1200] as const;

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

const HISTORY = [
  {
    at: '2026-01-02T12:00:00Z',
    kind: 'presence-gated',
    note: 'busy gate',
    gate_reason: 'busy',
    track_fingerprint: { title: 'Track Two', artist: 'Artist Two' }
  },
  {
    at: '2026-01-01T10:00:00Z',
    kind: 'presence-updated',
    note: 'posted',
    posted_status: '🎵 Track One'
  }
];

/**
 * V6-08: History is the listening-history page, so the shell geometry check
 * needs plays from `get_listening_history`. Two plays in the last hour keep both
 * inside "this week" and inside every date range.
 */
const LISTENING_HISTORY = {
  entries: [
    {
      started_at: new Date(Date.now() - 3_600_000).toISOString(),
      title: 'Morning Song',
      artist: 'Alpha',
      album: 'First Light',
      context: null,
      device: null,
      duration_ms: 185000,
      track_id: null,
      source: null
    },
    {
      started_at: new Date(Date.now() - 7_200_000).toISOString(),
      title: 'Second Song',
      artist: 'Beta',
      album: null,
      context: null,
      device: null,
      duration_ms: 120000,
      track_id: null,
      source: null
    }
  ],
  total: 2,
  enabled: true
};

async function openApp(page: Page): Promise<void> {
  await page.addInitScript(
    ({ track, history, listening }) => {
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
          if (command === 'get_presence_history') return history;
          if (command === 'get_listening_history') return listening;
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
    { track: TRACK, history: HISTORY, listening: LISTENING_HISTORY }
  );

  await page.goto('/');
  await expect(page.locator('.dashboard')).toBeVisible();
}

async function openHistory(page: Page): Promise<void> {
  await openApp(page);
  await emitNavigate(page, 'history');
  await expect(page.locator('.history')).toBeVisible();
  // V6-08: the History page loads its listening snapshot asynchronously.
  await expect(page.locator('.history__loading')).toHaveCount(0);
}

async function emitNavigate(page: Page, target: string): Promise<void> {
  await page.evaluate((view) => {
    (window as unknown as { __pjEmit?: (event: string, payload: unknown) => void }).__pjEmit?.(
      'navigate',
      view
    );
  }, target);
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

async function expectSingleMainTarget(page: Page, selector: string): Promise<void> {
  const result = await page.evaluate((targetSelector) => {
    const targets = [...document.querySelectorAll('[id="main-content"]')];
    return {
      count: targets.length,
      matches: targets.length === 1 && targets[0].matches(targetSelector),
      tabindex: targets[0]?.getAttribute('tabindex') ?? null
    };
  }, selector);
  expect(result.count, `exactly one #main-content for ${selector}`).toBe(1);
  expect(result.matches, `#main-content is ${selector}`).toBe(true);
  expect(result.tabindex).toBe('-1');
}

for (const width of WIDTHS) {
  test(`shell geometry at ${width}px`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: { width, height: 750 }
    });
    const page = await context.newPage();
    try {
      await openHistory(page);

      await expect(page.locator('.shell')).toBeVisible();
      await expect(page.locator('.shell__top')).toBeVisible();
      await expect(page.locator('.shell__wordmark')).toHaveText('PresenceJam');
      await expect(page.locator('.shell__status')).toBeVisible();

      const geometry = await page.evaluate(() => {
        const rail = document.querySelector('.shell__rail nav') as HTMLElement;
        const content = document.querySelector('.shell__content') as HTMLElement;
        const heading = document.querySelector('[data-view-heading]') as HTMLElement;
        const railRect = rail.getBoundingClientRect();
        const contentRect = content.getBoundingClientRect();
        const styles = getComputedStyle(heading);
        return {
          railVisible: railRect.width > 0 && railRect.height > 0,
          railWidth: railRect.width,
          railRight: railRect.right,
          contentLeft: contentRect.left,
          contentWidth: contentRect.width,
          documentScrollWidth: document.documentElement.scrollWidth,
          documentClientWidth: document.documentElement.clientWidth,
          activeIsHeading: document.activeElement === heading,
          headingTabindex: heading.getAttribute('tabindex'),
          headingOutlineStyle: styles.outlineStyle,
          items: document.querySelectorAll('.history .track').length
        };
      });

      expect(geometry.railVisible).toBe(true);
      expect(geometry.railWidth).toBeGreaterThanOrEqual(44);
      expect(geometry.railWidth).toBeLessThanOrEqual(72);
      expect(geometry.contentLeft).toBeGreaterThanOrEqual(geometry.railRight - 0.5);
      expect(geometry.contentWidth).toBeLessThanOrEqual(860);
      if (width === 1200) {
        expect(geometry.contentWidth).toBeCloseTo(860, 0);
      }
      expect(geometry.documentScrollWidth).toBeLessThanOrEqual(geometry.documentClientWidth);
      await expectNoPageScroll(page, `history@${width}`);
      expect(geometry.items).toBe(2);
      expect(geometry.activeIsHeading).toBe(true);
      expect(geometry.headingTabindex).toBe('-1');
      expect(geometry.headingOutlineStyle).toBe('none');

      // The rail navigates through the shared view store and keeps the shell.
      await page.locator('button[aria-label="Settings"]').click();
      await expect(page.locator('.settings')).toBeVisible();
      await expect(page.locator('.shell')).toBeVisible();
      await expect(page.locator('.settings .page-header .back-btn')).toHaveCount(0);
      await expect(page.locator('.settings .page-header .theme-btn')).toHaveCount(0);
      await expect(page.locator('.shell__top .theme-btn, .shell__top button[aria-label="Toggle theme"]')).toHaveCount(1);
      await expectNoPageScroll(page, `settings@${width}`);
    } finally {
      await context.close();
    }
  });
}

test('shell wraps Now, History, Settings, Logs, Diagnostics and About while Onboarding and Reconnect stay full-screen', async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openApp(page);
    await expect(page.locator('.shell .dashboard')).toBeVisible();
    await expect(page.locator('.shell')).toHaveCount(1);
    await expectSingleMainTarget(page, '.dashboard');

    await emitNavigate(page, 'reconnect');
    await expect(page.locator('.reconnect')).toBeVisible();
    await expect(page.locator('.shell')).toHaveCount(0);

    await emitNavigate(page, 'onboarding');
    await expect(page.locator('.onboarding')).toBeVisible();
    await expect(page.locator('.shell')).toHaveCount(0);

    // The configured install can leave the wizard for Now, then enter the shell.
    await emitNavigate(page, 'dashboard');
    await expect(page.locator('.shell .dashboard')).toBeVisible();

    await emitNavigate(page, 'history');
    await expect(page.locator('.shell .history')).toBeVisible();

    await page.locator('button[aria-label="Settings"]').click();
    await expect(page.locator('.shell .settings')).toBeVisible();
    await expect(page.locator('.settings .page-header .back-btn')).toHaveCount(0);
    await expect(page.locator('.settings .page-header .theme-btn')).toHaveCount(0);
    await expect(page.locator('.shell__top button[aria-label="Toggle theme"]')).toHaveCount(1);
    await expectSingleMainTarget(page, '.settings .sections');

    await page.locator('button[aria-label="Logs"]').click();
    await expect(page.locator('.shell .log-viewer')).toBeVisible();
    await expect(page.locator('.log-viewer .page-header .back-btn')).toHaveCount(0);
    await expectSingleMainTarget(page, '.log-viewer .log-wrap');

    await page.locator('button[aria-label="Diagnostics"]').click();
    await expect(page.locator('.shell .diagnostics')).toBeVisible();
    await expect(page.locator('.diagnostics .page-header .back-btn')).toHaveCount(0);
    await expectSingleMainTarget(page, '.diagnostics .content');

    await page.locator('button[aria-label="About"]').click();
    await expect(page.locator('.shell .about')).toBeVisible();
    await expect(page.locator('.about .about-card button')).toHaveCount(0);
    await expectSingleMainTarget(page, '.about .about-card');

    await page.locator('button[aria-label="Now"]').click();
    await expect(page.locator('.shell .dashboard')).toBeVisible();
    await expect(page.locator('.shell')).toHaveCount(1);
    await expectSingleMainTarget(page, '.dashboard');
  } finally {
    await context.close();
  }
});

test('wrapped views fill the shell without page scrolling at 760x860 and 600x700', async ({ browser }, testInfo) => {
  for (const size of [
    { width: 760, height: 860 },
    { width: 600, height: 700 }
  ]) {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: size
    });
    const page = await context.newPage();
    try {
      await openHistory(page);
      await expectNoPageScroll(page, `history@${size.width}x${size.height}`);

      await page.locator('button[aria-label="Settings"]').click();
      await expect(page.locator('.settings')).toBeVisible();
      await expectNoPageScroll(page, `settings@${size.width}x${size.height}`);

      await page.locator('button[aria-label="Logs"]').click();
      await expect(page.locator('.log-viewer')).toBeVisible();
      await expectNoPageScroll(page, `logs@${size.width}x${size.height}`);

      await page.locator('button[aria-label="Diagnostics"]').click();
      await expect(page.locator('.diagnostics')).toBeVisible();
      await expectNoPageScroll(page, `diagnostics@${size.width}x${size.height}`);

      await page.locator('button[aria-label="About"]').click();
      await expect(page.locator('.about')).toBeVisible();
      await expectNoPageScroll(page, `about@${size.width}x${size.height}`);
    } finally {
      await context.close();
    }
  }
});

test('History skip link target receives focus', async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openHistory(page);
    await expectSingleMainTarget(page, '.history');

    await page.locator('a.skip-link').focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        page.evaluate(() => ({
          id: document.activeElement?.id ?? '',
          isHistory: document.activeElement?.classList.contains('history') ?? false,
          inHeader: Boolean(document.activeElement?.closest('header'))
        }))
      )
      .toEqual({ id: 'main-content', isHistory: true, inHeader: false });
  } finally {
    await context.close();
  }
});
