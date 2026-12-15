/**
 * #547 / #549 / #551 / #670 — Dashboard presence state.
 *
 * `+page.svelte` destroys the Dashboard on every view switch, so these pin
 * the four behaviours that used to be lost or wrong across a remount:
 *   - presence events are captured by the always-mounted `+layout.svelte`
 *     listeners, so a status / gate / pause / stop that lands while another
 *     view is on screen still reaches the shared store (#670 / finding D2 —
 *     #547 moved the component state into the store but left the listeners
 *     on Dashboard, which is destroyed exactly when they are needed);
 *   - a mounting Dashboard seeds the status preview, the gate chip and the
 *     track card from `get_sync_status` (`last_posted_status` /
 *     `presence_gated` / `presence_paused`) with no event having fired
 *     (#670);
 *   - a pause keeps the track card in its paused state and only a genuine
 *     stop drops it (#670);
 *   - the notification opt-in is read live (#549), the availability chip
 *     renders localized copy from the structured flag and dismisses its
 *     "cleared" announcement (#551).
 *
 * Fails pre-fix: with `src/lib` + `src/routes` at the pre-#670 revision the
 * layout registers no presence listeners (`listenerReady('presence-paused')`
 * never settles), the hydrate assertions see "Not configured" with no gate
 * chip, and the paused card assertions see a playing card. Verified by
 * stashing the production half of the change and re-running this file.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';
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
// `+layout.svelte` reads the window label to decide whether it is the main
// window; jsdom has no Tauri window.
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: vi.fn(() => ({ label: 'main' }))
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => '4.6.0') }));
// The layout mounts UpdatePrompt; a null answer keeps the banner out of the way.
vi.mock('@tauri-apps/plugin-updater', () => ({ check: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => 'granted'),
  sendNotification: vi.fn()
}));
// The detach store reaches for WebviewWindow at import time; Dashboard and the
// layout only read the pane flags. `svelte/store` is imported inside the
// factory because a hoisted `vi.mock` factory cannot use static imports.
vi.mock('#lib/stores/detach', async () => {
  const { writable } = await import('svelte/store');
  return {
    detachedPanes: writable({ logs: false, settings: false }),
    focusDetached: vi.fn(async () => {}),
    popOut: vi.fn(async () => {}),
    popIn: vi.fn(async () => {}),
    // The layout adopts the real window set on mount (#601).
    reconcileDetachedPanes: vi.fn(async () => {})
  };
});

import { invoke } from '@tauri-apps/api/core';
import { sendNotification } from '@tauri-apps/plugin-notification';
import Dashboard from '#lib/components/Dashboard.svelte';
import Layout from '../src/routes/+layout.svelte';
import { presence } from '#lib/stores/presence';
import { currentView, settingsDirty, pendingMenuNav } from '#lib/stores/app';
import { notificationPreferences, setNotificationPreference } from '#lib/stores/notifications';
import { configStore, defaultConfig } from '#lib/stores/config';
import {
  HYDRATION_TTL_MS,
  ensureDashboardHydration,
  resetDashboardHydration
} from '#lib/stores/dashboardHydration';
import { i18n, t, tCount } from '#lib/i18n';
import { theme } from '#lib/stores/theme';

const invokeMock = invoke as unknown as Mock;
const sendNotificationMock = sendNotification as unknown as Mock;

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

/** The `get_sync_status` shape, overridable per test. */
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
let status = syncStatus();

/**
 * Deliver a Tauri event to every mounted listener and let Svelte flush, so an
 * assertion right after sees the rendered result. The copy matters: a handler
 * may unregister mid-iteration.
 */
async function emit(event: string, payload: unknown) {
  for (const l of [...listeners]) {
    if (l.event === event) l.fn({ payload });
  }
  await tick();
}

/** Wait until a listener for `event` is registered. */
async function listenerReady(event: string, count = 1) {
  await waitFor(() => {
    expect(listeners.filter((l) => l.event === event).length).toBe(count);
  });
}

/**
 * Mount the always-mounted shell (`+layout.svelte`) that `+page.svelte`
 * renders inside — the component that survives a view switch.
 */
async function mountShell() {
  const layout = render(Layout);
  await listenerReady('presence-paused');
  return layout;
}

/** Unmount a rendered component (leaving any other mount in place). */
async function unmount(component: { unmount: () => void }) {
  component.unmount();
  await tick();
}

beforeEach(() => {
  listeners.length = 0;
  // `isTauriRuntime` is computed at component init; the layout only binds
  // process-wide listeners inside the Tauri runtime.
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
  presence.set({
    postedStatus: null,
    paused: false,
    pausedStatus: null,
    gated: false,
    gatedReason: '',
    availabilityListening: false,
    stopped: false,
    syncing: false,
    syncFatal: null,
    authPersistWarning: null,
    revision: 0
  });
  // #704: the reconnect navigation writes these; each case starts parked
  // nowhere with a clean draft so a navigation assertion reads only what
  // its own event produced.
  currentView.set('dashboard');
  settingsDirty.set(false);
  pendingMenuNav.set(null);
  // #675: the notification classes come from the config now. The mocked
  // backend echoes whatever this file seeds, so a test can enable exactly the
  configStore.set({
    ...structuredClone(defaultConfig),
    notifications: {
      track_change: false,
      sync_stopped: false,
      auth_required: false,
      update_staged: false
    }
  });
  i18n.set('en');
  sendNotificationMock.mockClear();
  invokeMock.mockReset();
  // #764: every command the Dashboard's primary controls drive is modelled
  // here rather than per test, so a case can never silently fall through to
  // `undefined` and read as "the handler did nothing".
  failingCommands.clear();
  // #888: the hydration cache is module state; each case starts cold so a
  // mount really does issue its own IPC.
  resetDashboardHydration();
  status = syncStatus();
  invokeMock.mockImplementation(async (cmd: string, args?: { config?: unknown }) => {
    if (failingCommands.has(cmd)) throw new Error(`${cmd} rejected`);
    if (cmd === 'get_sync_status') return status;
    // #675: the layout loads the config to feed the notification classes, and
    // a toggle saves it. Echoing the store keeps the two in lockstep without
    // this file having to model the backend's clamping.
    if (cmd === 'load_config') return get(configStore);
    if (cmd === 'save_config') return args?.config ?? get(configStore);
    // #870 / #877: the composer's snapshot and the Activity ring. `null` and
    // `[]` are what a fresh install answers with.
    if (cmd === 'load_manual_status_command') return null;
    if (cmd === 'get_presence_history') return [];
    // #764: start / stop / refresh all acknowledge without a payload — the
    // Dashboard reads the resulting state back out of `get_sync_status`.
    if (cmd === 'start_syncing' || cmd === 'stop_syncing') return null;
    if (cmd === 'refresh_status') return null;
    return undefined;
  });
});

