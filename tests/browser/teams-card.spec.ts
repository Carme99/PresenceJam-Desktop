import { expect, test, type Page } from '@playwright/test';

/**
 * V6-14 — the Teams card tells the truth about the session.
 *
 * The card used to render Connected off a single `get_sync_status` flag, so a
 * token Microsoft had already rejected still showed green with nothing but a
 * Reconnect button and no reason. These pin the three things that replaced
 * it, at the declared 600x700 minimum, the 760x860 default and 1200x860:
 *
 *   - the backend's health snapshot wins over the cached connected flag, so a
 *     dead session never renders as Connected;
 *   - a classified failure renders localised, actionable copy, and an
 *     administrator-remedy failure says so instead of asking for a reconnect
 *     that cannot work;
 *   - the scope rationale and the connection details are reachable, and the
 *     details carry no token value.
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
    preferred_presence: {
      enabled: false,
      availability: '',
      activity: '',
      expiry_minutes: 60
    },
    pre_meeting_suppress_minutes: 0
  },
  polling: {
    default_interval_seconds: 30,
    minimum_interval_seconds: 10,
    max_interval_seconds: 60,
    expiry_buffer_seconds: 10,
    pause_backoff_max_seconds: 300
  },
  logging: {
    enabled: true,
    log_level: 'Info',
    max_file_size_mb: 10,
    keep_files: 3,
    presence_history: false
  },
  history: { enabled: false, retention_days: 365, max_entries: 50000 },
  updates: { channel: 'stable' },
  autostart: false,
  notifications: {
    track_change: true,
    sync_stopped: true,
    auth_required: true,
    update_staged: true
  },
  locale: 'en',
  snooze_until: null,
  status_rules: { quiet_hours: [], track_rules: [] },
  presence_profiles: [],
  active_profile: null,
  playback: { source: 'auto' },
  shortcuts: { toggle_playback: 'CmdOrCtrl+Alt+P', toggle_sync: 'CmdOrCtrl+Alt+S' },
  schema_version: 3
};

/** A complete health payload, as `get_teams_connection_health` returns it. */
function health(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionState: 'connected',
    tokenPresent: true,
    tokenExpired: false,
    refreshTokenPresent: true,
    expiresAt: '2026-12-15T12:00:00+00:00',
    grantedScopes: ['Presence.Read', 'Presence.ReadWrite', 'offline_access'],
    missingRequiredScopes: [],
    lastFailureCode: null,
    lastFailureMessage: null,
    lastFailureAt: null,
    lastRefreshOutcome: 'ok',
    lastRefreshAt: '2026-12-15T11:00:00+00:00',
    ...overrides
  };
}


/** The nav-rail label for Settings in each locale this spec drives. */
const SETTINGS_NAV_LABEL: Record<string, string> = {
  en: 'Settings',
  de: 'Einstellungen'
};

interface OpenOptions {
  /** What `get_sync_status` claims — deliberately allowed to lie. */
  reportedConnected?: boolean;
  /** The authoritative health snapshot. */
  health?: Record<string, unknown>;
  locale?: string;
  /** Drive the real reconnect listener and resolve the poll successfully. */
  reconnect?: boolean;
  /** Health returned after that reconnect succeeds. */
  reconnectHealth?: Record<string, unknown>;
}

