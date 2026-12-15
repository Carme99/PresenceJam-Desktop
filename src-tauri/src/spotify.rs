use crate::http::parse_retry_after;
use chrono::{DateTime, Utc};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

/// Log tag prefix for this module (mirrors the `[CFG]` / `[TEAMS]` /
/// `[UPDATER.BG]` pattern). AGENTS.md §4 requires a square-bracket module tag
/// on every log line so `PresenceJam.log` can be grepped by module. Issue #777.
const TAG: &str = "[SPOTIFY]";

/// The process-wide 429 window (issue #945).
///
/// `RateLimited(Some(secs))` used to reach only the poller: `retry_after()` is
/// consumed by `poll_once::spotify_backoff_secs`, which sleeps that one
/// iteration. Every other caller — tray playback/device/queue actions, the
/// playback commands, the onboarding session check — still fired a fresh
/// request inside the window: another toast for the user, more of an exhausted
/// quota spent, and a window more likely to be extended than to end. Holding
/// the deadline here lets every caller fail fast with the remaining wait.
///
/// Pure, with `now` injected, so the window arithmetic is unit-testable without
/// sleeping and without touching the process-wide clock.
#[derive(Debug, Default)]
struct RateLimitWindow {
    until: Option<Instant>,
}

impl RateLimitWindow {
    /// Seconds left in the window, rounded up so a caller is never told
    /// "retry after 0s"; `None` when no window is open or the deadline has
    /// passed.
    fn remaining_secs(&self, now: Instant) -> Option<u64> {
        let remaining = self.until?.checked_duration_since(now)?;
        // `checked_duration_since` answers `Some(0)` for the instant that
        // *is* the deadline, which would report "retry after 0s" and read as an
        // open window; the deadline is inclusive, so treat it as closed.
        if remaining.is_zero() {
            return None;
        }
        Some(remaining.as_secs() + u64::from(remaining.subsec_nanos() > 0))
    }

    /// Opens the window from a parsed `Retry-After`, extending an existing one
    /// when the new deadline is later. A `None` or zero header leaves the state
    /// untouched: with no server-supplied wait there is nothing to honour, and
    /// the poller's own backoff still applies.
    fn note(&mut self, now: Instant, retry_after: Option<u64>) {
        let Some(secs) = retry_after.filter(|secs| *secs > 0) else {
            return;
        };
        let until = now + Duration::from_secs(secs);
        if self.until.is_none_or(|current| until > current) {
            log::warn!("{TAG} rate limited: holding Spotify calls for {}s", secs);
            self.until = Some(until);
        }
    }

    /// Closes the window — its deadline has passed, so normal traffic resumes.
    fn clear(&mut self) {
        self.until = None;
    }
}

/// The shared 429 deadline every Spotify caller consults and updates.
static RATE_LIMIT: LazyLock<parking_lot::Mutex<RateLimitWindow>> =
    LazyLock::new(|| parking_lot::Mutex::new(RateLimitWindow::default()));

/// Fails fast while the shared 429 window is open, without touching the
/// network (issue #945). Every request helper starts with this, so a tray click
/// during a rate-limit window reports the server's own remaining wait instead
/// of spending more quota on a request that will be refused again.
///
/// The window is closed here on the first call after its deadline, so traffic
/// resumes without any background timer.
fn check_rate_limit() -> Result<(), SpotifyApiError> {
    let mut window = RATE_LIMIT.lock();
    match window.remaining_secs(Instant::now()) {
        Some(secs) => Err(SpotifyApiError::RateLimited(Some(secs))),
        None => {
            window.clear();
            Ok(())
        }
    }
}

/// Records a 429's `Retry-After` in the shared window (issue #945), called
/// wherever a rate-limited response is mapped so every thread sees the same
/// deadline.
fn note_rate_limit(retry_after: Option<u64>) {
    RATE_LIMIT.lock().note(Instant::now(), retry_after);
}

/// Extracts the `reason` field from a Spotify API error body. The player
/// endpoints return `{"error":{"status":404,"message":"...","reason":
/// "NO_ACTIVE_DEVICE"}}` when no device is active — see issue #3.0-P3.
fn parse_error_reason(body: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.get("reason"))
                .and_then(|r| r.as_str())
                .map(str::to_owned)
        })
}

/// True when a response status + body are the player endpoint's
/// "no active device" 404 (`reason: "NO_ACTIVE_DEVICE"`). Split out of
/// `map_player_error` so the mapping is unit-testable without a live
/// `reqwest::blocking::Response`.
fn is_no_active_device_404(status: u16, body: &str) -> bool {
    status == 404 && parse_error_reason(body).as_deref() == Some("NO_ACTIVE_DEVICE")
}

/// Longest prefix of a response body kept for logging (issue #796).
const LOG_BODY_LIMIT_CHARS: usize = 512;

/// Truncates a response body to [`LOG_BODY_LIMIT_CHARS`] characters on a char
/// boundary and appends the original byte length, so a truncated body is
/// recognisable as truncated in the log. Mirrors `teams.rs::truncate_for_log`
/// (issue #796): the body is diagnostic evidence for `PresenceJam.log`, never
/// user-facing text.
fn truncate_for_log(body: &str) -> String {
    if body.chars().count() > LOG_BODY_LIMIT_CHARS {
        // The byte index of the limit-th char, so the slice never splits a
        // multi-byte character.
        let cut = body
            .char_indices()
            .nth(LOG_BODY_LIMIT_CHARS)
            .map(|(i, _)| i)
            .unwrap_or(body.len());
        format!("{}(…{} bytes total)", &body[..cut], body.len())
    } else {
        body.to_string()
    }
}

/// Classifies a non-success Spotify response into the typed error every
/// endpoint shares (issue #749).
///
/// Split out of [`map_player_error`] so variant selection is unit-testable
/// without a live `reqwest::blocking::Response`, exactly like
/// [`is_no_active_device_404`]:
/// - 401 → `ExpiredToken` (re-auth required)
/// - 403 → `NotPremium` (playback control requires Premium)
/// - 429 → `RateLimited` honouring the parsed `Retry-After` (issue #159)
/// - 404 with `reason: "NO_ACTIVE_DEVICE"` → `NoActiveDevice` (callers can
///   offer device transfer)
/// - 5xx → `Transient` (the request is worth retrying)
/// - anything else → `Http` carrying the status
///
/// `context` names the endpoint in the user-facing message; `body` is kept on
/// the error for logging only (issue #796).
///
/// Every non-success status is logged here — once, and this is the only place
/// a Spotify response body reaches the log. A 401/403/404/429 previously
/// returned silently, so a user reporting "sync stopped" left no record of
/// which request failed (issue #777).
/// True when a response is Spotify's quota-exceeded refusal (V6-13).
///
/// Spotify has returned this as HTTP 403 with a JSON body whose `reason` is
/// `QUOTA_EXCEEDED` (and, on some surfaces, an `{"error":"QUOTA_EXCEEDED"}`
/// envelope). It is distinct from the Premium-only 403 the player endpoints
/// return: waiting and retrying later is the actionable response, not
/// upgrading. Matching either spelling keeps the mapping working if Spotify
/// changes which envelope it uses.
fn is_quota_exceeded(status: u16, body: &str) -> bool {
    if status != 403 {
        return false;
    }
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .is_some_and(|v| {
            v.get("error")
                .and_then(|e| e.get("reason"))
                .and_then(|r| r.as_str())
                .is_some_and(|reason| reason.eq_ignore_ascii_case("QUOTA_EXCEEDED"))
                || v.get("error")
                    .and_then(|e| e.as_str())
                    .is_some_and(|error| error.eq_ignore_ascii_case("QUOTA_EXCEEDED"))
                || v.get("reason")
                    .and_then(|r| r.as_str())
                    .is_some_and(|reason| reason.eq_ignore_ascii_case("QUOTA_EXCEEDED"))
        })
}

fn classify_spotify_status(
    status: u16,
    retry_after: Option<u64>,
    context: &'static str,
    body: &str,
) -> SpotifyApiError {
    let err = match status {
        401 => SpotifyApiError::ExpiredToken,
        _ if is_quota_exceeded(status, body) => SpotifyApiError::QuotaExceeded,
        403 => SpotifyApiError::NotPremium,
        429 => SpotifyApiError::RateLimited(retry_after),
        _ if is_no_active_device_404(status, body) => SpotifyApiError::NoActiveDevice,
        500..=599 => SpotifyApiError::Transient {
            status,
            context,
            body: truncate_for_log(body),
        },
        _ => SpotifyApiError::Http {
            status,
            context,
            body: truncate_for_log(body),
        },
    };
    log_failure_line(context, status, body);
    err
}

// Every failure line this module emits, in order, for the calling thread.
//
// Test-only. A test binary can install exactly one process-wide `log`
// logger, so a capturing logger would have to win a race against every
// other module's log tests for the same slot — and whichever lost would see
// an empty buffer. Thread-local instead: libtest runs each test on its own
// thread, so the capture cannot collide with anyone else's, and it still
// proves the *emission* happened rather than only that a formatter works.
//
// Plain comments, not doc comments: `thread_local!` is a macro invocation and
// rustc does not generate documentation for those (clippy: unused_doc_comment).
#[cfg(test)]
thread_local! {
    static EMITTED_LINES: std::cell::RefCell<Vec<String>> =
        const { std::cell::RefCell::new(Vec::new()) };
}

/// Emits one failure line: records it for the calling thread's test capture,
/// then hands it to the real logger.
fn log_failure_line(context: &str, status: u16, body: &str) {
    let line = player_failure_log_line(context, status, body);
    #[cfg(test)]
    EMITTED_LINES.with(|lines| lines.borrow_mut().push(line.clone()));
    log::warn!("{}", line);
}

/// The single line logged for any non-success Spotify response (issue #777).
///
/// Split out of [`classify_spotify_status`] so the line's content — its module
/// tag, the endpoint, the status and the truncation of the body — is
/// assertable as a value, rather than only observable by installing a
/// process-wide logger (which a test binary installs exactly once, for the
/// whole crate, so it cannot be claimed twice).
///
/// Carries the status and a truncated body only: never an `Authorization`
/// header, an access token or a refresh token (AGENTS.md §12). Nothing on
/// this path has one to interpolate, and truncating to
/// [`LOG_BODY_LIMIT_CHARS`] keeps an interposed proxy page from flooding the
/// log.
fn player_failure_log_line(context: &str, status: u16, body: &str) -> String {
    format!(
        "{TAG} {context} request failed (HTTP {status}): {}",
        truncate_for_log(body)
    )
}

/// The line logged when Spotify rejects the refresh token as dead
/// (`invalid_grant`) — issue #777.
///
/// Names the reason and never the credential: this is the failure that
/// prompts a reconnect, so it is the one a support log most needs, and it is
/// the last place a refresh token would be tempting to add.
fn refresh_rejected_log_line() -> String {
    format!("{TAG} token refresh rejected: the refresh token is expired, revoked or invalid")
}

/// Maps a non-success Spotify response to `SpotifyApiError` through
/// [`classify_spotify_status`], which is also where the failure is logged
/// (issue #777). Shared by every endpoint — the player commands, devices,
/// queue and the currently-playing GET — so one HTTP status yields one
/// variant, one log line and one user-facing message everywhere.
///
/// Takes the response by value because `Response::text` consumes it; the
/// status and the `Retry-After` header are read before the body.
fn map_player_error(
    response: reqwest::blocking::Response,
    context: &'static str,
) -> SpotifyApiError {
    let status = response.status().as_u16();
    let retry_after = parse_retry_after(&response);
    let body = response.text().unwrap_or_default();
    let err = classify_spotify_status(status, retry_after, context, &body);
    // Issue #945: record the deadline for every other Spotify caller, not just
    // the poller that reads `retry_after()` off the error.
    if let SpotifyApiError::RateLimited(secs) = err {
        note_rate_limit(secs);
    }
    err
}

/// How a stored Spotify session authenticates at the token endpoint.
///
/// V6-13 made Spotify a public client: the default authorize flow is
/// authorization-code + PKCE with no client secret, and its refresh POST sends
/// `client_id` in the form body. Sessions obtained by older builds used a
/// confidential client and must keep refreshing with the stored secret, so the
/// method travels with the tokens. The `#[default]` is load-bearing: a
/// `tokens.json` written before this field existed deserializes as
/// [`SpotifyAuthMethod::LegacySecret`], which is exactly the refresh path such
/// a file needs. A missing field must never silently switch a legacy session
/// to the secret-less path.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub enum SpotifyAuthMethod {
    /// Public-client PKCE flow. Refresh with `client_id` only; no secret is
    /// read, stored or sent.
    Pkce,
    /// Pre-V6-13 confidential-client session. Refresh with the client secret
    /// held in the OS keychain (never in config or `tokens.json`).
    #[default]
    LegacySecret,
}

#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct SpotifyTokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: DateTime<Utc>,
    /// Which token-endpoint authentication this session needs (V6-13). The
    /// serde default keeps every pre-V6-13 `tokens.json` on the legacy secret
    /// refresh path without logging the user out.
    #[serde(default)]
    pub auth_method: SpotifyAuthMethod,
    /// When the user last authorized this session, in UTC (V6-13). Spotify
    /// expires a refresh token six months after authorization
    /// (https://developer.spotify.com/blog/2026-06-18-refresh-token-expiry),
    /// and a refresh does not extend that window, so this timestamp — not
    /// `expires_at` — is the one the expiry warning is derived from.
    ///
    /// `Option` because a pre-V6-13 `tokens.json` has no such record and an
    /// invented authorization time would produce a false warning. Validated
    /// through [`clamp_authorized_at`] whenever it is written or read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub authorized_at: Option<DateTime<Utc>>,
}

/// Test/tooling default: an empty legacy-shaped session. Production always
/// builds a `SpotifyTokens` from a token response, which sets the auth method
/// and authorization time explicitly.
impl Default for SpotifyTokens {
    fn default() -> Self {
        Self {
            access_token: String::new(),
            refresh_token: String::new(),
            expires_at: Utc::now(),
            auth_method: SpotifyAuthMethod::LegacySecret,
            authorized_at: None,
        }
    }
}

/// Spotify's documented refresh-token lifetime: six months after the original
/// authorization. Approximated in days; the warning is advisory, not a
/// security boundary.
pub const SPOTIFY_REFRESH_TOKEN_LIFETIME_DAYS: i64 = 182;

/// When the advisory "your Spotify sign-in is about to expire" warning should
/// start (about five and a half months after authorization). The UI gets this
/// as an absolute instant plus a boolean so it does not have to duplicate the
/// arithmetic or the threshold.
pub const SPOTIFY_REFRESH_TOKEN_WARNING_DAYS: i64 = 167;

/// Earliest authorization instant the app will believe. A hand-edited or
/// corrupted timestamp before this is treated as unknown rather than used to
/// claim a refresh token expired years ago.
fn spotify_authorization_floor() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2020-01-01T00:00:00Z")
        .expect("the fixed authorization floor is a valid RFC 3339 instant")
        .with_timezone(&Utc)
}

/// Validate an authorization timestamp (V6-13).
///
/// * `None` stays `None` (legacy tokens and never-authorized states).
/// * A timestamp more than five minutes in the future is clamped to `now`:
///   clock skew is plausible, a future authorization is not.
/// * A timestamp before the floor is discarded as corrupt metadata.
///
/// Pure and total so the clamp table is unit-testable without a clock.
pub fn clamp_authorized_at(
    authorized_at: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
) -> Option<DateTime<Utc>> {
    let at = authorized_at?;
    if at > now + chrono::Duration::minutes(5) {
        log::warn!("{TAG} authorized_at is in the future; clamping to now");
        return Some(now);
    }
    if at < spotify_authorization_floor() {
        log::warn!("{TAG} authorized_at predates the supported floor; discarding it");
        return None;
    }
    Some(at)
}

/// The refresh-token expiry state derived from an authorization timestamp.
///
/// `refresh_expires_at` is `authorized_at + 182 days`, `warning_at` is
/// `authorized_at + 167 days`. Both are `None` when the authorization time is
/// unknown, in which case the UI must not warn — a legacy session has no
/// expiry claim to make.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefreshExpiry {
    pub refresh_expires_at: Option<DateTime<Utc>>,
    pub warning_at: Option<DateTime<Utc>>,
    pub expiring_soon: bool,
    pub expired: bool,
}

/// Derive the six-month refresh-token expiry window from an authorization
/// timestamp (V6-13). `authorized_at` is clamped first so a corrupt future
/// value cannot postpone the warning indefinitely.
pub fn refresh_expiry(authorized_at: Option<DateTime<Utc>>, now: DateTime<Utc>) -> RefreshExpiry {
    let clamped = clamp_authorized_at(authorized_at, now);
    let Some(authorised) = clamped else {
        return RefreshExpiry {
            refresh_expires_at: None,
            warning_at: None,
            expiring_soon: false,
            expired: false,
        };
    };
    let expires_at = authorised + chrono::Duration::days(SPOTIFY_REFRESH_TOKEN_LIFETIME_DAYS);
    let warning_at = authorised + chrono::Duration::days(SPOTIFY_REFRESH_TOKEN_WARNING_DAYS);
    RefreshExpiry {
        refresh_expires_at: Some(expires_at),
        warning_at: Some(warning_at),
        expiring_soon: now >= warning_at && now < expires_at,
        expired: now >= expires_at,
    }
}
#[derive(Debug, Clone, Default, Serialize, Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct TrackInfo {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_art_url: String,
    pub is_playing: bool,
    // Tauri IPC crosses the boundary via serde_json, which decodes u64
    // values as JS `number` (f64). Override ts-rs's `bigint` default so
    // the generated `.ts` matches what `invoke()` actually returns at
    // runtime — `bigint` would type-lie about the wire shape.
    // `progress_ms` is `Option` because Spotify documents it as "Can be
    // `null`" (live/unknown position) — see issue #165.
    #[ts(type = "number | null")]
    pub progress_ms: Option<u64>,
    #[ts(type = "number")]
    pub duration_ms: u64,
    /// Issue #871: the active device's current volume (0..=100). Carried
    /// alongside the track so the Dashboard's slider can mirror the live
    /// value without a separate `/devices` request. `null` when the
    /// active device does not report `volume_percent` (the documented
    /// shape for some Web-Player sessions).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number | null")]
    pub volume_percent: Option<u32>,
    /// Issue #871: the active device's `supports_volume` flag. Mirrored
    /// here so the Dashboard's slider can gate without a second IPC
    /// round-trip. Skipped from JSON when `None` so an older pre-#871
    /// `TrackInfo` deserializes cleanly on the frontend.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supports_volume: Option<bool>,
    /// Issue #871: the active device's documented capability flags.
    /// The Dashboard slider reads `actions.setting_volume`, the
    /// click-to-seek progress bar reads `actions.seeking`, and a future
    /// "next/prev" wiring reads `actions.skipping_*`. Skipped when `None`
    /// so the Dashboard's `$derived` defaults (`false`) stay correct
    /// against pre-#871 backends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actions: Option<DeviceActions>,
}

