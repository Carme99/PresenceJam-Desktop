import { expect, test, type Page } from '@playwright/test';

/**
 * V6-04 — Studio Now page geometry and interactions.
 *
 * The Now page lives inside the V6-03a AppShell: the left rail is the only
 * navigation, the content column is capped at 860px, and the page has no
 * horizontal scroll at the shipped 600x700, preview 760x860, wide 1200x860 or
 * the declared 400x500 minimum. The status hero wraps the exact Teams string
 * without truncating it; quick actions and the manual-status sheet are
 * reachable; the sheet traps focus and returns it on Escape.
 */
const SIZES = [
  { label: '400x500 (declared minimum)', width: 400, height: 500 },
  { label: '600x700 (shipped compact)', width: 600, height: 700 },
  { label: '760x860 (default)', width: 760, height: 860 },
  { label: '1200x860 (wide)', width: 1200, height: 860 }
] as const;

const LONG_STATUS =
  '🎵 A Really Long Track Title That Keeps Going For A While — The Artist — The Album 🎧 and another clause so the hero line has to wrap cleanly in every layout width';

const TRACK = {
  id: 'track-1',
  title: 'A Track With A Long Enough Title To Matter',
  artist: 'An Artist',
  album: 'An Album',
  album_art_url: null,
  duration_ms: 200000,
  progress_ms: 50000,
  is_playing: true,
  volume_percent: 80,
  supports_volume: true,
  actions: {
    seeking: true,
    setting_volume: true
  }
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

async function openNow(page: Page, locale = 'en'): Promise<void> {
  await page.addInitScript(
    ({ selectedLocale, track, history, status }) => {
      localStorage.setItem('presencejam:locale', selectedLocale);
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      const config = {
        locale: selectedLocale,
        snooze_until: null,
        spotify: { client_id: '', client_secret_set: false, client_secret_state: 'absent', redirect_uri: 'presencejam://callback' },
        teams: {},
        polling: {},
        logging: {},
        notifications: {},
        updates: { channel: 'stable' },
        status_rules: { quiet_hours: [], track_rules: [] },
        presence_profiles: [],
        active_profile: null
      };
      const internals = {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback(callback: (...args: unknown[]) => void): number {
          const id = ++callbackId;
          callbacks.set(id, callback);
          return id;
        },
        async invoke(command: string): Promise<unknown> {
          if (command === 'plugin:event|listen') return callbackId;
          if (command === 'plugin:event|unlisten') return null;
          if (command === 'is_onboarding_complete') return true;
          if (command === 'load_config') return config;
          if (command === 'get_sync_status') {
            return {
              is_syncing: true,
              current_track: track,
              spotify_connected: true,
              teams_connected: true,
              presence_paused: false,
              presence_gated: false,
              last_posted_status: status
            };
          }
          if (command === 'get_presence_history') return history;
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
    { selectedLocale: locale, track: TRACK, history: HISTORY, status: LONG_STATUS }
  );

  await page.goto('/');
  await expect(page.locator('.shell .dashboard')).toBeVisible();
  await expect(page.locator('.track-card')).toBeVisible();
  await expect(page.locator('.ui-status-preview__status')).toHaveText(LONG_STATUS);
}

interface NowGeometry {
  documentScrollWidth: number;
  documentClientWidth: number;
  dashboardScrollWidth: number;
  dashboardClientWidth: number;
  railRight: number;
  chainLeft: number;
  shellVisible: boolean;
  contentWidth: number;
  headingActive: boolean;
  headingTabindex: string | null;
  headingOutline: string;
  statusText: string;
  statusRight: number;
  contentRight: number;
  statusScrollWidth: number;
  statusClientWidth: number;
  statusHeight: number;
  statusLineHeight: number;
  quickActionsVisible: boolean;
  manualButtonVisible: boolean;
  refreshVisible: boolean;
  syncToggleVisible: boolean;
}

async function measureNow(page: Page): Promise<NowGeometry> {
  return page.evaluate(() => {
    const dashboard = document.querySelector('.dashboard') as HTMLElement;
    const rail = document.querySelector('.shell__rail nav') as HTMLElement;
    const content = document.querySelector('.shell__content') as HTMLElement;
    const heading = document.querySelector('[data-view-heading]') as HTMLElement;
    const status = document.querySelector('.ui-status-preview__status') as HTMLElement;
    const headingStyles = getComputedStyle(heading);
    const statusStyles = getComputedStyle(status);
    const dashboardRect = dashboard.getBoundingClientRect();
    const railRect = rail.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    const statusRect = status.getBoundingClientRect();
    const quickHeading = document.querySelector('#quick-actions-heading') as HTMLElement | null;
    const manualButton = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Set a manual status')
    ) as HTMLElement | undefined;
    const refresh = document.querySelector('.btn-refresh') as HTMLElement | null;
    const syncToggle = document.querySelector('[data-action="sync-toggle"]') as HTMLElement | null;

    return {
      documentScrollWidth: document.documentElement.scrollWidth,
      documentClientWidth: document.documentElement.clientWidth,
      dashboardScrollWidth: dashboard.scrollWidth,
      dashboardClientWidth: dashboard.clientWidth,
      railRight: railRect.right,
      chainLeft: dashboardRect.left,
      shellVisible: Boolean(document.querySelector('.shell')),
      contentWidth: contentRect.width,
      headingActive: document.activeElement === heading,
      headingTabindex: heading.getAttribute('tabindex'),
      headingOutline: headingStyles.outlineStyle,
      statusText: status.textContent ?? '',
      statusRight: statusRect.right,
      contentRight: contentRect.right,
      statusScrollWidth: status.scrollWidth,
      statusClientWidth: status.clientWidth,
      statusHeight: statusRect.height,
      statusLineHeight: Number.parseFloat(statusStyles.lineHeight),
      quickActionsVisible: quickHeading !== null && quickHeading.offsetParent !== null,
      manualButtonVisible:
        manualButton !== undefined && manualButton.offsetParent !== null,
      refreshVisible: refresh !== null && refresh.offsetParent !== null,
      syncToggleVisible: syncToggle !== null && syncToggle.offsetParent !== null
    };
  });
}

for (const size of SIZES) {
  test(`Now page fits the Studio shell at ${size.label}`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width: size.width, height: size.height }
    });
    const page = await context.newPage();
    try {
      await openNow(page);
      const geometry = await measureNow(page);
      const label = size.label;

      expect(geometry.documentScrollWidth, `${label}: horizontal page scroll`).toBeLessThanOrEqual(
        geometry.documentClientWidth
      );
      expect(
        geometry.dashboardScrollWidth,
        `${label}: Now page horizontal overflow`
      ).toBeLessThanOrEqual(geometry.dashboardClientWidth);
      expect(geometry.shellVisible, `${label}: shell missing`).toBe(true);
      expect(geometry.chainLeft, `${label}: content overlaps rail`).toBeGreaterThanOrEqual(
        geometry.railRight - 0.5
      );
      expect(geometry.contentWidth, `${label}: content column too wide`).toBeLessThanOrEqual(860);
      expect(geometry.headingActive, `${label}: heading not focused at load`).toBe(true);
      expect(geometry.headingTabindex, `${label}: heading tabindex`).toBe('-1');
      expect(geometry.headingOutline, `${label}: heading painted an outline`).toBe('none');

      // Exact Teams status string, never truncated and allowed to wrap.
      expect(geometry.statusText).toBe(LONG_STATUS);
      expect(geometry.statusRight, `${label}: hero extends past content`).toBeLessThanOrEqual(
        geometry.contentRight + 0.5
      );
      expect(geometry.statusScrollWidth, `${label}: hero status truncated`).toBeLessThanOrEqual(
        geometry.statusClientWidth + 1
      );
      expect(geometry.statusHeight, `${label}: hero did not wrap`).toBeGreaterThan(
        geometry.statusLineHeight * 1.5
      );

      expect(geometry.quickActionsVisible, `${label}: quick actions missing`).toBe(true);
      expect(geometry.manualButtonVisible, `${label}: manual status action missing`).toBe(true);
      expect(geometry.refreshVisible, `${label}: Refresh missing`).toBe(true);
      expect(geometry.syncToggleVisible, `${label}: sync toggle missing`).toBe(true);
    } finally {
      await context.close();
    }
  });
}