/**
 * #764: commands the shared mock should reject. Set by a case, cleared by
 * `beforeEach`, so a failure path is expressed as "this one command fails"
 * instead of replacing the whole backend.
 */
const failingCommands = new Set<string>();

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('Presence events land while no Dashboard is mounted (#670 / D2)', () => {
  it('records a pause and a genuine stop from the always-mounted layout', async () => {
    await mountShell();
    await listenerReady('presence-cleared');
    await listenerReady('playback-state-changed');

    // No Dashboard and no other view is mounted: this is exactly the window in
    // which the pre-#670 listeners (registered by Dashboard itself) did not
    // exist, so every event landed nowhere.
    await emit('presence-paused', { status: '🎵 Paused' });
    expect(get(presence).paused).toBe(true);
    expect(get(presence).pausedStatus).toBe('🎵 Paused');
    expect(get(presence).stopped).toBe(false);

    await emit('playback-state-changed', { is_playing: false, track_key: 'track-1' });
    expect(get(presence).paused).toBe(true);

    await emit('presence-cleared', { timestamp: '2026-09-17T00:00:00Z' });
    expect(get(presence).stopped).toBe(true);
    expect(get(presence).paused).toBe(false);
    expect(get(presence).postedStatus).toBeNull();
  });

  it('keeps the gate reason for a Dashboard that mounts afterwards', async () => {
    // The backend still reports the suppression in the same session, so the
    // hydrated flag agrees with the event that was captured.
    status = syncStatus({ presence_gated: true });
    await mountShell();
    await emit('presence-gated', { reason: 'quiet-hours' });

    const dash = render(Dashboard);
    await waitFor(() => expect(dash.container.querySelector('.presence-chip')).not.toBeNull());
    expect(dash.container.querySelector('.presence-chip')?.textContent?.trim()).toBe(
      t('dashboard.presenceGatedQuietHours')
    );
  });
});

describe('Dashboard presence hydration (#547, #670)', () => {
  it('restores the status preview, the gate chip and the availability chip across a remount', async () => {
    status = syncStatus({
      last_posted_status: '🎵 An Artist - A Track 🎧',
      presence_gated: true
    });
    await mountShell();
    const first = render(Dashboard);
    await waitFor(() => expect(first.container.querySelector('.track-card')).not.toBeNull());

    await emit('presence-updated', { status: '🎵 An Artist - A Track 🎧' });
    await emit('presence-gated', { reason: 'in a call' });
    await emit('presence-availability-updated', { available: true, label: 'Listening (Available)' });
    expect(first.container.querySelector('.ui-status-preview__status')?.textContent).toBe('🎵 An Artist - A Track 🎧');
    expect(first.container.querySelector('.presence-chip')).not.toBeNull();
    expect(first.container.querySelector('.availability-chip')).not.toBeNull();

    // A view switch: Dashboard is destroyed and rebuilt from the shared state.
    await unmount(first);
    await waitFor(() => expect(listeners.filter((l) => l.event === 'spotify-track-changed').length).toBe(0));
    const second = render(Dashboard);
    await waitFor(() => expect(second.container.querySelector('.track-card')).not.toBeNull());

    expect(second.container.querySelector('.ui-status-preview__status')?.textContent).toBe('🎵 An Artist - A Track 🎧');
    expect(second.container.querySelector('.presence-chip')).not.toBeNull();
    expect(second.container.querySelector('.availability-chip')).not.toBeNull();
  });

  it('seeds the status preview and the gate chip from get_sync_status alone', async () => {
    status = syncStatus({
      last_posted_status: '🎵 An Artist - A Track 🎧',
      presence_gated: true
    });
    const { container } = render(Dashboard);

    await waitFor(() =>
      expect(container.querySelector('.ui-status-preview__status')?.textContent).toBe('🎵 An Artist - A Track 🎧')
    );
    expect(container.querySelector('.presence-chip')).not.toBeNull();
    expect(container.textContent).not.toContain(t('dashboard.statusNotConfigured'));
  });

  it('hydrates the paused track card instead of "Nothing playing"', async () => {
    status = syncStatus({
      current_track: { ...TRACK, is_playing: false },
      presence_paused: true,
      last_posted_status: '🎵 Paused'
    });
    const { container } = render(Dashboard);

    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    expect(container.querySelector('.not-playing')).toBeNull();
    expect(container.querySelector('.paused-indicator')?.textContent?.trim()).toContain(
      t('dashboard.paused')
    );
    expect(container.querySelector('.ui-status-preview__status')?.textContent).toBe('🎵 Paused');
  });
});

