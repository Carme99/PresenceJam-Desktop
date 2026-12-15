import type { TKey } from '#lib/i18n';

/**
 * Map a backend gate-reason token to plain user-facing copy. The Rust side
 * emits both the historical constants (`out-of-office`) and presence sample
 * strings (`busy`, `in a call`); unknown values fall back to the generic
 * paused label so a raw token never reaches the UI.
 */
const GATE_REASON_KEYS: Record<string, TKey> = {
  'quiet-hours': 'history.gateReason.quietHours',
  'track-rule': 'history.gateReason.trackRule',
  'manual-status': 'history.gateReason.manualStatus',
  'out-of-office': 'history.gateReason.outOfOffice',
  'out of office': 'history.gateReason.outOfOffice',
  presenting: 'history.gateReason.presenting',
  'quiet-time': 'history.gateReason.quietTime',
  idle: 'history.gateReason.idle',
  busy: 'history.gateReason.busyOrCall',
  'in a call': 'history.gateReason.busyOrCall',
  calendar: 'history.gateReason.calendar',
  'in a meeting': 'history.gateReason.inAMeeting',
  'do not disturb': 'history.gateReason.doNotDisturb',
  focusing: 'history.gateReason.focusing',
  snooze: 'history.gateReason.snooze'
};

export function gateReasonKey(reason: string): TKey {
  return GATE_REASON_KEYS[reason.trim().toLowerCase()] ?? 'history.gateReason.other';
}
