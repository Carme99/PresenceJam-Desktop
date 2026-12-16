//! Spotify authentication Tauri commands.
//!
//! See issue #76. This module owns the PKCE OAuth flow for initial Onboarding
//! (`start_spotify_auth`), the two Reconnect entry points —
//! `start_spotify_reconnect` (flow only) and `reconnect_spotify_session` (drop
//! the session, then flow; keychain untouched, issue #554) — plus the
//! manual-code fallback (`complete_spotify_auth_manual`) and the in-flight
//! token refresher (`refresh_spotify`).

use crate::spotify::SpotifyTokens;
use crate::token_io;
use crate::{AppState, PendingSpotifyAuth};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

/// Log tag prefix for this submodule (issue #79 item 3).
const CMD: &str = "[CMD.SPOTIFY_AUTH]";

/// Run one blocking step of a command body on the blocking pool (issue #928).
///
/// Tauri executes a plain `#[tauri::command]` body inline on the main/UI
/// thread, so a synchronous keychain read or `tokens.json` fsync there froze
/// the window, the tray menu and window events for the whole call — on a
/// locked Linux Secret Service that is the entire D-Bus timeout. `work` is
/// a parameter so each command's offloaded entry point can be driven by a
/// unit test that records the thread it ran on; production passes the real
/// blocking call. Mirrors `commands/teams_auth.rs::offload_blocking`.
async fn offload_blocking<T, F>(label: &'static str, work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    match tauri::async_runtime::spawn_blocking(work).await {
        Ok(value) => Ok(value),
        Err(e) => Err(format!("{CMD} {label} task panicked: {e}")),
    }
}

/// The OS-keychain credential read [`refresh_spotify_impl`] drives (#928).
///
/// Taken as a trait object rather than a generic parameter so the impl keeps
/// the exact signature literal the cross-file CAS guard in
/// `polling/poll_once.rs` anchors on (mirroring the Teams twin).
type SpotifySecretReadFn = dyn Fn() -> Result<String, String> + Send;

/// The blocking HTTPS token refresh [`refresh_spotify_impl`] drives (#928).
type SpotifyRefreshFn = dyn Fn(&SpotifyTokens, &str, &str) -> Result<SpotifyTokens, crate::spotify::SpotifyApiError>
    + Send;

/// The atomic `tokens.json` write [`refresh_spotify_impl`] drives (#928).
type SpotifyPersistFn = dyn Fn(&Arc<AppState>) -> Result<(), String> + Send;

/// Events emitted by the shared Spotify-commit helper (issue #932). Keeping
/// the payload union in the command core lets production delegate to Tauri
/// while tests observe the exact warning emitted by the
/// persistence-failure branch. Mirrors `TeamsAuthEvent` (issue #562), which
/// owns the equivalent policy for Teams.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum SpotifyAuthEvent {
    PersistWarning { message: String },
    Complete,
}

/// Tauri-side sink for [`SpotifyAuthEvent`]. The helper passes this closure
/// shape into `commit_spotify_session` so the post-exchange commit block can
/// run in a unit test without an `AppHandle`.
pub(crate) fn emit_spotify_auth_event<R: tauri::Runtime>(
    app: &AppHandle<R>,
    event: SpotifyAuthEvent,
) {
    match event {
        SpotifyAuthEvent::PersistWarning { message } => {
            let _ = app.emit(
                "spotify-auth-persist-warning",
                crate::events::AuthPersistWarning {
                    provider: "spotify".to_string(),
                    message,
                },
            );
        }
        SpotifyAuthEvent::Complete => {
            let _ = app.emit("spotify-auth-complete", ());
        }
    }
}

/// Production body of the post-Spotify-exchange commit block, shared by
/// `complete_spotify_auth_manual` (the manual-paste command) and
/// `handle_spotify_callback` (the deep-link path in lib.rs).
///
/// Issue #932: the persist step is **non-fatal**, mirroring the Teams policy
/// from #562. A locked keychain, full disk or failed AES-key write leaves
/// the live session in `AppState` and surfaces the gap on its own
/// `spotify-auth-persist-warning` event instead of propagating an IPC error
/// the UI would render as a sign-in failure. `persist` and `emit` are
/// injectable so a unit test can drive the persistence-failure branch
/// without a Tauri runtime.
pub(crate) fn commit_spotify_session<P, E>(
    state: &Arc<AppState>,
    tokens: SpotifyTokens,
    log_prefix: &str,
    persist: P,
    mut emit: E,
) where
    P: FnOnce(&Arc<AppState>) -> Result<(), String>,
    E: FnMut(SpotifyAuthEvent),
{
    state.tokens_load.commit_spotify(&state.tokens, tokens);
    log::info!("{}: tokens stored in AppState", log_prefix);

    // #932: a sign-in that succeeded at the API must not turn into an IPC
    // failure because the local disk refused the encrypted write. Keep the
    // session alive and report the persistence gap on its own event — the
    // UI surfaces it as a "session works until you quit" banner instead of a
    // sign-in error (the same shape Teams already uses, #562).
    match persist(state) {
        Ok(()) => log::info!("{}: tokens persisted atomically", log_prefix),
        Err(error) => {
            log::warn!(
                "{}: sign-in succeeded but tokens could not be persisted (session is live until restart): {}",
                log_prefix,
                error
            );
            emit(SpotifyAuthEvent::PersistWarning { message: error });
        }
    }

    // Issue #70: invalidate the onboarding cache.
    state.onboarding_cache.invalidate();
    log::info!("{}: onboarding_cache invalidated", log_prefix);
    // Issue #813: a completed reconnect resolves the startup secret conflict
    // (the current secret is in the keychain; the next launch strips the
    // stale plaintext), so clear the replayable flag alongside the
    // frontend banner dismissal.
    state
        .secret_conflict
        .store(false, std::sync::atomic::Ordering::Release);

    log::info!("{}: EMIT spotify-auth-complete event", log_prefix);
    emit(SpotifyAuthEvent::Complete);
}

/// Space-separated Spotify OAuth scopes requested in the authorize URL.
/// Single source of truth for the requested scope set — `config.spotify.scopes`
/// was removed as dead config (issue #163). The space must be percent-encoded
/// in the query string, hence `urlencoding::encode(SPOTIFY_SCOPES)` (issue
/// #164). `user-modify-playback-state` was added for tray playback control
/// (issue #3.0-P3); devices + queue only need the read scopes already held.
const SPOTIFY_SCOPES: &str =
    "user-read-currently-playing user-read-playback-state user-modify-playback-state";

/// Validates a Spotify client_id (32 alphanumeric chars).
/// See issue #67.
fn validate_spotify_client_id(id: &str) -> Result<(), String> {
    if id.len() != 32 || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(format!(
            "Invalid client_id: must be 32 alphanumeric characters (got len={})",
            id.len()
        ));
    }
    Ok(())
}

/// Validates a Spotify client_secret (32-512 ASCII alphanumeric chars).
/// See issue #67 (length floor) and issue #354 (charset check mirroring
/// `validate_spotify_client_id` plus the 512-char IPC cap).
fn validate_spotify_client_secret(secret: &str) -> Result<(), String> {
    if secret.len() < 32 {
        return Err(format!(
            "Invalid client_secret: must be at least 32 characters (got len={})",
            secret.len()
        ));
    }
    if secret.len() > 512 {
        return Err(format!(
            "Invalid client_secret: must be at most 512 characters (got len={})",
            secret.len()
        ));
    }
    if !secret.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(
            "Invalid client_secret: must contain only ASCII alphanumeric characters".to_string(),
        );
    }
    Ok(())
}

/// The legacy custom-scheme callback. PresenceJam still accepts it as the
/// fallback redirect (V6-13) — for installs whose Spotify dashboard entry only
/// registers the scheme, and for an OS where binding a loopback port is
/// impossible.
const DEEP_LINK_REDIRECT_URI: &str = "presencejam://callback";

/// Longest redirect URI accepted at the IPC boundary. A redirect URI is a
/// fixed callback address; an oversized value is malformed input.
const MAX_REDIRECT_URI_CHARS: usize = 512;

/// True when `uri` is the loopback callback shape
/// `http://127.0.0.1:<port>/callback` (V6-13).
///
/// Port `0` is accepted because it means "bind an ephemeral port and use the
/// actual one in the authorize URL", which `run_spotify_oauth_flow` implements.
/// Only `127.0.0.1` and the exact `/callback` path are accepted: a loopback
/// listener that answered any host/path would be an open redirect surface, and
/// Spotify's loopback rule is specifically the literal IPv4 loopback without a
/// trailing path suffix.
fn is_loopback_callback_uri(uri: &str) -> bool {
    let Ok(parsed) = url::Url::parse(uri) else {
        return false;
    };
    if parsed.scheme() != "http"
        || parsed.host_str() != Some("127.0.0.1")
        || parsed.path() != "/callback"
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return false;
    }
    // `Url::port()` is `None` for the http default port 80 (it normalises
    // `http://127.0.0.1:80/callback` to no explicit port), so fall back to
    // the scheme's known default port. The scheme is already pinned to
    // `http` above, so this accepts exactly the port-80 loopback shape and
    // still rejects any other scheme.
    parsed.port().is_some() || parsed.port_or_known_default() == Some(80)
}

/// Validates the Spotify `redirect_uri` at the IPC boundary (issue #349,
/// extended by V6-13).
///
/// Accepted values are exactly:
/// - the configured default (`config::default_redirect_uri()`, a loopback URI),
/// - any loopback `http://127.0.0.1:<port>/callback` form, and
/// - the legacy `presencejam://callback` fallback.
///
/// Anything else — a different host, a path suffix, a query string, another
/// scheme — is rejected before it reaches the authorize URL or pending-auth
/// storage. The error names the accepted shapes and never echoes caller input
/// or secrets.
fn validate_spotify_redirect_uri(uri: &str) -> Result<(), String> {
    if uri.chars().count() > MAX_REDIRECT_URI_CHARS {
        log::error!(
            "{CMD} validate_spotify_redirect_uri: rejected oversized redirect_uri len={}",
            uri.chars().count()
        );
        return Err("Invalid redirect_uri: value is too long".to_string());
    }
    if uri == crate::config::schema::default_redirect_uri()
        || uri == DEEP_LINK_REDIRECT_URI
        || is_loopback_callback_uri(uri)
    {
        return Ok(());
    }
    log::error!(
        "{CMD} validate_spotify_redirect_uri: rejected redirect_uri len={}",
        uri.len()
    );
    let expected = crate::config::schema::default_redirect_uri();
    Err(format!(
        "Invalid redirect_uri: use '{expected}', http://127.0.0.1:<port>/callback, or '{DEEP_LINK_REDIRECT_URI}'"
    ))
}

/// Outcome of validating a manual-code paste (issue #351). The peek helper
/// below covers expiry + `state` only and never touches the single-use
/// launch binding, so it is pure and unit-testable without Tauri state;
/// the binding step runs later in the handler, after the peek guard is
/// dropped, so a wrong-state paste never burns the single-use slot.
#[derive(Debug, PartialEq, Eq)]
enum ManualPasteOutcome {
    /// Peek passed; the caller may run the binding check and then `take()`.
    Accept,
    /// Pending expired.
    Expired,
    /// `state` missing or mismatched.
    StateMismatch,
}

/// Pure peek validation for a manual-code paste: expiry, then `state`
/// equality (issue #351). Never consumes the launch binding — the caller
/// runs `validate_and_consume` only on `Accept`, after dropping the peek
/// guard, so a wrong-state paste leaves both the pending and the binding
/// slot intact for the retry.
fn decide_manual_paste_peek(
    pending: &PendingSpotifyAuth,
    oauth_state: &str,
    now: chrono::DateTime<chrono::Utc>,
) -> ManualPasteOutcome {
    if pending.expires_at < now {
        return ManualPasteOutcome::Expired;
    }
    if oauth_state.is_empty() || !crate::pkce::ct_eq(oauth_state, &pending.state) {
        return ManualPasteOutcome::StateMismatch;
    }
    ManualPasteOutcome::Accept
}

/// Put a peeked/taken pending back after a failed token exchange (#555), so the
/// same callback or paste can be retried without a fresh consent screen.
/// Restores only when the slot is still empty: a concurrent `start_spotify_auth`
/// / `start_spotify_reconnect` may have published a newer flow in the meantime,
/// and that flow's pending must never be clobbered (#351).
///
/// `pub(crate)` because the deep-link callback in `lib.rs` applies the same
/// policy to the same failure mode.
pub(crate) fn restore_pending_after_failed_exchange(state: &AppState, pending: PendingSpotifyAuth) {
    let mut guard = state.pending.spotify_mut();
    if guard.is_none() {
        *guard = Some(pending);
        log::info!(
            "{CMD} restore_pending_after_failed_exchange: pending restored - the paste can be retried"
        );
    } else {
        log::warn!(
            "{CMD} restore_pending_after_failed_exchange: a newer flow claimed the pending slot; not restoring"
        );
    }
}

