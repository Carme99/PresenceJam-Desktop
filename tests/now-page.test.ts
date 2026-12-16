/**
 * V6-04 — Studio Now page behaviour.
 *
 * Retargets the Dashboard's long-standing command/event coverage onto the new
 * Now layout and adds the interactions the redesign introduces: the manual
 * status sheet, snooze presets, the gate explainer, playback controls, the
 * Today feed, connection/health states and the feature-gated history prompt.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import type { Mock } from 'vitest';

type Listener = { event: string; fn: (e: { payload: unknown }) => void };
const listeners: Listener[] = [];

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, fn: (e: unknown) => void) => {
    const entry = { event, fn: fn as Listener['fn'] };
    listeners.push(entry);
    return () => {
      const i = listeners.indexOf(entry);
      if (i >= 0) listeners.splice(i, 1);
    };
  })
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import Dashboard from '#lib/components/Dashboard.svelte';
import { presence, INITIAL_PRESENCE } from '#lib/stores/presence';
import { currentView } from '#lib/stores/app';
import { configStore, defaultConfig } from '#lib/stores/config';
import { resetDashboardHydration } from '#lib/stores/dashboardHydration';
import { i18n, t } from '#lib/i18n';
import type { AppConfig } from '#lib/types';

const invokeMock = invoke as unknown as Mock;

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
  actions: {
    seeking: true,
    setting_volume: true,
    toggling_shuffle: true,
    toggling_repeat_context: true,
    toggling_repeat_track: true,
    skipping_prev: true,
    skipping_next: true,
    resuming: true,
    pausing: true,
    transferring_playback: true
  }
};

function syncStatus(overrides: Record<string, unknown> = {}) {
  return {
    is_syncing: true,
    current_track: TRACK,
    spotify_connected: true,
    teams_connected: true,
    last_posted_status: null,
    presence_gated: false,
    presence_paused: false,
    ...overrides
  };
}

let status: ReturnType<typeof syncStatus>;
let manualSnapshot: {
  manual_status: { message: string; expires_at: string; set_at: string } | null;
  recent: { message: string; used_at: string }[];
} | null;
let historyEntries: Array<Record<string, unknown>>;
let loadConfigResult: AppConfig;

async function emit(event: string, payload: unknown = {}) {
  for (const l of [...listeners]) {
    if (l.event === event) l.fn({ payload });
  }
  await tick();
}

async function listenerReady(event: string) {
  await waitFor(() => {
    expect(listeners.filter((l) => l.event === event).length).toBeGreaterThan(0);
  });
}

beforeEach(() => {
  listeners.length = 0;
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
  presence.set({ ...INITIAL_PRESENCE });
  currentView.set('dashboard');
  configStore.set(structuredClone(defaultConfig));
  loadConfigResult = structuredClone(defaultConfig);
  manualSnapshot = null;
  historyEntries = [];
  status = syncStatus();
  resetDashboardHydration();
  void i18n.set('en');
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case 'get_sync_status':
        return status;
      case 'load_config':
        return loadConfigResult;
      case 'save_config':
        return (args?.config as AppConfig) ?? get(configStore);
      case 'load_manual_status_command':
        return manualSnapshot;
      case 'set_manual_status': {
        const now = new Date();
        manualSnapshot = {
          manual_status: {
            message: String(args?.message ?? ''),
            expires_at: new Date(now.getTime() + Number(args?.expiryMinutes ?? 60) * 60_000).toISOString(),
            set_at: now.toISOString()
          },
          recent: [
            { message: String(args?.message ?? ''), used_at: now.toISOString() },
            ...(manualSnapshot?.recent ?? [])
          ]
        };
        return manualSnapshot.manual_status;
      }
      case 'clear_manual_status_command':
        if (manualSnapshot) manualSnapshot = { ...manualSnapshot, manual_status: null };
        return null;
      case 'get_presence_history':
        return historyEntries;
      case 'explain_rules':
        return { matched_index: 0, summary: 'Quiet hours 22:00–07:00' };
      case 'start_syncing':
      case 'stop_syncing':
      case 'refresh_status':
      case 'update_tray_menu_state':
        return null;
      case 'set_volume':
      case 'seek':
        return null;
      default:
        return undefined;
    }
  });
});

afterEach(() => {
  cleanup();
});

describe('Now page manual status Sheet', () => {
  it('opens from quick actions, closes with Escape, and submits through set_manual_status', async () => {
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());

    const open = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('now.manualStatusOpen'))
    ) as HTMLButtonElement;
    expect(open).toBeTruthy();
    await fireEvent.click(open);
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).not.toBeNull());

    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeNull());

    await fireEvent.click(open);
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).not.toBeNull());

    const input = container.querySelector('#manual-status-input') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'Heads down' } });
    const select = container.querySelector('[role="dialog"] select') as HTMLSelectElement;
    await fireEvent.change(select, { target: { value: '30' } });

    const submit = [...container.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes(t('dashboard.manualStatusSet'))
    ) as HTMLButtonElement;
    await fireEvent.click(submit);

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('set_manual_status', {
        message: 'Heads down',
        expiryMinutes: 30
      })
    );
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeNull());
    await waitFor(() =>
      expect(container.querySelector('.manual-status-active')?.textContent).toMatch(
        /Active until \d{2}:\d{2}/
      )
    );
  });

  it('shows recent statuses, picks one, and clears the active status', async () => {
    manualSnapshot = {
      manual_status: {
        message: 'Heads down',
        expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        set_at: new Date().toISOString()
      },
      recent: [{ message: 'In a meeting', used_at: new Date().toISOString() }]
    };
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());

    const open = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('now.manualStatusOpen'))
    ) as HTMLButtonElement;
    await fireEvent.click(open);
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).not.toBeNull());

    const recent = container.querySelector('.recent-pick') as HTMLButtonElement;
    expect(recent.textContent).toContain('In a meeting');
    await fireEvent.click(recent);
    expect((container.querySelector('#manual-status-input') as HTMLInputElement).value).toBe(
      'In a meeting'
    );

    const clear = [...container.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes(t('dashboard.manualStatusClear'))
    ) as HTMLButtonElement;
    expect(clear).toBeTruthy();
    await fireEvent.click(clear);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('clear_manual_status_command'));
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeNull());
    expect(container.querySelector('.manual-status-active')).toBeNull();
  });

  it('updates from a manual-status-updated event without a remount', async () => {
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    await listenerReady('manual-status-updated');

    const nextStatus = {
      message: 'From the tray',
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      set_at: new Date().toISOString()
    };
    manualSnapshot = { manual_status: nextStatus, recent: [] };
    await emit('manual-status-updated', { manual_status: nextStatus });
    await waitFor(() =>
      expect(container.querySelector('.manual-status-active')?.textContent).toMatch(
        /Active until \d{2}:\d{2}/
      )
    );
  });
});

describe('Now page snooze controls', () => {
  it('arms a snooze preset through save_config and resumes it', async () => {
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());

    const preset = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('now.snooze30'))
    ) as HTMLButtonElement;
    expect(preset).toBeTruthy();
    await fireEvent.click(preset);

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        'save_config',
        expect.objectContaining({
          config: expect.objectContaining({ snooze_until: expect.any(String) })
        })
      )
    );
    await waitFor(() => expect(container.querySelector('.snooze-chip')).not.toBeNull());

    const resume = container.querySelector('.snooze-resume') as HTMLButtonElement;
    expect(resume.textContent).toContain(t('dashboard.snoozeResume'));
    await fireEvent.click(resume);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        'save_config',
        expect.objectContaining({
          config: expect.objectContaining({ snooze_until: null })
        })
      )
    );
    await waitFor(() => expect(container.querySelector('.snooze-chip')).toBeNull());
  });
});

describe('Now page gate explainer', () => {
  it('asks explain_rules when the why disclosure is opened while gated', async () => {
    status = syncStatus({ presence_gated: true });
    presence.set({ ...INITIAL_PRESENCE, gated: true, gatedReason: 'quiet-hours' });
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.presence-chip')).not.toBeNull());
    expect(container.querySelector('.presence-chip')?.textContent?.trim()).toBe(
      t('dashboard.presenceGatedQuietHours')
    );

    const details = container.querySelector('details.gate-why') as HTMLDetailsElement;
    const summary = details.querySelector('summary') as HTMLElement;
    await fireEvent.click(summary);

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        'explain_rules',
        expect.objectContaining({
          syntheticTrack: expect.objectContaining({ track: TRACK.title, artist: TRACK.artist })
        })
      )
    );
    await waitFor(() =>
      expect(container.querySelector('.gate-why-headline')?.textContent).toContain(
        t('rules.testSummaryRuleMatched', { index: 1, summary: 'Quiet hours 22:00–07:00' })
      )
    );
  });

  it('shows the no-gate explanation before any gate is active', async () => {
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    const details = container.querySelector('details.gate-why') as HTMLDetailsElement;
    await fireEvent.click(details.querySelector('summary') as HTMLElement);
    await waitFor(() =>
      expect(details.textContent).toContain(t('dashboard.gateWhyEmpty'))
    );
  });
});

describe('Now page playback controls', () => {
  it('seeks on progress click and commits volume changes', async () => {
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());

    const bar = container.querySelector('.progress-bar') as HTMLButtonElement;
    bar.getBoundingClientRect = () =>
      ({
        left: 0,
        width: 100,
        top: 0,
        height: 4,
        right: 100,
        bottom: 4,
        x: 0,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect;
    bar.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50 }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('seek', { positionMs: 100000 })
    );

    const volume = container.querySelector('.volume-slider-label input') as HTMLInputElement;
    expect(volume.disabled).toBe(false);
    await fireEvent.input(volume, { target: { value: '42' } });
    await fireEvent.change(volume, { target: { value: '42' } });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('set_volume', { percent: 42 }));
  });

  it('disables seek and volume when the active device refuses the capability', async () => {
    status = syncStatus({
      current_track: {
        ...TRACK,
        actions: { ...TRACK.actions, seeking: false, setting_volume: false }
      }
    });
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    expect((container.querySelector('.progress-bar') as HTMLButtonElement).disabled).toBe(true);
    expect((container.querySelector('.volume-slider-label input') as HTMLInputElement).disabled).toBe(
      true
    );
  });
});

describe('Now page Today feed', () => {
  it('shows the three most recent decisions and opens History', async () => {
    historyEntries = [
      { at: '2026-01-01T10:00:00Z', kind: 'presence-updated', note: 'posted', posted_status: '🎵 Old' },
      { at: '2026-01-04T10:00:00Z', kind: 'presence-gated', note: 'gated', gate_reason: 'busy' },
      { at: '2026-01-02T10:00:00Z', kind: 'snooze-start', note: 'snoozed' },
      { at: '2026-01-03T10:00:00Z', kind: 'presence-updated', note: 'posted', posted_status: '🎵 Newer' },
      { at: '2026-01-05T10:00:00Z', kind: 'snooze-end', note: 'resumed' }
    ];
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelectorAll('.today-feed__row')).toHaveLength(3));

    const rows = [...container.querySelectorAll('.today-feed__row')];
    expect(rows[0].textContent).toContain(t('history.kind.snoozeEnd'));
    expect(rows[1].textContent).toContain(t('history.kind.presenceGated'));
    expect(rows[1].textContent).toContain(t('history.gateReason.busyOrCall'));
    expect(rows[2].textContent).toContain(t('history.kind.presenceUpdated'));
    expect(rows[2].textContent).toContain('🎵 Newer');

    const viewHistory = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('now.viewHistory'))
    ) as HTMLButtonElement;
    await fireEvent.click(viewHistory);
    expect(get(currentView)).toBe('history');
  });

  it('shows the empty state and refreshes on presence events', async () => {
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    expect(container.textContent).toContain(t('dashboard.activityEmpty'));

    await listenerReady('presence-updated');
    historyEntries = [
      { at: '2026-01-02T12:00:00Z', kind: 'presence-updated', note: 'posted', posted_status: '🎵 Fresh' }
    ];
    await emit('presence-updated', { status: '🎵 Fresh' });
    await waitFor(() => expect(container.querySelectorAll('.today-feed__row')).toHaveLength(1));
    expect(container.querySelector('.today-feed__row')?.textContent).toContain('🎵 Fresh');
  });
});

describe('Now page connection and health states', () => {
  it('shows setup required for source spotify when disconnected and routes by stored credentials', async () => {
    status = syncStatus({ spotify_connected: false });
    loadConfigResult = {
      ...structuredClone(defaultConfig),
      playback: { source: 'spotify' }
    };
    configStore.set(loadConfigResult);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.textContent).toContain(t('dashboard.setupRequired')));
    expect(container.querySelector('[data-health-provider="spotify"]')?.textContent).toContain(
      t('common.notConnected')
    );
    expect(
      container.querySelector('[data-health-provider="spotify"] .ui-badge--danger')
    ).not.toBeNull();
    const continueSetup = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('dashboard.continueSetup'))
    ) as HTMLButtonElement;
    expect(continueSetup).toBeTruthy();
    await fireEvent.click(continueSetup);
    await waitFor(() => expect(get(currentView)).toBe('onboarding'));
  });

  it('shows setup required when Teams is disconnected for a system source', async () => {
    status = syncStatus({ spotify_connected: false, teams_connected: false });
    loadConfigResult = {
      ...structuredClone(defaultConfig),
      playback: { source: 'system' }
    };
    configStore.set(loadConfigResult);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.textContent).toContain(t('dashboard.setupRequired')));
    expect(container.querySelector('[data-health-provider="teams"]')?.textContent).toContain(
      t('common.notConnected')
    );
    // Spotify is not required for the system source, so it stays neutral.
    const spotifyRow = container.querySelector('[data-health-provider="spotify"]');
    expect(spotifyRow?.textContent).toContain(t('onboarding.sourceSpotifyOptional'));
    expect(spotifyRow?.textContent).not.toContain(t('common.notConnected'));
    expect(spotifyRow?.querySelector('.ui-badge--danger')).toBeNull();
  });

  it('renders the Now page without a setup card for a local-first system source', async () => {
    status = syncStatus({ spotify_connected: false, teams_connected: true });
    loadConfigResult = {
      ...structuredClone(defaultConfig),
      playback: { source: 'system' }
    };
    configStore.set(loadConfigResult);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    expect(container.textContent).not.toContain(t('dashboard.setupRequired'));
    const spotifyRow = container.querySelector('[data-health-provider="spotify"]');
    expect(spotifyRow?.textContent).toContain(t('onboarding.sourceSpotifyOptional'));
    expect(spotifyRow?.querySelector('.ui-badge--danger')).toBeNull();
  });

  it('does not require Spotify for the auto source', async () => {
    status = syncStatus({ spotify_connected: false, teams_connected: true });
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    expect(container.textContent).not.toContain(t('dashboard.setupRequired'));
    const spotifyRow = container.querySelector('[data-health-provider="spotify"]');
    expect(spotifyRow?.textContent).toContain(t('onboarding.sourceSpotifyOptional'));
    expect(spotifyRow?.querySelector('.ui-badge--danger')).toBeNull();
  });

  it('warns when auto has a configured Spotify client but the session is disconnected', async () => {
    status = syncStatus({ spotify_connected: false, teams_connected: true });
    loadConfigResult = {
      ...structuredClone(defaultConfig),
      spotify: { ...defaultConfig.spotify, client_id: 'a'.repeat(32) },
      playback: { source: 'auto' }
    };
    configStore.set(loadConfigResult);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    expect(container.textContent).not.toContain(t('dashboard.setupRequired'));
    const spotifyRow = container.querySelector('[data-health-provider="spotify"]');
    expect(spotifyRow?.textContent).toContain(t('common.notConnected'));
    expect(spotifyRow?.textContent).not.toContain(t('onboarding.sourceSpotifyOptional'));
    expect(spotifyRow?.querySelector('.ui-badge--warning')).not.toBeNull();
    expect(spotifyRow?.querySelector('.ui-badge--danger')).toBeNull();
  });

  it('keeps a configured Spotify optional when the source is fixed to this computer', async () => {
    status = syncStatus({ spotify_connected: false, teams_connected: true });
    loadConfigResult = {
      ...structuredClone(defaultConfig),
      spotify: { ...defaultConfig.spotify, client_id: 'a'.repeat(32) },
      playback: { source: 'system' }
    };
    configStore.set(loadConfigResult);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    const spotifyRow = container.querySelector('[data-health-provider="spotify"]');
    expect(spotifyRow?.textContent).toContain(t('onboarding.sourceSpotifyOptional'));
    expect(spotifyRow?.querySelector('.ui-badge--warning')).toBeNull();
  });

  it('routes Continue setup to reconnect when credentials are stored', async () => {
    status = syncStatus({ teams_connected: false });
    loadConfigResult = {
      ...structuredClone(defaultConfig),
      spotify: {
        ...defaultConfig.spotify,
        client_id: 'a'.repeat(32),
        client_secret_set: true,
        client_secret_state: 'present'
      }
    };
    configStore.set(loadConfigResult);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.textContent).toContain(t('dashboard.setupRequired')));
    const continueSetup = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('dashboard.continueSetup'))
    ) as HTMLButtonElement;
    await fireEvent.click(continueSetup);
    await waitFor(() => expect(get(currentView)).toBe('reconnect'));
  });

  it('routes Continue setup to reconnect for a disconnected Spotify source with a client id', async () => {
    status = syncStatus({ spotify_connected: false, teams_connected: true });
    loadConfigResult = {
      ...structuredClone(defaultConfig),
      playback: { source: 'spotify' },
      spotify: {
        ...defaultConfig.spotify,
        client_id: 'a'.repeat(32),
        client_secret_set: true,
        client_secret_state: 'present'
      }
    };
    configStore.set(loadConfigResult);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.textContent).toContain(t('dashboard.setupRequired')));
    const continueSetup = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('dashboard.continueSetup'))
    ) as HTMLButtonElement;
    await fireEvent.click(continueSetup);
    await waitFor(() => expect(get(currentView)).toBe('reconnect'));
  });

  it('surfaces an auth-persist warning with Reconnect and Dismiss', async () => {
    presence.set({
      ...INITIAL_PRESENCE,
      authPersistWarning: { provider: 'teams', message: 'keychain locked' }
    });
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.health__warning')).not.toBeNull());
    const warning = container.querySelector('.health__warning') as HTMLElement;
    expect(warning.getAttribute('role')).toBe('alert');
    expect(warning.textContent).toContain(
      t('settings.authPersistWarning', { provider: t('settings.sectionTeams') })
    );

    const dismiss = [...warning.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('common.dismiss'))
    ) as HTMLButtonElement;
    await fireEvent.click(dismiss);
    await waitFor(() => expect(get(presence).authPersistWarning).toBeNull());

    // Restore a warning to verify the Reconnect action.
    presence.set({
      ...INITIAL_PRESENCE,
      authPersistWarning: { provider: 'spotify', message: 'disk full' }
    });
    await tick();
    const reconnectButton = [...container.querySelectorAll('.health__warning button')].find((b) =>
      b.textContent?.includes(t('common.reconnect'))
    ) as HTMLButtonElement;
    expect(reconnectButton).toBeTruthy();
    await fireEvent.click(reconnectButton);
    expect(get(currentView)).toBe('reconnect');
  });
});

describe('Now page history-off prompt feature check', () => {
  it('omits the prompt when no history config section exists', async () => {
    const cfg = structuredClone(defaultConfig);
    delete (cfg as unknown as Record<string, unknown>).history;
    configStore.set(cfg);
    loadConfigResult = structuredClone(cfg);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    expect(container.textContent).not.toContain(t('now.historyOffTitle'));
  });

  it('shows the prompt when the history section exists and is off, and opens Settings', async () => {
    configStore.set({
      ...structuredClone(defaultConfig),
      history: { enabled: false }
    } as unknown as AppConfig);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.textContent).toContain(t('now.historyOffTitle')));
    const action = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(t('now.historyOffAction'))
    ) as HTMLButtonElement;
    await fireEvent.click(action);
    expect(get(currentView)).toBe('settings');
  });

  it('hides the prompt when the history section is enabled', async () => {
    const cfg = {
      ...structuredClone(defaultConfig),
      history: { enabled: true }
    } as unknown as AppConfig;
    configStore.set(cfg);
    loadConfigResult = structuredClone(cfg);
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    expect(container.textContent).not.toContain(t('now.historyOffTitle'));
  });
});

describe('Now page profile switcher', () => {
  it('stays hidden with no profiles and switches through save_config when defined', async () => {
    const first = render(Dashboard);
    await waitFor(() => expect(first.container.querySelector('.track-card')).not.toBeNull());
    expect(first.container.querySelector('.quick-group--profile')).toBeNull();
    first.unmount();
    await tick();

    configStore.set({
      ...structuredClone(defaultConfig),
      presence_profiles: [
        { name: 'Focus' },
        { name: 'Deep Work' }
      ],
      active_profile: 'Focus'
    } as unknown as AppConfig);
    const second = render(Dashboard);
    await waitFor(() => expect(second.container.querySelector('.quick-group--profile')).not.toBeNull());
    const select = second.container.querySelector('.quick-group--profile select') as HTMLSelectElement;
    expect(select.value).toBe('Focus');
    await fireEvent.change(select, { target: { value: 'Deep Work' } });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        'save_config',
        expect.objectContaining({
          config: expect.objectContaining({ active_profile: 'Deep Work' })
        })
      )
    );
  });
});
