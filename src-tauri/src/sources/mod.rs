//! Playback source abstraction (issue #862).
//!
//! Before v5 every "what is playing?" read went through
//! `spotify::get_currently_playing`, which only ever returned Spotify data
//! and gated the read behind a Premium subscription. The `PlaybackSource`
//! trait hides that read behind a small surface so the poll loop and the
//! rules/formatting/gate pipeline speak to "now playing" through a stable
//! shape, and the OS media-session sources — Windows
//! `Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager`
//! and Linux's MPRIS / D-Bus — can take over for any audio app that
//! registers with the OS session manager.
//!
//! The trait's `NowPlaying` is intentionally **flat** — it has exactly the
//! same fields the existing `spotify::TrackInfo` exposes (artist, title,
//! album, album art URL, `is_playing`, `progress_ms`, `duration_ms`), which
//! is what `poll_once::process_track` and the rules/format/gate already
//! consume. A Spotify track, a YouTube-in-Chrome session on Windows, and a
//! `spotifyd` instance on Linux all converge on the same downstream path.
//!
//! Source selection lives in [`PlaybackSourceKind`] and is read from
//! `AppConfig.playback.source`. `Auto` resolves at runtime — see
//! [`resolve`] for the precedence rules. On macOS the only meaningful
//! source is Spotify (no public API exists for another app's now-playing);
//! that limitation is surfaced in `Onboarding.svelte` so the user is never
//! surprised by a silent no-op.

use std::fmt;

use serde::{Deserialize, Serialize};

#[cfg(target_os = "linux")]
pub mod mpris;
/// Pure, platform-independent session-selection policy shared by the OS
/// media-session sources (V6-15). Always compiled so it is tested on every
/// host, including the Linux CI boxes that cannot build the Windows source.
pub mod selection;
#[cfg(target_os = "windows")]
pub mod smc;
pub mod spotify;

/// Identifier of the source backing a particular poll. Surfaces in the
/// `SyncStatus` payload and the diagnostics snapshot so the user (and
/// support) can see which path a status was sourced from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PlaybackSourceId {
    Spotify,
    /// Windows `Windows.Media.Control` / SMTC.
    Smtc,
    /// Linux MPRIS over D-Bus (`org.mpris.MediaPlayer2.*`).
    Mpris,
}

impl fmt::Display for PlaybackSourceId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let label = match self {
            PlaybackSourceId::Spotify => "spotify",
            PlaybackSourceId::Smtc => "smtc",
            PlaybackSourceId::Mpris => "mpris",
        };
        f.write_str(label)
    }
}

/// The user-facing source selection in `AppConfig.playback.source`.
///
/// - `Spotify` — only the Spotify Web API path is consulted (the documented
///   pre-5.0 behaviour).
/// - `System` — only the OS media-session source (SMTC on Windows, MPRIS
///   on Linux). Falls back to "no track" on macOS.
/// - `Auto` — try the OS session first; if no session is registered or
///   the read fails on every call, fall back to Spotify. Spotify is the
///   documented terminal source on macOS.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[derive(ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub enum PlaybackSourceKind {
    #[default]
    Auto,
    Spotify,
    System,
}

impl fmt::Display for PlaybackSourceKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let label = match self {
            PlaybackSourceKind::Auto => "auto",
            PlaybackSourceKind::Spotify => "spotify",
            PlaybackSourceKind::System => "system",
        };
        f.write_str(label)
    }
}

/// What a particular source is willing to provide. The current
/// `NowPlaying` is flat, so every real source advertises the full set;
/// `Capabilities` is here so a future streaming-service source that
/// cannot tell us a duration (a live radio, say) can declare the gap and
/// the gate can stop relying on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SourceCaps {
    pub has_progress: bool,
    pub has_duration: bool,
    pub has_album_art: bool,
}

/// What the source reports for the latest poll.
///
/// The field set is **identical** to `spotify::TrackInfo` so the
/// unchanged status write path (`poll_once::process_track`) consumes it
/// without conversion beyond a `TrackInfo::from(now)`. Episode metadata
/// and `PlaybackContext` only exist for Spotify today and stay inside
/// `spotify::NowPlaying`; the trait is the layer the rest of the app
/// speaks, so it stays at the smallest surface.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NowPlaying {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_art_url: String,
    pub is_playing: bool,
    pub progress_ms: Option<u64>,
    pub duration_ms: u64,
}

