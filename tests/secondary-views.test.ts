/**
 * V6-09 — behaviour pins for the rebuilt secondary views.
 *
 * Each block covers the contract the redesign adds without re-testing the
 * legacy slices their own files already own: Logs search/copy/refresh,
 * Diagnostics grouped copy and privacy, About's single version source,
 * Reconnect's one state per provider plus confirmed disconnect, and the update
 * banner's version/channel/notes row.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Listener = (event: { payload: unknown }) => void;
const listeners: Array<{ event: string; fn: Listener }> = [];

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, fn: Listener) => {
    const entry = { event, fn };
    listeners.push(entry);
    return () => {
      const index = listeners.indexOf(entry);
      if (index >= 0) listeners.splice(index, 1);
    };
  })
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => '4.5.2') }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => 'granted'),
  sendNotification: vi.fn()
}));
vi.mock('#lib/stores/detach', () => ({
  popOut: vi.fn(async () => {}),
  popIn: vi.fn(async () => {}),
  detachedPanes: { subscribe: (run: (v: unknown) => void) => { run({ logs: false, settings: false }); return () => {}; } },
  focusDetached: vi.fn(async () => {}),
  reconcileDetachedPanes: vi.fn(async () => {})
}));

import { invoke } from '@tauri-apps/api/core';
import type { Mock } from 'vitest';
import LogViewer from '#lib/components/LogViewer.svelte';
import Diagnostics from '#lib/components/Diagnostics.svelte';
import About from '#lib/components/About.svelte';
import Reconnect from '#lib/components/Reconnect.svelte';
import UpdatePrompt from '#lib/components/UpdatePrompt.svelte';
import { defaultConfig, configHydrated, configStore } from '#lib/stores/config';
import { authFlow, resetAuthFlow, setSpotifyPhase } from '#lib/stores/authFlow.svelte';
import { t, i18n } from '#lib/i18n';
import type { DiagnosticsSnapshot } from '#lib/types';

const invokeMock = invoke as unknown as Mock;
const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
  version: string;
};

function emit(level: number, message: string) {
  for (const listener of [...listeners]) {
    if (listener.event === 'log://log') listener.fn({ payload: { level, message } });
  }
}

function snapshot(): DiagnosticsSnapshot {
  return {
    app_version: '4.8.0',
    tauri_version: '2.0.0',
    os: { platform: 'linux', arch: 'x86_64', family: 'unix' },
    config: {
      spotify_client_id: '',
      redirect_uri: 'presencejam://callback',
      client_secret_set: false,
      clear_on_pause: true,
      profanity_filter: true,
      start_minimized: false,
      availability_sync: false,
      presence_gate: false,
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
    log_source_status: 'ok',
    failed_update_install: null
  } as unknown as DiagnosticsSnapshot;
}

beforeEach(() => {
  listeners.length = 0;
  invokeMock.mockReset();
  resetAuthFlow();
  configStore.set(structuredClone(defaultConfig));
  configHydrated.set(false);
  void i18n.set('en');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => undefined) }
  });
});

afterEach(() => cleanup());

describe('Logs Studio search, copy and refresh', () => {
  it('filters with the search box and reports the match count', async () => {
    const { container, getByLabelText } = render(LogViewer);
    await Promise.resolve();
    emit(3, 'alpha event');
    emit(5, 'beta failure');
    await tick();

    await fireEvent.input(getByLabelText(t('logs.searchAria')), { target: { value: 'alpha' } });
    await tick();

    const rows = [...container.querySelectorAll('.log-entry')];
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('alpha event');
    expect(container.querySelector('.match-count')?.textContent?.trim()).toBe(
      t('logs.matches_one', { count: 1 })
    );
  });

  it('copies the visible rows and confirms it', async () => {
    const { container, getByRole } = render(LogViewer);
    await Promise.resolve();
    emit(3, 'visible line');
    await tick();

    await fireEvent.click(getByRole('button', { name: t('logs.copyVisible') }));

    const writeText = navigator.clipboard.writeText as unknown as Mock;
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('visible line');
    await waitFor(() =>
      expect(container.textContent).toContain(t('logs.visibleCopied_one', { count: 1 }))
    );
  });

  it('refreshes from the on-disk tail', async () => {
    let lines = ['[2026-01-01][12:00:00][pj][INFO] first tail'];
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'get_recent_logs' ? lines : undefined
    );
    const { container, getByRole } = render(LogViewer);
    await waitFor(() => expect(container.textContent).toContain('first tail'));

    lines = ['[2026-01-01][12:00:01][pj][INFO] second tail'];
    await fireEvent.click(getByRole('button', { name: t('logs.refresh') }));

    await waitFor(() => expect(container.textContent).toContain('second tail'));
    expect(container.textContent).not.toContain('first tail');
  });

  it('does not show the copy hint under an open-folder error', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_recent_logs') return [];
      if (cmd === 'open_logs_folder') throw new Error('no file manager');
      return undefined;
    });
    const { container, getByRole } = render(LogViewer);
    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([c]) => c === 'get_recent_logs')).toBe(true)
    );
    await fireEvent.click(getByRole('button', { name: t('logs.openFolder') }));
    await waitFor(() => expect(container.textContent).toContain('no file manager'));
    expect(container.textContent).not.toContain(t('logs.copyVisibleHint'));
  });
});

describe('Diagnostics Studio groups', () => {
  it('copies one group without copying the whole snapshot', async () => {
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'get_diagnostics_snapshot' ? snapshot() : undefined
    );
    const { getByRole, getByText } = render(Diagnostics);
    await waitFor(() => expect(getByText(t('diagnostics.connections'))).not.toBeNull());

    await fireEvent.click(
      getByRole('button', { name: t('diagnostics.copyGroup', { group: t('diagnostics.connections') }) })
    );

    const writeText = navigator.clipboard.writeText as unknown as Mock;
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(writeText.mock.calls[0][0] as string);
    expect(Object.keys(payload)).toEqual(['connections']);
    expect(payload.connections.tokens.teams_connected).toBe(true);
    expect(payload.config).toBeUndefined();
  });

  it('uses the localized group label in copy feedback while keeping the JSON namespace stable', async () => {
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'get_diagnostics_snapshot' ? snapshot() : undefined
    );
    await i18n.set('de');
    const { container, getByRole } = render(Diagnostics);
    await waitFor(() => expect(getByRole('button', { name: t('diagnostics.copyGroup', { group: 'Verbindungen' }) })).toBeTruthy());

    await fireEvent.click(
      getByRole('button', { name: t('diagnostics.copyGroup', { group: 'Verbindungen' }) })
    );

    const writeText = navigator.clipboard.writeText as unknown as Mock;
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(writeText.mock.calls[0][0] as string);
    expect(Object.keys(payload)).toEqual(['connections']);
    await waitFor(() =>
      expect(container.textContent).toContain('Verbindungen in die Zwischenablage kopiert.')
    );
    expect(container.textContent).not.toContain('connections copied to clipboard');
  });

  it('states what is excluded from the snapshot', async () => {
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'get_diagnostics_snapshot' ? snapshot() : undefined
    );
    const { container } = render(Diagnostics);
    await waitFor(() => expect(container.querySelector('.privacy-card')).not.toBeNull());
    expect(container.querySelector('.privacy-card')?.textContent).toContain(
      t('diagnostics.privacyExcluded')
    );
    expect(t('diagnostics.privacyExcluded')).toContain('Never included');
  });

  it('refreshes the snapshot from the header action', async () => {
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'get_diagnostics_snapshot' ? snapshot() : undefined
    );
    const { getByRole } = render(Diagnostics);
    await waitFor(() =>
      expect(invokeMock.mock.calls.filter(([c]) => c === 'get_diagnostics_snapshot')).toHaveLength(1)
    );
    await fireEvent.click(getByRole('button', { name: t('diagnostics.refresh') }));
    await waitFor(() =>
      expect(invokeMock.mock.calls.filter(([c]) => c === 'get_diagnostics_snapshot')).toHaveLength(2)
    );
  });
});

describe('About Studio', () => {
  it('renders one version string and real project links', () => {
    const { container } = render(About);
    const version = container.querySelector('.version')?.textContent?.trim() ?? '';
    expect(version).toContain(pkg.version);
    // One source, one rendering.
    const versionPattern = new RegExp(pkg.version.replace(/\./g, '\\.'), 'g');
    expect((container.textContent?.match(versionPattern) ?? []).length).toBe(1);
    const hrefs = [...container.querySelectorAll('.links a')].map((a) => a.getAttribute('href'));
    expect(hrefs.every((href) => href?.startsWith('https://github.com/Carme99/PresenceJam-Desktop'))).toBe(true);
    expect(hrefs.some((href) => href?.endsWith('/blob/main/LICENSE'))).toBe(true);
  });
});

describe('Reconnect Studio states and disconnect', () => {
  function mockConnected() {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'load_config') {
        return {
          ...structuredClone(defaultConfig),
          spotify: {
            ...defaultConfig.spotify,
            client_id: 'a'.repeat(32),
            client_secret_set: true,
            client_secret_state: 'present'
          }
        };
      }
      if (cmd === 'get_sync_status') {
        return { is_syncing: false, current_track: null, spotify_connected: true, teams_connected: true };
      }
      return undefined;
    });
  }

  it('shows one badge per provider and a manage action instead of duplicating state', async () => {
    mockConnected();
    const { container } = render(Reconnect);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_sync_status'));

    expect(container.querySelectorAll('.ui-badge').length).toBe(2);
    expect(container.querySelectorAll('.ui-badge')[0].textContent).toContain(t('common.connected'));
    expect(container.querySelectorAll('.ui-badge')[1].textContent).toContain(t('common.connected'));
    expect(container.textContent).not.toContain('Reconnect Teams');
    expect(container.querySelectorAll('button').length).toBeGreaterThan(0);
  });

  it('confirms before running the destructive disconnect', async () => {
    mockConnected();
    const { container, getByRole, getAllByRole } = render(Reconnect);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_sync_status'));

    await fireEvent.click(getByRole('button', { name: t('reconnect.disconnectAction') }));
    expect(container.textContent).toContain(t('reconnect.disconnectConfirm'));
    expect(invokeMock.mock.calls.some(([c]) => c === 'reset_local_token_storage')).toBe(false);

    // Arming moves focus to the confirm button and announces the confirmation.
    const confirmText = container.querySelector('[role="alert"]');
    expect(confirmText?.textContent).toContain(t('reconnect.disconnectConfirm'));
    const buttons = getAllByRole('button', { name: t('reconnect.disconnectAction') });
    await waitFor(() => expect(document.activeElement).toBe(buttons[buttons.length - 1]));
    await fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('reset_local_token_storage')
    );
    await waitFor(() =>
      expect(container.textContent).toContain(t('reconnect.disconnectDone'))
    );
  });

  it('shows ready to reconnect, not missing credentials, after confirmed disconnect', async () => {
    let connected = true;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'load_config') {
        return {
          ...structuredClone(defaultConfig),
          spotify: {
            ...defaultConfig.spotify,
            client_id: 'a'.repeat(32),
            client_secret_set: true,
            client_secret_state: 'present'
          }
        };
      }
      if (cmd === 'get_sync_status') {
        return { is_syncing: false, current_track: null, spotify_connected: connected, teams_connected: connected };
      }
      if (cmd === 'reset_local_token_storage') {
        connected = false;
        return undefined;
      }
      return undefined;
    });
    const { container, getByRole, getAllByRole } = render(Reconnect);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_sync_status'));
    await waitFor(() =>
      expect(container.querySelectorAll('.ui-badge')[0]?.textContent).toContain(t('common.connected'))
    );

    await fireEvent.click(getByRole('button', { name: t('reconnect.disconnectAction') }));
    const buttons = getAllByRole('button', { name: t('reconnect.disconnectAction') });
    await fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() =>
      expect(container.textContent).toContain(t('reconnect.disconnectDone'))
    );
    const badges = [...container.querySelectorAll('.ui-badge')];
    expect(badges[0].textContent).toContain(t('reconnect.readyToReconnect'));
    expect(badges[1].textContent).toContain(t('reconnect.readyToReconnect'));
    expect(container.textContent).not.toContain(t('reconnect.missingCredentials'));
    expect(container.textContent).not.toContain(t('reconnect.spotifyNotConfigured'));
    expect(getByRole('button', { name: t('settings.reconnectSpotify') })).toBeTruthy();
  });

  it('starts a new Spotify flow from the connected card even after a prior success', async () => {
    mockConnected();
    setSpotifyPhase('done');
    const { getByRole } = render(Reconnect);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_sync_status'));

    await fireEvent.click(getByRole('button', { name: t('settings.reconnectSpotify') }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('start_spotify_reconnect', expect.anything())
    );
    expect(authFlow.spotify.phase).toBe('waiting');
  });
});

describe('UpdatePrompt Studio metadata', () => {
  it('shows the version pair, channel and release notes', async () => {
    configHydrated.set(true);
    configStore.set({ ...structuredClone(defaultConfig), updates: { channel: 'stable' } });
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'check_for_update') {
        return {
          version: '4.8.1',
          notes: 'A calmer update banner.',
          pub_date: '2026-12-01T00:00:00Z',
          install: { kind: 'in-app' }
        };
      }
      return undefined;
    });

    const { container } = render(UpdatePrompt);
    await waitFor(() => expect(container.querySelector('.update-banner')).not.toBeNull());

    await waitFor(() =>
      expect(container.querySelector('.update-versions')?.textContent).toContain('4.5.2')
    );
    expect(container.querySelector('.update-versions')?.textContent).toContain('4.8.1');
    expect(container.querySelector('.update-meta .ui-badge')?.textContent).toContain(
      t('update.channelStable')
    );
    expect(container.querySelector('.update-details')?.textContent).toContain(
      t('update.releaseNotes')
    );
    expect(container.querySelector('.update-details')?.textContent).toContain(
      'A calmer update banner.'
    );
    // The stable channel keeps the immediate install path offered.
    expect(
      within(container).getByRole('button', { name: t('update.downloadAndInstall') })
    ).toBeTruthy();
  });
});