describe('Dashboard error-event routing (#972)', () => {
  const teamsRetry = {
    source: 'teams',
    message: 'Teams is unavailable. Retrying shortly.',
    severity: 'warning',
    recovery: 'retry_scheduled'
  } as const;
  const unrelatedSpotifyWarning = {
    source: 'spotify',
    message: 'Spotify is temporarily unavailable.',
    severity: 'warning'
  } as const;

  it('renders one Teams retry as a status and no alert', async () => {
    const { container } = render(Dashboard);
    await listenerReady('error');

    await emit('error', teamsRetry);

    expect(container.querySelectorAll('.warning-banner[role="status"]')).toHaveLength(1);
    expect(container.querySelector('.warning-banner')?.textContent).toBe(teamsRetry.message);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('renders a fatal Teams event as an alert and no retry status', async () => {
    const { container } = render(Dashboard);
    await listenerReady('error');

    await emit('error', {
      source: 'teams',
      message: 'Microsoft Teams permission was denied.',
      severity: 'error',
      recovery: 'user_action_required'
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'Microsoft Teams permission was denied.'
    );
    expect(container.querySelector('.warning-banner')).toBeNull();
  });

  it('preserves Teams retry and fatal timers after an unrelated warning', async () => {
    const dash = render(Dashboard);
    await listenerReady('error');
    vi.useFakeTimers();

    await emit('error', teamsRetry);
    await emit('error', unrelatedSpotifyWarning);
    expect(dash.container.querySelector('.warning-banner')?.textContent).toBe(teamsRetry.message);
    expect(dash.container.querySelector('[role="alert"]')).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    await tick();
    expect(dash.container.querySelector('.warning-banner')).toBeNull();

    await emit('error', {
      source: 'teams',
      message: 'Microsoft Teams permission was denied.',
      severity: 'error',
      recovery: 'user_action_required'
    });
    await emit('error', unrelatedSpotifyWarning);
    expect(dash.container.querySelector('[role="alert"]')?.textContent).toBe(
      'Microsoft Teams permission was denied.'
    );
    await vi.advanceTimersByTimeAsync(5000);
    await tick();
    expect(dash.container.querySelector('[role="alert"]')).toBeNull();
  });

  const teamsFatal = {
    source: 'teams',
    message: 'Microsoft Teams permission was denied.',
    severity: 'error',
    recovery: 'user_action_required'
  } as const;

  it('replaces a Teams retry warning with a fatal alert', async () => {
    const { container } = render(Dashboard);
    await listenerReady('error');

    await emit('error', teamsRetry);
    await emit('error', teamsFatal);

    expect(container.querySelector('.warning-banner')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(teamsFatal.message);
  });

  it('does not let a retry warning replace an existing fatal alert', async () => {
    const { container } = render(Dashboard);
    await listenerReady('error');
    vi.useFakeTimers();

    await emit('error', teamsFatal);
    await emit('error', teamsRetry);

    expect(container.querySelector('.warning-banner')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(teamsFatal.message);
    await vi.advanceTimersByTimeAsync(4999);
    await tick();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(teamsFatal.message);
    await vi.advanceTimersByTimeAsync(1);
    await tick();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('clears a retry warning when polling reports a fatal panic', async () => {
    // #704: the panic listener moved to the always-mounted layout — the
    // shell records the fatal in the shared store and this mount renders
    // it through the same fatal path.
    await mountShell();
    await listenerReady('polling-thread-panicked');
    const { container } = render(Dashboard);
    await listenerReady('error');
    await emit('error', teamsRetry);

    await emit('polling-thread-panicked', {});

    expect(get(presence).syncing).toBe(false);
    expect(get(presence).syncFatal).toBe(t('dashboard.syncCrashed'));
    expect(container.querySelector('.warning-banner')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(t('dashboard.syncCrashed'));
  });

  it('clears a retry warning when sync toggle fails', async () => {
    status = syncStatus({ is_syncing: false });
    const { container } = render(Dashboard);
    await listenerReady('error');
    await emit('error', teamsRetry);
    // #764: the shared mock models every command, so a failure path is now
    // "this one command rejects" instead of a whole replacement backend.
    failingCommands.add('start_syncing');

    (container.querySelector('[data-action="sync-toggle"]') as HTMLButtonElement).click();

    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      t('dashboard.syncToggleFailed')
    ));
    expect(container.querySelector('.warning-banner')).toBeNull();
  });

  it('clears a retry warning when snooze resume fails', async () => {
    configStore.set({ ...get(configStore), snooze_until: new Date(Date.now() + 60_000).toISOString() });
    failingCommands.add('save_config');
    const { container } = render(Dashboard);
    await listenerReady('error');
    await waitFor(() => expect(container.querySelector('.snooze-resume')).not.toBeNull());
    await emit('error', teamsRetry);

    (container.querySelector('.snooze-resume') as HTMLButtonElement).click();

    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      t('dashboard.snoozeResumeFailed')
    ));
    expect(container.querySelector('.warning-banner')).toBeNull();
  });

  it('clears a retry warning when status refresh fails', async () => {
    presence.set({ ...get(presence), syncing: true });
    failingCommands.add('refresh_status');
    const { container } = render(Dashboard);
    await listenerReady('error');
    await waitFor(() => expect(container.querySelector('.btn-refresh')).not.toBeNull());
    await emit('error', teamsRetry);

    (container.querySelector('.btn-refresh') as HTMLButtonElement).click();

    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      t('dashboard.refreshFailed')
    ));
    expect(container.querySelector('.warning-banner')).toBeNull();
  });
});

describe('A pause is not a stop (#670)', () => {
  it('keeps the track card on a pause and drops it only on a genuine stop', async () => {
    status = syncStatus({ last_posted_status: '🎵 An Artist - A Track 🎧' });
    await mountShell();
    const dash = render(Dashboard);
    await waitFor(() => expect(dash.container.querySelector('.track-card')).not.toBeNull());
    expect(dash.container.querySelector('.paused-indicator')).toBeNull();

    // The Spotify client pauses: the poller reports a pause, not a stop.
    await emit('presence-paused', { status: '🎵 Paused' });
    await waitFor(() => expect(dash.container.querySelector('.paused-indicator')).not.toBeNull());
    expect(dash.container.querySelector('.track-card')).not.toBeNull();
    expect(dash.container.querySelector('.not-playing')).toBeNull();
    expect(dash.container.querySelector('.ui-status-preview__status')?.textContent).toBe('🎵 Paused');

    // The track ends: the poller clears the status. Only this drops the card.
    await emit('presence-cleared', { timestamp: '2026-09-17T00:00:00Z' });
    await waitFor(() => expect(dash.container.querySelector('.not-playing')).not.toBeNull());
    expect(dash.container.querySelector('.track-card')).toBeNull();
  });
});

describe('Dashboard track-change notification class (#549, #675)', () => {
  it('honours a class enabled after the Dashboard is already mounted', async () => {
    const { container } = render(Dashboard);
    await listenerReady('spotify-track-changed');
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());

    // What the detached Settings window does: flip the shared class on.
    await setNotificationPreference('track_change', true);
    await emit('spotify-track-changed', TRACK);
    await waitFor(() => expect(sendNotificationMock).toHaveBeenCalledTimes(1));
    expect(sendNotificationMock.mock.calls[0][0].title).toBe('A Track');
  });

  it('stays silent while the class is off', async () => {
    render(Dashboard);
    await listenerReady('spotify-track-changed');
    await emit('spotify-track-changed', TRACK);
    expect(sendNotificationMock).not.toHaveBeenCalled();
    expect(get(notificationPreferences).track_change).toBe(false);
  });
});

describe('Dashboard availability chip (#551)', () => {
  it('renders localized copy from the structured flag, not the backend label', async () => {
    await mountShell();
    const dash = render(Dashboard);
    await waitFor(() => expect(dash.container.querySelector('.track-card')).not.toBeNull());
    i18n.set('de');

    await emit('presence-availability-updated', { available: true, label: 'Listening (Available)' });
    await waitFor(() =>
      expect(dash.container.querySelector('.availability-chip')?.textContent?.trim()).toBe(
        t('dashboard.availabilityListening')
      )
    );
    expect(dash.container.textContent).not.toContain('Listening (Available)');
  });

  it('dismisses the "cleared" announcement instead of leaving it up all session', async () => {
    await mountShell();
    const dash = render(Dashboard);
    await waitFor(() => expect(dash.container.querySelector('.track-card')).not.toBeNull());

    vi.useFakeTimers();
    await emit('presence-availability-updated', { available: true });
    expect(dash.container.querySelector('.availability-chip')?.textContent?.trim()).toBe(
      t('dashboard.availabilityListening')
    );

    await emit('presence-availability-updated', { available: false, label: 'Availability cleared' });
    expect(dash.container.querySelector('.availability-chip')?.textContent?.trim()).toBe(
      t('dashboard.availabilityCleared')
    );

    await vi.advanceTimersByTimeAsync(5000);
    await tick();
    expect(dash.container.querySelector('.availability-chip')).toBeNull();
  });
});

describe('Dashboard tray refresh is claim-free (#592, #670, #889)', () => {
  it('never sends the backend a tray-state snapshot it would ignore', async () => {
    await mountShell();
    const dash = render(Dashboard);
    await waitFor(() => expect(dash.container.querySelector('.track-card')).not.toBeNull());
    await tick();
    // #889: a track change does not touch the tray from here — `process_track`
    // has already stored the track and the polling loop rebuilds the tray right
    // after the iteration returns, so the frontend call was an IPC round trip
    // (plus a blocking-pool hop) whose rebuild the dedup key discarded.
    const before = invokeMock.mock.calls.filter((c) => c[0] === 'update_tray_menu_state').length;
    await emit('spotify-track-changed', TRACK);
    await tick();
    expect(
      invokeMock.mock.calls.filter((c) => c[0] === 'update_tray_menu_state').length
    ).toBe(before);

    // The load-bearing trigger is the sync transition: start/stop sync do not
    // repaint the tray themselves.
    await emit('sync-stopped', {});
    await waitFor(() =>
      expect(
        invokeMock.mock.calls.filter((c) => c[0] === 'update_tray_menu_state').length
      ).toBeGreaterThan(before)
    );

    // The Rust command derives is_syncing/current_track from AppState; any
    // second argument would be a frontend claim riding a contract that no
    // longer exists.
    for (const call of invokeMock.mock.calls) {
      if (call[0] === 'update_tray_menu_state') expect(call[1]).toBeUndefined();
    }
  });
});

describe('Hydration loses to a newer event (#670)', () => {
  it('discards a get_sync_status snapshot assembled before a pause already on screen', async () => {
    status = syncStatus({ last_posted_status: '🎵 An Artist - A Track 🎧' });
    await mountShell();
    // #888: let the layout's own hydration land before this case takes the
    // backend over — joining that in-flight read would skip the held answer
    // below, which is the whole point of the case.
    await ensureDashboardHydration();

    // Hold the IPC answer so the pause event can land while it is in flight —
    // the snapshot genuinely predates the event that would otherwise revert it.
    const { promise: pendingStatus, resolve: answerStatus } = Promise.withResolvers<unknown>();
    let requested = false;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'get_sync_status') {
        requested = true;
        return pendingStatus;
      }
      return Promise.resolve(undefined);
    });
    // #888: with that read settled, drop the cache so the Dashboard mount below
    // issues its own `get_sync_status` and we can hold it open.
    resetDashboardHydration();

    const dash = render(Dashboard);
    await waitFor(() => expect(requested).toBe(true));
    await emit('presence-paused', { status: '🎵 Paused' });
    expect(get(presence).paused).toBe(true);

    answerStatus(syncStatus({ last_posted_status: '🎵 An Artist - A Track 🎧' }));
    await tick();

    // The pre-pause snapshot must not undo the pause the user can see.
    expect(get(presence).paused).toBe(true);
    expect(get(presence).pausedStatus).toBe('🎵 Paused');
    await waitFor(() => expect(dash.container.querySelector('.track-card')).not.toBeNull());
    expect(dash.container.querySelector('.paused-indicator')).not.toBeNull();
  });
});