/// A source read error.
///
/// `Other` carries a free-form message for logging only; callers decide
/// whether to retry, log and continue, or escalate to a reconnect prompt
/// by inspecting `kind`.
#[derive(Debug)]
pub enum SourceError {
    /// The source is not authenticated or the credentials are missing
    /// (no Spotify tokens, no `client_id`).
    Unauthenticated,
    /// A transport-level error the next poll might recover from
    /// (network blip, OS service not ready). The poll loop keeps the
    /// previous state and tries again.
    Transient(String),
    /// The source requires an action the user must take (re-auth,
    /// reconnect the device).
    Auth(String),
    /// Anything else. Free-form; for logging only.
    Other(String),
}

impl fmt::Display for SourceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SourceError::Unauthenticated => f.write_str("source is not authenticated"),
            SourceError::Transient(msg) => write!(f, "transient source error: {msg}"),
            SourceError::Auth(msg) => write!(f, "source auth required: {msg}"),
            SourceError::Other(msg) => write!(f, "source error: {msg}"),
        }
    }
}

impl std::error::Error for SourceError {}

/// Additive, optional session facts a source can report for the read-only
/// health probe (V6-15). Deliberately small: how many sessions the platform
/// enumerated, and which one answered — never metadata, never a title.
///
/// The trait method that returns this has a default of `None`, so every
/// existing source (and every test fake) keeps compiling untouched.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProbeDetails {
    /// Sessions the platform reported on the last poll (`org.mpris.MediaPlayer2.*`
    /// names on Linux, SMTC sessions on Windows). Counts every session the
    /// platform registered, including any session skipped from selection for
    /// lacking a stable key (e.g. an SMTC session with no
    /// `SourceAppUserModelId`).
    pub player_count: Option<u32>,
    /// Stable key of the session that answered the last poll — the MPRIS
    /// well-known bus name or the SMTC app id. `None` when nothing answered.
    pub selected: Option<String>,
}

impl ProbeDetails {
    /// Session facts for a poll that enumerated `player_count` registered
    /// platform sessions and selected `selected` (stable key) if any.
    /// `player_count` is the raw platform registry size, never the count of
    /// candidates that survived stable-key validation.
    pub fn from_enumeration(player_count: u32, selected: Option<String>) -> Self {
        Self {
            player_count: Some(player_count),
            selected,
        }
    }
}

/// A source of "what is playing" data.
///
/// Implementations are stateless across polls except for whatever
/// caching/ETag the underlying transport requires (`last_etag` for
/// Spotify's `If-None-Match` round-trip, the OS session handle on
/// Windows/Linux, etc.). The trait is `Send + Sync` so a single
/// `Box<dyn PlaybackSource>` can live behind the polling thread.
///
/// `Any` is a super-trait so the poll loop can downcast a
/// `Box<dyn PlaybackSource>` to its concrete type when it needs
/// Spotify-only hooks (the access-token push before each poll).
pub trait PlaybackSource: Send + Sync + std::any::Any {
    /// Read the current "now playing" snapshot.
    ///
    /// `Ok(None)` is "nothing is playing" — the poll loop surfaces it as
    /// the no-track path; it is NOT an error.
    fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError>;

    /// What this source can answer. Drives the gate's willingness to
    /// rely on the source — see the live-radio note on [`SourceCaps`].
    fn capabilities(&self) -> SourceCaps;

    /// Stable identifier for diagnostics / logs.
    fn id(&self) -> PlaybackSourceId;

    /// Mark this source's credentials as no longer valid (a re-auth, a
    /// token-store clear, a user-facing reconnect). The source must
    /// drop its ETag / cached `NowPlaying` so the next poll cannot
    /// surface data from the previous user. Default implementation is a
    /// no-op; `SpotifySource` overrides to clear its 304 cache.
    fn invalidate(&mut self) {}

    /// True iff the most recent successful `poll` returned the same
    /// item as the previous one. Spotify sets this on a 304 Not
    /// Modified (`If-None-Match` round-trip); the OS sources leave it
    /// at the default `false` because every query is a fresh read.
    /// The poll loop uses this hint to take the unchanged-track fast
    /// path (skip `process_track`, re-arm the presence session,
    /// sleep for the polling interval rather than the track-end
    /// window). Default: `false`.
    fn last_poll_was_not_modified(&self) -> bool {
        false
    }

