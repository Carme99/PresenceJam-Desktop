//! Microsoft Teams (device-code) authentication Tauri commands.
//!
//! See issue #76. Teams uses an OAuth 2.0 device-code flow rather than the
//! PKCE/redirect flow that Spotify uses.

use crate::polling::{cas_refresh_teams, CasOutcome};
use crate::teams::{
    decode_teams_granted_scopes, DeviceCodeResponse, TeamsApiError, TeamsConnectionHealth,
};
use crate::token_io;
use crate::AppState;
use parking_lot::Mutex;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

/// Log tag prefix for this submodule (issue #79 item 3).
const CMD: &str = "[CMD.TEAMS_AUTH]";

/// Run one blocking round-trip on the async runtime's blocking pool.
///
/// Issue #878: Tauri executes a plain `#[tauri::command]` body inline on the
/// IPC thread, so a synchronous HTTPS request freezes the webview for its
/// whole duration — normally a few hundred ms, up to the client timeout
/// behind a captive portal, a dead network or a blackholed DNS. A join
/// failure is mapped to the same `String` error the flow reports everywhere
/// else.
async fn offload_blocking<T, F>(label: &'static str, work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("{CMD} {label} task panicked: {e}"))
}

/// The blocking HTTPS refresh [`refresh_teams_impl`] drives (issue #928).
///
/// Taken as a trait object rather than a generic parameter so the impl keeps
/// the exact signature literal the cross-file CAS guard in
/// `polling/poll_once.rs` anchors on.
type TeamsRefreshFn =
    dyn Fn(&crate::teams::TeamsTokens) -> Result<crate::teams::TeamsTokens, TeamsApiError> + Send;

/// The atomic `tokens.json` write [`refresh_teams_impl`] drives (issue #928).
type TeamsPersistFn = dyn Fn(&Arc<AppState>) -> Result<(), String> + Send;

/// Device code of the sign-in flow the UI is currently running (issue #933).
///
/// [`start_teams_auth_device_code`] makes its code current, and a poll may
/// only commit while its own code is still the current one. The device code is
/// the natural key: it is exactly what the frontend threads through
/// [`poll_teams_auth`], so a newer sign-in supersedes an older attempt with no
/// new wire field. Supersession is not cosmetic — the token slot and
/// `cas_refresh_or_discard` are shared, so a stale poll that lands overwrites
/// the newer flow's tokens, persists them, invalidates the onboarding cache,
/// and navigates the user to Settings while the flow they are actually running
/// is still on screen.
static CURRENT_FLOW: Mutex<Option<String>> = Mutex::new(None);

/// Whether a poll for `device_code` may still commit the tokens it polled
/// (issue #933). `None` — cancelled, or never started — discards them.
fn may_commit(current: &Mutex<Option<String>>, device_code: &str) -> bool {
    current.lock().as_deref() == Some(device_code)
}

/// Bound an untrusted device-code polling interval before it reaches the
/// blocking poll loop.
fn bounded_poll_interval(interval: u64) -> u64 {
    interval.clamp(1, 15)
}

/// Events emitted after a device-code poll. Keeping this payload union in the
/// command core lets production delegate to Tauri while tests observe the
/// exact warning emitted by the persistence-failure branch.
#[derive(Debug, PartialEq, Eq)]
enum TeamsAuthEvent {
    PersistWarning(String),
    Complete,
    NavigateSettings,
    Failed(String),
}

fn emit_teams_auth_event(app: &AppHandle, event: TeamsAuthEvent) {
    match event {
        TeamsAuthEvent::PersistWarning(message) => {
            // Issue #932: the payload shape is now `{ provider, message }`,
            // matching the new `spotify-auth-persist-warning` event so the
            // frontend can drive a single banner that handles both providers.
            let _ = app.emit(
                "teams-auth-persist-warning",
                crate::events::AuthPersistWarning {
                    provider: "teams".to_string(),
                    message,
                },
            );
        }
        TeamsAuthEvent::Complete => {
            let _ = app.emit("teams-auth-complete", ());
        }
        TeamsAuthEvent::NavigateSettings => {
            let _ = app.emit("navigate", "settings");
        }
        TeamsAuthEvent::Failed(message) => {
            let _ = app.emit("teams-auth-failed", message);
        }
    }
}

