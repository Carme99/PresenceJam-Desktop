<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '#lib/i18n';
  import {
    authFlow,
    teamsPollMutex,
    refreshTeamsHealth,
    type TeamsSessionState
  } from '#lib/stores/authFlow.svelte';
  import { presence, clearAuthPersistWarning } from '#lib/stores/presence';
  import { pickReconnectProvider } from '#lib/utils/routeReconnect';
  import { Badge, Banner, Button, Card } from '#lib/ui';
  import type { TKey } from '#lib/i18n';
  import DeviceCodeBox from '../DeviceCodeBox.svelte';
  import { TEAMS_FAILURE_COPY, TEAMS_ADMIN_FAILURE_CODES } from './teamsFailureCopy';

  interface Props {
    /** Live connection flag (adopted from `get_sync_status` by the parent). */
    teamsConnected: boolean;
    /** Whether the flow is waiting on the device code (`authFlow.teams.phase`). */
    waiting: boolean;
    /** Device-code expiry countdown, in ms (`null` = unknown expiry). */
    remainingMs: number | null;
    /** Whether the device code has expired. */
    codeExpired: boolean;
    /** Presence scopes missing on the stored token (issue #3.0-P1/P2). */
    scopesMissing: boolean;
    /** Reconnect entry point owned by the parent (guards + detached). */
    onReconnect: () => void;
    /** Spotify reconnect: the #932 banner routes by provider discriminator. */
    onReconnectSpotify: () => void;
    /** Whether the Spotify flow is waiting (routes the retry `disabled`). */
    spotifyWaiting: boolean;
    /** Post-success poll owned by the parent (marks connected on success). */
    onCheckNow: () => void;
  }

  let {
    teamsConnected,
    waiting,
    remainingMs,
    codeExpired,
    scopesMissing,
    onReconnect,
    onReconnectSpotify,
    spotifyWaiting,
    onCheckNow
  }: Props = $props();

  /** Read truthful health once on mount, and again whenever the flow fails. */
  onMount(() => {
    void refreshTeamsHealth();
  });

  let failureObserved = $state(false);
  $effect(() => {
    const phase = authFlow.teams.phase;
    if (phase === 'error' && !failureObserved) {
      failureObserved = true;
      void refreshTeamsHealth();
    } else if (phase !== 'error') {
      failureObserved = false;
    }
  });

  const phase = $derived(authFlow.teams.phase);
  const health = $derived(authFlow.teams.health);
  // While a fresh sign-in is waiting or its post-success health read is still
  // pending, an older health snapshot must not resurrect the previous failed
  // session: the flow's own phase (and the post-success health refresh) owns
  // the verdict. `healthStale` clears once that fresh read is applied, so a
  // later dead-session snapshot is never ignored forever.
  const healthStale = $derived(phase === 'waiting' || authFlow.teams.healthStale);

  /**
   * The health snapshot wins over the parent's cached flag for an established
   * session: a token the backend has classified as expired/revoked must never
   * render as Connected. While a fresh sign-in is waiting or done, the stale
   * snapshot is ignored so the card cannot keep showing the old failed state.
   * Without a snapshot (first paint, older backend) fall back to the flag.
   */
  const sessionState: TeamsSessionState | 'unknown' = $derived(
    healthStale
      ? waiting
        ? 'unknown'
        : teamsConnected
          ? 'connected'
          : 'disconnected'
      : health?.sessionState ?? (teamsConnected ? 'connected' : 'disconnected')
  );
  // An explicit flow failure still belongs on the card (e.g. a failed
  // reconnect), but a `lastFailureCode` recorded in a health snapshot for a
  // session health itself calls `connected` is historical (a recovered
  // NetworkError): it stays visible in Connection details, not as "What went
  // wrong" beside a green Connected badge.
  const failureCode = $derived(
    phase === 'waiting'
      ? null
      : authFlow.teams.failureCode ??
        (healthStale || sessionState === 'connected' ? null : health?.lastFailureCode ?? null)
  );
  const failureCopy = $derived(failureCode ? TEAMS_FAILURE_COPY[failureCode] : null);
  const adminFailure = $derived(failureCode ? TEAMS_ADMIN_FAILURE_CODES.has(failureCode) : false);
  const deadSession = $derived(
    sessionState === 'reauth_required' ||
      sessionState === 'action_required' ||
      sessionState === 'expired'
  );
  const needsReconnect = $derived(deadSession || sessionState === 'disconnected');

  const statusLabel: TKey = $derived(
    sessionState === 'connected'
      ? 'teams.connectionConnected'
      : sessionState === 'expired'
        ? 'teams.connectionExpired'
        : sessionState === 'reauth_required'
          ? 'teams.connectionReauth'
          : sessionState === 'action_required'
            ? 'teams.connectionAction'
            : sessionState === 'disconnected'
              ? 'teams.connectionDisconnected'
              : 'common.waiting'
  );
  const statusTone: 'success' | 'warning' | 'danger' | 'neutral' = $derived(
    sessionState === 'connected'
      ? 'success'
      : sessionState === 'action_required' || sessionState === 'reauth_required'
        ? 'danger'
        : sessionState === 'expired'
          ? 'warning'
          : 'neutral'
  );

  function reconnectFor(provider: 'teams' | 'spotify' | string): {
    label: string;
    handler: () => void;
    waiting: boolean;
  } {
    const target = pickReconnectProvider(provider);
    if (target === 'teams') {
      return { label: t('settings.sectionTeams'), handler: onReconnect, waiting };
    }
    return { label: t('settings.sectionSpotify'), handler: onReconnectSpotify, waiting: spotifyWaiting };
  }

  function formatWhen(value: string | null | undefined): string {
    if (!value) return t('teams.diagnostics.never');
    const parsed = Date.parse(value);
    if (Number.isNaN(parsed)) return value;
    return new Date(parsed).toLocaleString();
  }