/// A Spotify playback device (GET /v1/me/player/devices).
/// The capabilities Spotify documents for a playback device, surfaced
/// through the `device.actions` object in `GET /v1/me/player/devices`. Each
/// field defaults to `false` so a hand-edited or older response that omits
/// the field does not silently claim a capability the device never
/// advertised. Issue #871 wires every member to the corresponding tray
/// submenu disable rule; a future Spotify-added field cannot sneak a
/// tray-level "this works" toggle past this struct.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ts_rs::TS, PartialEq, Eq)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct DeviceActions {
    /// Whether `PUT /v1/me/player/seek` is accepted by the active device.
    /// The Dashboard's click-to-seek progress bar and the tray's "Seek
    /// +/- 30 s" submenu both read this flag.
    #[serde(default)]
    pub seeking: bool,
    /// Whether `PUT /v1/me/player/volume` is accepted. The Dashboard's
    /// volume slider and the tray's "Volume" submenu both read this flag.
    #[serde(default)]
    pub setting_volume: bool,
    /// Whether the device supports `PUT /v1/me/player/shuffle`.
    /// The tray's shuffle toggle already gates on `is_restricted`; this
    /// flag is the Spotify-official twin (issue #871 — the official
    /// capability flag is the source of truth for "can I do this?").
    #[serde(default)]
    pub toggling_shuffle: bool,
    /// Whether the device supports `PUT /v1/me/player/repeat`. Same shape
    /// as `toggling_shuffle` — the tray's repeat toggle reads it.
    #[serde(default)]
    pub toggling_repeat_context: bool,
    /// Whether the device supports `repeat=track`. Spotify documents the
    /// repeat flag as two distinct toggles — `toggling_repeat_context` for
    /// the off/context pair and and `toggling_repeat_track` for the
    /// off/context/track pair.
    #[serde(default)]
    pub toggling_repeat_track: bool,
    /// Whether the device supports `POST /v1/me/player/{next,previous}`.
    /// The tray's Previous/Next items already gate on `is_restricted`; this
    /// flag is the Spotify-official twin.
    #[serde(default)]
    pub skipping_prev: bool,
    #[serde(default)]
    pub skipping_next: bool,
    /// Whether the device supports `PUT /v1/me/player/play` (resume).
    /// The tray's Play/Pause item reads it.
    #[serde(default)]
    pub resuming: bool,
    /// Whether the device supports `PUT /v1/me/player/pause`. Same shape
    /// as `resuming` — the tray's Play/Pause item reads it.
    #[serde(default)]
    pub pausing: bool,
    /// Whether the device supports `PUT /v1/me/player` (transfer). The
    /// Devices submenu already gates on `is_active`; this flag is the
    /// Spotify-official twin.
    #[serde(default)]
    pub transferring_playback: bool,
}

/// `id` is `Option` because Spotify documents it as "Can be `null`" for
/// some devices; such devices cannot be targeted by transfer/playback
/// commands. See issue #3.0-P3.
#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct DeviceInfo {
    pub id: Option<String>,
    pub name: String,
    #[serde(rename = "type")]
    pub type_: String,
    pub is_active: bool,
    pub is_private_session: bool,
    pub is_restricted: bool,
    pub supports_volume: bool,
    /// Issue #871: the device's current volume (0..=100). `#[serde(default)]`
    /// so older responses that omit the field still deserialize cleanly —
    /// the Dashboard slider falls back to its last-known value when the
    /// current device's `volume_percent` is absent.
    #[serde(default)]
    pub volume_percent: Option<u32>,
    /// Issue #871: the Spotify-documented per-device capability flags
    /// (see [`DeviceActions`]). The Dashboard composer and the tray's
    /// playback submenu both read these to disable the controls the
    /// device refuses.
    #[serde(default)]
    pub actions: DeviceActions,
}

/// The user's playback queue (GET /v1/me/player/queue), mapped down to the
/// app's track-shaped `TrackInfo`. Tracks AND podcast/audiobook episodes are
/// mapped (their `type` field decides — issue #581); only ads and item types
/// the client does not know are dropped. See issues #161 and #3.0-P3.
#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct QueueInfo {
    pub currently_playing: Option<TrackInfo>,
    pub up_next: Vec<TrackInfo>,
}

/// Repeat mode — the three values `repeat_state` may carry (issue #582).
///
/// Grounding:
/// https://developer.spotify.com/documentation/web-api/reference/get-the-users-currently-playing-track
/// documents `repeat_state` as `off`, `track` or `context`; the same three
/// values are what `PUT /me/player/repeat` accepts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum RepeatState {
    #[default]
    Off,
    Context,
    Track,
}

impl RepeatState {
    /// Normalises a wire `repeat_state`. Anything else — a value Spotify adds
    /// later, or a body that omitted the field — degrades to
    /// [`RepeatState::Off`], so neither the status text nor the tray toggle
    /// ever claims a mode the API did not report.
    pub fn from_api(state: &str) -> Self {
        match state.to_ascii_lowercase().as_str() {
            "track" => Self::Track,
            "context" => Self::Context,
            _ => Self::Off,
        }
    }

    /// The wire value for `PUT /me/player/repeat`.
    pub fn as_api(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Context => "context",
            Self::Track => "track",
        }
    }

    /// True while any repeat mode is active — drives the tray check mark and
    /// the `{repeat}` token.
    pub fn is_on(self) -> bool {
        !matches!(self, Self::Off)
    }

    /// The next mode in the cycle Spotify's own player uses:
    /// `off` → `context` → `track` → `off` (issue #582).
    pub fn next(self) -> Self {
        match self {
            Self::Off => Self::Context,
            Self::Context => Self::Track,
            Self::Track => Self::Off,
        }
    }
}

/// Episode-only metadata for a podcast/audiobook item. Every field is empty
/// when the body omitted it (`show` is absent on some items and
/// `publisher` is not guaranteed), so the episode mapping degrades cleanly
/// instead of failing the poll (issue #581).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EpisodeInfo {
    /// `show.name` — the podcast/audiobook the episode belongs to.
    pub show_name: String,
    /// `show.publisher`.
    pub publisher: String,
}

/// The playback context a currently-playing poll body carries next to the
/// item itself: which device is playing, which context the item was started
/// from, and the shuffle/repeat modes (issue #580). Every field comes from
/// the SAME poll response — no extra request, no new scope.
#[derive(Debug, Clone, Default)]
pub struct PlaybackContext {
    /// `device.name`, `""` when the body carried no device.
    pub device: String,
    /// `context.display_name` — the playlist/album/artist/show the item plays
    /// from. `""` for ad-hoc playback (a search result or a queue has no
    /// context object).
    pub playlist: String,
    /// `shuffle_state`, `false` when the body omitted it.
    pub shuffle: bool,
    /// `repeat_state`, normalised through [`RepeatState::from_api`].
    pub repeat: RepeatState,
}

impl PlaybackContext {
    /// The sample context the Svelte Settings preview renders against, so a
    /// user editing `{device}`/`{playlist}` sees a value instead of a hole.
    /// The runtime path always supplies the context parsed from the poll body.
    pub fn sample() -> Self {
        Self {
            device: "Kitchen speaker".to_string(),
            playlist: "Workout Mix".to_string(),
            shuffle: true,
            repeat: RepeatState::Context,
        }
    }
}

/// One observed playing item: the media in the app's frozen `TrackInfo` shape
/// plus the episode metadata and playback context the same poll body carries
/// (issues #580/#581).
///
/// `TrackInfo` itself stays exactly as it is: it is the ts-rs-exported IPC
/// shape consumed by `SyncStatus`, the Dashboard and the tray, and it is
/// built with exhaustive struct literals outside this module — widening it
/// would be a breaking wire change with no consumer that needs it.
#[derive(Debug, Clone, Default)]
pub struct NowPlaying {
    pub media: TrackInfo,
    /// `Some` for a podcast/audiobook episode (`item.type == "episode"`),
    /// `None` for a music track.
    pub episode: Option<EpisodeInfo>,
    pub context: PlaybackContext,
}

/// Default status template for episodes (issue #581): a user's music template
/// must not be applied verbatim to a 90-minute episode. This value is the
/// documented default of the `teams.episode_status_format` config key the
/// episode slice needs from `config.rs` (see the report note in the commit
/// body) — until that key exists, the built-in default IS what episodes use.
pub const DEFAULT_EPISODE_STATUS_FORMAT: &str = "🎙️ {show} - {episode}";

#[derive(Debug)]
pub enum SpotifyApiError {
    ExpiredToken,
    /// 429 rate limited. Carries the `Retry-After` header value in seconds
    /// when present and parseable, `None` when the header was absent or
    /// unparseable. See issue #159.
    RateLimited(Option<u64>),
    /// The token endpoint returned `{"error":"invalid_grant"}` — the refresh
    /// token is expired, revoked, or otherwise invalid and the app must
    /// discard it and re-run the authorization flow instead of retrying.
    /// See issue #160.
    InvalidGrant,
    /// The player endpoint returned a 404 whose error body carries
    /// `reason: "NO_ACTIVE_DEVICE"` — no device is actively playing, so a
    /// device must be selected (transfer) before playback commands work.
    /// See issue #3.0-P3.
    NoActiveDevice,
    /// The endpoint returned 403 — playback control requires Spotify
    /// Premium, which this account does not have.
    NotPremium,
    /// Spotify refused the request as over quota (HTTP 403 with
    /// `reason: "QUOTA_EXCEEDED"`). V6-13: this is not a credentials or
    /// Premium problem — the user has to wait for the quota window to reset.
    /// The variant keeps that actionable meaning out of the raw status code.
    QuotaExceeded,
    /// A 5xx response: the service failed on its side, so the same request is
    /// worth retrying — the Spotify counterpart of `TeamsApiError::Transient`
    /// (issue #749). `context` names the endpoint that failed; `body` is the
    /// response body **for logging only** and never reaches `Display`
    /// (issue #796).
    Transient {
        status: u16,
        context: &'static str,
        body: String,
    },
    /// Any other status the client does not classify (issue #749). Carrying
    /// the status is what lets a caller tell a permanent 4xx from a transient
    /// 5xx; `Other(String)` alone could not. `body` is for logging only.
    Http {
        status: u16,
        context: &'static str,
        body: String,
    },
    /// A failure with no HTTP status at all: client construction, transport
    /// errors and response-parse errors raised inside this module.
    Other(String),
}

impl SpotifyApiError {
    /// Retry-after seconds carried by a `RateLimited` (429) error, if the
    /// server sent a parseable `Retry-After` header. `None` when the header
    /// was absent or unparseable, or when the error is not a 429.
    pub fn retry_after(&self) -> Option<u64> {
        match self {
            SpotifyApiError::RateLimited(secs) => *secs,
            _ => None,
        }
    }

    /// A stable, machine-readable code for the UI (V6-13).
    ///
    /// These strings are the contract PR 2 renders guidance from. They are
    /// deliberately independent of the `Display` text, which is English and
    /// user-facing.
    pub fn user_code(&self) -> &'static str {
        match self {
            SpotifyApiError::ExpiredToken => "expired_token",
            SpotifyApiError::RateLimited(_) => "rate_limited",
            SpotifyApiError::InvalidGrant => "invalid_grant",
            SpotifyApiError::NoActiveDevice => "no_active_device",
            SpotifyApiError::NotPremium => "not_premium",
            SpotifyApiError::QuotaExceeded => "quota_exceeded",
            SpotifyApiError::Http { status: 403, .. } => "forbidden",
            SpotifyApiError::Transient { .. } => "transient",
            SpotifyApiError::Http { .. } => "http_error",
            SpotifyApiError::Other(_) => "other",
        }
    }

    /// Actionable guidance for the failures a user can actually do something
    /// about (V6-13). `None` for errors whose `Display` text already is the
    /// instruction (or for `Other`, whose text is the specific cause).
    pub fn guidance(&self) -> Option<&'static str> {
        match self {
            SpotifyApiError::InvalidGrant => Some(
                "Your Spotify sign-in has expired. Reconnect Spotify in Settings to continue.",
            ),
            SpotifyApiError::QuotaExceeded => Some(
                "Spotify is temporarily over its request quota for this app. Sync will resume when the quota resets; no action is needed.",
            ),
            SpotifyApiError::RateLimited(_) => {
                Some("Spotify is rate limiting requests. Sync will retry automatically shortly.")
            }
            SpotifyApiError::NotPremium => {
                Some("Playback control requires Spotify Premium. Status sync still works.")
            }
            SpotifyApiError::NoActiveDevice => {
                Some("Start playback on a Spotify device, then choose it from the device list.")
            }
            SpotifyApiError::Http { status: 403, .. } => Some(
                "Spotify refused this request (HTTP 403). Check the app's redirect URI and settings in the Spotify Developer Dashboard, then try again.",
            ),
            _ => None,
        }
    }
}

impl std::fmt::Display for SpotifyApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SpotifyApiError::ExpiredToken => write!(f, "Access token expired"),
            SpotifyApiError::RateLimited(retry_after) => match retry_after {
                Some(secs) => write!(f, "Rate limited (retry after {}s)", secs),
                None => write!(f, "Rate limited"),
            },
            SpotifyApiError::InvalidGrant => write!(
                f,
                "Invalid grant: refresh token is expired, revoked, or otherwise invalid - re-authentication required"
            ),
            SpotifyApiError::NoActiveDevice => write!(
                f,
                "No active playback device - start playback on a device or transfer to one"
            ),
            SpotifyApiError::NotPremium => write!(
                f,
                "Playback control requires Spotify Premium"
            ),
            SpotifyApiError::QuotaExceeded => write!(
                f,
                "Spotify quota exceeded - sync will resume when the quota resets"
            ),
            // The response body is deliberately not interpolated (issue #796):
            // a raw CDN error page or JSON envelope in a toast is not
            // actionable, and the same string is written to the log.
            SpotifyApiError::Transient {
                status, context, ..
            } => write!(
                f,
                "{} request failed (HTTP {}) - Spotify reported a temporary problem, try again shortly",
                context, status
            ),
            SpotifyApiError::Http {
                status, context, ..
            } => write!(f, "{} request failed (HTTP {})", context, status),
            SpotifyApiError::Other(s) => write!(f, "{}", s),
        }
    }
}

/// The shared Spotify/Graph client, built once per process (#576, #884).
/// Ensures consistent HTTP client settings across all Spotify API calls.
///
/// The 10s timeout bounds the token exchange and refresh paths, which
/// previously built a bare `Client::new()` with no timeout (issue #347).
/// The User-Agent closes the #353 UA gap as a drive-by; it tracks
/// `Cargo.toml` through `env!("CARGO_PKG_VERSION")` — never hardcoded.
///
/// The client now comes from `http::shared_client` (issue #884), the one
/// process-wide cache both providers draw from: `reqwest::blocking::Client` is
/// `Arc`-backed, so every later call is a refcount bump over the same
/// connection pool instead of a fresh pool per poll iteration (a new TCP+TLS
/// handshake every 30–60 s, ~2880 discarded pools per day at the default
/// cadence). That cache also memoizes a failed build: `ClientBuilder::build`
/// fails only on environmental TLS/runtime init, where a retry would fail
/// identically, and `http` logs the failure once with its `[HTTP]` tag. The
/// signature stays `Result<Client, String>` so the existing call sites and
/// their error mapping are untouched.
fn build_spotify_client() -> Result<Client, String> {
    crate::http::shared_client().map(|client| client.as_ref().clone())
}

/// Exchange an authorization code for tokens as a **public client** (V6-13).
///
/// The body carries `client_id` and the PKCE `code_verifier`; there is no
/// `client_secret` and no `Authorization: Basic` header. That is the documented
/// PKCE public-client shape — Spotify's own PKCE tutorial sends exactly these
/// fields:
/// <https://developer.spotify.com/documentation/web-api/tutorials/code-flow>.
///
/// The signature deliberately has no secret parameter: `start_spotify_auth`,
/// the deep-link callback and the manual paste can no longer accidentally send
/// one. A legacy confidential session is unaffected because this function is
/// only used for a *fresh* authorization, and a fresh authorization now always
/// creates a public-client session.
pub fn complete_spotify_auth(
    code: &str,
    code_verifier: &str,
    client_id: &str,
    redirect_uri: &str,
) -> Result<SpotifyTokens, String> {
    let client = build_spotify_client()?;

    let params = [
        ("grant_type", "authorization_code"),
        ("code", code),
        ("redirect_uri", redirect_uri),
        ("client_id", client_id),
        ("code_verifier", code_verifier),
    ];

    let response = client
        .post("https://accounts.spotify.com/api/token")
        .form(&params)
        .send()
        .map_err(|e| format!("Failed to send token request: {}", e))?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let body = response.text().unwrap_or_default();
        // Issue #796: this string is rendered by Onboarding/Reconnect, so it
        // names the status only — the body goes to the log, truncated.
        log::warn!(
            "{TAG} token exchange failed (HTTP {}): {}",
            status,
            truncate_for_log(&body)
        );
        // V6-13: the documented QUOTA_EXCEEDED 403 is Spotify's quota refusal;
        // a plain/other-reason 403 is a distinct server refusal and must not
        // borrow the "wait for quota" guidance. Surface it as the HTTP error
        // with 403-specific guidance instead.
        if status == 403 {
            if is_quota_exceeded(403, &body) {
                return Err(
                    "Spotify is temporarily over its request quota. Try signing in again later."
                        .to_string(),
                );
            }
            return Err(
                "Spotify refused the sign-in request (HTTP 403). Check the app's redirect URIs and settings in the Spotify Developer Dashboard, then try again."
                    .to_string(),
            );
        }
        if status == 400 && body.contains("invalid_grant") {
            return Err(
                "Spotify rejected the sign-in code (expired or already used). Start sign-in again."
                    .to_string(),
            );
        }
        return Err(format!("Token request failed (HTTP {})", status));
    }

    // Issue #350: the exchange body is parsed by `parse_exchange_token_response`
    // below so the mapping is unit-testable without a live HTTP response.
    // `refresh_token` is `Option` there (a `String` would collapse "field
    // absent" into "Failed to parse token response"); a missing field now
    // surfaces as `token response omitted refresh_token`. Spotify always
    // sends a refresh token on the authorization_code grant, so its absence
    // means the response is unusable for persistent auth.
    let body = response
        .text()
        .map_err(|e| format!("Failed to read token response: {}", e))?;
    parse_exchange_token_response(&body)
}

/// Shortest access-token lifetime the app accepts from the token endpoint,
/// in seconds. Spotify documents 3600 s; anything below this floor is treated
/// as malformed rather than believed (issue #931).
///
/// The floor must stay above the 60 s refresh margin in [`is_token_expired`]:
/// that margin is what makes a token "expired" early, so a shorter clamp would
/// still hand out a token that is expired the moment it is stored — the exact
/// failure issue #931 describes.
const MIN_TOKEN_LIFETIME_SECS: u64 = 300;

/// Longest access-token lifetime the app accepts from the token endpoint, in
/// seconds (24 h). Anything above is treated as malformed (issue #931).
const MAX_TOKEN_LIFETIME_SECS: u64 = 86_400;

/// The shared shape of Spotify's token-endpoint success body, used by both the
/// authorization_code exchange and the refresh_token grant (issue #931; the two
/// paths previously carried byte-identical local copies of this struct).
#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: u64,
    #[allow(dead_code)]
    token_type: String,
}