describe('Auth persistence warning while another view owns the screen (#670 / D10)', () => {
  it('records the warning from the always-mounted layout', async () => {
    await mountShell();
    // Issue #932: the payload shape is `{ provider, message }` so the
    // banner can route the retry to the right reconnect handler (Teams vs
    // Spotify). Sending a bare string would lose the provider discriminator.
    await emit('teams-auth-persist-warning', {
      provider: 'teams',
      message: 'keychain locked: could not persist tokens'
    });
    expect(get(presence).authPersistWarning).toEqual({
      provider: 'teams',
      message: 'keychain locked: could not persist tokens'
    });
  });

  // Issue #932: the Spotify mirror of the Teams warning.
  it('records a Spotify persistence warning from the always-mounted layout', async () => {
    await mountShell();
    await emit('spotify-auth-persist-warning', {
      provider: 'spotify',
      message: 'spotify tokens could not be persisted'
    });
    expect(get(presence).authPersistWarning).toEqual({
      provider: 'spotify',
      message: 'spotify tokens could not be persisted'
    });
  });
});

describe('Dashboard tray refresh is not refired by unrelated presence updates (#670)', () => {
  it('refreshes the tray only when the sync state actually changes', async () => {
    await mountShell();
    const dash = render(Dashboard);
    await waitFor(() => expect(dash.container.querySelector('.track-card')).not.toBeNull());
    await tick();
    const trayCallsBefore = invokeMock.mock.calls.filter(
      (c) => c[0] === 'update_tray_menu_state'
    ).length;

    // Status / gate / pause events do not change the poller's run state.
    await emit('presence-updated', { status: '🎵 An Artist - A Track 🎧' });
    await emit('presence-gated', { reason: 'quiet-hours' });
    await emit('presence-paused', { status: '🎵 Paused' });

    expect(
      invokeMock.mock.calls.filter((c) => c[0] === 'update_tray_menu_state').length
    ).toBe(trayCallsBefore);

    // A real sync transition still refreshes it.
    await emit('sync-stopped', {});
    await waitFor(() =>
      expect(
        invokeMock.mock.calls.filter((c) => c[0] === 'update_tray_menu_state').length
      ).toBe(trayCallsBefore + 1)
    );
  });
});

