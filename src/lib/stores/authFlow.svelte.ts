import { invoke } from '@tauri-apps/api/core';
import { devLog } from '#lib/utils/dev';
import type {
  TeamsConnectionHealth,
  TeamsFailureCode,
  TeamsSessionState
} from '#lib/types';

export type AuthPhase = 'idle' | 'waiting' | 'error' | 'done';

// The Teams failure code, session state and health payload are derived from
// the Rust wire types (ts-rs, materialised by `cargo test --lib`) rather than
// hand-written here: the code enum is the localisation contract and a new
// backend variant must fail `npm run check` instead of silently falling back
// to English. Re-exported from the store so view modules keep one import.
export type {
  TeamsConnectionHealth,
  TeamsFailureCode,
  TeamsSessionState
} from '#lib/types';

export const authFlow = $state({
  spotify: { phase: 'idle' as AuthPhase, error: null as string | null },
  teams: {
    phase: 'idle' as AuthPhase,
    error: null as string | null,
    // Stable classification of the most recent sign-in/refresh failure.
    // The card maps this to localised, actionable copy; the backend message
    // stays the fallback for an unknown code.
    failureCode: null as TeamsFailureCode | null,
    // Truthful connection health, fetched from the backend. Null until the
    // first read; `sessionState` is authoritative for whether Teams may be
    // shown as connected.
    health: null as TeamsConnectionHealth | null,
    // True while the cached health snapshot predates a fresh sign-in's
    // post-success read. The card ignores it for that window; the fresh
    // post-success snapshot clears this so a later dead-session health read
    // is never ignored forever.
    healthStale: false,
    // Device-code flow state, lifted from Onboarding/Settings so the
    // always-mounted layout listener (issue #157) can drive the flow and
    // any view can render the code/verification URI from the store.
    userCode: '',
    verificationUrl: '',
    deviceCode: '',
    interval: 5,
    // Epoch-ms at which the device code stops being valid, derived from
    // the backend's `expires_in` at receipt (issue #429). Null when the
    // flow was started by a caller that did not provide expiry (e.g. the
    // always-mounted layout listener), in which case no countdown renders.
    expiresAt: null as number | null,
  },
});

export function setSpotifyPhase(phase: AuthPhase, error: string | null = null) {
  authFlow.spotify.phase = phase;
  authFlow.spotify.error = error;
}

export function setTeamsPhase(phase: AuthPhase, error: string | null = null) {
  authFlow.teams.phase = phase;
  authFlow.teams.error = error;
  // Any phase other than `error` means the previous failure no longer
  // describes the live flow. Keeping it on `error` lets a generic caller
  // set the message while `refreshTeamsHealth()` supplies the stable code.
  if (phase !== 'error') authFlow.teams.failureCode = null;
  // Waiting on a sign-in: any cached health snapshot is stale until the
  // post-success (or post-failure) read arrives. Error/idle let health apply.
  if (phase === 'waiting') authFlow.teams.healthStale = true;
  else if (phase === 'error' || phase === 'idle') authFlow.teams.healthStale = false;
}

/** Record a stable failure classification (and optionally the message). */
export function setTeamsFailure(
  code: TeamsFailureCode,
  message: string | null = null
) {
  authFlow.teams.phase = 'error';
  authFlow.teams.healthStale = false;
  authFlow.teams.failureCode = code;
  if (message !== null) authFlow.teams.error = message;
}

/** Clear the failure classification without touching the phase. */
export function clearTeamsFailure() {
  authFlow.teams.failureCode = null;
}

/** Apply a health snapshot, marking the session unhealthy truthfully. */
export function applyTeamsHealth(health: TeamsConnectionHealth | null) {
  if (
    !health ||
    typeof health !== 'object' ||
    typeof (health as { sessionState?: unknown }).sessionState !== 'string'
  ) {
    return;
  }
  authFlow.teams.health = health;
  // Reconnect guidance must not come back from a stale health snapshot while
  // a fresh sign-in is running or its post-success refresh is still pending
  // (`healthStale`). Once that fresh snapshot lands it clears the flag and
  // may update the failure code again, so a later dead-session read is
  // honoured instead of being ignored forever.
  if (authFlow.teams.phase === 'waiting' || authFlow.teams.healthStale) return;
  if (
    health.lastFailureCode &&
    (health.sessionState === 'reauth_required' ||
      health.sessionState === 'action_required')
  ) {
    authFlow.teams.failureCode = health.lastFailureCode;
  } else if (health.sessionState === 'connected') {
    authFlow.teams.failureCode = null;
  }
}

/**
 * Read truthful connection health from the backend. Deliberately tolerant:
 * a missing/failed command (older backend, mocked test IPC) leaves the last
 * known health in place rather than throwing inside a poll's error path.
 */
