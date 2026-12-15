<script lang="ts">
  import { t } from '#lib/i18n';
  import { authFlow, teamsPollMutex } from '#lib/stores/authFlow.svelte';
  import { presence, clearAuthPersistWarning } from '#lib/stores/presence';
  import { pickReconnectProvider } from '#lib/utils/routeReconnect';
  import { Badge, Banner, Button, Card } from '#lib/ui';
  import DeviceCodeBox from '../DeviceCodeBox.svelte';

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

  /**
   * #932 (rework): the auth-persist banner's reconnect action, label and
   * "in flight" disabled state all route off the `provider` discriminator.
   * An unknown value falls back to the Spotify reconnect (the Spotify banner
   * is the newer of the two, #932 B1) so a future backend payload cannot
   * crash the banner. The pure decision lives in `routeReconnect.ts` so a
   * Vitest spec can exercise it without the component harness.
   */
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
</script>

<Card title={t('settings.sectionTeams')} description={t('settings.teamsRequiredHint')}>
  {#snippet actions()}
    <Badge tone="neutral">{t('settings.connectionRequired')}</Badge>
    <Badge tone={waiting ? 'warning' : teamsConnected ? 'success' : 'danger'} dot>
      {#if waiting}{t('common.reconnecting')}{:else if teamsConnected}{t('common.connected')}{:else}{t('common.notConnected')}{/if}
    </Badge>
  {/snippet}
  <div class="teams-body">
    <div class="connection-row">
      {#if teamsConnected && !waiting}
        <Button variant="outline" onclick={onReconnect} disabled={waiting}>{t('reconnect.reconnectTeams')}</Button>
      {:else if waiting}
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
        <Button variant="outline" onclick={onReconnect}>{t('reconnect.reconnectTeams')}</Button>
      {/if}
    </div>
    <!-- #816: the failure belongs to the card, not to the waiting branch.
         `setTeamsPhase('error', …)` is what clears the waiting flag, so a
         block nested inside that branch unmounted the moment the error
         arrived and the card fell back to a green Connected badge with the
         same button and no reason shown. `reconnectTeams` calls
         `resetTeamsAuthFlow()` on entry, so the next attempt clears it. -->
    {#if authFlow.teams.error}
      <p class="error-message" role="alert">{authFlow.teams.error}</p>
    {/if}
    {#if scopesMissing}
      <Banner tone="warning">
        <p class="banner-text">{t('settings.presenceScopeBanner')}</p>
        <Button variant="ghost" size="sm" onclick={onReconnect} disabled={waiting}>
          {t('common.reconnect')}
        </Button>
      </Banner>
    {/if}
    {#if $presence.authPersistWarning}
      <!-- Issue #932: the banner is now provider-aware. Both Teams
           (#562) and Spotify (#932) sign-in flows feed this banner with
           a `provider` discriminator; the copy and the reconnect action
           follow. #693: dismissible as well as retryable — the cause can be one
           the user cannot fix in-session (a permanently locked keychain,
           a read-only disk), and a banner that only clears after a
           *successful* reconnect would be undismissable there. -->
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
  .banner-text {
    margin: 0 0 var(--sp-2);
  }
</style>