    /// Downcast hook used by the poll loop to push the latest access
    /// token into a `SpotifySource`. Default returns `None`; the
    /// Spotify impl downcasts `self`.
    fn as_any_mut(&mut self) -> &mut dyn std::any::Any;

    /// Enumerated-session facts from the most recent poll, for the read-only
    /// source-health probe (V6-15). Default `None`: a source that has nothing
    /// useful to say about sessions simply omits it, and the health report
    /// stays truthful rather than inventing a count.
    fn last_probe_details(&self) -> Option<ProbeDetails> {
        None
    }
}

/// `NowPlaying → TrackInfo` is the only conversion the poll loop needs:
/// the existing `process_track` keeps its signature, and the trait
/// return value lands directly in the field set it already speaks. The
/// Spotify-only fields (`volume_percent` / `supports_volume` /
/// `actions`, all added by issue #871 for the active device) are
/// `None` here — the system sources do not surface them and the
/// Spotify source's rich `NowPlaying` already carries the values, which
/// the inner `get_currently_playing` body still populates when the
/// Spotify source is the one whose `NowPlaying` round-trips. The trait
/// flattens to the documented 1:1 set; the device fields stay on the
/// Spotify source's own data path.
impl From<&NowPlaying> for crate::spotify::TrackInfo {
    fn from(np: &NowPlaying) -> Self {
        Self {
            title: np.title.clone(),
            artist: np.artist.clone(),
            album: np.album.clone(),
            album_art_url: np.album_art_url.clone(),
            is_playing: np.is_playing,
            progress_ms: np.progress_ms,
            duration_ms: np.duration_ms,
            volume_percent: None,
            supports_volume: None,
            actions: None,
        }
    }
}

impl From<NowPlaying> for crate::spotify::TrackInfo {
    fn from(np: NowPlaying) -> Self {
        Self::from(&np)
    }
}

/// Construct a per-poll source from the user-facing config and platform.
///
/// `Spotify` — always returns a `SpotifySource` wrapped in the trait
/// object. The Spotify source owns its ETag cache; the access token is
/// pushed into it via `SpotifySource::set_access_token` before each poll
/// (see [`poll_once::run_inner`]).
///
/// `System` — Windows and Linux return the OS media-session source
/// (`SmcSource` / `MprisSource`). macOS has no OS source; the factory
/// returns `None`, and the poll loop surfaces the "no track" state.
///
/// `Auto` — the documented default. The factory returns a custom
/// `AutoSource` that prefers the OS source on the first poll and falls
/// back to the Spotify source when the OS source reports "no session"
/// or fails. The Spotify source inside the wrapper is the same object
/// the `Spotify` mode would have used; the caller pushes the access
/// token into it via the wrapper's `set_spotify_access_token` helper
/// before each poll.
pub fn build_source(kind: PlaybackSourceKind) -> Option<Box<dyn PlaybackSource>> {
    match kind {
        PlaybackSourceKind::Spotify => Some(Box::new(spotify::SpotifySource::new())),
        PlaybackSourceKind::System => build_system_source(),
        PlaybackSourceKind::Auto => Some(Box::new(AutoSource::new())),
    }
}

/// Build the OS media-session source for the current target. `None` on
/// macOS (no public API for another app's now-playing — issue #862).
#[cfg(target_os = "windows")]
fn build_system_source() -> Option<Box<dyn PlaybackSource>> {
    Some(Box::new(smc::SmcSource::new()))
}

#[cfg(target_os = "linux")]
fn build_system_source() -> Option<Box<dyn PlaybackSource>> {
    Some(Box::new(mpris::MprisSource::new()))
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn build_system_source() -> Option<Box<dyn PlaybackSource>> {
    None
}

/// Stable name of the running platform for the source-health report.
pub fn platform_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        "other"
    }
}

/// Whether this platform has an OS media-session playback source
/// (SMTC on Windows, MPRIS on Linux). macOS has no public API for
/// another app's now-playing, so it truthfully reports unsupported.
pub fn system_source_supported() -> bool {
    cfg!(any(target_os = "windows", target_os = "linux"))
}

