<script lang="ts">
  import { get } from 'svelte/store';
  import { onMount } from 'svelte';
  import { check } from '@tauri-apps/plugin-updater';
  import { invoke } from '@tauri-apps/api/core';
  import { getVersion } from '@tauri-apps/api/app';
  import { listen, type UnlistenFn } from '@tauri-apps/api/event';
  import { t } from '#lib/i18n';
  import { Badge, Button, IconButton } from '#lib/ui';
  import { configHydrated, configStore, loadConfig } from '#lib/stores/config';
  // Issue #782: every updater payload below is generated from
  // `src-tauri/src/updater_bg.rs` by `#[ts(export)]` and re-exported from
  // `#lib/types`. These used to be hand-mirrored local interfaces, so a
  // Rust-side field rename left the banner reading `undefined` at runtime
  // while `npm run check` stayed green.
  import type {
    CancelDeferredOutcome,
    StageDeferredOutcome,
    StageProgressEvent,
    UpdateCheckOutcome,
    UpdateInstall
  } from '#lib/types';

  // #940: the banner's periodic check must not stack on another unresolved
  // check. A hung endpoint used to leave `check_for_update` unresolved and
  // every 24 h tick then started another; the backend now fails such a check
  // within 30 s, and this flag keeps the tick off the in-flight one.
  let checkInFlight = false;

  let { onStageStart, onStageCancellation }: {
    onStageStart?: (requestId: string) => boolean;
    onStageCancellation?: (requestId: string, cancelled: boolean) => void;
  } = $props();
  // Always-mounted update banner (3.0-P5). On mount it asks the updater
  // plugin whether a newer release exists; if it does it shows a small
  // dismissible banner with a "Download & Install" button (immediate
  // relaunch) or an "Install on quit" button (deferred — see C3 in
  // docs/scope-3.3.md). Stays silent when the app is already current.
  //
  // Issue #431: the deferred path goes through a quit-time confirmation
  // surface first — the banner shows the candidate-vs-current versions
  // with an explicit install/skip choice, and the backend refuses stale
  // stages (older than or equal to the running build) unless the user
  // forces them after seeing both versions.
  let update = $state<UpdateCheckOutcome | null>(null);
  let dismissed = $state(false);
  let downloading = $state(false);
  let downloadedBytes = $state(0);
  let totalBytes = $state(0);
  let error = $state('');
  // C3(a): silent re-check every ~24h while the app keeps running (the
  // startup check alone would pin long-lived sessions to a stale
  // release). setInterval pauses naturally when the OS suspends the app.
  const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
  // C3(c): set once the deferred update has been downloaded Rust-side;
  // applied on process exit by `updater_bg::install_pending_on_exit`.
  let stagedVersion = $state('');
  let staging = $state(false);
  // #590: live position of the deferred download.
  let stageDownloaded = $state(0);
  let stageTotal = $state<number | null>(null);
  // #711: `stageGeneration` is the frontend half of the backend interlock.
  // Cancel advances it synchronously, so a command/event from the losing
  // stage cannot repopulate staged state or announce success afterwards.
  let stageAborted = $state(false);
  let cancelling = $state(false);
  let stageGeneration = 0;
  let activeStageRequestId = '';
  let stagedStageRequestId = '';
  let stageRequestSerial = 0;
  // #431: `confirming` shows the install/skip choice surface;
  // `currentVersion` is the running build (best-effort — the banner
  // falls back to version-agnostic strings when it stays empty);
  // `staleSkippedVersion` remembers a candidate declined as stale so the
  // same version is not re-offered (the backend skip marker persists
  // this across launches).
  let confirming = $state(false);
  let currentVersion = $state('');
  let staleSkippedVersion = $state('');

  function newStageRequestId(): string {
    stageRequestSerial += 1;
    return `${Date.now()}-${stageRequestSerial}`;
  }

  // #894: `UpdateCheckOutcome.install` — a `deb` / `rpm` install is owned by a
  // system package manager, so the banner offers the package command and no
  // install buttons instead of downloading an AppImage the plugin cannot
  // apply. `null` means the in-app path, which is every non-Linux-package
  // bundle type.
  // Only the package variants carry `package_url`; narrowing the TYPE as well as
  // the value keeps `.package_url` type-safe instead of asserting past the union.
  type PackageManagedInstall = Extract<UpdateInstall, { kind: 'deb' | 'rpm' }>;
  const packageManaged = $derived<PackageManagedInstall | null>(
    update !== null && update.install.kind !== 'in-app' ? update.install : null
  );
  // The asset file name the release publishes for this flavour — the command
  // in the notice has to name the file the user actually downloaded.
  const packageAssetName = $derived(
    packageManaged === null
      ? ''
      : packageManaged.package_url.slice(packageManaged.package_url.lastIndexOf('/') + 1)
  );

  // 4.7.0 (issue #678): the candidate comes from the backend, which resolves
  // `config.updates.channel`; the immediate JS `downloadAndInstall()` below
  // downloads from the plugin's static `plugins.updater.endpoints` entry
  // (pinned to the stable manifest), so it is offered on Stable only.
  //
  // `configStore` is hydrated HERE rather than assumed: the layout mounts this
  // banner from the start, while boot loads the config on its own schedule, so
  // nothing guarantees the store holds the user's persisted channel by the time
  // this renders. Reading the mirror's default (`stable`) would offer the
  // stable-only JS path on a Beta install.
  let channelResolved = $state(false);
  const isBeta = $derived($configStore.updates.channel === 'beta');
  const channelLabel = $derived(
    isBeta ? t('update.channelBeta') : t('update.channelStable')
  );

  // #977: the channel the banner's current candidate was resolved with.
  // `check_for_update` reads `config.updates.channel` from disk on every
  // call, so a switch in Settings has to be followed by a fresh check:
  // otherwise the previous channel's candidate stays on offer for up to a
  // day, and the version staged at quit time can differ from the one the
  // quit-time confirm row showed.
  let checkedChannel = $state('');

  let isStaleSkipped = $derived(
    update !== null && staleSkippedVersion !== '' && staleSkippedVersion === update.version
  );

  // #678: the backend's check also returns the manifest's release notes and
  // publish date. The banner is a one-line strip, so they surface as its
  // tooltip instead of as another row.
  const updateTooltip = $derived(
    [update?.notes, update?.pub_date].filter((part): part is string => Boolean(part)).join('\n\n')
  );

  // Generation of the newest update check (see `checkForUpdate`): a response
  // that arrives after a newer check started belongs to a candidate the
  // banner has already moved on from.
  let checkGen = 0;

  function checkForUpdate(source: 'startup' | 'periodic' | 'channel-switch' = 'startup') {
    // #940: a periodic tick skips while another check is unresolved. The
    // backend now fails a hung endpoint within 30 s, but the tick must not
    // stack on top of a check that is already in flight — that is what pinned
    // a blocking-pool thread per tick while an endpoint hung.
    if (source === 'periodic' && checkInFlight) return;
    // #977: remember the channel this check runs against so the effect below
    // can tell a Settings switch apart from the hydration flip. Before
    // hydration the store still holds the mirror's default, so recording
    // that would make the hydrated value look like a user change — and the
    // backend reads the channel from disk, so this check's candidate already
    // belongs to the persisted channel.
    if (channelResolved) checkedChannel = $configStore.updates.channel;
    // The channel switch starts a second check while the first is still in
    // flight, and the older response can land last — it must not overwrite
    // the candidate that replaced it (#977 review).
    const gen = ++checkGen;
    // The backend resolves the configured channel into the endpoint list —
    // the plugin's JS `check()` cannot take endpoints and is hard-wired to
    // the static stable entry (issue #678).
    checkInFlight = true;
    invoke<UpdateCheckOutcome | null>('check_for_update')
      .then((u) => {
        if (gen !== checkGen) return;
        if (u) {
          // A new candidate deserves its own verdict — forget a stale
          // skip recorded for a previous version.
          if (!update || update.version !== u.version) {
            staleSkippedVersion = '';
            confirming = false;
            // #597: a dismissal is scoped to the version it dismissed.
            // `dismissed` gates rendering, so leaving it set would make the
            // 24h re-check unable to ever surface a newer release in a
            // long-running session. The same version stays dismissed.
            dismissed = false;
          }
          update = u;
        } else if (!staging && !stagedVersion) {
          // The running build is current: a banner with no candidate behind
          // it must go away rather than keep offering the old version. A
          // stage in flight, or a payload already staged, keeps it instead:
          // the strip owns the only "Cancel stage" affordance, and the
          // payload installs at quit whether or not the candidate is still
          // offered — a channel switch can take the candidate away while the
          // staged bytes stay, so they have to stay cancellable.
          update = null;
        }
      })
      .catch((e) => {
        // Offline / unreachable endpoint / mismatched pubkey etc. — never
        // surface a failed update check to the user, whether at startup
        // or from a background timer. A check that times out (#940) lands
        // here too, which is the point: it settles rather than hanging.
        console.error('[UPDATER] check failed:', e);
      })
      .finally(() => {
        // #940: release the in-flight guard on every exit, success or
        // failure, so a bounded check that timed out does not wedge the
        // 24h tick off permanently.
        if (gen === checkGen) checkInFlight = false;
      });
  }

  // #977: a channel switch in Settings republishes the persisted document
  // into `configStore` (`saveConfig`/`updateConfig`), and that is the signal
  // this banner needs — the backend re-reads the channel per command, so no
  // new backend event is required.
  $effect(() => {
    const channel = $configStore.updates.channel;
    // A stage or a download in flight owns the banner: its cancel
    // affordance lives in it, so the switch is picked up as soon as they
    // settle rather than tearing the banner out from under the user.
    const busy = staging || downloading;
    if (!channelResolved) return;
    if (checkedChannel === '') {
      // The first check ran before hydration: adopt the hydrated channel as
      // the baseline instead of re-checking against a value that only just
      // arrived from disk.
      checkedChannel = channel;
      return;
    }
    if (channel === checkedChannel || busy) return;
    // A candidate from the channel the user just left must not survive the
    // switch (nor a dismissal scoped to it) — but a staged payload does
    // outlive it, and the re-check below decides what to offer afterwards.
    staleSkippedVersion = '';
    confirming = false;
    dismissed = false;
    if (!stagedVersion) update = null;
    checkForUpdate('channel-switch');
  });

  onMount(() => {
    // Point-of-use hydration (see above), in the two orders this banner can
    // find the store:
    //  - already hydrated (`configHydrated`) — boot went through the store, so
    //    the channel is authoritative now and the gate opens on the first paint
    //    instead of behind a redundant re-read;
    //  - not hydrated — `loadConfig` is the store's own entry point and caches
    //    an in-flight promise, so this joins boot's read rather than racing it,
    //    and never rejects (it falls back to the defaults and logs).
    if (get(configHydrated)) channelResolved = true;
    else loadConfig().finally(() => (channelResolved = true));
    // Best-effort running version for the visible version pair; the banner
    // still works version-agnostically if this fails.
    getVersion().then((v) => (currentVersion = v)).catch(() => {});
    checkForUpdate();
    // #940: the tick goes through the `periodic` source so it steps over a
    // check that is still in flight instead of stacking another one.
    const interval = setInterval(() => checkForUpdate('periodic'), CHECK_INTERVAL_MS);
    // #590: staging progress. `listen()` resolves asynchronously, so an
    // unmount before it does must release the subscription immediately —
    // the `destroyed` guard the other listener sites in this app use.
    let destroyed = false;
    let unlistenStage: UnlistenFn | null = null;
    listen<StageProgressEvent>('update-stage-progress', (event) => {
      const requestId = event.payload.request_id ?? '';
      if (
        requestId &&
        requestId !== activeStageRequestId &&
        requestId !== stagedStageRequestId
      ) return;
      // Issue #765: the payload's byte counts are plain JS numbers (the Rust
      // side overrides ts-rs's `bigint` default with `number`); narrow
      // defensively at the boundary anyway.
      stageDownloaded = Number(event.payload.downloaded);
      stageTotal = event.payload.total === null ? null : Number(event.payload.total);
    }).then((fn) => {
      if (destroyed) fn();
      else unlistenStage = fn;
    });
    return () => {
      destroyed = true;
      clearInterval(interval);
      if (unlistenStage) unlistenStage();
    };
  });

  const progress = $derived(
    totalBytes > 0 ? Math.min(downloadedBytes / totalBytes, 1) : 0
  );

  // #590: whole-percent position of the deferred stage, or `null` when the
  // payload size is unknown — the row then renders its indeterminate copy
  // instead of a percentage that would be a guess.
  const stagePercent = $derived(
    stageTotal !== null && stageTotal > 0
      ? Math.min(Math.round((stageDownloaded / stageTotal) * 100), 100)
      : null
  );

  // #737: which byte-level position is on screen, if any. The deferred stage
  // keeps the precedence the banner's single status chain gave it, and the
  // rows those branches used to shadow stay suppressed so the strip never
  // shows two conflicting lines.
  const stageProgress = $derived(staging && !stageAborted);
  const downloadProgress = $derived(
    downloading && !stageProgress && !stagedVersion && !confirming && !isStaleSkipped
  );

  // #737: the progressbar's accessible name — the update it belongs to.
  // Deliberately independent of the percentage so assistive tech reads the
  // position on demand instead of being told on every emitted tick.
  const progressLabel = $derived(
    update ? t('update.available', { version: update.version }) : ''
  );

  async function downloadAndInstall() {
    if (!update || downloading) return;
    downloading = true;
    error = '';
    downloadedBytes = 0;
    totalBytes = 0;
    try {
      // The banner's candidate came from the backend; this path needs the
      // plugin's own update handle, so it re-resolves it here. Offered on the
      // Stable channel only, where the plugin's static endpoint entry and the
      // channel's resolved list are the same manifest (issue #678).
      const candidate = await check();
      if (!candidate) {
        // The release vanished between the banner's check and this click:
        // drop the banner instead of offering an install that cannot run.
        update = null;
        downloading = false;
        return;
      }
      await candidate.downloadAndInstall((event) => {
        if (event.event === 'Started' && event.data.contentLength) {
          totalBytes = event.data.contentLength;
        } else if (event.event === 'Progress') {
          downloadedBytes += event.data.chunkLength;
        }
      });
      // Update is staged; relaunch so the new version takes effect.
      await invoke('relaunch_app');
    } catch (e) {
      console.error('[UPDATER] downloadAndInstall failed:', e);
      error = String(e);
      downloading = false;
    }
  }

  // #431: open the quit-time confirmation surface (candidate-vs-current
  // versions with an install/skip choice) instead of staging blindly.
  // The JS plugin API can't defer — `downloadAndInstall()` applies the
  // payload immediately on Windows — so the actual staging still runs
  // Rust-side (`updater_bg::stage_deferred_update` on confirmation).
  async function openQuitConfirm() {
    if (!update || staging || confirming || downloading) return;
    error = '';
    try {
      currentVersion = await getVersion();
    } catch (e) {
      console.error('[UPDATER] getVersion failed:', e);
      currentVersion = '';
    }
    confirming = true;
  }

  // Skip choice before anything is staged: nothing pending, nothing to
  // undo — just leave the banner on its plain update offer.
  function cancelQuitConfirm() {
    confirming = false;
  }

  function dismissPrompt() {
    if (stagedVersion) return;
    dismissed = true;
  }

  // Stages the deferred update Rust-side and holds it until the process
  // exits (`updater_bg::install_pending_on_exit` on RunEvent::Exit).
  // `force` is true only from the stale-skipped surface, where the user
  // confirmed the install knowing both versions.
  async function stageForQuit(force: boolean) {
    if (!update || staging || downloading) return;
    const requestId = newStageRequestId();
    // The layout must own the request before IPC starts. A full unresolved
    // tracker refuses the request instead of creating an untracked stage that
    // could later complete after its cancellation tombstone was lost.
    if (onStageStart && !onStageStart(requestId)) return;
    const generation = ++stageGeneration;
    activeStageRequestId = requestId;
    stagedStageRequestId = '';
    staging = true;
    stageAborted = false;
    stageDownloaded = 0;
    stageTotal = null;
    error = '';
    try {
      const outcome = await invoke<StageDeferredOutcome>('stage_deferred_update', {
        force,
        requestId
      });
      if (generation !== stageGeneration) {
        // A settled non-success command is the request-specific terminal
        // acknowledgement for a cancel that arrived first. Keep the filter
        // for a staged result: its completion event (queued or already seen)
        // owns acknowledgement of that success path.
        if (!outcome.staged) onStageCancellation?.(requestId, false);
        return;
      }
      // Backend truth for the running version — always populated, so the
      // staged state can show both versions unconditionally.
      currentVersion = outcome.current;
      if (outcome.staged) {
        stagedVersion = outcome.staged;
        stagedStageRequestId = requestId;
        activeStageRequestId = '';
        confirming = false;
        staleSkippedVersion = '';
      } else if (outcome.skipped === 'cancelled' || stageAborted) {
        // The backend generation already dropped the bytes. This settled
        // request is now safe for the layout to release its tombstone.
        onStageCancellation?.(requestId, false);
        return;
      } else if (outcome.skipped === 'current') {
        // #957: nothing to do — the manifest no longer offers the version
        // this banner cached (a re-cut or rolled-back release), so there is
        // no update to install and no stale decline to report. Drop the
        // candidate (the banner goes with it) instead of rendering the
        // stale-skip copy with an "Install anyway" button that would only
        // repeat the same no-op.
        staleSkippedVersion = '';
        confirming = false;
        update = null;
        onStageCancellation?.(requestId, false);
      } else {
        // Declined as stale (backend recorded a skip marker, so a retry
        // short-circuits without re-downloading): show the skipped
        // state with an explicit install-anyway choice instead of
        // re-offering the plain install prompt.
        staleSkippedVersion = update.version;
        confirming = false;
        onStageCancellation?.(requestId, false);
      }
    } catch (e) {
      if (generation !== stageGeneration) {
        // A failed command cannot emit success. Its settlement is therefore
        // the terminal acknowledgement that makes suppression removable.
        onStageCancellation?.(requestId, false);
        return;
      }
      console.error('[UPDATER] stage_deferred_update failed:', e);
      error = String(e);
      onStageCancellation?.(requestId, false);
    } finally {
      if (generation === stageGeneration) {
        staging = false;
        stageAborted = false;
        activeStageRequestId = '';
      }
    }
  }

  async function confirmQuitInstall() {
    await stageForQuit(false);
  }

  async function installStaleAnyway() {
    await stageForQuit(true);
  }

  // #711 cancellation is final across every asynchronous edge. Advancing the
  // generation and recording the request id happen before awaiting either IPC
  // command, so the backend can bind the cancel to this exact request and the
  // layout can suppress a completion already queued for the webview.
  async function cancelStage() {
    if (cancelling) return;
    cancelling = true;
    error = '';
    const requestId = staging ? activeStageRequestId : stagedStageRequestId;
    const generationBeforeCancel = stageGeneration;
    stageGeneration += 1;
    if (staging) stageAborted = true;
    if (requestId) onStageCancellation?.(requestId, true);
    try {
      const outcome = await invoke<CancelDeferredOutcome>('cancel_deferred_update', { requestId });
      // Every successful response leaves the request tombstone in place:
      // `idle`/`cancelled` are acknowledged by the older stage command's
      // terminal result, while `already-completed` may still have a queued
      // completion event that must be consumed before removal is safe.
      if (outcome.state === 'already-completed') {
        console.debug('[UPDATER] deferred stage completed before cancellation');
      }
      stagedVersion = '';
      activeStageRequestId = '';
      stagedStageRequestId = '';
      staging = false;
      stageAborted = false;
      stageDownloaded = 0;
      stageTotal = null;
      confirming = false;
      // #977 review: a staged payload keeps the banner (and its candidate)
      // alive across a channel switch, so the payload can be the only reason
      // a candidate from the channel the user left is still on screen. With
      // the payload gone, the offer is re-resolved against the current
      // channel.
      checkForUpdate();
    } catch (e) {
      // IPC failure means the backend never confirmed the interlock. Restore
      // this generation so the original command can still publish truthful
      // completion state instead of leaving the banner permanently busy.
      stageGeneration = generationBeforeCancel;
      if (staging) stageAborted = false;
      if (requestId) onStageCancellation?.(requestId, false);
      console.error('[UPDATER] cancel_deferred_update failed:', e);
      error = String(e);
    } finally {
      cancelling = false;
    }
  }
