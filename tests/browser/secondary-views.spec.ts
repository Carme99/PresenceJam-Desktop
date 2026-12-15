import { expect, test, type Page } from '@playwright/test';

/**
 * V6-09 — secondary views at the declared minimum, shipped default and wide
 * window. Real layout only: every view must fit horizontally inside the
 * shell, every control keeps a 24px hit target, and the destination heading
 * receives focus without a painted outline.
 */
const SIZES = [
  { label: '600x700 (declared minimum)', width: 600, height: 700 },
  { label: '760x860 (shipped default)', width: 760, height: 860 },
  { label: '1200x860 (wide)', width: 1200, height: 860 }
] as const;

const CONFIG = {
  spotify: {
    client_id: 'test-client-id',
    client_secret_set: true,
    client_secret_state: 'present',
    redirect_uri: 'presencejam://callback'
  },
  teams: {
    status_format: '🎵 {artist} - {track} 🎧',
    clear_on_pause: true,
    profanity_filter: true,
    profanity_placeholder: 'Currently Listening to Spotify',
    start_minimized: false,
    availability_sync: false,
    presence_gate: true,
    profanity_extra_words: [],
    respect_manual_status: true,
    gate_when_out_of_office: false,
    gate_when_presenting: false,
    idle_away_after_seconds: 0,
    paused_status_format: 'Paused',
    stopped_status_format: 'Nothing playing on Spotify',
    preferred_presence: { enabled: false, availability: '', activity: '', expiry_minutes: 60 },
    pre_meeting_suppress_minutes: 0
  },
  polling: {
    default_interval_seconds: 30,
    minimum_interval_seconds: 10,
    max_interval_seconds: 60,
    expiry_buffer_seconds: 10,
    pause_backoff_max_seconds: 300
  },
  logging: { enabled: true, log_level: 'Info', max_file_size_mb: 10, keep_files: 3, presence_history: false },
  history: { enabled: false, retention_days: 365, max_entries: 50000 },
  updates: { channel: 'stable' },
  autostart: false,
  notifications: { track_change: true, sync_stopped: true, auth_required: true, update_staged: true },
  locale: 'en',
  snooze_until: null,
  status_rules: { quiet_hours: [], track_rules: [] },
  presence_profiles: [],
  active_profile: null,
  playback: { source: 'auto' },
  shortcuts: { toggle_playback: 'CmdOrCtrl+Alt+P', toggle_sync: 'CmdOrCtrl+Alt+S' },
  schema_version: 3
};

const SNAPSHOT = {
  app_version: '5.1.0',
  tauri_version: '2.0.0',
  os: { platform: 'linux', arch: 'x86_64', family: 'unix', os_version: 'Ubuntu 24.04', install_flavor: 'AppImage' },
  config: {
    spotify_client_id: 'test-client-id',
    redirect_uri: 'presencejam://callback',
    client_secret_set: true,
    clear_on_pause: true,
    profanity_filter: true,
    start_minimized: false,
    availability_sync: false,
    presence_gate: true,
    default_interval_seconds: 30,
    minimum_interval_seconds: 10,
    maximum_interval_seconds: 60,
    expiry_buffer_seconds: 60,
    logging_enabled: true,
    log_level: 'Info',
    autostart: false,
    quiet_hours_count: 0,
    quiet_hours_enabled_count: 0,
    track_rules_count: 0,
    track_rules_enabled_count: 0,
    config_quarantined: false,
    config_quarantine_backup: null,
    respect_manual_status: true,
    gate_when_out_of_office: false,
    profanity_extra_words_count: 0,
    locale: 'en',
    update_channel: 'stable',
    snoozed: false,
    snooze_minutes_left: null
  },
  tokens: {
    spotify_connected: true,
    spotify_expires_at: null,
    spotify_expired: false,
    teams_connected: true,
    teams_expires_at: null,
    teams_expired: false,
    teams_refresh_token_present: true
  },
  keychain: { spotify_client_secret_present: true, tokens_encryption_key_present: true },
  sync_state: {
    is_syncing: false,
    snoozed: false,
    snooze_minutes_left: null,
    manual_status_blocks: false,
    presence_gate_reason: null,
    transient_failure_count: 0,
    consecutive_network_failures: 0
  },
  recent_logs: ['[2026-01-01][12:00:00][pj][INFO] hello'],
  log_source_status: 'ok: last 1 of 1 lines',
  failed_update_install: null
};

