import { expect, test, type Page } from '@playwright/test';

/**
 * V6-15 — the Now page's source chip in the real (built) Studio shell.
 *
 * The chip sits opposite the page heading. What matters geometrically is that
 * it never widens the shell: at the declared 600px minimum it must wrap under
 * the heading rather than push the content column into a horizontal scroll, and
 * at 760/1200 it must stay on one line inside the content column. Every state
 * the chip can show is exercised here so the copy, the tone and the tooltip are
 * checked in a real browser, not only under jsdom.
 */
const SIZES = [
  { label: '600x700 (declared minimum)', width: 600, height: 700 },
  { label: '760x860 (shipped default)', width: 760, height: 860 },
  { label: '1200x860 (wide)', width: 1200, height: 860 }
] as const;

const TRACK = {
  id: 'track-1',
  title: 'A Track',
  artist: 'An Artist',
  album: 'An Album',
  album_art_url: null,
  duration_ms: 200000,
  progress_ms: 50000,
  is_playing: true,
  volume_percent: 80,
  supports_volume: true,
  actions: { seeking: true, setting_volume: true }
};

type Health = {
  platform: string;
  system_source_supported: boolean;
  system: {
    state: string;
    source_id: string | null;
    detail: string | null;
    player_count: number | null;
    selected: string | null;
  };
  spotify: {
    state: string;
    configured: boolean;
    client_id_present: boolean;
    tokens_present: boolean;
    detail: string | null;
  };
  configured_source: string;
  auto_consults_first: string;
};

function health(
  overrides: Partial<Omit<Health, 'system' | 'spotify'>> & {
    system?: Partial<Health['system']>;
    spotify?: Partial<Health['spotify']>;
  } = {}
): Health {
  const { system: systemOverride, spotify: spotifyOverride, ...rest } = overrides;
  return {
    platform: 'linux',
    system_source_supported: true,
    system: {
      state: 'ready',
      source_id: 'mpris',
      detail: null,
      player_count: 2,
      selected: 'org.mpris.MediaPlayer2.spotify',
      ...systemOverride
    },
    spotify: {
      state: 'ready',
      configured: true,
      client_id_present: true,
      tokens_present: true,
      detail: null,
      ...spotifyOverride
    },
    configured_source: 'auto',
    auto_consults_first: 'mpris',
    ...rest
  };
}

async function openNow(page: Page, healthPayload: Health | null): Promise<void> {
  await page.addInitScript(
    ({ payload, track }) => {
      localStorage.setItem('presencejam:locale', 'en');
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      const config = {
        locale: 'en',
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
          if (command === 'get_source_health') return payload;
          if (command === 'get_sync_status') {
            return {
              is_syncing: true,
              current_track: track,
              spotify_connected: true,
              teams_connected: true,
              presence_paused: false,
              presence_gated: false,
              last_posted_status: '🎵 An Artist - A Track'
            };
          }
          if (command === 'get_presence_history') return [];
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
    { payload: healthPayload, track: TRACK }
  );

  await page.goto('/');
  await expect(page.locator('.shell .dashboard')).toBeVisible();
  await expect(page.locator('[data-source-chip]')).toBeVisible();
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const chipEl = document.querySelector('[data-source-chip]') as HTMLElement;
    const content = document.querySelector('.shell__content') as HTMLElement;
    const chipRect = chipEl.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    return {
      state: chipEl.dataset.sourceState ?? '',
      text: (chipEl.textContent ?? '').trim(),
      ariaLabel: chipEl.getAttribute('aria-label') ?? '',
      title: chipEl.getAttribute('title') ?? '',
      chipLeft: chipRect.left,
      chipRight: chipRect.right,
      chipWidth: chipRect.width,
      contentLeft: contentRect.left,
      contentRight: contentRect.right,
      documentOverflow:
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
      dashboardOverflow:
        (document.querySelector('.dashboard') as HTMLElement).scrollWidth -
        (document.querySelector('.dashboard') as HTMLElement).clientWidth
    };
  });
}

const STATES: Array<{ name: string; payload: Health; state: string; copy: string }> = [
  {
    name: 'ready (This computer · MPRIS)',
    payload: health(),
    state: 'ready',
    copy: 'This computer · MPRIS'
  },
  {
    name: 'no media session',
    payload: health({ configured_source: 'system', system: { state: 'no_session', player_count: 0, selected: null } }),
    state: 'noSession',
    copy: 'No media session'
  },
  {
    name: 'no active session (players registered)',
    payload: health({
      configured_source: 'system',
      system: {
        state: 'no_session',
        detail: 'no active media session',
        player_count: 2,
        selected: null
      }
    }),
    state: 'noSession',
    copy: 'No active media session'
  },
  {
    name: 'unsupported (macOS)',
    payload: health({
      platform: 'macos',
      configured_source: 'system',
      system_source_supported: false,
      system: { state: 'unsupported', source_id: null, player_count: null, selected: null }
    }),
    state: 'unsupported',
    copy: 'Not available'
  },
  {
    name: 'spotify not configured',
    payload: health({ configured_source: 'spotify', spotify: { state: 'not_configured', configured: false, client_id_present: false, tokens_present: false, detail: 'Spotify client id is not configured' } }),
    state: 'notConfigured',
    copy: 'Not configured'
  },
  {
    name: 'probe error',
    payload: health({ configured_source: 'system', system: { state: 'error', detail: 'D-Bus session bus unavailable' } }),
    state: 'error',
    copy: 'Unavailable'
  }
];

for (const size of SIZES) {
  for (const state of STATES) {
    test(`source chip — ${state.name} — fits ${size.label}`, async ({ browser }) => {
      const context = await browser.newContext({
        baseURL: 'http://127.0.0.1:4173',
        viewport: { width: size.width, height: size.height }
      });
      const page = await context.newPage();
      await openNow(page, state.payload);
      await expect(page.locator('[data-source-chip]')).toHaveAttribute(
        'data-source-state',
        state.state,
        { timeout: 5000 }
      );

      const geo = await geometry(page);
      expect(geo.state).toBe(state.state);
      expect(geo.text).toContain(state.copy);
      // The chip never leaves the content column and never causes a sideways
      // scroll — at 600px it wraps below the heading instead.
      expect(geo.chipLeft).toBeGreaterThanOrEqual(geo.contentLeft - 1);
      expect(geo.chipRight).toBeLessThanOrEqual(geo.contentRight + 1);
      expect(geo.documentOverflow).toBeLessThanOrEqual(0);
      expect(geo.dashboardOverflow).toBeLessThanOrEqual(0);
      // The health detail is exposed to assistive tech in every state.
      expect(geo.ariaLabel.length).toBeGreaterThan(0);
      expect(geo.title.length).toBeGreaterThan(0);

      await context.close();
    });
  }

  test(`source chip shows the session count in its tooltip at ${size.label}`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width: size.width, height: size.height }
    });
    const page = await context.newPage();
    await openNow(page, health({ system: { player_count: 2 } }));
    await expect(page.locator('[data-source-chip]')).toHaveAttribute('data-source-state', 'ready');
    const geo = await geometry(page);
    expect(geo.title).toContain('2 media sessions');
    await context.close();
  });
}
