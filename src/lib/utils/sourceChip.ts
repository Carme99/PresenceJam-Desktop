/**
 * V6-15 — the Now page's source chip, derived purely from the real
 * `get_source_health` payload.
 *
 * The chip answers one question: **which concrete source is answering right
 * now, and is it healthy?** It must never claim a capability that does not
 * exist, so every state below comes from a field the backend actually sent:
 *
 * - `configured_source` is the user's `playback.source` (`auto` / `spotify` /
 *   `system`).
 * - `system.state` + `system.source_id` are the bounded live probe over the OS
 *   media-session source (`smtc` on Windows, `mpris` on Linux, absent on
 *   macOS).
 * - `spotify.state` is the local-only Spotify configuration state — the chip
 *   says "not configured", never "offline", because the probe makes no network
 *   call.
 * - `system.player_count` / `system.selected` are the V6-15 session facts.
 *
 * `auto` follows the documented read order of the poll loop: the OS source
 * first, Spotify as the fallback — so a ready system session is shown as the
 * answering source, and a "no session" probe falls through to Spotify's state
 * (with the system detail kept in the tooltip so the fallback is visible).
 *
 * Pure: no `invoke`, no stores, no i18n lookups (it returns `TKey`s so the copy
 * lives in the eight dictionaries and the tests can assert on keys).
 */
import type { SourceHealthReport, SourceHealthState } from '#lib/types';
import type { TKey } from '#lib/i18n';

export type SourceChipTone = 'neutral' | 'success' | 'warning' | 'danger';

/**
 * `checking` is the in-flight first read; `unknown` is "no usable report"
 * (the command failed or returned nothing). Both are truthful non-answers and
 * deliberately distinct from `error`, which means the probe itself reported a
 * failure.
 */
export type SourceChipState =
  | 'checking'
  | 'unknown'
  | 'ready'
  | 'noSession'
  | 'unsupported'
  | 'notConfigured'
  | 'error';

/** Fetch lifecycle as the component sees it. */
export type SourceChipPhase = 'checking' | 'ok' | 'failed';

export interface SourceChipView {
  state: SourceChipState;
  /** Concrete source name shown on the chip. */
  labelKey: TKey;
  /** Health state shown beside the label (and in the tooltip). */
  stateKey: TKey;
  tone: SourceChipTone;
  /** Bounded, backend-supplied detail. Empty when there is none. */
  detail: string;
  /** `null` when the probe did not enumerate anything. */
  playerCount: number | null;
}

const STATE_COPY: Record<
  SourceHealthState,
  { state: SourceChipState; key: TKey; tone: SourceChipTone }
> = {
  ready: { state: 'ready', key: 'sources.stateReady', tone: 'success' },
  no_session: { state: 'noSession', key: 'sources.stateNoSession', tone: 'warning' },
  unsupported: { state: 'unsupported', key: 'sources.stateUnsupported', tone: 'neutral' },
  not_configured: { state: 'notConfigured', key: 'sources.stateNotConfigured', tone: 'warning' },
  error: { state: 'error', key: 'sources.stateError', tone: 'danger' }
};

/**
 * The concrete name of this platform's OS media-session source. `source_id` is
 * `null` when the platform has none (macOS), and the chip then says
 * "This computer" with no invented suffix.
 */
export function systemLabelKey(report: SourceHealthReport): TKey {
  const id = report.system.source_id;
  if (id === 'smtc') return 'sources.systemWindows';
  if (id === 'mpris') return 'sources.systemMpris';
  return 'sources.system';
}

function fromState(state: SourceHealthState): { state: SourceChipState; key: TKey; tone: SourceChipTone } {
  return STATE_COPY[state] ?? STATE_COPY.error;
}

/**
 * Derive the chip from the report. `report` is `null` before the first answer;
 * `phase` says whether that is still in flight or failed.
 */
export function deriveSourceChip(
  report: SourceHealthReport | null | undefined,
  phase: SourceChipPhase
): SourceChipView {
  if (phase === 'checking') {
    return {
      state: 'checking',
      labelKey: 'sources.label',
      stateKey: 'sources.stateChecking',
      tone: 'neutral',
      detail: '',
      playerCount: null
    };
  }
  if (phase === 'failed' || !report) {
    return {
      state: 'unknown',
      labelKey: 'sources.label',
      stateKey: 'sources.stateUnknown',
      tone: 'neutral',
      detail: '',
      playerCount: null
    };
  }

  const system = report.system;
  const playerCount = system.player_count ?? null;

  if (report.configured_source === 'spotify') {
    const mapped = fromState(report.spotify.state);
    return {
      state: mapped.state,
      labelKey: 'sources.spotify',
      stateKey: mapped.key,
      tone: mapped.tone,
      detail: report.spotify.detail ?? '',
      playerCount: null
    };
  }

  if (report.configured_source === 'system') {
    // A platform without an OS source is `unsupported`, not "no session" —
    // and the label drops the platform suffix it cannot honestly claim.
    if (!report.system_source_supported) {
      return {
        state: 'unsupported',
        labelKey: 'sources.system',
        stateKey: 'sources.stateUnsupported',
        tone: 'neutral',
        detail: system.detail ?? '',
        playerCount: null
      };
    }
    const mapped = fromState(system.state);
    return {
      state: mapped.state,
      labelKey: systemLabelKey(report),
      stateKey: mapped.key,
      tone: mapped.tone,
      detail: system.detail ?? '',
      playerCount
    };
  }

  // `auto`: the OS source is consulted first, Spotify is the fallback.
  if (report.system_source_supported && system.state === 'ready') {
    return {
      state: 'ready',
      labelKey: systemLabelKey(report),
      stateKey: 'sources.stateReady',
      tone: 'success',
      detail: system.detail ?? '',
      playerCount
    };
  }
  const mapped = fromState(report.spotify.state);
  return {
    state: mapped.state,
    labelKey: 'sources.spotify',
    stateKey: mapped.key,
    tone: mapped.tone,
    detail: report.spotify.detail ?? '',
    playerCount: null
  };
}

/**
 * The tooltip: state, backend detail and the session count, in that order,
 * with empty parts dropped. Never invents text — a `null` count and an empty
 * detail simply do not appear.
 */
export function chipTooltip(view: SourceChipView, labels: {
  state: string;
  players: string | null;
}): string {
  const parts = [labels.state, view.detail, labels.players].filter(
    (part): part is string => typeof part === 'string' && part.trim() !== ''
  );
  return parts.join(' · ');
}