async function openApp(page: Page): Promise<void> {
  await page.addInitScript(
    ({ config, snapshot }) => {
      localStorage.setItem('presencejam:locale', 'en');
      localStorage.setItem('presencejam:density', 'comfortable');
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      const listeners = new Map<string, (...args: unknown[]) => void>();
      (window as unknown as { __pjEmit?: (event: string, payload: unknown) => void }).__pjEmit = (
        event,
        payload
      ) => listeners.get(event)?.({ event, id: 1, payload });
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
          if (command === 'plugin:app|version') return '5.1.0';
          if (command === 'is_onboarding_complete') return true;
          if (command === 'load_config') return structuredClone(config);
          if (command === 'save_config') return args?.config ?? config;
          if (command === 'get_sync_status') {
            return {
              is_syncing: false,
              current_track: null,
              spotify_connected: true,
              teams_connected: true,
              presence_paused: false,
              presence_gated: false,
              last_posted_status: null
            };
          }
          if (command === 'get_spotify_granted_scopes') {
            return ['user-modify-playback-state', 'user-read-playback-state'];
          }
          if (command === 'get_teams_granted_scopes') {
            return ['Presence.Read', 'Presence.ReadWrite'];
          }
          if (command === 'get_recent_logs') {
            return [
              '[2026-01-01][12:00:00][pj_lib::polling][INFO] [POLLING] started',
              '[2026-01-01][12:00:01][pj_lib::teams][WARN] [TEAMS] rate limited',
              '[2026-01-01][12:00:02][pj_lib::spotify][ERROR] [SPOTIFY] refresh failed'
            ];
          }
          if (command === 'get_diagnostics_snapshot') return snapshot;
          if (command === 'check_for_update') {
            return {
              version: '5.2.0',
              notes: 'A calmer update banner.',
              pub_date: '2026-12-01T00:00:00Z',
              install: { kind: 'in-app' }
            };
          }
          if (command === 'load_manual_status_command') return null;
          if (command === 'preview_status') return '🎵 A Track';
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
    { config: CONFIG, snapshot: SNAPSHOT }
  );
  await page.goto('/');
  await expect(page.locator('.dashboard')).toBeVisible();
}

async function navigate(page: Page, target: string): Promise<void> {
  await page.evaluate((view) => {
    (window as unknown as { __pjEmit?: (event: string, payload: unknown) => void }).__pjEmit?.(
      'navigate',
      view
    );
  }, target);
}

async function expectNoHorizontalScroll(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth
  }));
  expect(metrics.scrollWidth, `${label}: horizontal page scroll`).toBeLessThanOrEqual(
    metrics.clientWidth
  );
}

async function expectTargets(page: Page, root: string, label: string): Promise<void> {
  const boxes = await page.locator(`${root} button, ${root} a[href], ${root} summary`).evaluateAll((els) =>
    els.map((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        text: element.textContent?.trim() ?? '',
        width: rect.width,
        height: rect.height,
        visible: style.visibility !== 'hidden' && style.display !== 'none'
      };
    })
  );
  for (const box of boxes) {
    if (!box.visible) continue;
    expect(box.width, `${label}: "${box.text}" width`).toBeGreaterThan(0);
    expect(box.height, `${label}: "${box.text}" height`).toBeGreaterThanOrEqual(24);
  }
}

for (const size of SIZES) {
  test(`secondary views fit at ${size.label}`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: { width: size.width, height: size.height }
    });
    const page = await context.newPage();
    try {
      await openApp(page);
      await expectNoHorizontalScroll(page, `dashboard@${size.width}`);

      await page.locator('button[aria-label="Logs"]').click();
      await expect(page.locator('.log-viewer')).toBeVisible();
      await expectNoHorizontalScroll(page, `logs@${size.width}`);
      await expectTargets(page, '.log-viewer', `logs@${size.width}`);

      await page.locator('button[aria-label="Diagnostics"]').click();
      await expect(page.locator('.diagnostics')).toBeVisible();
      await expectNoHorizontalScroll(page, `diagnostics@${size.width}`);
      await expectTargets(page, '.diagnostics', `diagnostics@${size.width}`);

      await page.locator('button[aria-label="About"]').click();
      await expect(page.locator('.about')).toBeVisible();
      await expectNoHorizontalScroll(page, `about@${size.width}`);
      await expectTargets(page, '.about', `about@${size.width}`);

      await navigate(page, 'reconnect');
      await expect(page.locator('.reconnect')).toBeVisible();
      await expect(page.locator('.shell')).toHaveCount(0);
      await expectNoHorizontalScroll(page, `reconnect@${size.width}`);
      await expectTargets(page, '.reconnect', `reconnect@${size.width}`);

      await navigate(page, 'dashboard');
      await expect(page.locator('.dashboard')).toBeVisible();
      await expect(page.locator('.update-banner')).toBeVisible();
      await expectNoHorizontalScroll(page, `update@${size.width}`);
      const banner = await page.locator('.update-banner').evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, viewport: window.innerWidth };
      });
      expect(banner.left).toBeGreaterThanOrEqual(0);
      expect(banner.right).toBeLessThanOrEqual(banner.viewport);
      await expectTargets(page, '.update-banner', `update@${size.width}`);
    } finally {
      await context.close();
    }
  });
}

test('secondary view headings receive focus without a painted outline', async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openApp(page);
    for (const [target, selector] of [
      ['logs', '.log-viewer'],
      ['diagnostics', '.diagnostics'],
      ['about', '.about'],
      ['reconnect', '.reconnect']
    ] as const) {
      await navigate(page, target);
      await expect(page.locator(selector)).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate((root) => {
            const heading = document.querySelector(`${root} [data-view-heading]`) as HTMLElement | null;
            return {
              focused: document.activeElement === heading,
              tabindex: heading?.getAttribute('tabindex') ?? null,
              outline: heading ? getComputedStyle(heading).outlineStyle : null
            };
          }, selector)
        )
        .toEqual({ focused: true, tabindex: '-1', outline: 'none' });
    }
  } finally {
    await context.close();
  }
});