/**
 * #680: the header toggle's glyph must describe the *painted* theme. Derived
 * from the preference alone, `system` on a dark desktop renders the moon — the
 * same glyph as an explicit-light preference — while the app is painted dark and
 * the click yields light, so the button lies about both state and outcome.
 */
describe('Now page theme toggle ownership (#680)', () => {
  it('leaves the theme toggle to the shell instead of duplicating it', async () => {
    theme.set('dark');
    const { container } = render(Dashboard);
    await tick();
    expect(
      container.querySelector(`button[aria-label="${t('common.themeToggle')}"]`)
    ).toBeNull();
  });
});

/**
 * Issue #736: the snooze chip's `role="status"` was previously the parent of
 * the per-second countdown, so assistive tech queued a new announcement every
 * tick. The fix splits the chip into two siblings:
 *   - a static-text node with `role="status"` that announces only on snooze
 *     entry ("Sync paused for X minutes") and on snooze exit ("Sync resumed");
 *   - a sibling with no live semantics (and no `aria-hidden`) that owns the
 *     `snoozeLabel` countdown.
 *
 * These tests pin both halves of that contract. They fail against the
 * pre-fix chip because the live region's text changes every second.
 */
describe('Snooze chip live region is silent per-second (#736)', () => {
  function activateSnooze() {
    vi.useFakeTimers();
    configStore.set({
      ...get(configStore),
      snooze_until: new Date(Date.now() + 30 * 60 * 1000).toISOString()
    });
  }

  it('keeps the live-region text static while the visible countdown ticks', async () => {
    activateSnooze();
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.snooze-status')).not.toBeNull());

    const liveNode = container.querySelector('.snooze-status');
    const countdownNode = container.querySelector('.snooze-countdown');
    expect(liveNode).not.toBeNull();
    expect(countdownNode).not.toBeNull();

    // The live region announces on entry only.
    expect(liveNode?.textContent?.trim()).toBe(
      tCount('dashboard.snoozeStatusStart', 30, { minutes: 30 })
    );
    expect(liveNode?.getAttribute('role')).toBe('status');
    expect(liveNode?.getAttribute('aria-hidden')).toBeNull();

    // The countdown sibling is the visible ticking text. It has no role and
    // is not aria-hidden — sighted users and AT on demand both need it.
    expect(countdownNode?.getAttribute('role')).toBeNull();
    expect(countdownNode?.getAttribute('aria-hidden')).toBeNull();

    const countdownBefore = countdownNode?.textContent ?? '';
    expect(countdownBefore).toBeTruthy();

    await vi.advanceTimersByTimeAsync(10_000);
    await tick();

    // The live region's text is the same after 10 seconds.
    expect(container.querySelector('.snooze-status')?.textContent?.trim()).toBe(
      tCount('dashboard.snoozeStatusStart', 30, { minutes: 30 })
    );
    // The visible countdown changed (the per-second tick still runs).
    expect(container.querySelector('.snooze-countdown')?.textContent).not.toBe(countdownBefore);
  });

  it('announces "Sync resumed" exactly once when the snooze ends', async () => {
    activateSnooze();
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.snooze-status')).not.toBeNull());
    expect(container.querySelector('.snooze-status')?.textContent?.trim()).toBe(
      tCount('dashboard.snoozeStatusStart', 30, { minutes: 30 })
    );

    // End the snooze via the documented public surface (config write).
    await vi.advanceTimersByTimeAsync(1000);
    await tick();
    configStore.set({ ...get(configStore), snooze_until: null });
    await tick();
    await waitFor(() => {
      const text = container.querySelector('.snooze-status')?.textContent?.trim();
      expect(text).toBe(t('dashboard.snoozeStatusEnd'));
    });
    // The Resume button leaves with the active snooze, so the "Sync resumed"
    // announcement is the only thing the live region says after end.
    expect(container.querySelector('.snooze-resume')).toBeNull();
  });

  it('the chip never wraps the whole element in role="status"', async () => {
    activateSnooze();
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.snooze-chip')).not.toBeNull());
    // The parent must not be the live region — only the inner span is.
    expect(container.querySelector('.snooze-chip')?.getAttribute('role')).toBeNull();
    expect(container.querySelector('.snooze-status')?.getAttribute('role')).toBe('status');
  });

  /**
   * Regression for the stale-clock bug on #736: `nowMs` was only refreshed
   * at mount and after a Resume, so the entry announcement minutes baked in
   * the mount-to-snooze delay. Render at t=0, advance 5 minutes, THEN start
   * a 30-minute snooze; the announcement must say 30, not 35.
   *
   * Pre-fix: the announcement reads "Sync paused for 35 minutes".
   * Post-fix: "Sync paused for 30 minutes".
   *
   * The `activateSnooze()` helper used by the other cases sets the deadline
   * BEFORE rendering, so the clock is never stale on what they exercise —
   * which is why this case has to render first, wait, then arm the snooze.
   */
  it('does not bake the mount-to-snooze delay into the entry announcement (#736 stale-clock)', async () => {
    vi.useFakeTimers();
    configStore.set({ ...get(configStore), snooze_until: null });
    const { container } = render(Dashboard);
    // Wait for the mount's own work to settle (load_config + get_sync_status),
    // so `nowMs` is whatever onMount wrote, and nothing else has touched it.
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_sync_status'));

    // Five minutes pass with no Dashboard activity — the stale-clock bug's
    // exact pre-condition.
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    await tick();

    // Now arm a 30-minute snooze. The deadline is exactly 30 minutes from
    // the current fake time, not from the mount-time `nowMs`.
    configStore.set({
      ...get(configStore),
      snooze_until: new Date(Date.now() + 30 * 60 * 1000).toISOString()
    });
    await tick();
    await waitFor(() => expect(container.querySelector('.snooze-status')).not.toBeNull());

    expect(container.querySelector('.snooze-status')?.textContent?.trim()).toBe(
      tCount('dashboard.snoozeStatusStart', 30, { minutes: 30 })
    );
  });
});