async function openConnections(page: Page, options: OpenOptions = {}): Promise<void> {
  const reportedConnected = options.reportedConnected ?? true;
  const locale = options.locale ?? 'en';
  const healthPayload = options.health ?? health();
  const reconnect = options.reconnect ?? false;
  const reconnectHealthPayload = options.reconnectHealth ?? health();
  await page.addInitScript(
    ({ config, isConnected, selectedLocale, healthSnapshot, reconnectFlow, connectedSnapshot }) => {
      localStorage.setItem('presencejam:locale', selectedLocale);
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      const listeners = new Map<string, (...args: unknown[]) => void>();
      let currentHealth = structuredClone(healthSnapshot);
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
          if (command === 'load_config') return structuredClone(config);
          if (command === 'save_config') return args?.config ?? config;
          if (command === 'get_sync_status') {
            return {
              is_syncing: false,
              current_track: null,
              spotify_connected: isConnected,
              teams_connected: isConnected,
              presence_paused: false,
              presence_gated: false,
              last_posted_status: null
            };
          }
          if (command === 'get_spotify_granted_scopes') {
            return isConnected ? ['user-modify-playback-state', 'user-read-playback-state'] : [];
          }
          if (command === 'get_teams_granted_scopes') {
            return isConnected ? ['Presence.Read', 'Presence.ReadWrite'] : [];
          }
          if (command === 'reconnect_teams') {
            if (reconnectFlow) {
              const listener = listeners.get('teams-reconnect-required');
              if (listener) {
                listener({
                  event: 'teams-reconnect-required',
                  id: 1,
                  payload: { user_initiated: true }
                });
              }
            }
            return null;
          }
          if (command === 'start_teams_auth_device_code') {
            return {
              user_code: 'ABCD-EFGH',
              verification_url: 'https://microsoft.com/devicelogin',
              device_code: 'device-code',
              interval: 5,
              expires_in: 900
            };
          }
          if (command === 'open_external_url') return null;
          if (command === 'cancel_teams_auth_poll') return null;
          if (command === 'poll_teams_auth') {
            if (reconnectFlow) {
              await new Promise((resolve) => setTimeout(resolve, 600));
              currentHealth = structuredClone(connectedSnapshot);
              // Mirror the backend command's completion event, which the
              // Settings listener uses to adopt the connected flag.
              listeners.get('teams-auth-complete')?.({
                event: 'teams-auth-complete',
                id: 2,
                payload: null
              });
            }
            return null;
          }
          if (command === 'get_teams_connection_health') return structuredClone(currentHealth);
          if (command === 'preview_status') {
            const format = String(args?.format ?? '');
            return format.replaceAll('{artist}', 'The Artist').replaceAll('{track}', 'The Track');
          }
          if (command === 'get_presence_history') return [];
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
    {
      // The boot path applies `config.locale`, so the stored-locale mirror
      // alone would be overridden back to English.
      config: { ...CONFIG, locale },
      isConnected: reportedConnected,
      selectedLocale: locale,
      healthSnapshot: healthPayload,
      reconnectFlow: reconnect,
      connectedSnapshot: reconnectHealthPayload
    }
  );

  await page.goto('/');
  // Boot is Vite's cold compile on a fresh dev server: give it room, since
  // what these tests assert is the card, not the boot latency.
  await expect(page.locator('.dashboard')).toBeVisible({ timeout: 20_000 });
  // The nav rail's accessible name is the localised label, so it has to be
  // named per locale rather than assumed English.
  await page
    .locator('nav.ui-navrail')
    .getByRole('button', { name: SETTINGS_NAV_LABEL[locale] ?? 'Settings', exact: true })
    .click();
  await expect(page.locator('.shell .settings')).toBeVisible({ timeout: 10_000 });
  await page.locator('#settings-tab-connections').click();
  await expect(page.locator('#settings-panel-connections')).toBeVisible({ timeout: 10_000 });
}

/**
 * The origin under test, from the Playwright config rather than a literal:
 * several worktrees can be running their own dev server, and a hardcoded
 * port would silently drive a different checkout.
 */
function baseUrl(): string {
  return String(test.info().project.use.baseURL ?? 'http://127.0.0.1:4173');
}

/**
 * The Teams card, scoped by its own title so the Spotify card's badge
 * (which also reads "Connected") and its controls never match.
 */
function teamsCard(page: Page) {
  return page
    .locator('.ui-card')
    .filter({ has: page.locator('.ui-card__title', { hasText: /^Microsoft Teams$/ }) });
}

for (const size of SIZES) {
  test(`Teams card is truthful and fits at ${size.label}`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: baseUrl(),
      viewport: { width: size.width, height: size.height }
    });
    const page = await context.newPage();
    try {
      // The backend flag claims connected; the health snapshot says the token
      // expired. The card must follow health, not the flag.
      await openConnections(page, {
        reportedConnected: true,
        health: health({ sessionState: 'expired', tokenExpired: true })
      });

      const card = teamsCard(page);
      await expect(card).toBeVisible();

      // Truthful: never "Connected" for an expired token.
      await expect(card.getByText('Connected', { exact: true })).toHaveCount(0);
      await expect(card.getByText('Session expired', { exact: true })).toBeVisible();
      // …and there is exactly one action, labelled in the app's own words.
      await expect(card.getByRole('button', { name: 'Reconnect Teams' })).toHaveCount(1);

      // No horizontal overflow: the card and every control stay inside the
      // shell at the declared minimum width.
      const geometry = await page.evaluate(() => {
        const panel = document.querySelector(
          '#settings-panel-connections'
        ) as HTMLElement;
        const wide = [...panel.querySelectorAll('input, select, textarea, button')]
          .map((el) => el.getBoundingClientRect().width)
          .filter((width) => width > 900);
        return {
          documentScrollWidth: document.documentElement.scrollWidth,
          documentClientWidth: document.documentElement.clientWidth,
          panelScrollWidth: panel.scrollWidth,
          panelClientWidth: panel.clientWidth,
          wideControlCount: wide.length
        };
      });
      expect(geometry.documentScrollWidth).toBeLessThanOrEqual(
        geometry.documentClientWidth
      );
      expect(geometry.panelScrollWidth).toBeLessThanOrEqual(geometry.panelClientWidth);
      expect(geometry.wideControlCount).toBe(0);
    } finally {
      await context.close();
    }
  });
}