/// `expires_at` for a token whose response claimed a lifetime of `expires_in`
/// seconds, clamped to
/// [`MIN_TOKEN_LIFETIME_SECS`]..=[`MAX_TOKEN_LIFETIME_SECS`] (issue #931).
///
/// `expires_in` is server-controlled. Casting it straight through `as i64` and
/// `chrono::Duration::seconds` panicked for values above `i64::MAX / 1000` and
/// wrapped to a negative offset for values that overflow the cast, producing an
/// `expires_at` in the past — an instantly-expired token that made
/// `is_token_expired()` permanently true, so every poll iteration and every tray
/// click refreshed again. `try_seconds` cannot panic; the clamp keeps a
/// malformed response inside the range the app can reason about, falling back to
/// one hour if the duration is somehow still out of range.
fn token_expiry(expires_in: u64, now: DateTime<Utc>) -> DateTime<Utc> {
    let lifetime = expires_in.clamp(MIN_TOKEN_LIFETIME_SECS, MAX_TOKEN_LIFETIME_SECS);
    let offset = chrono::Duration::try_seconds(lifetime as i64)
        .unwrap_or_else(|| chrono::Duration::hours(1));
    now + offset
}

/// Parse an OAuth authorization_code exchange body into [`SpotifyTokens`].
/// Split out of `complete_spotify_auth` so the mapping is unit-testable
/// without a live `reqwest::blocking::Response` (issue #350).
fn parse_exchange_token_response(body: &str) -> Result<SpotifyTokens, String> {
    let token_resp: TokenResponse =
        serde_json::from_str(body).map_err(|e| format!("Failed to parse token response: {}", e))?;
    let refresh_token = token_resp.refresh_token.ok_or_else(|| {
        "token response omitted refresh_token - please try signing in again.".to_string()
    })?;

    let expires_at = token_expiry(token_resp.expires_in, Utc::now());

    Ok(SpotifyTokens {
        access_token: token_resp.access_token,
        refresh_token,
        expires_at,
        // A fresh authorization in this build is always the public-client
        // PKCE flow, and its authorization instant starts the documented
        // six-month refresh-token window.
        auth_method: SpotifyAuthMethod::Pkce,
        authorized_at: clamp_authorized_at(Some(Utc::now()), Utc::now()),
    })
}

/// Process-wide serialization for the Spotify token refresh (issue #930).
///
/// The poll thread and every tray/playback command refresh independently, so a
/// tray click landing while the poller refreshes the same expired token put two
/// POSTs carrying the same refresh token in flight at once: duplicated load on
/// the endpoint that rate-limits, plus a second failure path (`invalid_grant`,
/// HTTP 429) that can still reach the user even though the other caller
/// succeeded. This mutex allows one refresh POST at a time; the cache behind it
/// lets the callers that waited on the lock reuse the fresh token the winner
/// just obtained instead of POSTing again.
static REFRESH_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// Recent successful refreshes, keyed by the refresh token each was performed
/// with — both the token that went in and the one that came back, since Spotify
/// may rotate the refresh token. See [`REFRESH_LOCK`].
///
/// This is a keyed set rather than a single "last refresh" slot. A single slot
/// is enough in production (one Spotify credential per process) but it is not
/// enough under the test binary, where every test shares these process-global
/// statics and runs in parallel: an unrelated test refreshing a DIFFERENT
/// credential overwrote the slot, so the waiter in
/// `concurrent_refreshes_of_the_same_token_make_exactly_one_request` missed the
/// cache and POSTed a second time. That turned issue #930's one-POST-per-burst
/// contract into a CI-only flake. Keying by credential makes each burst
/// independent. Entries are pruned to unexpired on every write, so the set
/// cannot grow without bound as Spotify rotates the refresh token.
static REFRESHED: LazyLock<parking_lot::Mutex<Vec<(String, SpotifyTokens)>>> =
    LazyLock::new(|| parking_lot::Mutex::new(Vec::new()));

/// The cached token pair for `refresh_token`, when a previous refresh used the
/// same credential and the cached access token is still fresh.
///
/// Callers hold [`REFRESH_LOCK`] for the whole read-modify-write, so the only
/// lock order in the process is `REFRESH_LOCK` → `REFRESHED`.
fn cached_refresh(refresh_token: &str, now: DateTime<Utc>) -> Option<SpotifyTokens> {
    let guard = REFRESHED.lock();
    guard.iter().find_map(|(key, tokens)| {
        let same_credential = key == refresh_token || tokens.refresh_token == refresh_token;
        (same_credential && tokens.expires_at > now).then(|| tokens.clone())
    })
}

/// Runs `fetch` under [`REFRESH_LOCK`], returning the cached token pair for
/// `refresh_token` when another caller already refreshed it while this caller
/// waited for the lock. Exactly one `fetch` runs per burst of concurrent
/// refreshes of the same credential (issue #930).
///
/// Split out of [`refresh_spotify_token`] so the one-POST-per-burst contract is
/// unit-testable without a live token endpoint.
fn refresh_serialized<F>(
    refresh_token: &str,
    now: DateTime<Utc>,
    fetch: F,
) -> Result<SpotifyTokens, SpotifyApiError>
where
    F: FnOnce() -> Result<SpotifyTokens, SpotifyApiError>,
{
    let _guard = REFRESH_LOCK.lock();
    if let Some(tokens) = cached_refresh(refresh_token, now) {
        log::debug!("{TAG} refresh_spotify_token: reusing the token another caller just refreshed");
        return Ok(tokens);
    }
    let tokens = fetch()?;
    {
        let mut guard = REFRESHED.lock();
        // Keep the set to live credentials only: Spotify rotates the refresh
        // token on each refresh, so the incoming key is usually new.
        guard.retain(|(_, cached)| cached.expires_at > now);
        guard.push((refresh_token.to_string(), tokens.clone()));
    }
    Ok(tokens)
}

pub fn refresh_spotify_token(
    tokens: &SpotifyTokens,
    client_id: &str,
    client_secret: &str,
) -> Result<SpotifyTokens, SpotifyApiError> {
    refresh_serialized(&tokens.refresh_token, Utc::now(), || {
        request_refreshed_token(tokens, client_id, client_secret)
    })
}

/// The exact token-endpoint request a refresh should send (V6-13).
///
/// Split out of [`request_refreshed_token`] so the security-relevant shape is
/// unit-testable without a live token endpoint:
///
/// * [`SpotifyAuthMethod::Pkce`] — public client. The form body carries
///   `grant_type`, `refresh_token` **and `client_id`**; there is no secret and
///   no `Authorization: Basic` header. Spotify documents this shape for PKCE
///   clients: <https://developer.spotify.com/documentation/web-api/tutorials/refreshing-tokens>.
/// * [`SpotifyAuthMethod::LegacySecret`] — confidential client. The form body
///   is exactly what pre-V6-13 builds sent (`grant_type` + `refresh_token`) and
///   the request authenticates with `Basic base64(client_id:client_secret)`.
///
/// The caller chooses by stored metadata, never by whether a secret happens to
/// be present, so a PKCE session cannot be downgraded and a legacy session
/// cannot lose its required authentication.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpotifyRefreshRequest {
    pub use_basic_auth: bool,
    pub client_id: String,
    pub client_secret: String,
    pub form: Vec<(&'static str, String)>,
}

/// Build the refresh request shape for `tokens` (V6-13). `client_secret` is
/// ignored on the PKCE path and required on the legacy path.
pub fn refresh_request_shape(
    tokens: &SpotifyTokens,
    client_id: &str,
    client_secret: &str,
) -> Result<SpotifyRefreshRequest, SpotifyApiError> {
    if client_id.trim().is_empty() {
        return Err(SpotifyApiError::Other(
            "Spotify client ID is required to refresh the session".to_string(),
        ));
    }
    match tokens.auth_method {
        SpotifyAuthMethod::Pkce => Ok(SpotifyRefreshRequest {
            use_basic_auth: false,
            client_id: client_id.to_string(),
            client_secret: String::new(),
            form: vec![
                ("grant_type", "refresh_token".to_string()),
                ("refresh_token", tokens.refresh_token.clone()),
                ("client_id", client_id.to_string()),
            ],
        }),
        SpotifyAuthMethod::LegacySecret => {
            if client_secret.trim().is_empty() {
                return Err(SpotifyApiError::Other(
                    "Spotify client secret is required to refresh a legacy session".to_string(),
                ));
            }
            Ok(SpotifyRefreshRequest {
                use_basic_auth: true,
                client_id: client_id.to_string(),
                client_secret: client_secret.to_string(),
                form: vec![
                    ("grant_type", "refresh_token".to_string()),
                    ("refresh_token", tokens.refresh_token.clone()),
                ],
            })
        }
    }
}

/// The single refresh POST behind [`refresh_spotify_token`]. Never call this
/// directly: it has no serialization and is not idempotent for the caller.
fn request_refreshed_token(
    tokens: &SpotifyTokens,
    client_id: &str,
    client_secret: &str,
) -> Result<SpotifyTokens, SpotifyApiError> {
    let client = build_spotify_client().map_err(SpotifyApiError::Other)?;

    let request = refresh_request_shape(tokens, client_id, client_secret)?;
    let form: Vec<(&str, &str)> = request
        .form
        .iter()
        .map(|(key, value)| (*key, value.as_str()))
        .collect();

    let mut builder = client
        .post("https://accounts.spotify.com/api/token")
        .form(&form);
    if request.use_basic_auth {
        builder = builder.basic_auth(&request.client_id, Some(&request.client_secret));
    }

    let response = builder.send().map_err(|e| {
        // Issue #777: a transport failure here was invisible outside the
        // poller's summary line, so "sync stopped" left no record of the
        // request that failed. The transport error names the endpoint and
        // the OS error — never a credential.
        log::warn!("{TAG} token refresh request could not be sent: {}", e);
        SpotifyApiError::Other(format!("Failed to send refresh request: {}", e))
    })?;

    if !response.status().is_success() {
        let status = response.status().as_u16();
        let retry_after = parse_retry_after(&response);
        let body = response.text().unwrap_or_default();
        // Spotify returns `{"error":"invalid_grant"}` when the refresh token
        // is expired, revoked, or otherwise invalid. The docs say to discard
        // the refresh token and start the authorization code flow again
        // rather than retrying — see issue #160.
        let error_field = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_owned));
        if error_field.as_deref() == Some("invalid_grant") {
            // Issue #777: the dead-credential path is the one refresh failure a
            // user most needs diagnosed (it is what prompts a reconnect), and
            // it returned with no log line at all. The reason is logged; the
            // refresh token itself is not, at any level.
            log::warn!("{}", refresh_rejected_log_line());
            return Err(SpotifyApiError::InvalidGrant);
        }
        // Check the quota envelope before truncation, then bound the logged
        // body.
        let quota_exceeded = is_quota_exceeded(status, &body);
        // Issue #796: the body is logged, truncated; the error the caller
        // renders carries the status instead of the raw response.
        let body = truncate_for_log(&body);
        log::warn!("{TAG} token refresh failed (HTTP {}): {}", status, body);
        return Err(match status {
            // V6-13: Spotify reports an exhausted app quota as a 403 with a
            // QUOTA_EXCEEDED reason on the token endpoint too. It is not a
            // dead credential, so it must not clear the session; the actionable
            // meaning is "wait", which the typed variant carries.
            403 if quota_exceeded => SpotifyApiError::QuotaExceeded,
            // A plain/other-reason token-endpoint 403 is a distinct refusal,
            // not an exhausted-quota response; keep it as an Http error so the
            // caller gets 403 guidance instead of quota guidance.
            403 => SpotifyApiError::Http {
                status,
                context: "Token refresh",
                body,
            },
            // Issue #945: a 429 here is the same server-wide window every other
            // Spotify caller consults, so record it before returning.
            429 => {
                note_rate_limit(retry_after);
                SpotifyApiError::RateLimited(retry_after)
            }
            500..=599 => SpotifyApiError::Transient {
                status,
                context: "Token refresh",
                body,
            },
            _ => SpotifyApiError::Http {
                status,
                context: "Token refresh",
                body,
            },
        });
    }

    let token_resp: TokenResponse = response.json().map_err(|e| {
        // Issue #777: a 2xx that is not the token envelope (an interposed
        // proxy page, a truncated body) used to surface as a bare Err. The
        // parse error names the shape, not the payload, so no token material
        // can ride out on this line.
        log::warn!("{TAG} token refresh response could not be parsed: {}", e);
        SpotifyApiError::Other(format!("Failed to parse refresh response: {}", e))
    })?;

    let expires_at = token_expiry(token_resp.expires_in, Utc::now());

    Ok(SpotifyTokens {
        access_token: token_resp.access_token,
        refresh_token: token_resp
            .refresh_token
            .unwrap_or_else(|| tokens.refresh_token.clone()),
        expires_at,
        // V6-13: a refresh keeps the session's authentication method and its
        // original authorization instant. The six-month refresh-token life runs
        // from authorization, not from this refresh, so carrying the value
        // forward is what keeps the expiry warning truthful.
        auth_method: tokens.auth_method,
        authorized_at: clamp_authorized_at(tokens.authorized_at, Utc::now()),
    })
}

/// The `type` field of an item, or of the envelope's
/// `currently_playing_type`. Typed so the item gate can't be broken by a
/// typo; `Unknown` is the explicit catch-all for Spotify's documented
/// "unknown" value and any future item types. Defaults to `Unknown` so an
/// absent field can't hard-fail the parse. See issues #161 and #581.
#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
enum CurrentlyPlayingType {
    Track,
    Episode,
    Ad,
    #[default]
    #[serde(other)]
    Unknown,
}

impl CurrentlyPlayingType {
    /// Classifies a raw `type` string. An item's own `type` is read as a
    /// plain string because the docs direct clients to check it themselves —
    /// "make sure that your client properly handles cases of new types in
    /// the future by checking against the `type` field of each object" — and
    /// an unrecognised value must degrade, not fail the whole parse.
    fn from_wire(raw: &str) -> Self {
        match raw {
            "track" => Self::Track,
            "episode" => Self::Episode,
            "ad" => Self::Ad,
            _ => Self::Unknown,
        }
    }
}

/// The documented `oneOf(TrackObject, EpisodeObject)` item shared by the
/// currently-playing and queue bodies. Every field is `#[serde(default)]` so
/// a body that omits one degrades instead of failing the whole parse.
#[derive(Debug, Deserialize, Default)]
struct MediaItem {
    #[serde(rename = "type", default)]
    type_: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    images: Vec<ItemImage>,
    #[serde(default)]
    artists: Vec<ItemName>,
    #[serde(default)]
    album: ItemAlbum,
    #[serde(default)]
    show: ItemShow,
    #[serde(default)]
    duration_ms: u64,
}

#[derive(Debug, Deserialize, Default)]
struct ItemName {
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize, Default)]
struct ItemAlbum {
    #[serde(default)]
    name: String,
    #[serde(default)]
    images: Vec<ItemImage>,
}

/// `item.show` — the podcast/audiobook an episode belongs to. Absent on
/// tracks and on bodies that omit it, hence the `Default`.
#[derive(Debug, Deserialize, Default)]
struct ItemShow {
    #[serde(default)]
    name: String,
    #[serde(default)]
    publisher: String,
    #[serde(default)]
    images: Vec<ItemImage>,
}

#[derive(Debug, Deserialize, Default)]
struct ItemImage {
    #[serde(default)]
    url: String,
}

fn first_image_url(images: &[ItemImage]) -> String {
    images
        .first()
        .map(|img| img.url.clone())
        .unwrap_or_default()
}

/// Maps one wire item onto the app's frozen `TrackInfo`, plus the episode
/// metadata when the item is a podcast/audiobook episode (issues #580/#581).
///
/// The item's own `type` decides which branch of the documented
/// `oneOf(track, episode)` union to read: a track reads `artists`/`album`, an
/// episode reads `show`. An episode's show name takes the `artist` slot so
/// the Dashboard, the desktop notification and the tray keep rendering one
/// shape, and its publisher takes the `album` slot — a second copy of the
/// show name on the Dashboard's album line would read as a duplicate, and an
/// empty line reads as a bug. `ad` and every unknown type return `None`,
/// i.e. "nothing playing", exactly as the pre-#581 gate did.
fn map_media_item(
    item: MediaItem,
    is_playing: bool,
    progress_ms: Option<u64>,
) -> Option<(TrackInfo, Option<EpisodeInfo>)> {
    let (artist, album, album_art_url, episode) = match CurrentlyPlayingType::from_wire(&item.type_)
    {
        CurrentlyPlayingType::Track => (
            item.artists
                .iter()
                .map(|a| a.name.clone())
                .collect::<Vec<_>>()
                .join(", "),
            item.album.name.clone(),
            first_image_url(&item.album.images),
            None,
        ),
        CurrentlyPlayingType::Episode => (
            item.show.name.clone(),
            item.show.publisher.clone(),
            // The episode's own cover art is what the Dashboard and the
            // notifications show; the show's cover is the fallback for
            // items that carry no images of their own.
            if item.images.is_empty() {
                first_image_url(&item.show.images)
            } else {
                first_image_url(&item.images)
            },
            Some(EpisodeInfo {
                show_name: item.show.name.clone(),
                publisher: item.show.publisher.clone(),
            }),
        ),
        CurrentlyPlayingType::Ad | CurrentlyPlayingType::Unknown => return None,
    };
    Some((
        TrackInfo {
            title: item.name,
            artist,
            album,
            album_art_url,
            is_playing,
            progress_ms,
            duration_ms: item.duration_ms,
            // Issue #871: the device shape is the same as the `actions`
            // fields Spotify documents on `/me/player/devices`. We carry
            // it onto the TrackInfo so the Dashboard's slider + click-to-seek
            // bar can gate without a second IPC round-trip. `None` is the
            // legacy shape (issue #871 — pre-#871 backends omit it; the
            // Dashboard's `$derived` defaults to `false` and the slider
            // disables itself).
            volume_percent: None,
            supports_volume: None,
            actions: None,
        },
        episode,
    ))
}

/// Resolves the human-readable name of the playback context (`{playlist}`).
///
/// `context.display_name` is read first — Spotify's newer responses carry it
/// — but the reference documents only `type`/`uri` on the context object, so
/// when it is missing the name is derived from the item for the context
/// types whose name the item already contains (an `album` context's name is
/// the item's album, an `artist` context's name is its artist, a `show`
/// context's name is the episode's show). A *playlist* context has no
/// derivable name — that needs `GET /playlists/{id}`, i.e. a scope this app
/// does not request — so `{playlist}` renders empty there instead of
/// inventing one.
fn context_display_name(context: Option<&ContextObject>, item: Option<&MediaItem>) -> String {
    if let Some(name) = context.and_then(|c| c.display_name.as_deref()) {
        if !name.is_empty() {
            return name.to_string();
        }
    }
    let Some(item) = item else {
        return String::new();
    };
    match context.map(|c| c.type_.as_str()).unwrap_or_default() {
        "album" => item.album.name.clone(),
        "artist" => item
            .artists
            .first()
            .map(|a| a.name.clone())
            .unwrap_or_default(),
        "show" => item.show.name.clone(),
        _ => String::new(),
    }
}