</script>

<Card title={t('settings.sectionTeams')} description={t('settings.teamsRequiredHint')} headingLevel={2}>
  {#snippet actions()}
    <Badge tone="neutral">{t('settings.connectionRequired')}</Badge>
    <Badge tone={waiting ? 'warning' : statusTone} dot>
      {#if waiting}{t('common.reconnecting')}{:else}{t(statusLabel)}{/if}
    </Badge>
  {/snippet}
  <div class="teams-body">
    <div class="connection-row">
      {#if waiting}
        <!-- #952: the same device-code block Onboarding and Reconnect render
             — accent URL pill, monospace select-all code, one countdown.
             #735: that countdown is deliberately not a live region; the code
             arrives under `aria-live` and the expiry under `role="alert"`. -->
        <DeviceCodeBox
          userCode={authFlow.teams.userCode}
          verificationUrl={authFlow.teams.verificationUrl}
          remainingMs={remainingMs}
          expired={codeExpired}
          busy={teamsPollMutex.inFlight}
          onCheckNow={onCheckNow}
          onNewCode={onReconnect}
        />
      {:else}
        <!-- One action, labelled with the app's existing vocabulary
             (`reconnect.reconnectTeams`, shared with Onboarding and the
             Reconnect view) so the same remedy reads the same everywhere. -->
        <Button
          variant={needsReconnect ? 'primary' : 'outline'}
          onclick={onReconnect}
          disabled={waiting}
        >
          {t('reconnect.reconnectTeams')}
        </Button>
      {/if}
    </div>

    {#if !waiting}
      {#if deadSession}
        <p class="reconnect-hint">{t('teams.reconnectHint')}</p>
      {:else if sessionState === 'disconnected'}
        <p class="reconnect-hint">{t('teams.connectHint')}</p>
      {/if}
    {/if}

    <!-- #816: the failure belongs to the card, not to the waiting branch.
         Classified guidance is localised from the stable code; an
         unclassified/older-backend message remains the fallback. A classified
         failure never renders the raw backend English sentence beside the
         localised copy. -->
    {#if failureCopy && !waiting}
      <section class="failure-guidance" role="alert" aria-labelledby="teams-failure-title">
        <h3 id="teams-failure-title" class="failure-heading">{t('teams.failureHeading')}</h3>
        <p class="failure-title">{t(failureCopy.title)}</p>
        <p class="failure-body">{t(failureCopy.body)}</p>
        {#if adminFailure}
          <p class="failure-admin">{t('teams.failureActionAdmin')}</p>
        {/if}
      </section>
    {:else if authFlow.teams.error && !waiting}
      <section class="failure-guidance" role="alert">
        <p class="failure-body">{authFlow.teams.error}</p>
      </section>
    {/if}

    {#if scopesMissing && !failureCode}
      <Banner tone="warning">
        <p class="banner-text">{t('settings.presenceScopeBanner')}</p>
        <Button variant="ghost" size="sm" onclick={onReconnect} disabled={waiting}>
          {t('common.reconnect')}
        </Button>
      </Banner>
    {/if}

    {#if $presence.authPersistWarning}
      <!-- Issue #932: the banner is provider-aware. #693: dismissible as well
           as retryable — the cause can be one the user cannot fix in-session. -->
      {@const warning = $presence.authPersistWarning}
      {@const reconnect = reconnectFor(warning.provider)}
      <Banner
        tone="warning"
        dismissible
        dismissLabel={t('common.dismiss')}
        onDismiss={clearAuthPersistWarning}
      >
        <p class="banner-text">
          {t('settings.authPersistWarning', { provider: reconnect.label })}
        </p>
        <Button
          variant="ghost"
          size="sm"
          onclick={reconnect.handler}
          disabled={reconnect.waiting}
        >
          {t('common.reconnect')}
        </Button>
      </Banner>
    {/if}

    <details class="teams-details">
      <summary>{t('teams.scope.title')}</summary>
      <div class="details-body">
        <p>{t('teams.scope.intro')}</p>
        <p>{t('teams.scope.asks')}</p>
        <details class="scope-permissions">
          <summary>{t('teams.scope.permissionsTitle')}</summary>
          <p>{t('teams.scope.permissions')}</p>
          <p class="details-muted">{t('teams.scope.introMore')}</p>
        </details>
        <p class="details-muted">{t('teams.scope.notDoing')}</p>
        <p class="details-label">{t('teams.scope.current')}</p>
        {#if health?.grantedScopes?.length}
          <ul class="scope-list" aria-label={t('teams.scope.current')}>
            {#each health.grantedScopes as scope (scope)}
              <li><code>{scope}</code></li>
            {/each}
          </ul>
        {:else}
          <p class="details-muted">{t('teams.scope.none')}</p>
        {/if}
      </div>
    </details>

    <details class="teams-details">
      <summary>{t('teams.diagnostics.title')}</summary>
      <div class="details-body">
        <dl class="health-grid">
          <div><dt>{t('teams.diagnostics.token')}</dt><dd>{health?.tokenPresent ? t('teams.diagnostics.yes') : t('teams.diagnostics.no')}</dd></div>
          <div><dt>{t('teams.diagnostics.expires')}</dt><dd>{health?.expiresAt ? formatWhen(health.expiresAt) : t('teams.diagnostics.never')}</dd></div>
          <div><dt>{t('teams.diagnostics.refreshToken')}</dt><dd>{health?.refreshTokenPresent ? t('teams.diagnostics.yes') : t('teams.diagnostics.no')}</dd></div>
          <div><dt>{t('teams.diagnostics.lastRefresh')}</dt><dd>{health?.lastRefreshOutcome ?? t('teams.diagnostics.never')}</dd></div>
          <div><dt>{t('teams.diagnostics.lastFailure')}</dt><dd>{health?.lastFailureCode ?? t('teams.diagnostics.never')}</dd></div>
        </dl>
        {#if health?.missingRequiredScopes?.length}
          <p class="details-warning">
            {t('teams.diagnostics.missingScopes', { scopes: health.missingRequiredScopes.join(', ') })}
          </p>
        {/if}
        <Button variant="ghost" size="sm" onclick={() => void refreshTeamsHealth()}>
          {t('teams.refreshHealth')}
        </Button>
        <p class="details-muted">{t('teams.diagnostics.copyHint')}</p>
      </div>
    </details>
  </div>
</Card>

<style>
  .teams-body {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
  }
  .connection-row {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    flex-wrap: wrap;
    min-width: 0;
  }
  .reconnect-hint,
  .scope-permissions summary {
    cursor: pointer;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
  }
  .details-muted {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .banner-text {
    margin: 0 0 var(--sp-2);
  }
  .failure-guidance {
    border: 1px solid var(--border-strong);
    border-left: 3px solid var(--danger);
    border-radius: var(--r-md);
    background: var(--bg-elevated);
    padding: var(--sp-3) var(--sp-4);
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    min-width: 0;
  }
  .failure-heading {
    margin: 0;
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: var(--fg-subtle);
    font-weight: 600;
  }
  .failure-title {
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
    color: var(--fg);
  }
  .failure-body {
    margin: 0;
    color: var(--fg-muted);
    line-height: var(--lh-normal);
    overflow-wrap: anywhere;
  }
  .failure-admin {
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--warning);
  }
  .teams-details {
    border-top: 1px solid var(--border);
    padding-top: var(--sp-3);
  }
  .teams-details summary {
    cursor: pointer;
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 600;
  }
  .details-body {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding-top: var(--sp-2);
    min-width: 0;
  }
  .details-body p {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .details-label {
    color: var(--fg-subtle);
    text-transform: uppercase;
    letter-spacing: 0.12em;
    font-size: var(--fs-xs);
  }
  .details-warning {
    color: var(--warning) !important;
  }
  .scope-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .scope-list code {
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    color: var(--fg);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-sm);
    padding: 2px var(--sp-2);
  }
  .health-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: var(--sp-2) var(--sp-4);
    margin: 0;
  }
  .health-grid dt {
    font-size: var(--fs-xs);
    color: var(--fg-subtle);
    text-transform: uppercase;
    letter-spacing: 0.12em;
  }
  .health-grid dd {
    margin: 0;
    font-family: var(--font-mono);
    font-size: var(--fs-sm);
    color: var(--fg);
    overflow-wrap: anywhere;
  }
  @media (max-width: 680px) {
    .failure-guidance {
      padding: var(--sp-3);
    }
    .health-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