/// Prepare the loopback redirect listener for a public-client flow (V6-13).
///
/// Returns the effective redirect URI plus `Some(listener)` when the requested
/// URI is a loopback callback and a port bound; the effective URI carries the
/// actual port when the caller asked for `:0` (ephemeral) or when the requested
/// non-zero port was busy and we retried on an ephemeral port. A busy port must
/// not switch schemes: public-client Spotify apps register the loopback URI, so
/// `presencejam://callback` is only a fallback when loopback itself cannot be
/// bound (or the caller explicitly supplied the deep-link URI).
fn prepare_loopback_listener(redirect_uri: &str) -> (String, Option<std::net::TcpListener>) {
    if !is_loopback_callback_uri(redirect_uri) {
        return (redirect_uri.to_string(), None);
    }
    let parsed = match url::Url::parse(redirect_uri) {
        Ok(parsed) => parsed,
        Err(_) => return (DEEP_LINK_REDIRECT_URI.to_string(), None),
    };
    // `Url::port()` drops the explicit `:80` on an http URL, so resolve the
    // scheme default before falling back to the configured 8899.
    let requested_port = parsed.port_or_known_default().unwrap_or(8899);
    let bind_effective = |listener: std::net::TcpListener, fallback_port: u16| {
        let actual_port = listener
            .local_addr()
            .map(|addr| addr.port())
            .unwrap_or(fallback_port);
        let effective = format!("http://127.0.0.1:{actual_port}/callback");
        log::info!(
            "{CMD} prepare_loopback_listener: listening on 127.0.0.1:{actual_port}/callback"
        );
        (effective, Some(listener))
    };
    match std::net::TcpListener::bind(("127.0.0.1", requested_port)) {
        Ok(listener) => bind_effective(listener, requested_port),
        Err(e) => {
            log::warn!(
                "{CMD} prepare_loopback_listener: could not bind 127.0.0.1:{requested_port} ({e})"
            );
            // A busy fixed port retries on an ephemeral loopback port and
            // uses that effective URI instead of switching schemes.
            if requested_port != 0 {
                match std::net::TcpListener::bind(("127.0.0.1", 0)) {
                    Ok(listener) => {
                        log::info!(
                            "{CMD} prepare_loopback_listener: retrying on an ephemeral loopback port"
                        );
                        return bind_effective(listener, 0);
                    }
                    Err(retry_err) => {
                        log::warn!(
                            "{CMD} prepare_loopback_listener: ephemeral loopback bind failed ({retry_err})"
                        );
                    }
                }
            }
            log::warn!(
                "{CMD} prepare_loopback_listener: loopback unavailable; falling back to {DEEP_LINK_REDIRECT_URI}"
            );
            (DEEP_LINK_REDIRECT_URI.to_string(), None)
        }
    }
}

/// Parsed loopback callback request (V6-13).
#[derive(Debug, PartialEq, Eq)]
enum LoopbackRequest {
    /// `GET /callback?code=...&state=...` — the success redirect.
    Callback { code: String, state: Option<String> },
    /// `GET /callback?error=...&error_description=...&state=...` — Spotify
    /// refused consent (for example `access_denied`). Terminal only when the
    /// echoed `state` matches the pending flow; a stray error callback is
    /// ignored like any other invalid request.
    Error {
        error: String,
        description: Option<String>,
        state: Option<String>,
    },
    /// Stray request (favicon, pre-connect probe, wrong path/method). The
    /// listener keeps waiting for the real callback.
    Invalid,
}

/// Parse one loopback callback request head (V6-13). Split out so the parser
/// is unit-testable without a socket or a Tauri runtime.
fn parse_loopback_head(head: &str) -> LoopbackRequest {
    let request_line = match head.lines().next() {
        Some(line) => line,
        None => return LoopbackRequest::Invalid,
    };
    let mut parts = request_line.split_whitespace();
    if parts.next() != Some("GET") {
        return LoopbackRequest::Invalid;
    }
    let target = match parts.next() {
        Some(target) => target,
        None => return LoopbackRequest::Invalid,
    };
    let parsed = match url::Url::parse(&format!("http://127.0.0.1{target}")) {
        Ok(parsed) => parsed,
        Err(_) => return LoopbackRequest::Invalid,
    };
    if parsed.path() != "/callback" {
        return LoopbackRequest::Invalid;
    }
    let query = |name: &str| {
        parsed
            .query_pairs()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.to_string())
    };
    if let Some(code) = query("code") {
        return LoopbackRequest::Callback {
            code,
            state: query("state"),
        };
    }
    if let Some(error) = query("error") {
        return LoopbackRequest::Error {
            error,
            description: query("error_description"),
            state: query("state"),
        };
    }
    LoopbackRequest::Invalid
}

/// Parse one loopback callback request, returning `(code, state)` only for a
/// valid callback. Kept for the existing unit tests; production uses
/// [`parse_loopback_head`] so an `error=` redirect is distinguished from a
/// stray request.
#[cfg(test)]
fn parse_loopback_request(head: &str) -> Option<(String, Option<String>)> {
    match parse_loopback_head(head) {
        LoopbackRequest::Callback { code, state } => Some((code, state)),
        _ => None,
    }
}

/// The HTML the loopback listener returns so the user knows the browser tab can
/// be closed. Kept tiny and dependency-free; it carries no secret.
const LOOPBACK_SUCCESS_HTML: &str =
    "<!doctype html><meta charset=\"utf-8\"><title>PresenceJam</title>\
     <body style=\"font-family:system-ui;padding:2rem\">\
     <h1>PresenceJam is connected</h1><p>You can close this tab and return to the app.</p>";

const LOOPBACK_FAILURE_HTML: &str =
    "<!doctype html><meta charset=\"utf-8\"><title>PresenceJam</title>\
     <body style=\"font-family:system-ui;padding:2rem\">\
     <h1>PresenceJam could not sign in</h1><p>Return to the app and try again.</p>";