/// Production body of [`poll_teams_auth`] with its blocking poll, persistence,
/// and event side effects injected at the command boundary. The public
/// signature remains unchanged while these seams make both the interval clamp
/// and the successful-token/persistence-warning branch directly executable.
async fn poll_teams_auth_core<P, S, E>(
    device_code: String,
    interval: u64,
    state: Arc<AppState>,
    current: &Mutex<Option<String>>,
    poll: P,
    persist: S,
    mut emit: E,
) -> Result<(), String>
where
    P: FnOnce(String, u64) -> Result<crate::teams::TeamsTokens, String> + Send + 'static,
    S: FnOnce(&Arc<AppState>) -> Result<(), String> + Send,
    E: FnMut(TeamsAuthEvent) + Send,
{
    // Security: server interval is untrusted (devtools can inject u64::MAX).
    // Clamp before the blocking side effect sees it.
    let interval = bounded_poll_interval(interval);
    log::info!(
        "{CMD} poll_teams_auth: ENTRY - device_code.len={}, interval={}",
        device_code.len(),
        interval
    );

    let device_code_for_thread = device_code.clone();
    let poll_result =
        tauri::async_runtime::spawn_blocking(move || poll(device_code_for_thread, interval))
            .await
            .map_err(|e| format!("poll_teams_auth task panicked: {}", e))?;

    // A superseded or cancelled attempt must not commit either arm of its
    // result: doing so would overwrite the newer flow's live session.
    if !may_commit(current, &device_code) {
        log::warn!(
            "{CMD} poll_teams_auth: flow superseded or cancelled; discarding the polled result without committing"
        );
        return Ok(());
    }

    match poll_result {
        Ok(tokens) => {
            log::info!(
                "{CMD} poll_teams_auth: poll successful - access_token.len={}",
                tokens.access_token.len()
            );
            state.tokens_load.commit_teams(&state.tokens, tokens);
            log::info!("{CMD} poll_teams_auth: tokens stored in AppState");

            // The sign-in already succeeded, so storage failure must not turn
            // it into an IPC error. Keep the live token and report that it is
            // available only until restart.
            match persist(&state) {
                Ok(()) => log::info!("{CMD} poll_teams_auth: tokens persisted atomically"),
                Err(error) => {
                    log::warn!(
                        "{CMD} poll_teams_auth: sign-in succeeded but tokens could not be persisted (session is live until restart): {}",
                        error
                    );
                    emit(TeamsAuthEvent::PersistWarning(error));
                }
            }

            state.onboarding_cache.invalidate();
            log::info!("{CMD} poll_teams_auth: onboarding_cache invalidated");
            log::info!("{CMD} poll_teams_auth: EMIT teams-auth-complete event");
            emit(TeamsAuthEvent::Complete);
            log::info!("{CMD} poll_teams_auth: EMIT navigate -> settings");
            emit(TeamsAuthEvent::NavigateSettings);
            log::info!("{CMD} poll_teams_auth: SUCCESS");
            Ok(())
        }
        Err(error) => {
            log::error!("{CMD} poll_teams_auth: poll failed: {}", error);
            emit(TeamsAuthEvent::Failed(error.clone()));
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn start_teams_auth_device_code(
    window: tauri::Window,
    app: AppHandle,
) -> Result<DeviceCodeResponse, String> {
    // Issue #241: detached windows never legitimately start the device-code
    // flow (Onboarding/Reconnect/+layout are main-window-only; detached
    // Settings goes through `reconnect_teams` + `poll_teams_auth`).
    super::require_main_window(&window)?;
    log::debug!("{CMD} start_teams_auth_device_code: ENTRY");

    // Issue #878: fetching the device code is a blocking HTTPS POST plus a
    // JSON parse; a synchronous command body would run it on the IPC thread
    // and freeze the window before the code and verification URL appear.
    let request = crate::teams::start_teams_auth_device_code;
    let response = match offload_blocking("start_teams_auth_device_code", request).await {
        // `offload_blocking` maps a join failure to the same `String`, so the
        // request's own `Result` is the only one left to classify here.
        Ok(Ok(r)) => r,
        Ok(Err(e)) | Err(e) => {
            log::error!("{CMD} start_teams_auth_device_code: failed: {}", e);
            let _ = app.emit("teams-auth-failed", e.clone());
            return Err(e);
        }
    };
    log::info!("{CMD} start_teams_auth_device_code: got device code response");
    log::info!(
        "{CMD} start_teams_auth_device_code: user_code={}, verification_url={}",
        response.user_code,
        response.verification_url
    );

    // No pending state is stored: the device code travels to the poll
    // command via the frontend, and a device-code flow needs no registered
    // redirect URI (Entra reply-url docs). See issue #158.

    // Issue #933: this is now the flow the UI is running, which supersedes any
    // older attempt — its poll may no longer commit.
    *CURRENT_FLOW.lock() = Some(response.device_code.clone());
    log::info!(
        "{CMD} start_teams_auth_device_code: flow is current (device_code.len={})",
        response.device_code.len()
    );

    log::info!("{CMD} start_teams_auth_device_code: SUCCESS");
    Ok(response)
}

#[tauri::command]
pub async fn poll_teams_auth(
    device_code: String,
    interval: u64,
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let app_for_persist = app.clone();
    poll_teams_auth_core(
        device_code,
        interval,
        state,
        &CURRENT_FLOW,
        |device_code, interval| crate::teams::poll_teams_auth(&device_code, interval),
        move |state| token_io::persist_tokens(state, &app_for_persist),
        move |event| emit_teams_auth_event(&app, event),
    )
    .await
    .map_err(|e| format!("poll_teams_auth task panicked: {}", e))
}

/// Supersede the running device-code poll (issue #933).
///
/// The frontend calls this from `resetTeamsAuthFlow()` with the code it is
/// abandoning. Only a slot still holding *that* code is cleared: the reset
/// fires this fire-and-forget while the restart path immediately fetches a new
/// device code, so a cancel that lands late must not clear the newer flow's
/// registration — its own successful poll would then discard itself. The
/// abandoned poll keeps its HTTP attempt (the retry loop lives in
/// `teams::poll_teams_auth`), but its result can no longer commit, persist or
/// navigate, and the same reset releases the frontend's poll mutex, so a
/// restarted sign-in is not skipped. No main-window guard: a detached Settings
/// window may abandon the flow it handed back to the main window.
#[tauri::command]
pub fn cancel_teams_auth_poll(device_code: String) {
    let cancelled = cancel_flow(&CURRENT_FLOW, &device_code);
    log::info!("{CMD} cancel_teams_auth_poll: ENTRY - cancelled={cancelled}");
}

/// Testable core of [`cancel_teams_auth_poll`]: clear the slot only while it
/// still holds `device_code`, so a late cancel cannot revoke a newer flow.
fn cancel_flow(current: &Mutex<Option<String>>, device_code: &str) -> bool {
    let mut slot = current.lock();
    let is_current = slot.as_deref() == Some(device_code);
    if is_current {
        *slot = None;
    }
    is_current
}

#[tauri::command]
pub async fn refresh_teams(
    window: tauri::Window,
    state: tauri::State<'_, Arc<AppState>>,
    app: AppHandle,
) -> Result<(), String> {
    // Issue #241: token refresh touches persisted tokens; the polling loop
    // uses `teams::refresh_teams_token` directly and the frontend never
    // invokes this from a detached window.
    super::require_main_window(&window)?;

    // Issue #928: the refresh is a blocking HTTPS round-trip and the commit
    // rewrites tokens.json — neither may run inline on the IPC thread.
    let persist_app = app.clone();
    refresh_teams_offloaded(
        Arc::clone(state.inner()),
        Box::new(crate::teams::refresh_teams_token),
        Box::new(move |state| token_io::persist_tokens(state, &persist_app)),
    )
    .await
}

/// Offloaded entry point for [`refresh_teams`]: the HTTPS refresh and the
/// `tokens.json` rewrite both run on the blocking pool, never on the IPC
/// thread (issue #928). The two blocking steps are injected so a unit test
/// can assert which thread each ran on without a network or a Tauri
/// `AppHandle`.
async fn refresh_teams_offloaded(
    state: Arc<AppState>,
    refresh: Box<TeamsRefreshFn>,
    persist: Box<TeamsPersistFn>,
) -> Result<(), String> {
    offload_blocking("refresh_teams", move || {
        // `&*boxed` (rather than `.as_ref()`) keeps the `+ Send` bound visible
        // through the deref, so the closure stays `Send` and can cross the hop.
        refresh_teams_impl(&state, &*refresh, &*persist)
    })
    .await?
}

/// Clear the exact Teams session whose refresh failed. The returned bool is
/// the authority for every dead-session side effect at the call site.
fn clear_dead_teams_refresh(state: &AppState, pre_refresh_access_token: &str) -> bool {
    state
        .tokens_load
        .clear_teams_if_current(&state.tokens, pre_refresh_access_token)
}

/// Blocking body of [`refresh_teams`], with the HTTPS refresh and the
/// atomic persist injected (issue #928) so a unit test can assert which
/// thread each ran on. The CAS and its dead-session policy are unchanged.
///
/// The steps are taken as trait objects rather than generic parameters so the
/// definition keeps the exact signature literal the cross-file CAS guard in
/// `polling/poll_once.rs` anchors on. Do not spell that literal out in this
/// doc comment: the guard's scanner takes the *second* occurrence, and a
/// mention here would capture this comment instead.
fn refresh_teams_impl(
    state: &Arc<AppState>,
    refresh: &TeamsRefreshFn,
    persist: &TeamsPersistFn,
) -> Result<(), String> {
    log::debug!("{CMD} refresh_teams: ENTRY");

    let current_tokens = {
        let guard = state.tokens.teams();
        guard.clone().ok_or_else(|| {
            log::error!("{CMD} refresh_teams: No Teams tokens in state");
            "No Teams tokens to refresh".to_string()
        })?
    };
    log::info!("{CMD} refresh_teams: current tokens found");

    // The refresh error stays typed (`CasOutcome<T, E>` is generic over
    // `E`) so the re-auth policy can classify it instead of string-sniffing
    // every provider error into the same IPC message (issue #564). Pre-fix
    // this hand-rolled the CAS and stringified `InvalidGrant`, so a dead
    // refresh token stayed in AppState and in tokens.json while the UI saw a
    // generic failure.
    let pre_refresh_access_token = current_tokens.access_token.clone();
    let outcome = cas_refresh_teams(state, "teams-command", &pre_refresh_access_token, || {
        refresh(&current_tokens)
    });
    match outcome {
        // Issue #180: the write guard reborrowed into the CAS call above dies
        // at the end of that statement, so persisting here cannot re-lock the
        // same RwLock for reading.
        CasOutcome::Committed(new_tokens) => {
            persist(state)?;
            log::info!(
                "{CMD} refresh_teams: SUCCESS (state updated and persisted, access_token.len={})",
                new_tokens.access_token.len()
            );
            Ok(())
        }
        // Somebody else replaced the token we refreshed from: whatever is in
        // the slot now is newer, so this refresh is a no-op.
        CasOutcome::Discarded { current } if current.is_some() => {
            log::info!("{CMD} refresh_teams: NOOP (concurrent state change; not persisted)");
            Ok(())
        }
        CasOutcome::Discarded { .. } => {
            log::error!(
                "{CMD} refresh_teams: state was cleared during the refresh; re-auth required"
            );
            Err(TEAMS_REAUTH_MSG.to_string())
        }
        CasOutcome::RefreshFailed {
            error: TeamsApiError::InvalidGrant,
            replaced: false,
        } => {
            let cleared = clear_dead_teams_refresh(state, &pre_refresh_access_token);
            if !cleared {
                log::info!(
                    "{CMD} refresh_teams: NOOP (slot replaced before invalid-grant clear; keeping newer session)"
                );
                return Ok(());
            }
            log::error!(
                "{CMD} refresh_teams: Teams refresh token is dead (invalid_grant); discarding tokens and requiring re-auth"
            );
            // The gate releases its slot guard before persistence retries.
            if let Err(e) = persist(state) {
                log::warn!(
                    "{CMD} refresh_teams: failed to persist cleared teams tokens: {}",
                    e
                );
            }
            Err(TEAMS_REAUTH_MSG.to_string())
        }
        // Issue #798: the failed refresh never matched the slot — a newer
        // session was installed mid-flight, so it is alive and this refresh
        // is a no-op (mirrors the Discarded-Some arm above).
        CasOutcome::RefreshFailed { replaced: true, .. } => {
            log::info!("{CMD} refresh_teams: NOOP (slot replaced mid-refresh; not persisted)");
            Ok(())
        }
        CasOutcome::RefreshFailed { error: e, .. } => {
            log::warn!("{CMD} refresh_teams: refresh failed (session kept): {}", e);
            Err(e.to_string())
        }
    }
}

/// IPC error text for a session the user has to re-authorize. The frontend
/// renders the error string verbatim, so it has to name the action rather
/// than a provider error code (issue #564).
const TEAMS_REAUTH_MSG: &str =
    "Your Microsoft Teams session has expired. Sign in again from Settings.";

/// Decodes the `scp` claim from the stored Teams access token's JWT payload
/// (empty when undecodable or no token). Powers the Settings one-time
/// reconnect banner when `Presence.Read` or `profile` is missing — those
/// scopes are needed by the presence gate / availability sync (issue
/// #3.0-P1/P2). Mirrors `get_spotify_granted_scopes`.
#[tauri::command]
pub fn get_teams_granted_scopes(state: tauri::State<'_, Arc<AppState>>) -> Vec<String> {
    log::debug!("{CMD} get_teams_granted_scopes: ENTRY");
    match state.tokens.teams().as_ref() {
        Some(tokens) => decode_teams_granted_scopes(&tokens.access_token),
        None => Vec::new(),
    }
}

/// Truthful, non-secret Teams connection health for the Settings card and
/// Diagnostics. Reads the token slot only for timestamps, presence flags and
/// the decoded `scp` claim; no token value leaves the process.
#[tauri::command]
pub fn get_teams_connection_health(
    state: tauri::State<'_, Arc<AppState>>,
) -> TeamsConnectionHealth {
    log::debug!("{CMD} get_teams_connection_health: ENTRY");
    let tokens = state.tokens.teams().clone();
    crate::teams::connection_health(tokens.as_ref())
}

#[cfg(test)]
mod tests {
    use super::{
        cancel_flow, clear_dead_teams_refresh, may_commit, offload_blocking, poll_teams_auth_core,
        refresh_teams_offloaded, TeamsAuthEvent,
    };
    use crate::teams::{TeamsApiError, TeamsTokens};
    use crate::AppState;
    use parking_lot::Mutex;
    use std::sync::Arc;

    fn tokens() -> TeamsTokens {
        TeamsTokens {
            access_token: "live-teams-token".to_string(),
            refresh_token: Some("live-refresh-token".to_string()),
            expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
        }
    }

    /// Issue #928: `refresh_teams` is a blocking HTTPS round-trip followed by
    /// an atomic `tokens.json` rewrite. `block_on` parks the calling thread, so
    /// a body that still ran inline would report the caller's own thread id —
    /// which in production is the IPC/main thread that owns the window, the
    /// tray menu and window events.
    #[test]
    fn refresh_teams_runs_its_network_and_persist_off_thread() {
        let awaiting = std::thread::current().id();
        let ran_on = Arc::new(Mutex::new(Vec::new()));

        let state = Arc::new(AppState::new());
        state.tokens_load.commit_teams(&state.tokens, tokens());

        let refresh_log = Arc::clone(&ran_on);
        let persist_log = Arc::clone(&ran_on);
        let persisted = Arc::new(Mutex::new(Vec::new()));
        let persist_sink = Arc::clone(&persisted);

        let result = tauri::async_runtime::block_on(refresh_teams_offloaded(
            Arc::clone(&state),
            Box::new(move |_current| {
                refresh_log
                    .lock()
                    .push(("https-refresh", std::thread::current().id()));
                Ok(TeamsTokens {
                    access_token: "refreshed-teams-token".to_string(),
                    refresh_token: Some("refreshed-teams-refresh".to_string()),
                    expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
                })
            }),
            Box::new(move |state| {
                persist_log
                    .lock()
                    .push(("tokens-persist", std::thread::current().id()));
                persist_sink.lock().push(
                    state
                        .tokens
                        .teams()
                        .as_ref()
                        .map(|t| t.access_token.clone()),
                );
                Ok(())
            }),
        ));

        assert_eq!(result, Ok(()));
        let seen = ran_on.lock();
        assert_eq!(
            seen.len(),
            2,
            "both blocking steps must have run (issue #928): {seen:?}"
        );
        for (step, tid) in seen.iter() {
            assert_ne!(
                *tid, awaiting,
                "refresh_teams step `{step}` ran on the awaiting (IPC) thread — \
                 the HTTPS round trip and the fsync would freeze the window for \
                 their whole duration (issue #928)"
            );
        }
        // The offload must not turn the refresh into a no-op: the new tokens
        // are committed and still reach disk.
        assert_eq!(
            *persisted.lock(),
            vec![Some("refreshed-teams-token".to_string())],
            "the refreshed Teams tokens must still be committed and persisted"
        );
    }

    /// The typed dead-session classification must survive the offload: an
    /// `invalid_grant` still drops the session and still asks for a re-sign-in
    /// rather than surfacing a generic failure (issue #564).
    #[test]
    fn refresh_teams_still_classifies_a_dead_session_off_thread() {
        let awaiting = std::thread::current().id();
        let ran_on = Arc::new(Mutex::new(Vec::new()));

        let state = Arc::new(AppState::new());
        state.tokens_load.commit_teams(&state.tokens, tokens());

        let refresh_log = Arc::clone(&ran_on);
        let result = tauri::async_runtime::block_on(refresh_teams_offloaded(
            Arc::clone(&state),
            Box::new(move |_current| {
                refresh_log
                    .lock()
                    .push(("https-refresh", std::thread::current().id()));
                Err(TeamsApiError::InvalidGrant)
            }),
            Box::new(|_state| Ok(())),
        ));

        assert_eq!(
            result,
            Err(super::TEAMS_REAUTH_MSG.to_string()),
            "a dead Teams refresh token must still produce the re-auth message"
        );
        assert!(
            state.tokens.teams().is_none(),
            "the dead Teams session must still be discarded"
        );
        let seen = ran_on.lock();
        assert!(
            !seen.is_empty(),
            "the blocking refresh must still have run (issue #928)"
        );
        for (step, tid) in seen.iter() {
            assert_ne!(
                *tid, awaiting,
                "refresh_teams step `{step}` ran on the awaiting (IPC) thread (issue #928)"
            );
        }
    }

    #[test]
    fn dead_refresh_clear_lets_replacement_win_and_clears_matching_token() {
        let state = AppState::new();
        let tokens = |access: &str| crate::teams::TeamsTokens {
            access_token: access.to_string(),
            refresh_token: Some("refresh".to_string()),
            expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
        };
        state.tokens_load.commit_teams(&state.tokens, tokens("old"));
        state.tokens_load.commit_teams(&state.tokens, tokens("new"));

        assert!(!clear_dead_teams_refresh(&state, "old"));
        assert_eq!(
            state
                .tokens
                .teams()
                .as_ref()
                .map(|tokens| tokens.access_token.as_str()),
            Some("new")
        );
        assert!(clear_dead_teams_refresh(&state, "new"));
        assert!(state.tokens.teams().is_none());
    }
    /// Issue #878: the point of the offload is that the thread which *awaits*
    /// the request is not the thread which *runs* it. `block_on` parks the
    /// calling thread, so work that ran inline would report the caller's own
    /// thread id — exactly the freeze the issue describes.
    #[test]
    fn offloaded_work_runs_off_the_awaiting_thread() {
        let awaiting = std::thread::current().id();
        let worker = tauri::async_runtime::block_on(offload_blocking("test", std::thread::current))
            .expect("the offloaded work must not panic")
            .id();
        assert_ne!(
            worker, awaiting,
            "the device-code request must not run on the thread that awaits it: \
             that thread is the IPC thread, and the HTTPS round-trip would \
             freeze the window until the request answered"
        );
    }

    #[test]
    fn poll_adapter_clamps_the_injected_poll_interval() {
        let current = Mutex::new(Some("device-code".to_string()));

        for (input, expected) in [(0, 1), (1, 1), (15, 15), (20, 15)] {
            let observed = Arc::new(Mutex::new(Vec::new()));
            let captured = Arc::clone(&observed);
            let result = tauri::async_runtime::block_on(poll_teams_auth_core(
                "device-code".to_string(),
                input,
                Arc::new(crate::AppState::new()),
                &current,
                move |_, interval| {
                    captured.lock().push(interval);
                    Err("test poll finished".to_string())
                },
                |_| Ok(()),
                |_| {},
            ));

            assert_eq!(result, Err("test poll finished".to_string()));
            assert_eq!(observed.lock().as_slice(), &[expected]);
        }
    }

    #[test]
    fn successful_poll_with_persistence_failure_keeps_live_session_and_warns() {
        let state = Arc::new(crate::AppState::new());
        let current = Mutex::new(Some("device-code".to_string()));
        let events = Arc::new(Mutex::new(Vec::new()));
        let captured = Arc::clone(&events);

        let result = tauri::async_runtime::block_on(poll_teams_auth_core(
            "device-code".to_string(),
            5,
            Arc::clone(&state),
            &current,
            |_, _| Ok(tokens()),
            |_| Err("keychain unavailable".to_string()),
            move |event| captured.lock().push(event),
        ));

        assert_eq!(result, Ok(()));
        assert_eq!(
            state
                .tokens
                .teams()
                .as_ref()
                .map(|tokens| tokens.access_token.as_str()),
            Some("live-teams-token")
        );
        assert_eq!(
            *events.lock(),
            vec![
                TeamsAuthEvent::PersistWarning("keychain unavailable".to_string()),
                TeamsAuthEvent::Complete,
                TeamsAuthEvent::NavigateSettings,
            ]
        );
    }

    /// The command's body, sliced by the shared literal-aware scanner (so a
    /// brace inside a log string cannot end the slice early) and with the
    /// test module cut off: this module contains the very patterns the
    /// assertions look for, so a whole-file grep would pass vacuously.
    fn device_code_command_source() -> String {
        let src = include_str!("teams_auth.rs");
        let production = &src[..src.find("\n#[cfg(test)]").expect("a test module")];
        assert!(
            production.contains("pub async fn start_teams_auth_device_code("),
            "the command must be an async `#[tauri::command]`: a synchronous body \
             runs inline on the IPC thread while it performs the POST"
        );
        crate::token_io::test_scan::fn_body(production, "fn start_teams_auth_device_code(")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    }

    /// A synchronous call left in the command body is the pre-#878
    /// regression: it runs the HTTPS round-trip on the IPC thread.
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the take-request-then-`offload_blocking`-await shape; the command performs a live HTTPS round-trip, so the offload wiring is pinned at the source.
    #[test]
    fn device_code_command_offloads_its_request() {
        let body = device_code_command_source();
        assert!(
            body.contains("let request = crate::teams::start_teams_auth_device_code;"),
            "the command must take the blocking request as its offload payload"
        );
        assert!(
            body.contains(
                "match offload_blocking(\"start_teams_auth_device_code\", request).await"
            ),
            "the request must be awaited through `offload_blocking`, or the window \
             freezes for the round trip"
        );
    }

    /// Issue #933: a poll may only commit while its own device code is still
    /// the flow the UI is running. Pre-fix the spawned task committed whatever
    /// the code yielded, so an abandoned or superseded attempt still landed —
    /// including a sign-in as a different Microsoft account, which overwrote
    /// the newer flow's tokens and navigated the user away from its code.
    #[test]
    fn superseded_or_cancelled_flows_may_not_commit() {
        let current = Mutex::new(None);

        // Nothing registered: a poll whose start never ran has nothing to land on.
        assert!(!may_commit(&current, "code-a"));

        *current.lock() = Some("code-a".to_string());
        assert!(
            may_commit(&current, "code-a"),
            "the flow the UI started may commit its tokens"
        );

        // A newer sign-in supersedes it: the older poll is discarded, the
        // newer one may still commit.
        *current.lock() = Some("code-b".to_string());
        assert!(!may_commit(&current, "code-a"));
        assert!(may_commit(&current, "code-b"));

        // Cancelling is identity-scoped. The slot now holds the newer flow, so
        // the late cancel the restarted sign-in's reset fired for the code it
        // abandoned is a no-op: it must not revoke the flow that replaced it.
        assert!(
            !cancel_flow(&current, "code-a"),
            "a cancel for an abandoned code must not clear the newer flow"
        );
        assert!(
            may_commit(&current, "code-b"),
            "the newer flow must still be able to commit"
        );
        assert!(cancel_flow(&current, "code-b"));
        assert!(
            !may_commit(&current, "code-b"),
            "a cancelled flow may not commit"
        );
        assert!(
            !cancel_flow(&current, "code-b"),
            "cancelling an already-cleared slot is a no-op"
        );
    }

    /// The gate has to sit before the recovery-aware commit wrapper. A check
    /// placed after `commit_teams` would already have overwritten the newer
    /// flow's tokens. Structural because reaching those lines needs a live
    /// `AppHandle` and the blocking poll loop.
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the `may_commit(` gate BEFORE the `commit_teams(` write; reaching those lines needs a live `AppHandle` and the blocking poll loop, so the ordering is pinned at the source.
    #[test]
    fn the_commit_gate_precedes_the_token_slot_write() {
        let src = include_str!("teams_auth.rs");
        let production = &src[..src.find("\n#[cfg(test)]").expect("a test module")];
        let body = crate::token_io::test_scan::fn_body(production, "async fn poll_teams_auth_core");
        let gate = body
            .find("may_commit(")
            .expect("poll_teams_auth_core must gate its commit on the flow being current");
        let commit = body
            .find("commit_teams(")
            .expect("poll_teams_auth_core must commit the tokens it polled");
        assert!(
            gate < commit,
            "the supersession gate must run before the token slot is written, or \
             the stale commit has already clobbered the newer flow's tokens"
        );
    }
}