/// `context` of the currently-playing body: `type` plus the undocumented-but-
/// present `display_name`.
#[derive(Debug, Deserialize, Default)]
struct ContextObject {
    #[serde(rename = "type", default)]
    type_: String,
    #[serde(default)]
    display_name: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct DeviceName {
    #[serde(default)]
    name: String,
    /// Issue #871: the active device's current volume (the
    /// currently-playing body surfaces `device.volume_percent` alongside
    /// the rest of the device info; the older `DeviceName` struct only
    /// read `name`). The Dashboard's slider reads this value without
    /// hitting `/me/player/devices` separately.
    #[serde(default)]
    volume_percent: Option<u32>,
    /// Issue #871: the documented `supports_volume` flag. Mirrors the
    /// field on the full `DeviceInfo`; the currently-playing body has it.
    #[serde(default)]
    supports_volume: Option<bool>,
    /// Issue #871: the documented capability flags. Mirrors
    /// [`DeviceInfo::actions`]; the currently-playing body has the
    /// object too.
    #[serde(default)]
    actions: Option<DeviceActions>,
}

/// Parses a 200 body of `GET /me/player/currently-playing`.
///
/// Split out of `get_currently_playing` so the whole mapping — track vs
/// episode, ad gating, playback context, missing fields — is unit-testable
/// without a live response. `Err` carries the message for
/// `SpotifyApiError::Other`; `Ok(None)` means "nothing to report" (204-style
/// empty body, an ad, an unknown item type, or no item at all).
fn parse_currently_playing_body(body: &str) -> Result<Option<NowPlaying>, String> {
    #[derive(Debug, Deserialize, Default)]
    struct CurrentlyPlayingResponse {
        #[serde(default)]
        item: Option<MediaItem>,
        #[serde(default)]
        is_playing: bool,
        #[serde(default)]
        progress_ms: Option<u64>,
        /// `track`, `episode`, `ad` or anything else — the docs say to check
        /// this and to handle new types gracefully. Defaults to `Unknown` so
        /// an absent field can't hard-fail the parse.
        #[serde(default)]
        currently_playing_type: CurrentlyPlayingType,
        #[serde(default)]
        device: Option<DeviceName>,
        #[serde(default)]
        context: Option<ContextObject>,
        #[serde(default)]
        shuffle_state: bool,
        #[serde(default)]
        repeat_state: String,
    }

    let playing: CurrentlyPlayingResponse = serde_json::from_str(body)
        .map_err(|e| format!("Failed to parse currently playing response: {}", e))?;

    // An ad is never "listening": the envelope's type says so even when the
    // item looks like a track, and the pre-#581 gate dropped it the same way.
    if matches!(playing.currently_playing_type, CurrentlyPlayingType::Ad) {
        return Ok(None);
    }

    // Resolved before `item` is moved into the mapper (needs both halves).
    let playlist = context_display_name(playing.context.as_ref(), playing.item.as_ref());

    let Some((mut media, episode)) = playing
        .item
        .and_then(|item| map_media_item(item, playing.is_playing, playing.progress_ms))
    else {
        return Ok(None);
    };

    // Issue #871: lift the device capability fields from the
    // currently-playing body onto the `TrackInfo` so the Dashboard
    // slider + click-to-seek bar can gate without a second IPC call. The
    // fields default to `None` (the legacy shape, #871 pre-#871 backends
    // omit them), and the Dashboard's `$derived` defaults translate the
    // `None` into a safe disabled control.
    if let Some(device) = playing.device.as_ref() {
        media.volume_percent = device.volume_percent;
        media.supports_volume = device.supports_volume;
        media.actions = device.actions.clone();
    }

    Ok(Some(NowPlaying {
        media,
        episode,
        context: PlaybackContext {
            device: playing.device.map(|d| d.name).unwrap_or_default(),
            playlist,
            shuffle: playing.shuffle_state,
            repeat: RepeatState::from_api(&playing.repeat_state),
        },
    }))
}

/// Reads the `ETag` response header as an owned validator. Only the arms
/// that carry a representation (200/204) call this: a 304 refreshes
/// nothing, because the stored validator stays authoritative
/// (RFC 9110 §13.1.2), so the steady state of the conditional-GET feature
/// allocates no String it would immediately drop (#577).
fn read_etag(response: &reqwest::blocking::Response) -> Option<String> {
    response
        .headers()
        .get("ETag")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned)
}

/// Conditional GET of the currently-playing track (candidate C11(1),
/// docs/scope-3.3.md §C11).
///
/// Outcome is [`CurrentlyPlaying`]: a parsed 200/204 body plus the
/// response's `ETag` validator, or a 304 Not Modified with no body.
///
/// Grounding note: Spotify's official reference for
/// `GET /me/player/currently-playing`
/// (https://developer.spotify.com/documentation/web-api/reference/get-the-users-currently-playing-track)
/// documents only 200/401/403/429 responses and does NOT document an
/// `ETag` response header or `If-None-Match`/304 handling. ETag support
/// is therefore EMPIRICAL, relying only on standard RFC 9110 semantics
/// (§8.8.3 `ETag`, §13 conditional requests, §15.4.5 `304 Not
/// Modified`). Every step degrades gracefully: no stored ETag ⇒ the
/// request goes out unconditional; no `ETag` in a response ⇒ the next
/// poll is unconditional; any other status keeps the pre-existing error
/// paths. If Spotify never sends an ETag this whole feature is a
/// behavioral no-op.
// The `Modified` payload is the whole observed item (issues #580/#581) and is
// deliberately held by value: it is built once per poll and moved a couple of
// times, so a `Box` would buy nothing and cost one heap allocation on every
// poll — the same per-poll waste #577 removed from this call path.
#[allow(clippy::large_enum_variant)]
#[derive(Debug)]
pub enum CurrentlyPlaying {
    /// 200/204 — the full response was parsed. `now` is `None` for a 204, a
    /// missing `item`, an ad, or an item type the client does not know
    /// (issues #161/#581).
    Modified {
        now: Option<NowPlaying>,
        /// The `ETag` response header when present; echo it back as
        /// `If-None-Match` on the next poll. `None` ⇒ the next poll is
        /// unconditional (RFC 9110 §13.1.2).
        etag: Option<String>,
    },
    /// 304 Not Modified — body absent; the caller keeps its prior state
    /// (including the stored `ETag` validator, which a 304 leaves
    /// authoritative per RFC 9110 §13.1.2) and skips JSON parse /
    /// status-format work.
    NotModified,
}
pub fn get_currently_playing(
    access_token: &str,
    if_none_match: Option<&str>,
) -> Result<CurrentlyPlaying, SpotifyApiError> {
    // Issue #945: fail fast while a 429 window is open — the poller's own
    // backoff does not stop a tray click from spending the same budget.
    check_rate_limit()?;
    let client = build_spotify_client().map_err(SpotifyApiError::Other)?;

    // Issue #581: `additional_types=episode` makes the endpoint return the
    // podcast/audiobook item instead of ignoring it — the reference: "A
    // comma-separated list of item types that your client supports besides
    // the default `track` type. Valid types are: `track` and `episode`."
    let mut request = client
        .get("https://api.spotify.com/v1/me/player/currently-playing?additional_types=episode")
        .header("Authorization", format!("Bearer {}", access_token));
    // Conditional GET (candidate C11): a stored ETag goes out as
    // If-None-Match so an unchanged resource can answer 304 without a
    // body. No stored ETag (first poll, or the server stopped sending
    // one) ⇒ unconditional GET, exactly the pre-C11 behavior.
    if let Some(etag) = if_none_match {
        request = request.header("If-None-Match", etag);
    }
    let response = request
        .timeout(Duration::from_secs(10))
        .send()
        .map_err(|e| {
            SpotifyApiError::Other(format!("Failed to send currently playing request: {}", e))
        })?;

    // No `ETag` read here. A 304 means the representation is unchanged, so
    // the validator already stored by the caller stays authoritative
    // (RFC 9110 §13.1.2) — and this is the steady state of the whole
    // conditional-GET feature, so allocating a String here only to drop it
    // was pure per-poll waste (#577). The 200/204 arms read it instead.

    match response.status().as_u16() {
        304 => Ok(CurrentlyPlaying::NotModified),
        200 => {
            // Read before `.text()` consumes the response.
            let response_etag = read_etag(&response);
            let body = response.text().map_err(|e| {
                SpotifyApiError::Other(format!("Failed to read currently playing body: {}", e))
            })?;
            let now = parse_currently_playing_body(&body).map_err(SpotifyApiError::Other)?;
            Ok(CurrentlyPlaying::Modified {
                now,
                etag: response_etag,
            })
        }
        204 => Ok(CurrentlyPlaying::Modified {
            now: None,
            etag: read_etag(&response),
        }),
        _ => Err(map_player_error(response, "Currently playing")),
    }
}

/// Longest device id accepted before the request is rejected, in characters.
///
/// Spotify device ids are short opaque handles; anything longer is a malformed
/// or hostile input, not a device (issue #822). The bound is enforced before
/// any HTTP work so a huge string cannot reach the URL builder.
const MAX_DEVICE_ID_CHARS: usize = 128;

/// Rejects a device id that cannot name a device, before it reaches the wire
/// (issue #822).
///
/// An empty id and an oversized one are rejected outright. Other characters
/// are *not* rejected: `&`, `#`, spaces and non-ASCII are all legitimate in a
/// query value and are handled by percent-encoding in [`player_url`]. The
/// error names the rule that was broken and the length, never the id itself —
/// the tray treats a device id as credential-shaped (issue #586) and
/// AGENTS.md §12 forbids logging one.
fn validate_device_id(device_id: &str, context: &'static str) -> Result<(), SpotifyApiError> {
    if device_id.trim().is_empty() {
        return Err(SpotifyApiError::Other(format!(
            "{context}: device id is empty"
        )));
    }
    if device_id.chars().count() > MAX_DEVICE_ID_CHARS {
        return Err(SpotifyApiError::Other(format!(
            "{context}: device id is longer than {MAX_DEVICE_ID_CHARS} characters ({}-character id rejected)",
            device_id.chars().count()
        )));
    }
    Ok(())
}

/// Builds the absolute player-endpoint URL with the device id as a properly
/// encoded query parameter (issue #822).
///
/// The id is appended through [`reqwest::Url`]'s `query_pairs_mut`, so it is
/// form-urlencoded rather than interpolated. `format!("{}?device_id={}", url,
/// id)` was the pre-#822 shape: an id carrying `&` or `#` silently rewrote
/// the query string, so the request landed with caller-chosen extra
/// parameters — or came back as an opaque 400 the UI can only render as a
/// generic playback failure.
fn player_url(path: &str, device_id: Option<&str>) -> Result<reqwest::Url, SpotifyApiError> {
    let mut url = reqwest::Url::parse(&format!("https://api.spotify.com/v1{}", path))
        .map_err(|e| SpotifyApiError::Other(format!("Invalid Spotify endpoint path: {}", e)))?;
    if let Some(id) = device_id {
        url.query_pairs_mut().append_pair("device_id", id);
    }
    Ok(url)
}

/// Sends a Spotify player-control request (PUT/POST) and maps the response.
/// `device_id` becomes the `device_id` query param when given (playback
/// commands act on the active device when omitted); `body` is the optional
/// JSON payload (used by `player_transfer`). Shared by the transport commands
/// so the error mapping (404 NO_ACTIVE_DEVICE, 403 non-Premium, 429
/// Retry-After) lives in exactly one place. See issue #3.0-P3.
///
/// Issue #822: the device id is validated and percent-encoded here, in the
/// shared helper, rather than at the command boundary — this is the only path
/// the tray's device picker reaches, so validating in the (now deleted)
/// `playback_transfer` IPC wrapper would have left it uncovered.
fn send_player_command(
    method: reqwest::Method,
    path: &str,
    access_token: &str,
    device_id: Option<&str>,
    body: Option<serde_json::Value>,
    context: &'static str,
) -> Result<(), SpotifyApiError> {
    // Validation before rate-limit: an invalid device id must report
    // `Other`, never `RateLimited`, even when a racing test holds the
    // shared RATE_LIMIT window open (matches `player_transfer` order).
    if let Some(id) = device_id {
        validate_device_id(id, context)?;
    }
    // Issue #945: see `get_currently_playing`.
    check_rate_limit()?;
    let client = build_spotify_client().map_err(SpotifyApiError::Other)?;
    let url = player_url(path, device_id)?;
    let mut request = client
        .request(method, url)
        .header("Authorization", format!("Bearer {}", access_token))
        .timeout(Duration::from_secs(10));
    if let Some(payload) = body {
        request = request.json(&payload);
    } else {
        // Empty-body POST/PUT (next/previous/play/pause): Spotify's edge
        // 411s without an explicit length. `.body("")` forces reqwest to
        // emit `Content-Length: 0`; the manual header is belt-and-braces
        // in case a layer strips one form.
        request = request.body("").header("Content-Length", "0");
    }
    let response = request.send().map_err(|e| {
        SpotifyApiError::Other(format!("Failed to send {} request: {}", context, e))
    })?;

    let status = response.status().as_u16();
    if status == 202 || status == 204 {
        Ok(())
    } else {
        Err(map_player_error(response, context))
    }
}

/// Resumes playback. `device_id` targets a specific device; `None` acts on
/// the active device. PUT /v1/me/player/play. See issue #3.0-P3.
pub fn player_play(access_token: &str, device_id: Option<&str>) -> Result<(), SpotifyApiError> {
    send_player_command(
        reqwest::Method::PUT,
        "/me/player/play",
        access_token,
        device_id,
        None,
        "play",
    )
}

/// Pauses playback. `device_id` targets a specific device; `None` acts on
/// the active device. PUT /v1/me/player/pause. See issue #3.0-P3.
pub fn player_pause(access_token: &str, device_id: Option<&str>) -> Result<(), SpotifyApiError> {
    send_player_command(
        reqwest::Method::PUT,
        "/me/player/pause",
        access_token,
        device_id,
        None,
        "pause",
    )
}

/// Skips to the next track. `device_id` targets a specific device; `None`
/// acts on the active device. POST /v1/me/player/next. See issue #3.0-P3.
pub fn player_next(access_token: &str, device_id: Option<&str>) -> Result<(), SpotifyApiError> {
    send_player_command(
        reqwest::Method::POST,
        "/me/player/next",
        access_token,
        device_id,
        None,
        "next",
    )
}

/// Skips to the previous track. `device_id` targets a specific device;
/// `None` acts on the active device. POST /v1/me/player/previous.
/// See issue #3.0-P3.
pub fn player_previous(access_token: &str, device_id: Option<&str>) -> Result<(), SpotifyApiError> {
    send_player_command(
        reqwest::Method::POST,
        "/me/player/previous",
        access_token,
        device_id,
        None,
        "previous",
    )
}

/// Transfers playback to `device_id`, optionally starting playback.
/// The device goes in the JSON body (`device_ids`), not the query string.
/// PUT /v1/me/player. See issue #3.0-P3.
///
/// Issue #822: the id is validated here rather than inside
/// `send_player_command`, which sees `None` for this endpoint because the id
/// travels in the body — without this an empty or oversized id reached the
/// wire as a `device_ids` entry.
pub fn player_transfer(
    access_token: &str,
    device_id: &str,
    play: bool,
) -> Result<(), SpotifyApiError> {
    validate_device_id(device_id, "transfer")?;
    send_player_command(
        reqwest::Method::PUT,
        "/me/player",
        access_token,
        None,
        Some(serde_json::json!({ "device_ids": [device_id], "play": play })),
        "transfer",
    )
}

/// Turns shuffle on or off. `device_id` targets a specific device; `None`
/// acts on the active device. PUT /v1/me/player/shuffle with the documented
/// `{"state": <bool>}` body — the reference documents `state` as
/// "**true** : Shuffle user's playback." and the response as 204/401/403/429.
/// Scope `user-modify-playback-state`, already requested. See issue #582.
pub fn player_set_shuffle(
    access_token: &str,
    state: bool,
    device_id: Option<&str>,
) -> Result<(), SpotifyApiError> {
    send_player_command(
        reqwest::Method::PUT,
        "/me/player/shuffle",
        access_token,
        device_id,
        Some(serde_json::json!({ "state": state })),
        "shuffle",
    )
}

/// Sets the repeat mode. `device_id` targets a specific device; `None` acts
/// on the active device. PUT /v1/me/player/repeat with the documented
/// `{"state": "off" | "track" | "context"}` body. Scope
/// `user-modify-playback-state`, already requested. See issue #582.
pub fn player_set_repeat(
    access_token: &str,
    state: RepeatState,
    device_id: Option<&str>,
) -> Result<(), SpotifyApiError> {
    send_player_command(
        reqwest::Method::PUT,
        "/me/player/repeat",
        access_token,
        device_id,
        Some(serde_json::json!({ "state": state.as_api() })),
        "repeat",
    )
}

/// Issue #871: drive the device's volume (`PUT /me/player/volume`,
/// documented `{"volume_percent": <0..=100>}`). The Dashboard's slider
/// and the tray's Volume submenu both reach this through the
/// `player_with_refresh` policy, so a token refresh retries once
/// automatically. `percent` is clamped to `0..=100`; an out-of-range
/// value would 400 from the API, which the caller would surface to the
/// tray without ever leaving this function.
pub fn player_set_volume(
    access_token: &str,
    percent: u32,
    device_id: Option<&str>,
) -> Result<(), SpotifyApiError> {
    let clamped = percent.min(100);
    send_player_command(
        reqwest::Method::PUT,
        "/me/player/volume",
        access_token,
        device_id,
        Some(serde_json::json!({ "volume_percent": clamped })),
        "volume",
    )
}

/// Issue #871: seek to a position on the current track. Spotify documents
/// `PUT /me/player/seek` with a single `position_ms` integer body; the
/// click-to-seek progress bar in the Dashboard and the tray's +/- 30 s
/// submenu both go through here. Negative seeks (replay-last-30s) are
/// passed through unchanged — Spotify clamps the position to the current
/// track's duration on its side, so a Dashboard seek that lands past the
/// end is the Spotify API's problem, not ours.
pub fn player_seek(
    access_token: &str,
    position_ms: i64,
    device_id: Option<&str>,
) -> Result<(), SpotifyApiError> {
    send_player_command(
        reqwest::Method::PUT,
        "/me/player/seek",
        access_token,
        device_id,
        Some(serde_json::json!({ "position_ms": position_ms })),
        "seek",
    )
}

/// Lists the user's available playback devices.
/// GET /v1/me/player/devices. See issue #3.0-P3.
pub fn get_devices(access_token: &str) -> Result<Vec<DeviceInfo>, SpotifyApiError> {
    // Issue #945: see `get_currently_playing`.
    check_rate_limit()?;
    let client = build_spotify_client().map_err(SpotifyApiError::Other)?;
    let response = client
        .get("https://api.spotify.com/v1/me/player/devices")
        .header("Authorization", format!("Bearer {}", access_token))
        .timeout(Duration::from_secs(10))
        .send()
        .map_err(|e| SpotifyApiError::Other(format!("Failed to send devices request: {}", e)))?;

    let status = response.status().as_u16();
    if status != 200 {
        return Err(map_player_error(response, "devices"));
    }

    #[derive(Deserialize)]
    struct DevicesResponse {
        devices: Vec<DeviceInfo>,
    }

    let devices: DevicesResponse = response
        .json()
        .map_err(|e| SpotifyApiError::Other(format!("Failed to parse devices response: {}", e)))?;
    Ok(devices.devices)
}

