<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, onDestroy, tick } from 'svelte';
  import { currentView } from '#lib/stores/app';
  import { configStore, loadConfig, clientSecretStateOf, redirectUriFor } from '#lib/stores/config';
  import type { DeviceCodeResponse, SyncStatus } from '#lib/types';
  import { authFlow, setSpotifyPhase, setTeamsPhase, setTeamsDeviceCode, expiresAtFromResponse, resetSpotifyAuthFlow, resetTeamsAuthFlow, teamsPollMutex, pollTeamsAuth } from '#lib/stores/authFlow.svelte';
  import { useAuthListeners } from '#lib/utils/useAuthListeners';
  import { devLog } from '#lib/utils/dev';
  import DeviceCodeBox from './DeviceCodeBox.svelte';
  import PageHeader from './PageHeader.svelte';
  import { t } from '#lib/i18n';
  import { shouldAutoStartSpotifyReconnect } from '#lib/utils/reconnect';
  import { Badge, Button, Card } from '#lib/ui';

  let needsSpotify = $state(false);
  let needsTeams = $state(false);
  let keychainUnavailable = $state(false);
  let spotifyConnected = $state(false);
  let teamsReconnectedThisSession = $state(false);

  // One reset flow for both entry points (corrupt-key banner and the
  // disconnect card). Both call the same destructive command, so they share
  // one armed/busy/feedback/error state and one confirm handler; only the
  // intro/success copy differs by source.
  let resetSource = $state<'corrupt' | 'disconnect'>('corrupt');
  let resetArmed = $state(false);
  let resetBusy = $state(false);
  let resetFeedback = $state('');
  let resetError = $state('');
  let corruptResetActions = $state<HTMLDivElement | null>(null);
  let disconnectResetActions = $state<HTMLDivElement | null>(null);

  const CORRUPT_KEY_MARKERS = [
    'encryption key is unusable',
    'AES-GCM authentication'
  ];

  function errorLooksLikeCorruptKey(message: string | null): boolean {
    if (!message) return false;
    return CORRUPT_KEY_MARKERS.some((marker) => message.includes(marker));
  }

  let corruptKeyError = $derived(
    errorLooksLikeCorruptKey(authFlow.spotify.error) || errorLooksLikeCorruptKey(authFlow.teams.error)
  );

  // Re-read the real backend state for both providers: config credentials
  // decide "missing"/keychain, `get_sync_status` decides connected vs
  // disconnected. Used on mount and after any token-storage reset so the
  // badges never keep stale Connected state or claim missing credentials
  // when only the tokens were removed.
  async function refreshConnectionState() {
    await loadConfig();
    if (destroyed) return;
    // V6-13: reconnect is a public-client PKCE flow and needs only the Client
    // ID; a missing/locked legacy client_secret is no longer a blocker. The
    // keychain tri-state is still tracked for the Studio badge, but only a
    // positively missing Client ID is a missing credential.
    const hasClientId = !!$configStore.spotify.client_id
      && $configStore.spotify.client_id.trim() !== '';
    keychainUnavailable = clientSecretStateOf($configStore) === 'unavailable';
    needsSpotify = !hasClientId;
    try {
      const status = await invoke<SyncStatus>('get_sync_status');
      if (destroyed) return;
      needsTeams = !status.teams_connected;
      spotifyConnected = status.spotify_connected;
    } catch {
      if (destroyed) return;
      needsTeams = true;
      spotifyConnected = false;
    }
  }

  async function armReset(source: 'corrupt' | 'disconnect') {
    resetSource = source;
    resetArmed = true;
    resetFeedback = '';
    resetError = '';
    await tick();
    const host = source === 'corrupt' ? corruptResetActions : disconnectResetActions;
    host?.querySelector<HTMLButtonElement>('button')?.focus();
  }

  function cancelReset() {
    resetArmed = false;
  }

  async function confirmReset() {
    if (resetBusy) return;
    resetBusy = true;
    resetFeedback = '';
    resetError = '';
    try {
      await invoke('reset_local_token_storage');
      devLog(`[RECONNECT] token storage reset (${resetSource})`);
      resetSpotifyAuthFlow();
      resetTeamsAuthFlow();
      await refreshConnectionState();
      resetArmed = false;
      resetFeedback = resetSource === 'disconnect'
        ? t('reconnect.disconnectDone')
        : t('reconnect.resetTokenDone');
    } catch (e) {
      console.warn('[RECONNECT] reset_local_token_storage failed:', e);
      resetError = resetSource === 'disconnect'
        ? t('reconnect.disconnectFailed', { error: String(e) })
        : t('reconnect.resetTokenFailed', { error: String(e) });
    } finally {
      resetBusy = false;
    }
  }

  let spotifyManualUrl = $state('');
  let manualUrlError = $state('');
  let manualSubmitBusy = $state(false);

  let expiryNow = $state(Date.now());
  let teamsRemainingMs = $derived(
    authFlow.teams.expiresAt == null ? null : authFlow.teams.expiresAt - expiryNow
  );
  let teamsCodeExpired = $derived(teamsRemainingMs != null && teamsRemainingMs <= 0);
  $effect(() => {
    if (authFlow.teams.phase !== 'waiting' || authFlow.teams.expiresAt == null || teamsCodeExpired) return;
    expiryNow = Date.now();
    const id = setInterval(() => { expiryNow = Date.now(); }, 1000);
    return () => clearInterval(id);
  });

  let unlisten: (() => Promise<void>) | null = null;
  let destroyed = false;

  onMount(async () => {
    devLog('[RECONNECT] onMount: ENTRY');
    if (destroyed) return;
    await refreshConnectionState();
    if (destroyed) return;

    devLog('[RECONNECT] needsSpotify=', needsSpotify, 'needsTeams=', needsTeams);

    unlisten = useAuthListeners({
      onSpotifyComplete: () => {
        devLog('[RECONNECT] EVENT: spotify-auth-complete received');
        setSpotifyPhase('done');
      },
      onSpotifyFailed: (payload) => {
        devLog('[RECONNECT] EVENT: spotify-auth-failed:', payload);
        setSpotifyPhase('error', String(payload));
      },
      onTeamsComplete: () => {
        devLog('[RECONNECT] EVENT: teams-auth-complete received');
        setTeamsPhase('done');
        teamsReconnectedThisSession = true;
      },
      onTeamsFailed: (payload) => {
        devLog('[RECONNECT] EVENT: teams-auth-failed:', payload);
        setTeamsPhase('error', String(payload));
      }
    });

    // Auto-start only when Spotify is the provider that needs the sign-in: an
    // unsolicited OAuth window for a healthy session is user-hostile (#530).
    // V6-13: a locked/missing legacy keychain entry is no longer a blocker
    // (the PKCE flow starts without any keychain secret).
    if (
      shouldAutoStartSpotifyReconnect({
        credentialsMissing: needsSpotify,
        spotifyConnected,
        phase: authFlow.spotify.phase
      })
    ) {
      await reconnectSpotify();
    }
  });

  onDestroy(() => {
    destroyed = true;
    if (unlisten) void unlisten();
  });

  let spotifyReconnecting = false;
  async function reconnectSpotify() {
    if (spotifyReconnecting) return;
    if (needsSpotify) return;
    if (authFlow.spotify.phase === 'waiting') return;
    spotifyReconnecting = true;
    // Always clear a previous success/error phase before starting: the
    // connected view's Reconnect button must start a real flow even when the
    // last attempt ended in `done`.
    resetSpotifyAuthFlow();
    devLog('[RECONNECT] reconnectSpotify: ENTRY');
    try {
      // V6-13: the fresh PKCE flow starts without any keychain secret, so a
      // locked/missing legacy keychain entry must not block reconnection.
      await loadConfig();
      keychainUnavailable = clientSecretStateOf($configStore) === 'unavailable';
      const clientId = $configStore.spotify.client_id;
      if (!clientId) {
        needsSpotify = true;
        return;
      }
      setSpotifyPhase('waiting');
      try {
        await invoke('start_spotify_reconnect', {
          clientId,
          redirectUri: redirectUriFor($configStore)
        });
      } catch (e) {
        devLog('[RECONNECT] reconnectSpotify: invoke failed:', e);
        setSpotifyPhase('error', String(e));
      }
    } finally {
      spotifyReconnecting = false;
    }
  }

  async function restartSpotifySignIn() {
    devLog('[RECONNECT] restartSpotifySignIn: ENTRY');
    resetSpotifyAuthFlow();
    await reconnectSpotify();
  }

  async function submitManualUrl() {
    if (manualSubmitBusy) return;
    const extracted = extractCodeFromUrl(spotifyManualUrl);
    if (!extracted) {
      manualUrlError = t('validation.noCodeInUrl');
      return;
    }
    manualSubmitBusy = true;
    manualUrlError = '';
    devLog('[RECONNECT] submitManualUrl: calling invoke complete_spotify_auth_manual');
    try {
      await invoke('complete_spotify_auth_manual', {
        code: extracted.code,
        oauthState: extracted.state
      });
      setSpotifyPhase('done');
    } catch (e) {
      devLog('[RECONNECT] submitManualUrl failed:', e);
      manualUrlError = String(e);
      setSpotifyPhase('error', String(e));
    } finally {
      manualSubmitBusy = false;
    }
  }

  function extractCodeFromUrl(url: string): { code: string; state: string } | null {
    try {
      const parsed = new URL(url);
      const code = parsed.searchParams.get('code');
      if (!code) {
        devLog('[RECONNECT] extractCodeFromUrl: no code in URL params');
        return null;
      }
      return { code, state: parsed.searchParams.get('state') ?? '' };
    } catch (e) {
      devLog('[RECONNECT] extractCodeFromUrl: URL parse failed:', e);
      return null;
    }
  }

  async function reconnectTeams() {
    if (authFlow.teams.phase === 'waiting') return;
    devLog('[RECONNECT] reconnectTeams: ENTRY');
    resetTeamsAuthFlow();
    setTeamsPhase('waiting');
    try {
      const response = await invoke<DeviceCodeResponse>('start_teams_auth_device_code');
      setTeamsDeviceCode({
        userCode: response.user_code,
        verificationUrl: response.verification_url,
        deviceCode: response.device_code,
        interval: response.interval,
        expiresAt: expiresAtFromResponse(response)
      });
      try {
        await invoke('open_external_url', { url: response.verification_url });
      } catch (e) {
        console.warn('[RECONNECT] open_external_url failed (non-fatal):', e);
      }
      await checkTeamsSignIn();
    } catch (e) {
      devLog('[RECONNECT] reconnectTeams failed:', e);
      setTeamsPhase('error', String(e));
    }
  }

  async function checkTeamsSignIn() {
    await pollTeamsAuth(() => {
      needsTeams = false;
      teamsReconnectedThisSession = true;
    });
  }

  function goToDashboard() {
    currentView.set('dashboard');
  }

  function goToOnboarding() {
    currentView.set('onboarding');
  }

  function goToSettings() {
    currentView.set('settings');
  }

  // One state per provider — the badge and body read the same derived value,
  // so they can never disagree.
  type ProviderState = 'connected' | 'waiting' | 'error' | 'missing' | 'keychain' | 'disconnected';

  let spotifyState = $derived<ProviderState>(
    authFlow.spotify.phase === 'waiting'
      ? 'waiting'
      : authFlow.spotify.phase === 'done'
        ? 'connected'
        : needsSpotify
          ? 'missing'
          : keychainUnavailable
            ? 'keychain'
            : authFlow.spotify.error
              ? 'error'
              : spotifyConnected
                ? 'connected'
                : 'disconnected'
  );

  let teamsState = $derived<ProviderState>(
    authFlow.teams.phase === 'waiting'
      ? 'waiting'
      : authFlow.teams.error && needsTeams
        ? 'error'
        : !needsTeams
          ? 'connected'
          : 'disconnected'
  );

  function stateLabel(state: ProviderState): string {
    switch (state) {
      case 'connected': return t('common.connected');
      case 'waiting': return t('common.waiting');
      case 'error': return t('reconnect.failed');
      case 'missing': return t('reconnect.missingCredentials');
      case 'keychain': return t('reconnect.keychainUnavailableBadge');
      default: return t('reconnect.readyToReconnect');
    }
  }

  function stateTone(state: ProviderState): 'success' | 'warning' | 'danger' | 'neutral' {
    if (state === 'connected') return 'success';
    if (state === 'waiting') return 'warning';
    if (state === 'error' || state === 'missing' || state === 'keychain') return 'danger';
    return 'neutral';
  }