/// Diagnostic id of the OS source this platform would use, or `None`
/// when the platform has no supported one.
pub fn system_source_id() -> Option<PlaybackSourceId> {
    #[cfg(target_os = "windows")]
    {
        Some(PlaybackSourceId::Smtc)
    }
    #[cfg(target_os = "linux")]
    {
        Some(PlaybackSourceId::Mpris)
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        None
    }
}

/// Which source `Auto` consults first on this platform: the OS source
/// when supported, otherwise Spotify (the documented macOS terminal
/// source).
pub fn auto_consults_first() -> PlaybackSourceId {
    system_source_id().unwrap_or(PlaybackSourceId::Spotify)
}

/// Result state of a read-only source probe.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SystemProbeState {
    Ready,
    NoSession,
    Unsupported,
    Error,
}

/// Outcome of probing one source without mutating app/poll state.
///
/// V6-15 adds the two optional session facts so the health report (and the
/// Now page's source chip) can say *how many* sessions the platform had and
/// *which one* answered, instead of only "ready / no session".
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SystemProbeOutcome {
    pub state: SystemProbeState,
    pub detail: Option<String>,
    pub player_count: Option<u32>,
    pub selected: Option<String>,
}

impl SystemProbeOutcome {
    /// A state-and-detail outcome with no session facts. Used by the
    /// unsupported and spawn-failure paths, where no enumeration happened.
    pub fn state_only(state: SystemProbeState, detail: Option<String>) -> Self {
        Self {
            state,
            detail,
            player_count: None,
            selected: None,
        }
    }
}

/// Timeout for the live OS media-session probe. The poll itself runs on
/// a dedicated thread and the caller waits at most this long, so a
/// wedged D-Bus/SMTC call cannot hang the command or the test suite.
pub const SYSTEM_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(1500);