export async function refreshTeamsHealth(): Promise<TeamsConnectionHealth | null> {
  try {
    const health = await invoke<TeamsConnectionHealth>(
      'get_teams_connection_health'
    );
    applyTeamsHealth(health ?? null);
    return health ?? null;
  } catch (e) {
    devLog('[AUTH_FLOW] get_teams_connection_health failed (non-fatal):', e);
    return null;
  }
}

export interface TeamsDeviceCodeState {
  userCode: string;
  verificationUrl: string;
  deviceCode: string;
  interval: number;
  // Optional so older call sites (e.g. +layout.svelte) keep compiling;
  // callers with the DeviceCodeResponse pass
  // `expiresAtFromResponse(response)`. Issue #429.
  expiresAt?: number | null;
}

/**
 * Derive the epoch-ms expiry for `setTeamsDeviceCode` from a device-code
 * response's `expires_in` (seconds). The parameter is structural (not the
 * generated `DeviceCodeResponse` type) so call sites compile whether or
 * not codegen has run. Returns null when the backend omitted expiry.
 */
export function expiresAtFromResponse(response: { expires_in?: number | null }): number | null {
  return typeof response.expires_in === 'number' ? Date.now() + response.expires_in * 1000 : null;
}

/** Format a remaining-time span as `m:ss` for the expiry countdown. */
export function formatCountdownMs(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Store the DeviceCodeResponse from `start_teams_auth_device_code`. */
export function setTeamsDeviceCode(state: TeamsDeviceCodeState) {
  authFlow.teams.userCode = state.userCode;
  authFlow.teams.verificationUrl = state.verificationUrl;
  authFlow.teams.deviceCode = state.deviceCode;
  authFlow.teams.interval = state.interval;
  authFlow.teams.expiresAt = state.expiresAt ?? null;
}

export function resetAuthFlow() {
  resetSpotifyAuthFlow();
  resetTeamsAuthFlow();
}

/** Clear only the Spotify flow; never touches Teams state. */
export function resetSpotifyAuthFlow() {
  authFlow.spotify.phase = 'idle';
  authFlow.spotify.error = null;
}

/** Clear only the Teams flow; never touches Spotify state. */
export function resetTeamsAuthFlow() {
  // Issue #933: captured before the code is cleared, so the backend cancel can
  // name the abandoned flow instead of clearing whatever is current by the time
  // the (fire-and-forget) invoke lands.
  const abandoned = authFlow.teams.deviceCode;
  authFlow.teams.phase = 'idle';
  authFlow.teams.error = null;
  authFlow.teams.failureCode = null;
  authFlow.teams.healthStale = false;
  // Drop the previous session's health snapshot too: the card must not keep
  // rendering a dead-session/reauth state while a fresh sign-in is starting.
  // The next health read (mount, failure, or the successful poll below)
  // repopulates it.
  authFlow.teams.health = null;
  authFlow.teams.userCode = '';
  authFlow.teams.verificationUrl = '';
  authFlow.teams.deviceCode = '';
  authFlow.teams.interval = 5;
  authFlow.teams.expiresAt = null;

  // Issue #933: whoever resets the flow is leaving whatever poll was running.
  // A restarted sign-in must not be skipped because that invoke is still in
  // flight (the holder count below keeps its eventual release harmless), and
  // the backend must stop treating the abandoned device code as the current
  // flow, so its result can never be committed.
  teamsPollMutex.inFlight = false;
  cancelTeamsPollOnBackend(abandoned);
}

/**
 * Issue #933: tell the backend that the device code it is still polling
 * belongs to a flow the user has left, so its result can never be committed.
 * Fire-and-forget, and deliberately dynamic: this store is imported by
 * plain-node unit tests, where a static Tauri import must not be required. A
 * failure here only means the abandoned poll runs to its own timeout.
 */
function cancelTeamsPollOnBackend(deviceCode: string) {
  if (!deviceCode) return;
  void import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('cancel_teams_auth_poll', { deviceCode }))
    .catch((e) => devLog('[AUTH_FLOW] cancel_teams_auth_poll failed (non-fatal):', e));
}

/** Shared `poll_teams_auth` mutex (issue #396). The device-code poll is a
 * long-blocking invoke issued from four call sites (Onboarding, Settings,
 * Reconnect, +layout); only one may run at a time. Call sites use
 * `tryAcquireTeamsPoll()` + `finally { releaseTeamsPoll(); }`.
 *
 * `holders` counts the polls that still owe a release (issue #933): an
 * abandoned poll can resolve minutes after `resetTeamsAuthFlow()` released the
 * mutex for a restarted sign-in, and its late `releaseTeamsPoll()` must not
 * free the mutex that newer flow is holding. */