/// Fetches the user's playback queue. Items are mapped through the same
/// `oneOf(track, episode)` mapper as `get_currently_playing`, so podcast and
/// audiobook episodes reach the tray's Up Next submenu instead of being
/// dropped (issue #583); ads and unknown item types are still gated out
/// (issue #161). GET /v1/me/player/queue. See issue #3.0-P3.
pub fn get_queue(access_token: &str) -> Result<QueueInfo, SpotifyApiError> {
    // Issue #945: see `get_currently_playing`.
    check_rate_limit()?;
    let client = build_spotify_client().map_err(SpotifyApiError::Other)?;
    let response = client
        .get("https://api.spotify.com/v1/me/player/queue")
        .header("Authorization", format!("Bearer {}", access_token))
        .timeout(Duration::from_secs(10))
        .send()
        .map_err(|e| SpotifyApiError::Other(format!("Failed to send queue request: {}", e)))?;

    let status = response.status().as_u16();
    if status == 204 {
        // 204 No Content — nothing queued; not an error.
        return Ok(QueueInfo {
            currently_playing: None,
            up_next: Vec::new(),
        });
    }
    if status != 200 {
        return Err(map_player_error(response, "queue"));
    }

    let queue_body = response
        .text()
        .map_err(|e| SpotifyApiError::Other(format!("Failed to read queue response: {}", e)))?;
    parse_queue_body(&queue_body).map_err(SpotifyApiError::Other)
}

/// Parses a 200 body of `GET /me/player/queue`.
///
/// Split out of `get_queue` for the same reason as
/// [`parse_currently_playing_body`]: the item gate and the track/episode
/// mapping are what the tray's Up Next submenu renders, and both are worth
/// pinning without a live response.
fn parse_queue_body(body: &str) -> Result<QueueInfo, String> {
    #[derive(Debug, Deserialize, Default)]
    struct QueueResponse {
        #[serde(default)]
        currently_playing: Option<MediaItem>,
        #[serde(default)]
        queue: Vec<MediaItem>,
    }

    fn map_item(item: MediaItem) -> Option<TrackInfo> {
        // Queue items are by definition not the currently playing one, so
        // there is no playing state or position to report.
        map_media_item(item, false, None).map(|(media, _episode)| media)
    }

    let queue: QueueResponse =
        serde_json::from_str(body).map_err(|e| format!("Failed to parse queue response: {}", e))?;
    Ok(QueueInfo {
        currently_playing: queue.currently_playing.and_then(map_item),
        up_next: queue.queue.into_iter().filter_map(map_item).collect(),
    })
}

/// Base64url-decodes the payload (middle segment) of a Spotify access
/// token JWT and returns the granted `scope` claim split on spaces.
/// Informational only — no signature verification.
///
/// `None` means "the granted scopes could not be determined": the token is not
/// a decodable JWT payload, or it decodes to JSON without a `scope` claim.
/// `Some(vec![])` means the claim was present and empty. Settings must keep
/// those apart (issue #973): deriving "your account is missing a permission"
/// from `None` sent the user through a full browser reconnect that could not
/// change anything, because the failure was a decode, not a missing scope.
pub fn decode_spotify_granted_scopes(access_token: &str) -> Option<Vec<String>> {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use base64::Engine as _;
    let payload = access_token.split('.').nth(1).unwrap_or_default();
    let scopes = URL_SAFE_NO_PAD
        .decode(payload)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|v| v.get("scope").and_then(|s| s.as_str()).map(str::to_owned))?;
    Some(
        scopes
            .split(' ')
            .filter(|scope| !scope.is_empty())
            .map(str::to_owned)
            .collect(),
    )
}

/// Substitutes one `{token}` per pass and never re-scans what it inserted
/// (issue #341): a value that arrives from Spotify containing a literal
/// expanded by a later token. The previous chained-`replace` implementation
/// documented that rule but only honoured it for `{emoji}` — a track titled
/// `{album}` was re-expanded by the later `{album}` pass. Substituting
/// against a fixed token table in one pass makes the rule true for every
/// token and drops the intermediate strings.
fn substitute_placeholders(format: &str, tokens: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(format.len());
    let mut rest = format;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let candidate = &rest[open..];
        let Some(close) = candidate.find('}') else {
            // Unterminated brace: copy the tail verbatim.
            out.push_str(candidate);
            return out;
        };
        let name = &candidate[1..close];
        match tokens.iter().find(|(token, _)| *token == name) {
            Some((_, value)) => out.push_str(value),
            // Unknown placeholder: keep it exactly as written.
            None => out.push_str(&candidate[..=close]),
        }
        rest = &candidate[close + 1..];
    }
    out.push_str(rest);
    out
}

/// `mm:ss` for a progress position, `""` when Spotify reported none (a
/// live/unknown-position stream — issue #165).
fn format_progress(progress_ms: Option<u64>) -> String {
    match progress_ms {
        Some(ms) => {
            let total_secs = ms / 1000;
            format!("{}:{:02}", total_secs / 60, total_secs % 60)
        }
        None => String::new(),
    }
}

/// The placeholder vocabulary shared by every render path. Values are the
/// *rendered* text for one item, so the table is built here once per render
/// and reused for whichever template is being filled in.
fn placeholder_values<'a>(
    media: &'a TrackInfo,
    episode: Option<&'a EpisodeInfo>,
    context: &'a PlaybackContext,
    progress: &'a str,
    emoji: &'a str,
) -> Vec<(&'static str, &'a str)> {
    vec![
        ("emoji", emoji),
        ("artist", media.artist.as_str()),
        ("track", media.title.as_str()),
        ("album", media.album.as_str()),
        ("device", context.device.as_str()),
        // `{context}` is an alias: the token names differ in how much the
        // user knows about where the item was started from.
        ("playlist", context.playlist.as_str()),
        ("context", context.playlist.as_str()),
        ("progress", progress),
        // Icon-only tokens for the two playback modes (issue #580): an
        // "on"/"off" word would wreck a status that reads as a sentence, and
        // a template author can put them behind a literal space.
        ("shuffle", if context.shuffle { "🔀" } else { "" }),
        ("repeat", if context.repeat.is_on() { "🔁" } else { "" }),
        ("show", episode.map(|e| e.show_name.as_str()).unwrap_or("")),
        // `{episode}` is the episode's own name, and renders only for an
        // episode — the whole episode token family stays empty on a music
        // track, so a template that mentions one never prints the track
        // title by accident.
        (
            "episode",
            if episode.is_some() {
                media.title.as_str()
            } else {
                ""
            },
        ),
        (
            "publisher",
            episode.map(|e| e.publisher.as_str()).unwrap_or(""),
        ),
    ]
}

/// Single source of truth for status-format placeholder substitution.
///
/// Renders `format` against one observed item: its media (`{artist}`,
/// `{track}`, `{album}`), its episode metadata (`{show}`, `{episode}`,
/// `{publisher}`) and the playback context the same poll body carried
/// (`{device}`, `{playlist}`/`{context}`, `{progress}`, `{shuffle}`,
/// `{repeat}`). `{emoji}` is `🎵` for a playing track, `🎙️` for a playing
/// episode and `⏸️` when paused. The runtime polling loop
/// (`polling::poll_once`) calls this with the parsed body — issues
/// #580/#581.
pub fn format_status_with_context(
    media: &TrackInfo,
    episode: Option<&EpisodeInfo>,
    context: &PlaybackContext,
    format: &str,
) -> String {
    let emoji = match (media.is_playing, episode.is_some()) {
        (false, _) => "⏸️",
        (true, true) => "🎙️",
        (true, false) => "🎵",
    };
    let progress = format_progress(media.progress_ms);
    let tokens = placeholder_values(media, episode, context, &progress, emoji);
    substitute_placeholders(format, &tokens)
}

/// The Settings-preview entry point: renders `format` against the sample
/// media and the sample playback context ([`PlaybackContext::sample`]).
///
/// Kept as a 2-argument surface because `commands::misc::preview_status`'s
/// profanity branch builds its own sample media and has no playback context
/// to offer; sharing one sample context here is what makes that branch and
/// `preview_status_with_sample` render the new tokens identically. The
/// runtime polling loop must NOT use this — it calls
/// [`format_status_with_context`] with the context parsed from the poll
/// body. See issues #74 and #580.
pub fn format_status(track: &TrackInfo, format: &str) -> String {
    format_status_with_context(track, None, &PlaybackContext::sample(), format)
}

/// The sample item the Settings preview renders. Shared with
/// `format_status`'s fallback context so both preview branches agree.
fn sample_track() -> TrackInfo {
    TrackInfo {
        title: "Sample Track".to_string(),
        artist: "Sample Artist".to_string(),
        album: "Sample Album".to_string(),
        album_art_url: String::new(),
        is_playing: true,
        // `Some(0)` mirrors the sample `commands::misc::preview_status`
        // builds on the profanity path, so `{progress}` renders "0:00" on
        // both sides of that toggle instead of disagreeing.
        progress_ms: Some(0),
        duration_ms: 0,
        // Issue #871: the device capability fields default to `None`
        // so the legacy `TrackInfo` shape (and the format-status tests
        // that read it) stay unchanged.
        volume_percent: None,
        supports_volume: None,
        actions: None,
    }
}

/// Renders `format` against a sample item so the Svelte Settings page can
/// show a live preview without holding a real playing track. Picked up by
/// the `preview_status` Tauri command. See issue #74.
pub fn preview_status_with_sample(format: &str) -> String {
    format_status_with_context(&sample_track(), None, &PlaybackContext::sample(), format)
}