/// One in-flight live OS probe worker at most (see [`probe_system_source_with`]).
static SYSTEM_PROBE_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Keep probe details safe and bounded: no huge raw error dumps, no
/// control characters that could break a log line or JSON surface. The
/// result is at most `MAX_CHARS` characters including any trailing ellipsis.
pub fn safe_probe_detail(detail: &str) -> String {
    const MAX_CHARS: usize = 160;
    let mut out = String::new();
    let mut truncated = false;
    for ch in detail.chars() {
        // Keep one character in reserve for the ellipsis.
        if out.chars().count() >= MAX_CHARS - 1 {
            truncated = true;
            break;
        }
        if ch.is_control() || ch.is_whitespace() {
            if !out.ends_with(' ') {
                out.push(' ');
            }
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim();
    if truncated {
        format!("{trimmed}…")
    } else {
        trimmed.to_string()
    }
}

/// Probe the platform OS media-session source with one bounded,
/// read-only poll. On an unsupported platform (macOS) this reports
/// `Unsupported` without attempting any read — never faked.
///
/// Single-flight: at most one live OS probe worker can be alive at a time.
/// A wedged D-Bus/SMTC call cannot be cancelled, so a worker that outlives
/// the timeout stays detached until it returns; a further call meanwhile
/// reports "already in progress" instead of spawning another thread, so
/// repeated health checks cannot accumulate threads. The flag is cleared by
/// the worker itself when it finishes (or immediately if the source cannot
/// be built / the thread cannot start).
pub fn probe_system_source() -> SystemProbeOutcome {
    probe_system_source_with(build_system_source, SYSTEM_PROBE_TIMEOUT)
}

/// Single-flight wrapper behind [`probe_system_source`]. The source builder
/// and timeout are parameters so tests can drive the in-flight flag
/// deterministically (concurrent rejection, timeout leaving the flag held
/// until the worker returns, and release on completion/error/unsupported).
pub(crate) fn probe_system_source_with<F>(
    build: F,
    timeout: std::time::Duration,
) -> SystemProbeOutcome
where
    F: FnOnce() -> Option<Box<dyn PlaybackSource>>,
{
    use std::sync::atomic::Ordering;
    if SYSTEM_PROBE_IN_FLIGHT.swap(true, Ordering::SeqCst) {
        return SystemProbeOutcome::state_only(
            SystemProbeState::Error,
            Some("a system source probe is already in progress".to_string()),
        );
    }
    let built = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(build)) {
        Ok(built) => built,
        Err(_) => {
            SYSTEM_PROBE_IN_FLIGHT.store(false, Ordering::SeqCst);
            return SystemProbeOutcome::state_only(
                SystemProbeState::Error,
                Some("source probe builder panicked".to_string()),
            );
        }
    };
    match built {
        None => {
            SYSTEM_PROBE_IN_FLIGHT.store(false, Ordering::SeqCst);
            SystemProbeOutcome::state_only(
                SystemProbeState::Unsupported,
                Some("OS media-session source is not available on this platform".into()),
            )
        }
        Some(source) => probe_with_source_inner(source, timeout, move || {
            SYSTEM_PROBE_IN_FLIGHT.store(false, Ordering::SeqCst);
        }),
    }
}

/// Seam behind [`probe_system_source`]: `None` is the unsupported-platform
/// answer (macOS), `Some(source)` gets one bounded poll. Test-only now that
/// production goes through the single-flight wrapper.
#[cfg(test)]
pub(crate) fn probe_optional_system_source(
    source: Option<Box<dyn PlaybackSource>>,
    timeout: std::time::Duration,
) -> SystemProbeOutcome {
    match source {
        None => SystemProbeOutcome::state_only(
            SystemProbeState::Unsupported,
            Some("OS media-session source is not available on this platform".into()),
        ),
        Some(source) => probe_with_source(source, timeout),
    }
}

/// Probe an already-constructed source with a bounded wait. Kept as a
/// test-only seam so unit tests can drive every state with a fake source
/// and no real D-Bus/SMTC/network.
#[cfg(test)]
pub(crate) fn probe_with_source(
    source: Box<dyn PlaybackSource>,
    timeout: std::time::Duration,
) -> SystemProbeOutcome {
    probe_with_source_inner(source, timeout, || {})
}

/// Calls `on_done` exactly once when dropped, so a worker thread that was
/// spawned (or whose spawn failed) always releases any in-flight flag.
struct DoneGuard<F: FnOnce()>(Option<F>);

impl<F: FnOnce()> Drop for DoneGuard<F> {
    fn drop(&mut self) {
        if let Some(f) = self.0.take() {
            f();
        }
    }
}

fn probe_with_source_inner<F>(
    mut source: Box<dyn PlaybackSource>,
    timeout: std::time::Duration,
    on_done: F,
) -> SystemProbeOutcome
where
    F: FnOnce() + Send + 'static,
{
    let (tx, rx) = std::sync::mpsc::channel();
    // The guard lives inside the closure: if `spawn` fails the closure is
    // dropped, and the guard releases the in-flight flag just as it does
    // when the worker finishes.
    let done = DoneGuard(Some(on_done));
    let spawned = std::thread::Builder::new()
        .name("source-probe".to_string())
        .spawn(move || {
            let done_guard = done;
            let outcome =
                match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| source.poll())) {
                    Ok(Ok(Some(_))) => SystemProbeOutcome {
                        state: SystemProbeState::Ready,
                        detail: None,
                        ..SystemProbeOutcome::state_only(SystemProbeState::Ready, None)
                    },
                    Ok(Ok(None)) => SystemProbeOutcome {
                        state: SystemProbeState::NoSession,
                        detail: Some("no active media session".to_string()),
                        ..SystemProbeOutcome::state_only(SystemProbeState::NoSession, None)
                    },
                    Ok(Err(err)) => SystemProbeOutcome::state_only(
                        SystemProbeState::Error,
                        Some(safe_probe_detail(&err.to_string())),
                    ),
                    Err(_) => SystemProbeOutcome::state_only(
                        SystemProbeState::Error,
                        Some("source probe panicked".to_string()),
                    ),
                };
            // V6-15: the session facts are only meaningful when the poll
            // actually ran, so they are merged after the state is decided —
            // and only for the two "the source answered" states.
            let outcome = match outcome.state {
                SystemProbeState::Ready | SystemProbeState::NoSession => {
                    match source.last_probe_details() {
                        Some(details) => SystemProbeOutcome {
                            player_count: details.player_count,
                            selected: details.selected,
                            ..outcome
                        },
                        None => outcome,
                    }
                }
                SystemProbeState::Unsupported | SystemProbeState::Error => outcome,
            };
            // Release the in-flight flag BEFORE the answer is delivered. The
            // flag is a single-flight guard, so a caller that already holds an
            // outcome must never be rejected by a flag that is still set for
            // the width of this closure's epilogue — that window is invisible
            // in production but observable, and flaky, from a test (or any
            // caller) that probes twice back to back.
            drop(done_guard);
            let _ = tx.send(outcome);
        });
    if spawned.is_err() {
        return SystemProbeOutcome::state_only(
            SystemProbeState::Error,
            Some("could not start source probe thread".to_string()),
        );
    }
    match rx.recv_timeout(timeout) {
        Ok(outcome) => outcome,
        Err(_) => SystemProbeOutcome::state_only(
            SystemProbeState::Error,
            Some(format!(
                "source probe timed out after {} ms",
                timeout.as_millis()
            )),
        ),
    }
}

