import { expect, test, type Page } from '@playwright/test';

/**
 * #743 — the skip link the shared layout renders in every webview must work
 * in a popped-out pane too.
 *
 * Before the fix, `/detached/<pane>` mounted `LogViewer` / `Settings` with no
 * `#main-content` anywhere in the document, so the link was the first tab
 * stop and activating it left focus exactly where it was — a bypass that
 * silently failed in the window the keyboard-heavy "watch the log beside
 * Teams" workflow actually uses.
 *
 * Fails pre-fix: `#main-content` does not exist in the pane at all, so the
 * fragment navigation has nothing to move focus to.
 */
async function openDetachedPane(page: Page, pane: 'logs' | 'settings'): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('presencejam:locale', 'en');

    let callbackId = 0;
    const callbacks = new Map<number, (...args: unknown[]) => void>();
    const internals = {
      metadata: { currentWindow: { label: 'detached' } },
      transformCallback(callback: (...args: unknown[]) => void): number {
        const id = ++callbackId;
        callbacks.set(id, callback);
        return id;
      },
      async invoke(command: string): Promise<unknown> {
        if (command === 'get_recent_logs') return [];
        if (command === 'plugin:event|listen') return callbackId;
        if (command === 'plugin:event|unlisten') return null;
        if (command === 'load_config') {
          return {
            spotify: {
              client_id: '',
              client_secret_set: false,
              client_secret_state: 'absent',
              redirect_uri: 'presencejam://callback'
            },
            teams: {
              status_format: '🎵 {artist} - {track} 🎧',
              clear_on_pause: true,
              profanity_filter: true,
              profanity_placeholder: '****',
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
            updates: { channel: 'stable' },
            autostart: false,
            notifications: {
              track_change: false,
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
            shortcuts: {
              toggle_playback: 'CmdOrCtrl+Alt+P',
              toggle_sync: 'CmdOrCtrl+Alt+S'
            },
            schema_version: 3
          };
        }
        if (command === 'get_sync_status') {
          return {
            is_syncing: false,
            current_track: null,
            spotify_connected: true,
            teams_connected: true
          };
        }
        if (command === 'get_spotify_granted_scopes') return [];
        if (command === 'get_teams_granted_scopes') return [];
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
  });

  await page.goto(`/detached/${pane}`);
}

test('the Logs pane skip link moves focus to the pane body', async ({ page }) => {
  await openDetachedPane(page, 'logs');
  await expect(page.locator('.log-viewer')).toBeVisible();

  await page.locator('.skip-link').focus();
  await page.keyboard.press('Enter');

  await expect
    .poll(async () =>
      page.evaluate(() => {
        const active = document.activeElement;
        return {
          id: active?.id ?? '',
          isBody: active === document.body,
          wrapsPaneBody: Boolean(active?.querySelector('.log-viewer'))
        };
      })
    )
    .toEqual({ id: 'main-content', isBody: false, wrapsPaneBody: true });
});

test('the Settings pane skip link moves focus to the pane body', async ({ page }) => {
  await openDetachedPane(page, 'settings');
  await expect(page.locator('.settings')).toBeVisible();

  await page.locator('.skip-link').focus();
  await page.keyboard.press('Enter');

  await expect
    .poll(async () =>
      page.evaluate(() => {
        const active = document.activeElement;
        return {
          id: active?.id ?? '',
          isBody: active === document.body,
          wrapsPaneBody: Boolean(active?.querySelector('.settings'))
        };
      })
    )
    .toEqual({ id: 'main-content', isBody: false, wrapsPaneBody: true });
});
