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

async function openHistory(page: Page): Promise<void> {
  await page.addInitScript(
    ({ track, history }) => {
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
    { track: TRACK, history: HISTORY }
  );

  await page.goto('/');
  await expect(page.locator('.dashboard header')).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __pjEmit?: (event: string, payload: unknown) => void }).__pjEmit?.(
      'navigate',
      'history'
    );
  });
  await expect(page.locator('.history')).toBeVisible();
}

for (const width of WIDTHS) {
  test(`shell geometry at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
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
          items: document.querySelectorAll('.history__item').length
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
      expect(geometry.items).toBe(2);
      expect(geometry.activeIsHeading).toBe(true);
      expect(geometry.headingTabindex).toBe('-1');
      expect(geometry.headingOutlineStyle).toBe('none');

      // The rail navigates through the shared view store and keeps the shell.
      await page.locator('button[aria-label="Settings"]').click();
      await expect(page.locator('.settings')).toBeVisible();
      await expect(page.locator('.shell')).toBeVisible();
    } finally {
      await context.close();
    }
  });
}