for (const locale of ['de', 'fr'] as const) {
  test(`Now page has no horizontal overflow in ${locale} at 760x860`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width: 760, height: 860 }
    });
    const page = await context.newPage();
    try {
      await openNow(page, locale);
      const geometry = await measureNow(page);
      expect(geometry.documentScrollWidth, `${locale}: horizontal page scroll`).toBeLessThanOrEqual(
        geometry.documentClientWidth
      );
      expect(
        geometry.dashboardScrollWidth,
        `${locale}: Now page horizontal overflow`
      ).toBeLessThanOrEqual(geometry.dashboardClientWidth);
      expect(geometry.statusText).toBe(LONG_STATUS);
      expect(geometry.statusRight, `${locale}: hero extends past content`).toBeLessThanOrEqual(
        geometry.contentRight + 0.5
      );
    } finally {
      await context.close();
    }
  });
}

test('manual status sheet traps focus and restores it on Escape', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openNow(page);
    const opener = page
      .locator('button')
      .filter({ hasText: 'Set a manual status' })
      .first();
    await expect(opener).toBeVisible();
    await opener.click();

    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible();

    // Every Tab and Shift+Tab keeps focus inside the modal sheet.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(
        () => Boolean(document.activeElement?.closest('[role="dialog"]'))
      );
      expect(inside, `Tab ${i + 1} escaped the sheet`).toBe(true);
    }
    await page.keyboard.press('Shift+Tab');
    expect(
      await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))
    ).toBe(true);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  } finally {
    await context.close();
  }
});
