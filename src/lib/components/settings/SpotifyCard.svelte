<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { t } from '#lib/i18n';
  import type { AppConfig } from '#lib/types';
  import { clientSecretStateOf, type ClientSecretState } from '#lib/stores/config';
  import { authFlow, setSpotifyPhase, resetSpotifyAuthFlow } from '#lib/stores/authFlow.svelte';
  import { Badge, Banner, Button, Card, Field } from '#lib/ui';

  interface Props {
    /** Bindable slice: the card edits `spotify.client_id` in place. */
    spotify: AppConfig['spotify'];
    /** Live connection flag (adopted from `get_sync_status` by the parent). */
    isConnected: boolean;
    /** Whether the flow is waiting on the browser (`authFlow.spotify.phase`). */
    waiting: boolean;
    /** True only for a legacy confidential session that still needs a stored secret. */
    requiresClientSecret: boolean;
    /** The tray-playback scope banner (`user-modify-playback-state`). */
    playbackScopeMissing: boolean;
    /** Legacy-plaintext secret conflict (issues #376/#813). */
    secretConflict: boolean;
    /** Reconnect entry points owned by the parent (client_id + guards). */
    onReconnect: () => void;
    onGoToOnboarding: () => void;
    onRestartSignIn: () => void;
  }

  let {
    spotify = $bindable(),
    isConnected,
    waiting,
    requiresClientSecret,
    playbackScopeMissing,
    secretConflict,
    onReconnect,
    onGoToOnboarding,
    onRestartSignIn
  }: Props = $props();

  // #560: the OS keychain's answer about the stored client_secret —
  // `present` / `absent` / `unavailable`. The credential row must branch on
  // this rather than on `client_secret_set`, which cannot tell "the user never
  // configured a secret" from "the keychain would not answer".
  let secretState: ClientSecretState = $derived(clientSecretStateOf({ spotify } as AppConfig));

  // ── #964: the waiting-state escape hatch ──────────────────────────────
  //
  // The poller's `spotify-reconnect-required` event lands the user on this
  // pane with the flow already waiting, so this card is where a lost browser
  // tab strands them.
  let manualUrl = $state('');
  let manualSubmitBusy = $state(false);
  let manualUrlError = $state('');

  /** Extract `code`/`state` from a pasted Spotify redirect URL. */
  function extractCodeFromUrl(url: string): { code: string; state: string } | null {
    try {
      const parsed = new URL(url);
      const code = parsed.searchParams.get('code');
      if (!code) return null;
      // A missing `state` still passes (empty string) — the backend rejects it,
      // mirroring the deep-link CSRF check (#162).
      return { code, state: parsed.searchParams.get('state') ?? '' };
    } catch {
      return null;
    }
  }

  /** Complete the flow from a pasted redirect URL (the #385 fallback). */
  async function submitManualUrl() {
    if (manualSubmitBusy) return;
    const extracted = extractCodeFromUrl(manualUrl);
    if (!extracted) {
      manualUrlError = t('validation.noCodeInUrl');
      return;
    }
    manualSubmitBusy = true;
    manualUrlError = '';
    try {
      await invoke('complete_spotify_auth_manual', {
        code: extracted.code,
        oauthState: extracted.state
      });
      setSpotifyPhase('done');
    } catch (e) {
      console.error('[SETTINGS] complete_spotify_auth_manual failed:', e);
      manualUrlError = String(e);
      setSpotifyPhase('error', String(e));
    } finally {
      manualSubmitBusy = false;
    }
  }

  function restartSignIn() {
    // `onReconnect` refuses a restart while the phase is `waiting`, so the
    // phase is cleared first.
    resetSpotifyAuthFlow();
    onRestartSignIn();
  }
</script>