/// Poll `source` once and report which concrete source produced a
/// track. `None` when nothing was playing or the read errored. For
/// `AutoSource` the answered id comes from its last-poll record; every
/// other source reports its stable id.
pub fn poll_with_answered_id(
    source: &mut dyn PlaybackSource,
) -> (
    Result<Option<NowPlaying>, SourceError>,
    Option<PlaybackSourceId>,
) {
    let result = source.poll();
    let answered = match &result {
        Ok(Some(_)) => {
            if let Some(auto) = source.as_any_mut().downcast_ref::<AutoSource>() {
                auto.last_answered_id()
            } else {
                Some(source.id())
            }
        }
        _ => None,
    };
    (result, answered)
}

/// Push a Spotify access token into whichever source kind embeds a
/// Spotify source. System sources ignore it. Used by the dry-run
/// command; the live poll loop has the same downcast shape in
/// `polling/iteration.rs`.
pub fn set_spotify_access_token(source: &mut dyn PlaybackSource, token: Option<String>) {
    if let Some(spotify_src) = source.as_any_mut().downcast_mut::<spotify::SpotifySource>() {
        spotify_src.set_access_token(token);
    } else if let Some(auto_src) = source.as_any_mut().downcast_mut::<AutoSource>() {
        auto_src.set_spotify_access_token(token);
    }
}

/// `AutoSource` — the `Auto` mode wrapper. Holds the OS source (when
/// the platform has one) and a Spotify source, prefers the OS source
/// per the documented runtime fallback rules.
///
/// The trait object carries both inner sources so the poll loop can
/// reach the Spotify one through the `as_spotify_mut` downcast and
/// push the latest access token into it before each poll.
pub struct AutoSource {
    system: Option<Box<dyn PlaybackSource>>,
    spotify: Box<dyn PlaybackSource>,
    /// True when the poll loop has pushed a non-empty Spotify access token.
    /// V6-13: Spotify is optional, so when there is no session the Auto
    /// wrapper must report `Ok(None)` (nothing playing) after an OS `Ok(None)`
    /// instead of falling into `SpotifySource`'s `Unauthenticated` error on
    /// every idle poll.
    spotify_token_available: bool,
    /// Which inner source answered the most recent poll with a track.
    /// `None` after "no track" or an error. Drives the read-only
    /// Test-my-status `source_id`; `id()` stays the documented Spotify
    /// diagnostic id.
    last_answered_id: Option<PlaybackSourceId>,
}

impl AutoSource {
    pub fn new() -> Self {
        Self {
            system: build_system_source(),
            spotify: Box::new(spotify::SpotifySource::new()),
            spotify_token_available: false,
            last_answered_id: None,
        }
    }

    /// Test seam: construct an `AutoSource` from injected sources so
    /// the Auto fallback order can be driven deterministically.
    #[cfg(test)]
    pub(crate) fn with_sources(
        system: Option<Box<dyn PlaybackSource>>,
        spotify: Box<dyn PlaybackSource>,
    ) -> Self {
        Self {
            system,
            spotify,
            spotify_token_available: false,
            last_answered_id: None,
        }
    }

