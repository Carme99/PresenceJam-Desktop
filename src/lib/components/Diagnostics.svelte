<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, tick } from 'svelte';
  import PageHeader from './PageHeader.svelte';
  import { currentView } from '#lib/stores/app';
  import { t } from '#lib/i18n';
  import type { DiagnosticsSnapshot } from '#lib/types';
  import { devLog } from '#lib/utils/dev';
  import { Button, IconButton } from '#lib/ui';

  let { inShell = false }: { inShell?: boolean } = $props();

  /**
   * Studio Diagnostics (V6-09).
   *
   * Four groups — Connections, Configuration, Sync, Logs — each with its own
   * copy action, plus one copy-all. The snapshot still comes solely from
   * `get_diagnostics_snapshot`, which redacts before returning; this view
   * never assembles a credential-shaped string. The privacy block states
   * exactly what leaves the machine and what never does.
   */
  let snapshot = $state<DiagnosticsSnapshot | null>(null);
  let loadError = $state('');
  let feedback = $state('');
  let saving = $state(false);
  let refreshBusy = $state(false);
  let quarantineDismissed = $state(false);
  let loading = $derived(snapshot === null && loadError === '' && !refreshBusy);

  const quarantineBackup = $derived(
    snapshot?.config.config_quarantine_backup ?? null
  );
  const quarantineNotice = $derived(
    snapshot !== null &&
      !quarantineDismissed &&
      (snapshot.config.config_quarantined || quarantineBackup !== null)
  );
  const quarantineBody = $derived(
    snapshot?.config.config_quarantined
      ? t('diagnostics.quarantineBodyNow')
      : t('diagnostics.quarantineBodyEarlier')
  );
  const quarantineBackupBody = $derived(
    quarantineBackup
      ? t('diagnostics.quarantineBackupPresent', { name: quarantineBackup })
      : t('diagnostics.quarantineBackupMissing')
  );

  function goBack() {
    currentView.set('dashboard');
  }

  function formatText(snap: DiagnosticsSnapshot): string {
    return JSON.stringify(snap, null, 2);
  }

  async function copyText(text: string, success: string, failure: string) {
    try {
      await navigator.clipboard.writeText(text);
      feedback = success;
    } catch (e) {
      console.warn('[DIAGNOSTICS] clipboard write failed:', e);
      feedback = failure;
    }
  }

  async function copyDiagnostics() {
    if (!snapshot) return;
    feedback = '';
    await copyText(formatText(snapshot), t('diagnostics.copied'), t('diagnostics.copyFailed'));
  }

  /**
   * Copy one group. The JSON shape is stable and namespaced so a maintainer
   * can paste a single section into an issue without the rest of the
   * snapshot, while copy-all remains the full redacted artifact.
   */
  async function copyGroup(jsonKey: string, displayLabel: string, data: unknown) {
    feedback = '';
    const text = JSON.stringify({ [jsonKey]: data }, null, 2);
    await copyText(
      text,
      t('diagnostics.groupCopied', { group: displayLabel }),
      t('diagnostics.groupCopyFailed', { group: displayLabel })
    );
  }

  async function saveToFile() {
    if (!snapshot || saving) return;
    saving = true;
    try {
      const path = await invoke<string>('save_diagnostics_snapshot');
      devLog('[DIAGNOSTICS] snapshot saved to', path);
      feedback = t('diagnostics.savedToDownloads');
    } catch (e) {
      console.warn('[DIAGNOSTICS] save failed:', e);
      feedback = t('diagnostics.saveFailed');
    } finally {
      saving = false;
    }
  }

  let resetArmed = $state(false);
  let resetting = $state(false);
  let resetActionsRow = $state<HTMLDivElement | null>(null);

  async function armTokenReset() {
    resetArmed = true;
    await tick();
    resetActionsRow?.querySelector<HTMLButtonElement>('button')?.focus();
  }

  function cancelTokenReset() {
    resetArmed = false;
  }

  async function confirmTokenReset() {
    if (resetting) return;
    resetting = true;
    try {
      await invoke('reset_local_token_storage');
      devLog('[DIAGNOSTICS] token storage reset');
      feedback = t('diagnostics.resetTokenDone');
      resetArmed = false;
      await fetchSnapshot();
    } catch (e) {
      console.warn('[DIAGNOSTICS] reset_local_token_storage failed:', e);
      feedback = t('diagnostics.resetTokenFailed', { error: String(e) });
    } finally {
      resetting = false;
    }
  }
  function boolLabel(value: boolean | undefined | null): string {
    if (value === undefined || value === null) return t('diagnostics.unknown');
    return value ? t('common.yes') : t('common.no');
  }

  function metadataLabel(value: string | number | undefined | null): string {
    return value === undefined || value === null ? t('diagnostics.unknown') : String(value);
  }

  async function dismissFailedInstall() {
    try {
      await invoke('clear_failed_update_install');
      if (snapshot) snapshot.failed_update_install = null;
    } catch (e) {
      console.warn('[DIAGNOSTICS] clear_failed_update_install failed:', e);
      feedback = t('diagnostics.failedInstallDismissFailed');
    }
  }

  /**
   * One snapshot fetch for every caller. `clearFirst` is the initial/retry
   * path (blank to the collecting state); the refresh path keeps the current
   * snapshot on screen and reports busy, and the post-reset refresh reuses it
   * so the view never blanks back to "collecting".
   */
  async function fetchSnapshot(options: { clearFirst?: boolean; clearFeedback?: boolean } = {}) {
    const { clearFirst = false, clearFeedback = false } = options;
    if (!clearFirst && refreshBusy) return;
    if (!clearFirst) refreshBusy = true;
    if (clearFeedback) feedback = '';
    if (clearFirst) snapshot = null;
    loadError = '';
    try {
      snapshot = await invoke<DiagnosticsSnapshot>('get_diagnostics_snapshot');
    } catch (e) {
      console.warn('[DIAGNOSTICS] get_diagnostics_snapshot failed:', e);
      loadError = String(e);
    } finally {
      if (!clearFirst) refreshBusy = false;
    }
  }

  function loadSnapshot() {
    return fetchSnapshot({ clearFirst: true });
  }

  function refreshSnapshot() {
    return fetchSnapshot({ clearFeedback: true });
  }

  onMount(() => {
    void loadSnapshot();
  });