<Card title={t('settings.sectionSpotify')} description={t('settings.spotifyOptionalHint')} headingLevel={2}>
  {#snippet actions()}
    <Badge tone="neutral">{t('settings.connectionOptional')}</Badge>
    <Badge tone={waiting ? 'warning' : isConnected ? 'success' : 'danger'} dot>
      {#if waiting}{t('common.reconnecting')}{:else if isConnected}{t('common.connected')}{:else}{t('common.notConnected')}{/if}
    </Badge>
  {/snippet}
  <div class="spotify-body">
    <Field label={t('settings.clientId')} id="spotify-client-id">
      <input
        id="spotify-client-id"
        type="text"
        bind:value={spotify.client_id}
        readonly={isConnected}
        placeholder={t('settings.clientIdPlaceholder')}
      />
    </Field>
    <div class="secret-block">
      <span class="field-label">{t('settings.clientSecret')}</span>
      <p class="hint">
        <!-- #560: three states, not two. `client_secret_set` is the
             `Present`-only projection, so branching on it alone told a user
             whose keyring was locked that nothing was configured and
             pointed them at onboarding to re-enter a secret that is still
             stored. -->
        {#if secretState === 'present'}
          {t('settings.secretStoredHint')}
        {:else if secretState === 'unavailable'}
          {t('settings.secretKeychainUnavailable')}
        {:else if isConnected && !requiresClientSecret}
          <!-- V6-13: a PKCE session never stores a secret, so its absence is
               expected — do not call it misconfigured or point at onboarding,
               which no longer asks for a secret. Legacy confidential sessions
               (`requiresClientSecret`) still fall through to the setup copy. -->
          {t('settings.secretPkceHint')}
        {:else}
          {t('settings.secretNotConfigured')} <button type="button" class="btn-link" onclick={onGoToOnboarding}>{t('settings.runOnboarding')}</button> {t('settings.toSetUpSpotify')}
        {/if}
      </p>
    </div>
    <div class="connection-row">
      {#if isConnected && !waiting}
        <Button variant="outline" onclick={onReconnect} disabled={waiting}>{t('settings.reconnectSpotify')}</Button>
      {:else if waiting}
        <div class="spotify-waiting">
          <span class="hint">{t('settings.completeAuthInBrowser')}</span>
          <!-- #964: both escapes Reconnect offers for a stuck flow — the
               browser tab may be gone, or the sign-in may have finished
               after the `presencejam://` deep link was lost. -->
          <Button variant="outline" onclick={restartSignIn}>{t('reconnect.restartSignIn')}</Button>
          <p class="hint" id="spotify-manual-url-hint">{t('onboarding.manualUrlHint')}</p>
          <input
            id="spotify-manual-url"
            data-no-draft
            type="text"
            bind:value={manualUrl}
            aria-label={t('onboarding.manualUrlLabel')}
            placeholder={t('onboarding.manualUrlPlaceholder')}
            aria-describedby="spotify-manual-url-hint"
            onkeydown={(e) => e.key === 'Enter' && submitManualUrl()}
          />
          <Button variant="outline" onclick={submitManualUrl} disabled={manualSubmitBusy}>
            {t('onboarding.submitCode')}
          </Button>
          {#if manualUrlError}
            <p class="error-message" role="alert">{manualUrlError}</p>
          {/if}
        </div>
      {:else if !spotify.client_id?.trim()}
        <Button variant="outline" onclick={onGoToOnboarding}>{t('settings.runOnboarding')}</Button>
      {:else}
        <!-- V6-13: reconnect starts a fresh public-client PKCE flow and needs
             only the client id; a missing legacy secret is not a blocker. -->
        <Button variant="outline" onclick={onReconnect} disabled={waiting}>{t('settings.reconnectSpotify')}</Button>
      {/if}
    </div>
    {#if authFlow.spotify.error}
      <p class="error-message" role="alert">{authFlow.spotify.error}</p>
    {/if}
    {#if playbackScopeMissing}
      <Banner tone="warning">
        <p class="banner-text">{t('settings.playbackScopeBanner')}</p>
        <Button variant="ghost" size="sm" onclick={onReconnect} disabled={waiting}>
          {t('common.reconnect')}
        </Button>
      </Banner>
    {/if}
    {#if secretConflict}
      <Banner tone="warning">
        <p class="banner-text">{t('settings.spotifySecretConflict')}</p>
        <Button variant="ghost" size="sm" onclick={onReconnect} disabled={waiting}>
          {t('common.reconnect')}
        </Button>
      </Banner>
    {/if}
  </div>
</Card>

<style>
  .spotify-body {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
  }
  .secret-block {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    min-width: 0;
  }
  .field-label {
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--fg);
  }
  .connection-row {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    flex-wrap: wrap;
    min-width: 0;
  }
  /* #964: the waiting state is the only Spotify state with more than one
     control, so it stacks instead of sharing the row's baseline. */
  .spotify-waiting {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-2);
    width: 100%;
    min-width: 0;
  }
  .spotify-waiting .hint {
    margin: 0;
  }
  .spotify-waiting input {
    width: 100%;
  }
  .banner-text {
    margin: 0 0 var(--sp-2);
  }
</style>