</script>

<div class="reconnect">
  <PageHeader title={t('reconnect.title')} onBack={goToDashboard} showThemeToggle={false} />

  <main class="content" id="main-content" tabindex="-1">
    <p class="description">{t('reconnect.description')}</p>

    <Card title={t('settings.sectionSpotify')} description={t('settings.spotifyOptionalHint')} headingLevel={2}>
      {#snippet actions()}
        <Badge tone={stateTone(spotifyState)} dot>{stateLabel(spotifyState)}</Badge>
      {/snippet}

      {#if spotifyState === 'waiting'}
        <p class="hint">{t('reconnect.completeAuthInOpenedBrowser')}</p>
        <div class="actions-row">
          <Button variant="outline" size="sm" onclick={() => void restartSpotifySignIn()}>{t('reconnect.restartSignIn')}</Button>
        </div>
        <div class="manual">
          <label class="hint" for="spotify-manual-url">{t('onboarding.manualUrlLabel')}</label>
          <input
            id="spotify-manual-url"
            type="text"
            bind:value={spotifyManualUrl}
            placeholder={t('onboarding.manualUrlPlaceholder')}
            onkeydown={(e) => e.key === 'Enter' && void submitManualUrl()}
          />
          <Button variant="outline" size="sm" onclick={() => void submitManualUrl()} disabled={manualSubmitBusy} loading={manualSubmitBusy}>
            {t('onboarding.submitCode')}
          </Button>
        </div>
        {#if manualUrlError}
          <p class="error-message" role="alert">{manualUrlError}</p>
        {/if}
      {:else if spotifyState === 'missing'}
        <p class="hint">{t('reconnect.spotifyNotConfigured')}</p>
        <div class="actions-row">
          <Button variant="outline" size="sm" onclick={goToOnboarding}>{t('reconnect.goToFullSetup')}</Button>
        </div>
      {:else if spotifyState === 'keychain'}
        <p class="hint">{t('reconnect.keychainUnavailableHint')}</p>
        <details class="hint-more">
          <summary>{t('reconnect.keychainUnavailableMore')}</summary>
          <p>{t('reconnect.keychainUnavailableHintMore')}</p>
        </details>
        <!-- V6-13: the PKCE flow needs only the Client ID, so the keychain
             being unreadable does not block a fresh reconnect. -->
        <div class="actions-row">
          <Button variant="outline" size="sm" onclick={() => void reconnectSpotify()}>{t('settings.reconnectSpotify')}</Button>
          <Button variant="ghost" size="sm" onclick={goToSettings}>{t('reconnect.manage')}</Button>
        </div>
      {:else if spotifyState === 'error'}
        <p class="error-message" role="alert">{authFlow.spotify.error}</p>
        <div class="actions-row">
          <Button variant="outline" size="sm" onclick={() => void reconnectSpotify()}>{t('reconnect.tryAgain')}</Button>
          <Button variant="ghost" size="sm" onclick={goToSettings}>{t('reconnect.manage')}</Button>
        </div>
      {:else if spotifyState === 'connected'}
        {#if authFlow.spotify.phase === 'done'}
          <p class="hint">{t('reconnect.spotifyOk')}</p>
        {/if}
        <div class="actions-row">
          <Button variant="outline" size="sm" onclick={() => void reconnectSpotify()}>{t('settings.reconnectSpotify')}</Button>
          <Button variant="ghost" size="sm" onclick={goToSettings}>{t('reconnect.manage')}</Button>
        </div>
      {:else}
        <p class="hint">{t('reconnect.clickBelowSpotify')}</p>
        <div class="actions-row">
          <Button variant="outline" size="sm" onclick={() => void reconnectSpotify()}>{t('settings.reconnectSpotify')}</Button>
          <Button variant="ghost" size="sm" onclick={goToSettings}>{t('reconnect.manage')}</Button>
        </div>
      {/if}
    </Card>

    <Card title={t('settings.sectionTeams')} description={t('settings.teamsRequiredHint')} headingLevel={2}>
      {#snippet actions()}
        <Badge tone={stateTone(teamsState)} dot>{stateLabel(teamsState)}</Badge>
      {/snippet}

      {#if teamsState === 'waiting'}
        <DeviceCodeBox
          userCode={authFlow.teams.userCode}
          verificationUrl={authFlow.teams.verificationUrl}
          remainingMs={teamsRemainingMs}
          expired={teamsCodeExpired}
          busy={teamsPollMutex.inFlight}
          onCheckNow={checkTeamsSignIn}
          onNewCode={reconnectTeams}
        />
        {#if authFlow.teams.error}
          <p class="error-message" role="alert">{authFlow.teams.error}</p>
        {/if}
      {:else if teamsState === 'error'}
        <p class="error-message" role="alert">{authFlow.teams.error}</p>
        <div class="actions-row">
          <Button variant="outline" size="sm" onclick={() => void reconnectTeams()}>{t('reconnect.tryAgain')}</Button>
          <Button variant="ghost" size="sm" onclick={goToSettings}>{t('reconnect.manage')}</Button>
        </div>
      {:else if teamsState === 'connected'}
        {#if authFlow.teams.phase === 'done' && teamsReconnectedThisSession}
          <p class="hint">{t('reconnect.teamsOk')}</p>
        {/if}
        <div class="actions-row">
          <Button variant="ghost" size="sm" onclick={goToSettings}>{t('reconnect.manage')}</Button>
        </div>
      {:else}
        <p class="hint">{t('reconnect.clickBelowTeams')}</p>
        <div class="actions-row">
          <Button variant="outline" size="sm" onclick={() => void reconnectTeams()}>{t('reconnect.reconnectTeams')}</Button>
          <Button variant="ghost" size="sm" onclick={goToSettings}>{t('reconnect.manage')}</Button>
        </div>
      {/if}
    </Card>

    {#if corruptKeyError}
      <!-- Issue #766: corrupt-key path — two-step reset, never a single
           destructive click. The confirm names what is deleted and the
           re-sign-in that follows. -->
      <div class="info-box" role="alert">
        <div class="info-icon" aria-hidden="true">!</div>
        <div class="info-text">
          <strong>{t('reconnect.resetTokenStorage')}</strong>
          <p class="hint">{t('reconnect.tokenStorageUnusable')}</p>
          {#if resetArmed && resetSource === 'corrupt'}
            <p class="hint" role="alert">{t('reconnect.resetTokenConfirm')}</p>
          {/if}
          {#if resetFeedback && resetSource === 'corrupt'}
            <p class="hint">{resetFeedback}</p>
          {/if}
          {#if resetError && resetSource === 'corrupt'}
            <p class="error-message" role="alert">{resetError}</p>
          {/if}
        </div>
        <div class="actions-row" bind:this={corruptResetActions}>
          {#if !(resetArmed && resetSource === 'corrupt')}
            <Button variant="destructive" size="sm" onclick={() => armReset('corrupt')}>{t('reconnect.resetTokenStorage')}</Button>
          {:else}
            <Button variant="destructive" size="sm" onclick={() => void confirmReset()} disabled={resetBusy} loading={resetBusy}>{t('reconnect.resetTokenStorage')}</Button>
            <Button variant="outline" size="sm" onclick={cancelReset} disabled={resetBusy}>{t('common.dismiss')}</Button>
          {/if}
        </div>
      </div>
    {:else if resetFeedback && resetSource === 'corrupt'}
      <div class="info-box" role="status">
        <div class="info-icon" aria-hidden="true">✓</div>
        <div class="info-text"><p class="hint">{resetFeedback}</p></div>
      </div>
    {/if}

    <Card title={t('reconnect.disconnectTitle')} description={t('reconnect.disconnectDescription')} headingLevel={2}>
      {#if resetFeedback && resetSource === 'disconnect'}
        <p class="hint" role="status">{resetFeedback}</p>
      {/if}
      {#if resetError && resetSource === 'disconnect'}
        <p class="error-message" role="alert">{resetError}</p>
      {/if}
      {#if resetArmed && resetSource === 'disconnect'}
        <p class="hint" role="alert">{t('reconnect.disconnectConfirm')}</p>
        <div class="actions-row" bind:this={disconnectResetActions}>
          <Button variant="destructive" size="sm" onclick={() => void confirmReset()} disabled={resetBusy} loading={resetBusy}>
            {t('reconnect.disconnectAction')}
          </Button>
          <Button variant="outline" size="sm" onclick={cancelReset} disabled={resetBusy}>{t('common.dismiss')}</Button>
        </div>
      {:else}
        <div class="actions-row">
          <Button variant="destructive" size="sm" onclick={() => armReset('disconnect')}>{t('reconnect.disconnectAction')}</Button>
        </div>
      {/if}
    </Card>

    {#if authFlow.spotify.phase === 'done'}
      <Button variant="outline" fullWidth onclick={goToDashboard}>{t('common.backToDashboard')}</Button>
    {/if}
  </main>
</div>

<style>
  .reconnect {
    padding: var(--sp-5);
    max-width: 640px;
    margin: 0 auto;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
  }
  .content {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
  }
  .description { margin: 0; color: var(--fg-muted); font-size: var(--fs-base); }
  .actions-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
  }
  .manual {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    margin-top: var(--sp-2);
  }
  .manual input { font-size: var(--fs-sm); }

  .info-box {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--sp-3);
    padding: var(--sp-4);
    background: var(--bg-elevated);
    border: 1px solid var(--warning);
    border-radius: var(--r-lg);
  }
  .info-icon {
    width: var(--ctl-h);
    height: var(--ctl-h);
    border-radius: var(--r-md);
    background: var(--warning-soft);
    color: var(--warning);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: var(--fs-lg);
    font-weight: 700;
    flex-shrink: 0;
  }
  .info-text { flex: 1 1 240px; min-width: 0; }
  .info-text strong { display: block; margin-bottom: 2px; color: var(--fg); font-size: var(--fs-base); }
  .info-text .hint { margin: 0 0 var(--sp-1); }
</style>
