import type { TKey } from '#lib/i18n';
import type { TeamsFailureCode } from '#lib/stores/authFlow.svelte';

export interface TeamsFailureCopy {
  title: TKey;
  body: TKey;
}

/**
 * Stable failure code → localised copy. The backend classifies; the UI only
 * maps the code. `Record<TeamsFailureCode, …>` makes a new Rust code fail
 * `npm run check` until every locale gets copy for it.
 */
export const TEAMS_FAILURE_COPY: Record<TeamsFailureCode, TeamsFailureCopy> = {
  device_code_flow_disabled: {
    title: 'teams.failure.device_code_flow_disabled.title',
    body: 'teams.failure.device_code_flow_disabled.body'
  },
  admin_consent_required: {
    title: 'teams.failure.admin_consent_required.title',
    body: 'teams.failure.admin_consent_required.body'
  },
  conditional_access_required: {
    title: 'teams.failure.conditional_access_required.title',
    body: 'teams.failure.conditional_access_required.body'
  },
  code_expired: {
    title: 'teams.failure.code_expired.title',
    body: 'teams.failure.code_expired.body'
  },
  code_declined: {
    title: 'teams.failure.code_declined.title',
    body: 'teams.failure.code_declined.body'
  },
  network_error: {
    title: 'teams.failure.network_error.title',
    body: 'teams.failure.network_error.body'
  },
  refresh_token_invalid: {
    title: 'teams.failure.refresh_token_invalid.title',
    body: 'teams.failure.refresh_token_invalid.body'
  },
  session_expired: {
    title: 'teams.failure.session_expired.title',
    body: 'teams.failure.session_expired.body'
  },
  missing_teams_scope: {
    title: 'teams.failure.missing_teams_scope.title',
    body: 'teams.failure.missing_teams_scope.body'
  },
  permission_or_licence: {
    title: 'teams.failure.permission_or_licence.title',
    body: 'teams.failure.permission_or_licence.body'
  },
  unknown: {
    title: 'teams.failure.unknown.title',
    body: 'teams.failure.unknown.body'
  }
};

/** Codes whose remedy is an administrator, not another sign-in attempt. */
export const TEAMS_ADMIN_FAILURE_CODES: ReadonlySet<TeamsFailureCode> = new Set([
  'device_code_flow_disabled',
  'admin_consent_required',
  'permission_or_licence'
]);
