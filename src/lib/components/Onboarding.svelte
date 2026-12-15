<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, onDestroy } from 'svelte';
  import { loadConfig, mergeWizardConfig, saveConfig, configStore, redirectUriFor } from '#lib/stores/config';
  import type { AppConfig, DeviceCodeResponse } from '#lib/types';
  import type { SourceHealthReport } from '#lib/types-generated/SourceHealthReport';
  import type { TestStatusResult } from '#lib/types-generated/TestStatusResult';
  import { currentView } from '#lib/stores/app';
  import { authFlow, setSpotifyPhase, setTeamsPhase, setTeamsDeviceCode, expiresAtFromResponse, resetSpotifyAuthFlow, resetTeamsAuthFlow, teamsPollMutex, pollTeamsAuth } from '#lib/stores/authFlow.svelte';
  import { useAuthListeners } from '#lib/utils/useAuthListeners';
  import { devLog } from '#lib/utils/dev';
  import Logo from './Logo.svelte';
  import DeviceCodeBox from './DeviceCodeBox.svelte';
  import { t } from '#lib/i18n';

  /**
   * V6-07b: two-step, local-first onboarding.
   *
   * 1. **Where should we listen?** — `This computer` (the OS media-session
   *    source: Windows SMTC / Linux MPRIS, probed through `get_source_health`)
   *    is the recommended, zero-click default; `Spotify account` is optional
   *    and keeps the existing credential + manual-URL sign-in unchanged.
   * 2. **Connect Microsoft Teams** — the device-code flow, a Copy button for
   *    the code, a read-only `test_status` dry run, then Finish.
   *
   * There is deliberately no third step: the status template, poll interval
   * and launch-at-login live in Settings only. Finish merges into the stored
   * config (#531/#542) and writes only the playback source — plus the Spotify
   * client id when the Spotify branch was actually used.
   */
  const TOTAL_STEPS = 2;

  type SourceChoice = 'system' | 'spotify';
  type CopyState = 'idle' | 'ok' | 'failed';

  let step = $state(1);
  let spotifyClientId = $state('');
  let spotifyClientSecret = $state('');
  let spotifyConnected = $derived(authFlow.spotify.phase === 'done');
  let spotifyUsername = $state('');
  let spotifyManualUrl = $state('');
  let spotifyWaiting = $derived(authFlow.spotify.phase === 'waiting');
  let spotifyAuthError = $derived(authFlow.spotify.error ?? '');

  // Device-code state lives in the authFlow store (set via
  // setTeamsDeviceCode) so Onboarding and Settings render the same
  // code/verification URI — see issue #157.
  let teamsUserCode = $derived(authFlow.teams.userCode);
  let teamsVerificationUrl = $derived(authFlow.teams.verificationUrl);
  let teamsDeviceCode = $derived(authFlow.teams.deviceCode);
  let teamsConnected = $derived(authFlow.teams.phase === 'done');
  let teamsPolling = $derived(authFlow.teams.phase === 'waiting');
  let teamsAuthError = $derived(authFlow.teams.error ?? '');

  // Device-code expiry countdown (issue #429). The 1s ticker only runs
  // while a live code is waiting; $effect cleanup clears the interval on
  // unmount, independent of the onMount/onDestroy listener guard (#392).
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

  // V6-07b: source choice + its bounded, truthful health report.
  let sourceChoice = $state<SourceChoice>('system');
  // A late-arriving probe must never yank a choice the user already made.
  let sourceTouched = $state(false);
  let health = $state<SourceHealthReport | null>(null);
  let healthLoading = $state(true);
  let healthFailed = $state(false);

  // Read-only Test-my-status dry run (V6-07 PR 1 backend).
  let testing = $state(false);
  let testResult = $state<TestStatusResult | null>(null);
  let testFailure = $state('');

  // Clipboard confirmation for the device code (aria-live).
  let copyState = $state<CopyState>('idle');

  let validationError = $state('');
  let isFinishing = $state(false);
  // #967: whether this install is already configured. The wizard is reachable
  // by returning users (Settings' "Run onboarding", Dashboard's goToSetup, the
  // boot probe's fail-open path), and their only exit today was to complete
  // both sign-ins or quit the app — with a Spotify client secret they cannot
  // read back, that is a dead end. Probed from `is_onboarding_complete()`, the
  // same verdict the boot gate uses, so a first-run install (nothing to go
  // back to) keeps its one-way flow.
  let alreadyComplete = $state(false);
  // Issue #862: surface the macOS playback-source limitation. The OS
  // media-session source (Windows SMTC / Linux MPRIS) has no implementation on
  // macOS — Apple has no public API for another app's now-playing — so the
  // wizard tells macOS users up front that Spotify is the only working source
  // here. Detected from `navigator.userAgent` (the same heuristic
  // Settings.svelte uses for the platform modifier) and used only as the
  // fallback default while the real answer (get_source_health) is in flight.
  let isMacPlatform = $state(false);
  // #394: in-flight guards — set BEFORE the first await so a double-click
  // cannot start two flows. Mirrors Settings.svelte / Reconnect.svelte.
  let spotifyConnecting = $state(false);
  let teamsConnecting = $state(false);
  // #545: in-flight guard for the manual-URL submit.
  let manualSubmitBusy = $state(false);
  // #615: `useAuthListeners` now returns its teardown synchronously and
  // handles the #392 unmount-while-registering race internally, so the
  // call site only holds the handle (no `destroyed` flag).
  let unlistenAuth: (() => Promise<void>) | null = null;

  // #387: after a step change the removed Continue button drops focus to
  // <body> — move it to the new step heading (tabindex -1, no visual change).
  function focusStepHeading() {
    requestAnimationFrame(() => {
      document.getElementById('onboarding-step-heading')?.focus();
    });
  }

  function goToDashboard() {
    devLog('[ONBOARDING] goToDashboard: leaving the wizard for the dashboard');
    currentView.set('dashboard');
  }

  /** The OS media-session source cannot work on this machine. */
  let systemUnsupported = $derived(
    health
      ? !health.system_source_supported || health.system.state === 'unsupported'
      : isMacPlatform
  );

  /**
   * Spotify is usable for the Spotify branch. `authFlow` is the live answer
   * (it flips the moment the OAuth flow completes); `get_source_health` is the
   * stored answer for a returning user whose session predates this mount. A
   * waiting flow is never "ready" — its tokens are what the flow is fetching.
   */
  let spotifyReady = $derived(
    spotifyConnected || (health?.spotify.state === 'ready' && !spotifyWaiting)
  );

  /** Continue is gated only by the branch the user actually selected. */
  let canContinue = $derived(
    sourceChoice === 'system' ? !systemUnsupported : spotifyReady
  );

  function chooseSource(choice: SourceChoice) {
    if (choice === 'system' && systemUnsupported) return;
    sourceTouched = true;
    sourceChoice = choice;
    validationError = '';
    devLog('[ONBOARDING] sourceChoice=', choice);
  }

  /** The label under the system radio: bounded and never aspirational. */
  function systemHealthLabel(): string {
    if (healthLoading) return t('onboarding.sourceHealthChecking');
    if (healthFailed || !health) return t('onboarding.sourceHealthUnavailable');
    switch (health.system.state) {
      case 'ready':
        return t('onboarding.sourceHealthReady');
      case 'no_session':
        return t('onboarding.sourceHealthNoSession');
      case 'unsupported':
        return t('onboarding.sourceHealthUnsupported');
      case 'error':
        return t('onboarding.sourceHealthError', { detail: health.system.detail ?? '' });
      default:
        return t('onboarding.sourceHealthUnavailable');
    }
  }

  function spotifyHealthLabel(): string {
    return spotifyReady
      ? t('onboarding.spotifySourceReady')
      : t('onboarding.spotifySourceNotConfigured');
  }

  async function loadSourceHealth() {
    healthLoading = true;
    healthFailed = false;
    try {
      const report = await invoke<SourceHealthReport>('get_source_health');
      health = report;
      devLog(
        '[ONBOARDING] get_source_health: supported=',
        report.system_source_supported,
        'system=',
        report.system.state,
        'spotify=',
        report.spotify.state
      );
    } catch (e) {
      console.warn('[ONBOARDING] get_source_health failed:', e);
      health = null;
      healthFailed = true;
    } finally {
      healthLoading = false;
    }
    // Default selection: `This computer` wherever the platform can do it
    // (zero clicks on the recommended path), Spotify only where it cannot.
    if (!sourceTouched) {
      const supported = health
        ? health.system_source_supported
        : !isMacPlatform;
      sourceChoice = supported ? 'system' : 'spotify';
      devLog('[ONBOARDING] default sourceChoice=', sourceChoice);
    }
  }

  function continueToTeams() {
    if (!canContinue) {
      validationError =
        sourceChoice === 'spotify' ? t('validation.spotifyRequired') : '';
      return;
    }
    validationError = '';
    step = 2;
    devLog('[ONBOARDING] step changed to 2');
    focusStepHeading();
  }

  onMount(() => {
    devLog('[ONBOARDING] onMount: ENTRY');
    // Issue #862: detect the host platform once at mount. It is only the
    // pre-probe fallback for macOS (get_source_health is the real answer).
    isMacPlatform = /mac/i.test(navigator.userAgent ?? '');
    devLog('[ONBOARDING] onMount: isMacPlatform=', isMacPlatform);
    unlistenAuth = useAuthListeners({
      onSpotifyComplete: () => {
        devLog('[ONBOARDING] EVENT: spotify-auth-complete received');
        setSpotifyPhase('done');
        validationError = '';
        devLog('[ONBOARDING] EVENT: setSpotifyPhase(done), validationError cleared');
      },
      onSpotifyFailed: (payload) => {
        console.error('[ONBOARDING] EVENT: spotify-auth-failed received:', payload);
        setSpotifyPhase('error', String(payload));
        devLog('[ONBOARDING] EVENT: setSpotifyPhase(error)');
      },
      onTeamsComplete: () => {
        devLog('[ONBOARDING] EVENT: teams-auth-complete received');
        setTeamsPhase('done');
        validationError = '';
        devLog('[ONBOARDING] EVENT: setTeamsPhase(done), validationError cleared');
      },
      onTeamsFailed: (payload) => {
        console.error('[ONBOARDING] EVENT: teams-auth-failed received:', payload);
        setTeamsPhase('error', String(payload));
        devLog('[ONBOARDING] EVENT: setTeamsPhase(error)');
      }
    });
    devLog('[ONBOARDING] onMount: listeners registered');

    // #531/#542: the wizard is reachable by RETURNING users (Dashboard's
    // goToSetup, Settings' "Run onboarding", Reconnect), so it must show
    // their stored Spotify client id rather than an empty field — and
    // `finish()` merges into that same stored config instead of replacing it.
    // The prefill is awaited inside an IIFE rather than by making the
    // `onMount` callback `async`: Svelte treats an async callback's returned
    // promise as a teardown function (#392), and the listener registration
    // above must stay synchronous.
    void (async () => {
      try {
        const loaded = await loadConfig();
        spotifyClientId = loaded.spotify.client_id;
        devLog('[ONBOARDING] onMount: prefilled from stored config');
      } catch (e) {
        // `loadConfig` already falls back to `defaultConfig` and never
        // rejects; this guard only keeps a future change from breaking the
        // wizard silently. Prefill is display-only — `finish()` re-reads.
        console.warn('[ONBOARDING] onMount: config prefill failed:', e);
      }

      // #967: separate from the config prefill on purpose — a failed probe
      // must leave the wizard one-way rather than offer a way out of
      // first-run setup.
      try {
        alreadyComplete = await invoke<boolean>('is_onboarding_complete');
        devLog('[ONBOARDING] onMount: is_onboarding_complete=', alreadyComplete);
      } catch (e) {
        console.warn('[ONBOARDING] onMount: onboarding-complete probe failed:', e);
        alreadyComplete = false;
      }
    })();

    // V6-07b: the source choice's health, probed once on entry to step 1.
    void loadSourceHealth();
  });

  onDestroy(() => {
    devLog('[ONBOARDING] onDestroy: cleaning up listeners');
    if (unlistenAuth) void unlistenAuth();
    devLog('[ONBOARDING] onDestroy: listeners cleaned up');
  });

  async function connectSpotify() {
    validationError = '';

    // Input validation: spotifyClientId and spotifyClientSecret are required.
    // Spotify Client IDs are 32 hex characters (e.g. "3abc...def0").
    // Client secrets from the developer dashboard are typically 32+ chars.
    if (!spotifyClientId.trim()) {
      console.error('[ONBOARDING] connectSpotify: validation failed - client_id is empty');
      validationError = t('validation.clientIdRequired');
      return;
    }
    if (!/^[A-Za-z0-9]{32}$/.test(spotifyClientId.trim())) {
      console.error('[ONBOARDING] connectSpotify: validation failed - client_id format invalid');
      validationError = t('validation.clientIdFormat');
      return;
    }
    if (!spotifyClientSecret.trim()) {
      console.error('[ONBOARDING] connectSpotify: validation failed - client_secret is empty');
      validationError = t('validation.clientSecretRequired');
      return;
    }
    if (spotifyClientSecret.trim().length < 32) {
      console.error('[ONBOARDING] connectSpotify: validation failed - client_secret too short');
      validationError = t('validation.clientSecretTooShort');
      return;
    }

    // #394: in-flight flag set BEFORE the first await blocks double-clicks.
    // Placed after (sync) validation so a failed validation cannot latch
    // the flag and permanently disable the button; no await runs between
    // entry and here, so no interleave window exists.
    if (spotifyConnecting) return;
    spotifyConnecting = true;
    // #421: fresh entry clears this flow's stale phase only; never the sibling's.
    resetSpotifyAuthFlow();
    devLog('[ONBOARDING] connectSpotify: ENTRY');
    devLog('[ONBOARDING] connectSpotify: spotifyClientId.length=', spotifyClientId.length);
    const redirectUri = redirectUriFor($configStore);
    devLog('[ONBOARDING] connectSpotify: redirectUri=', redirectUri);

    setSpotifyPhase('waiting');
    try {
      devLog('[ONBOARDING] connectSpotify: calling invoke start_spotify_auth');
      await invoke('start_spotify_auth', {
        clientId: spotifyClientId,
        clientSecret: spotifyClientSecret,
        redirectUri
      });
      devLog('[ONBOARDING] connectSpotify: invoke SUCCESS');
      devLog('[ONBOARDING] connectSpotify: setSpotifyPhase(waiting)');
    } catch (e) {
      console.error('[ONBOARDING] connectSpotify: invoke FAILED:', e);
      setSpotifyPhase('error', e instanceof Error ? e.message : String(e));
      devLog('[ONBOARDING] connectSpotify: setSpotifyPhase(error)');
    } finally {
      spotifyConnecting = false;
    }

    devLog('[ONBOARDING] connectSpotify: EXIT');
  }

  async function handleManualUrlPaste() {
    // #545: in-flight guard set BEFORE the first await, mirroring the other
    // flow entry points (#394). Without it a double-click (or Enter in the
    // URL field) issued two `complete_spotify_auth_manual` calls and the
    // second consumed an already-used authorization code.
    if (manualSubmitBusy) return;
    manualSubmitBusy = true;
    devLog('[ONBOARDING] handleManualUrlPaste: ENTRY');
    devLog('[ONBOARDING] handleManualUrlPaste: spotifyManualUrl.length=', spotifyManualUrl.length);

    try {
      const extracted = extractCodeFromUrl(spotifyManualUrl);
      devLog('[ONBOARDING] handleManualUrlPaste: extracted code:', extracted ? 'present' : 'null');

      if (extracted) {
        // A prior failure must not survive a success: the
        // `{#if validationError}` block sits outside the phase branches, so
        // a stale "No code found in that URL" used to render above the
        // 'Connected to Spotify' badge.
        validationError = '';
        devLog('[ONBOARDING] handleManualUrlPaste: calling invoke complete_spotify_auth_manual');
        // Pass the OAuth `state` through so the backend can validate it
        // against the stored value (CSRF check) — see issue #162.
        await invoke('complete_spotify_auth_manual', {
          code: extracted.code,
          oauthState: extracted.state
        });
        devLog('[ONBOARDING] handleManualUrlPaste: invoke SUCCESS');

        setSpotifyPhase('done');
        devLog('[ONBOARDING] handleManualUrlPaste: setSpotifyPhase(done)');
      } else {
        devLog('[ONBOARDING] handleManualUrlPaste: no code extracted');
        validationError = t('validation.noCodeInUrl');
      }
    } catch (e) {
      console.error('[ONBOARDING] handleManualUrlPaste: FAILED:', e);
      validationError = e instanceof Error ? e.message : String(e);
    } finally {
      manualSubmitBusy = false;
    }

    devLog('[ONBOARDING] handleManualUrlPaste: EXIT');
  }

  function extractCodeFromUrl(url: string): { code: string; state: string } | null {
    devLog('[ONBOARDING] extractCodeFromUrl: ENTRY - url.length=', url.length);
    try {
      const parsed = new URL(url);
      const code = parsed.searchParams.get('code');
      devLog('[ONBOARDING] extractCodeFromUrl: code=', code ? 'present' : 'null');
      if (!code) {
        devLog('[ONBOARDING] extractCodeFromUrl: no code in URL params');
        return null;
      }
      // The `state` param accompanies `code` in the redirect URL. A
      // missing state still passes (empty string) — the backend rejects
      // it, mirroring the deep-link path's CSRF check. See issue #162.
      return { code, state: parsed.searchParams.get('state') ?? '' };
    } catch (e) {
      console.error('[ONBOARDING] extractCodeFromUrl: URL parse failed:', e);
      return null;
    }
  }

  async function connectTeams() {
    // #394: in-flight flag set BEFORE the first await blocks double-clicks.
    if (teamsConnecting) return;
    teamsConnecting = true;
    // #421: fresh entry clears this flow's stale phase only; never the sibling's.
    resetTeamsAuthFlow();
    copyState = 'idle';
    devLog('[ONBOARDING] connectTeams: ENTRY');
    setTeamsPhase('waiting');

    try {
      devLog('[ONBOARDING] connectTeams: calling invoke start_teams_auth_device_code');
      const response = await invoke<DeviceCodeResponse>('start_teams_auth_device_code');
      devLog('[ONBOARDING] connectTeams: invoke SUCCESS');
      devLog('[ONBOARDING] connectTeams: response.user_code=', response.user_code);
      devLog('[ONBOARDING] connectTeams: response.verification_url=', response.verification_url);
      devLog('[ONBOARDING] connectTeams: response.device_code=', response.device_code ? 'present' : 'null');

      // Store the DeviceCodeResponse so the polling cadence can honor
      // the server's `interval` (issue #152) and the Settings re-auth
      // path can render the same code/URI from the store (issue #157).
      setTeamsDeviceCode({
        userCode: response.user_code,
        verificationUrl: response.verification_url,
        deviceCode: response.device_code,
        interval: response.interval,
        expiresAt: expiresAtFromResponse(response)
      });
      devLog('[ONBOARDING] connectTeams: state updated');

      devLog('[ONBOARDING] connectTeams: calling invoke open_external_url');
      try {
        await invoke('open_external_url', { url: response.verification_url });
        devLog('[ONBOARDING] connectTeams: open_external_url SUCCESS');
      } catch (openErr) {
        console.warn('[ONBOARDING] connectTeams: open_external_url FAILED (non-fatal):', openErr);
        devLog('[ONBOARDING] connectTeams: open_external_url FAILED (non-fatal)');
      }

      // Auto-poll once the user opens the browser. The user can also retry
      // manually. #785: the poll itself (mutex, expiry guard, phase) lives in
      // the shared store function.
      void pollTeamsAuth();
    } catch (e) {
      console.error('[ONBOARDING] connectTeams: FAILED:', e);
      setTeamsPhase('error', String(e));
    } finally {
      teamsConnecting = false;
    }

    devLog('[ONBOARDING] connectTeams: EXIT');
  }

  /**
   * Copy the device code (V6-07b). The code is the one thing the user carries
   * into the browser, so a failed clipboard write must say so rather than
   * pretend: `navigator.clipboard` is absent in a hardened webview and refuses
   * outside a user gesture.
   */
  async function copyUserCode() {
    const code = teamsUserCode ?? '';
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      copyState = 'ok';
      devLog('[ONBOARDING] copyUserCode: copied');
    } catch (e) {
      console.warn('[ONBOARDING] copyUserCode: clipboard write failed:', e);
      copyState = 'failed';
    }
  }

  /** Bounded, single-line diagnostic text (at most 160 chars) — never a raw error dump. */
  function boundedDetail(raw: unknown): string {
    const text = (typeof raw === 'string' ? raw : (raw as Error)?.message ?? String(raw))
      .replace(/\s+/g, ' ')
      .trim();
    return text.length > 160 ? `${text.slice(0, 159)}…` : text;
  }

  async function runStatusTest() {
    if (testing) return;
    testing = true;
    testFailure = '';
    testResult = null;
    devLog('[ONBOARDING] runStatusTest: ENTRY');
    try {
      testResult = await invoke<TestStatusResult>('test_status');
      devLog('[ONBOARDING] runStatusTest: code=', testResult.code);
    } catch (e) {
      console.error('[ONBOARDING] runStatusTest: FAILED:', e);
      testFailure = boundedDetail(e);
    } finally {
      testing = false;
    }
  }

  /** Local rule-gate token → the user's own words (V6-07 PR 1 reports it). */
  function suppressionReason(gateReason: string | null): string {
    if (gateReason === 'quiet-hours') return t('onboarding.testReasonQuietHours');
    if (gateReason === 'track-rule') return t('onboarding.testReasonTrackRule');
    return t('onboarding.testReasonOther');
  }

  /** The step at which the user can fix a `complete_onboarding` failure. */
  const FINISH_SOURCE_STEP = 1;
  const FINISH_TEAMS_STEP = 2;

  /**
   * Route a `complete_onboarding` rejection (issue #978) onto the step that
   * fixes it, with localised copy. V6-07 adds `source_unavailable`, which is a
   * step-1 choice: no sign-in can make the OS media session exist on macOS.
   */
  function routeFinishError(raw: unknown): { message: string; step: number } {
    const code = boundedDetail(raw);
    switch (code) {
      case 'teams_not_connected':
        return { message: t('validation.teamsRequired'), step: FINISH_TEAMS_STEP };
      case 'spotify_not_connected':
        return { message: t('validation.spotifyRequired'), step: FINISH_SOURCE_STEP };
      case 'spotify_not_connected,teams_not_connected':
        return { message: t('validation.connectBothFirst'), step: FINISH_SOURCE_STEP };
      case 'source_unavailable':
        return { message: t('validation.sourceUnavailable'), step: FINISH_SOURCE_STEP };
      default:
        return {
          message: t('validation.setupFailed', { error: code }),
          step: FINISH_TEAMS_STEP
        };
    }
  }

  async function finish() {
    devLog('[ONBOARDING] finish: ENTRY');
    if (isFinishing) return;
    devLog('[ONBOARDING] finish: source=', sourceChoice, 'teamsConnected=', teamsConnected);

    // The wizard's own gate: the Teams session is always required, and the
    // Spotify branch additionally needs its session. The backend re-checks
    // both (`complete_onboarding`), and its stable codes are what route a
    // failure back to the right step.
    if (!teamsConnected) {
      validationError = t('validation.teamsRequired');
      step = 2;
      return;
    }
    if (sourceChoice === 'spotify' && !spotifyReady) {
      validationError = t('validation.spotifyRequired');
      step = 1;
      return;
    }

    isFinishing = true;
    try {
      devLog('[ONBOARDING] finish: step 1 - reading stored config');
      // #531/#542: MERGE, never replace. The wizard is reachable by
      // returning users (Dashboard goToSetup, Settings "Run onboarding",
      // Reconnect), and the previous implementation built a whole
      // `AppConfig` from this component's defaults — silently resetting
      // their quiet hours, track rules, profanity filter/placeholder,
      // polling bounds, logging level and start_minimized.
      //
      // The read is deliberately `invoke('load_config')` rather than
      // `loadConfig()`: the store helper swallows a failure into
      // `defaultConfig`, which would reintroduce exactly that clobber on a
      // read error. A failed read must abort the save, not invent a base.
      let stored: AppConfig;
      try {
        stored = await invoke<AppConfig>('load_config');
        devLog('[ONBOARDING] finish: stored config read');
      } catch (e) {
        console.error('[ONBOARDING] finish: load_config FAILED, aborting save:', e);
        validationError = t('validation.setupFailed', { error: boundedDetail(e) });
        return;
      }

      // The Spotify client_secret is sent once to `start_spotify_auth`
      // (which writes it to the OS keychain) and is NOT part of the config
      // saved to disk. See issue #9. V6-07b: the client id (and the derived
      // keychain flags) are written only when the Spotify branch was used —
      // the `This computer` path must never overwrite stored credentials.
      const cfg: AppConfig = mergeWizardConfig(stored, {
        playback_source: sourceChoice === 'system' ? 'system' : 'spotify',
        ...(sourceChoice === 'spotify' ? { spotify_client_id: spotifyClientId } : {})
      });
      devLog('[ONBOARDING] finish: config merged, source=', sourceChoice);

      devLog('[ONBOARDING] finish: step 2 - calling saveConfig');
      await saveConfig(cfg);
      devLog('[ONBOARDING] finish: saveConfig SUCCESS');

      devLog('[ONBOARDING] finish: step 3 - calling invoke complete_onboarding');
      const result = await invoke('complete_onboarding');
      devLog('[ONBOARDING] finish: complete_onboarding SUCCESS, result=', result);

      devLog('[ONBOARDING] finish: step 4 - switching to dashboard');
      currentView.set('dashboard');
      devLog('[ONBOARDING] finish: currentView=dashboard');

      devLog('[ONBOARDING] finish: SUCCESS - all steps completed');
    } catch (e: unknown) {
      console.error('[ONBOARDING] finish: FAILED:', e);
      const routed = routeFinishError(e);
      validationError = routed.message;
      if (routed.step !== step) {
        step = routed.step;
        focusStepHeading();
      }
    } finally {
      isFinishing = false;
    }

    devLog('[ONBOARDING] finish: EXIT');
  }