/**
 * #764 — the Dashboard's two primary controls.
 *
 * `stop_syncing` / `start_syncing` and `refresh_status` → `get_sync_status` were
 * driven by no test. The failure mode that matters: the toggle button is
 * disabled for the duration of the invoke, so a rejected `start_syncing` that
 * missed the error branch would leave the Dashboard's main control permanently
 * unusable with nothing to catch it — and the localized
 * `dashboard.syncToggleFailed` toast from #289 was unprotected for the same
 * reason.
 *
 * Fails pre-fix: the shared mock returned `undefined` for all four commands and
 * no case exercised them, so a removed or reordered handler was invisible.
 */
describe('Dashboard sync toggle and Refresh (#764)', () => {
  const toggleButton = (container: HTMLElement) =>
    container.querySelector('[data-action="sync-toggle"]') as HTMLButtonElement;

  it('starts syncing from a stopped Dashboard and flips the shared store', async () => {
    status = syncStatus({ is_syncing: false });
    const { container } = render(Dashboard);
    await waitFor(() => expect(get(presence).syncing).toBe(false));
    expect(toggleButton(container).disabled).toBe(false);

    toggleButton(container).click();

    await waitFor(() => expect(get(presence).syncing).toBe(true));
    expect(invokeMock).toHaveBeenCalledWith('start_syncing');
    expect(invokeMock).not.toHaveBeenCalledWith('stop_syncing');
  });

  it('stops syncing from a running Dashboard and flips the shared store', async () => {
    status = syncStatus({ is_syncing: true });
    const { container } = render(Dashboard);
    await waitFor(() => expect(get(presence).syncing).toBe(true));

    toggleButton(container).click();

    await waitFor(() => expect(get(presence).syncing).toBe(false));
    expect(invokeMock).toHaveBeenCalledWith('stop_syncing');
    expect(invokeMock).not.toHaveBeenCalledWith('start_syncing');
  });

  it('surfaces the localized failure toast and re-enables the toggle when the invoke rejects', async () => {
    status = syncStatus({ is_syncing: false });
    failingCommands.add('start_syncing');
    const { container } = render(Dashboard);
    await waitFor(() => expect(get(presence).syncing).toBe(false));

    toggleButton(container).click();

    // The button is disabled for the whole invoke; if the rejection did not
    // clear the flag it would still be disabled here and the Dashboard's main
    // control would be dead for the rest of the session.
    await waitFor(() =>
      expect(container.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
        t('dashboard.syncToggleFailed')
      )
    );
    expect(toggleButton(container).disabled).toBe(false);
    // The store did not flip: the backend never started.
    expect(get(presence).syncing).toBe(false);
  });

  it('refreshes before it re-reads, and the hydrated status reaches the store (#764)', async () => {
    status = syncStatus({ is_syncing: true, current_track: TRACK, last_posted_status: 'before' });
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.track-card')).not.toBeNull());
    invokeMock.mockClear();

    (container.querySelector('.btn-refresh') as HTMLButtonElement).click();

    await waitFor(() =>
      expect(invokeMock.mock.calls.filter((call) => call[0] === 'get_sync_status').length).toBe(1)
    );
    const order = invokeMock.mock.calls.map((call) => call[0]);
    expect(order[0]).toBe('refresh_status');
    expect(order.indexOf('get_sync_status')).toBeGreaterThan(order.indexOf('refresh_status'));

    // The re-read hydrated the shared presence store, not just local state.
    await waitFor(() => expect(get(presence).postedStatus).toBe('before'));
    expect(get(presence).syncing).toBe(true);
  });
});