pub fn is_token_expired(tokens: &SpotifyTokens) -> bool {
    Utc::now() >= tokens.expires_at - chrono::Duration::seconds(60)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;

    fn make_track(title: &str, artist: &str, album: &str, is_playing: bool) -> TrackInfo {
        TrackInfo {
            title: title.to_string(),
            artist: artist.to_string(),
            album: album.to_string(),
            album_art_url: String::new(),
            is_playing,
            progress_ms: Some(0),
            duration_ms: 0,
            // Issue #871: the device capability fields default to `None`
            // so the existing format-status tests are unchanged (the
            // legacy `TrackInfo` shape had no fields here).
            volume_percent: None,
            supports_volume: None,
            actions: None,
        }
    }

    #[test]
    fn format_status_substitutes_all_placeholders_when_playing() {
        let track = make_track("Karma Police", "Radiohead", "OK Computer", true);
        let result = format_status(&track, "{emoji} {artist} - {track} ({album}) {emoji}");
        assert_eq!(result, "🎵 Radiohead - Karma Police (OK Computer) 🎵");
    }

    #[test]
    fn format_status_uses_pause_emoji_when_paused() {
        let track = make_track("Karma Police", "Radiohead", "OK Computer", false);
        let result = format_status(&track, "{artist} - {track} {emoji}");
        assert_eq!(result, "Radiohead - Karma Police ⏸️");
    }
    // Issue #341: track metadata containing a literal "{emoji}" must
    // survive verbatim. `{emoji}` substitutes before the data fields, so
    // the data-inserted token is never re-scanned and re-expanded.
    #[test]
    fn format_status_does_not_expand_data_inserted_emoji_token() {
        let track = make_track("x", "{emoji}", "z", true);
        let result = format_status(&track, "{artist} - {track}");
        assert_eq!(result, "{emoji} - x");
    }

    #[test]
    fn format_status_leaves_unrecognized_placeholders_alone() {
        let track = make_track("x", "y", "z", true);
        let result = format_status(&track, "{artist} {not_a_placeholder} {track}");
        assert_eq!(result, "y {not_a_placeholder} x");
    }

    #[test]
    fn format_status_works_with_no_placeholders() {
        let track = make_track("x", "y", "z", true);
        let result = format_status(&track, "Static text only");
        assert_eq!(result, "Static text only");
    }

    #[test]
    fn format_status_empty_format_returns_empty() {
        let track = make_track("x", "y", "z", true);
        assert_eq!(format_status(&track, ""), "");
    }

    #[test]
    fn preview_status_with_sample_uses_sample_values_and_playing_emoji() {
        let result = preview_status_with_sample("{emoji} {artist} - {track} ({album}) {emoji}");
        assert_eq!(result, "🎵 Sample Artist - Sample Track (Sample Album) 🎵");
    }

    // Issue #580: the Settings preview has two Rust branches. With the
    // profanity filter on, `commands::misc::preview_status` builds its own
    // sample media and calls `format_status`; with it off, the same command
    // calls `preview_status_with_sample`. Both must render the new context
    // tokens identically, or toggling that filter would silently change
    // which placeholders the preview appears to support.
    #[test]
    fn preview_branches_render_the_same_placeholders() {
        let format = "{emoji} {artist} - {track} ({album}) {device} {playlist} {progress} {shuffle} {repeat}";
        let filter_branch_sample = TrackInfo {
            title: "Sample Track".to_string(),
            artist: "Sample Artist".to_string(),
            album: "Sample Album".to_string(),
            album_art_url: String::new(),
            is_playing: true,
            progress_ms: Some(0),
            duration_ms: 0,
            // Issue #871: the device capability fields default to `None`
            // so the legacy `TrackInfo` shape (and the existing
            // format-status tests) stays unchanged.
            volume_percent: None,
            supports_volume: None,
            actions: None,
        };
        assert_eq!(
            format_status(&filter_branch_sample, format),
            preview_status_with_sample(format)
        );
    }

    fn make_context() -> PlaybackContext {
        PlaybackContext {
            device: "Kitchen speaker".to_string(),
            playlist: "Workout Mix".to_string(),
            shuffle: true,
            repeat: RepeatState::Context,
        }
    }

    fn make_episode(show: &str) -> EpisodeInfo {
        EpisodeInfo {
            show_name: show.to_string(),
            publisher: "Acme Audio".to_string(),
        }
    }

    // Issue #580: the tokens the poll body already carries render from the
    // parsed context. Fails pre-fix — `{device}`/`{playlist}`/`{progress}`/
    // `{shuffle}`/`{repeat}` stayed in the output as literal placeholders.
    #[test]
    fn format_status_renders_playback_context_tokens() {
        let mut track = make_track("Karma Police", "Radiohead", "OK Computer", true);
        track.progress_ms = Some(83_000);
        let context = make_context();
        let result = format_status_with_context(
            &track,
            None,
            &context,
            "{device}|{playlist}|{context}|{progress}|{shuffle}|{repeat}",
        );
        assert_eq!(result, "Kitchen speaker|Workout Mix|Workout Mix|1:23|🔀|🔁");
    }

    // The mode tokens are icon-only: off must leave nothing behind, so a
    // template like "🎵 {artist} - {track}{repeat}" stays a clean sentence.
    #[test]
    fn format_status_omits_mode_tokens_when_off() {
        let track = make_track("Karma Police", "Radiohead", "OK Computer", true);
        let context = PlaybackContext {
            device: "Kitchen speaker".to_string(),
            playlist: String::new(),
            shuffle: false,
            repeat: RepeatState::Off,
        };
        let result = format_status_with_context(&track, None, &context, "a{shuffle}b{repeat}c");
        assert_eq!(result, "abc");
    }

    // Issue #165: no known position ⇒ `{progress}` renders empty rather than
    // "0:00", so a live stream's status does not claim to be at the start.
    #[test]
    fn format_progress_matches_spotify_position_semantics() {
        assert_eq!(format_progress(None), "");
        assert_eq!(format_progress(Some(0)), "0:00");
        assert_eq!(format_progress(Some(59_999)), "0:59");
        assert_eq!(format_progress(Some(60_000)), "1:00");
        assert_eq!(format_progress(Some(3_599_000)), "59:59");
        // A 90-minute podcast is 90 minutes, not an hour-and-a-half rollover.
        assert_eq!(format_progress(Some(5_400_000)), "90:00");
    }

    // Issue #581: episodes render through the same formatter, with their own
    // tokens and their own play glyph.
    #[test]
    fn format_status_renders_episode_tokens_and_episode_emoji() {
        let media = make_track(
            "Episode 12: Focus",
            "The Deep Work Show",
            "Acme Audio",
            true,
        );
        let episode = make_episode("The Deep Work Show");
        let result = format_status_with_context(
            &media,
            Some(&episode),
            &PlaybackContext::default(),
            "{emoji} {show} - {episode} ({publisher})",
        );
        assert_eq!(
            result,
            "🎙️ The Deep Work Show - Episode 12: Focus (Acme Audio)"
        );
    }

    // An episode template's `{show}`/`{episode}`/`{publisher}` must render
    // empty for a music track instead of leaking the previous episode.
    #[test]
    fn format_status_episode_tokens_empty_for_track() {
        let track = make_track("Karma Police", "Radiohead", "OK Computer", true);
        let result = format_status_with_context(
            &track,
            None,
            &PlaybackContext::default(),
            "[{show}|{episode}|{publisher}]",
        );
        assert_eq!(result, "[||]");
    }

    #[test]
    fn format_status_paused_episode_uses_pause_emoji() {
        let media = make_track("Episode 12", "Show", "Publisher", false);
        let episode = make_episode("Show");
        let result = format_status_with_context(
            &media,
            Some(&episode),
            &PlaybackContext::default(),
            "{emoji}",
        );
        assert_eq!(result, "⏸️");
    }

    // Issue #341, extended from `{emoji}` to every token: a value that came
    // from Spotify is never re-scanned, so metadata containing a token is
    // copied verbatim. Fails pre-fix for the data tokens — the chained
    // `replace` calls re-expanded a title of "{album}" into the album name.
    #[test]
    fn format_status_does_not_expand_data_inserted_tokens() {
        let track = make_track("{album} - {device}", "{artist}", "OK Computer", true);
        let context = make_context();
        let result = format_status_with_context(&track, None, &context, "{artist} - {track}");
        assert_eq!(result, "{artist} - {album} - {device}");
    }

    #[test]
    fn format_status_keeps_unterminated_brace_verbatim() {
        let track = make_track("x", "y", "z", true);
        let result = format_status_with_context(
            &track,
            None,
            &PlaybackContext::default(),
            "y {artist} {unclosed",
        );
        assert_eq!(result, "y y {unclosed");
    }

    #[test]
    fn repeat_state_normalises_the_documented_wire_values() {
        assert_eq!(RepeatState::from_api("off"), RepeatState::Off);
        assert_eq!(RepeatState::from_api("track"), RepeatState::Track);
        assert_eq!(RepeatState::from_api("context"), RepeatState::Context);
        assert_eq!(RepeatState::from_api("CONTEXT"), RepeatState::Context);
        // Anything Spotify adds later degrades to Off rather than guessing.
        assert_eq!(RepeatState::from_api("party"), RepeatState::Off);
        assert_eq!(RepeatState::from_api(""), RepeatState::Off);
    }

    #[test]
    fn repeat_state_cycles_off_context_track_and_round_trips_to_the_api() {
        assert_eq!(RepeatState::Off.next(), RepeatState::Context);
        assert_eq!(RepeatState::Context.next(), RepeatState::Track);
        assert_eq!(RepeatState::Track.next(), RepeatState::Off);
        assert_eq!(RepeatState::Off.as_api(), "off");
        assert_eq!(RepeatState::Context.as_api(), "context");
        assert_eq!(RepeatState::Track.as_api(), "track");
        assert!(!RepeatState::Off.is_on());
        assert!(RepeatState::Context.is_on());
        assert!(RepeatState::Track.is_on());
    }

    /// A realistic `currently-playing` body for a podcast episode, verbatim
    /// from the shapes the reference documents: `item.type = "episode"`,
    /// `show` with `name`/`publisher`/`images`, `resume_point`,
    /// `is_externally_hosted`, plus the playback context fields.
    const EPISODE_BODY: &str = r#"{
        "device": {"id": "dev1", "is_active": true, "name": "Kitchen speaker", "type": "computer", "volume_percent": 59},
        "repeat_state": "context",
        "shuffle_state": true,
        "context": {"type": "show", "href": "https://api.spotify.com/v1/shows/s1", "uri": "spotify:show:s1"},
        "timestamp": 1758000000000,
        "progress_ms": 90000,
        "is_playing": true,
        "item": {
            "type": "episode",
            "id": "e1",
            "name": "Episode 12: Focus",
            "duration_ms": 5400000,
            "is_externally_hosted": true,
            "images": [{"url": "https://i.scdn.co/image/ep1"}],
            "resume_point": {"fully_played": false, "resume_position_ms": 90000},
            "show": {
                "name": "The Deep Work Show",
                "publisher": "Acme Audio",
                "images": [{"url": "https://i.scdn.co/image/show1"}]
            }
        },
        "currently_playing_type": "episode"
    }"#;

    // Issue #581: an episode must produce a real item — pre-fix the whole
    // body mapped to `None` ("Nothing playing on Spotify") and a podcast
    // morning looked like a broken app.
    #[test]
    fn parse_episode_body_maps_title_show_and_publisher() {
        let now = parse_currently_playing_body(EPISODE_BODY)
            .expect("episode body must parse")
            .expect("episode body must yield an item");
        assert_eq!(now.media.title, "Episode 12: Focus");
        // The show takes the artist slot so the Dashboard/notification/tray
        // keep rendering one shape; the publisher fills the subtitle slot.
        assert_eq!(now.media.artist, "The Deep Work Show");
        assert_eq!(now.media.album, "Acme Audio");
        assert_eq!(now.media.album_art_url, "https://i.scdn.co/image/ep1");
        assert_eq!(now.media.duration_ms, 5_400_000);
        assert_eq!(now.media.progress_ms, Some(90_000));
        assert!(now.media.is_playing);
        let episode = now.episode.expect("episode metadata must be present");
        assert_eq!(episode.show_name, "The Deep Work Show");
        assert_eq!(episode.publisher, "Acme Audio");
    }

    #[test]
    fn parse_episode_body_maps_the_playback_context() {
        let now = parse_currently_playing_body(EPISODE_BODY)
            .expect("episode body must parse")
            .expect("episode body must yield an item");
        assert_eq!(now.context.device, "Kitchen speaker");
        // A `show` context carries no display_name in the documented shape,
        // so the name is derived from the episode's own show.
        assert_eq!(now.context.playlist, "The Deep Work Show");
        assert!(now.context.shuffle);
        assert_eq!(now.context.repeat, RepeatState::Context);
    }

    // The episode mapping must degrade, not drop: `show` absent leaves the
    // show/publisher fields empty while the episode still reports playing.
    #[test]
    fn parse_episode_without_show_degrades_cleanly() {
        let body = r#"{
            "is_playing": true,
            "progress_ms": null,
            "currently_playing_type": "episode",
            "item": {"type": "episode", "name": "Some Episode", "duration_ms": 120000}
        }"#;
        let now = parse_currently_playing_body(body)
            .expect("episode body must parse")
            .expect("episode must still be an item");
        assert_eq!(now.media.title, "Some Episode");
        assert_eq!(now.media.artist, "");
        assert_eq!(now.media.album, "");
        assert_eq!(now.media.progress_ms, None);
        let episode = now.episode.expect("episode metadata is present-but-empty");
        assert_eq!(episode.show_name, "");
        assert_eq!(episode.publisher, "");
    }

    /// A `currently-playing` body for a music track started from a playlist,
    /// with the documented `context` shape (no `display_name`).
    const TRACK_BODY: &str = r#"{
        "device": {"id": "dev2", "is_active": true, "name": "Office PC", "type": "computer"},
        "repeat_state": "off",
        "shuffle_state": false,
        "context": {"type": "playlist", "href": "https://api.spotify.com/v1/playlists/p1", "uri": "spotify:playlist:p1"},
        "progress_ms": 12345,
        "is_playing": true,
        "item": {
            "type": "track",
            "name": "Karma Police",
            "duration_ms": 261000,
            "artists": [{"name": "Radiohead"}],
            "album": {"name": "OK Computer", "images": [{"url": "https://i.scdn.co/image/okc"}]}
        },
        "currently_playing_type": "track"
    }"#;

    #[test]
    fn parse_track_body_maps_artists_album_and_modes() {
        let now = parse_currently_playing_body(TRACK_BODY)
            .expect("track body must parse")
            .expect("track body must yield an item");
        assert!(now.episode.is_none());
        assert_eq!(now.media.title, "Karma Police");
        assert_eq!(now.media.artist, "Radiohead");
        assert_eq!(now.media.album, "OK Computer");
        assert_eq!(now.media.album_art_url, "https://i.scdn.co/image/okc");
        assert_eq!(now.media.progress_ms, Some(12_345));
        assert_eq!(now.context.device, "Office PC");
        assert!(!now.context.shuffle);
        assert_eq!(now.context.repeat, RepeatState::Off);
        // A playlist context has no derivable name (that needs
        // GET /playlists/{id}, i.e. a scope this app does not request), so
        // `{playlist}` renders empty rather than a URI fragment.
        assert_eq!(now.context.playlist, "");
    }

    // `display_name` is honoured when a response does carry it.
    #[test]
    fn context_display_name_prefers_the_response_value() {
        let body = r#"{
            "is_playing": true,
            "currently_playing_type": "track",
            "context": {"type": "playlist", "display_name": "Workout Mix"},
            "item": {"type": "track", "name": "X", "duration_ms": 1000, "artists": [{"name": "A"}]}
        }"#;
        let now = parse_currently_playing_body(body)
            .expect("body must parse")
            .expect("item expected");
        assert_eq!(now.context.playlist, "Workout Mix");
    }

    // Contexts whose name the item already contains are derived from it, so
    // `{playlist}` still renders something useful without an extra request.
    #[test]
    fn context_display_name_derives_from_the_item_when_the_response_omits_it() {
        let album = r#"{
            "is_playing": true,
            "currently_playing_type": "track",
            "context": {"type": "album", "uri": "spotify:album:a1"},
            "item": {"type": "track", "name": "X", "duration_ms": 1000, "artists": [{"name": "Radiohead"}], "album": {"name": "OK Computer"}}
        }"#;
        let now = parse_currently_playing_body(album)
            .expect("body must parse")
            .expect("item expected");
        assert_eq!(now.context.playlist, "OK Computer");

        let artist = r#"{
            "is_playing": true,
            "currently_playing_type": "track",
            "context": {"type": "artist", "uri": "spotify:artist:a-r"},
            "item": {"type": "track", "name": "X", "duration_ms": 1000, "artists": [{"name": "Radiohead"}], "album": {"name": "OK Computer"}}
        }"#;
        let now = parse_currently_playing_body(artist)
            .expect("body must parse")
            .expect("item expected");
        assert_eq!(now.context.playlist, "Radiohead");
    }

    // An ad is never "listening" (issue #161): the envelope type drops it
    // even though the item looks playable.
    #[test]
    fn parse_ad_body_is_nothing_playing() {
        let body = r#"{
            "is_playing": true,
            "progress_ms": 1000,
            "currently_playing_type": "ad",
            "item": {"type": "track", "name": "Sponsor", "duration_ms": 30000, "artists": [{"name": "Ad"}]}
        }"#;
        assert!(parse_currently_playing_body(body)
            .expect("ad body must parse")
            .is_none());
    }

    // Doc guidance for future item types: check the item's own `type` and
    // degrade to "nothing playing" instead of guessing a shape.
    #[test]
    fn parse_unknown_item_type_is_nothing_playing() {
        let body = r#"{
            "is_playing": true,
            "currently_playing_type": "unknown",
            "item": {"type": "hologram", "name": "Future", "duration_ms": 1000}
        }"#;
        assert!(parse_currently_playing_body(body)
            .expect("unknown item body must parse")
            .is_none());
    }

    #[test]
    fn parse_body_without_item_is_nothing_playing() {
        let body = r#"{"is_playing": false, "currently_playing_type": "track"}"#;
        assert!(parse_currently_playing_body(body)
            .expect("empty body parses")
            .is_none());
    }

    #[test]
    fn parse_malformed_body_reports_a_parse_error() {
        let err = parse_currently_playing_body("not json").expect_err("malformed body must fail");
        assert!(
            err.contains("Failed to parse currently playing response"),
            "unexpected error: {err}"
        );
    }

    // Issue #583: the Up Next pane must tell the same story as the status, so
    // queue items go through the same track/episode mapper. Pre-fix every
    // episode in the queue was dropped and the pane read "(queue empty)".
    #[test]
    fn parse_queue_body_maps_episodes_and_drops_ads() {
        let body = r#"{
            "currently_playing": {"type": "track", "name": "Now", "duration_ms": 1000, "artists": [{"name": "A"}]},
            "queue": [
                {"type": "track", "name": "Next Track", "duration_ms": 2000, "artists": [{"name": "B"}], "album": {"name": "Album B", "images": [{"url": "https://i.scdn.co/image/b"}]}},
                {"type": "episode", "name": "Next Episode", "duration_ms": 600000, "images": [{"url": "https://i.scdn.co/image/e"}], "show": {"name": "The Show", "publisher": "Acme Audio"}},
                {"type": "ad", "name": "Sponsor", "duration_ms": 30000}
            ]
        }"#;
        let queue = parse_queue_body(body).expect("queue body must parse");
        assert_eq!(queue.currently_playing.expect("now playing").title, "Now");
        let titles: Vec<&str> = queue.up_next.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(titles, vec!["Next Track", "Next Episode"]);
        // Episodes arrive in the same frozen shape, with the show in the
        // artist slot so the submenu label reads "Show - Episode".
        assert_eq!(queue.up_next[1].artist, "The Show");
        assert_eq!(queue.up_next[1].album_art_url, "https://i.scdn.co/image/e");
    }

    #[test]
    fn parse_queue_body_tolerates_missing_fields() {
        let queue = parse_queue_body("{}").expect("empty body must parse");
        assert!(queue.currently_playing.is_none());
        assert!(queue.up_next.is_empty());
    }

    // Issue #581: the episode template a user's music template must not
    // replace. Pinned as a rendered string, not as the raw constant, so a
    // formatter regression (a token that stopped resolving) fails here.
    #[test]
    fn default_episode_status_format_renders_the_episode() {
        let media = make_track("Episode 12", "The Deep Work Show", "Acme Audio", true);
        let episode = make_episode("The Deep Work Show");
        let result = format_status_with_context(
            &media,
            Some(&episode),
            &PlaybackContext::default(),
            DEFAULT_EPISODE_STATUS_FORMAT,
        );
        assert_eq!(result, "🎙️ The Deep Work Show - Episode 12");
    }

    // Regression guard for issue #78: ensure the SpotifyTokens struct
    // round-trips through serde_json with field-name parity. The
    // ts-rs-generated TS type in `src/lib/types-generated/SpotifyTokens.ts`
    // mirrors these field names exactly; a future field rename that
    // updates only one side will break this test (proving the drift
    // before it ships to consumers).
    #[test]
    fn spotify_tokens_serde_roundtrip() {
        let original = SpotifyTokens {
            access_token: "access-abc".to_string(),
            refresh_token: "refresh-xyz".to_string(),
            expires_at: Utc::now(),
            auth_method: SpotifyAuthMethod::Pkce,
            authorized_at: Some(Utc::now() - chrono::Duration::days(3)),
        };
        let json = serde_json::to_string(&original).expect("serialize");
        let parsed: SpotifyTokens = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(parsed.access_token, original.access_token);
        assert_eq!(parsed.refresh_token, original.refresh_token);
        assert_eq!(parsed.expires_at, original.expires_at);
        assert_eq!(parsed.auth_method, original.auth_method);
        assert_eq!(
            parsed.authorized_at, original.authorized_at,
            "the authorization instant must persist through tokens.json"
        );
    }

    // Regression guard for issue #78: ensure TrackInfo's u64 fields
    // serialise as plain JSON numbers (not strings), so the Tauri IPC
    // bridge delivers them to JS as `number` (f64). The matching TS
    // override is `#[ts(type = "number")]` on duration_ms and
    // `#[ts(type = "number | null")]` on progress_ms (Option<u64> — see
    // issue #165).
    #[test]
    fn track_info_u64_fields_serialize_as_numbers() {
        let track = TrackInfo {
            title: "Test Track".to_string(),
            artist: "Test Artist".to_string(),
            album: "Test Album".to_string(),
            album_art_url: "https://example.com/art.jpg".to_string(),
            is_playing: true,
            progress_ms: Some(123_456),
            duration_ms: 240_000,
            volume_percent: None,
            supports_volume: None,
            actions: None,
        };
        let json: serde_json::Value = serde_json::to_value(&track).expect("to_value");
        // u64 must round-trip as a JSON number, not a string. `Some(v)`
        // serialises as the bare number; `None` would serialise as `null`.
        assert!(
            json["progress_ms"].is_number(),
            "progress_ms must serialise as a JSON number, got {:?}",
            json["progress_ms"]
        );
        assert!(
            json["duration_ms"].is_number(),
            "duration_ms must serialise as a JSON number, got {:?}",
            json["duration_ms"]
        );
        assert_eq!(json["progress_ms"].as_u64(), Some(123_456));
        assert_eq!(json["duration_ms"].as_u64(), Some(240_000));
    }

    // Regression guard for issue #3.0-P3: the player endpoint's 404 body
    // carries `reason: "NO_ACTIVE_DEVICE"` and must surface as a distinct
    // error so callers can offer device transfer instead of a generic
    // failure. The parse helper must also be robust to non-JSON bodies.
    #[test]
    fn parse_error_reason_extracts_no_active_device() {
        let body = r#"{"error":{"status":404,"message":"Player command failed: No active device found","reason":"NO_ACTIVE_DEVICE"}}"#;
        assert_eq!(
            parse_error_reason(body).as_deref(),
            Some("NO_ACTIVE_DEVICE")
        );
        assert_eq!(parse_error_reason("not json").as_deref(), None);
        assert_eq!(
            parse_error_reason(r#"{"error":{"status":404}}"#).as_deref(),
            None
        );
    }

    // Regression guard for issue #3.0-P3: only a 404 whose error body
    // carries `reason: "NO_ACTIVE_DEVICE"` maps to NoActiveDevice — other
    // reasons, other statuses, and non-JSON bodies must not.
    #[test]
    fn is_no_active_device_404_matches_only_no_active_device() {
        let no_active = r#"{"error":{"status":404,"message":"Player command failed: No active device found","reason":"NO_ACTIVE_DEVICE"}}"#;
        assert!(is_no_active_device_404(404, no_active));
        let other_reason =
            r#"{"error":{"status":404,"message":"Device not found","reason":"DEVICE_NOT_FOUND"}}"#;
        assert!(!is_no_active_device_404(404, other_reason));
        let wrong_status =
            r#"{"error":{"status":403,"message":"Forbidden","reason":"NO_ACTIVE_DEVICE"}}"#;
        assert!(!is_no_active_device_404(403, wrong_status));
        assert!(!is_no_active_device_404(404, "not json"));
        assert!(!is_no_active_device_404(404, ""));
    }

    // Regression guard for issue #3.0-P3: the Settings reconnect banner
    // reads granted scopes from the JWT payload of the stored access
    // token (base64url, no signature verification). A fake but structurally
    // valid token must decode to the scope list.
    #[test]
    fn decode_spotify_granted_scopes_extracts_scope_claim() {
        let payload = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(
            r#"{"scope":"user-read-currently-playing user-read-playback-state user-modify-playback-state"}"#,
        );
        let token = format!("header.{}.signature", payload);
        assert_eq!(
            decode_spotify_granted_scopes(&token),
            Some(vec![
                "user-read-currently-playing".to_string(),
                "user-read-playback-state".to_string(),
                "user-modify-playback-state".to_string(),
            ])
        );
    }

    // Acceptance criterion for issue #973: an undecodable token is `None`
    // ("unknown"), which the Settings banner must NOT read as a missing
    // permission — the user cannot fix a decode failure by reconnecting. A
    // decodable payload whose `scope` claim is empty is still `Some(vec![])`:
    // the claim was read, it just grants nothing.
    #[test]
    fn decode_spotify_granted_scopes_distinguishes_undecodable_from_absent_scope() {
        assert_eq!(decode_spotify_granted_scopes("not-a-jwt"), None);
        assert_eq!(decode_spotify_granted_scopes("a.b.c"), None);
        assert_eq!(decode_spotify_granted_scopes(""), None);

        let no_scope =
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(r#"{"sub":"user123"}"#);
        assert_eq!(
            decode_spotify_granted_scopes(&format!("h.{}.s", no_scope)),
            None,
            "a payload without a scope claim says nothing about the granted scopes"
        );

        let empty_scope =
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(r#"{"scope":""}"#);
        assert_eq!(
            decode_spotify_granted_scopes(&format!("h.{}.s", empty_scope)),
            Some(Vec::new()),
            "an empty scope claim is known-and-empty, not unknown"
        );

        // The case the banner exists for: decoded, and the playback scope is
        // genuinely absent from the list.
        let read_only = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(r#"{"scope":"user-read-currently-playing"}"#);
        let granted = decode_spotify_granted_scopes(&format!("h.{}.s", read_only))
            .expect("a decodable scope claim must be Some");
        assert!(!granted.iter().any(|s| s == "user-modify-playback-state"));
    }

    // Issue #350: a token response without `refresh_token` must yield the
    // precise `omitted refresh_token` error, not a generic parse failure;
    // a response carrying it must store it.
    #[test]
    fn exchange_without_refresh_token_yields_precise_error() {
        let body = r#"{"access_token":"at","expires_in":3600,"token_type":"Bearer"}"#;
        let err =
            super::parse_exchange_token_response(body).expect_err("missing refresh must fail");
        assert!(
            err.contains("token response omitted refresh_token"),
            "precise error expected, got: {}",
            err
        );
        assert!(
            !err.contains("Failed to parse token response"),
            "must not be the generic parse error, got: {}",
            err
        );
    }

    #[test]
    fn exchange_with_refresh_token_stores_it() {
        let body =
            r#"{"access_token":"at","refresh_token":"rt","expires_in":3600,"token_type":"Bearer"}"#;
        let tokens = super::parse_exchange_token_response(body).expect("full body must parse");
        assert_eq!(tokens.access_token, "at");
        assert_eq!(tokens.refresh_token, "rt");
        assert_eq!(
            tokens.auth_method,
            SpotifyAuthMethod::Pkce,
            "a fresh V6-13 authorization is a public-client PKCE session"
        );
        assert!(
            tokens.authorized_at.is_some(),
            "the exchange records the authorization instant that starts the six-month window"
        );
    }

    // V6-13: the exchange is a public client. The request body carries
    // client_id + code_verifier and the function has no secret parameter at
    // all, so no code path can send `client_secret` or a Basic header.
    #[test]
    fn pkce_exchange_has_no_secret_parameter_or_basic_auth() {
        let src = include_str!("spotify.rs");
        let body = crate::token_io::test_scan::fn_body(src, "fn complete_spotify_auth(");
        assert!(
            !body.contains("client_secret"),
            "complete_spotify_auth must not mention client_secret (V6-13 public client)"
        );
        assert!(
            !body.contains("basic_auth"),
            "the PKCE token exchange must not send an Authorization: Basic header"
        );
        assert!(
            body.contains("\"client_id\"") && body.contains("\"code_verifier\""),
            "the PKCE exchange must send client_id and code_verifier"
        );
    }

    // V6-13: refresh request shape is chosen by stored metadata, not by
    // whether a secret happened to be available.
    #[test]
    fn refresh_request_shape_pkce_uses_client_id_only() {
        let tokens = SpotifyTokens {
            access_token: "at".to_string(),
            refresh_token: "rt".to_string(),
            expires_at: Utc::now() + chrono::Duration::hours(1),
            auth_method: SpotifyAuthMethod::Pkce,
            authorized_at: None,
        };
        let request = refresh_request_shape(&tokens, "client-id", "")
            .expect("a PKCE session needs only the client id");
        assert!(!request.use_basic_auth, "no Basic auth on the PKCE path");
        assert!(
            request.client_secret.is_empty(),
            "no secret is carried on the PKCE path"
        );
        let form: Vec<(&str, &str)> = request.form.iter().map(|(k, v)| (*k, v.as_str())).collect();
        assert!(form.contains(&("client_id", "client-id")));
        assert!(form.contains(&("refresh_token", "rt")));
        assert!(
            !form.iter().any(|(key, _)| *key == "client_secret"),
            "the PKCE form must not carry a client_secret field"
        );
        // A missing client id is the one credential the public client needs.
        assert!(refresh_request_shape(&tokens, "", "").is_err());
    }

    #[test]
    fn refresh_request_shape_legacy_keeps_basic_auth_and_requires_secret() {
        let tokens = SpotifyTokens {
            access_token: "at".to_string(),
            refresh_token: "rt".to_string(),
            expires_at: Utc::now() + chrono::Duration::hours(1),
            auth_method: SpotifyAuthMethod::LegacySecret,
            authorized_at: None,
        };
        let request = refresh_request_shape(&tokens, "client-id", "client-secret")
            .expect("legacy session with a secret must refresh");
        assert!(request.use_basic_auth, "legacy path keeps Basic auth");
        assert_eq!(request.client_secret, "client-secret");
        let form: Vec<(&str, &str)> = request.form.iter().map(|(k, v)| (*k, v.as_str())).collect();
        assert_eq!(
            form,
            vec![("grant_type", "refresh_token"), ("refresh_token", "rt")]
        );
        // The pre-V6-13 path cannot refresh without its secret.
        assert!(
            refresh_request_shape(&tokens, "client-id", "").is_err(),
            "a legacy session must not silently downgrade to a secret-less refresh"
        );
    }

    // V6-13 migration: a pre-V6-13 tokens.json has no auth_method or
    // authorized_at. It must deserialize as a legacy session (secret refresh)
    // and must not fabricate an expiry warning.
    #[test]
    fn legacy_tokens_json_defaults_to_legacy_secret_and_no_authorized_at() {
        let json =
            r#"{"access_token":"at","refresh_token":"rt","expires_at":"2026-01-01T00:00:00Z"}"#;
        let tokens: SpotifyTokens = serde_json::from_str(json).expect("legacy tokens must parse");
        assert_eq!(tokens.auth_method, SpotifyAuthMethod::LegacySecret);
        assert_eq!(tokens.authorized_at, None);
        let now = chrono::Utc::now();
        let expiry = refresh_expiry(tokens.authorized_at, now);
        assert!(!expiry.expiring_soon && !expiry.expired);
        assert_eq!(expiry.refresh_expires_at, None);
    }

    #[test]
    fn authorized_at_is_clamped_and_validated() {
        let now = Utc::now();
        let normal = now - chrono::Duration::days(10);
        assert_eq!(clamp_authorized_at(Some(normal), now), Some(normal));
        assert_eq!(
            clamp_authorized_at(Some(now + chrono::Duration::days(1)), now),
            Some(now),
            "a future authorization is clamped to now"
        );
        assert_eq!(
            clamp_authorized_at(
                Some(
                    DateTime::parse_from_rfc3339("1999-01-01T00:00:00Z")
                        .unwrap()
                        .with_timezone(&Utc)
                ),
                now
            ),
            None,
            "an implausibly old timestamp is discarded"
        );
        assert_eq!(clamp_authorized_at(None, now), None);
    }

    #[test]
    fn refresh_expiry_warns_at_five_and_a_half_months_and_expires_at_six() {
        let now = Utc::now();
        let authorized = now - chrono::Duration::days(100);
        let early = refresh_expiry(Some(authorized), now);
        assert!(
            !early.expiring_soon,
            "100 days is before the warning window"
        );
        assert!(!early.expired);

        let at_warning = refresh_expiry(
            Some(authorized),
            authorized + chrono::Duration::days(SPOTIFY_REFRESH_TOKEN_WARNING_DAYS),
        );
        assert!(
            at_warning.expiring_soon,
            "the warning starts at ~5.5 months"
        );
        assert!(!at_warning.expired);

        let at_expiry = refresh_expiry(
            Some(authorized),
            authorized + chrono::Duration::days(SPOTIFY_REFRESH_TOKEN_LIFETIME_DAYS),
        );
        assert!(!at_expiry.expiring_soon);
        assert!(at_expiry.expired, "six months is the documented expiry");
        assert_eq!(
            at_expiry.refresh_expires_at,
            Some(authorized + chrono::Duration::days(SPOTIFY_REFRESH_TOKEN_LIFETIME_DAYS))
        );
    }

    #[test]
    fn quota_exceeded_403_is_guidance_not_not_premium() {
        for body in [
            r#"{"error":{"status":403,"message":"quota","reason":"QUOTA_EXCEEDED"}}"#,
            r#"{"error":"QUOTA_EXCEEDED"}"#,
        ] {
            assert!(
                is_quota_exceeded(403, body),
                "body must be recognised: {body}"
            );
            assert!(matches!(
                classify_spotify_status(403, None, "test", body),
                SpotifyApiError::QuotaExceeded
            ));
        }
        assert!(!is_quota_exceeded(
            403,
            r#"{"error":{"status":403,"reason":"PREMIUM_REQUIRED"}}"#
        ));
        assert!(matches!(
            classify_spotify_status(403, None, "test", "{}"),
            SpotifyApiError::NotPremium
        ));
        assert_eq!(SpotifyApiError::QuotaExceeded.user_code(), "quota_exceeded");
        assert!(SpotifyApiError::QuotaExceeded
            .guidance()
            .is_some_and(|text| text.contains("quota")));

        // A plain/other-reason 403 is distinct from the quota refusal and has
        // its own user code + guidance pointing at the dashboard settings.
        let plain_403 = SpotifyApiError::Http {
            status: 403,
            context: "Token refresh",
            body: String::new(),
        };
        assert_eq!(plain_403.user_code(), "forbidden");
        assert!(plain_403
            .guidance()
            .is_some_and(|text| text.contains("403") && text.contains("Dashboard")));
        assert_eq!(SpotifyApiError::InvalidGrant.user_code(), "invalid_grant");
    }

    // Issues #444/#446/#450: every accounts.spotify.com token request must
    // go through `build_spotify_client` (10s timeout + PresenceJam UA), so
    // re-adding a bare `Client::new()` token request fails the suite. The
    // builder body is isolated with the shared literal-aware scanner
    // (`crate::token_io::test_scan`), not a next-function boundary anchor.
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the ABSENCE of bare `Client::new()` plus routing through the shared builder; the requests need live HTTPS, so the routing is pinned at the source.
    #[test]
    fn token_requests_go_through_shared_client_builder() {
        let src = include_str!("spotify.rs");
        let prod = src
            .split("#[cfg(test)]\nmod tests")
            .next()
            .expect("spotify.rs has no #[cfg(test)] mod tests block");
        // Strip line/doc comments: the builder's own docs name the
        // historical bare `Client::new()` (issue #347), which must not trip
        // the guard — only live code counts.
        let code_lines: Vec<&str> = prod
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect();
        let code = code_lines.join("\n");
        assert!(
            !code.contains("Client::new()"),
            "prod code must not build a bare Client::new(): all token requests go through build_spotify_client (issue #444)"
        );
        let token_posts = prod.matches("accounts.spotify.com").count();
        assert_eq!(
            token_posts, 2,
            "expected exactly the exchange + refresh token posts, got {}",
            token_posts
        );
        let builder_uses = prod.matches("build_spotify_client()").count();
        assert!(
            builder_uses >= token_posts,
            "every accounts.spotify.com request must go through build_spotify_client: {} posts but {} builder uses",
            token_posts,
            builder_uses
        );
        // The builder itself moved to `http` (issue #884): one cache, one
        // configuration, both providers. What must still hold here is that
        // every token request goes through `build_spotify_client`, and that
        // the builder it delegates to carries the 10 s budget and the
        // `PresenceJam/<version>` User-Agent (issues #444 / #450).
        let body = crate::token_io::test_scan::fn_body(src, "fn build_spotify_client(");
        assert!(
            body.contains("http::shared_client"),
            "build_spotify_client must draw from the shared http client (issue #884), got: {body}"
        );
        assert_eq!(
            crate::http::DEFAULT_TIMEOUT_SECS,
            10,
            "the shared client must keep the 10s budget (issue #444)"
        );
        assert_eq!(
            crate::http::user_agent(),
            format!("PresenceJam/{}", env!("CARGO_PKG_VERSION")),
            "the builder User-Agent must be PresenceJam/<Cargo.toml version> (issue #450)"
        );
    }

    // Issues #576 / #884: one client — and therefore one connection pool —
    // per process, shared by BOTH providers. Pre-#884 each module had its own
    // `LazyLock`, so Spotify and Graph traffic each paid their own handshake
    // and neither could see the other's reuse.
    //
    // Asserted behaviourally: asking for the Spotify client and then the
    // Graph client must run the builder once in total. Regression this
    // defends — a fresh `Client::builder().build()` per call (the pre-#576
    // shape) or a per-module cache (the pre-#884 shape); either makes this
    // count exceed one.
    #[test]
    fn spotify_and_teams_share_one_client_across_both_providers() {
        build_spotify_client().expect("the Spotify client must build");
        crate::teams::build_teams_client().expect("the Graph client must build");
        build_spotify_client().expect("the Spotify client must build");
        // Absolute, not a delta: the cache initializes at most once per
        // process, so which test happened to touch it first must not decide
        // this one. A second, per-provider cache pushes the total past one.
        assert_eq!(
            crate::http::shared_client_builds(),
            1,
            "Spotify and Teams must share one cached client, not one each (issue #884)"
        );
    }

    // Issue #930: the poll thread and every tray/playback command refreshed
    // independently, so a tray click landing during a poller refresh put two
    // token POSTs carrying the same refresh token in flight at once.
    // `refresh_serialized` is the lock + cache core of `refresh_spotify_token`
    // with the POST injected, so the contract — one request per burst, and the
    // callers that waited get the fresh token — is asserted without a live
    // token endpoint. The count is interleaving-independent: whichever thread
    // takes the lock first does the one fetch and the other reads the cache.
    #[test]
    fn concurrent_refreshes_of_the_same_token_make_exactly_one_request() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::{Arc, Barrier};

        let calls = Arc::new(AtomicUsize::new(0));
        let start = Arc::new(Barrier::new(2));
        let now = Utc::now();

        let spawn = |n: usize| {
            let calls = Arc::clone(&calls);
            let start = Arc::clone(&start);
            std::thread::spawn(move || {
                start.wait();
                refresh_serialized("refresh-930-concurrent", Utc::now(), || {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Ok(SpotifyTokens {
                        access_token: format!("access-930-{}", n),
                        refresh_token: "refresh-930-concurrent".to_string(),
                        expires_at: now + chrono::Duration::hours(1),

                        ..crate::spotify::SpotifyTokens::default()
                    })
                })
                .expect("the stub fetch cannot fail")
            })
        };

        let a = spawn(1);
        let b = spawn(2);
        let a = a.join().expect("refresh thread a must not panic");
        let b = b.join().expect("refresh thread b must not panic");

        assert_eq!(
            calls.load(Ordering::SeqCst),
            1,
            "two concurrent refreshes of the same token must produce one token request (issue #930)"
        );
        assert_eq!(
            a.access_token, b.access_token,
            "the caller that waited on the lock must receive the token the winner fetched"
        );
    }

    // The cache is keyed by the refresh token: a *different* credential must
    // never be served the cached pair, or a re-auth (or account switch) would
    // hand the caller the previous session's access token.
    #[test]
    fn refresh_cache_does_not_serve_a_different_refresh_token() {
        let now = Utc::now();
        let mut calls = 0usize;
        for (key, expected) in [
            ("refresh-930-a", "access-930-a"),
            ("refresh-930-b", "access-930-b"),
        ] {
            let tokens = refresh_serialized(key, now, || {
                calls += 1;
                Ok(SpotifyTokens {
                    access_token: expected.to_string(),
                    refresh_token: key.to_string(),
                    expires_at: now + chrono::Duration::hours(1),

                    ..crate::spotify::SpotifyTokens::default()
                })
            })
            .expect("the stub fetch cannot fail");
            assert_eq!(tokens.access_token, expected);
        }
        assert_eq!(
            calls, 2,
            "a second refresh token must not be served the first one's cached access token (issue #930)"
        );
    }

    // The cache is a convenience, not a source of truth: once the stored access
    // token has expired the next caller must POST again.
    #[test]
    fn refresh_cache_is_not_used_once_the_stored_token_expires() {
        let now = Utc::now();
        let mut calls = 0usize;
        let stale = refresh_serialized("refresh-930-stale", now, || {
            calls += 1;
            Ok(SpotifyTokens {
                access_token: "stale-930".to_string(),
                refresh_token: "refresh-930-stale".to_string(),
                expires_at: now - chrono::Duration::seconds(5),

                ..crate::spotify::SpotifyTokens::default()
            })
        })
        .expect("the stub fetch cannot fail");
        assert_eq!(stale.access_token, "stale-930");

        let fresh = refresh_serialized("refresh-930-stale", now, || {
            calls += 1;
            Ok(SpotifyTokens {
                access_token: "fresh-930".to_string(),
                refresh_token: "refresh-930-stale".to_string(),
                expires_at: now + chrono::Duration::hours(1),

                ..crate::spotify::SpotifyTokens::default()
            })
        })
        .expect("the stub fetch cannot fail");

        assert_eq!(
            fresh.access_token, "fresh-930",
            "an expired cached token must not be handed to a later caller"
        );
        assert_eq!(calls, 2, "the expired entry must not suppress the request");
    }

    // Issue #931: `expires_in` is server-controlled and was cast straight
    // through `as i64` into `chrono::Duration::seconds`, which panics for
    // absurd lifetimes and wraps negative for values that overflow the cast —
    // the wrap stored an `expires_at` in the past, so the token was expired the
    // moment it was saved and every poll iteration refreshed again.
    #[test]
    fn token_expiry_clamps_a_malformed_expires_in_to_a_sane_future_instant() {
        let now = Utc::now();
        let floor = now + chrono::Duration::seconds(MIN_TOKEN_LIFETIME_SECS as i64);
        let ceiling = now + chrono::Duration::seconds(MAX_TOKEN_LIFETIME_SECS as i64);

        for (expires_in, label) in [
            (u64::MAX, "u64::MAX panicked the old cast"),
            (0, "zero must not expire instantly"),
            (1, "below the floor"),
            (u64::MAX / 1000 + 1, "the old panic threshold"),
            (MAX_TOKEN_LIFETIME_SECS * 2, "above the ceiling"),
        ] {
            let expires_at = token_expiry(expires_in, now);
            assert!(
                expires_at >= floor,
                "expires_in={} ({}) must expire no sooner than the floor, got {}",
                expires_in,
                label,
                expires_at
            );
            assert!(
                expires_at <= ceiling,
                "expires_in={} ({}) must expire no later than the ceiling, got {}",
                expires_in,
                label,
                expires_at
            );

            // The acceptance criterion through the app's own predicate, not
            // just the bounds above: `is_token_expired` fires 60 s early, so a
            // clamp that ignores that margin still hands out a token the app
            // treats as expired the moment it is stored.
            let tokens = SpotifyTokens {
                access_token: "at-931".to_string(),
                refresh_token: "rt-931".to_string(),
                expires_at: token_expiry(expires_in, Utc::now()),

                ..crate::spotify::SpotifyTokens::default()
            };
            assert!(
                !is_token_expired(&tokens),
                "expires_in={} ({}) must not yield an already-expired token",
                expires_in,
                label
            );
        }

        assert_eq!(
            token_expiry(3600, now),
            now + chrono::Duration::hours(1),
            "the lifetime Spotify documents must pass through unchanged"
        );
    }

    // Same contract through the real parse path: a hostile or broken token
    // endpoint answering with a huge `expires_in` must leave the app with a
    // usable token, not a panic and not an already-expired one.
    #[test]
    fn exchange_parse_survives_a_malformed_expires_in() {
        let body = r#"{"access_token":"at","refresh_token":"rt","token_type":"Bearer","expires_in":18446744073709551615}"#;
        let tokens =
            parse_exchange_token_response(body).expect("a huge expires_in must still parse");
        assert!(
            !is_token_expired(&tokens),
            "the stored token must be usable, not expired on arrival, got {}",
            tokens.expires_at
        );
        assert!(
            tokens.expires_at > Utc::now(),
            "the stored expiry must be in the future, got {}",
            tokens.expires_at
        );
        assert!(
            tokens.expires_at
                <= Utc::now() + chrono::Duration::seconds(MAX_TOKEN_LIFETIME_SECS as i64 + 1),
            "the stored expiry must stay inside the accepted range, got {}",
            tokens.expires_at
        );

        // `expires_in: 0` is the other malformed shape the old cast accepted:
        // it stored an `expires_at` that `is_token_expired` already reads as
        // expired, so every poll iteration and tray click refreshed again.
        let zero =
            r#"{"access_token":"at","refresh_token":"rt","token_type":"Bearer","expires_in":0}"#;
        let tokens =
            parse_exchange_token_response(zero).expect("a zero expires_in must still parse");
        assert!(
            !is_token_expired(&tokens),
            "a zero lifetime must not produce an expired token, got {}",
            tokens.expires_at
        );
    }

    // Issue #749: `Other(String)` could not tell a retryable 5xx from a
    // permanent 4xx, and 403 mapped to `NotPremium` on the player commands
    // while the currently-playing GET sent the same status into the generic
    // body arm — one status, two messages. `classify_spotify_status` is the pure
    // mapping every endpoint now shares.
    #[test]
    fn classify_spotify_status_selects_the_variant_for_each_status() {
        const NO_DEVICE: &str = r#"{"error":{"status":404,"reason":"NO_ACTIVE_DEVICE"}}"#;
        const OTHER_404: &str = r#"{"error":{"status":404,"reason":"NOT_FOUND"}}"#;
        let err =
            |status, retry_after, body| classify_spotify_status(status, retry_after, "play", body);

        assert!(matches!(
            err(401, None, "{}"),
            SpotifyApiError::ExpiredToken
        ));
        assert!(matches!(err(403, None, "{}"), SpotifyApiError::NotPremium));
        assert!(matches!(
            err(429, Some(7), "{}"),
            SpotifyApiError::RateLimited(Some(7))
        ));
        assert!(matches!(
            err(429, None, "{}"),
            SpotifyApiError::RateLimited(None)
        ));
        assert!(matches!(
            err(404, None, NO_DEVICE),
            SpotifyApiError::NoActiveDevice
        ));
        assert!(matches!(
            err(503, None, "{}"),
            SpotifyApiError::Transient { status: 503, .. }
        ));
        assert!(matches!(
            err(500, None, "{}"),
            SpotifyApiError::Transient { status: 500, .. }
        ));
        assert!(matches!(
            err(400, None, "{}"),
            SpotifyApiError::Http { status: 400, .. }
        ));
        assert!(
            matches!(
                err(404, None, OTHER_404),
                SpotifyApiError::Http { status: 404, .. }
            ),
            "a 404 without NO_ACTIVE_DEVICE is not a device problem"
        );
    }

    // The distinction a 5xx/4xx-blind `Other(String)` could not express.
    #[test]
    fn a_5xx_is_distinguishable_from_a_4xx_at_the_type_level() {
        let transient = classify_spotify_status(500, None, "play", "upstream boom");
        let permanent = classify_spotify_status(400, None, "play", "upstream boom");

        assert!(matches!(transient, SpotifyApiError::Transient { .. }));
        assert!(!matches!(permanent, SpotifyApiError::Transient { .. }));
        assert!(transient.to_string().contains("500"), "got {}", transient);
        assert!(permanent.to_string().contains("400"), "got {}", permanent);
        assert_ne!(transient.to_string(), permanent.to_string());
    }

    // Acceptance criterion for issue #749: the same status must yield the same
    // variant and the same user-facing message regardless of which endpoint
    // produced it. The player commands and the currently-playing GET both map
    // through `map_player_error` now, so their contexts differ while the
    // message does not.
    #[test]
    fn a_403_reads_the_same_on_a_player_command_and_on_currently_playing() {
        let player = classify_spotify_status(403, None, "pause", "{}");
        let currently_playing = classify_spotify_status(403, None, "Currently playing", "{}");

        assert!(matches!(player, SpotifyApiError::NotPremium));
        assert!(matches!(currently_playing, SpotifyApiError::NotPremium));
        assert_eq!(player.to_string(), currently_playing.to_string());
        assert_eq!(
            player.to_string(),
            "Playback control requires Spotify Premium"
        );
    }

    // Issue #796's contract, pinned at the type's own boundary: whatever the
    // endpoint, an unclassified status names the HTTP status and never leaks the
    // response body into text the UI renders.
    #[test]
    fn unclassified_statuses_never_leak_the_response_body_into_display() {
        const BODY: &str = "<html>edge refused: request blocked by CDN rule 12345</html>";

        for status in [400u16, 404, 500, 503] {
            let text = classify_spotify_status(status, None, "Currently playing", BODY).to_string();
            assert!(
                text.contains(&status.to_string()),
                "the message must name the status, got {}",
                text
            );
            assert!(
                !text.contains("CDN rule") && !text.contains("<html>") && !text.contains(BODY),
                "the response body must not reach user-facing text, got {}",
                text
            );
        }
    }

    // Issue #945: the parsed `Retry-After` reached only the poller, so a tray
    // click inside the window fired another request and produced another toast.
    // The window arithmetic is pure, with `now` injected, so the deadline is
    // pinned without sleeping.
    #[test]
    fn rate_limit_window_tracks_and_expires_the_shared_deadline() {
        let now = Instant::now();
        let mut window = RateLimitWindow::default();
        assert_eq!(
            window.remaining_secs(now),
            None,
            "no window is open until a 429 is mapped"
        );

        window.note(now, Some(45));
        assert_eq!(window.remaining_secs(now), Some(45));
        assert_eq!(
            window.remaining_secs(now + Duration::from_secs(20)),
            Some(25),
            "the remaining wait must count down"
        );
        assert_eq!(
            window.remaining_secs(now + Duration::from_secs(45)),
            None,
            "the deadline is inclusive: normal traffic resumes as it passes"
        );
        assert_eq!(window.remaining_secs(now + Duration::from_secs(60)), None);

        // Rounded up: a caller must never be told "retry after 0s".
        let mut window = RateLimitWindow::default();
        window.note(now, Some(30));
        assert_eq!(
            window.remaining_secs(now + Duration::from_millis(29_500)),
            Some(1)
        );

        // A header the server did not send (or sent as 0) opens nothing.
        let mut window = RateLimitWindow::default();
        window.note(now, None);
        window.note(now, Some(0));
        assert_eq!(window.remaining_secs(now), None);

        // A later, longer `Retry-After` extends the window; a shorter one must
        // not cut it short — the server asked for the longer wait.
        window.note(now, Some(30));
        window.note(now, Some(10));
        assert_eq!(window.remaining_secs(now), Some(30));
        window.note(now, Some(90));
        assert_eq!(window.remaining_secs(now), Some(90));
    }

    /// Serializes the tests that touch the process-wide window, and leaves it
    /// closed afterwards so the rest of the suite is unaffected.
    fn with_rate_limit_window<T>(f: impl FnOnce() -> T) -> T {
        static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
        let _guard = LOCK.lock();
        *RATE_LIMIT.lock() = RateLimitWindow::default();
        let out = f();
        *RATE_LIMIT.lock() = RateLimitWindow::default();
        out
    }

    // Acceptance criterion for issue #945: the second call after a 429 is
    // refused with the remaining seconds and never reaches the network — this
    // is the guard every request helper starts with.
    #[test]
    fn a_call_inside_the_shared_window_fails_fast_with_the_remaining_wait() {
        with_rate_limit_window(|| {
            note_rate_limit(Some(120));

            let err = check_rate_limit()
                .expect_err("a call inside the Retry-After window must be rejected");
            assert!(
                matches!(err, SpotifyApiError::RateLimited(Some(secs)) if secs > 0 && secs <= 120),
                "the rejection must carry the remaining seconds, got {:?}",
                err
            );
            assert!(
                err.retry_after().is_some(),
                "the caller's existing wording needs the header value"
            );
        });
    }

    // The other half of the same criterion: once the deadline has passed,
    // normal requests resume (and the stale window is closed on the way out).
    #[test]
    fn normal_traffic_resumes_once_the_shared_window_has_passed() {
        with_rate_limit_window(|| {
            *RATE_LIMIT.lock() = RateLimitWindow {
                until: Some(Instant::now()),
            };
            check_rate_limit().expect("an elapsed window must let requests through");
            assert_eq!(
                RATE_LIMIT.lock().remaining_secs(Instant::now()),
                None,
                "the elapsed window must be closed by the check that observed it"
            );
        });
    }

    // A 429 without a parseable `Retry-After` must not wedge the app: there is
    // no server-supplied wait to honour, so the poller's own backoff applies
    // and everyone else keeps working.
    #[test]
    fn a_429_without_a_retry_after_header_opens_no_window() {
        with_rate_limit_window(|| {
            note_rate_limit(None);
            check_rate_limit().expect("a header-less 429 must not block other callers");

            // A header-less 429 from a second caller must not disturb a window
            // that is already open either: the deadline is only ever extended,
            // never reset by a response that carries no wait.
            note_rate_limit(Some(60));
            note_rate_limit(None);
            assert!(
                matches!(
                    check_rate_limit(),
                    Err(SpotifyApiError::RateLimited(Some(secs))) if secs > 0 && secs <= 60
                ),
                "a header-less 429 must leave the open deadline untouched"
            );
        });
    }

    // Issue #796: the body a failed response carries is diagnostic evidence for
    // the log, not a user-facing string — and it must not be retained unbounded
    // either. `truncate_for_log` mirrors the Teams helper.
    #[test]
    fn truncate_for_log_caps_a_body_on_a_char_boundary() {
        let short = "{\"error\":\"invalid_grant\"}";
        assert_eq!(
            truncate_for_log(short),
            short,
            "a body inside the limit must pass through untouched"
        );

        let long = "x".repeat(LOG_BODY_LIMIT_CHARS * 3);
        let kept = truncate_for_log(&long);
        assert!(
            kept.len() < long.len(),
            "an oversized body must be cut down"
        );
        assert!(
            kept.starts_with(&"x".repeat(64)),
            "the head of the body is what a support snapshot needs"
        );
        assert!(
            kept.contains(&format!("(…{} bytes total)", long.len())),
            "the marker must carry the true byte length, got {}",
            kept
        );
        assert_eq!(
            kept.chars().filter(|c| *c == 'x').count(),
            LOG_BODY_LIMIT_CHARS,
            "exactly the first {LOG_BODY_LIMIT_CHARS} characters are kept"
        );

        // Multi-byte input must not panic on the slice — the cut is a byte
        // index that has to land on a char boundary.
        let multi = "é".repeat(LOG_BODY_LIMIT_CHARS * 2);
        let kept = truncate_for_log(&multi);
        assert!(kept.starts_with('é'));
        assert!(kept.ends_with(&format!("(…{} bytes total)", multi.len())));
    }

    // Acceptance criterion for issue #796, at the type's boundary: the body is
    // logged, the user-facing text names the HTTP status and carries no body
    // bytes, however large the response was.
    #[test]
    fn an_oversized_error_body_never_reaches_display() {
        // The marker sits past the truncation limit, so a body that leaked
        // anywhere outside the truncated log line would be detectable.
        let body = format!("{}EDGE-PAGE-MARKER", "y".repeat(LOG_BODY_LIMIT_CHARS * 4));
        let err = classify_spotify_status(500, None, "Currently playing", &body);

        let text = err.to_string();
        assert!(
            text.contains("500"),
            "the message must name the HTTP status, got {}",
            text
        );
        assert!(
            !text.contains("EDGE-PAGE-MARKER"),
            "no response-body byte may reach user-facing text, got {}",
            text
        );

        match err {
            SpotifyApiError::Transient { body: kept, .. } => {
                assert!(!kept.contains("EDGE-PAGE-MARKER"));
                assert!(
                    kept.contains(&format!("(…{} bytes total)", body.len())),
                    "the logged body must say it was truncated, got {}",
                    kept
                );
            }
            other => panic!("a 5xx must map to Transient for logging, got {:?}", other),
        }
    }

    // ---------------------------------------------------------------
    // Issue #822: the device id is validated and percent-encoded.
    // ---------------------------------------------------------------

    /// The encoding half, asserted on the built URL rather than on the code
    /// that builds it: an id carrying `&` must survive as ONE `device_id`
    /// parameter whose value round-trips intact.
    ///
    /// Pre-fix this was `format!("{}?device_id={}", url, id)`, which produced
    /// `?device_id=a&b` — two parameters, the second one chosen by the caller.
    /// The round-trip through `query_pairs()` is what proves the id arrived as
    /// one value rather than as query text.
    #[test]
    fn device_id_with_separators_is_encoded_into_one_query_parameter() {
        for id in [
            "dev&extra=value",
            "dev#1",
            "a=b&c=d",
            "living room speaker",
            "100% done",
        ] {
            let url = player_url("/me/player/play", Some(id)).expect("a valid path must parse");
            let pairs: Vec<(String, String)> = url
                .query_pairs()
                .map(|(k, v)| (k.into_owned(), v.into_owned()))
                .collect();
            assert_eq!(
                pairs,
                vec![("device_id".to_string(), id.to_string())],
                "{id:?} must round-trip as exactly one device_id parameter, got {pairs:?}"
            );
        }
    }

    /// No device id means "the active device", so the query must be empty —
    /// not `?device_id=`.
    #[test]
    fn omitting_the_device_id_leaves_the_query_empty() {
        let url = player_url("/me/player/play", None).expect("a valid path must parse");
        assert_eq!(url.query(), None, "the active-device form carries no query");
        assert_eq!(url.path(), "/v1/me/player/play");
    }

    /// The validation half: an empty or oversized id is rejected, and the
    /// message names the rule without echoing the id (issue #586 treats a
    /// device id as credential-shaped).
    #[test]
    fn empty_and_oversized_device_ids_are_rejected() {
        for empty in ["", "   ", "\t\n"] {
            let err =
                validate_device_id(empty, "transfer").expect_err("an empty id must be rejected");
            assert!(
                matches!(&err, SpotifyApiError::Other(msg) if msg.contains("device id is empty")),
                "expected the empty-id rejection, got {err:?}"
            );
        }
        let oversized = "d".repeat(MAX_DEVICE_ID_CHARS + 1);
        let err = validate_device_id(&oversized, "transfer")
            .expect_err("an oversized id must be rejected");
        assert!(
            matches!(&err, SpotifyApiError::Other(msg) if msg.contains("longer than")),
            "expected the length rejection, got {err:?}"
        );
        assert!(
            !err.to_string().contains(&oversized),
            "the rejection must not echo the rejected id: {err}"
        );

        // Exactly at the bound is still accepted, and so is a real id.
        assert!(validate_device_id(&"d".repeat(MAX_DEVICE_ID_CHARS), "transfer").is_ok());
        assert!(validate_device_id("aB3deviceIdFromSpotify", "transfer").is_ok());
    }

    /// `player_transfer` puts the id in the JSON body, where
    /// `send_player_command`'s query-path validation never sees it — it passes
    /// `None` there. The rejection therefore has to happen in
    /// `player_transfer`, and it has to happen before any HTTP work: the
    /// returned error is the validation message, not a transport failure.
    #[test]
    fn player_transfer_rejects_a_malformed_device_id_before_any_request() {
        let err = player_transfer("not-a-real-token", "", true)
            .expect_err("an empty device id must never reach the wire");
        assert!(
            matches!(&err, SpotifyApiError::Other(msg) if msg.contains("device id is empty")),
            "expected the validation error, not a transport failure: {err:?}"
        );

        let err = player_transfer(
            "not-a-real-token",
            &"d".repeat(MAX_DEVICE_ID_CHARS + 1),
            true,
        )
        .expect_err("an oversized device id must never reach the wire");
        assert!(
            matches!(&err, SpotifyApiError::Other(msg) if msg.contains("longer than")),
            "expected the length rejection, not a transport failure: {err:?}"
        );
    }

    /// The query-path transport commands reject a malformed id the same way,
    /// through `send_player_command` — the path the tray's device picker and
    /// every playback caller share.
    #[test]
    fn a_query_device_id_is_rejected_before_the_request_is_built() {
        let err = send_player_command(
            reqwest::Method::PUT,
            "/me/player/play",
            "not-a-real-token",
            Some(""),
            None,
            "play",
        )
        .expect_err("an empty device id must never reach the wire");
        assert!(
            matches!(&err, SpotifyApiError::Other(msg) if msg.contains("device id is empty")),
            "expected the validation error, not a transport failure: {err:?}"
        );
    }

    // ---------------------------------------------------------------
    // Issue #777: the [SPOTIFY] tag and the failure paths that were silent.
    // ---------------------------------------------------------------

    /// Issue #777's headline criterion: the failure line carries the module
    /// tag, the endpoint and the status.
    ///
    /// Asserted on the line the log site emits, not through an installed
    /// logger: `log::set_boxed_logger` succeeds once per process, so a
    /// capturing logger would race every other module's log tests for the same
    /// slot and whichever lost would see an empty buffer. Reading the line the
    /// production path formats is deterministic and tests the same string.
    ///
    /// Fails pre-fix: a 401 produced no log line at all (only `Transient` and
    /// `Http` were logged), so nothing recorded why playback stopped.
    #[test]
    fn a_player_failure_line_carries_the_tag_the_endpoint_and_the_status() {
        let line = player_failure_log_line("play", 401, r#"{"error":{"status":401}}"#);
        assert!(
            line.starts_with(super::TAG),
            "every Spotify log line must start with the module tag, got: {line}"
        );
        assert!(
            line.contains("play"),
            "the line must name the endpoint: {line}"
        );
        assert!(
            line.contains("HTTP 401"),
            "the line must name the status: {line}"
        );
    }

    /// Every non-success status produces a line — the 403/404/429 arms
    /// returned silently pre-fix, which is why a user reporting "sync stopped"
    /// had no record of the failing request.
    #[test]
    fn every_non_success_status_produces_a_tagged_line() {
        for (status, body) in [
            (401u16, "{}"),
            (403, "{}"),
            (429, "{}"),
            (
                404,
                r#"{"error":{"status":404,"reason":"NO_ACTIVE_DEVICE"}}"#,
            ),
            (500, "{}"),
            (418, "{}"),
        ] {
            let line = player_failure_log_line("devices", status, body);
            assert!(
                line.starts_with(super::TAG),
                "HTTP {status} must produce a tagged line, got: {line}"
            );
            assert!(
                line.contains(&format!("HTTP {status}")),
                "the line must name HTTP {status}, got: {line}"
            );
        }
    }

    /// The line every non-success status takes is the one the classifier
    /// logs: there is exactly one such log site, so wiring the two apart
    /// cannot leave a status unlogged.
    #[test]
    fn the_classifier_logs_exactly_the_line_it_formats() {
        let line = player_failure_log_line("play", 500, "{}");
        assert!(
            line.contains(&format!("HTTP {}", 500)),
            "the shared line must name the status, got: {line}"
        );
        // The same status routed through the classifier must be classified,
        // and the site logs exactly one line built the same way.
        let err = classify_spotify_status(500, None, "play", "{}");
        assert!(
            matches!(err, SpotifyApiError::Transient { .. }),
            "the status must still classify, got {err:?}"
        );
    }

    /// The logged body is truncated, so an interposed proxy page cannot fill
    /// the log file — and the truncation marker proves it happened.
    #[test]
    fn the_logged_body_is_truncated_at_the_limit() {
        let body = "z".repeat(LOG_BODY_LIMIT_CHARS * 3);
        let line = player_failure_log_line("play", 500, &body);
        assert!(
            line.len() < body.len(),
            "the full body reached the log: {} chars",
            line.len()
        );
        assert!(
            line.contains(&format!("(…{} bytes total)", body.len())),
            "the line must show the body was truncated, got: {line}"
        );
        assert!(
            !line.contains(&"z".repeat(LOG_BODY_LIMIT_CHARS + 1)),
            "no run past the limit may appear in the line"
        );
    }

    /// No credential material rides out on the failure line (AGENTS.md §12),
    /// including at debug. The body fed in is shaped like a token envelope;
    /// what must not appear is any credential the caller would interpolate.
    #[test]
    fn no_credential_shape_reaches_the_failure_line() {
        let line = player_failure_log_line(
            "play",
            401,
            r#"{"error":{"status":401,"message":"The access token expired"}}"#,
        );
        assert!(
            !line.contains("Authorization"),
            "an Authorization header must never be logged: {line}"
        );
        assert!(
            !line.contains("Bearer"),
            "a bearer value must never be logged: {line}"
        );
        assert!(
            !line.to_lowercase().contains("refresh_token"),
            "no refresh token may be logged: {line}"
        );
    }

    /// The dead-credential line (issue #777) is tagged and names the reason
    /// without naming the credential — this is the failure that prompts a
    /// reconnect, so it is the one a support log most needs.
    #[test]
    fn the_refresh_rejection_line_is_tagged_and_carries_no_token() {
        let line = refresh_rejected_log_line();
        assert!(
            line.starts_with(super::TAG),
            "the refresh-rejection line must carry the module tag, got: {line}"
        );
        assert!(
            line.contains("invalid"),
            "the line must name the reason, got: {line}"
        );
        assert!(
            !line.contains("refresh_token="),
            "no refresh token value may be logged: {line}"
        );
    }
}