</script>

{#if update && !dismissed}
  <div
    class="update-banner update-banner--docked"
    role="region"
    aria-label={t('update.available', { version: update.version })}
    title={updateTooltip}
  >
    <div class="update-info" role="status">
      <span class="update-title">{t('update.available', { version: update.version })}</span>
      <!-- #737: only discrete stage transitions live in the live region. -->
      {#if stagedVersion && !stageProgress}
        <span class="update-staged">
          {currentVersion
            ? t('update.stagedVsCurrent', { staged: stagedVersion, current: currentVersion })
            : t('update.stagedQuit', { version: stagedVersion })}
        </span>
      {:else if confirming && !stageProgress}
        <span class="update-confirm">
          {currentVersion
            ? t('update.confirmQuitInstall', { staged: update.version, current: currentVersion })
            : t('update.confirmQuitInstallUnknown', { staged: update.version })}
        </span>
      {:else if packageManaged}
        <span class="update-package-note">
          {packageManaged.kind === 'deb'
            ? t('update.packageManagedDeb', { version: update.version })
            : t('update.packageManagedRpm', { version: update.version })}
        </span>
      {:else if isStaleSkipped && !stageProgress}
        <span class="update-stale">
          {currentVersion
            ? t('update.staleSkipped', { staged: staleSkippedVersion, current: currentVersion })
            : t('update.staleSkippedUnknown', { staged: staleSkippedVersion })}
        </span>
      {:else if error && !stageProgress && !downloadProgress}
        <span class="update-error">{t('update.downloadFailed', { error })}</span>
      {/if}
    </div>

    <!-- Meta stays outside the live region: a version pair and channel are
         stable facts, not announcements. -->
    <div class="update-meta">
      <Badge tone={isBeta ? 'warning' : 'neutral'}>{channelLabel}</Badge>
      {#if isBeta}
        <span class="update-beta">{t('update.betaOnQuitOnly')}</span>
      {/if}
      {#if currentVersion}
        <span class="update-versions">{t('update.versionPair', { current: currentVersion, next: update.version })}</span>
      {/if}
    </div>

    {#if update.notes}
      <details class="update-details">
        <summary>{t('update.releaseNotes')}</summary>
        <p>{update.notes}</p>
      </details>
    {/if}

    {#if stageProgress}
      <span
        class="update-progress"
        role="progressbar"
        aria-label={progressLabel}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={stagePercent ?? undefined}
      >
        {stagePercent === null
          ? t('update.preparing')
          : t('update.stagingProgress', { percent: stagePercent })}
      </span>
    {:else if downloadProgress}
      <span
        class="update-progress"
        role="progressbar"
        aria-label={progressLabel}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={totalBytes > 0 ? Math.round(progress * 100) : undefined}
      >
        {totalBytes > 0
          ? `${Math.round(progress * 100)}% (${Math.round(downloadedBytes / 1024 / 1024)}/${Math.round(totalBytes / 1024 / 1024)} MB)`
          : t('update.preparing')}
      </span>
    {/if}

    {#if packageManaged}
      <div class="update-package">
        <a
          class="update-package-link"
          href={packageManaged.package_url}
          target="_blank"
          rel="noopener noreferrer"
          download
        >
          {packageAssetName}
        </a>
        <code class="update-package-cmd">
          {packageManaged.kind === 'deb'
            ? t('update.packageManagerInstallDeb', { file: packageAssetName })
            : t('update.packageManagerInstallRpm', { file: packageAssetName })}
        </code>
      </div>
    {:else}
      <div class="update-actions">
        {#if channelResolved && !isBeta}
          <Button
            variant="outline"
            size="sm"
            class="update-action"
            onclick={downloadAndInstall}
            disabled={downloading || staging}
            loading={downloading}
          >
            {downloading ? t('update.downloading') : t('update.downloadAndInstall')}
          </Button>
        {/if}
        {#if staging || stagedVersion}
          <Button
            variant="ghost"
            size="sm"
            class="update-action"
            onclick={cancelStage}
            disabled={cancelling || stageAborted}
          >
            {t('update.cancelStage')}
          </Button>
        {:else if confirming}
          <Button
            variant="ghost"
            size="sm"
            class="update-action"
            onclick={confirmQuitInstall}
            disabled={downloading}
          >
            {t('update.installOnQuit')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            class="update-action"
            onclick={cancelQuitConfirm}
            disabled={downloading}
          >
            {t('common.dismiss')}
          </Button>
        {:else if isStaleSkipped}
          <Button
            variant="ghost"
            size="sm"
            class="update-action"
            onclick={installStaleAnyway}
            disabled={downloading}
          >
            {t('update.installAnyway')}
          </Button>
        {:else}
          <Button
            variant="ghost"
            size="sm"
            class="update-action"
            onclick={openQuitConfirm}
            disabled={downloading}
          >
            {t('update.installOnQuit')}
          </Button>
        {/if}
      </div>
    {/if}

    <span class="dismiss-wrap">
      <IconButton
        icon="close"
        size="sm"
        label={t('update.dismissAria')}
        title={t('common.dismiss')}
        onclick={dismissPrompt}
        disabled={downloading || staging || Boolean(stagedVersion)}
      />
    </span>
  </div>
{/if}

<style>
  .update-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-3);
    row-gap: var(--sp-1);
    max-width: calc(100% - var(--sp-6));
    padding: var(--sp-2) var(--sp-3);
    background: var(--bg-elevated);
    border: 1px solid var(--accent);
    border-radius: var(--r-lg);
    box-shadow: var(--shadow-update-banner);
  }
  /* #951: the banner is docked, never floating over the top chrome. Centred
     at `top: var(--sp-3)` it sat on the Dashboard header's icon row at the
     default window, so the theme, logs, diagnostics, settings and about
     buttons were unclickable while an update was offered. The bottom edge
     follows the `.playback-toast` convention in `+layout.svelte` — no layout
     space reserved, no chrome covered — and the z-index stays below that
     toast so a playback error still wins.
    The inset is coupled to the two bottom-centre surfaces this app owns, so
    moving either one means revisiting it: `LogViewer`'s `.jump-latest`
    (`bottom: 12px`, 33px tall — 26px in compact density) and
    `+layout.svelte`'s `.playback-toast` (`bottom: 24px`, ~44px tall, whose
    padding is literal px rather than tokens). Docking at `--sp-3` put the
    banner straight over the jump-latest's hit target. Measured in a browser
    at 600x750 and 400x500, en and de, default and compact density: the
    banner clears the jump-latest by 11px (default) / 4px (compact), touches
    the toast only in compact density (where the toast still paints above
    it), and the centre of the jump-latest button hit-tests to the button
    itself in all four window/density combinations. */
  .update-banner--docked {
    position: fixed;
    bottom: calc(var(--sp-10) + var(--sp-1));
    left: 50%;
    transform: translateX(-50%);
    z-index: var(--z-update-banner);
  }
  .update-info {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    flex: 1 1 auto;
    min-width: 0;
  }
  .update-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
  }
  .update-versions {
    font-size: var(--fs-xs);
    color: var(--fg-muted);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .update-details {
    flex-basis: 100%;
    min-width: 0;
    font-size: var(--fs-xs);
    color: var(--fg-muted);
  }
  .update-details summary {
    cursor: pointer;
    font-weight: 600;
    color: var(--fg-subtle);
    min-height: 24px;
  }
  .update-details p {
    margin: var(--sp-1) 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .update-title {
    font-size: var(--fs-sm);
    font-weight: 700;
    color: var(--fg);
  }
  /* #950: every info row is one line in the strip — a long release title or
     beta note is cut with an ellipsis rather than wrapping the banner into a
     tall block or spilling past its rounded border. The error row is
     deliberately left wrapping: its message is diagnostic and has to stay
     readable. */
  .update-title,
  .update-progress,
  .update-confirm,
  .update-stale,
  .update-beta,
  .update-staged {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .update-progress {
    font-size: var(--fs-xs);
    color: var(--fg-muted);
  }
  .update-confirm {
    font-size: var(--fs-xs);
    color: var(--fg-muted);
  }
  .update-stale {
    font-size: var(--fs-xs);
    color: var(--fg-muted);
  }
  .update-beta {
    font-size: var(--fs-xs);
    color: var(--fg-muted);
  }
  .update-package-note {
    font-size: var(--fs-xs);
    color: var(--fg-muted);
  }
  /* #894: the apt/rpm notice replaces the button group. It yields to the
     strip the same way `.update-actions` does, so the asset link and the
     command wrap onto a second row rather than spilling past the border. */
  .update-package {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    row-gap: var(--sp-1);
  }
  .update-package-link {
    font-size: var(--fs-sm);
    color: var(--accent);
  }
  .update-package-cmd {
    padding: var(--sp-1) var(--sp-2);
    font-size: var(--fs-xs);
    color: var(--fg-muted);
    background: var(--bg-base);
    border: 1px solid var(--fg-muted);
    border-radius: var(--r-sm);
  }
  .update-error {
    font-size: var(--fs-xs);
    color: var(--danger);
  }
  .update-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    row-gap: var(--sp-1);
  }
  /* The banner sits over content, so its actions get the larger 44px target
     required by the platform guidance; the dismiss control keeps 32px. */
  .update-actions :global(.update-action) {
    min-height: 44px;
  }
  /* #903: the banner's actions take their box from `.btn-sm` and their look
     from `.btn-secondary` / `.btn-quiet` in `app.css`. `.download-btn` and
     `.quit-btn` each re-declared padding here, so the same "secondary action"
     rendered at a different height and radius from the Dashboard's refresh and
     snooze-resume buttons — and `.quit-btn`'s hover was a third mechanism
     beside `btn-secondary`'s and the refresh button's (since removed)
     `filter: brightness()`. */
  .update-staged {
    font-size: var(--fs-xs);
    color: var(--success);
  }
  /* #960: the dismiss target rides the small-control token, so it keeps a
     32px hit target in both densities. */
  .dismiss-wrap {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }
  .dismiss-wrap :global(.ui-icon-btn) {
    width: var(--ctl-h-sm);
    height: var(--ctl-h-sm);
  }
</style>