/**
 * #888 — a remount must not re-pay the mount-time round trips.
 *
 * `+page.svelte` destroys the Dashboard on every view switch, so `load_config`
 * (a config read whose answer includes an OS keychain probe) and
 * `get_sync_status` (a snapshot that takes the four polling state locks) used to
 * run again on every return to the Dashboard.
 *
 * Fails pre-fix: the second mount issues its own `load_config` and
 * `get_sync_status`, so both counts go up by one.
 */
describe('Dashboard remount hydration (#888)', () => {
  const ipcCount = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd).length;

  it('serves the second mount from the hydration store', async () => {
    configStore.set({ ...get(configStore), snooze_until: new Date(Date.now() + 30 * 60_000).toISOString() });
    status = syncStatus();
    await mountShell();

    const first = render(Dashboard);
    await waitFor(() => expect(first.container.querySelector('.track-card')).not.toBeNull());
    await waitFor(() => expect(first.container.querySelector('.snooze-chip')).not.toBeNull());

    const configAfterFirstMount = ipcCount('load_config');
    const statusAfterFirstMount = ipcCount('get_sync_status');
    expect(statusAfterFirstMount).toBe(1);

    await unmount(first);
    const second = render(Dashboard);
    await waitFor(() => expect(second.container.querySelector('.track-card')).not.toBeNull());

    // No second round trip for either command.
    expect(ipcCount('load_config')).toBe(configAfterFirstMount);
    expect(ipcCount('get_sync_status')).toBe(statusAfterFirstMount);

    // ...and the remounted view is not blank: fresh connection state, the
    // snooze chip, and the shared presence mirror all survive.
    expect(second.container.querySelector('[data-health] .ui-badge--success')).not.toBeNull();
    expect(second.container.querySelector('.snooze-chip')).not.toBeNull();
    expect(get(presence).syncing).toBe(true);
  });

  it('re-reads once the freshness window has passed', async () => {
    vi.useFakeTimers();
    status = syncStatus();
    await mountShell();
    const first = render(Dashboard);
    await waitFor(() => expect(first.container.querySelector('.track-card')).not.toBeNull());
    const before = ipcCount('get_sync_status');

    await unmount(first);
    // Past `HYDRATION_TTL_MS`, the tray may have written the config in the
    // meantime, so the cache must not be trusted.
    await vi.advanceTimersByTimeAsync(HYDRATION_TTL_MS + 1);

    const second = render(Dashboard);
    await waitFor(() => expect(second.container.querySelector('.track-card')).not.toBeNull());
    await waitFor(() => expect(ipcCount('get_sync_status')).toBe(before + 1));
  });
});

/**
 * #1120 — the snooze entry announcement has to agree in number.
 *
 * Pre-fix every locale announced "Sync paused for 1 minutes" (de: "Sync für 1
 * Minuten pausiert", fr: "…pour 1 minutes"). Latent at the time — the tray only
 * offered 30-minute presets — but wrong the moment a short snooze is reachable.
 */
describe('Snooze entry announcement agrees in number (#1120)', () => {
  const SINGULAR: Record<'en' | 'de' | 'fr', string> = {
    en: 'Sync paused for 1 minute',
    de: 'Sync für 1 Minute pausiert',
    fr: 'Synchronisation en pause pour 1 minute'
  };

  async function armOneMinuteSnooze() {
    vi.useFakeTimers();
    configStore.set({ ...get(configStore), snooze_until: null });
    const rendered = render(Dashboard);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_sync_status'));
    // Exactly one minute from now: `entryAnnouncementMinutes` rounds to 1.
    configStore.set({
      ...get(configStore),
      snooze_until: new Date(Date.now() + 60_000).toISOString()
    });
    await tick();
    return rendered;
  }

  for (const locale of ['en', 'de', 'fr'] as const) {
    it(`announces the singular form for a one-minute snooze in ${locale}`, async () => {
      const { container } = await armOneMinuteSnooze();
      await waitFor(() => expect(container.querySelector('.snooze-status')).not.toBeNull());
      await i18n.set(locale);

      await waitFor(() =>
        expect(container.querySelector('.snooze-status')?.textContent?.trim()).toBe(
          SINGULAR[locale]
        )
      );
      expect(container.querySelector('.snooze-status')?.textContent).not.toContain(
        locale === 'de' ? 'Minuten' : 'minutes'
      );
    });
  }

  it('keeps the plural form for a 30-minute snooze in all three locales', async () => {
    vi.useFakeTimers();
    configStore.set({
      ...get(configStore),
      snooze_until: new Date(Date.now() + 30 * 60_000).toISOString()
    });
    const { container } = render(Dashboard);
    await waitFor(() => expect(container.querySelector('.snooze-status')).not.toBeNull());

    for (const locale of ['en', 'de', 'fr'] as const) {
      await i18n.set(locale);
      await waitFor(() =>
        expect(container.querySelector('.snooze-status')?.textContent?.trim()).toBe(
          tCount('dashboard.snoozeStatusStart', 30, { minutes: 30 })
        )
      );
      expect(container.querySelector('.snooze-status')?.textContent).toContain('30');
    }
  });
});

