<script lang="ts">
  import { get } from 'svelte/store';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { onMount, onDestroy } from 'svelte';
  import { currentView } from '#lib/stores/app';
  import { configStore, loadConfig, saveConfig } from '#lib/stores/config';
  import type {
    ErrorEventPayload,
    ManualStatus,
    ManualStatusUpdated,
    PresenceHistoryEntry,
    TrackInfo
  } from '#lib/types';
  import { devLog } from '#lib/utils/dev';
  import { presence, setSyncing, clearSyncFatal, clearAuthPersistWarning } from '#lib/stores/presence';
  import { notifyTrackChange } from '#lib/stores/notifications';
  import { t, tCount, i18n, type TKey } from '#lib/i18n';
  import { useListenerTeardown } from '#lib/utils/useAuthListeners';
  import { gateReasonKey } from '#lib/utils/gateReason';
  import {
    Badge,
    Button,
    Card,
    EmptyState,
    Field,
    Icon,
    Select,
    Sheet,
    StatusPreview
  } from '#lib/ui';
  import SourceChip from './SourceChip.svelte';
  // #888: the mount-time config read + status snapshot live in a store, so a
  // remount inside the TTL hydrates from memory instead of paying a keychain
  // probe and a lock-taking status snapshot again. The connection strip reads
  // the shared snapshot directly; the track card keeps its own `$state`
  // because the `spotify-track-changed` listener writes it between snapshots.
  import {
    ensureDashboardHydration,
    refreshDashboardHydration,
    syncStatusSnapshot
  } from '#lib/stores/dashboardHydration';

  /**
   * The gate chip's copy, derived from the reason the always-mounted
   * `+layout.svelte` listener recorded in the presence store (#670): the
   * reason is part of the shared state now, so a remount keeps the specific
   * copy instead of falling back to the generic one.
   */
  let gatedLabel = $derived(gatedReasonLabel($presence.gatedReason));

  /**
   * Map a gate reason to its chip label. Mirrors the Rust `teams.rs`
   * constants — 'quiet-hours', 'track-rule', 'manual-status' and
   * 'out of office' — falling back to the generic busy/meeting copy for a
   * presence sample ('busy', 'in a call', …) and for any unknown reason.
   */
  function gatedReasonLabel(reason: string): string {
    switch (reason) {
      case 'quiet-hours':
        return t('dashboard.presenceGatedQuietHours');
      case 'track-rule':
        return t('dashboard.presenceGatedTrackRule');
      case 'manual-status':
        return t('dashboard.presenceGatedManualStatus');
      case 'out of office':
        return t('dashboard.presenceGatedOutOfOffice');
      // Issue #872: the OS-level presentation signal — full-screen app,
      // slide deck, or Windows Focus Assist Quiet Time.
      case 'presenting':
        return t('dashboard.presenceGatedPresenting');
      case 'quiet-time':
        return t('dashboard.presenceGatedQuietTime');
      // Issue #873: the desktop has been idle past the configured
      // threshold, so the app is no longer advertising listening.
      case 'idle':
        return t('dashboard.presenceGatedIdle');
      default:
        return t('dashboard.presenceGated');
    }
  }

  // #670: the sync mirror lives in the shared presence store — the
  // always-mounted layout owns the `sync-started` / `sync-stopped` listeners,
  // so a state change that lands while another view is mounted is not lost
  // with this component.
  let isToggling = $state(false);
  let isRefreshing = $state(false);
  let spotifyConnected = $derived($syncStatusSnapshot?.spotify_connected ?? false);
  let teamsConnected = $derived($syncStatusSnapshot?.teams_connected ?? false);
  let currentTrack = $state<TrackInfo | null>(null);
  let hydrating = $state(true);
  // #547/#670: statusPreview / presenceGated live in the module-level presence
  // store (see #lib/stores/presence.ts), written by the always-mounted layout
  // listeners, so a remount shows what the poll loop last reported instead of
  // resetting to "Not configured".
  let availabilityAnnouncement = $state<'listening' | 'cleared' | null>(null);
  let availabilityObserved: boolean | null = null;
  let availabilityTimeout: ReturnType<typeof setTimeout> | null = null;
  const AVAILABILITY_CLEARED_DISMISS_MS = 5000;
  let displayError = $state('');
  let lastNotice = $state<{ tone: 'warning' | 'danger'; message: string } | null>(null);
  let lastEventAt = $state('');

  // Issue #868: the "why" row's expanded state. The body re-asks
  // `explain_rules` with the current track each time the user opens
  // the details, so the verdict always reflects the live rule set —
  // a stale rule that has since been edited still reports "this was
  // the rule that was active when the gate fired" because the panel
  // re-runs on open, not continuously.
  let gateWhyOpen = $state(false);
  let gateWhyResult = $state<{
    matched_index: number | null;
    summary: string;
  } | null>(null);
  let gateWhyBusy = $state(false);
  let gateWhyError = $state('');

  $effect(() => {
    if (!gateWhyOpen) return;
    if (!$presence.gated) {
      gateWhyResult = null;
      gateWhyError = '';
      return;
    }
    let cancelled = false;
    void (async () => {
      gateWhyBusy = true;
      gateWhyError = '';
      try {
        const now = new Date();
        const now_minutes = now.getHours() * 60 + now.getMinutes();
        // JS `getDay()` returns 0 (Sun) .. 6 (Sat); the rule walker
        // expects ISO 1 (Mon) .. 7 (Sun), so shift.
        const weekday = ((now.getDay() + 6) % 7) + 1;
        const synthetic = {
          artist: currentTrack?.artist ?? '',
          track: currentTrack?.title ?? '',
          album: currentTrack?.album ?? '',
          show: '',
          device: '',
          playlist_uri: '',
          duration_ms: currentTrack?.duration_ms ?? 0,
        };
        const result = (await invoke('explain_rules', {
          nowMinutes: now_minutes,
          weekday,
          syntheticTrack: synthetic,
        })) as { matched_index: number | null; summary: string };
        if (!cancelled) gateWhyResult = result;
      } catch (e) {
        if (!cancelled) gateWhyError = typeof e === 'string' ? e : '';
      } finally {
        if (!cancelled) gateWhyBusy = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  });
  // #547/#670: the preview is the last status the poll loop confirmed it
  // posted (or the paused placeholder while a track is paused), so it
  // survives a remount; the fallback copy only applies when nothing has been
  // posted yet this session.
  let statusPreview = $derived(
    $presence.paused
      ? ($presence.pausedStatus ?? t('dashboard.paused'))
      : ($presence.postedStatus ?? (currentTrack ? t('dashboard.statusNotConfigured') : t('dashboard.statusNoTrack')))
  );
  // #670: a pause is not a stop — the card stays up and shows the paused
  // state, either from the poller's pause signal or from the hydrated track's
  // own playback flag.
  let isPaused = $derived($presence.paused || currentTrack?.is_playing === false);

  // ── 4.7.0 — S9 (issue #677): the tray snooze ─────────────────────────────
  //
  // `configStore.snooze_until` is the persisted RFC3339 UTC deadline the tray
  // writes (and the backend owns). "Snoozed" is derived from the INSTANT being
  // in the future, never from the field being present: a deadline that has
  // already passed — in this session, or while the app was closed and the
  // startup clamp has not run yet — must not render a chip.
  let nowMs = $state(Date.now());
  let snoozeUntilMs = $derived.by(() => {
    const raw = $configStore.snooze_until;
    if (!raw) return null;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  });
  let snoozeRemainingMs = $derived(
    snoozeUntilMs === null ? null : Math.max(0, snoozeUntilMs - nowMs)
  );
  let snoozeActive = $derived(snoozeRemainingMs !== null && snoozeRemainingMs > 0);
  let isResuming = $state(false);
  let isSettingSnooze = $state(false);

  /**
   * `m:ss`, or `h:mm:ss` past an hour. Rounded UP like the tray's countdown, so
   * a freshly set 30-minute snooze reads `30:00` rather than `29:59`.
   */
  function formatRemaining(ms: number): string {
    const total = Math.max(1, Math.ceil(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hours > 0
      ? `${hours}:${pad(minutes)}:${pad(seconds)}`
      : `${minutes}:${pad(seconds)}`;
  }

  let snoozeLabel = $derived(
    snoozeActive && snoozeUntilMs !== null && snoozeRemainingMs !== null
      ? t('dashboard.snoozeChip', {
          remaining: formatRemaining(snoozeRemainingMs),
          // #969: the live chip's clock follows `config.locale` instead of the
          // OS default, so a German or French user sees the chip in their own
          // time format. Reactive: a locale change re-renders this derived.
          time: new Date(snoozeUntilMs).toLocaleTimeString(i18n.locale, {
            hour: '2-digit',
            minute: '2-digit'
          })
        })
      : ''
  );
  // Issue #736: the chip's live region announces the entry ("Sync paused for
  // X minutes") exactly once on enter. The per-second countdown lives in a
  // sibling with no live semantics, so AT no longer queues a new
  // announcement every tick. `prevSnoozeActive` is null until the effect has
  // observed the initial state, so a Dashboard that mounts onto an
  // already-active snooze (e.g. after a tray snooze before the user opened
  // the window) does not re-announce entry.
  let entryAnnouncementMinutes = $state(0);
  let showResumeAnnouncement = $state(false);
  let prevSnoozeActive: boolean | null = null;
  let resumeAnnouncementTimeout: ReturnType<typeof setTimeout> | null = null;
  $effect(() => {
    const active = snoozeActive;
    if (active === prevSnoozeActive) return;
    const hadPrevious = prevSnoozeActive !== null;
    prevSnoozeActive = active;
    if (resumeAnnouncementTimeout) {
      clearTimeout(resumeAnnouncementTimeout);
      resumeAnnouncementTimeout = null;
    }
    if (active) {
      // #736: enter. The announcement text is captured at the transition (not
      // derived), so it does not change with the per-second tick. The visible
      // countdown sibling still updates each second. `nowMs` is refreshed
      // FIRST so a Dashboard that has been mounted for a while before the
      // snooze started does not bake the mount-to-snooze delay into the
      // announced minutes (the visible countdown would correct itself within
      // a second via the 1 s tick, but the announcement is captured once and
      // never revisited). This is the single choke point — every value
      // derived from `nowMs` while a snooze is live (the entry minutes, the
      // visible `snoozeRemainingMs`, and the chip's clock) reads the fresh
      // number on its first render.
      nowMs = Date.now();
      entryAnnouncementMinutes =
        snoozeUntilMs !== null
          ? Math.max(1, Math.round((snoozeUntilMs - nowMs) / 60000))
          : 0;
      showResumeAnnouncement = false;
      return;
    }
    if (hadPrevious) {
      // #736: exit. The chip itself unmounts (the existing contract — the
      // poller reads the cleared field on its next iteration); a separate
      // tiny node announces "Sync resumed" exactly once, then disappears.
      // 5 s window: long enough that slow screen readers and users who just
      // tabbed in after Resume both catch the announcement, short enough
      // that it does not linger into the next interaction. The dismissal is
      // idempotent (cleared on the next enter as well) so a quick
      // resume-then-snooze-again does not leak a stale timer.
      showResumeAnnouncement = true;
      resumeAnnouncementTimeout = setTimeout(() => {
        showResumeAnnouncement = false;
        resumeAnnouncementTimeout = null;
      }, 5000);
    }
  });
  let displayErrorTimeout: ReturnType<typeof setTimeout> | null = null;
  let displayWarning = $state('');
  let displayWarningTimeout: ReturnType<typeof setTimeout> | null = null;
  const BANNER_DISMISS_MS = 5000;

  function clearRetryWarning(): void {
    if (displayWarningTimeout) clearTimeout(displayWarningTimeout);
    displayWarningTimeout = null;
    displayWarning = '';
  }

  function showFatal(message: string): void {
    clearRetryWarning();
    if (displayErrorTimeout) clearTimeout(displayErrorTimeout);
    displayErrorTimeout = null;
    displayError = message;
    lastNotice = { tone: 'danger', message };
    displayErrorTimeout = setTimeout(() => {
      displayError = '';
      displayErrorTimeout = null;
    }, BANNER_DISMISS_MS);
  }

  function errorEventMessage(payload: ErrorEventPayload): string {
    return typeof payload.message === 'string' ? payload.message : String(payload);
  }

  function showTeamsRetryWarning(message: string): void {
    if (displayError) return;
    if (displayWarningTimeout) clearTimeout(displayWarningTimeout);
    displayWarning = message;
    lastNotice = { tone: 'warning', message };
    displayWarningTimeout = setTimeout(() => {
      displayWarning = '';
      displayWarningTimeout = null;
    }, BANNER_DISMISS_MS);
  }
  // #408: goToSetup re-enable timer must be cleared on destroy so a
  // late callback cannot touch state after unmount.
  let goToSetupTimeout: ReturnType<typeof setTimeout> | null = null;
  // #615: one teardown for every `listen()` below. It is created here,
  // before onMount's first `await`, and the "destroy while onMount is
  // suspended" race (#287) — a registration that settles after unmount — is
  // handled inside it, so the old `destroyed` flag is gone.
  const teardown = useListenerTeardown();
  // #675: the track-change class — its 5 s throttle, its never-repeat-twice
  // rule and its replace-in-place notification id — now lives in
  // `stores/notifications.ts` with the other three classes.

  onDestroy(() => {
    void teardown.dispose();
    // #704: the fatal banner's 5 s dismissal is component-local; consume
    // the shared record on unmount so a panic handled in a previous mount
    // does not replay on every future mount. A panic that lands while no
    // Dashboard is mounted stays in the store until one mounts.
    clearSyncFatal();
    if (displayErrorTimeout) clearTimeout(displayErrorTimeout);
    if (displayWarningTimeout) clearTimeout(displayWarningTimeout);
    if (goToSetupTimeout) clearTimeout(goToSetupTimeout);
    if (availabilityTimeout) clearTimeout(availabilityTimeout);
    if (resumeAnnouncementTimeout) clearTimeout(resumeAnnouncementTimeout);
  });

  // #670: a genuine stop — and only a stop — drops the track card. The flag is
  // written by the always-mounted listener, so a stop that landed while
  // another view was mounted still clears the card here on the next mount.
  let stoppedObserved = false;
  $effect(() => {
    const stopped = $presence.stopped;
    if (stopped === stoppedObserved) return;
    stoppedObserved = stopped;
    if (stopped) currentTrack = null;
  });

  // ── 5.0 wave3 (#870) — manual status composer ────────────────────────────
  //
  // The composer round-trips through `set_manual_status` /
  // `clear_manual_status_command`, the same Rust functions the tray's
  // "Recent statuses" submenu and the `--set-status` / `--clear-status`
  // CLI flags use. The local mirror (`manualStatus` /
  // `recentManualStatuses`) is re-hydrated from the `SyncStatus` snapshot
  // and from a `manual-status-updated` listener so a pick on another
  // surface lands here without a remount.
  // Issue #762: `ManualStatusUpdated` is ts-rs-generated from
  // `src-tauri/src/events.rs` — a Rust-side field rename fails
  // `npm run check` instead of arriving here as `undefined`.
  let manualStatus = $state<ManualStatus | null>(null);
  let recentManualStatuses = $state<{ message: string; used_at: string }[]>([]);
  let composerDraft = $state('');
  let composerExpiryMinutes = $state<number>(60);
  let isSubmittingManualStatus = $state(false);
  let manualStatusError = $state('');
  let manualSheetOpen = $state(false);

  async function refreshManualStatus(): Promise<void> {
    try {
      const snapshot = await invoke<{
        manual_status: typeof manualStatus;
        recent: typeof recentManualStatuses;
      } | null>('load_manual_status_command');
      if (!snapshot) {
        manualStatus = null;
        recentManualStatuses = [];
        return;
      }
      manualStatus = snapshot.manual_status;
      recentManualStatuses = snapshot.recent ?? [];
    } catch (e) {
      console.error('[DASHBOARD] refreshManualStatus: FAILED:', e);
    }
  }

  async function submitManualStatus(): Promise<void> {
    if (isSubmittingManualStatus) return;
    isSubmittingManualStatus = true;
    manualStatusError = '';
    try {
      const result = await invoke<typeof manualStatus>('set_manual_status', {
        message: composerDraft,
        expiryMinutes: composerExpiryMinutes
      });
      manualStatus = result;
      await refreshManualStatus();
      composerDraft = '';
      manualSheetOpen = false;
    } catch (e) {
      manualStatusError = String(e);
      console.error('[DASHBOARD] submitManualStatus: FAILED:', e);
    } finally {
      isSubmittingManualStatus = false;
    }
  }

  async function clearManualStatus(): Promise<void> {
    if (isSubmittingManualStatus) return;
    isSubmittingManualStatus = true;
    manualStatusError = '';
    try {
      await invoke('clear_manual_status_command');
      manualStatus = null;
      await refreshManualStatus();
      manualSheetOpen = false;
    } catch (e) {
      manualStatusError = String(e);
      console.error('[DASHBOARD] clearManualStatus: FAILED:', e);
    } finally {
      isSubmittingManualStatus = false;
    }
  }

  function pickRecentStatus(message: string): void {
    composerDraft = message;
  }

  let manualStatusExpiryLabel = $derived.by(() => {
    if (!manualStatus) return '';
    const parsed = Date.parse(manualStatus.expires_at);
    if (!Number.isFinite(parsed)) return t('dashboard.manualStatusActiveEmpty');
    return new Date(parsed).toLocaleTimeString(i18n.locale, {
      hour: '2-digit',
      minute: '2-digit'
    });
  });

  let expiryOptions = $derived([
    { value: '15', label: t('dashboard.manualStatusExpiry15') },
    { value: '30', label: t('dashboard.manualStatusExpiry30') },
    { value: '60', label: t('dashboard.manualStatusExpiry60') },
    { value: '120', label: t('dashboard.manualStatusExpiry120') }
  ]);

  // ── 5.0 wave3 (#871) — volume slider + click-to-seek progress bar ─────────
  //
  // `currentTrack.volume_percent` is `Option<number>` in Rust; the slider
  // gates on `currentTrack?.actions?.setting_volume` so a stale-capabilities
  // click is rejected (the Rust side enforces the same gate inside
  // `commands/playback::set_volume`).
  let sliderVolume = $state<number | null>(null);
  let isSeeking = false;

  $effect(() => {
    // Only seed the slider from a non-stale value — once the user drags it,
    // we don't want the next poll to yank the position back mid-drag.
    const incoming = currentTrack?.volume_percent ?? null;
    if (!isSeeking && incoming !== null) {
      sliderVolume = incoming;
    }
  });

  let supportsVolume = $derived(currentTrack?.supports_volume ?? false);
  let settingVolume = $derived(currentTrack?.actions?.setting_volume ?? false);
  let volumeSliderEnabled = $derived(supportsVolume && settingVolume);

  async function commitVolume(value: number): Promise<void> {
    try {
      await invoke('set_volume', { percent: value });
    } catch (e) {
      console.error('[DASHBOARD] set_volume: FAILED:', e);
    }
  }

  async function seekTo(percent: number): Promise<void> {
    if (!currentTrack?.progress_ms || !currentTrack?.duration_ms) return;
    const target = Math.round((percent / 100) * currentTrack.duration_ms);
    try {
      await invoke('seek', { positionMs: target });
    } catch (e) {
      console.error('[DASHBOARD] seek: FAILED:', e);
    }
  }

  function onProgressBarClick(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    void seekTo(ratio * 100);
  }

  let supportsSeeking = $derived(currentTrack?.actions?.seeking ?? false);

  // ── 5.0 wave3 (#877) — bounded decision history, "Today" feed ─────────────
  //
  // The card fetches the newest 20 entries directly from the Rust
  // history module. Refreshed on focus / on track-change / on
  // presence-updated, so a long-running Dashboard does not need a
  // hard timer.
  let activityEntries = $state<PresenceHistoryEntry[]>([]);

  async function refreshActivity(): Promise<void> {
    try {
      const entries = await invoke<PresenceHistoryEntry[] | null>('get_presence_history');
      activityEntries = entries ?? [];
    } catch (e) {
      console.error('[DASHBOARD] refreshActivity: FAILED:', e);
    }
  }

  function formatActivityTimestamp(at: string): string {
    const parsed = Date.parse(at);
    if (!Number.isFinite(parsed)) return at;
    return new Date(parsed).toLocaleTimeString(i18n.locale, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  const KIND_KEYS: Record<string, TKey> = {
    'presence-updated': 'history.kind.presenceUpdated',
    'presence-gated': 'history.kind.presenceGated',
    'snooze-start': 'history.kind.snoozeStart',
    'snooze-end': 'history.kind.snoozeEnd',
    'preferred-presence-armed': 'history.kind.preferredPresenceArmed',
    'preferred-presence-cleared': 'history.kind.preferredPresenceCleared'
  };

  const KIND_TONES: Record<string, 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent'> = {
    'presence-updated': 'success',
    'presence-gated': 'warning',
    'snooze-start': 'warning',
    'snooze-end': 'warning',
    'preferred-presence-armed': 'info',
    'preferred-presence-cleared': 'info'
  };

  function kindKey(kind: string): TKey {
    return KIND_KEYS[kind] ?? 'history.kind.other';
  }

  function kindTone(kind: string) {
    return KIND_TONES[kind] ?? 'neutral';
  }

  let sortedActivity = $derived.by(() => {
    const indexed = activityEntries.map((entry, index) => ({
      entry,
      index,
      time: Date.parse(entry.at)
    }));
    indexed.sort((a, b) => {
      const aValid = Number.isFinite(a.time);
      const bValid = Number.isFinite(b.time);
      if (aValid && bValid) {
        if (a.time !== b.time) return b.time - a.time;
      } else if (aValid !== bValid) {
        return aValid ? -1 : 1;
      }
      return a.index - b.index;
    });
    return indexed.map((item) => item.entry);
  });

  let todayFeed = $derived(sortedActivity.slice(0, 3));

  let lastUpdatedMeta = $derived.by(() => {
    const candidates = [lastEventAt, sortedActivity[0]?.at ?? '']
      .map((at) => ({ at, time: Date.parse(at) }))
      .filter((candidate) => candidate.at !== '' && Number.isFinite(candidate.time));
    candidates.sort((a, b) => b.time - a.time);
    const parts: string[] = [];
    if (candidates.length > 0) {
      parts.push(
        t('now.lastUpdated', {
          time: new Date(candidates[0].time).toLocaleTimeString(i18n.locale, {
            hour: '2-digit',
            minute: '2-digit'
          })
        })
      );
    }
    if (manualStatus) {
      parts.push(t('dashboard.manualStatusActive', { expiry: manualStatusExpiryLabel }));
    }
    return parts.join(' · ');
  });

  // #551: `availabilityListening` is the shared condition and is applied as
  // "listening"; the "cleared" chip is a one-shot transition, so it only shows
  // when this mount observes the flip — a mount that starts out cleared has
  // nothing to announce.
  $effect(() => {
    const listening = $presence.availabilityListening;
    if (listening === availabilityObserved) return;
    const hadPrevious = availabilityObserved !== null;
    availabilityObserved = listening;
    if (listening || hadPrevious) showAvailability(listening);
  });

  // #670: the tray mirror follows the shared sync state, so every transition —
  // the hydrated mount, a `sync-started`/`sync-stopped` handled by the layout,
  // a sync toggle, a panic or a reconnect — refreshes it exactly once. The
  // store notifies on *any* presence update, so the comparison is explicit:
  // an unrelated status/gate/pause event must not re-invoke the backend.
  let syncingObserved: boolean | null = null;
  $effect(() => {
    const isSyncing = $presence.syncing;
    if (isSyncing === syncingObserved) return;
    syncingObserved = isSyncing;
    devLog(`[DASHBOARD] sync state changed: isSyncing=${isSyncing}`);
    void updateMenuState();
  });
  // #704: the fatal the always-mounted layout recorded in the shared store
  // (`polling-thread-panicked` while another view was mounted). Rendered
  // here on the next mount — and live while mounted — through the same
  // fatal path the other error sources share, so a retry warning still
  // yields to it and the 5 s dismissal still applies. Keyed on the message
  // value: each distinct panic re-renders, and the mount path replays
  // whatever the store still holds.
  let syncFatalShown: string | null = null;
  $effect(() => {
    const fatal = $presence.syncFatal;
    if (fatal === null) {
      syncFatalShown = null;
      return;
    }
    if (fatal === syncFatalShown) return;
    syncFatalShown = fatal;
    showFatal(fatal);
  });

  // S9 (issue #677): tick the countdown once a second, and only while a snooze
  // is live. The effect reads `snoozeActive` but never writes the clock itself,
  // so it starts one interval per snooze episode (and clears it when the
  // countdown reaches zero or the user resumes) instead of re-arming on every
  // tick. `nowMs` is a plain read elsewhere, so each tick re-renders the label.
  $effect(() => {
    if (!snoozeActive) return;
    const id = setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => clearInterval(id);
  });

  onMount(async () => {
    devLog('[DASHBOARD] onMount: ENTRY');

    // S9 (issue #677): the tray writes `snooze_until` straight into the config,
    // with no event and no webview involvement, and this view is destroyed on
    // every view switch (`+page.svelte`). Re-reading the config is therefore
    // what makes a snooze started from the tray show up as a chip — including
    // on the way back from the tray while the window was hidden. `loadConfig`
    // resolves with the frontend defaults on a read failure, which here only
    // means the chip stays hidden until the next mount.
    //
    // #888: that re-read and the `get_sync_status` snapshot are owned by the
    // hydration store, which serves both from memory while they are fresh, so
    // a remount inside the TTL costs no IPC. The `tray-click` listener in
    // `+page.svelte` invalidates the cache whenever the tray was just used.
    const snapshot = await ensureDashboardHydration();
    // #888: `nowMs` is refreshed AFTER the config read, so the countdown is
    // measured against the deadline this mount actually saw.
    nowMs = Date.now();
    currentTrack = snapshot?.current_track ?? null;
    hydrating = false;

    // Issue #870: hydrate the manual status snapshot. The SyncStatus
    // payload already carries it; we read the dedicated helper so a
    // re-mount after the user clears a status sees `manual_status: null`
    // even if the cached SyncStatus is stale.
    await refreshManualStatus();

    // Issue #870: listen for manual-status-updated so a pick on the tray
    // or the CLI flag lands here without a remount. The event carries
    // the new ManualStatus (or `{ cleared: true }`); the listener
    // hydrates the local mirror and triggers the next-tick refresh
    // of the recent ring.
    teardown.add(listen<ManualStatusUpdated>('manual-status-updated', (event) => {
      const payload = event.payload ?? {};
      if (payload.cleared === true || payload.expired === true) {
        manualStatus = null;
      } else if (payload.manual_status) {
        manualStatus = payload.manual_status;
      }
      void refreshManualStatus();
    }));

    // Issue #877: hydrate the bounded decision history so the Today feed
    // renders the newest three entries on first paint. The feed re-fetches
    // on every presence-updated / presence-gated / snooze-start / snooze-end
    // event below.
    await refreshActivity();
    teardown.add(
      listen('presence-updated', () => {
        lastEventAt = new Date().toISOString();
        void refreshActivity();
      })
    );
    teardown.add(
      listen('presence-gated', () => {
        lastEventAt = new Date().toISOString();
        void refreshActivity();
      })
    );
    teardown.add(listen('history-appended', () => { void refreshActivity(); }));

    devLog('[DASHBOARD] onMount: setting up spotify-track-changed listener');
    teardown.add(listen<TrackInfo>('spotify-track-changed', (event) => {
      devLog('[DASHBOARD] EVENT: spotify-track-changed received');
      devLog('[DASHBOARD] EVENT: track.title=', event.payload.title);
      devLog('[DASHBOARD] EVENT: track.artist=', event.payload.artist);
      currentTrack = event.payload;
      // #675: class-gated inside the store, which also owns the OS permission
      // check; the notification is fire-and-forget so the card never waits on it.
      void notifyTrackChange(event.payload);
    }));
    // #670: presence state is written by +layout.svelte now (always mounted);
    // this component only consumes the shared store — and hydrates it from
    // `get_sync_status` on mount — so a status, gate or pause that lands while
    // another view is on screen is no longer dropped with this component.

    devLog('[DASHBOARD] onMount: setting up error listener');
    teardown.add(listen<ErrorEventPayload>('error', (event) => {
      const payload = event.payload;
      console.error('[DASHBOARD] EVENT: error received:', payload);
      // Only the classified Teams retry event owns warning-banner state. Other
      // warning sources share this event channel but must not erase a Teams
      // retry or fatal Teams error that is already on screen.
      if (payload.severity === 'warning') {
        if (payload.source !== 'teams' || payload.recovery !== 'retry_scheduled') return;
        showTeamsRetryWarning(errorEventMessage(payload));
        return;
      }
      if (payload.severity !== 'error') {
        return;
      }
      showFatal(errorEventMessage(payload));
    }));

    // toggle-pause is now handled in +page.svelte (always-mounted) — Dashboard no longer owns it (#230).
    // #670: `sync-started` / `sync-stopped` are owned by +layout.svelte for the
    // same reason and mirror into `$presence.syncing`, so this component no
    // longer registers them.
    // #704 (final D2 move): `polling-thread-panicked` and the generic
    // `reconnect-required` moved to the always-mounted +layout.svelte for
    // the same reason — a panic or reconnect demand that landed while
    // another view was mounted was dropped with this component. The layout
    // writes the same shared store (`setSyncing(false)` in both, the fatal
    // message into `$presence.syncFatal`); this component only renders it.
  });

  /**
   * #551: render the availability announcement for the structured state the
   * poll loop just reported. "Listening" is a condition and holds until the
   * next event; "cleared" is a one-shot transition, so it is dismissed on a
   * timer rather than branding the Dashboard for the rest of the session.
   */
  function showAvailability(listening: boolean) {
    if (availabilityTimeout) {
      clearTimeout(availabilityTimeout);
      availabilityTimeout = null;
    }
    if (listening) {
      availabilityAnnouncement = 'listening';
      return;
    }
    availabilityAnnouncement = 'cleared';
    availabilityTimeout = setTimeout(() => {
      availabilityAnnouncement = null;
      availabilityTimeout = null;
    }, AVAILABILITY_CLEARED_DISMISS_MS);
  }

  async function toggleSync() {
    if (isToggling) return;
    devLog('[DASHBOARD] toggleSync: ENTRY');
    devLog('[DASHBOARD] toggleSync: isSyncing=', $presence.syncing);

    isToggling = true;
    try {
      if ($presence.syncing) {
        devLog('[DASHBOARD] toggleSync: calling invoke stop_syncing');
        await invoke('stop_syncing');
        setSyncing(false);
        devLog('[DASHBOARD] toggleSync: isSyncing=false');
      } else {
        devLog('[DASHBOARD] toggleSync: calling invoke start_syncing');
        await invoke('start_syncing');
        setSyncing(true);
        devLog('[DASHBOARD] toggleSync: isSyncing=true');
      }
    } catch (e) {
      console.error('[DASHBOARD] toggleSync failed:', e);
      showFatal(t('dashboard.syncToggleFailed'));
    } finally {
      isToggling = false;
    }

    devLog('[DASHBOARD] toggleSync: EXIT');
  }

  /**
   * S9 (issue #677): the chip's Resume button.
   *
   * Clearing `snooze_until` is a config write, and the config is shared with the
   * tray, so this goes through the same whole-document save every other config
   * write uses (`saveConfig`), against the shared store as the base — never
   * against a locally held copy, which could resurrect a sibling field the user
   * changed elsewhere in the meantime. The poller re-reads the config on its
   * next iteration, so polling resumes within one sleep.
   *
   * On failure the field stays set (the backend only stores what it wrote), so
   * the chip remains and the user can retry — the honest outcome for a write
   * that did not happen.
   */
  async function resumeSnooze() {
    if (isResuming) return;
    devLog('[DASHBOARD] resumeSnooze: ENTRY');
    isResuming = true;
    try {
      await saveConfig({ ...get(configStore), snooze_until: null });
      nowMs = Date.now();
      devLog('[DASHBOARD] resumeSnooze: snooze cleared');
    } catch (e) {
      console.error('[DASHBOARD] resumeSnooze failed:', e);
      showFatal(t('dashboard.snoozeResumeFailed'));
    } finally {
      isResuming = false;
    }
  }

  async function startSnooze(minutes: number) {
    if (isSettingSnooze) return;
    isSettingSnooze = true;
    try {
      const until = new Date(Date.now() + minutes * 60_000).toISOString();
      await saveConfig({ ...get(configStore), snooze_until: until });
      nowMs = Date.now();
    } catch (e) {
      console.error('[DASHBOARD] startSnooze failed:', e);
      showFatal(t('now.snoozeFailed'));
    } finally {
      isSettingSnooze = false;
    }
  }

  async function refreshStatus() {
    if (isRefreshing || !$presence.syncing) return;
    devLog('[DASHBOARD] refreshStatus: ENTRY');
    devLog('[DASHBOARD] refreshStatus: isSyncing=', $presence.syncing);

    isRefreshing = true;
    try {
      devLog('[DASHBOARD] refreshStatus: calling invoke refresh_status');
      await invoke('refresh_status');
      devLog('[DASHBOARD] refreshStatus: calling invoke get_sync_status');
      // #888: the store owns the snapshot (and hydrates the presence store
      // from it, revision-guarded), so Refresh and the mount path cannot drift
      // apart. An explicit refresh always bypasses the freshness window.
      const snapshot = await refreshDashboardHydration();
      currentTrack = snapshot?.current_track ?? null;
    } catch (e) {
      console.error('[DASHBOARD] refreshStatus failed:', e);
      showFatal(t('dashboard.refreshFailed'));
    } finally {
      isRefreshing = false;
    }

    devLog('[DASHBOARD] refreshStatus: EXIT');
  }

  let goToSetupHint = $state('');
  let goToSetupDisabled = $state(false);

  async function goToSetup() {
    devLog('[DASHBOARD] goToSetup: ENTRY');
    try {
      await loadConfig();
      // V6-13: reconnect is a public-client PKCE flow; only the client id is
      // required, so a missing legacy keychain secret no longer sends a
      // configured install back through onboarding.
      const hasClientId = !!$configStore.spotify.client_id
        && $configStore.spotify.client_id.trim() !== '';
      // V6 local-first: a system/auto install with no Spotify client id has
      // nothing to reconnect for Spotify, so it goes through onboarding
      // (which can fix Teams and re-confirm the source). A source-spotify
      // install with a stored client id reconnects instead.
      const hasSpotifyCredentials = hasClientId;
      devLog('[DASHBOARD] goToSetup: hasSpotifyCredentials=', hasSpotifyCredentials);

      if (hasSpotifyCredentials) {
        // Credentials exist, go to simplified reconnect flow
        devLog('[DASHBOARD] goToSetup: navigating to reconnect');
        currentView.set('reconnect');
      } else {
        // Missing credentials, need full onboarding
        devLog('[DASHBOARD] goToSetup: navigating to onboarding');
        currentView.set('onboarding');
      }
    } catch (e) {
      console.warn('[DASHBOARD] goToSetup failed:', e);
      goToSetupHint = t('dashboard.credentialCheckFailed');
      goToSetupDisabled = true;
      if (goToSetupTimeout) clearTimeout(goToSetupTimeout);
      goToSetupTimeout = setTimeout(() => { goToSetupHint = ''; goToSetupDisabled = false; goToSetupTimeout = null; }, 4000);
    }
    devLog('[DASHBOARD] goToSetup: EXIT');
  }

  function formatDuration(ms: number): string {
    const secs = Math.floor(ms / 1000);
    const mins = Math.floor(secs / 60);
    const remainingSecs = secs % 60;
    return `${mins}:${remainingSecs.toString().padStart(2, '0')}`;
  }

  // `progress_ms` is null for live/unknown-position streams (Spotify
  // documents it as nullable — see issue #165); treat null as "no known
  // position" rather than position 0.
  let progressPercent = $derived(
    currentTrack && currentTrack.progress_ms != null && currentTrack.duration_ms > 0
      ? (currentTrack.progress_ms / currentTrack.duration_ms) * 100
      : 0
  );

  // Helper to refresh the tray menu. #592: the Rust command takes no
  // arguments — it rebuilds from authoritative backend state — so sending
  // the frontend's isSyncing/currentTrack mirrors would be a claim the
  // backend ignores. #889: the only caller left is the sync-transition
  // effect above, which fires this un-awaited, so the catch is still
  // load-bearing — a rejection would otherwise surface as an unhandled
  // promise rejection.
  async function updateMenuState() {
    try {
      await invoke('update_tray_menu_state');
    } catch (e) {
      console.error('[DASHBOARD] updateMenuState failed:', e);
    }
  }

  // ── V6 Studio Now page derived state ─────────────────────────────────────
  // V6 local-first: Teams is always required, but Spotify is only required
  // when the configured playback source is Spotify itself. `system` and
  // `auto` both work without a Spotify session/client id, so a local-first
  // user must not be bounced to the setup card.
  let playbackSource = $derived($configStore.playback?.source ?? 'auto');
  let spotifyRequired = $derived(playbackSource === 'spotify');
  let spotifyConfigured = $derived(($configStore.spotify?.client_id ?? '').trim() !== '');
  // `auto` falls back to Spotify when the OS media session is empty, so a
  // configured-but-disconnected Spotify is a degraded fallback, not merely
  // "optional"; it gets a warning badge instead of the neutral Optional one.
  let spotifyExpected = $derived(
    spotifyRequired || (playbackSource === 'auto' && spotifyConfigured)
  );
  let setupRequired = $derived(
    !hydrating && (!teamsConnected || (spotifyRequired && !spotifyConnected))
  );

  let heroState = $derived.by(
    (): { key: TKey; tone: 'neutral' | 'success' | 'warning' | 'accent' } => {
      if ($presence.gated) return { key: 'now.stateGated', tone: 'warning' };
      if (isPaused) return { key: 'now.statePaused', tone: 'warning' };
      if (snoozeActive) return { key: 'now.stateSnoozed', tone: 'warning' };
      if (!$presence.syncing) return { key: 'now.stateNotSyncing', tone: 'neutral' };
      if ($presence.postedStatus) return { key: 'now.statePosted', tone: 'success' };
      return { key: 'now.stateLive', tone: 'accent' };
    }
  );

  let healthSyncTone = $derived<'neutral' | 'success' | 'warning'>(
    $presence.gated || $presence.paused || snoozeActive
      ? 'warning'
      : $presence.syncing
        ? 'success'
        : 'neutral'
  );

  let healthSyncLabel = $derived(
    $presence.gated
      ? t('now.stateGated')
      : $presence.paused
        ? t('now.statePaused')
        : snoozeActive
          ? t('now.stateSnoozed')
          : $presence.syncing
            ? t('shell.topStatusSyncing')
            : t('now.stateNotSyncing')
  );

  let authPersistProviderLabel = $derived.by(() => {
    const warning = $presence.authPersistWarning;
    if (!warning) return '';
    return warning.provider === 'teams'
      ? t('settings.sectionTeams')
      : t('settings.sectionSpotify');
  });

  let healthIssue = $derived.by(() => {
    if (displayError || displayWarning) return '';
    if ($presence.syncFatal) return $presence.syncFatal;
    if ($presence.authPersistWarning) return '';
    return lastNotice?.message ?? '';
  });

  let healthIssueTone = $derived(
    $presence.syncFatal || lastNotice?.tone === 'danger' ? 'danger' : 'warning'
  );

  // Optional source/device chip: only drawn when the current track carries a
  // string source/device field (the pinned TrackInfo has neither today, so the
  // chip stays out of the way rather than inventing a value).
  let trackSource = $derived.by(() => {
    if (!currentTrack) return '';
    const raw = currentTrack as unknown as Record<string, unknown>;
    const device =
      typeof raw.device === 'string'
        ? raw.device
        : raw.device && typeof raw.device === 'object' && typeof (raw.device as { name?: unknown }).name === 'string'
          ? ((raw.device as { name: string }).name)
          : '';
    const source = typeof raw.source === 'string' ? raw.source : '';
    return device || source;
  });

  // Optional profile switcher — uses the existing `presence_profiles` /
  // `active_profile` config fields and the normal `save_config` command; no new
  // schema. Hidden until the user actually defines a profile.
  let profileNames = $derived.by(() => {
    const raw = ($configStore as unknown as { presence_profiles?: unknown }).presence_profiles;
    if (!Array.isArray(raw)) return [] as string[];
    return raw
      .map((entry) =>
        entry && typeof entry === 'object' && typeof (entry as { name?: unknown }).name === 'string'
          ? (entry as { name: string }).name
          : ''
      )
      .filter((name) => name !== '');
  });

  let activeProfileName = $derived.by(() => {
    const raw = ($configStore as unknown as { active_profile?: unknown }).active_profile;
    return typeof raw === 'string' ? raw : '';
  });

  let profileOptions = $derived([
    { value: '', label: t('now.profileBase') },
    ...profileNames.map((name) => ({ value: name, label: name }))
  ]);

  let isSwitchingProfile = $state(false);

  async function switchProfile(name: string) {
    if (isSwitchingProfile) return;
    isSwitchingProfile = true;
    try {
      await saveConfig({
        ...get(configStore),
        active_profile: name === '' ? null : name
      });
    } catch (e) {
      console.error('[DASHBOARD] switchProfile failed:', e);
      showFatal(t('now.profileFailed'));
    } finally {
      isSwitchingProfile = false;
    }
  }

  // V6-11 adds an opt-in `history` config section. When that section is
  // present and off, offer the prompt; before it merges (no section at all),
  // stay silent rather than inventing a config field.
  let historySection = $derived.by(() => {
    const raw = ($configStore as unknown as Record<string, unknown>).history;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const enabled = (raw as Record<string, unknown>).enabled;
    return { enabled: enabled === true };
  });

  let showHistoryOffPrompt = $derived(historySection !== null && !historySection.enabled);

  function goHistory() {
    currentView.set('history');
  }

  function openHistorySettings() {
    currentView.set('settings');
  }

  function reconnectFromWarning() {
    currentView.set('reconnect');
  }
</script>

<main class="dashboard" id="main-content" tabindex="-1">
  <header class="now__header">
    <div class="now__heading">
      <!-- #739: the navigation focus target for this view (see the effect in
           `+page.svelte`). `tabindex="-1"` keeps it out of the tab order
           while letting it take focus. -->
      <h1 data-view-heading tabindex="-1">{t('shell.now')}</h1>
      <p class="now__subtitle">{t('now.subtitle')}</p>
    </div>
    <!-- V6-15: which concrete source is answering right now, and its health.
         Non-interactive, so it adds no tab stop and no layout weight: at the
         narrow layout it wraps under the heading instead of widening the row. -->
    <SourceChip />
  </header>

  {#if displayWarning}
    <div class="warning-banner" role="status">{displayWarning}</div>
  {/if}

  {#if displayError}
    <div class="error-banner" role="alert">{displayError}</div>
  {/if}

  <section class="now__hero" aria-label={t('dashboard.yourTeamsStatus')}>
    <StatusPreview
      status={statusPreview}
      state={t(heroState.key)}
      tone={heroState.tone}
      meta={lastUpdatedMeta || undefined}
      label={t('dashboard.yourTeamsStatus')}
    />
    <div class="now__hero-actions">
      <Button
        class="btn-refresh"
        variant="outline"
        size="sm"
        icon="refresh"
        loading={isRefreshing}
        disabled={!$presence.syncing || isRefreshing}
        onclick={refreshStatus}
        aria-label={t('dashboard.refreshAria')}
      >
        {isRefreshing ? t('dashboard.refreshing') : t('dashboard.refreshStatus')}
      </Button>
      <Button
        variant={$presence.syncing ? 'outline' : 'primary'}
        size="sm"
        icon={$presence.syncing ? 'pause' : 'play'}
        loading={isToggling}
        disabled={isToggling}
        onclick={toggleSync}
        data-action="sync-toggle"
        aria-label={$presence.syncing ? t('dashboard.pauseSync') : t('dashboard.resumeSync')}
      >
        {$presence.syncing ? t('dashboard.pauseSync') : t('dashboard.resumeSync')}
      </Button>
      <Button
        variant="outline"
        size="sm"
        icon="snooze"
        disabled={isSettingSnooze}
        onclick={() => void startSnooze(30)}
      >
        {t('now.snoozeAction')}
      </Button>
    </div>

    {#if $presence.gated}
      <div class="presence-chip" role="status">{gatedLabel}</div>
    {/if}

    <details class="gate-why" bind:open={gateWhyOpen}>
      <summary>
        {gateWhyOpen ? t('dashboard.gateWhyHide') : t('dashboard.gateWhyShow')}
      </summary>
      {#if gateWhyOpen}
        <div class="gate-why-body">
          {#if $presence.gated}
            {#if gateWhyResult}
              <p class="gate-why-headline">
                {#if gateWhyResult.matched_index !== null && gateWhyResult.matched_index !== undefined}
                  {t('rules.testSummaryRuleMatched', {
                    index: gateWhyResult.matched_index + 1,
                    summary: gateWhyResult.summary,
                  })}
                {:else}
                  {t('rules.testSummaryNoMatch')}
                {/if}
              </p>
              <p class="gate-why-reason">{gatedLabel}</p>
            {:else if gateWhyBusy}
              <p class="hint">{t('rules.testRunning')}</p>
            {:else if gateWhyError}
              <p class="hint error" role="status">{gateWhyError}</p>
            {:else}
              <p class="hint">{t('dashboard.gateWhyEmpty')}</p>
            {/if}
          {:else}
            <p class="hint">{t('dashboard.gateWhyEmpty')}</p>
          {/if}
        </div>
      {/if}
    </details>

    {#if snoozeActive}
      <!-- S9 (issue #677) + #736: the tray snooze, mirrored from the persisted
           config. The chip is no longer the live region — the inner
           `.snooze-status` span owns `role="status"` and is set once on
           entry, while the per-second countdown (`snoozeLabel`) lives in a
           sibling with no live semantics and no `aria-hidden`. AT sees one
           announcement on enter, not one per second. -->
      <div class="snooze-chip">
        <!-- #1120: `tCount` so a one-minute snooze announces the singular
             ("Sync paused for 1 minute") instead of "for 1 minutes". The
             dictionary carries the `_one` / `_other` / `_few` trio (#1154)
             in all eight locales — only Polish selects `few`. -->
        <span class="snooze-status" role="status">
          {tCount('dashboard.snoozeStatusStart', entryAnnouncementMinutes, {
            minutes: entryAnnouncementMinutes
          })}
        </span>
        <span class="snooze-countdown">{snoozeLabel}</span>
        <Button
          class="snooze-resume"
          variant="outline"
          size="sm"
          onclick={resumeSnooze}
          disabled={isResuming}
          loading={isResuming}
        >
          {isResuming ? t('dashboard.snoozeResuming') : t('dashboard.snoozeResume')}
        </Button>
      </div>
    {/if}
    {#if showResumeAnnouncement}
      <!-- #736: the chip itself unmounts when the snooze ends (the existing
           contract — see tests/snooze.test.ts), so the exit announcement
           lives in this small standalone live region. Mounted for a few
           seconds, then dropped, so the polite queue gets exactly one
           "Sync resumed" announcement. -->
      <span class="resume-announcement snooze-status" role="status">{t('dashboard.snoozeStatusEnd')}</span>
    {/if}
    {#if availabilityAnnouncement}
      <div class="availability-chip" role="status">
        {availabilityAnnouncement === 'listening'
          ? t('dashboard.availabilityListening')
          : t('dashboard.availabilityCleared')}
      </div>
    {/if}
  </section>

  <div class="now__layout">
    <div class="now__main">
      {#if hydrating}
        <Card padding="md">
          <p class="now__loading" role="status">{t('common.loading')}</p>
        </Card>
      {:else if setupRequired}
        <Card padding="md">
          <div class="setup-card">
            <EmptyState
              icon="link"
              title={t('dashboard.setupRequired')}
              description={t('dashboard.setupHint')}
            >
              <Button variant="primary" onclick={goToSetup} disabled={goToSetupDisabled}>
                {t('dashboard.continueSetup')}
              </Button>
            </EmptyState>
            {#if goToSetupHint}
              <p class="hint" role="status">{goToSetupHint}</p>
            {/if}
          </div>
        </Card>
      {:else}
        <section class="now__section" aria-labelledby="now-playing-heading">
          <h2 id="now-playing-heading" class="now__section-title">{t('now.nowPlaying')}</h2>
          {#if currentTrack}
            <Card padding="md">
              <div class="track-card">
                {#if currentTrack.album_art_url}
                  <img src={currentTrack.album_art_url} alt="" class="album-art" />
                {:else}
                  <div class="album-art placeholder" aria-hidden="true">
                    <Icon name="music" size={24} />
                  </div>
                {/if}
                <div class="track-info">
                  <div class="track-head">
                    <div class="track-meta">
                      <div class="track-title">{currentTrack.title}</div>
                      <div class="track-artist">{currentTrack.artist}</div>
                      <div class="track-album">{currentTrack.album}</div>
                    </div>
                    <div class="track-state">
                      {#if !isPaused}
                        <span class="playing-indicator">
                          <Badge tone="success" dot pulse>{t('dashboard.playing')}</Badge>
                        </span>
                      {:else}
                        <span class="paused-indicator">
                          <Badge tone="warning" dot>{t('dashboard.paused')}</Badge>
                        </span>
                      {/if}
                      {#if trackSource}
                        <Badge tone="neutral">{t('now.source')} — {trackSource}</Badge>
                      {/if}
                    </div>
                  </div>

                  <!-- Issue #871: the click-to-seek progress bar. Disabled when
                       the active device refuses the seek capability; the click
                       handler is no-op in that case. -->
                  <button
                    type="button"
                    class="progress-bar"
                    class:progress-bar-disabled={!supportsSeeking}
                    disabled={!supportsSeeking}
                    onclick={onProgressBarClick}
                    aria-label={supportsSeeking ? t('dashboard.seekAria') : t('dashboard.seekUnavailableAria')}
                  >
                    <div class="progress-fill" style="width: {progressPercent}%"></div>
                  </button>
                  <div class="progress-time">
                    {#if currentTrack.progress_ms != null}
                      {formatDuration(currentTrack.progress_ms)} / {formatDuration(currentTrack.duration_ms)}
                    {:else}
                      <span class="live-label" aria-label={t('dashboard.liveStreamAria')}>{t('dashboard.live')}</span>
                    {/if}
                  </div>
                  <!-- Issue #871: the volume slider. Gated on
                       supports_volume + actions.setting_volume so a stale-capabilities
                       drag does not POST to Graph. The slider is the documented
                       Spotify range (0..=100); the click handler commits the value
                       after a drag finishes (issue #407-style debouncing — one POST
                       per drag, not per pixel). -->
                  <label class="volume-slider-label">
                    <span class="volume-slider-title">{t('dashboard.volumeLabel')}</span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={sliderVolume ?? currentTrack?.volume_percent ?? 0}
                      disabled={!volumeSliderEnabled}
                      oninput={(e) => { sliderVolume = Number((e.currentTarget as HTMLInputElement).value); }}
                      onchange={(e) => { void commitVolume(Number((e.currentTarget as HTMLInputElement).value)); }}
                      aria-label={t('dashboard.volumeAria')}
                    />
                    <span class="volume-slider-value">{sliderVolume ?? currentTrack?.volume_percent ?? 0}%</span>
                  </label>
                </div>
              </div>
            </Card>
          {:else}
            <Card padding="md">
              <div class="not-playing">
                <div class="not-playing-icon" aria-hidden="true">
                  <Icon name="music" size={24} />
                </div>
                <h3>{t('dashboard.nothingPlaying')}</h3>
                <p>{t('dashboard.nothingPlayingHint')}</p>
              </div>
            </Card>
          {/if}
        </section>

        <section class="now__section" aria-labelledby="quick-actions-heading">
          <h2 id="quick-actions-heading" class="now__section-title">{t('now.quickActions')}</h2>
          <Card padding="md">
            <div class="quick-actions">
              <div class="quick-group">
                <span class="quick-label">{t('dashboard.manualStatusTitle')}</span>
                <div class="manual-status-summary">
                  {#if manualStatus}
                    <p class="manual-status-active" role="status">
                      {t('dashboard.manualStatusActive', { expiry: manualStatusExpiryLabel })}
                    </p>
                  {/if}
                  <Button variant="outline" size="sm" icon="edit" onclick={() => (manualSheetOpen = true)}>
                    {t('now.manualStatusOpen')}
                  </Button>
                </div>
              </div>

              <div class="quick-group">
                <span class="quick-label">{t('now.snooze')}</span>
                <div class="snooze-presets">
                  <Button variant="outline" size="sm" disabled={isSettingSnooze} onclick={() => void startSnooze(15)}>
                    {t('now.snooze15')}
                  </Button>
                  <Button variant="outline" size="sm" disabled={isSettingSnooze} onclick={() => void startSnooze(30)}>
                    {t('now.snooze30')}
                  </Button>
                  <Button variant="outline" size="sm" disabled={isSettingSnooze} onclick={() => void startSnooze(60)}>
                    {t('now.snooze60')}
                  </Button>
                </div>
              </div>

              {#if profileNames.length > 0}
                <div class="quick-group quick-group--profile">
                  <Select
                    label={t('now.profileLabel')}
                    options={profileOptions}
                    value={activeProfileName}
                    disabled={isSwitchingProfile}
                    onchange={(value) => void switchProfile(value)}
                  />
                </div>
              {/if}
            </div>
          </Card>
        </section>
      {/if}
    </div>

    <aside class="now__aside">
      <section class="now__section" aria-labelledby="today-heading">
        <div class="now__section-head">
          <h2 id="today-heading" class="now__section-title">{t('now.today')}</h2>
          <Button variant="ghost" size="sm" onclick={goHistory}>{t('now.viewHistory')}</Button>
        </div>
        <Card padding="md">
          {#if sortedActivity.length === 0}
            <EmptyState
              small
              icon="history"
              title={t('dashboard.activityTitle')}
              description={t('dashboard.activityEmpty')}
            />
          {:else}
            <ul class="activity-list today-feed">
              {#each todayFeed as entry (entry.at + entry.kind)}
                <li class="activity-row today-feed__row">
                  <div class="today-feed__head">
                    <Badge tone={kindTone(entry.kind)}>
                      <span data-kind={entry.kind}>{t(kindKey(entry.kind))}</span>
                    </Badge>
                    <time class="activity-time" datetime={entry.at}>{formatActivityTimestamp(entry.at)}</time>
                  </div>
                  {#if entry.posted_status}
                    <p class="today-feed__detail">{entry.posted_status}</p>
                  {/if}
                  {#if entry.kind === 'presence-gated' && entry.gate_reason?.trim()}
                    <p class="today-feed__detail">{t(gateReasonKey(entry.gate_reason))}</p>
                  {/if}
                  {#if entry.track_fingerprint}
                    <p class="activity-track">
                      {entry.track_fingerprint.title} — {entry.track_fingerprint.artist}
                    </p>
                  {/if}
                  {#if entry.note?.trim() && !(entry.kind in KIND_KEYS)}
                    <p class="today-feed__detail">{entry.note}</p>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        </Card>
      </section>

      {#if showHistoryOffPrompt}
        <section class="now__section" aria-labelledby="history-off-heading">
          <Card padding="md">
            <div class="history-off">
              <h2 id="history-off-heading" class="now__section-title">{t('now.historyOffTitle')}</h2>
              <p>{t('now.historyOffBody')}</p>
              <Button variant="outline" size="sm" onclick={openHistorySettings}>
                {t('now.historyOffAction')}
              </Button>
            </div>
          </Card>
        </section>
      {/if}

      <section class="now__section" aria-labelledby="health-heading">
        <h2 id="health-heading" class="now__section-title">{t('now.health')}</h2>
        <Card padding="md">
          <div class="health" data-health>
            <div class="health__row" data-health-provider="spotify">
              <span class="health__label">
                <Icon name="spotify" size={14} />
                {spotifyConnected || !spotifyExpected ? 'Spotify' : t('dashboard.spotifyOff')}
              </span>
              <Badge
                tone={spotifyConnected
                  ? 'success'
                  : spotifyRequired
                    ? 'danger'
                    : spotifyExpected
                      ? 'warning'
                      : 'neutral'}
                dot={spotifyConnected || spotifyExpected}
              >
                {spotifyConnected
                  ? t('common.connected')
                  : spotifyExpected
                    ? t('common.notConnected')
                    : t('onboarding.sourceSpotifyOptional')}
              </Badge>
            </div>
            <div class="health__row" data-health-provider="teams">
              <span class="health__label">
                <Icon name="teams" size={14} />
                {teamsConnected ? 'Teams' : t('dashboard.teamsOff')}
              </span>
              <Badge tone={teamsConnected ? 'success' : 'danger'} dot>
                {teamsConnected ? t('common.connected') : t('common.notConnected')}
              </Badge>
            </div>
            <div class="health__row" data-health-sync>
              <span class="health__label">
                <Icon name="now" size={14} />
                {t('now.syncLabel')}
              </span>
              <Badge tone={healthSyncTone} dot pulse={$presence.syncing && healthSyncTone === 'success'}>
                {healthSyncLabel}
              </Badge>
            </div>
            {#if setupRequired}
              <div class="health__action">
                <span>{t('now.actionNeeded')}</span>
                <Button variant="outline" size="sm" onclick={goToSetup} disabled={goToSetupDisabled}>
                  {t('dashboard.continueSetup')}
                </Button>
              </div>
            {/if}
            {#if $presence.authPersistWarning}
              <div class="health__warning" role="alert">
                <p>{t('settings.authPersistWarning', { provider: authPersistProviderLabel })}</p>
                <div class="health__warning-actions">
                  <Button variant="outline" size="sm" onclick={reconnectFromWarning}>
                    {t('common.reconnect')}
                  </Button>
                  <Button variant="ghost" size="sm" onclick={clearAuthPersistWarning}>
                    {t('common.dismiss')}
                  </Button>
                </div>
              </div>
            {/if}
            {#if healthIssue}
              <p class="health__issue" data-tone={healthIssueTone} role="status">{healthIssue}</p>
            {/if}
          </div>
        </Card>
      </section>
    </aside>
  </div>

  <Sheet
    bind:open={manualSheetOpen}
    title={t('dashboard.manualStatusTitle')}
    closeLabel={t('common.dismiss')}
    side="right"
  >
    <div class="manual-status manual-status-sheet">
      {#if manualStatus}
        <p class="manual-status-active" role="status">
          {t('dashboard.manualStatusActive', { expiry: manualStatusExpiryLabel })}
        </p>
      {/if}
      <Field label={t('now.manualStatusMessageLabel')} id="manual-status-input">
        <input
          id="manual-status-input"
          type="text"
          class="manual-status-input"
          placeholder={t('dashboard.manualStatusPlaceholder')}
          maxlength={128}
          bind:value={composerDraft}
          disabled={isSubmittingManualStatus}
        />
      </Field>
      <Select
        label={t('dashboard.manualStatusExpiryLabel')}
        options={expiryOptions}
        value={String(composerExpiryMinutes)}
        disabled={isSubmittingManualStatus}
        onchange={(value) => { composerExpiryMinutes = Number(value); }}
      />
      {#if manualStatusError}
        <p class="manual-status-error" role="alert">{manualStatusError}</p>
      {/if}
      {#if recentManualStatuses.length > 0}
        <div class="manual-status-recent">
          <h3>{t('dashboard.manualStatusRecentTitle')}</h3>
          <ul>
            {#each recentManualStatuses.slice(0, 5) as entry (entry.message + entry.used_at)}
              <li>
                <button
                  type="button"
                  class="recent-pick"
                  onclick={() => pickRecentStatus(entry.message)}
                >{entry.message}</button>
              </li>
            {/each}
          </ul>
        </div>
      {:else}
        <p class="hint">{t('dashboard.manualStatusRecentEmpty')}</p>
      {/if}
    </div>
    {#snippet footer()}
      {#if manualStatus}
        <Button
          variant="destructive"
          size="sm"
          onclick={clearManualStatus}
          disabled={isSubmittingManualStatus}
        >
          {t('dashboard.manualStatusClear')}
        </Button>
      {/if}
      <Button
        variant="primary"
        size="sm"
        onclick={submitManualStatus}
        disabled={isSubmittingManualStatus || composerDraft.trim().length === 0}
        loading={isSubmittingManualStatus}
      >
        {t('dashboard.manualStatusSet')}
      </Button>
    {/snippet}
  </Sheet>
</main>

<style>
  .dashboard {
    flex: 1;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    padding: var(--sp-5);
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    background: var(--bg-base);
    color: var(--fg);
  }
  .now__header {
    display: flex;
    /* V6-15: the source chip sits opposite the heading and drops below it at
       the narrow layout instead of forcing a horizontal scroll. */
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-2) var(--sp-3);
    min-width: 0;
  }
  .now__heading {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .now__heading h1 {
    margin: 0;
    font-size: var(--fs-2xl);
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--fg);
  }
  .now__subtitle {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .warning-banner {
    background: var(--warning-soft);
    color: var(--warning);
    padding: var(--sp-3) var(--sp-4);
    text-align: center;
    font-size: var(--fs-sm);
    font-weight: 600;
    border: 1px solid var(--warning);
    border-radius: var(--r-md);
  }
  .error-banner {
    background: var(--danger-soft);
    color: var(--danger);
    padding: var(--sp-3) var(--sp-4);
    text-align: center;
    font-size: var(--fs-sm);
    font-weight: 600;
    border: 1px solid var(--danger);
    border-radius: var(--r-md);
  }
  .now__hero {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
  }
  .now__hero-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
  }
  .presence-chip,
  .availability-chip {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: var(--sp-2) var(--sp-3);
    font-size: var(--fs-sm);
    color: var(--fg);
  }
  .presence-chip {
    border-color: var(--warning);
    color: var(--warning);
    background: var(--warning-soft);
  }
  .gate-why {
    align-self: flex-start;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: var(--sp-2) var(--sp-3);
    font-size: var(--fs-sm);
    color: var(--fg);
    max-width: 36rem;
  }
  .gate-why summary {
    cursor: pointer;
    font-weight: 600;
  }
  .gate-why-body {
    padding-top: var(--sp-2);
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .gate-why-headline {
    margin: 0;
    font-weight: 600;
  }
  .gate-why-reason {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
  }
  .snooze-chip,
  .resume-announcement {
    align-self: flex-start;
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-3);
    background: var(--bg-elevated);
    border: 1px solid var(--accent);
    border-radius: var(--r-md);
    padding: var(--sp-2) var(--sp-3);
    font-size: var(--fs-sm);
    color: var(--fg);
  }
  .snooze-countdown {
    font-variant-numeric: tabular-nums;
    color: var(--fg-muted);
  }
  .now__layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--sp-4);
    align-items: start;
    min-width: 0;
  }
  .now__main,
  .now__aside {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
  }
  .now__section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    min-width: 0;
  }
  .now__section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    min-width: 0;
  }
  .now__section-title {
    margin: 0;
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--fg-muted);
  }
  .now__loading {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .setup-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-2);
    text-align: center;
  }
  .setup-card .hint {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-sm);
  }
  .track-card {
    display: grid;
    grid-template-columns: var(--art-lg) minmax(0, 1fr);
    gap: var(--sp-4);
    align-items: flex-start;
  }
  .album-art {
    width: var(--art-lg);
    height: var(--art-lg);
    border-radius: var(--r-md);
    object-fit: cover;
    background: var(--bg-elevated);
  }
  .album-art.placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--fg-subtle);
    border: 1px solid var(--border);
  }
  .track-info {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .track-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    min-width: 0;
  }
  .track-meta {
    min-width: 0;
  }
  .track-title {
    font-size: var(--fs-lg);
    font-weight: 600;
    margin-bottom: 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .track-artist {
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .track-album {
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    margin-top: 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .track-state {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--sp-1);
    flex-shrink: 0;
  }
  .playing-indicator,
  .paused-indicator {
    display: inline-flex;
    align-items: center;
  }
  .progress-bar {
    display: block;
    width: 100%;
    height: 4px;
    padding: 0;
    border: 0;
    border-radius: var(--r-pill);
    background: var(--bg-elevated);
    overflow: hidden;
    cursor: pointer;
  }
  .progress-bar:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .progress-fill {
    height: 100%;
    background: linear-gradient(90deg, var(--accent), var(--accent-hover));
    border-radius: var(--r-pill);
    transition: width var(--dur-slow) linear;
  }
  .progress-time {
    font-size: var(--fs-xs);
    color: var(--fg-subtle);
    font-variant-numeric: tabular-nums;
  }
  .live-label {
    color: var(--accent-text);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .volume-slider-label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--sp-2);
    width: 100%;
    max-width: 360px;
  }
  .volume-slider-title {
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    white-space: nowrap;
  }
  .volume-slider-label input {
    width: 100%;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
  }
  .volume-slider-value {
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    min-width: 3ch;
    text-align: right;
  }
  .not-playing {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-5) var(--sp-3);
    text-align: center;
  }
  .not-playing-icon {
    width: var(--art-lg);
    height: var(--art-lg);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--bg-elevated);
    border-radius: var(--r-lg);
    color: var(--fg-subtle);
  }
  .not-playing h3 {
    margin: 0;
    font-size: var(--fs-lg);
  }
  .not-playing p {
    margin: 0;
    max-width: 42ch;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .quick-actions {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
  }
  .quick-group {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    min-width: 0;
  }
  .quick-label {
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .manual-status-summary {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-3);
    min-width: 0;
  }
  .manual-status-active {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .snooze-presets {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .quick-group--profile {
    max-width: 320px;
  }
  .activity-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .today-feed__row {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--border);
    min-width: 0;
  }
  .today-feed__row:last-child {
    border-bottom: none;
  }
  .today-feed__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
    min-width: 0;
  }
  .activity-time {
    color: var(--fg-subtle);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .today-feed__detail {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .activity-track {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .history-off {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-2);
  }
  .history-off p {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .health {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
  }
  .health__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
    min-width: 0;
  }
  .health__label {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 500;
  }
  .health__action {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
    padding-top: var(--sp-2);
    border-top: 1px solid var(--border);
    color: var(--warning);
    font-size: var(--fs-sm);
    font-weight: 600;
  }
  .health__warning {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-2) var(--sp-3);
    background: var(--warning-soft);
    border: 1px solid var(--warning);
    border-radius: var(--r-md);
    color: var(--warning);
    font-size: var(--fs-sm);
  }
  .health__warning p {
    margin: 0;
    color: inherit;
  }
  .health__warning-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .health__issue {
    margin: 0;
    padding-top: var(--sp-2);
    border-top: 1px solid var(--border);
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .health__issue[data-tone='danger'] {
    color: var(--danger);
  }
  .health__issue[data-tone='warning'] {
    color: var(--warning);
  }
  .manual-status-sheet {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
  .manual-status-sheet h3 {
    margin: 0 0 var(--sp-2);
    font-size: var(--fs-sm);
    color: var(--fg-muted);
  }
  .manual-status-input {
    width: 100%;
  }
  .manual-status-error {
    margin: 0;
    color: var(--danger);
    font-size: var(--fs-sm);
  }
  .manual-status-recent ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
  }
  .recent-pick {
    width: 100%;
    padding: var(--sp-2) var(--sp-3);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    background: var(--bg-elevated);
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }
  .recent-pick:hover {
    border-color: var(--border-strong);
    background: var(--bg-surface);
  }
  .manual-status-sheet .hint {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
  }
  @media (prefers-reduced-motion: reduce) {
    .progress-fill {
      transition: none;
    }
  }
  @media (min-width: 880px) {
    .now__layout {
      grid-template-columns: minmax(0, 1fr) 250px;
    }
  }
  @media (max-width: 560px) {
    .dashboard {
      padding: var(--sp-3);
    }
    .track-card {
      grid-template-columns: minmax(0, 1fr);
    }
    .track-head {
      flex-direction: column;
      align-items: stretch;
    }
    .track-meta {
      width: 100%;
    }
    .track-state {
      align-items: flex-start;
    }
  }
</style>