test('a classified failure renders localised, actionable copy', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, {
      reportedConnected: true,
      health: health({
        sessionState: 'reauth_required',
        lastFailureCode: 'refresh_token_invalid',
        lastFailureMessage: 'refresh token revoked'
      })
    });

    const card = teamsCard(page);
    await expect(card.getByText('Your sign-in is no longer valid')).toBeVisible();
    await expect(
      card.getByText(/Microsoft revoked or expired the saved sign-in/)
    ).toBeVisible();
    // A revoked token is a user remedy: no administrator hint.
    await expect(card.getByText('Send this to your administrator')).toHaveCount(0);
    await expect(card.getByText('Reconnect needed', { exact: true })).toBeVisible();

    // Card title is h2; the failure heading beneath it must be h3, not h4
    // (which skipped a heading level in the failure state).
    const levels = await card.evaluate((el) =>
      [...el.querySelectorAll('h1,h2,h3,h4,h5,h6')]
        .filter((h) => (h as HTMLElement).offsetParent !== null)
        .map((h) => Number(h.tagName[1]))
    );
    expect(levels).toEqual([2, 3]);
    expect(levels[1] - levels[0]).toBeLessThanOrEqual(1);
  } finally {
    await context.close();
  }
});

test('a connected session does not show a recorded transient failure as broken', async ({
  browser
}) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, {
      reportedConnected: true,
      health: health({
        sessionState: 'connected',
        lastFailureCode: 'network_error',
        lastFailureMessage: 'Microsoft Teams is temporarily unavailable. Retrying shortly.'
      })
    });

    const card = teamsCard(page);
    // The session is healthy: Connected badge, no "What went wrong" alert.
    await expect(card.getByText('Connected', { exact: true })).toBeVisible();
    await expect(card.locator('.failure-guidance')).toHaveCount(0);
    await expect(card.getByText('What went wrong')).toHaveCount(0);
    // The historical verdict stays truthful in Connection details.
    await card.locator('summary', { hasText: 'Connection details' }).click();
    const details = card.locator('.health-grid');
    await expect(details.getByText('network_error', { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('an administrator-remedy failure does not ask for a reconnect alone', async ({
  browser
}) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, {
      reportedConnected: false,
      health: health({
        sessionState: 'action_required',
        tokenPresent: false,
        refreshTokenPresent: false,
        lastFailureCode: 'device_code_flow_disabled'
      })
    });

    const card = teamsCard(page);
    await expect(card.getByText('Action needed', { exact: true })).toBeVisible();
    await expect(card.getByText('Device-code sign-in is disabled')).toBeVisible();
    await expect(
      card.getByText(/Your organisation blocks the Microsoft device-code sign-in flow/)
    ).toBeVisible();
    // The card says the remedy is an administrator's, so the user is not sent
    // round a reconnect loop that keeps failing.
    await expect(card.getByText('Send this to your administrator')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('the failure copy is translated, not the English fallback', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, {
      reportedConnected: false,
      locale: 'de',
      health: health({
        sessionState: 'action_required',
        lastFailureCode: 'admin_consent_required'
      })
    });

    const card = teamsCard(page);
    await expect(card.getByText('Eine Administration muss den Zugriff freigeben')).toBeVisible();
    // No raw key and no English sentence leaked into the German card.
    await expect(card.getByText('teams.failure.admin_consent_required.title')).toHaveCount(0);
    await expect(card.getByText('An administrator must approve access')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('a successful reconnect leaves the failed state and shows connected', async ({
  browser
}) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, {
      reportedConnected: false,
      reconnect: true,
      health: health({
        sessionState: 'reauth_required',
        lastFailureCode: 'refresh_token_invalid',
        lastFailureMessage: 'refresh token revoked'
      }),
      reconnectHealth: health({ sessionState: 'connected' })
    });

    const card = teamsCard(page);
    await expect(card.getByText('Your sign-in is no longer valid')).toBeVisible();
    await expect(card.getByText('Reconnect needed', { exact: true })).toBeVisible();

    await card.getByRole('button', { name: 'Reconnect Teams' }).click();

    // While the fresh sign-in waits, the old failure guidance must be gone
    // rather than lingering beside the device code.
    await expect(card.getByText('ABCD-EFGH')).toBeVisible();
    await expect(card.locator('.failure-guidance')).toHaveCount(0);

    // After the poll succeeds, health is refreshed and the card leaves the
    // failed state without a manual refresh or remount.
    await expect(card.getByText('Connected', { exact: true })).toBeVisible({
      timeout: 10_000
    });
    await expect(card.locator('.failure-guidance')).toHaveCount(0);
    await expect(card.getByText('Your sign-in is no longer valid')).toHaveCount(0);
    await expect(card.getByText('Reconnect needed', { exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('a dead health snapshot after a successful reconnect is not ignored', async ({
  browser
}) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, {
      reportedConnected: true,
      reconnect: true,
      health: health({
        sessionState: 'reauth_required',
        lastFailureCode: 'refresh_token_invalid',
        lastFailureMessage: 'refresh token revoked'
      }),
      reconnectHealth: health({
        sessionState: 'reauth_required',
        lastFailureCode: 'refresh_token_invalid',
        lastFailureMessage: 'refresh token revoked'
      })
    });

    const card = teamsCard(page);
    await card.getByRole('button', { name: 'Reconnect Teams' }).click();
    await expect(card.getByText('ABCD-EFGH')).toBeVisible();

    // The post-success health read reports the token is dead again while the
    // sync-status flag still claims connected. The card must follow health.
    await expect(card.getByText('Reconnect needed', { exact: true })).toBeVisible({
      timeout: 10_000
    });
    await expect(card.getByText('Your sign-in is no longer valid')).toBeVisible();
    await expect(card.getByText('Connected', { exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('a first-time connection shows the connect hint, not the dead-session hint', async ({
  browser
}) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, {
      reportedConnected: false,
      health: health({
        sessionState: 'disconnected',
        tokenPresent: false,
        refreshTokenPresent: false,
        expiresAt: null
      })
    });

    const card = teamsCard(page);
    await expect(card.getByText('Not connected', { exact: true })).toBeVisible();
    await expect(
      card.getByText('Connect your Microsoft account to start syncing your status to Teams.')
    ).toBeVisible();
    await expect(
      card.getByText('Reconnect clears the dead session and starts a fresh Microsoft sign-in.')
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('scope rationale and connection details are reachable without a token value', async ({
  browser
}) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, { reportedConnected: true, health: health() });

    const card = teamsCard(page);

    // Scope rationale: what is asked for, and what is explicitly not.
    await card.getByText('What PresenceJam asks for').click();
    await expect(
      card.getByText(/It does not read your chats, channels, files, mail/)
    ).toBeVisible();
    const scopeList = card.locator('.scope-list code');
    await expect(scopeList).toHaveCount(3);
    await expect(scopeList.first()).toHaveText('Presence.Read');

    // Connection details: presence flags only.
    await card.locator('summary', { hasText: 'Connection details' }).click();
    const details = card.locator('.health-grid');
    await expect(details).toBeVisible();
    await expect(details.getByText('Token stored', { exact: true })).toBeVisible();
    // Nothing that could be a bearer credential.
    const text = await card.innerText();
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(text).not.toMatch(/refresh-token-value/);
    // "Never" is the honest value for a session with no recorded failure.
    await expect(details.getByText('Never')).toHaveCount(1);
  } finally {
    await context.close();
  }
});

test('a missing required scope is named in the details', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: baseUrl(),
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openConnections(page, {
      reportedConnected: true,
      health: health({
        grantedScopes: ['Presence.Read'],
        missingRequiredScopes: ['Presence.ReadWrite']
      })
    });

    const card = teamsCard(page);
    await card.locator('summary', { hasText: 'Connection details' }).click();
    await expect(
      card.getByText('Missing required permissions: Presence.ReadWrite')
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