/**
 * V6-04 — the Now page's status hero badge names the state the user is looking
 * at, instead of the old header's compact sync badge.
 */
describe('Now hero state badge (V6-04)', () => {
  const stateLabel = (container: HTMLElement) =>
    container.querySelector('.ui-status-preview__head .ui-badge__label')?.textContent?.trim();

  it('shows Live while syncing with no posted status yet', async () => {
    status = syncStatus({ last_posted_status: null });
    const { container } = render(Dashboard);
    await waitFor(() => expect(stateLabel(container)).toBe(t('now.stateLive')));
  });

  it('shows Posted once a status has been posted', async () => {
    status = syncStatus({ last_posted_status: '🎵 An Artist - A Track 🎧' });
    const { container } = render(Dashboard);
    await waitFor(() => expect(stateLabel(container)).toBe(t('now.statePosted')));
  });

  it('shows On hold when gated, Paused when paused, and Not syncing when stopped', async () => {
    status = syncStatus({ presence_gated: true });
    const gated = render(Dashboard);
    await waitFor(() => expect(stateLabel(gated.container)).toBe(t('now.stateGated')));
    gated.unmount();
    await tick();

    presence.set({
      postedStatus: null,
      paused: true,
      pausedStatus: '🎵 Paused',
      gated: false,
      gatedReason: '',
      availabilityListening: false,
      stopped: false,
      syncing: true,
      syncFatal: null,
      authPersistWarning: null,
      revision: 0
    });
    const paused = render(Dashboard);
    await waitFor(() => expect(stateLabel(paused.container)).toBe(t('now.statePaused')));
    paused.unmount();
    await tick();

    presence.set({
      postedStatus: null,
      paused: false,
      pausedStatus: null,
      gated: false,
      gatedReason: '',
      availabilityListening: false,
      stopped: false,
      syncing: false,
      syncFatal: null,
      authPersistWarning: null,
      revision: 0
    });
    const stopped = render(Dashboard);
    await waitFor(() => expect(stateLabel(stopped.container)).toBe(t('now.stateNotSyncing')));
  });
});

/**
 * #704 — the last two Dashboard-scoped listeners (`polling-thread-panicked`
 * and the generic `reconnect-required`) move to the always-mounted
 * `+layout.svelte`, mirroring #670. `+page.svelte` destroys the Dashboard
 * on every view switch, so an event that landed while Settings/Logs/
 * Diagnostics owned the screen was dropped and the sync mirror stayed on
 * "Syncing".
 *
 * Fails pre-fix: with the listeners still on Dashboard, no shell listener
 * exists (`listenerReady('polling-thread-panicked')` / `('reconnect-required')`
 * never settles), the store keeps `syncing: true`, and no fatal or
 * reconnect target is recorded. Verified by stashing the production half
 * of the change and re-running this block.
 */
describe('Panic and reconnect land while no Dashboard is mounted (#704)', () => {
  it('records the panic fatal from the always-mounted layout with no Dashboard', async () => {
    presence.set({ ...get(presence), syncing: true });
    await mountShell();
    await listenerReady('polling-thread-panicked');

    // No Dashboard is mounted: exactly the window the pre-#704 listeners
    // (registered by Dashboard itself) did not exist in.
    await emit('polling-thread-panicked', {});

    expect(get(presence).syncing).toBe(false);
    expect(get(presence).syncFatal).toBe(t('dashboard.syncCrashed'));
  });

  it('renders the recorded fatal when a Dashboard mounts afterwards', async () => {
    presence.set({ ...get(presence), syncing: true });
    await mountShell();
    await listenerReady('polling-thread-panicked');
    await emit('polling-thread-panicked', {});

    const dash = render(Dashboard);
    await waitFor(() =>
      expect(dash.container.querySelector('[role="alert"]')?.textContent).toBe(
        t('dashboard.syncCrashed')
      )
    );
  });

  it('routes the generic reconnect through the layout with no Dashboard', async () => {
    presence.set({ ...get(presence), syncing: true });
    await mountShell();
    await listenerReady('reconnect-required');

    await emit('reconnect-required', {});

    expect(get(presence).syncing).toBe(false);
    expect(get(currentView)).toBe('reconnect');
  });

  it('parks the reconnect when Settings holds unsaved edits (#817 guard)', async () => {
    presence.set({ ...get(presence), syncing: true });
    currentView.set('settings');
    settingsDirty.set(true);
    await mountShell();
    await listenerReady('reconnect-required');

    await emit('reconnect-required', {});

    // The form stays mounted with its draft; the target parks in the
    // shared store for the banner's Save / Discard / Stay choice.
    expect(get(currentView)).toBe('settings');
    expect(get(pendingMenuNav)).toBe('reconnect');
    expect(get(presence).syncing).toBe(false);
  });

  it('registers each moved listener exactly once with Dashboard mounted', async () => {
    await mountShell();
    render(Dashboard);
    await listenerReady('polling-thread-panicked');
    await listenerReady('reconnect-required');

    // Dashboard no longer registers either event: a single delivery per
    // event, never a double-handled one.
    expect(listeners.filter((l) => l.event === 'polling-thread-panicked').length).toBe(1);
    expect(listeners.filter((l) => l.event === 'reconnect-required').length).toBe(1);
  });
});