    /// Push the latest Spotify access token into the embedded Spotify
    /// source. The poll loop calls this before every iteration; system
    /// sources do not need it. Passing `None` (or an empty token) records
    /// that there is no Spotify session, so `poll` short-circuits the Spotify
    /// fallback to `Ok(None)`.
    pub fn set_spotify_access_token(&mut self, token: Option<String>) {
        self.spotify_token_available = token.as_deref().is_some_and(|t| !t.is_empty());
        if let Some(spotify_src) = self
            .spotify
            .as_any_mut()
            .downcast_mut::<spotify::SpotifySource>()
        {
            spotify_src.set_access_token(token);
        }
    }

    /// Which inner source answered the most recent poll with a track.
    pub fn last_answered_id(&self) -> Option<PlaybackSourceId> {
        self.last_answered_id
    }
}

impl Default for AutoSource {
    fn default() -> Self {
        Self::new()
    }
}

impl PlaybackSource for AutoSource {
    fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError> {
        // Prefer the OS source. A `Some` from the OS source is the
        // authoritative answer — the user's intent is to read what the
        // OS reports. `Ok(None)` ("no session") and any error fall
        // through to the Spotify source, which has its own auth and
        // error surface.
        self.last_answered_id = None;
        if let Some(system) = self.system.as_mut() {
            match system.poll() {
                Ok(Some(np)) => {
                    self.last_answered_id = Some(system.id());
                    return Ok(Some(np));
                }
                Ok(None) => {
                    log::debug!(
                        "[SOURCES] AutoSource: system returned no track, falling back to Spotify"
                    );
                }
                Err(e) => {
                    log::debug!(
                        "[SOURCES] AutoSource: system poll failed ({}), falling back to Spotify",
                        e
                    );
                }
            }
        }
        if !self.spotify_token_available {
            log::debug!(
                "[SOURCES] AutoSource: no Spotify session/token, returning no track instead of Unauthenticated"
            );
            return Ok(None);
        }
        match self.spotify.poll() {
            Ok(Some(np)) => {
                self.last_answered_id = Some(self.spotify.id());
                Ok(Some(np))
            }
            // Defensive: if the token disappeared between polls, the Spotify
            // fallback is a missing optional provider — not a failed poll.
            Err(SourceError::Unauthenticated) => Ok(None),
            other => other,
        }
    }

    fn capabilities(&self) -> SourceCaps {
        // The OS source's capabilities are richer (progress + duration
        // on Windows, album art on every platform). The Spotify fallback
        // covers what the OS cannot answer, so the union is the right
        // answer — the gate falls back to Spotify whenever the OS
        // source's capabilities are insufficient.
        let system_caps = self
            .system
            .as_ref()
            .map(|s| s.capabilities())
            .unwrap_or(SourceCaps {
                has_progress: false,
                has_duration: false,
                has_album_art: false,
            });
        SourceCaps {
            has_progress: system_caps.has_progress,
            has_duration: system_caps.has_duration,
            has_album_art: system_caps.has_album_art,
        }
    }

    fn id(&self) -> PlaybackSourceId {
        // Diagnostic ID: report whichever source answered the last
        // poll. The trait cannot return two ids; the system source is
        // the primary in Auto, Spotify the fallback. The poll loop logs
        // the actual answered id when it has the per-source answer.
        PlaybackSourceId::Spotify
    }

    fn invalidate(&mut self) {
        if let Some(system) = self.system.as_mut() {
            system.invalidate();
        }
        self.spotify.invalidate();
        self.last_answered_id = None;
    }

    fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
        self
    }
}