</script>

<div class="diagnostics">
  <PageHeader title={t('diagnostics.title')} onBack={goBack} hideBack={inShell} showLogo={false} showThemeToggle={false} />

  <!-- Sticky action header: the privacy hint and the two whole-snapshot
       actions stay visible while a long snapshot scrolls underneath. -->
  <div class="toolbar">
    <span class="hint toolbar-hint">{t('diagnostics.localOnlyHint')}</span>
    <IconButton
      icon="refresh"
      label={t('diagnostics.refresh')}
      size="sm"
      variant="outline"
      loading={refreshBusy}
      onclick={() => void refreshSnapshot()}
    />
    <Button variant="outline" size="sm" icon="copy" onclick={() => void copyDiagnostics()} disabled={!snapshot}>
      {t('diagnostics.copy')}
    </Button>
    <Button variant="outline" size="sm" onclick={() => void saveToFile()} disabled={!snapshot || saving} loading={saving}>
      {t('diagnostics.saveToFile')}
    </Button>
  </div>

  <p class="feedback" role="status" aria-live="polite">{feedback}</p>

  <main class="content" id="main-content" tabindex="-1">
    {#if loading}
      <div class="empty-state">
        <div class="spinner" aria-hidden="true"></div>
        <p>{t('diagnostics.collecting')}</p>
      </div>
    {:else if loadError}
      <div class="empty-state" role="alert">
        <p>{t('diagnostics.collectFailed')}</p>
        <p class="hint">{loadError}</p>
        <Button variant="outline" size="sm" onclick={() => void loadSnapshot()}>{t('common.retry')}</Button>
      </div>
    {:else if snapshot}
      {#if quarantineNotice}
        <section class="quarantine" role="alert" aria-label={t('diagnostics.quarantineTitle')}>
          <div class="section-head">
            <h2>{t('diagnostics.quarantineTitle')}</h2>
          </div>
          <p>{quarantineBody}</p>
          <p>{quarantineBackupBody}</p>
          <p class="hint">{t('diagnostics.quarantineWhere')}</p>
          <div class="section-actions">
            <Button variant="outline" size="sm" onclick={() => (quarantineDismissed = true)}>{t('common.dismiss')}</Button>
          </div>
        </section>
      {/if}

      <section class="group" aria-label={t('diagnostics.connections')}>
        <div class="section-head">
          <h2>{t('diagnostics.connections')}</h2>
          <IconButton
            icon="copy"
            size="sm"
            label={t('diagnostics.copyGroup', { group: t('diagnostics.connections') })}
            title={t('diagnostics.copyGroup', { group: t('diagnostics.connections') })}
            onclick={() => void copyGroup('connections', t('diagnostics.connections'), { tokens: snapshot?.tokens, keychain: snapshot?.keychain })}
          />
        </div>
        <dl>
          <dt>{t('diagnostics.spotifyConnected')}</dt><dd>{boolLabel(snapshot.tokens.spotify_connected)}</dd>
          <dt>{t('diagnostics.spotifyTokenExpires')}</dt><dd>{snapshot.tokens.spotify_expires_at ?? '—'}{snapshot.tokens.spotify_expired ? t('diagnostics.expired') : ''}</dd>
          <dt>{t('diagnostics.teamsConnected')}</dt><dd>{boolLabel(snapshot.tokens.teams_connected)}</dd>
          <dt>{t('diagnostics.teamsTokenExpires')}</dt><dd>{snapshot.tokens.teams_expires_at ?? '—'}{snapshot.tokens.teams_expired ? t('diagnostics.expired') : ''}</dd>
          <dt>{t('diagnostics.teamsRefreshTokenPresent')}</dt><dd>{boolLabel(snapshot.tokens.teams_refresh_token_present)}</dd>
          <dt>{t('diagnostics.keychainSpotifySecret')}</dt><dd>{boolLabel(snapshot.keychain.spotify_client_secret_present)}</dd>
          <dt>{t('diagnostics.keychainEncryptionKey')}</dt><dd>{boolLabel(snapshot.keychain.tokens_encryption_key_present)}</dd>
        </dl>
        <p class="hint">{t('diagnostics.tokensNeverIncluded')}</p>
        {#if !resetArmed}
          <div class="section-actions">
            <Button variant="destructive" size="sm" onclick={armTokenReset}>{t('diagnostics.resetTokenStorage')}</Button>
          </div>
        {:else}
          <div class="reset-confirm">
            <span class="hint" role="alert">{t('diagnostics.resetTokenConfirm')}</span>
            <div class="reset-actions" bind:this={resetActionsRow}>
              <Button variant="destructive" size="sm" onclick={() => void confirmTokenReset()} disabled={resetting} loading={resetting}>{t('diagnostics.resetTokenStorage')}</Button>
              <Button variant="outline" size="sm" onclick={cancelTokenReset} disabled={resetting}>{t('common.dismiss')}</Button>
            </div>
          </div>
        {/if}
      </section>

      <section class="group" aria-label={t('diagnostics.configuration')}>
        <div class="section-head">
          <h2>{t('diagnostics.configuration')}</h2>
          <IconButton
            icon="copy"
            size="sm"
            label={t('diagnostics.copyGroup', { group: t('diagnostics.configuration') })}
            title={t('diagnostics.copyGroup', { group: t('diagnostics.configuration') })}
            onclick={() => void copyGroup('configuration', t('diagnostics.configuration'), { app_version: snapshot?.app_version, tauri_version: snapshot?.tauri_version, os: snapshot?.os, config: snapshot?.config })}
          />
        </div>
        <h3 class="subhead">{t('diagnostics.versions')}</h3>
        <dl>
          <dt>{t('diagnostics.app')}</dt><dd>{snapshot.app_version}</dd>
          <dt>{t('diagnostics.tauri')}</dt><dd>{snapshot.tauri_version}</dd>
          <dt>{t('diagnostics.os')}</dt><dd>{snapshot.os.platform} ({snapshot.os.arch}, {snapshot.os.family}); {t('diagnostics.osRelease')}: {metadataLabel(snapshot.os.os_version)}; {t('diagnostics.installFlavor')}: {metadataLabel(snapshot.os.install_flavor?.toLowerCase())}</dd>
        </dl>
        <h3 class="subhead">{t('diagnostics.settings')}</h3>
        <dl>
          <dt>{t('diagnostics.spotifyClientId')}</dt><dd class="mono">{snapshot.config.spotify_client_id || t('diagnostics.notSet')}</dd>
          <dt>{t('diagnostics.redirectUri')}</dt><dd class="mono">{snapshot.config.redirect_uri}</dd>
          <dt>{t('diagnostics.clientSecretKeychain')}</dt><dd>{boolLabel(snapshot.config.client_secret_set)}</dd>
          <dt>{t('diagnostics.clearOnPause')}</dt><dd>{boolLabel(snapshot.config.clear_on_pause)}</dd>
          <dt>{t('diagnostics.profanityFilter')}</dt><dd>{boolLabel(snapshot.config.profanity_filter)}</dd>
          <dt>{t('diagnostics.extraProfanityWords')}</dt><dd>{metadataLabel(snapshot.config.profanity_extra_words_count)}</dd>
          <dt>{t('diagnostics.locale')}</dt><dd class="mono">{snapshot.config.locale === null ? 'en' : metadataLabel(snapshot.config.locale)}</dd>
          <dt>{t('diagnostics.updateChannel')}</dt><dd class="mono">{metadataLabel(snapshot.config.update_channel)}</dd>
          <dt>{t('diagnostics.configSnoozed')}</dt><dd>{boolLabel(snapshot.config.snoozed)}</dd>
          <dt>{t('diagnostics.startMinimized')}</dt><dd>{boolLabel(snapshot.config.start_minimized)}</dd>
          <dt>{t('diagnostics.availabilitySync')}</dt><dd>{boolLabel(snapshot.config.availability_sync)}</dd>
          <dt>{t('diagnostics.presenceGate')}</dt><dd>{boolLabel(snapshot.config.presence_gate)}</dd>
          <dt>{t('diagnostics.respectManualStatus')}</dt><dd>{boolLabel(snapshot.config.respect_manual_status)}</dd>
          <dt>{t('diagnostics.gateOutOfOffice')}</dt><dd>{boolLabel(snapshot.config.gate_when_out_of_office)}</dd>
          <dt>{t('diagnostics.pollInterval')}</dt>
          <dd>{snapshot.config.default_interval_seconds}s / {snapshot.config.minimum_interval_seconds}s / {snapshot.config.maximum_interval_seconds}s</dd>
          <dt>{t('diagnostics.expiryBuffer')}</dt><dd>{snapshot.config.expiry_buffer_seconds}s</dd>
          <dt>{t('diagnostics.logging')}</dt>
          <dd>{snapshot.config.logging_enabled ? t('diagnostics.loggingEnabled', { level: snapshot.config.log_level }) : t('diagnostics.loggingDisabled')}</dd>
          <dt>{t('diagnostics.launchAtLogin')}</dt><dd>{boolLabel(snapshot.config.autostart)}</dd>
          <dt>{t('diagnostics.statusRules')}</dt><dd>{t('diagnostics.statusRulesValue', { quiet: snapshot.config.quiet_hours_enabled_count, quietTotal: snapshot.config.quiet_hours_count, rules: snapshot.config.track_rules_enabled_count, rulesTotal: snapshot.config.track_rules_count })}</dd>
        </dl>
        {#if snapshot.failed_update_install}
          {@const failedInstall = snapshot.failed_update_install}
          <div class="failed-install" aria-label={t('diagnostics.failedInstallTitle')}>
            <h3 class="subhead danger-text">{t('diagnostics.failedInstallTitle')}</h3>
            <dl>
              <dt>{t('diagnostics.failedInstallVersion')}</dt><dd>{failedInstall.version}</dd>
              <dt>{t('diagnostics.failedInstallError')}</dt><dd class="mono">{failedInstall.error}</dd>
              <dt>{t('diagnostics.failedInstallTimestamp')}</dt><dd>{failedInstall.timestamp}</dd>
            </dl>
            <div class="section-actions">
              <Button variant="outline" size="sm" onclick={() => void dismissFailedInstall()}>{t('common.dismiss')}</Button>
            </div>
          </div>
        {/if}
      </section>

      <section class="group" aria-label={t('diagnostics.sync')}>
        <div class="section-head">
          <h2>{t('diagnostics.sync')}</h2>
          <IconButton
            icon="copy"
            size="sm"
            label={t('diagnostics.copyGroup', { group: t('diagnostics.sync') })}
            title={t('diagnostics.copyGroup', { group: t('diagnostics.sync') })}
            onclick={() => void copyGroup('sync', t('diagnostics.sync'), snapshot?.sync_state)}
          />
        </div>
        <dl>
          <dt>{t('diagnostics.syncRunning')}</dt><dd>{boolLabel(snapshot.sync_state.is_syncing)}</dd>
          <dt>{t('diagnostics.syncSnoozed')}</dt><dd>{snapshot.sync_state.snoozed ? t('diagnostics.syncSnoozeMinutes', { minutes: Number(snapshot.sync_state.snooze_minutes_left ?? 0) }) : boolLabel(false)}</dd>
          <dt>{t('diagnostics.syncManualStatusBlocks')}</dt><dd>{boolLabel(snapshot.sync_state.manual_status_blocks)}</dd>
          <dt>{t('diagnostics.syncPresenceGateReason')}</dt><dd>{snapshot.sync_state.presence_gate_reason ?? '—'}</dd>
          <dt>{t('diagnostics.syncTransientFailures')}</dt><dd>{snapshot.sync_state.transient_failure_count}</dd>
          <dt>{t('diagnostics.syncNetworkFailures')}</dt><dd>{snapshot.sync_state.consecutive_network_failures}</dd>
        </dl>
      </section>

      <section class="group" aria-label={t('diagnostics.recentLogLines')}>
        <div class="section-head">
          <h2>{t('diagnostics.recentLogLines')}</h2>
          <IconButton
            icon="copy"
            size="sm"
            label={t('diagnostics.copyGroup', { group: t('diagnostics.recentLogLines') })}
            title={t('diagnostics.copyGroup', { group: t('diagnostics.recentLogLines') })}
            onclick={() => void copyGroup('logs', t('diagnostics.recentLogLines'), { source: snapshot?.log_source_status, lines: snapshot?.recent_logs })}
          />
        </div>
        <p class="hint">{snapshot.log_source_status}</p>
        {#if snapshot.recent_logs.length === 0}
          <div class="empty-state small">
            <p>{t('diagnostics.noLogLinesYet')}</p>
          </div>
        {:else}
          <div class="log-list">
            {#each snapshot.recent_logs as line}
              <div class="log-entry">{line}</div>
            {/each}
          </div>
        {/if}
        <div class="privacy">
          <div class="privacy-card">
            <h3>{t('diagnostics.privacyTitle')}</h3>
            <p>{t('diagnostics.privacyIncluded')}</p>
            <p>{t('diagnostics.privacyExcluded')}</p>
            <p>{t('diagnostics.privacyRedaction')}</p>
          </div>
        </div>
      </section>
    {/if}
  </main>
</div>

<style>
  .diagnostics {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    padding: var(--sp-5);
    max-width: 980px;
    margin: 0 auto;
    gap: var(--sp-3);
  }

  .toolbar {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    row-gap: var(--sp-2);
    padding-bottom: var(--sp-2);
    background: var(--bg-base);
    border-bottom: 1px solid var(--border);
  }
  .toolbar-hint { flex: 1 1 200px; min-width: 0; margin-right: auto; }

  .feedback {
    min-height: 1.2em;
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--info);
  }

  .content {
    flex: 1;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding-bottom: var(--sp-4);
  }

  .group,
  .quarantine {
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    padding: var(--sp-4);
    min-width: 0;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
    margin-bottom: var(--sp-2);
  }
  h2 {
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
    color: var(--fg);
  }
  .subhead {
    margin: var(--sp-3) 0 var(--sp-1);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--fg-subtle);
  }
  .subhead:first-of-type { margin-top: 0; }

  dl {
    display: grid;
    grid-template-columns: minmax(160px, max-content) 1fr;
    gap: var(--sp-1) var(--sp-3);
    margin: 0;
  }
  dt {
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  dd {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-sm);
    word-break: break-all;
  }
  dd.mono { font-family: var(--font-mono); }

  .quarantine { border-color: var(--warning); }
  .quarantine h2 { color: var(--warning); }
  .quarantine p {
    margin: 0 0 var(--sp-1);
    font-size: var(--fs-sm);
    color: var(--fg);
  }
  .section-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
    margin-top: var(--sp-3);
  }
  .reset-confirm { margin-top: var(--sp-3); }
  .reset-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
    margin-top: var(--sp-2);
  }
  .failed-install {
    margin-top: var(--sp-4);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--danger);
  }
  .danger-text { color: var(--danger); }

  .log-list {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-sm);
    padding: var(--sp-2);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    max-height: 240px;
    overflow-y: auto;
  }
  .log-entry {
    padding: 2px var(--sp-2);
    color: var(--fg);
    white-space: pre-wrap;
    word-break: break-all;
    line-height: 1.5;
  }
  .privacy { margin-top: var(--sp-3); }
  /* Load-error hint placement: the centred empty-state column left-pins its
     diagnostic text (same override the pre-V6 pane documented). */
  .empty-state .hint { margin-right: auto; text-align: left; }
  .privacy-card {
    padding: var(--sp-3);
    border: 1px solid var(--border);
    border-left: 3px solid var(--info);
    border-radius: var(--r-md);
    background: var(--info-soft);
  }
  .privacy-card h3 {
    margin: 0 0 var(--sp-1);
    font-size: var(--fs-sm);
    font-weight: 600;
  }
  .privacy p { margin: 0 0 var(--sp-1); font-size: var(--fs-xs); color: var(--fg-muted); }
</style>