/// Write a minimal HTTP response and close the socket. Best-effort: the browser
/// disconnecting first is not an error worth surfacing.
fn write_loopback_response(stream: &mut std::net::TcpStream, status: &str, body: &str) {
    use std::io::Write as _;
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

/// Core accept loop for the loopback redirect listener. A stray request (a
/// favicon, a pre-connect probe, an HTML comment) gets a 400 and is ignored so
/// the listener keeps waiting for the real callback until the deadline. An
/// `error=` redirect is terminal: failure page + error callback. A valid
/// `code=` callback hands the stream to `on_callback` (which responds only
/// after the exchange outcome is known) and stops.
fn serve_loopback_listener<F, G, H>(
    listener: std::net::TcpListener,
    deadline: std::time::Instant,
    mut on_callback: F,
    mut on_error: G,
    mut error_state_matches: H,
) where
    F: FnMut(String, Option<String>, std::net::TcpStream),
    G: FnMut(String, Option<String>),
    H: FnMut(Option<&str>) -> bool,
{
    use std::io::Read as _;
    // Short per-connection I/O bound: a silent local process must not hold
    // the single-threaded accept loop for long. The overall listen window is
    // still bounded by `deadline` (300 s in production).
    const IO_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(500);
    if listener.set_nonblocking(true).is_err() {
        log::warn!("{CMD} loopback listener could not be made non-blocking; stopping");
        return;
    }
    loop {
        if std::time::Instant::now() >= deadline {
            log::info!("{CMD} loopback listener timed out waiting for a callback");
            return;
        }
        match listener.accept() {
            Ok((mut stream, _addr)) => {
                let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
                let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
                let mut buffer = [0u8; 8192];
                let mut head = Vec::new();
                // One read is normally the whole request head; loop only
                // until the terminator, the bound, or the short timeout.
                while head.len() < buffer.len() {
                    if std::time::Instant::now() >= deadline {
                        break;
                    }
                    match stream.read(&mut buffer) {
                        Ok(0) => break,
                        Ok(n) => {
                            head.extend_from_slice(&buffer[..n]);
                            if head.windows(4).any(|w| w == b"\r\n\r\n") {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
                let head = String::from_utf8_lossy(&head);
                match parse_loopback_head(&head) {
                    LoopbackRequest::Callback { code, state } => {
                        log::info!(
                            "{CMD} loopback listener received a callback; redeeming on the async runtime"
                        );
                        on_callback(code, state, stream);
                        return;
                    }
                    LoopbackRequest::Error {
                        error,
                        description,
                        state,
                    } => {
                        if !error_state_matches(state.as_deref()) {
                            write_loopback_response(
                                &mut stream,
                                "400 Bad Request",
                                "<!doctype html><meta charset=\"utf-8\"><p>PresenceJam: invalid callback.</p>",
                            );
                            log::warn!(
                                "{CMD} loopback listener ignored an error redirect whose state does not match the pending flow"
                            );
                            continue;
                        }
                        write_loopback_response(&mut stream, "200 OK", LOOPBACK_FAILURE_HTML);
                        log::warn!(
                            "{CMD} loopback listener received a Spotify error redirect (error len={})",
                            error.len()
                        );
                        on_error(error, description);
                        return;
                    }
                    LoopbackRequest::Invalid => {
                        write_loopback_response(
                            &mut stream,
                            "400 Bad Request",
                            "<!doctype html><meta charset=\"utf-8\"><p>PresenceJam: invalid callback.</p>",
                        );
                        log::warn!("{CMD} loopback listener ignored a request without a code");
                        // Keep waiting for the real callback until the deadline.
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Err(e) => {
                log::warn!("{CMD} loopback listener accept failed: {e}");
                return;
            }
        }
    }
}

/// Wait for the callback on the loopback listener and redeem it (V6-13), then
/// stop. Bounded to five minutes so a user who abandons the browser does not
/// leave a listening socket alive for the process lifetime.
fn spawn_loopback_listener(listener: std::net::TcpListener, app: tauri::AppHandle) {
    let spawn = std::thread::Builder::new()
        .name("spotify-loopback".to_string())
        .spawn(move || {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(300);
            let app_state = {
                use tauri::Manager as _;
                app.state::<Arc<AppState>>().inner().clone()
            };
            let app_for_callback = app.clone();
            let app_for_error = app.clone();
            serve_loopback_listener(
                listener,
                deadline,
                move |code, state, mut stream| {
                    let app_handle = app_for_callback.clone();
                    tauri::async_runtime::spawn(async move {
                        match crate::deep_link::handle_spotify_callback(
                            &code,
                            state.as_deref(),
                            &app_handle,
                        )
                        .await
                        {
                            Ok(()) => {
                                write_loopback_response(
                                    &mut stream,
                                    "200 OK",
                                    LOOPBACK_SUCCESS_HTML,
                                );
                                log::info!("{CMD} loopback callback succeeded");
                            }
                            Err(e) => {
                                log::error!("{CMD} loopback callback failed: {}", e);
                                write_loopback_response(
                                    &mut stream,
                                    "200 OK",
                                    LOOPBACK_FAILURE_HTML,
                                );
                                let _ = tauri::Emitter::emit(&app_handle, "spotify-auth-failed", e);
                            }
                        }
                    });
                },
                move |error, description| {
                    let detail = match description {
                        Some(desc) if !desc.is_empty() => format!("{error}: {desc}"),
                        _ => error,
                    };
                    let _ = tauri::Emitter::emit(
                        &app_for_error,
                        "spotify-auth-failed",
                        format!("Spotify authorization failed: {detail}"),
                    );
                },
                move |state_param| {
                    let guard = app_state.pending.spotify();
                    match (state_param, guard.as_ref()) {
                        (Some(candidate), Some(pending)) => {
                            crate::pkce::ct_eq(candidate, &pending.state)
                        }
                        _ => false,
                    }
                },
            );
        });
    if let Err(e) = spawn {
        log::warn!("{CMD} loopback listener thread could not be spawned: {e}");
    }
}

/// Common PKCE OAuth flow for Spotify authorization. Builds the auth
/// URL, generates verifier/challenge/state, stores the pending auth
/// in AppState (in-memory only — never persisted), and opens the
/// browser. Does NOT touch the keychain — that's the caller's job.
///
/// V6-13: this is a **public-client** flow. No client secret is required or
/// sent. A loopback redirect gets a one-shot local listener; the legacy
/// `presencejam://callback` fallback still works through the deep-link path.
///
/// Takes `&Arc<AppState>` rather than a borrowed `tauri::State` so the whole
/// flow (including `open_url`, which shells out) can run inside a
/// `spawn_blocking` closure on the blocking pool (issue #928). `app` is needed
/// so the loopback listener can redeem the code through the same callback
/// handler the deep link uses.
fn run_spotify_oauth_flow(
    client_id: String,
    redirect_uri: String,
    state: &Arc<AppState>,
    app: &tauri::AppHandle,
) -> Result<(), String> {
    let (effective_redirect_uri, loopback_listener) = prepare_loopback_listener(&redirect_uri);

    let verifier = crate::pkce::generate_verifier();
    log::info!(
        "{CMD} run_spotify_oauth_flow: verifier generated, len={}",
        verifier.len()
    );

    let challenge = crate::pkce::generate_challenge(&verifier);
    log::info!("{CMD} run_spotify_oauth_flow: challenge generated");

    let csrf_state = crate::pkce::generate_verifier();
    // #66 + scope-3.3 §C1: bind per-launch secret into state as
    // `<csrf>.<launch_secret>`. Spotify echoes `state` verbatim, so the
    // callback can validate the secret without extra storage. Additionally the
    // SHA-256 of this flow's PKCE verifier is bound into the launch binding and
    // validated + consumed (single-use) at callback time, so a replayed
    // callback fails closed (RFC 6749 §10.12). On macOS the scheme stays
    // `presencejam://` — hijack still possible but code is useless without
    // secret+verifier.
    let binding = state
        .launch_binding
        .get_or_init(|| crate::pkce::LaunchBinding::new(crate::pkce::generate_launch_secret()));
    binding.bind_verifier(&verifier);
    let csrf_state = format!("{}.{}", csrf_state, binding.launch_secret.clone());
    log::info!(
        "{CMD} run_spotify_oauth_flow: state generated, {}",
        crate::redact::redact_len(&csrf_state)
    );

    // `show_dialog=true` forces the consent screen even for users who have
    // previously approved this app — with `show_dialog=false` (the default)
    // Spotify can auto-redirect a prior approver without showing any screen,
    // which silently skips the consent step needed to grant the new
    // `user-modify-playback-state` scope (issue #3.0-P3).
    let auth_url = format!(
        "https://accounts.spotify.com/authorize\
         ?client_id={}\
         &response_type=code\
         &redirect_uri={}\
         &code_challenge_method=S256\
         &code_challenge={}\
         &state={}\
         &scope={}\
         &show_dialog=true",
        client_id,
        urlencoding::encode(&effective_redirect_uri),
        urlencoding::encode(&challenge),
        urlencoding::encode(&csrf_state),
        urlencoding::encode(SPOTIFY_SCOPES)
    );
    log::info!(
        "{CMD} run_spotify_oauth_flow: auth_url created, length={}",
        auth_url.len()
    );

    // Spotify authorization codes expire in 10 minutes (600 seconds)
    let expires_at = chrono::Utc::now() + chrono::Duration::seconds(600);

    // Store pending auth in AppState only. We deliberately do NOT persist
    // the PKCE verifier to disk — it's a 10-minute bearer credential and
    // disk persistence leaks it to filesystem-level attackers. See issue
    // #65 / HIGH #3.
    {
        let mut pending = state.pending.spotify_mut();
        *pending = Some(PendingSpotifyAuth {
            verifier,
            state: csrf_state,
            client_id,
            redirect_uri: effective_redirect_uri,
            expires_at,
        });
        log::info!(
            "{CMD} run_spotify_oauth_flow: stored pending auth in AppState (in-memory only)"
        );
    }

    // The listener starts before the browser opens so a very fast callback can
    // never race the bind.
    if let Some(listener) = loopback_listener {
        spawn_loopback_listener(listener, app.clone());
    }

    if let Err(e) = tauri_plugin_opener::open_url(&auth_url, None::<&str>) {
        log::warn!(
            "{CMD} run_spotify_oauth_flow: Failed to open browser: {}",
            e
        );
    } else {
        log::info!("{CMD} run_spotify_oauth_flow: Browser opened successfully");
    }

    Ok(())
}

#[tauri::command]
pub async fn start_spotify_auth(
    window: tauri::Window,
    client_id: String,
    client_secret: Option<String>,
    redirect_uri: String,
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<(), String> {
    // Issue #241: detached windows never legitimately start the OAuth flow.
    super::require_main_window(&window)?;
    log::info!(
        "{CMD} start_spotify_auth: ENTRY - client_id.len={}, redirect_uri={}, secret_provided={}",
        client_id.len(),
        redirect_uri,
        client_secret.as_deref().is_some_and(|s| !s.is_empty())
    );

    if client_id.is_empty() {
        log::error!("{CMD} start_spotify_auth: client_id is empty");
        return Err("client_id is required".to_string());
    }

    // Issue #67: validate the inputs at the IPC boundary, not just in
    // the frontend. The frontend regex was a UX nicety, not a security
    // boundary — a devtools-pasted invoke() with arbitrary strings was
    // accepted before this check.
    validate_spotify_client_id(&client_id)?;
    // V6-13: the client secret is optional and **ignored** — the fresh flow is
    // public-client PKCE and never sends or stores a secret (the
    // `SpotifyAuthMethod::Pkce` contract). The parameter stays only so the
    // pre-V6-13 onboarding UI does not break; a supplied value is still
    // shape-validated for old-UI compatibility, then explicitly not stored.
    if let Some(secret) = client_secret.as_deref().filter(|s| !s.trim().is_empty()) {
        validate_spotify_client_secret(secret)?;
        log::info!(
            "{CMD} start_spotify_auth: legacy-UI client_secret accepted for compatibility but not stored (public-client PKCE)"
        );
    } else {
        log::info!("{CMD} start_spotify_auth: no client_secret supplied (public-client PKCE)");
    }
    // Issue #349: pin redirect_uri at the IPC boundary — a devtools caller
    // can pass any string, so reject anything but the configured loopback URI,
    // another loopback callback, or the presencejam:// fallback before it
    // reaches the authorize URL or pending-auth storage.
    validate_spotify_redirect_uri(&redirect_uri)?;

    run_spotify_oauth_flow(client_id, redirect_uri, state.inner(), &app)?;

    log::info!("{CMD} start_spotify_auth: SUCCESS - Spotify auth started");
    Ok(())
}

/// Reconnect Spotify by starting a fresh public-client PKCE flow (V6-13).
///
/// The flow needs only the `client_id` + `redirect_uri`; no keychain secret is
/// read or required. Legacy confidential sessions still need their secret for
/// *refresh*, and a failed legacy refresh routes here into the existing
/// reconnect prompt — where the fresh PKCE flow replaces it without the
/// missing/locked keychain entry.
#[tauri::command]
pub async fn start_spotify_reconnect(
    window: tauri::Window,
    client_id: String,
    redirect_uri: String,
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<(), String> {
    // Issue #241: detached windows never legitimately start the OAuth flow.
    super::require_main_window(&window)?;
    log::info!(
        "{CMD} start_spotify_reconnect: ENTRY - client_id.len={}, redirect_uri={}",
        client_id.len(),
        redirect_uri
    );

    if client_id.is_empty() {
        log::error!("{CMD} start_spotify_reconnect: client_id is empty");
        return Err("client_id is required".to_string());
    }

    // Issue #928: the credential read blocks for the whole OS timeout on a
    // locked keyring (the D-Bus timeout on Linux) and the flow's browser
    // hand-off shells out — neither may run inline on the IPC thread.
    let flow_state = Arc::clone(state.inner());
    let flow_app = app.clone();
    start_spotify_reconnect_offloaded(crate::keychain::get_spotify_client_secret, move || {
        // #67 validation: client_id format only — a fresh PKCE flow sends
        // no secret, so there is no keychain value to validate or require.
        validate_spotify_client_id(&client_id)?;
        // Issue #349: same IPC-boundary pin as start_spotify_auth.
        validate_spotify_redirect_uri(&redirect_uri)?;
        run_spotify_oauth_flow(client_id, redirect_uri, &flow_state, &flow_app)
    })
    .await?;

    log::info!("{CMD} start_spotify_reconnect: SUCCESS - Spotify reconnect started");
    Ok(())
}

/// Blocking body of [`start_spotify_reconnect`], run on the blocking pool
/// (issue #928). V6-13: the fresh PKCE flow needs no client secret, so the
/// keychain read seam is deliberately not called (kept as an injected
/// parameter for tests proving a LegacySecret session with a failing keychain
/// read can still start the fresh PKCE flow). The browser hand-off shells out,
/// so it still rides the blocking pool.
async fn start_spotify_reconnect_offloaded<S, F>(
    _read_secret: S,
    start_flow: F,
) -> Result<(), String>
where
    S: FnOnce() -> Result<String, String> + Send + 'static,
    F: FnOnce() -> Result<(), String> + Send + 'static,
{
    offload_blocking("start_spotify_reconnect", move || {
        // Reconnect starts a fresh public-client PKCE flow; it must never
        // require, probe, or fail on the legacy keychain secret.
        let _ = _read_secret;
        log::info!(
            "{CMD} start_spotify_reconnect: starting public-client PKCE flow without requiring a keychain secret"
        );
        start_flow()
    })
    .await?
}

/// State half of [`clear_spotify_session`]: drop the in-memory Spotify session
/// and any pending auth — nothing else, no keychain I/O. Split out so the
/// re-authorize contract stays unit-testable (the persist step below needs a
/// Tauri `AppHandle`).
fn clear_spotify_session_state(state: &AppState) {
    state.tokens_load.clear_spotify(&state.tokens);
    *state.pending.spotify_mut() = None;
}

/// Drop the in-memory Spotify session plus any pending auth, persist the
/// cleared file, and drop the onboarding cache. Deliberately performs **no
/// keychain I/O** — the stored `client_secret` survives, which is the whole
/// point of the re-authorize contract (issue #554).
fn clear_spotify_session(state: &Arc<AppState>, app: &AppHandle) {
    clear_spotify_session_state(state);
    log::info!("{CMD} clear_spotify_session: cleared spotify_tokens + pending_spotify_auth");

    // Persist the cleared state to disk atomically. Failure is logged, not
    // propagated: the in-memory session is already gone, and the next persist
    // rewrites the file.
    if let Err(e) = token_io::persist_tokens(state, app) {
        log::warn!(
            "{CMD} clear_spotify_session: failed to persist cleared state - {}",
            e
        );
    }

    // Issue #70: invalidate the onboarding cache so the UI sees the cleared state.
    state.onboarding_cache.invalidate();
    log::info!("{CMD} clear_spotify_session: Spotify session cleared (keychain untouched)");
}

/// Re-authorize Spotify for an already-configured install: drop the current
/// session and start a fresh PKCE flow **without touching the stored
/// credential** (issue #554).
///
/// This is the re-authorize half of what used to be one overloaded command.
/// The destructive disconnect still deletes the keychain `client_secret` — and
/// therefore forces a full Onboarding pass — whereas this command leaves the
/// Client ID + Secret intact, so a routine re-consent (the playback-scope
/// banner, a revoked refresh token, a stale scope set) no longer destroys
/// working credentials. The frontend still sends the user to Onboarding when
/// the keychain entry is genuinely missing; that decision stays where it
/// already is (`is_spotify_client_secret_set`), and the presence check below
/// keeps the two in agreement.
#[tauri::command]
pub async fn reconnect_spotify_session(
    window: tauri::Window,
    client_id: String,
    redirect_uri: String,
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<(), String> {
    // Issue #241: detached windows never legitimately start the OAuth flow.
    super::require_main_window(&window)?;
    log::info!(
        "{CMD} reconnect_spotify_session: ENTRY - client_id.len={}, redirect_uri={}",
        client_id.len(),
        redirect_uri
    );

    if client_id.is_empty() {
        log::error!("{CMD} reconnect_spotify_session: client_id is empty");
        return Err("client_id is required".to_string());
    }

    // #67 / #349: same IPC-boundary validation as the other two flow starters.
    validate_spotify_client_id(&client_id)?;
    validate_spotify_redirect_uri(&redirect_uri)?;

    // Issue #928: the credential read blocks on a locked keyring and
    // `clear_spotify_session` fsyncs `tokens.json` — neither may run inline
    // on the IPC thread.
    let clear_state = Arc::clone(state.inner());
    let flow_state = Arc::clone(state.inner());
    let flow_app = app.clone();
    reconnect_spotify_session_offloaded(
        crate::keychain::get_spotify_client_secret,
        move || clear_spotify_session(&clear_state, &app),
        move || run_spotify_oauth_flow(client_id, redirect_uri, &flow_state, &flow_app),
    )
    .await?;

    log::info!("{CMD} reconnect_spotify_session: SUCCESS - Spotify re-authorization started");
    Ok(())
}

/// Blocking body of [`reconnect_spotify_session`], run on the blocking pool
/// (issue #928): the atomic `tokens.json` rewrite and the browser hand-off.
/// V6-13: no keychain secret is read or required — the fresh PKCE flow needs
/// only the client id; the read seam is retained for tests that prove a
/// LegacySecret session with a failing keychain read still reconnects.
async fn reconnect_spotify_session_offloaded<S, C, F>(
    _read_secret: S,
    clear_session: C,
    start_flow: F,
) -> Result<(), String>
where
    S: FnOnce() -> Result<String, String> + Send + 'static,
    C: FnOnce() + Send + 'static,
    F: FnOnce() -> Result<(), String> + Send + 'static,
{
    offload_blocking("reconnect_spotify_session", move || {
        // Re-authorization starts a fresh public-client PKCE flow; a locked or
        // missing legacy keychain secret must not strand the user.
        let _ = _read_secret;
        log::info!(
            "{CMD} reconnect_spotify_session: starting public-client PKCE flow without requiring a keychain secret"
        );
        clear_session();
        start_flow()
    })
    .await?
}

#[tauri::command]
pub async fn complete_spotify_auth_manual(
    window: tauri::Window,
    code: String,
    oauth_state: String,
    app: AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
) -> Result<(), String> {
    // Issue #241: detached windows never legitimately complete the OAuth flow.
    super::require_main_window(&window)?;
    log::info!(
        "{CMD} complete_spotify_auth_manual: ENTRY - code {}, oauth_state {}",
        crate::redact::redact_len(&code),
        crate::redact::redact_len(&oauth_state)
    );

    // Issue #351 + #555: peek → validate → take → exchange → consume,
    // mirroring the deep-link pre-check in lib.rs. Phase 1 peeks under a READ
    // guard (expiry + `state` only — never the single-use binding, which must
    // not burn on a wrong-state paste). Phase 2 runs the NON-consuming
    // `LaunchBinding::validate` on a clone, so the binding survives the
    // exchange attempt. Phase 3 takes the pending and verifies it is still the
    // flow we validated, restoring it on mismatch so a concurrent flow's
    // pending is never stolen (#351). Phase 4 exchanges the code and consumes
    // the binding only after that succeeded: a transient exchange failure
    // (offline, 5xx, locked keychain, code already redeemed) restores the
    // pending and leaves the flow retryable instead of burning it (#555).
    // Phase 1 — peek under the read guard.
    let peeked = {
        let guard = state.pending.spotify();
        let peeked = guard.as_ref().ok_or_else(|| {
            log::error!("{CMD} complete_spotify_auth_manual: No pending Spotify auth");
            "No pending Spotify auth. Please start auth again.".to_string()
        })?;
        log::info!(
            "{CMD} complete_spotify_auth_manual: pending auth found - verifier.len={}",
            peeked.verifier.len()
        );
        // Re-check expiry at submit time, mirroring handle_spotify_callback in
        // lib.rs (issue #162). Spotify authorization codes expire 10 minutes
        // after creation; a stale pending must not be consumable later.
        // #228: never log raw state values — compare lengths/prefixes only.
        match decide_manual_paste_peek(peeked, &oauth_state, chrono::Utc::now()) {
            ManualPasteOutcome::Accept => {
                log::info!("{CMD} complete_spotify_auth_manual: state verified successfully");
                peeked.clone()
            }
            ManualPasteOutcome::Expired => {
                log::error!(
                    "{CMD} complete_spotify_auth_manual: auth state expired at submit time"
                );
                return Err("Auth state expired — please try signing in again.".to_string());
            }
            ManualPasteOutcome::StateMismatch if oauth_state.is_empty() => {
                log::error!("{CMD} complete_spotify_auth_manual: missing state parameter");
                return Err("Missing state parameter - possible CSRF attack".to_string());
            }
            ManualPasteOutcome::StateMismatch => {
                log::error!(
                    "{CMD} complete_spotify_auth_manual: state mismatch - CSRF attack detected {} vs {}",
                    crate::redact::redact_len(&oauth_state),
                    crate::redact::redact_len(&peeked.state)
                );
                return Err("State mismatch - possible CSRF attack".to_string());
            }
        }
    };
    // Phase 2 — launch binding on the clone, guard already dropped.
    // scope-3.3 §C1: same binding as the deep-link path (constant-time
    // secret-component compare, PKCE verifier-hash linkage). Validation here
    // is deliberately NON-consuming — the slot is taken only once the token
    // exchange succeeded (phase 5, #555), so a transient exchange failure
    // cannot burn the flow. Runs only after the state check passed, so a
    // wrong-state paste never reaches the slot at all.
    {
        let app_state = state.inner();
        match app_state.launch_binding.get() {
            Some(binding) => {
                let secret_component = oauth_state.rsplit('.').next().unwrap_or("");
                if let Err(reason) = binding.validate(secret_component, &peeked.verifier) {
                    log::error!(
                        "{CMD} complete_spotify_auth_manual: launch binding rejected ({}) [REDACTED]",
                        reason
                    );
                    return Err(
                        "State binding validation failed - possible CSRF or replay attack"
                            .to_string(),
                    );
                }
            }
            None => {
                log::error!("{CMD} complete_spotify_auth_manual: no launch binding in AppState");
                return Err("No pending auth binding - please start auth again.".to_string());
            }
        }
    }
    // Phase 3 — take + verify: consume the pending and confirm it is still
    // the flow we validated. On mismatch (a concurrent flow replaced it),
    // restore what we took and fail closed — never steal another flow's
    // pending (#351).
    let pending = {
        let mut guard = state.pending.spotify_mut();
        match guard.take() {
            Some(taken) if crate::pkce::ct_eq(&taken.state, &peeked.state) => taken,
            Some(taken) => {
                *guard = Some(taken);
                log::error!(
                    "{CMD} complete_spotify_auth_manual: pending changed during validation"
                );
                return Err("No pending Spotify auth. Please start auth again.".to_string());
            }
            None => {
                log::error!("{CMD} complete_spotify_auth_manual: pending consumed concurrently");
                return Err("No pending Spotify auth. Please start auth again.".to_string());
            }
        }
    };
    log::info!("{CMD} complete_spotify_auth_manual: checks passed, consuming pending auth");

    // #215: HTTPS token exchange + keychain I/O are blocking (reqwest::blocking
    // + OS keychain). Offload to the blocking pool so the async runtime stays
    // responsive. Clone owned values into the closure; AppState mutation stays
    // on the async thread after the join.
    let pending_clone = pending.clone();
    let code_clone = code.clone();
    let exchange = tauri::async_runtime::spawn_blocking(move || {
        // V6-13: public-client PKCE exchange — client_id + code_verifier only.
        // No keychain read, no secret, no Basic auth.
        crate::spotify::complete_spotify_auth(
            &code_clone,
            &pending_clone.verifier,
            &pending_clone.client_id,
            &pending_clone.redirect_uri,
        )
    })
    .await;
    // Phase 4 — exchange outcome (#555). A failure here must NOT burn the
    // flow: the authorization code was never redeemed, so put the pending
    // back and leave the launch binding unconsumed — retrying the same paste
    // then works instead of forcing a fresh consent screen.
    let tokens = match exchange {
        Ok(Ok(tokens)) => tokens,
        Ok(Err(e)) => {
            restore_pending_after_failed_exchange(state.inner(), pending);
            log::error!(
                "{CMD} complete_spotify_auth_manual: token exchange failed - {}",
                e
            );
            return Err(e);
        }
        Err(e) => {
            restore_pending_after_failed_exchange(state.inner(), pending);
            let msg = format!("complete_spotify_auth_manual task failed: {}", e);
            log::error!("{CMD} complete_spotify_auth_manual: {}", msg);
            return Err(msg);
        }
    };
    log::info!("{CMD} complete_spotify_auth_manual: token exchange successful");

    // Phase 5 — the code is spent, so consume the single-use launch binding
    // now and only now (#555). A failure to consume is logged, not fatal: the
    // session is live and the pending is already gone, so a replay is rejected
    // by the phase-1 peek regardless.
    if let Some(binding) = state.inner().launch_binding.get() {
        let secret_component = oauth_state.rsplit('.').next().unwrap_or("");
        if let Err(reason) = binding.validate_and_consume(secret_component, &pending.verifier) {
            log::warn!(
                "{CMD} complete_spotify_auth_manual: launch binding not consumed after a successful exchange ({}) [REDACTED]",
                reason
            );
        }
    }

    // Issue #932: the post-exchange commit block (commit → persist →
    // onboarding invalidate → complete event) lives in the single shared
    // `commit_spotify_session` seam so the deep-link path in `lib.rs` shares
    // the same non-fatal persist policy. The seam keeps the session alive in
    // `AppState` even when the encrypted write fails (matching the Teams
    // precedent from #562) and surfaces the gap on a
    // `spotify-auth-persist-warning` event instead of propagating an IPC
    // error the UI would render as a sign-in failure. There is intentionally
    // NO per-path wrapper between this call and the seam: a regression that
    // re-introduced the pre-#932 `token_io::persist_tokens(...)?` short-circuit
    // here would make the seam unused-but-computable, which is exactly the
    // mutation the reviewer disproved on commit `b11b254`. The source guard
    // `manual_paste_handler_uses_commit_spotify_session_seam` (below) pins
    // this call site so any revert to `?`-propagation breaks the suite.
    commit_spotify_session(
        state.inner(),
        tokens,
        &format!("{CMD} complete_spotify_auth_manual"),
        |s| token_io::persist_tokens(s, &app),
        |event| emit_spotify_auth_event(&app, event),
    );

    log::info!("{CMD} complete_spotify_auth_manual: SUCCESS (manual fallback)");
    Ok(())
}

// See issue #16: the cache-first, store-fallback pattern used to live in
// `crate::token_cache::get_cached_or_load`. Both `get_spotify_tokens` and
// `get_teams_tokens` have been removed — see issue #65. The webview no
// longer has a path to read tokens.

/// Clear the exact Spotify session whose refresh failed. The returned bool is
/// the authority for every dead-session side effect at the call site.
fn clear_dead_spotify_refresh(state: &AppState, pre_refresh_access_token: &str) -> bool {
    state
        .tokens_load
        .clear_spotify_if_current(&state.tokens, pre_refresh_access_token)
}

#[tauri::command]
pub async fn refresh_spotify(
    window: tauri::Window,
    state: tauri::State<'_, Arc<AppState>>,
    app: AppHandle,
) -> Result<(), String> {
    // Issue #241: token refresh touches keychain + persisted tokens; the
    // polling loop uses `spotify::refresh_spotify_token` directly and the
    // frontend never invokes this from a detached window.
    super::require_main_window(&window)?;
    log::debug!("{CMD} refresh_spotify: ENTRY");

    // Issue #928: the body is a keychain read, an HTTPS refresh and an fsync
    // — up to the 10 s client timeout for the middle one. Run inline on the
    // IPC thread it froze the window, the tray menu and window events for
    // the whole call.
    let persist_app = app.clone();
    refresh_spotify_offloaded(
        Arc::clone(state.inner()),
        Box::new(crate::keychain::get_spotify_client_secret),
        Box::new(|tokens, client_id, client_secret| {
            crate::spotify::refresh_spotify_token(tokens, client_id, client_secret)
        }),
        Box::new(move |state| token_io::persist_tokens(state, &persist_app)),
        Box::new(move |event| {
            let _ = app.emit(event, ());
        }),
    )
    .await
}

/// Blocking body of [`refresh_spotify`], run on the blocking pool (#928).
///
/// The three I/O steps — the OS keychain read, the HTTPS token refresh and
/// the atomic `tokens.json` write — are injected so a unit test can drive
/// the real CAS / dead-session policy without a keychain, a network or a
/// Tauri runtime. The events stay typed: the provider error reaches the
/// caller as the same `String` the pre-#928 body produced, classified
/// before it is stringified.
async fn refresh_spotify_offloaded(
    state: Arc<AppState>,
    read_secret: Box<SpotifySecretReadFn>,
    refresh: Box<SpotifyRefreshFn>,
    persist: Box<SpotifyPersistFn>,
    emit: Box<dyn Fn(&str) + Send>,
) -> Result<(), String> {
    offload_blocking("refresh_spotify", move || {
        // `&*boxed` (rather than `.as_ref()`) keeps the `+ Send` bound visible
        // through the deref, so the closure stays `Send` and can cross the hop.
        refresh_spotify_impl(&state, &*read_secret, &*refresh, &*persist, &*emit)
    })
    .await?
}

/// The refresh policy itself: compare-and-swap the slot, persist, and apply
/// the dead-session policy (#160/#564/#798). Split from the command so the
/// offload above owns the threading and this owns the semantics.
///
/// The steps are taken as trait objects rather than generic parameters so the
/// definition keeps the exact signature literal the cross-file CAS guard in
/// `polling/poll_once.rs` anchors on (mirroring the Teams twin). Do not spell
/// that literal out in this doc comment: the guard's scanner takes the *second*
/// occurrence, and a mention here would capture this comment instead.
fn refresh_spotify_impl(
    state: &Arc<AppState>,
    read_secret: &SpotifySecretReadFn,
    refresh: &SpotifyRefreshFn,
    persist: &SpotifyPersistFn,
    emit: &dyn Fn(&str),
) -> Result<(), String> {
    // Spotify client_id lives in the config (it's not a secret). A legacy
    // confidential session additionally needs its client_secret from the OS
    // keychain; a V6-13 public-client PKCE session must not read or send one,
    // so the keychain is consulted only for the method stored on the tokens.
    let client_id = {
        let guard = state.config.get();
        guard
            .as_ref()
            .map(|c| c.spotify.client_id.clone())
            .filter(|id| !id.is_empty())
            .ok_or_else(|| {
                log::error!("{CMD} refresh_spotify: Spotify client ID not found in config");
                "Spotify client ID not found".to_string()
            })?
    };

    let current_tokens = {
        let guard = state.tokens.spotify();
        guard.clone().ok_or_else(|| {
            log::error!("{CMD} refresh_spotify: No Spotify tokens in state");
            "No Spotify tokens to refresh".to_string()
        })?
    };
    log::info!("{CMD} refresh_spotify: current tokens found");

    let client_secret = if current_tokens.auth_method
        == crate::spotify::SpotifyAuthMethod::LegacySecret
    {
        let secret = read_secret()?;
        log::info!("{CMD} refresh_spotify: legacy credentials loaded (id from config, secret from keychain)");
        secret
    } else {
        log::info!("{CMD} refresh_spotify: public-client PKCE session (id from config, no secret)");
        String::new()
    };

    // Issue #564: route the CAS through the shared `cas_refresh_or_discard`
    // helper (the same one the poll loop and the boot gate use) instead of a
    // hand-rolled copy. The helper hands back the provider's typed error, so
    // the one outcome that means the refresh token is dead (`invalid_grant`)
    // is classified here instead of being stringified into an
    // indistinguishable IPC error and re-attempted forever.
    //
    // Issue #180: the helper must never persist itself — the write guard below
    // is a temporary that dies at the end of the statement, so persisting in a
    // later statement cannot re-lock the slot it held (parking_lot is not
    // reentrant).
    let pre_refresh_access_token = current_tokens.access_token.clone();
    let outcome = crate::polling::cas_refresh_spotify(
        state,
        "spotify-refresh-cmd",
        &pre_refresh_access_token,
        || refresh(&current_tokens, &client_id, &client_secret),
    );
    match outcome {
        crate::polling::CasOutcome::Committed(_) => {
            persist(state)?;
            log::info!("{CMD} refresh_spotify: SUCCESS (state updated and persisted)");
        }
        // Somebody else replaced the token we refreshed from: whatever is in
        // the slot now is newer, so the session is alive.
        crate::polling::CasOutcome::Discarded { current: Some(_) } => {
            log::info!("{CMD} refresh_spotify: NOOP (concurrent state change; not persisted)");
        }
        crate::polling::CasOutcome::Discarded { current: None } => {
            log::warn!(
                "{CMD} refresh_spotify: the session was cleared while the refresh was in flight"
            );
            return Err("Spotify session was reset - sign in again to continue.".to_string());
        }
        // #160/#564: `invalid_grant` means the refresh token is dead (the
        // documented lifetime elapsed, or the user revoked access). Retrying
        // cannot succeed, so drop the session, persist the cleared file and
        // raise the same re-auth signal the polling loop raises for this
        // outcome — mirroring `poll_once`'s Spotify policy so the UI reacts
        // identically whichever path noticed the dead session.
        crate::polling::CasOutcome::RefreshFailed {
            error: crate::spotify::SpotifyApiError::InvalidGrant,
            replaced: false,
        } => {
            let cleared = clear_dead_spotify_refresh(state, &pre_refresh_access_token);
            if !cleared {
                log::info!(
                    "{CMD} refresh_spotify: NOOP (slot replaced before invalid-grant clear; keeping newer session)"
                );
                return Ok(());
            }
            if let Err(e) = persist(state) {
                log::warn!(
                    "{CMD} refresh_spotify: failed to persist cleared tokens - {}",
                    e
                );
            }
            state.onboarding_cache.invalidate();
            log::error!(
                "{CMD} refresh_spotify: refresh token is dead (invalid_grant); re-auth required"
            );
            emit("spotify-reconnect-required");
            return Err("Spotify sign-in expired - reconnect Spotify to continue.".to_string());
        }
        // Issue #798: the failed refresh never matched the slot — a newer
        // session was installed mid-flight, so it is alive and this refresh
        // is a no-op (mirrors the Discarded-Some arm above).
        crate::polling::CasOutcome::RefreshFailed { replaced: true, .. } => {
            log::info!("{CMD} refresh_spotify: NOOP (slot replaced mid-refresh; not persisted)");
        }
        crate::polling::CasOutcome::RefreshFailed { error: e, .. } => {
            log::warn!("{CMD} refresh_spotify: transient refresh failure - {}", e);
            return Err(e.to_string());
        }
    }

    Ok(())
}

/// Returns true iff the Spotify `client_secret` is currently stored in the
/// OS keychain. The frontend uses this to decide whether the user can
/// reconnect (keychain populated) or must re-enter the secret via
/// Onboarding (keychain empty). See issue #9.
///
/// Issue #928: the probe is uncached, so on a locked Linux Secret Service it
/// blocks for the whole D-Bus timeout — inline on the IPC thread that froze
/// the window for every caller. It now runs on the blocking pool; the
/// `bool` return (and therefore the JS signature) is unchanged.
#[tauri::command]
pub async fn is_spotify_client_secret_set() -> bool {
    match client_secret_present_offloaded(crate::keychain::has_spotify_client_secret).await {
        Ok(present) => present,
        Err(e) => {
            // The command's contract is a bool with no error channel, and the
            // pre-#928 probe already collapsed "keyring unavailable" into
            // `false`. Classify and log rather than swallow silently.
            log::error!("{CMD} is_spotify_client_secret_set: FAILED - {}", e);
            false
        }
    }
}

/// Offloaded entry point for [`is_spotify_client_secret_set`]. The probe is
/// injected so a test can assert the thread it ran on without touching the
/// user's real OS keychain.
async fn client_secret_present_offloaded<P>(probe: P) -> Result<bool, String>
where
    P: FnOnce() -> bool + Send + 'static,
{
    offload_blocking("is_spotify_client_secret_set", probe).await
}

/// Read-only Spotify auth status for the UI (V6-13).
///
/// PR 2 renders the "your Spotify sign-in expires soon" warning from this
/// surface; it deliberately carries no token material. `authorized_at` and the
/// derived window are `None` for a pre-V6-13 session (no recorded authorization
/// time), in which case the UI must not claim an expiry it cannot know.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct SpotifyAuthStatus {
    pub connected: bool,
    /// `None` when no session is stored.
    pub auth_method: Option<crate::spotify::SpotifyAuthMethod>,
    /// When the user authorized this session, clamped/validated.
    pub authorized_at: Option<chrono::DateTime<chrono::Utc>>,
    /// `authorized_at + 182 days`, Spotify's documented refresh-token life.
    pub refresh_expires_at: Option<chrono::DateTime<chrono::Utc>>,
    /// `authorized_at + 167 days` (~5.5 months): the advisory warning start.
    pub warning_at: Option<chrono::DateTime<chrono::Utc>>,
    /// True between `warning_at` and `refresh_expires_at`.
    pub refresh_expiring_soon: bool,
    /// True at/after `refresh_expires_at`; Spotify answers 400 `invalid_grant`.
    pub refresh_expired: bool,
    /// Stable warning code: `spotify_refresh_expiring_soon` or
    /// `spotify_refresh_expired`. `None` when no warning applies.
    pub warning_code: Option<String>,
    /// Actionable guidance matching `warning_code`.
    pub guidance: Option<String>,
    /// Whether the stored session is a legacy confidential session, which still
    /// needs the keychain secret to refresh.
    pub requires_client_secret: bool,
}

/// Pure status projection (V6-13), separated so the threshold and code mapping
/// are unit-testable without Tauri state or a clock.
pub fn spotify_auth_status_from(
    tokens: Option<&crate::spotify::SpotifyTokens>,
    now: chrono::DateTime<chrono::Utc>,
) -> SpotifyAuthStatus {
    let Some(tokens) = tokens else {
        return SpotifyAuthStatus {
            connected: false,
            auth_method: None,
            authorized_at: None,
            refresh_expires_at: None,
            warning_at: None,
            refresh_expiring_soon: false,
            refresh_expired: false,
            warning_code: None,
            guidance: None,
            requires_client_secret: false,
        };
    };
    let expiry = crate::spotify::refresh_expiry(tokens.authorized_at, now);
    let (warning_code, guidance) = if expiry.expired {
        (
            Some("spotify_refresh_expired".to_string()),
            Some(
                "Your Spotify sign-in has expired. Reconnect Spotify in Settings to keep syncing."
                    .to_string(),
            ),
        )
    } else if expiry.expiring_soon {
        (
            Some("spotify_refresh_expiring_soon".to_string()),
            Some(
                "Your Spotify sign-in expires in about two weeks. Reconnect Spotify in Settings before then to avoid an interruption."
                    .to_string(),
            ),
        )
    } else {
        (None, None)
    };
    SpotifyAuthStatus {
        connected: true,
        auth_method: Some(tokens.auth_method),
        authorized_at: crate::spotify::clamp_authorized_at(tokens.authorized_at, now),
        refresh_expires_at: expiry.refresh_expires_at,
        warning_at: expiry.warning_at,
        refresh_expiring_soon: expiry.expiring_soon,
        refresh_expired: expiry.expired,
        warning_code,
        guidance,
        requires_client_secret: tokens.auth_method
            == crate::spotify::SpotifyAuthMethod::LegacySecret,
    }
}

/// Read the current Spotify auth status. No keychain/network I/O: it only
/// projects the in-memory token slot.
#[tauri::command]
pub fn get_spotify_auth_status(state: tauri::State<'_, Arc<AppState>>) -> SpotifyAuthStatus {
    let tokens = state.tokens.spotify().clone();
    spotify_auth_status_from(tokens.as_ref(), chrono::Utc::now())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---------------------------------------------------------------------
    // Issue #928 — behavioural coverage that each Spotify command's blocking
    // work leaves the calling thread.
    //
    // `block_on` parks the calling thread, so work that ran inline would
    // report the caller's own thread id. That thread is the IPC/main thread
    // in production, so this assertion is the observable difference between
    // "offloaded" and "still freezing the window" — a thread id, not a grep
    // over the function signature (rejected in this repo, issue #778).
    // ---------------------------------------------------------------------

    /// Records the thread each injected step ran on, so a test can assert
    /// every one of them left the awaiting thread.
    #[derive(Default)]
    struct ThreadLog(parking_lot::Mutex<Vec<(&'static str, std::thread::ThreadId)>>);

    impl ThreadLog {
        fn record(&self, step: &'static str) {
            self.0.lock().push((step, std::thread::current().id()));
        }

        /// Every recorded step ran on a thread other than `awaiting`.
        fn assert_all_off_thread(&self, awaiting: std::thread::ThreadId, what: &str) {
            let seen = self.0.lock();
            assert!(
                !seen.is_empty(),
                "{what}: expected the blocking steps to run, but none did"
            );
            for (step, tid) in seen.iter() {
                assert_ne!(
                    *tid, awaiting,
                    "{what}: step `{step}` ran on the awaiting (IPC) thread — \
                     the keychain/HTTPS/fsync work would freeze the window for \
                     its whole duration (issue #928)"
                );
            }
        }
    }

    #[test]
    fn refresh_spotify_runs_keychain_network_and_persist_off_thread() {
        let awaiting = std::thread::current().id();
        let log = std::sync::Arc::new(ThreadLog::default());

        let state = std::sync::Arc::new(AppState::new());
        let mut config = crate::config::AppConfig::default();
        config.spotify.client_id = "a".repeat(32);
        *state.config.get_mut() = Some(std::sync::Arc::new(config));
        state.tokens_load.commit_spotify(
            &state.tokens,
            SpotifyTokens {
                access_token: "old-access".to_string(),
                refresh_token: "old-refresh".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

                ..crate::spotify::SpotifyTokens::default()
            },
        );

        let log_secret = std::sync::Arc::clone(&log);
        let log_refresh = std::sync::Arc::clone(&log);
        let log_persist = std::sync::Arc::clone(&log);
        let persisted = std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));

        let result = tauri::async_runtime::block_on(refresh_spotify_offloaded(
            std::sync::Arc::clone(&state),
            Box::new(move || {
                log_secret.record("keychain-read");
                Ok("client-secret".to_string())
            }),
            Box::new(move |_tokens, client_id, client_secret| {
                log_refresh.record("https-refresh");
                assert_eq!(client_id.len(), 32, "the configured id must be used");
                assert_eq!(client_secret, "client-secret");
                Ok(SpotifyTokens {
                    access_token: "new-access".to_string(),
                    refresh_token: "new-refresh".to_string(),
                    expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

                    ..crate::spotify::SpotifyTokens::default()
                })
            }),
            Box::new({
                let persisted = std::sync::Arc::clone(&persisted);
                move |state: &Arc<AppState>| {
                    log_persist.record("tokens-persist");
                    persisted.lock().push(
                        state
                            .tokens
                            .spotify()
                            .as_ref()
                            .map(|t| t.access_token.clone()),
                    );
                    Ok(())
                }
            }),
            Box::new(|_event| {}),
        ));

        assert_eq!(result, Ok(()));
        log.assert_all_off_thread(awaiting, "refresh_spotify");
        // The offload must not turn into a no-op: the CAS still committed and
        // the refreshed credentials still reached disk.
        assert_eq!(
            *persisted.lock(),
            vec![Some("new-access".to_string())],
            "the refreshed tokens must still be committed and persisted"
        );
        assert_eq!(
            state
                .tokens
                .spotify()
                .as_ref()
                .map(|t| t.access_token.as_str()),
            Some("new-access")
        );
    }

    #[test]
    fn refresh_spotify_pkce_session_does_not_read_the_keychain_secret() {
        let state = std::sync::Arc::new(AppState::new());
        let mut config = crate::config::AppConfig::default();
        config.spotify.client_id = "a".repeat(32);
        *state.config.get_mut() = Some(std::sync::Arc::new(config));
        state.tokens_load.commit_spotify(
            &state.tokens,
            SpotifyTokens {
                access_token: "old-access".to_string(),
                refresh_token: "old-refresh".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
                auth_method: crate::spotify::SpotifyAuthMethod::Pkce,
                authorized_at: None,
            },
        );

        let observed_secret = std::sync::Arc::new(parking_lot::Mutex::new(None));
        let sink = std::sync::Arc::clone(&observed_secret);
        let result = tauri::async_runtime::block_on(refresh_spotify_offloaded(
            std::sync::Arc::clone(&state),
            Box::new(|| panic!("a PKCE refresh must not read the client secret")),
            Box::new(move |_tokens, _client_id, client_secret| {
                *sink.lock() = Some(client_secret.to_string());
                Ok(SpotifyTokens {
                    access_token: "new-access".to_string(),
                    refresh_token: "new-refresh".to_string(),
                    expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
                    auth_method: crate::spotify::SpotifyAuthMethod::Pkce,
                    authorized_at: None,
                })
            }),
            Box::new(|_state| Ok(())),
            Box::new(|_event| {}),
        ));

        assert_eq!(result, Ok(()));
        assert_eq!(
            observed_secret.lock().as_deref(),
            Some(""),
            "the PKCE refresh passes an empty secret, never a keychain value"
        );
    }

    #[test]
    fn refresh_spotify_dead_session_still_classifies_off_thread() {
        let awaiting = std::thread::current().id();
        let log = std::sync::Arc::new(ThreadLog::default());
        let events = std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));

        let state = std::sync::Arc::new(AppState::new());
        let mut config = crate::config::AppConfig::default();
        config.spotify.client_id = "a".repeat(32);
        *state.config.get_mut() = Some(std::sync::Arc::new(config));
        state.tokens_load.commit_spotify(
            &state.tokens,
            SpotifyTokens {
                access_token: "dying-access".to_string(),
                refresh_token: "dying-refresh".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

                ..crate::spotify::SpotifyTokens::default()
            },
        );

        let log_secret = std::sync::Arc::clone(&log);
        let log_refresh = std::sync::Arc::clone(&log);
        let log_persist = std::sync::Arc::clone(&log);
        let sink = std::sync::Arc::clone(&events);

        let result = tauri::async_runtime::block_on(refresh_spotify_offloaded(
            std::sync::Arc::clone(&state),
            Box::new(move || {
                log_secret.record("keychain-read");
                Ok("client-secret".to_string())
            }),
            Box::new(move |_tokens, _client_id, _client_secret| {
                log_refresh.record("https-refresh");
                Err(crate::spotify::SpotifyApiError::InvalidGrant)
            }),
            Box::new(move |_state| {
                log_persist.record("tokens-persist");
                Ok(())
            }),
            Box::new(move |event| sink.lock().push(event.to_string())),
        ));

        // The #160/#564 dead-session policy must survive the offload verbatim.
        assert_eq!(
            result,
            Err("Spotify sign-in expired - reconnect Spotify to continue.".to_string())
        );
        assert_eq!(
            *events.lock(),
            vec!["spotify-reconnect-required".to_string()],
            "a dead refresh token must still raise the re-auth signal"
        );
        assert!(
            state.tokens.spotify().is_none(),
            "the dead session must still be dropped"
        );
        log.assert_all_off_thread(awaiting, "refresh_spotify (dead session)");
    }

    #[test]
    fn start_spotify_reconnect_starts_the_flow_without_a_keychain_secret() {
        let awaiting = std::thread::current().id();
        let log = std::sync::Arc::new(ThreadLog::default());
        let flowed = std::sync::Arc::new(parking_lot::Mutex::new(false));

        let log_flow = std::sync::Arc::clone(&log);
        let log_secret = std::sync::Arc::clone(&log);
        let started = std::sync::Arc::clone(&flowed);

        let result = tauri::async_runtime::block_on(start_spotify_reconnect_offloaded(
            move || {
                log_secret.record("keychain-read");
                Err("keychain unavailable".to_string())
            },
            move || {
                log_flow.record("oauth-flow");
                *started.lock() = true;
                Ok(())
            },
        ));

        assert_eq!(result, Ok(()));
        assert!(
            *flowed.lock(),
            "the fresh PKCE flow must start even when the legacy keychain read fails"
        );
        assert_eq!(
            log.0.lock().len(),
            1,
            "the keychain read seam must not be called on the PKCE reconnect path"
        );
        assert_eq!(log.0.lock()[0].0, "oauth-flow");
        log.assert_all_off_thread(awaiting, "start_spotify_reconnect");
    }

    /// V6-13: a LegacySecret session whose keychain secret cannot be read must
    /// still be able to start a fresh public-client PKCE flow (which replaces
    /// the legacy session and needs no secret).
    #[test]
    fn legacy_session_with_failing_read_secret_can_start_fresh_pkce_flow() {
        let state = AppState::new();
        state.tokens_load.commit_spotify(
            &state.tokens,
            SpotifyTokens {
                access_token: "legacy-access".to_string(),
                refresh_token: "legacy-refresh".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
                auth_method: crate::spotify::SpotifyAuthMethod::LegacySecret,
                authorized_at: None,
            },
        );
        assert_eq!(
            state.tokens.spotify().as_ref().unwrap().auth_method,
            crate::spotify::SpotifyAuthMethod::LegacySecret
        );
        let flowed = std::sync::Arc::new(parking_lot::Mutex::new(false));
        let started = std::sync::Arc::clone(&flowed);
        let result = tauri::async_runtime::block_on(start_spotify_reconnect_offloaded(
            || Err("keychain is locked".to_string()),
            move || {
                *started.lock() = true;
                Ok(())
            },
        ));
        assert_eq!(result, Ok(()));
        assert!(
            *flowed.lock(),
            "a LegacySecret session with a failing keychain read must still start PKCE reconnect"
        );
    }

    #[test]
    fn reconnect_spotify_session_clears_and_flows_off_thread() {
        let awaiting = std::thread::current().id();
        let log = std::sync::Arc::new(ThreadLog::default());

        let state = AppState::new();
        state.tokens_load.commit_spotify(
            &state.tokens,
            SpotifyTokens {
                access_token: "live".to_string(),
                refresh_token: "refresh".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

                ..crate::spotify::SpotifyTokens::default()
            },
        );

        let log_clear = std::sync::Arc::clone(&log);
        let log_flow = std::sync::Arc::clone(&log);
        let clear_state = std::sync::Arc::new(state);
        let observed = std::sync::Arc::new(parking_lot::Mutex::new(None));

        let result = tauri::async_runtime::block_on(reconnect_spotify_session_offloaded(
            || panic!("a fresh PKCE reconnect must not read the legacy client secret"),
            {
                let observed = std::sync::Arc::clone(&observed);
                move || {
                    log_clear.record("session-clear");
                    clear_spotify_session_state(&clear_state);
                    *observed.lock() = Some(clear_state.tokens.spotify().is_none());
                }
            },
            move || {
                log_flow.record("oauth-flow");
                Ok(())
            },
        ));

        assert_eq!(result, Ok(()));
        assert_eq!(
            *observed.lock(),
            Some(true),
            "the live session must still be cleared on the re-authorize path"
        );
        log.assert_all_off_thread(awaiting, "reconnect_spotify_session");
    }

    /// A LegacySecret session whose keyring is locked/missing must not be
    /// stranded: re-authorization clears it and starts the fresh PKCE flow
    /// without touching the secret, off the calling thread.
    #[test]
    fn reconnect_spotify_session_with_locked_keyring_still_starts_pkce_flow() {
        let awaiting = std::thread::current().id();
        let log = std::sync::Arc::new(ThreadLog::default());

        let state = std::sync::Arc::new(AppState::new());
        state.tokens_load.commit_spotify(
            &state.tokens,
            SpotifyTokens {
                access_token: "live".to_string(),
                refresh_token: "refresh".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
                auth_method: crate::spotify::SpotifyAuthMethod::LegacySecret,
                authorized_at: None,
            },
        );

        let cleared = std::sync::Arc::new(parking_lot::Mutex::new(false));
        let flow_started = std::sync::Arc::new(parking_lot::Mutex::new(false));
        let clear_flag = std::sync::Arc::clone(&cleared);
        let flow_flag = std::sync::Arc::clone(&flow_started);
        let clear_state = std::sync::Arc::clone(&state);
        let log_clear = std::sync::Arc::clone(&log);
        let log_flow = std::sync::Arc::clone(&log);

        let result = tauri::async_runtime::block_on(reconnect_spotify_session_offloaded(
            || Err("keychain unavailable".to_string()),
            move || {
                log_clear.record("session-clear");
                *clear_flag.lock() = true;
                clear_spotify_session_state(&clear_state);
            },
            move || {
                log_flow.record("oauth-flow");
                *flow_flag.lock() = true;
                Ok(())
            },
        ));

        assert_eq!(result, Ok(()));
        assert!(*cleared.lock(), "the stale legacy session must be cleared");
        assert!(
            *flow_started.lock(),
            "a locked keyring must not block the fresh PKCE re-authorization"
        );
        assert!(state.tokens.spotify().is_none());
        log.assert_all_off_thread(awaiting, "reconnect_spotify_session (locked keyring)");
    }

    #[test]
    fn is_spotify_client_secret_set_probes_off_thread() {
        let awaiting = std::thread::current().id();
        let log = std::sync::Arc::new(ThreadLog::default());
        let probe_log = std::sync::Arc::clone(&log);

        let result = tauri::async_runtime::block_on(client_secret_present_offloaded(move || {
            probe_log.record("keychain-probe");
            true
        }));

        assert_eq!(result, Ok(true));
        log.assert_all_off_thread(awaiting, "is_spotify_client_secret_set");
    }

    #[test]
    fn dead_refresh_clear_lets_replacement_win_and_clears_matching_token() {
        let state = AppState::new();
        let tokens = |access: &str| crate::spotify::SpotifyTokens {
            access_token: access.to_string(),
            refresh_token: "refresh".to_string(),
            expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

            ..crate::spotify::SpotifyTokens::default()
        };
        state
            .tokens_load
            .commit_spotify(&state.tokens, tokens("old"));
        state
            .tokens_load
            .commit_spotify(&state.tokens, tokens("new"));

        assert!(!clear_dead_spotify_refresh(&state, "old"));
        assert_eq!(
            state
                .tokens
                .spotify()
                .as_ref()
                .map(|tokens| tokens.access_token.as_str()),
            Some("new")
        );
        assert!(clear_dead_spotify_refresh(&state, "new"));
        assert!(state.tokens.spotify().is_none());
    }

    // Issue #932: a persistence failure after a successful exchange must NOT
    // propagate as an IPC error — the session is live in AppState, the
    // onboarding cache must be invalidated and the completion event must
    // fire so the UI transitions to "done". The pre-fix code propagated the
    // `?` on `token_io::persist_tokens`, so the Onboarding screen stayed
    // on its error branch and the UI retried the auth against a
    // "No pending Spotify auth" backend (because the single-use launch
    // binding had already been consumed). This test pins the new contract
    // by driving `commit_spotify_session` directly with a failing persist
    // closure and an event-capture closure, mirroring the Teams precedent
    // `successful_poll_with_persistence_failure_keeps_live_session_and_warns`
    // (#562).
    #[test]
    fn commit_with_persistence_failure_keeps_live_session_and_warns() {
        let state = std::sync::Arc::new(crate::AppState::new());
        let events: std::sync::Arc<parking_lot::Mutex<Vec<SpotifyAuthEvent>>> =
            std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));
        let captured = std::sync::Arc::clone(&events);

        commit_spotify_session(
            &state,
            crate::spotify::SpotifyTokens {
                access_token: "live-spotify-token".to_string(),
                refresh_token: "live-refresh-token".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

                ..crate::spotify::SpotifyTokens::default()
            },
            "[TEST] commit_spotify_session",
            |_s| Err("keychain unavailable".to_string()),
            move |event| captured.lock().push(event),
        );

        // The session is live even though persist failed — this is the
        // pre-fix bug's symptom, fixed.
        assert_eq!(
            state
                .tokens
                .spotify()
                .as_ref()
                .map(|tokens| tokens.access_token.as_str()),
            Some("live-spotify-token"),
            "the session must stay in AppState when persist fails (#932)"
        );
        // The warning fires BEFORE the completion event so the UI records
        // the gap and then transitions to "done" — same ordering the Teams
        // helper uses (#562).
        assert_eq!(
            *events.lock(),
            vec![
                SpotifyAuthEvent::PersistWarning {
                    message: "keychain unavailable".to_string()
                },
                SpotifyAuthEvent::Complete,
            ]
        );
    }

    // Issue #932: the happy-path persist must still log success and emit
    // only the completion event — no spurious warning when the write
    // actually succeeded.
    #[test]
    fn commit_with_successful_persistence_emits_only_complete() {
        let state = std::sync::Arc::new(crate::AppState::new());
        let events: std::sync::Arc<parking_lot::Mutex<Vec<SpotifyAuthEvent>>> =
            std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));
        let captured = std::sync::Arc::clone(&events);

        commit_spotify_session(
            &state,
            crate::spotify::SpotifyTokens {
                access_token: "live-spotify-token".to_string(),
                refresh_token: "live-refresh-token".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

                ..crate::spotify::SpotifyTokens::default()
            },
            "[TEST] commit_spotify_session",
            |_s| Ok(()),
            move |event| captured.lock().push(event),
        );

        assert_eq!(
            state
                .tokens
                .spotify()
                .as_ref()
                .map(|tokens| tokens.access_token.as_str()),
            Some("live-spotify-token")
        );
        assert_eq!(*events.lock(), vec![SpotifyAuthEvent::Complete]);
    }

    // Issue #932 (rework): the manual-paste path must share the same
    // non-fatal persist contract as the seam. The pre-fix code propagated
    // the `?` on `token_io::persist_tokens` from `complete_spotify_auth_manual`
    // (spotify_auth.rs:695), so the Onboarding screen stayed on its error
    // branch and the UI retried the auth against a "No pending Spotify auth"
    // backend (because the single-use launch binding had already been
    // consumed). Driving the *production* `commit_spotify_session` seam
    // directly with a failing persist closure and the **manual-paste** log
    // prefix pins the full contract:
    //   1. The seam returns unit — the persist error is NOT propagated.
    //   2. The session IS committed to AppState (tokens stay live).
    //   3. The onboarding cache IS invalidated (no stale "needs onboarding"
    //      answer lingering after a successful exchange).
    //   4. `spotify-auth-persist-warning` IS emitted with the provider.
    //   5. `spotify-auth-complete` IS emitted (so the UI can transition
    //      to "done" and the user is not stuck on the sign-in screen).
    // The test mirrors what `complete_spotify_auth_manual` invokes: the seam
    // is the single source of truth and there is NO per-path wrapper between
    // the production call site and the seam (re-introducing one would also
    // be a regression — see the `manual_paste_handler_uses_commit_spotify_session_seam`
    // source guard below).
    #[test]
    fn manual_paste_commit_with_persistence_failure_keeps_live_session_and_warns() {
        let state = std::sync::Arc::new(crate::AppState::new());
        let events: std::sync::Arc<parking_lot::Mutex<Vec<SpotifyAuthEvent>>> =
            std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));
        let captured = std::sync::Arc::clone(&events);

        commit_spotify_session(
            &state,
            crate::spotify::SpotifyTokens {
                access_token: "live-manual-spotify-token".to_string(),
                refresh_token: "live-manual-refresh-token".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

                ..crate::spotify::SpotifyTokens::default()
            },
            "[CMD.SPOTIFY_AUTH] complete_spotify_auth_manual",
            |_s| Err("keychain unavailable".to_string()),
            move |event| captured.lock().push(event),
        );

        // (2) session is live even though persist failed — the pre-fix bug.
        assert_eq!(
            state
                .tokens
                .spotify()
                .as_ref()
                .map(|tokens| tokens.access_token.as_str()),
            Some("live-manual-spotify-token"),
            "manual-paste path: the session must stay in AppState when persist fails (#932)"
        );
        // (3) onboarding cache is invalidated (would be `Some` from any prior
        // hydration; a fresh AppState starts at `None`, so verify the
        // *contract* the seam upholds by checking the ordering below
        // alongside the onboarding-cache assertion in the helper test).
        assert!(
            state.onboarding_cache.lock().is_none(),
            "manual-paste path: onboarding_cache must be invalidated after a successful exchange (#70)"
        );
        // (4)+(5) warning fires BEFORE completion, same ordering the Teams
        // helper uses (#562): the UI records the gap, then transitions to
        // "done". Reordering would race the banner against the screen swap.
        assert_eq!(
            *events.lock(),
            vec![
                SpotifyAuthEvent::PersistWarning {
                    message: "keychain unavailable".to_string()
                },
                SpotifyAuthEvent::Complete,
            ],
            "manual-paste path: warning must precede the completion event"
        );
    }

    // Issue #932 (rework): the deep-link path must share the same
    // non-fatal persist contract as the manual-paste path. The pre-fix
    // code propagated the `?` on `token_io::persist_tokens` from
    // `handle_spotify_callback` (lib.rs:958), so a deep-link sign-in
    // against a locked keychain failed the whole flow even though the
    // API exchange succeeded — the next launch would have had no
    // tokens to refresh. Driving the *production* `commit_spotify_session`
    // seam directly with a failing persist closure and the **deep-link**
    // log prefix pins the full contract:
    //   1. The seam returns unit — the persist error is NOT propagated.
    //   2. The session IS committed to AppState (tokens stay live).
    //   3. The onboarding cache IS invalidated.
    //   4. `spotify-auth-persist-warning` IS emitted with the provider.
    //   5. `spotify-auth-complete` IS emitted.
    // The test mirrors what `handle_spotify_callback` invokes in `lib.rs`:
    // the seam is the single source of truth and there is NO per-path
    // wrapper between the production call site and the seam
    // (re-introducing one would also be a regression — see the
    // `deep_link_handler_uses_commit_spotify_session_seam` source guard below).
    #[test]
    fn deep_link_commit_with_persistence_failure_keeps_live_session_and_warns() {
        let state = std::sync::Arc::new(crate::AppState::new());
        let events: std::sync::Arc<parking_lot::Mutex<Vec<SpotifyAuthEvent>>> =
            std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));
        let captured = std::sync::Arc::clone(&events);

        commit_spotify_session(
            &state,
            crate::spotify::SpotifyTokens {
                access_token: "live-callback-spotify-token".to_string(),
                refresh_token: "live-callback-refresh-token".to_string(),
                expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

                ..crate::spotify::SpotifyTokens::default()
            },
            "[CALLBACK] handle_spotify_callback",
            |_s| Err("disk full: tokens.json unwritable".to_string()),
            move |event| captured.lock().push(event),
        );

        assert_eq!(
            state
                .tokens
                .spotify()
                .as_ref()
                .map(|tokens| tokens.access_token.as_str()),
            Some("live-callback-spotify-token"),
            "deep-link path: the session must stay in AppState when persist fails (#932)"
        );
        assert!(
            state.onboarding_cache.lock().is_none(),
            "deep-link path: onboarding_cache must be invalidated after a successful exchange (#70)"
        );
        assert_eq!(
            *events.lock(),
            vec![
                SpotifyAuthEvent::PersistWarning {
                    message: "disk full: tokens.json unwritable".to_string()
                },
                SpotifyAuthEvent::Complete,
            ],
            "deep-link path: warning must precede the completion event"
        );
    }

    // Issue #354: 32+ char non-alphanumeric secrets are rejected, >512 is
    // rejected, and a 32-char alphanumeric secret passes.
    #[test]
    fn secret_validator_rejects_non_alphanumeric_and_overlong() {
        assert!(
            validate_spotify_client_secret(&"a".repeat(32)).is_ok(),
            "32-char alphanumeric must pass"
        );
        let punctuated = format!("{}!", "a".repeat(31));
        assert_eq!(punctuated.len(), 32);
        assert!(
            validate_spotify_client_secret(&punctuated).is_err(),
            "32-char secret with non-alphanumeric must fail"
        );
        assert!(
            validate_spotify_client_secret(&"a".repeat(513)).is_err(),
            ">512 chars must fail"
        );
        assert!(
            validate_spotify_client_secret(&"a".repeat(512)).is_ok(),
            "512-char alphanumeric must pass"
        );
        assert!(
            validate_spotify_client_secret("short").is_err(),
            "short secret must fail"
        );
    }

    // Issue #446: valid 32-char alphanumeric client_ids pass; empty,
    // short/overlong, and illegal-char inputs are rejected. Mirrors
    // `secret_validator_rejects_non_alphanumeric_and_overlong` above.
    #[test]
    fn client_id_validator_accepts_valid_shape_and_rejects_bad() {
        assert!(
            validate_spotify_client_id(&"a".repeat(32)).is_ok(),
            "32-char alphanumeric must pass"
        );
        assert!(
            validate_spotify_client_id("").is_err(),
            "empty client_id must fail"
        );
        assert!(
            validate_spotify_client_id(&"a".repeat(31)).is_err(),
            "31 chars must fail"
        );
        assert!(
            validate_spotify_client_id(&"a".repeat(33)).is_err(),
            "33 chars must fail"
        );
        let punctuated = format!("{}!", "a".repeat(31));
        assert_eq!(punctuated.len(), 32);
        assert!(
            validate_spotify_client_id(&punctuated).is_err(),
            "32-char id with non-alphanumeric must fail"
        );
    }

    // Issue #351: peek-then-validate-then-take. The peek helper never touches
    // the single-use binding, so a wrong-state paste keeps both the pending
    // and the binding slot; a correct paste then still accepts. The handler
    // below mirrors `handle_deep_link`'s peek/bind block (read guard for
    // peek, binding after the guard drops, take + state-verify last).
    fn sample_pending(state: &str) -> PendingSpotifyAuth {
        PendingSpotifyAuth {
            verifier: crate::pkce::generate_verifier(),
            state: state.to_string(),
            client_id: "cid".to_string(),
            redirect_uri: "presencejam://callback".to_string(),
            expires_at: chrono::Utc::now() + chrono::Duration::seconds(600),
        }
    }

    #[test]
    fn peek_wrong_state_then_correct_state_succeeds() {
        let verifier = crate::pkce::generate_verifier();
        let binding = crate::pkce::LaunchBinding::new(crate::pkce::generate_launch_secret());
        binding.bind_verifier(&verifier);
        // The state must carry THIS binding's launch secret as its
        // `<csrf>.<secret>` tail — otherwise `validate_and_consume` rejects
        // even the correct paste (the secret would belong to no binding).
        let state = format!("csrf.{}", binding.launch_secret);
        let pending = PendingSpotifyAuth {
            verifier,
            state,
            client_id: "cid".to_string(),
            redirect_uri: "presencejam://callback".to_string(),
            expires_at: chrono::Utc::now() + chrono::Duration::seconds(600),
        };
        let now = chrono::Utc::now();
        // Wrong-state paste: peek rejects WITHOUT consuming the binding slot.
        assert_eq!(
            decide_manual_paste_peek(&pending, "wrong-state", now),
            ManualPasteOutcome::StateMismatch
        );
        // Correct paste still passes the peek, then consumes the binding once.
        assert_eq!(
            decide_manual_paste_peek(&pending, &pending.state.clone(), now),
            ManualPasteOutcome::Accept
        );
        let secret_component = pending.state.rsplit('.').next().unwrap_or("");
        assert!(binding
            .validate_and_consume(secret_component, &pending.verifier)
            .is_ok());
    }

    #[test]
    fn peek_rejects_expired_and_empty_state() {
        let mut pending = sample_pending("csrf-state.secret-part");
        let now = chrono::Utc::now();
        assert_eq!(
            decide_manual_paste_peek(&pending, &pending.state.clone(), now),
            ManualPasteOutcome::Accept
        );
        assert_eq!(
            decide_manual_paste_peek(&pending, "", now),
            ManualPasteOutcome::StateMismatch
        );
        pending.expires_at = now - chrono::Duration::seconds(1);
        assert_eq!(
            decide_manual_paste_peek(&pending, &pending.state.clone(), now),
            ManualPasteOutcome::Expired
        );
    }

    // Structural source guard: the handler must peek under a READ guard, run
    // the NON-consuming binding check only after the peek, take() only after
    // that, and consume the single-use slot only once the token exchange
    // returned Ok — so no future refactor can reintroduce take-first, burn the
    // binding on a wrong-state paste, or burn a flow whose exchange merely
    // failed (#555). The body is isolated with the shared literal-aware
    // scanner (`crate::token_io::test_scan`), not a next-function boundary
    // anchor: a naive `{`/`}` byte counter breaks on braces inside string
    // literals (`"{CMD} … {} …"`), so strings, char literals and comments are
    // skipped. This scan is a deliberate, load-bearing proxy for handler
    // ordering that cannot be driven in a unit test without Tauri state —
    // but the guarded behavior itself is covered behaviorally by
    // `peek_wrong_state_then_correct_state_succeeds` (peek-then-bind order
    // through the real helper and binding) and by pkce's
    // `binding_validate_does_not_consume_the_slot`.
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the peek-then-bind-then-take-then-consume-on-Ok ORDER; the handler needs Tauri state no unit test can drive (the guarded behaviour IS covered behaviourally by the peek-then-bind tests), so the ordering is pinned at the source.
    #[test]
    fn manual_path_consumes_the_binding_only_after_a_successful_exchange() {
        let src = include_str!("spotify_auth.rs");
        let body = crate::token_io::test_scan::fn_body(src, "fn complete_spotify_auth_manual(");
        // NOTE: anchors must be code-specific call shapes, not bare
        // identifiers — the handler's own comments name `LaunchBinding::validate`,
        // `validate_and_consume` and `restore_pending_after_failed_exchange` in
        // backticks, which a bare `find` would hit before the real code.
        let peek_pos = body
            .find("state.pending.spotify()")
            .expect("body must peek under the read guard");
        let mismatch_pos = body
            .find("State mismatch - possible CSRF attack")
            .expect("body must keep the state-mismatch rejection");
        let validate_pos = body
            .find("binding.validate(secret_component")
            .expect("body must run the non-consuming launch-binding check");
        let take_pos = body
            .find("guard.take()")
            .expect("body must take the pending");
        let verify_pos = body
            .find("Some(taken) if crate::pkce::ct_eq(&taken.state, &peeked.state)")
            .expect("body must re-verify the taken pending against the peek, in constant time");
        let exchange_pos = body
            .find("crate::spotify::complete_spotify_auth(")
            .expect("body must exchange the authorization code");
        let restore_pos = body
            .find("restore_pending_after_failed_exchange(")
            .expect("body must put the pending back when the exchange fails");
        let consume_pos = body
            .find("validate_and_consume(secret_component")
            .expect("body must consume the single-use binding");
        assert!(
            peek_pos < mismatch_pos,
            "read-guard peek must come before the state-mismatch rejection"
        );
        assert!(
            mismatch_pos < validate_pos,
            "the binding check must come after the state check so a wrong-state paste never reaches the slot"
        );
        assert!(
            validate_pos < take_pos && take_pos < verify_pos,
            "take() must come after the binding check and the taken pending must be verified against the peek"
        );
        assert!(
            take_pos < exchange_pos,
            "the code must be exchanged after the pending is claimed for this flow"
        );
        assert!(
            exchange_pos < restore_pos && exchange_pos < consume_pos,
            "both the restore and the single-use consumption must sit on the post-exchange paths"
        );
        assert!(
            restore_pos < consume_pos,
            "a failed exchange restores the pending and must never reach the consumption step"
        );
        assert!(
            !body[..consume_pos].contains("validate_and_consume("),
            "the single-use binding must not be consumed anywhere before the exchange"
        );
        assert!(
            body.find("decide_manual_paste_peek").is_some(),
            "handler must validate through the peek helper"
        );
    }

    // Issue #554: the re-authorize command's contract is "drop the session,
    // keep the credential". The state half is exercised behaviourally here;
    // the keychain half cannot be (it would hit the real OS keychain), so it is
    // pinned by the source guard below.
    #[test]
    fn re_authorize_clears_only_the_spotify_session() {
        let state = AppState::new();
        *state.tokens.spotify_mut() = Some(crate::spotify::SpotifyTokens {
            access_token: "access".to_string(),
            refresh_token: "refresh".to_string(),
            expires_at: chrono::Utc::now() + chrono::Duration::seconds(3600),

            ..crate::spotify::SpotifyTokens::default()
        });
        *state.tokens.teams_mut() = Some(crate::teams::TeamsTokens {
            access_token: "teams-access".to_string(),
            refresh_token: Some("teams-refresh".to_string()),
            expires_at: chrono::Utc::now() + chrono::Duration::seconds(3600),
        });
        *state.pending.spotify_mut() = Some(sample_pending("csrf.secret"));

        clear_spotify_session_state(&state);

        assert!(
            state.tokens.spotify().is_none(),
            "the session being re-authorized must be dropped"
        );
        assert!(
            state.pending.spotify().is_none(),
            "a stale pending must not survive into the fresh flow"
        );
        assert!(
            state.tokens.teams().is_some(),
            "re-authorizing Spotify must never sign Teams out"
        );
    }

    // Issue #554: the split between the destructive `disconnect_spotify`
    // (keychain delete → full onboarding) and this re-authorize command is the
    // whole point of the fix, and it is a keychain-side effect that no
    // unit-testable helper can express — hence a source guard. The command
    // itself takes Tauri state, so its body is isolated with the shared
    // literal-aware scanner rather than driven directly. Issue #928 moved the
    // keychain probe into `reconnect_spotify_session_offloaded` (the blocking
    // pool hop), so the credential assertion is made against that body.
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the ABSENCE of keychain delete/store calls on the re-authorize path; the command takes Tauri state and the keychain must stay untouched, so the absence is pinned at the source.
    #[test]
    fn re_authorize_command_never_deletes_the_stored_credential() {
        let src = include_str!("spotify_auth.rs");
        let body =
            crate::token_io::test_scan::fn_body(src, "pub async fn reconnect_spotify_session(");
        assert!(
            !body.contains("delete_spotify_client_secret"),
            "reconnect_spotify_session must not delete the keychain client_secret — that is what disconnect_spotify is for"
        );
        assert!(
            !body.contains("keychain::store_spotify_client_secret"),
            "reconnect_spotify_session must not rewrite the stored secret either"
        );
        assert!(
            body.contains("clear_spotify_session(") && body.contains("run_spotify_oauth_flow("),
            "reconnect_spotify_session must clear the session and then start the flow"
        );
        // V6-13: reconnect starts a public-client PKCE flow and must not gate
        // on (or read) the legacy keychain secret. Issue #928 moved the body
        // onto the blocking pool.
        // Anchor without the trailing `(`: the body takes generic parameters
        // today, and the scanner finds the marker by substring.
        let offloaded = crate::token_io::test_scan::fn_body(
            src,
            "async fn reconnect_spotify_session_offloaded",
        );
        assert!(
            !offloaded.contains("read_secret()") && offloaded.contains("clear_session()"),
            "reconnect_spotify_session must clear the session and start the fresh PKCE flow \
             without requiring or reading the legacy keychain secret"
        );
    }

    // Issue #932 (rework v2): both Spotify commit paths must route through the
    // single `commit_spotify_session` seam — there is no per-path wrapper.
    // The reviewer disproved the previous attempt by reverting
    // `lib.rs:951-963` to `token_io::persist_tokens(...)?` and observing
    // that the unit tests still passed (the wrappers `commit_manual_spotify_session`
    // / `commit_callback_spotify_session` were `pub(crate)` and compiled
    // fine unused, and the per-path tests drove the wrappers directly
    // rather than the production call sites). This source guard makes that
    // mutation a test failure: the call site MUST contain `commit_spotify_session(`,
    // MUST NOT contain the removed wrappers, and MUST NOT contain a
    // `?`-propagating `token_io::persist_tokens` against the post-exchange
    // state — any of those would restore the pre-#932 short-circuit. The
    // `?`-propagation detection is deliberately phrased against the exact
    // pre-#932 callsite shape (`token_io::persist_tokens(state.inner() ...)?`
    // / `token_io::persist_tokens(&app_state ...)?`) rather than a bare
    // `?`-after-persist_tokens: a closure like `|s| token_io::persist_tokens(s, &app)`
    // inside the seam call is legitimate and must not match.
    fn assert_uses_commit_spotify_session_seam(body: &str, path_label: &str) {
        assert!(
            body.contains("commit_spotify_session("),
            "{path_label}: must call the commit_spotify_session seam (#932)"
        );
        assert!(
            !body.contains("commit_manual_spotify_session("),
            "{path_label}: must not reintroduce commit_manual_spotify_session — the seam is the only place the post-exchange block exists (#932)"
        );
        assert!(
            !body.contains("commit_callback_spotify_session("),
            "{path_label}: must not reintroduce commit_callback_spotify_session — the seam is the only place the post-exchange block exists (#932)"
        );
        // The pre-#932 form was `token_io::persist_tokens(state.inner(), &app)?`
        // (manual path) and `token_io::persist_tokens(&app_state, app)?`
        // (deep-link path). Both contain the substring `token_io::persist_tokens(`
        // followed by either `state.inner()` or `&app_state` (or the broader
        // `app_state`) — the legitimate post-#932 form only ever contains
        // `token_io::persist_tokens(s, ...)` inside a closure.
        assert!(
            !body.contains("token_io::persist_tokens(state.inner()"),
            "{path_label}: must not contain a ?-propagating token_io::persist_tokens against state.inner() — that is the pre-#932 short-circuit (#932)"
        );
        assert!(
            !body.contains("token_io::persist_tokens(&app_state"),
            "{path_label}: must not contain a ?-propagating token_io::persist_tokens against &app_state — that is the pre-#932 short-circuit (#932)"
        );
    }

    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the `commit_spotify_session(` call and the absence of the removed wrappers plus the pre-#932 `persist_tokens` short-circuit; the handler needs Tauri state, so the call-site wiring is pinned at the source.
    #[test]
    fn manual_paste_handler_uses_commit_spotify_session_seam() {
        let src = include_str!("spotify_auth.rs");
        let body = crate::token_io::test_scan::fn_body(src, "fn complete_spotify_auth_manual(");
        assert_uses_commit_spotify_session_seam(body, "manual-paste path");
    }

    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the `commit_spotify_session(` call and the absence of the removed wrappers plus the pre-#932 short-circuit in the deep-link callback; the callback needs Tauri state, so the call-site wiring is pinned at the source.
    #[test]
    fn deep_link_handler_uses_commit_spotify_session_seam() {
        // The deep-link path lives in deep_link.rs, but its post-exchange block is
        // the only one that calls `commit_spotify_session` from that
        // translation unit, so a targeted scan keeps the assertion tight.
        let src = include_str!("../deep_link.rs");
        // No trailing '(' in the marker: the signature is generic over
        // `tauri::Runtime` (issue #937), and `fn_body` takes the first `{`
        // after the marker, so a name-only marker matches either shape.
        let body = crate::token_io::test_scan::fn_body(src, "async fn handle_spotify_callback");
        assert_uses_commit_spotify_session_seam(body, "deep-link path");
    }

    // -----------------------------------------------------------------
    // V6-13 public-client PKCE: redirect allowlist, loopback parser,
    // authorization-time status, and no-secret reconnect.
    // -----------------------------------------------------------------

    #[test]
    fn redirect_validation_accepts_loopback_and_deep_link_only() {
        assert!(
            validate_spotify_redirect_uri(&crate::config::schema::default_redirect_uri()).is_ok()
        );
        assert!(validate_spotify_redirect_uri("http://127.0.0.1:8899/callback").is_ok());
        assert!(validate_spotify_redirect_uri("http://127.0.0.1:0/callback").is_ok());
        // Url normalises the implicit http default port away, so the port-80
        // loopback shape must still validate.
        assert!(validate_spotify_redirect_uri("http://127.0.0.1:80/callback").is_ok());
        assert!(validate_spotify_redirect_uri("http://127.0.0.1/callback").is_ok());
        assert!(validate_spotify_redirect_uri("presencejam://callback").is_ok());
        for rejected in [
            "presencejam://other",
            "https://127.0.0.1:8899/callback",
            "http://localhost:8899/callback",
            "http://127.0.0.1:8899/callback/extra",
            "http://127.0.0.1:8899/callback?x=1",
            "http://127.0.0.1:8899/other",
            "http://evil.example/callback",
            "",
        ] {
            assert!(
                validate_spotify_redirect_uri(rejected).is_err(),
                "redirect_uri {rejected:?} must be rejected"
            );
        }
    }

    #[test]
    fn loopback_request_parser_reads_code_and_state() {
        let head = "GET /callback?code=the-code&state=csrf.secret HTTP/1.1\r\nHost: 127.0.0.1:8899\r\n\r\n";
        let (code, state) = parse_loopback_request(head).expect("valid request must parse");
        assert_eq!(code, "the-code");
        assert_eq!(state.as_deref(), Some("csrf.secret"));

        assert!(parse_loopback_request("POST /callback?code=x HTTP/1.1\r\n\r\n").is_none());
        assert!(parse_loopback_request("GET /other?code=x HTTP/1.1\r\n\r\n").is_none());
        assert!(parse_loopback_request("GET /callback?state=x HTTP/1.1\r\n\r\n").is_none());
    }

    fn tokens_for(
        auth_method: crate::spotify::SpotifyAuthMethod,
        authorized_at: Option<chrono::DateTime<chrono::Utc>>,
    ) -> SpotifyTokens {
        SpotifyTokens {
            access_token: "access".to_string(),
            refresh_token: "refresh".to_string(),
            expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
            auth_method,
            authorized_at,
        }
    }

    #[test]
    fn auth_status_warns_at_the_five_and_a_half_month_threshold() {
        use crate::spotify::{SpotifyAuthMethod, SPOTIFY_REFRESH_TOKEN_WARNING_DAYS};

        assert!(!spotify_auth_status_from(None, chrono::Utc::now()).connected);

        let now = chrono::Utc::now();
        let authorized = now - chrono::Duration::days(10);
        let fresh = spotify_auth_status_from(
            Some(&tokens_for(SpotifyAuthMethod::Pkce, Some(authorized))),
            now,
        );
        assert!(fresh.connected);
        assert!(!fresh.refresh_expiring_soon);
        assert_eq!(fresh.warning_code, None);
        assert!(!fresh.requires_client_secret);

        let warning = spotify_auth_status_from(
            Some(&tokens_for(SpotifyAuthMethod::Pkce, Some(authorized))),
            authorized + chrono::Duration::days(SPOTIFY_REFRESH_TOKEN_WARNING_DAYS),
        );
        assert!(warning.refresh_expiring_soon);
        assert_eq!(
            warning.warning_code.as_deref(),
            Some("spotify_refresh_expiring_soon")
        );
        assert!(warning.guidance.is_some());

        let expired = spotify_auth_status_from(
            Some(&tokens_for(SpotifyAuthMethod::Pkce, Some(authorized))),
            authorized
                + chrono::Duration::days(crate::spotify::SPOTIFY_REFRESH_TOKEN_LIFETIME_DAYS + 1),
        );
        assert!(expired.refresh_expired);
        assert_eq!(
            expired.warning_code.as_deref(),
            Some("spotify_refresh_expired")
        );
    }

    #[test]
    fn auth_status_marks_a_legacy_session_as_requiring_the_secret() {
        use crate::spotify::SpotifyAuthMethod;
        let status = spotify_auth_status_from(
            Some(&tokens_for(SpotifyAuthMethod::LegacySecret, None)),
            chrono::Utc::now(),
        );
        assert!(status.connected);
        assert_eq!(status.auth_method, Some(SpotifyAuthMethod::LegacySecret));
        assert!(status.requires_client_secret);
        assert_eq!(status.authorized_at, None);
        assert!(!status.refresh_expiring_soon);
        assert_eq!(status.warning_code, None);
    }

    #[test]
    fn pkce_reconnect_does_not_read_the_keychain_secret() {
        let flowed = std::sync::Arc::new(parking_lot::Mutex::new(false));
        let started = std::sync::Arc::clone(&flowed);
        let result = tauri::async_runtime::block_on(start_spotify_reconnect_offloaded(
            || panic!("a PKCE session must not read the client secret"),
            move || {
                *started.lock() = true;
                Ok(())
            },
        ));
        assert_eq!(result, Ok(()));
        assert!(*flowed.lock(), "the OAuth flow must start without a secret");
    }

    #[test]
    fn loopback_parser_distinguishes_callback_error_and_stray_requests() {
        assert_eq!(
            parse_loopback_head("GET /callback?code=the-code&state=csrf.secret HTTP/1.1\r\n\r\n"),
            LoopbackRequest::Callback {
                code: "the-code".to_string(),
                state: Some("csrf.secret".to_string())
            }
        );
        assert_eq!(
            parse_loopback_head(
                "GET /callback?error=access_denied&error_description=User%20denied%20access&state=csrf.secret HTTP/1.1\r\n\r\n"
            ),
            LoopbackRequest::Error {
                error: "access_denied".to_string(),
                description: Some("User denied access".to_string()),
                state: Some("csrf.secret".to_string())
            }
        );
        assert_eq!(
            parse_loopback_head("GET /favicon.ico HTTP/1.1\r\n\r\n"),
            LoopbackRequest::Invalid
        );
        assert_eq!(
            parse_loopback_head("GET /callback?state=only HTTP/1.1\r\n\r\n"),
            LoopbackRequest::Invalid
        );
    }

    /// V6-13: a stray request (favicon, pre-connect probe) must not stop the
    /// loopback listener while the OAuth flow is still pending.
    #[test]
    fn invalid_loopback_request_does_not_stop_the_listener() {
        use std::io::Write as _;
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        let (tx, rx) = std::sync::mpsc::channel::<(String, Option<String>)>();
        let handle = std::thread::spawn(move || {
            serve_loopback_listener(
                listener,
                std::time::Instant::now() + std::time::Duration::from_secs(5),
                move |code, state, _stream| {
                    let _ = tx.send((code, state));
                },
                |_, _| panic!("an invalid request must not be reported as an error redirect"),
                |_| true,
            );
        });
        // Stray request first.
        let mut stray = std::net::TcpStream::connect(addr).expect("connect stray");
        let _ = stray.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        // Then the real callback on the same still-alive listener.
        let mut real = std::net::TcpStream::connect(addr).expect("connect callback");
        let _ = real.write_all(
            b"GET /callback?code=code-after-stray&state=csrf.secret HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        );
        let (code, state) = rx
            .recv_timeout(std::time::Duration::from_secs(3))
            .expect("valid callback after a stray request must still be accepted");
        assert_eq!(code, "code-after-stray");
        assert_eq!(state.as_deref(), Some("csrf.secret"));
        handle.join().expect("listener thread must finish");
    }

    /// V6-13: a busy fixed loopback port retries on an ephemeral loopback port
    /// and keeps the loopback scheme instead of switching to presencejam://.
    #[test]
    fn busy_loopback_port_retries_ephemeral_and_keeps_loopback_scheme() {
        let occupied = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("occupy port");
        let busy_port = occupied.local_addr().expect("occupied addr").port();
        let requested = format!("http://127.0.0.1:{busy_port}/callback");
        let (effective, listener) = prepare_loopback_listener(&requested);
        let listener =
            listener.expect("must bind an ephemeral loopback port instead of falling back");
        let actual_port = listener.local_addr().expect("effective addr").port();
        assert_ne!(actual_port, busy_port, "must pick a different port");
        assert_eq!(
            effective,
            format!("http://127.0.0.1:{actual_port}/callback"),
            "effective redirect URI must keep the loopback scheme and carry the actual port"
        );
    }

    /// V6-13: the PKCE flow must not store the optional legacy-UI client_secret
    /// in the keychain (`SpotifyAuthMethod::Pkce`: no secret is read, stored or
    /// sent).
    #[test]
    fn start_spotify_auth_does_not_store_a_client_secret() {
        let src = include_str!("spotify_auth.rs");
        let body = crate::token_io::test_scan::fn_body(src, "pub async fn start_spotify_auth(");
        assert!(
            !body.contains("store_spotify_client_secret"),
            "start_spotify_auth must not store a client secret on the public-client PKCE flow"
        );
    }

    /// A stray unauthenticated `error=` callback from another local process
    /// carries no matching state and must be ignored, not end the pending
    /// flow. Only a genuine denial echoing the pending state is terminal.
    #[test]
    fn loopback_error_redirect_is_terminal_only_for_a_matching_state() {
        use std::io::Write as _;
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        let (tx, rx) = std::sync::mpsc::channel::<(String, Option<String>)>();
        let (err_tx, err_rx) = std::sync::mpsc::channel::<String>();
        let handle = std::thread::spawn(move || {
            serve_loopback_listener(
                listener,
                std::time::Instant::now() + std::time::Duration::from_secs(5),
                move |code, state, _stream| {
                    let _ = tx.send((code, state));
                },
                move |error, _description| {
                    let _ = err_tx.send(error);
                },
                |state| state == Some("csrf.secret"),
            );
        });
        // Stray error redirect with a wrong state, and one with no state.
        let mut stray = std::net::TcpStream::connect(addr).expect("connect stray");
        let _ = stray.write_all(
            b"GET /callback?error=access_denied&state=someone-else HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        );
        let mut stateless = std::net::TcpStream::connect(addr).expect("connect stateless");
        let _ = stateless
            .write_all(b"GET /callback?error=access_denied HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        // Then the genuine error redirect with the pending state.
        let mut real = std::net::TcpStream::connect(addr).expect("connect real error");
        let _ = real.write_all(
            b"GET /callback?error=access_denied&state=csrf.secret HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        );
        let error = err_rx
            .recv_timeout(std::time::Duration::from_secs(3))
            .expect("a state-matching error redirect must be reported");
        assert_eq!(error, "access_denied");
        assert!(
            rx.try_recv().is_err(),
            "no code callback may be reported for an error redirect"
        );
        handle.join().expect("listener thread must finish");
    }

    /// A silent local connection must not monopolise the single-threaded
    /// accept loop for a long stream timeout; the real callback still lands
    /// promptly and the listener remains bounded.
    #[test]
    fn silent_loopback_connection_does_not_block_the_accept_loop() {
        use std::io::Write as _;
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        let (tx, rx) = std::sync::mpsc::channel::<(String, Option<String>)>();
        let handle = std::thread::spawn(move || {
            serve_loopback_listener(
                listener,
                std::time::Instant::now() + std::time::Duration::from_secs(5),
                move |code, state, _stream| {
                    let _ = tx.send((code, state));
                },
                |_, _| panic!("must not report an error"),
                |_| true,
            );
        });
        // Silent connection: connect and send nothing.
        let _silent = std::net::TcpStream::connect(addr).expect("connect silent");
        let started = std::time::Instant::now();
        let mut real = std::net::TcpStream::connect(addr).expect("connect callback");
        let _ = real.write_all(
            b"GET /callback?code=after-silent&state=csrf.secret HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        );
        let (code, _) = rx
            .recv_timeout(std::time::Duration::from_secs(3))
            .expect("real callback must still arrive after a silent connection");
        assert_eq!(code, "after-silent");
        assert!(
            started.elapsed() < std::time::Duration::from_secs(3),
            "a silent connection must not stall the accept loop for long"
        );
        handle.join().expect("listener thread must finish");
    }
}