// `pub(crate)` so `crate::sources::tests::FakePlaybackSource` is
// reachable from `poll_once.rs`'s own test module — the acceptance test
// for issue #862 lives next to `process_track` so it can drive the fake
// through the unchanged status write path end-to-end. The `#[cfg(test)]`
// guard still strips the whole module from release builds.
#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A test-only `PlaybackSource` whose answer is a static
    /// `Vec<Result<Option<NowPlaying>, SourceError>>` consumed in order.
    /// Used by the acceptance test that drives a fake track through the
    /// unchanged status write path (issue #862). Declared in a
    /// `#[cfg(test)] mod tests` so it never reaches release builds; the
    /// module itself is `pub(crate)` so `crate::sources::tests::FakePlaybackSource`
    /// is reachable from `poll_once.rs`'s own test module, which is the
    /// home of the end-to-end acceptance test.
    pub(crate) struct FakePlaybackSource {
        pub id: PlaybackSourceId,
        pub responses: std::sync::Mutex<Vec<Result<Option<NowPlaying>, SourceError>>>,
    }

    impl FakePlaybackSource {
        pub(crate) fn new(id: PlaybackSourceId) -> Self {
            Self {
                id,
                responses: std::sync::Mutex::new(Vec::new()),
            }
        }

        pub(crate) fn push(&self, response: Result<Option<NowPlaying>, SourceError>) {
            self.responses
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(response);
        }
    }

    impl PlaybackSource for FakePlaybackSource {
        fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError> {
            let mut q = self.responses.lock().unwrap_or_else(|e| e.into_inner());
            if q.is_empty() {
                // Default to "nothing is playing" once the scripted
                // responses run out — that is the steady-state behaviour
                // the acceptance test asserts after the single scripted
                // track.
                Ok(None)
            } else {
                q.remove(0)
            }
        }

        fn capabilities(&self) -> SourceCaps {
            SourceCaps {
                has_progress: true,
                has_duration: true,
                has_album_art: true,
            }
        }

        fn id(&self) -> PlaybackSourceId {
            self.id
        }

        fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
            self
        }
    }

    /// The health-probe count reports the raw enumerated session count,
    /// including sessions skipped from candidate selection: a platform with
    /// registered sessions but no selectable candidate still reports those
    /// registered players (never `Some(0)`).
    #[test]
    fn probe_details_count_every_registered_session_including_skipped_ones() {
        let none_selected = ProbeDetails::from_enumeration(2, None);
        assert_eq!(none_selected.player_count, Some(2));
        assert_eq!(none_selected.selected, None);

        let selected = ProbeDetails::from_enumeration(3, Some("Spotify.exe".to_string()));
        assert_eq!(selected.player_count, Some(3));
        assert_eq!(selected.selected.as_deref(), Some("Spotify.exe"));

        let zero = ProbeDetails::from_enumeration(0, None);
        assert_eq!(zero.player_count, Some(0));
    }

    /// The fake's `NowPlaying` must serialise back into a `TrackInfo`
    /// field-for-field — the whole point of the flat shape. This is the
    /// small unit-level proof the larger poll-loop test relies on.
    /// V6-13: a Teams-only install (no Spotify tokens) in Auto mode with an
    /// OS source answering `Ok(None)` must treat that as "nothing playing",
    /// not as a Spotify `Unauthenticated` failure that warns every poll.
    #[test]
    fn auto_source_without_spotify_session_returns_no_track_when_os_has_none() {
        let sys = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        sys.push(Ok(None));
        let mut auto =
            AutoSource::with_sources(Some(Box::new(sys)), Box::new(spotify::SpotifySource::new()));
        auto.set_spotify_access_token(None);
        assert!(
            matches!(auto.poll(), Ok(None)),
            "no Spotify session + OS idle must be Ok(None), not Unauthenticated"
        );

        // Empty token (the old placeholder shape) must behave the same.
        let sys = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        sys.push(Ok(None));
        let mut auto =
            AutoSource::with_sources(Some(Box::new(sys)), Box::new(spotify::SpotifySource::new()));
        auto.set_spotify_access_token(Some(String::new()));
        assert!(
            matches!(auto.poll(), Ok(None)),
            "an empty Spotify token must be treated as no session"
        );
    }

    #[test]
    fn now_playing_maps_one_to_one_onto_track_info() {
        use crate::spotify::TrackInfo;
        let np = NowPlaying {
            title: "Bohemian Rhapsody".into(),
            artist: "Queen".into(),
            album: "A Night at the Opera".into(),
            album_art_url: "https://example.com/art.jpg".into(),
            is_playing: true,
            progress_ms: Some(42_000),
            duration_ms: 355_000,
        };
        let track: TrackInfo = (&np).into();
        assert_eq!(track.title, np.title);
        assert_eq!(track.artist, np.artist);
        assert_eq!(track.album, np.album);
        assert_eq!(track.album_art_url, np.album_art_url);
        assert_eq!(track.is_playing, np.is_playing);
        assert_eq!(track.progress_ms, np.progress_ms);
        assert_eq!(track.duration_ms, np.duration_ms);
    }
}