export const teamsPollMutex = $state({ inFlight: false, holders: 0 });

/** Acquire the shared poll mutex. Returns false when a poll is already running. */
export function tryAcquireTeamsPoll(): boolean {
  if (teamsPollMutex.inFlight) return false;
  teamsPollMutex.holders += 1;
  teamsPollMutex.inFlight = true;
  return true;
}

/** Release the shared poll mutex. Always call in a `finally` block. */
export function releaseTeamsPoll() {
  teamsPollMutex.holders = Math.max(0, teamsPollMutex.holders - 1);
  teamsPollMutex.inFlight = teamsPollMutex.holders > 0;
}

/**
 * Issue #933: `poll_teams_auth` resolves `Ok` even when the backend *discarded*
 * the tokens it polled, because a newer sign-in superseded that flow (or the
 * flow was cancelled). So a call site may only adopt the sign-in as successful
 * while the store still holds the device code that poll belonged to: capture
 * `authFlow.teams.deviceCode` before the invoke and pass it here afterwards.
 */
export function isCurrentTeamsPoll(deviceCode: string): boolean {
  return deviceCode !== '' && authFlow.teams.deviceCode === deviceCode;
}

/**
 * Issue #410: only `https:` URLs are safe to render as verification-URL
 * anchors. The URL arrives from the backend device-code response; a
 * non-HTTP(S) scheme (e.g. `javascript:`) must render as inert text.
 */
export function isSafeHttpUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Issue #785: the single `poll_teams_auth` call, shared by every view that can
 * start a device-code flow (Onboarding, Settings, Reconnect, +layout). The four
 * copies had already drifted — the layout's was missing the "never poll a dead
 * code" guard the other three added for #429 — so the rule now lives beside the
 * mutex and the phase transitions it drives.
 *
 * Order is the copies' order, deliberately: no device code → bail; a code whose
 * `expiresAt` has passed → bail (the expired box offers a fresh one, #429);
 * mutex held → bail with the dev log; otherwise poll, releasing the mutex in
 * `finally` even when the invoke rejects, which also sets the error phase.
 *
 * @param onDone runs only when a poll actually succeeded — never when it was
 * skipped by the expiry guard or the mutex, and never on a rejected invoke.
 */
export async function pollTeamsAuth(onDone?: () => void): Promise<void> {
  const { deviceCode, interval, expiresAt } = authFlow.teams;
  if (!deviceCode) {
    devLog('[AUTHFLOW] pollTeamsAuth: no device code, skipping');
    return;
  }
  // Read `expiresAt` here rather than a component's derived local, so all four
  // paths share exactly one expiry rule.
  if (expiresAt != null && expiresAt - Date.now() <= 0) {
    devLog('[AUTHFLOW] pollTeamsAuth: code expired, refusing to poll');
    return;
  }
  if (!tryAcquireTeamsPoll()) {
    devLog('[AUTHFLOW] pollTeamsAuth: another poll in flight, skipping');
    return;
  }
  setTeamsPhase('waiting');
  try {
    await invoke('poll_teams_auth', { deviceCode, interval });
    // #933/#978: a poll whose device code has since been replaced (the user asked
    // for a fresh code, or another view started a flow) still resolves Ok —
    // the backend discards the superseded poll's tokens. Adopting that Ok
    // would report a connection the app does not have, so only the code still
    // in the store may claim success. The mutex is released either way.
    if (!isCurrentTeamsPoll(deviceCode)) {
      devLog('[AUTHFLOW] pollTeamsAuth: superseded code, ignoring success');
      return;
    }
    setTeamsPhase('done');
    authFlow.teams.healthStale = true;
    // A successful poll is the proof the old failed session is gone: refresh
    // health before declaring completion so the card leaves its stale failed
    // state without needing a remount or a manual health refresh.
    const fresh = await refreshTeamsHealth();
    // The fresh post-success snapshot is now authoritative: clear the stale
    // guard and re-apply it so the card either shows the healthy state or a
    // freshly-observed dead-session state (never the pre-sign-in snapshot).
    if (authFlow.teams.healthStale && isCurrentTeamsPoll(deviceCode)) {
      authFlow.teams.healthStale = false;
      applyTeamsHealth(fresh);
    }
    onDone?.();
  } catch (e) {
    console.error('[AUTHFLOW] pollTeamsAuth failed:', e);
    setTeamsPhase('error', String(e));
    // Ask the backend for the stable classification and truthful session
    // state, so the UI can explain the failure and never claim connected.
    await refreshTeamsHealth();
  } finally {
    releaseTeamsPoll();
  }
}