</script>

<div class="onboarding">
  <header class="brand">
    <Logo size={32} withWordmark />
    <div class="brand-right">
      <span class="step-label" role="status">{t('onboarding.stepOf', { step })}</span>
      {#if alreadyComplete}
        <button type="button" class="btn-secondary back-link" onclick={goToDashboard}>
          {t('common.backToDashboard')}
        </button>
      {/if}
    </div>
  </header>

  <div class="progress">
    <div class="step-dots" aria-hidden="true">
      {#each Array.from({ length: TOTAL_STEPS }, (_, i) => i + 1) as n}
        <span class="dot" class:active={step === n} class:done={step > n}></span>
      {/each}
    </div>
    <div class="progress-track" aria-hidden="true">
      <div class="progress-fill" style="width: {(step / TOTAL_STEPS) * 100}%"></div>
    </div>
  </div>

  <!-- #742: the skip link's target — the wizard body BELOW the brand header,
       so activating the link bypasses the repeated step indicator and Back
       chrome rather than landing on it. `tabindex="-1"` keeps it focusable
       programmatically without adding a tab stop, and only one view mounts
       at a time so the id stays unique per document. -->
  <div class="step" id="main-content" tabindex="-1">
    {#if step === 1}
      <div class="card pane-card wizard-card">
        <!-- #739: `data-view-heading` is what the `+page.svelte` navigation effect
             focuses when a view switch lands on the wizard; the step-change effect
             below focuses the same node. -->
        <h2 id="onboarding-step-heading" data-view-heading tabindex="-1">{t('onboarding.step1Title')}</h2>
        <p>{t('onboarding.step1Intro')}</p>

        {#if isMacPlatform}
          <!-- Issue #862: macOS has no public API for another app's
               now-playing, so the system playback source is unavailable here.
               Step 1 is where that matters, so the note lives there. -->
          <div class="platform-note" role="note">
            <p>{t('onboarding.playbackSourceMacNote')}</p>
          </div>
        {/if}

        <!-- #552-style radiogroup: a real fieldset/legend with native radios,
             so arrow-key navigation, roving focus and the group's accessible
             name all come from the platform rather than a hand-rolled walk. -->
        <fieldset class="source-group">
          <legend>{t('onboarding.sourceLegend')}</legend>

          <label class="source-option" class:selected={sourceChoice === 'system'} class:disabled={systemUnsupported}>
            <input
              type="radio"
              name="playback-source"
              value="system"
              checked={sourceChoice === 'system'}
              disabled={systemUnsupported}
              onchange={() => chooseSource('system')}
            />
            <span class="source-copy">
              <span class="source-title">
                {t('onboarding.sourceSystemTitle')}
                <span class="source-badge">{t('onboarding.sourceSystemRecommended')}</span>
              </span>
              <span class="source-hint">{t('onboarding.sourceSystemHint')}</span>
              <span
                class="source-state"
                class:ok={health?.system.state === 'ready'}
                class:warn={health?.system.state === 'error'}
                data-testid="source-health-system"
                >{systemHealthLabel()}</span
              >
            </span>
          </label>

          <label class="source-option" class:selected={sourceChoice === 'spotify'}>
            <input
              type="radio"
              name="playback-source"
              value="spotify"
              checked={sourceChoice === 'spotify'}
              onchange={() => chooseSource('spotify')}
            />
            <span class="source-copy">
              <span class="source-title">
                {t('onboarding.sourceSpotifyTitle')}
                <span class="source-badge subtle">{t('onboarding.sourceSpotifyOptional')}</span>
              </span>
              <span class="source-hint">{t('onboarding.sourceSpotifyHint')}</span>
              <span
                class="source-state"
                class:ok={spotifyReady}
                data-testid="source-health-spotify"
                >{spotifyHealthLabel()}</span
              >
            </span>
          </label>
        </fieldset>

        {#if sourceChoice === 'spotify'}
          <!-- The existing Spotify connect flow, unchanged: developer-app
               instructions, client id + secret, then the PKCE sign-in with the
               manual-URL fallback for a webview that cannot receive the
               deep link. Only this branch requires a Spotify session. -->
          <div class="instructions-box">
            <h3>{t('onboarding.getCredentials')}</h3>
            <ol>
              <li>{t('onboarding.instruction1')} (<a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">developer.spotify.com</a>)</li>
              <li>{t('onboarding.instruction2')} (<code>{redirectUriFor($configStore)}</code>)</li>
              <li>{t('onboarding.instruction3')}</li>
            </ol>
          </div>

          <div class="form-group">
            <label for="client-id">{t('settings.clientId')}</label>
            <input
              id="client-id"
              type="text"
              bind:value={spotifyClientId}
              placeholder={t('onboarding.clientIdPlaceholder')}
              autocomplete="off"
              spellcheck="false"
            />
          </div>
          <div class="form-group">
            <label for="client-secret">{t('settings.clientSecret')}</label>
            <input
              id="client-secret"
              type="password"
              bind:value={spotifyClientSecret}
              placeholder={t('onboarding.clientSecretPlaceholder')}
              autocomplete="off"
              spellcheck="false"
            />
          </div>

          {#if spotifyAuthError}
            <p class="error-message" role="alert">{spotifyAuthError}</p>
          {/if}

          {#if !spotifyConnected && !spotifyWaiting}
            <button class="btn-secondary source-connect" onclick={connectSpotify}
              disabled={!spotifyClientId || !spotifyClientSecret || spotifyConnecting}>
              {t('onboarding.connectSpotify')}
            </button>
          {:else if spotifyWaiting}
            <div class="waiting-box">
              <div class="spinner" aria-hidden="true"></div>
              <p>{t('onboarding.signInWaiting')}</p>
              <p class="hint" id="manual-url-hint">{t('onboarding.manualUrlHint')}</p>
              <label class="sr-only" for="manual-url">{t('onboarding.manualUrlLabel')}</label>
              <input
                id="manual-url"
                type="text"
                bind:value={spotifyManualUrl}
                placeholder={t('onboarding.manualUrlPlaceholder')}
                aria-describedby="manual-url-hint"
                onkeydown={(e) => e.key === 'Enter' && handleManualUrlPaste()}
              />
              <button class="btn-secondary" onclick={handleManualUrlPaste} disabled={manualSubmitBusy}>
                {manualSubmitBusy ? t('onboarding.submitting') : t('onboarding.submitCode')}
              </button>
            </div>
          {:else}
            <div class="success-badge">
              <span aria-hidden="true">✓</span> {t('onboarding.connectedToSpotify')}
            </div>
          {/if}
        {/if}

        {#if validationError}
          <p class="error-message" role="alert">{validationError}</p>
        {/if}

        <button
          class="btn-full"
          data-action="continue"
          onclick={continueToTeams}
          disabled={!canContinue}
        >
          {t('onboarding.continue')}
        </button>
      </div>
    {:else}
      <div class="card pane-card wizard-card">
        <!-- #739: `data-view-heading` is what the `+page.svelte` navigation effect
             focuses when a view switch lands on the wizard; the step-change effect
             below focuses the same node. -->
        <h2 id="onboarding-step-heading" data-view-heading tabindex="-1">{t('onboarding.step2Title')}</h2>
        <p>{t('onboarding.step2Intro')}</p>

        {#if !teamsConnected && !teamsPolling}
          <button class="btn-full" data-action="connect-teams" onclick={connectTeams} disabled={teamsConnecting}>
            {t('onboarding.startMicrosoftSignIn')}
          </button>
        {:else if teamsPolling}
          <!-- #952: the device-code block is shared with Settings and
               Reconnect, so all three panes render the same box. -->
          <DeviceCodeBox
            userCode={teamsUserCode}
            verificationUrl={teamsVerificationUrl}
            remainingMs={teamsRemainingMs}
            expired={teamsCodeExpired}
            busy={teamsPollMutex.inFlight}
            onCheckNow={() => void pollTeamsAuth()}
            onNewCode={connectTeams}
          />
          <button class="btn-secondary" data-action="copy-code" onclick={copyUserCode}>
            {t('onboarding.copyCode')}
          </button>
          <p class="hint copy-status" role="status" aria-live="polite" data-testid="copy-status">
            {#if copyState === 'ok'}{t('onboarding.copyCodeCopied')}{:else if copyState === 'failed'}{t('onboarding.copyCodeFailed')}{/if}
          </p>
        {:else}
          <div class="success-badge">
            <span aria-hidden="true">✓</span> {t('onboarding.connectedToTeams')}
          </div>

          <button
            class="btn-secondary"
            data-action="test-status"
            onclick={runStatusTest}
            disabled={testing}
          >
            {testing ? t('onboarding.testingStatus') : t('onboarding.testStatus')}
          </button>

          {#if testResult}
            <div class="test-result" data-testid="test-status-result" aria-live="polite">
              {#if testResult.code === 'ok'}
                <p>{t('onboarding.testOkTitle')}</p>
                <blockquote class="status-quote">{testResult.status_text}</blockquote>
              {:else if testResult.code === 'no_track'}
                <p>{t('onboarding.testNoTrack')}</p>
              {:else if testResult.code === 'paused'}
                {#if testResult.status_text}
                  <p>{t('onboarding.testPausedTitle')}</p>
                  <blockquote class="status-quote">{testResult.status_text}</blockquote>
                {:else}
                  <p>{t('onboarding.testPausedNothing')}</p>
                {/if}
              {:else if testResult.code === 'suppressed'}
                <p>{t('onboarding.testSuppressed', { reason: suppressionReason(testResult.gate_reason) })}</p>
              {:else if testResult.code === 'source_unavailable'}
                <p>{t('onboarding.testSourceUnavailable')}</p>
              {:else if testResult.code === 'teams_not_connected'}
                <p>{t('onboarding.testTeamsNotConnected')}</p>
              {:else}
                <p>{t('onboarding.testError', { detail: boundedDetail(testResult.message ?? '') })}</p>
              {/if}
            </div>
          {/if}
          {#if testFailure}
            <p class="error-message" role="alert">{t('onboarding.testError', { detail: testFailure })}</p>
          {/if}
          <p class="hint">{t('onboarding.testReadOnlyNote')}</p>

          {#if validationError}
            <p class="error-message" role="alert">{validationError}</p>
          {/if}

          <button class="btn-full" data-action="finish" onclick={finish} disabled={isFinishing}>
            {isFinishing ? t('onboarding.settingUp') : t('onboarding.finishSetup')}
          </button>
        {/if}

        {#if teamsAuthError}
          <p class="error-message" role="alert">{teamsAuthError}</p>
        {/if}
      </div>
    {/if}
  </div>
</div>
<style>
  .onboarding {
    padding: var(--sp-7) var(--sp-5);
    max-width: 480px;
    margin: 0 auto;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    gap: var(--sp-5);
  }

  .brand {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-3);
  }
  .step-label {
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--fg-subtle);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    padding: 4px var(--sp-3);
    background: var(--bg-elevated);
    border-radius: var(--r-pill);
    border: 1px solid var(--border);
  }

  /* #967: the step pill and the escape hatch sit together on the right of the
     brand header. `.brand-right .back-link` beats the local
     `.btn-secondary { width: 100% }` below on specificity, so the header
     control stays intrinsic-width. */
  .brand-right {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }
  .brand-right .back-link {
    width: auto;
    padding: var(--sp-2) var(--sp-4);
    font-size: var(--fs-sm);
  }

  .progress {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
  }
  .step-dots {
    display: flex;
    gap: var(--sp-2);
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--border-strong);
    transition: background-color var(--dur) var(--ease-out),
                transform var(--dur) var(--ease-out);
  }
  .dot.active {
    background: var(--accent);
    transform: scale(1.4);
  }
  .dot.done { background: var(--success); }
  .progress-track {
    flex: 1;
    height: 2px;
    background: var(--border);
    border-radius: var(--r-pill);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    background: var(--accent);
    border-radius: var(--r-pill);
    transition: width var(--dur-slow) var(--ease-out);
  }

  .step {
    flex: 1;
    display: flex;
    flex-direction: column;
  }
  /* #751: `.card` (background, border, radius, padding), `.hint`,
     `.error-message`, `.sr-only`, `.spinner` and `.btn-full` are global now.
     This pane only says how its cards stack and how wide they breathe. */
  .wizard-card {
    padding: var(--sp-6);
    gap: var(--sp-4);
    box-shadow: var(--shadow-2);
  }
  h2 {
    font-size: var(--fs-2xl);
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  /* ---------- V6-07b source choice ---------- */
  .source-group {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .source-group legend {
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--fg-muted);
    padding: 0 0 var(--sp-2);
  }
  .source-option {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-3);
    /* 24px floor on the hit target: --sp-3 padding + the 18px control. */
    padding: var(--sp-3);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    cursor: pointer;
    transition: border-color var(--dur-fast) var(--ease-out),
                background-color var(--dur-fast) var(--ease-out);
  }
  .source-option:hover { border-color: var(--border-strong); }
  .source-option.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .source-option.disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
  .source-option input[type='radio'] {
    margin-top: 2px;
    flex: none;
  }
  .source-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .source-title {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sp-2);
    font-weight: 600;
    color: var(--fg);
  }
  .source-badge {
    font-size: var(--fs-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 1px 6px;
    border-radius: var(--r-pill);
    background: var(--accent-soft);
    color: var(--accent-text);
    border: 1px solid var(--accent);
  }
  .source-badge.subtle {
    background: var(--bg-base);
    color: var(--fg-subtle);
    border-color: var(--border);
  }
  .source-hint {
    font-size: var(--fs-sm);
    color: var(--fg-muted);
    line-height: var(--lh-normal);
  }
  .source-state {
    font-size: var(--fs-xs);
    color: var(--fg-subtle);
    line-height: var(--lh-normal);
    overflow-wrap: anywhere;
  }
  .source-state.ok { color: var(--success); }
  .source-state.warn { color: var(--warning); }

  .source-connect { width: 100%; }

  .instructions-box {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: var(--sp-4);
  }
  .instructions-box h3 {
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--fg);
    margin-bottom: var(--sp-3);
  }
  .instructions-box ol {
    margin: 0;
    padding-left: var(--sp-5);
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .instructions-box li { margin-bottom: var(--sp-2); }
  .instructions-box li:last-child { margin-bottom: 0; }
  .instructions-box code {
    background: var(--bg-base);
    padding: 1px 6px;
    border-radius: var(--r-sm);
    font-size: 0.9em;
  }

  /* Issue #862: macOS playback-source limitation note. Same shape as
     the `.instructions-box` panel — elevated background, soft border,
     modest padding — so the user reads it as wizard guidance rather than
     an error banner. */
  .platform-note {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: var(--sp-4);
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .platform-note p { margin: 0; }

  .waiting-box {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: var(--sp-5);
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
  .waiting-box .hint { font-size: var(--fs-sm); margin: 0; }
  .success-badge {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--sp-2);
    color: var(--success);
    background: var(--success-soft);
    border: 1px solid transparent;
    border-radius: var(--r-md);
    padding: var(--sp-3) var(--sp-4);
    font-weight: 600;
  }
  .success-badge span[aria-hidden] { font-size: var(--fs-lg); }

  /* V6-07b: the read-only Test-my-status result. The quote is the exact
     string the poll loop would post, so it is rendered verbatim in the mono
     face rather than paraphrased. */
  .test-result {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: var(--sp-4);
    font-size: var(--fs-sm);
    color: var(--fg-muted);
    line-height: var(--lh-normal);
  }
  .test-result p { margin: 0; }
  .status-quote {
    margin: 0;
    padding: var(--sp-2) var(--sp-3);
    background: var(--bg-base);
    border-left: 3px solid var(--accent);
    border-radius: var(--r-sm);
    color: var(--fg);
    font-family: var(--font-mono);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .copy-status { margin: 0; min-height: 1em; }

  .btn-secondary { width: 100%; }

  /* WCAG 2.3.3: the choice card and progress bar only ever change colour
     state, so dropping their transitions loses nothing. */
  @media (prefers-reduced-motion: reduce) {
    .source-option,
    .progress-fill,
    .dot {
      transition: none;
    }
    .dot.active { transform: none; }
  }
</style>
