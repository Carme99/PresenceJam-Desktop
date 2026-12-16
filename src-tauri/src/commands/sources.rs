//! Playback-source health and read-only Test-my-status commands (V6-07 PR 1).
//!
//! These commands back the two-step local-first onboarding experience:
//!
//! - `get_source_health` probes the platform OS media-session source (SMTC
//!   on Windows, MPRIS on Linux — unreported/unsupported on macOS) with one
//!   bounded, read-only read, and reports Spotify's local configuration
//!   state (client id + token presence) without a network call.
//! - `test_status` is a dry run: it reads now-playing through the configured
//!   `playback.source` (honouring Auto/Spotify/System and the existing Auto
//!   fallback order), renders the exact Teams status string through the same
//!   formatter/profanity path the poll loop uses, and reports whether Teams
//!   credentials are present. It NEVER posts to Teams, never writes
//!   presence/history/poll state, never mutates config, never persists
//!   tokens and never touches the write path.
//!
//! Both commands are read-only and main-window-only (the onboarding flow is
//! a main-window surface); both offload their blocking source probes to the
//! blocking pool.

use std::sync::Arc;

use crate::config::AppConfig;
use crate::sources::{self, PlaybackSource, PlaybackSourceKind, SourceError, SystemProbeState};
use serde::Serialize;

/// Log tag prefix for this submodule (issue #79 item 3).
const CMD: &str = "[CMD.SOURCES]";

/// Wire state for a source probe. `Unsupported` is macOS's truthful answer
/// for the OS media-session source; `NotConfigured` is Spotify's answer when
/// its client id or account session is missing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub enum SourceHealthState {
    Ready,
    NoSession,
    Unsupported,
    NotConfigured,
    Error,
}

/// Health of the platform OS media-session source (SMTC / MPRIS).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct SourceProbeHealth {
    pub state: SourceHealthState,
    /// `smtc` / `mpris` when the platform supports an OS source, else null.
    pub source_id: Option<String>,
    /// Short, safe diagnostic detail (bounded; never a raw error dump).
    pub detail: Option<String>,
    /// V6-15: sessions the platform enumerated on the probe's poll
    /// (`org.mpris.MediaPlayer2.*` names, SMTC sessions). Counts every
    /// session the platform registered, including sessions skipped from
    /// selection for lacking a stable key. Null when the probe could not
    /// enumerate at all (unsupported platform, transport error). A count of
    /// `0` is a real answer: the bus/session manager exists and has no
    /// players.
    pub player_count: Option<u32>,
    /// V6-15: stable key of the session that answered the probe — the MPRIS
    /// well-known bus name or the SMTC app id. Null when nothing answered.
    pub selected: Option<String>,
}

/// Local Spotify source health. Deliberately reports only presence booleans
/// and a state — never token or secret values, and makes no network call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct SpotifySourceHealth {
    pub state: SourceHealthState,
    /// True only when both a client id and a stored account session exist.
    pub configured: bool,
    pub client_id_present: bool,
    pub tokens_present: bool,
    pub detail: Option<String>,
}

/// Complete source-health report returned by `get_source_health`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct SourceHealthReport {
    pub platform: String,
    pub system_source_supported: bool,
    pub system: SourceProbeHealth,
    pub spotify: SpotifySourceHealth,
    pub configured_source: PlaybackSourceKind,
    /// Which source `Auto` would consult first on this platform
    /// (`smtc` / `mpris` / `spotify`).
    pub auto_consults_first: String,
}

/// Machine-readable outcome of the Test-my-status dry run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub enum TestStatusCode {
    Ok,
    NoTrack,
    SourceUnavailable,
    TeamsNotConnected,
    /// Playback is paused and clear-on-pause would post the paused placeholder
    /// (or nothing when clear-on-pause is off — then `status_text` is empty
    /// and `ok` is false).
    Paused,
    /// Local rules (quiet hours or a track rule with no replacement) would
    /// suppress the status right now — the real write path posts nothing.
    Suppressed,
    Error,
}

/// Track summary carried by the Test-my-status result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct TestStatusTrack {
    pub title: String,
    pub artist: String,
}

/// Result of the read-only Test-my-status dry run. `ok` is true only when a
/// track/status was produced AND Teams credentials are present.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct TestStatusResult {
    pub ok: bool,
    /// Exact Teams status string that would be posted. Empty when no track
    /// or source was available, or when a local rule suppresses the write.
    pub status_text: String,
    /// Which concrete source answered (`spotify` / `smtc` / `mpris`), or
    /// null when nothing answered.
    pub source_id: Option<String>,
    pub track: Option<TestStatusTrack>,
    pub teams_ready: bool,
    pub code: TestStatusCode,
    /// True when the matched local rule (quiet hours or a track rule with no
    /// replacement) suppresses the write: nothing would be posted.
    pub suppressed: bool,
    /// Local rule-gate reason token (`quiet-hours` / `track-rule`) when a
    /// rule matched, or null.
    pub gate_reason: Option<String>,
    pub message: Option<String>,
}

/// Read the current effective config snapshot from app state. Read-only:
/// does not touch the keychain, disk, or config permissions. The snapshot is
/// loaded at startup (`setup_config`), so it is present in normal operation;
/// a `None` here simply means no config is available yet and callers fall
/// back to compiled-in defaults.
fn config_for(state: &crate::AppState) -> Option<Arc<AppConfig>> {
    state.snapshot_effective()
}

/// Map the internal probe state onto the wire state.
fn map_probe_state(state: SystemProbeState) -> SourceHealthState {
    match state {
        SystemProbeState::Ready => SourceHealthState::Ready,
        SystemProbeState::NoSession => SourceHealthState::NoSession,
        SystemProbeState::Unsupported => SourceHealthState::Unsupported,
        SystemProbeState::Error => SourceHealthState::Error,
    }
}

/// Pure Spotify source-health projection from local presence booleans.
/// `error` is an injected seam for deterministic tests; production passes
/// `None` because the probe performs no network call and cannot fail.
pub(crate) fn build_spotify_health(
    client_id_present: bool,
    tokens_present: bool,
    error: Option<String>,
) -> SpotifySourceHealth {
    if let Some(error) = error {
        return SpotifySourceHealth {
            state: SourceHealthState::Error,
            configured: false,
            client_id_present,
            tokens_present,
            detail: Some(sources::safe_probe_detail(&error)),
        };
    }
    let configured = client_id_present && tokens_present;
    let (state, detail) = if configured {
        (SourceHealthState::Ready, None)
    } else {
        let detail = match (client_id_present, tokens_present) {
            (false, false) => "Spotify client id and account are not configured",
            (false, true) => "Spotify client id is not configured",
            (true, false) => "Spotify account is not connected",
            (true, true) => unreachable!("configured is true when both are present"),
        };
        (SourceHealthState::NotConfigured, Some(detail.to_string()))
    };
    SpotifySourceHealth {
        state,
        configured,
        client_id_present,
        tokens_present,
        detail,
    }
}

/// Pure source-health assembly from the injected probe outcome so every
/// state can be covered deterministically without D-Bus/SMTC/network.
pub(crate) fn build_source_health(
    config: Option<Arc<AppConfig>>,
    client_id_present: bool,
    tokens_present: bool,
    system_probe: sources::SystemProbeOutcome,
    spotify_error: Option<String>,
) -> SourceHealthReport {
    let system_state = map_probe_state(system_probe.state);
    let expected_id = sources::system_source_id().map(|id| id.to_string());
    // V6-15: the session facts only travel with a state that actually polled
    // the platform. An unsupported/errored probe reports null rather than a
    // default count, so the UI can never show "0 players" for "did not look".
    let looked = matches!(
        system_state,
        SourceHealthState::Ready | SourceHealthState::NoSession
    );
    let system = SourceProbeHealth {
        state: system_state,
        source_id: if system_state == SourceHealthState::Unsupported {
            None
        } else {
            expected_id
        },
        detail: system_probe.detail,
        player_count: if looked {
            system_probe.player_count
        } else {
            None
        },
        selected: if looked { system_probe.selected } else { None },
    };
    let configured_source = config
        .as_ref()
        .map(|c| c.playback.source)
        .unwrap_or_default();
    SourceHealthReport {
        platform: sources::platform_name().to_string(),
        system_source_supported: sources::system_source_supported(),
        system,
        spotify: build_spotify_health(client_id_present, tokens_present, spotify_error),
        configured_source,
        auto_consults_first: sources::auto_consults_first().to_string(),
    }
}

/// Local inputs read from `AppState` before any probe runs (so no state lock
/// is held across the blocking probe).
fn source_health_inputs(state: &crate::AppState) -> (Option<Arc<AppConfig>>, bool, bool) {
    let config = config_for(state);
    let client_id_present = config
        .as_ref()
        .is_some_and(|c| !c.spotify.client_id.is_empty());
    let tokens_present = state.tokens.spotify().is_some();
    (config, client_id_present, tokens_present)
}

/// Test seam: health with an injected system probe outcome and optional
/// Spotify error, reading the real `AppState` config/token presence.
pub(crate) fn source_health_with_probe(
    state: &crate::AppState,
    system_probe: sources::SystemProbeOutcome,
    spotify_error: Option<String>,
) -> SourceHealthReport {
    let (config, client_id_present, tokens_present) = source_health_inputs(state);
    build_source_health(
        config,
        client_id_present,
        tokens_present,
        system_probe,
        spotify_error,
    )
}

/// Blocking body of `get_source_health`: runs the bounded live OS probe
/// first, then reads config/token presence and assembles the report. No
/// state lock is held across the probe.
fn get_source_health_impl(state: &crate::AppState) -> SourceHealthReport {
    let system_probe = sources::probe_system_source();
    source_health_with_probe(state, system_probe, None)
}

/// Report the current playback-source health: platform support, a bounded
/// live OS media-session probe, Spotify local configuration state, the
/// configured `playback.source`, and what `Auto` consults first.
#[tauri::command]
pub async fn get_source_health(
    window: tauri::Window,
    state: tauri::State<'_, Arc<crate::AppState>>,
) -> Result<SourceHealthReport, String> {
    super::require_main_window(&window)?;
    log::info!("{CMD} get_source_health: ENTRY");
    let state = Arc::clone(state.inner());
    let report = tauri::async_runtime::spawn_blocking(move || get_source_health_impl(&state))
        .await
        .map_err(|e| format!("get_source_health spawn_blocking panicked: {:?}", e))?;
    log::info!(
        "{CMD} get_source_health: SUCCESS platform={} configured_source={} system_state={:?} spotify_state={:?}",
        report.platform,
        report.configured_source,
        report.system.state,
        report.spotify.state
    );
    Ok(report)
}

/// Rendered status text plus the local rule-gate outcome that governs it.
pub(crate) struct RenderedStatus {
    pub text: String,
    pub suppressed: bool,
    pub gate_reason: Option<String>,
}

/// Render the exact Teams status string for one observed item through the
/// same pipeline `process_track` uses: episode/music template selection,
/// `format_status_with_context`, rule replacement, then the profanity filter
/// with the user's lexicon and locale. When the local rule gate suppresses
/// the write (quiet hours or a track rule with no replacement), `text` is
/// empty and `suppressed` is true — matching what the real write path would
/// do (post nothing). Pure; writes nothing. Live presence/calendar gates are
/// not evaluated here (they need live session state).
pub(crate) fn render_status_with_gate(
    config: &Option<Arc<AppConfig>>,
    now: &crate::spotify::NowPlaying,
) -> RenderedStatus {
    let track = &now.media;
    let rule = crate::polling::rules::rule_gate(config, &track.artist, &track.title);
    let gate_reason = rule.reason.map(str::to_string);
    if rule.suppresses() {
        return RenderedStatus {
            text: String::new(),
            suppressed: true,
            gate_reason,
        };
    }
    let status_format = if now.episode.is_some() {
        crate::spotify::DEFAULT_EPISODE_STATUS_FORMAT
    } else {
        config
            .as_ref()
            .map(|c| c.teams.status_format.as_str())
            .unwrap_or("🎵 {artist} - {track} 🎧")
    };
    let status_message = crate::spotify::format_status_with_context(
        track,
        now.episode.as_ref(),
        &now.context,
        status_format,
    );
    let profanity_filter_enabled = config
        .as_ref()
        .map(|c| c.teams.profanity_filter)
        .unwrap_or(true);
    let placeholder = config
        .as_ref()
        .map(|c| c.teams.profanity_placeholder.as_str())
        .unwrap_or_else(|| crate::profanity::safe_placeholder_default());
    let text = if let Some(replacement) = rule.replacement.as_deref() {
        replacement.to_string()
    } else if profanity_filter_enabled {
        let extra_words: &[String] = config
            .as_ref()
            .map(|c| c.teams.profanity_extra_words.as_slice())
            .unwrap_or(&[]);
        let locale = config.as_ref().and_then(|c| c.locale.as_deref());
        crate::profanity::filter_status_for_locale(
            &status_message,
            placeholder,
            track.is_playing,
            extra_words,
            locale,
        )
    } else {
        status_message
    };
    RenderedStatus {
        text,
        suppressed: false,
        gate_reason,
    }
}

/// Dry-run core: build the source for the configured kind through `build`
/// (injected in tests), push the Spotify token into Spotify/Auto sources,
/// poll once, and format/report without any write.
fn test_status_with_builder<F>(
    config: Option<Arc<AppConfig>>,
    teams_ready: bool,
    spotify_token: Option<String>,
    build: F,
) -> TestStatusResult
where
    F: FnOnce(PlaybackSourceKind) -> Option<Box<dyn PlaybackSource>>,
{
    let kind = config
        .as_ref()
        .map(|c| c.playback.source)
        .unwrap_or_default();
    let mut source = match build(kind) {
        Some(source) => source,
        None => {
            return TestStatusResult {
                ok: false,
                status_text: String::new(),
                source_id: None,
                track: None,
                teams_ready,
                code: TestStatusCode::SourceUnavailable,
                suppressed: false,
                gate_reason: None,
                message: Some("The configured playback source is not available".to_string()),
            };
        }
    };
    sources::set_spotify_access_token(source.as_mut(), spotify_token);
    let (poll_result, answered_id) = sources::poll_with_answered_id(source.as_mut());
    match poll_result {
        Ok(Some(np)) => {
            let now = crate::spotify::NowPlaying {
                media: crate::spotify::TrackInfo::from(&np),
                episode: None,
                context: crate::spotify::PlaybackContext::default(),
            };
            let rendered = render_status_with_gate(&config, &now);
            let track = Some(TestStatusTrack {
                title: np.title.clone(),
                artist: np.artist.clone(),
            });
            let source_id = answered_id.map(|id| id.to_string());
            if rendered.suppressed {
                // Quiet hours or a suppress track rule: the real write path
                // posts nothing, so the dry run reports that instead of an ok.
                TestStatusResult {
                    ok: false,
                    status_text: String::new(),
                    source_id,
                    track,
                    teams_ready,
                    code: TestStatusCode::Suppressed,
                    suppressed: true,
                    gate_reason: rendered.gate_reason.clone(),
                    message: Some(format!(
                        "A status rule suppresses the status right now ({})",
                        rendered.gate_reason.as_deref().unwrap_or("rule")
                    )),
                }
            } else if !np.is_playing {
                // Mirror the paused branch of `process_track`: with
                // clear-on-pause on it posts the paused placeholder (rules
                // with no replacement were already handled above); with it
                // off nothing is posted while playback stays paused.
                let clear_on_pause = config
                    .as_ref()
                    .map(|c| c.teams.clear_on_pause)
                    .unwrap_or(true);
                if !clear_on_pause {
                    TestStatusResult {
                        ok: false,
                        status_text: String::new(),
                        source_id,
                        track,
                        teams_ready,
                        code: TestStatusCode::Paused,
                        suppressed: false,
                        gate_reason: rendered.gate_reason,
                        message: Some(
                            "Playback is paused and clear-on-pause is off, so nothing would be posted"
                                .to_string(),
                        ),
                    }
                } else {
                    let placeholder =
                        crate::polling::status_text::paused_status_placeholder(&config);
                    if teams_ready {
                        TestStatusResult {
                            ok: true,
                            status_text: placeholder,
                            source_id,
                            track,
                            teams_ready,
                            code: TestStatusCode::Paused,
                            suppressed: false,
                            gate_reason: rendered.gate_reason,
                            message: None,
                        }
                    } else {
                        TestStatusResult {
                            ok: false,
                            status_text: placeholder,
                            source_id,
                            track,
                            teams_ready,
                            code: TestStatusCode::TeamsNotConnected,
                            suppressed: false,
                            gate_reason: rendered.gate_reason,
                            message: Some("Microsoft Teams is not connected".to_string()),
                        }
                    }
                }
            } else if teams_ready {
                TestStatusResult {
                    ok: true,
                    status_text: rendered.text,
                    source_id,
                    track,
                    teams_ready,
                    code: TestStatusCode::Ok,
                    suppressed: false,
                    gate_reason: rendered.gate_reason,
                    message: None,
                }
            } else {
                TestStatusResult {
                    ok: false,
                    status_text: rendered.text,
                    source_id,
                    track,
                    teams_ready,
                    code: TestStatusCode::TeamsNotConnected,
                    suppressed: false,
                    gate_reason: rendered.gate_reason,
                    message: Some("Microsoft Teams is not connected".to_string()),
                }
            }
        }
        Ok(None) => TestStatusResult {
            ok: false,
            status_text: String::new(),
            source_id: None,
            track: None,
            teams_ready,
            code: TestStatusCode::NoTrack,
            suppressed: false,
            gate_reason: None,
            message: Some("Nothing is currently playing".to_string()),
        },
        Err(SourceError::Unauthenticated) => TestStatusResult {
            ok: false,
            status_text: String::new(),
            source_id: None,
            track: None,
            teams_ready,
            code: TestStatusCode::SourceUnavailable,
            suppressed: false,
            gate_reason: None,
            message: Some("No playback source is configured or connected".to_string()),
        },
        Err(err) => TestStatusResult {
            ok: false,
            status_text: String::new(),
            source_id: None,
            track: None,
            teams_ready,
            code: TestStatusCode::Error,
            suppressed: false,
            gate_reason: None,
            message: Some(sources::safe_probe_detail(&err.to_string())),
        },
    }
}

/// Test seam: the dry run reading `AppState` with an injected source
/// builder, so determinism and no-side-effect assertions can run against a
/// real state snapshot without live D-Bus/SMTC/network.
pub(crate) fn test_status_with_state_and_builder<F>(
    state: &crate::AppState,
    build: F,
) -> TestStatusResult
where
    F: FnOnce(PlaybackSourceKind) -> Option<Box<dyn PlaybackSource>>,
{
    let config = config_for(state);
    let teams_ready = state.tokens.teams().is_some();
    let spotify_token = state
        .tokens
        .spotify()
        .as_ref()
        .map(|tokens| tokens.access_token.clone());
    test_status_with_builder(config, teams_ready, spotify_token, build)
}

/// Blocking body of `test_status`: uses the real source factory.
fn test_status_impl(state: &crate::AppState) -> TestStatusResult {
    test_status_with_state_and_builder(state, sources::build_source)
}

/// Read-only dry run of the status pipeline: read now-playing through the
/// configured source, render the exact Teams status string, and report
/// whether Teams credentials are present. Writes nothing anywhere.
#[tauri::command]
pub async fn test_status(
    window: tauri::Window,
    state: tauri::State<'_, Arc<crate::AppState>>,
) -> Result<TestStatusResult, String> {
    super::require_main_window(&window)?;
    log::info!("{CMD} test_status: ENTRY");
    let state = Arc::clone(state.inner());
    let result = tauri::async_runtime::spawn_blocking(move || test_status_impl(&state))
        .await
        .map_err(|e| format!("test_status spawn_blocking panicked: {:?}", e))?;
    log::info!(
        "{CMD} test_status: SUCCESS ok={} code={:?} source_id={:?} teams_ready={}",
        result.ok,
        result.code,
        result.source_id,
        result.teams_ready
    );
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::tests::FakePlaybackSource;
    use crate::sources::{
        AutoSource, NowPlaying, PlaybackSourceId, SourceCaps, SystemProbeOutcome, SystemProbeState,
    };
    use crate::state::AppState;
    use std::time::{Duration, Instant};

    /// Serialises the two tests that touch the process-global
    /// `SYSTEM_PROBE_IN_FLIGHT` flag: the single-flight test holds it while a
    /// slow worker outlives its timeout, and the live-probe test needs it free
    /// (on macOS a concurrent call would see "already in progress" instead of
    /// the expected Unsupported).
    static PROBE_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn np(title: &str, artist: &str) -> NowPlaying {
        NowPlaying {
            title: title.to_string(),
            artist: artist.to_string(),
            album: "Album".to_string(),
            album_art_url: String::new(),
            is_playing: true,
            progress_ms: Some(0),
            duration_ms: 180_000,
        }
    }

    fn seeded_state(config: AppConfig) -> AppState {
        let state = AppState::new();
        *state.config.get_mut() = Some(Arc::new(config));
        state
    }

    fn spotify_tokens(access: &str) -> crate::spotify::SpotifyTokens {
        crate::spotify::SpotifyTokens {
            access_token: access.to_string(),
            refresh_token: "spotify-refresh".to_string(),
            expires_at: chrono::Utc::now() + chrono::Duration::hours(1),

            ..crate::spotify::SpotifyTokens::default()
        }
    }

    fn teams_tokens(access: &str) -> crate::teams::TeamsTokens {
        crate::teams::TeamsTokens {
            access_token: access.to_string(),
            refresh_token: Some("teams-refresh".to_string()),
            expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
        }
    }

    // ---------------------------------------------------------------------
    // Source probe states
    // ---------------------------------------------------------------------

    #[test]
    fn probe_reports_ready_when_a_track_is_available() {
        let source = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        source.push(Ok(Some(np("Song", "Artist"))));
        let outcome = sources::probe_with_source(Box::new(source), Duration::from_secs(1));
        assert_eq!(outcome.state, SystemProbeState::Ready);
        assert!(outcome.detail.is_none());
    }

    #[test]
    fn probe_reports_no_session_when_nothing_is_playing() {
        let source = FakePlaybackSource::new(PlaybackSourceId::Smtc);
        source.push(Ok(None));
        let outcome = sources::probe_with_source(Box::new(source), Duration::from_secs(1));
        assert_eq!(outcome.state, SystemProbeState::NoSession);
    }

    #[test]
    fn probe_reports_error_with_bounded_safe_detail() {
        let source = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        let long = format!("{}\nline two {}", "x".repeat(500), "y".repeat(100));
        source.push(Err(SourceError::Transient(long)));
        let outcome = sources::probe_with_source(Box::new(source), Duration::from_secs(1));
        assert_eq!(outcome.state, SystemProbeState::Error);
        let detail = outcome.detail.expect("error detail");
        assert!(!detail.contains('\n'), "control chars must be stripped");
        assert!(
            detail.chars().count() <= 160,
            "detail must be bounded, got {}",
            detail.chars().count()
        );
    }

    #[test]
    fn probe_unsupported_platform_reports_unsupported_never_ready() {
        let outcome = sources::probe_optional_system_source(None, Duration::from_millis(50));
        assert_eq!(outcome.state, SystemProbeState::Unsupported);
    }

    #[test]
    fn probe_panicking_source_reports_error_and_returns_promptly() {
        struct PanickingSource;
        impl PlaybackSource for PanickingSource {
            fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError> {
                panic!("source exploded");
            }
            fn capabilities(&self) -> SourceCaps {
                SourceCaps {
                    has_progress: false,
                    has_duration: false,
                    has_album_art: false,
                }
            }
            fn id(&self) -> PlaybackSourceId {
                PlaybackSourceId::Mpris
            }
            fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
                self
            }
        }
        let started = Instant::now();
        let outcome = sources::probe_with_source(Box::new(PanickingSource), Duration::from_secs(2));
        assert_eq!(outcome.state, SystemProbeState::Error);
        assert_eq!(outcome.detail.as_deref(), Some("source probe panicked"));
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "panic must be caught immediately, not wait for the timeout"
        );
    }

    #[test]
    fn safe_probe_detail_is_bounded_to_160_chars_including_ellipsis() {
        let long = "a".repeat(400);
        let out = sources::safe_probe_detail(&long);
        assert!(
            out.chars().count() <= 160,
            "got {} chars",
            out.chars().count()
        );
        assert!(out.ends_with('…'));
        let exact = "b".repeat(159);
        assert_eq!(sources::safe_probe_detail(&exact), exact);
        let spaced = sources::safe_probe_detail(&"c ".repeat(300));
        assert!(spaced.chars().count() <= 160);
        assert!(!spaced.contains('\n'));
    }

    #[test]
    fn probe_times_out_bounded_instead_of_hanging() {
        struct SlowSource;
        impl PlaybackSource for SlowSource {
            fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError> {
                std::thread::sleep(Duration::from_millis(200));
                Ok(None)
            }
            fn capabilities(&self) -> SourceCaps {
                SourceCaps {
                    has_progress: false,
                    has_duration: false,
                    has_album_art: false,
                }
            }
            fn id(&self) -> PlaybackSourceId {
                PlaybackSourceId::Mpris
            }
            fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
                self
            }
        }
        let started = Instant::now();
        let outcome = sources::probe_with_source(Box::new(SlowSource), Duration::from_millis(20));
        assert_eq!(outcome.state, SystemProbeState::Error);
        assert!(outcome
            .detail
            .as_deref()
            .is_some_and(|d| d.contains("timed out")));
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "probe must return at the timeout, not wait on the blocked source"
        );
    }

    #[test]
    fn live_system_probe_returns_a_valid_bounded_report() {
        let _probe_guard = PROBE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let started = Instant::now();
        let outcome = sources::probe_system_source();
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "live probe must stay bounded"
        );
        if cfg!(target_os = "macos") {
            assert_eq!(
                outcome.state,
                SystemProbeState::Unsupported,
                "macOS must report the OS source unsupported, never fake availability"
            );
        }
        if cfg!(any(target_os = "windows", target_os = "linux")) {
            assert_ne!(
                outcome.state,
                SystemProbeState::Unsupported,
                "Windows/Linux must probe the SMTC/MPRIS source"
            );
        }
        let is_valid = matches!(
            outcome.state,
            SystemProbeState::Ready
                | SystemProbeState::NoSession
                | SystemProbeState::Unsupported
                | SystemProbeState::Error
        );
        assert!(is_valid);
        if let Some(detail) = &outcome.detail {
            assert!(!detail.contains('\n'));
            assert!(detail.chars().count() <= 200);
        }
    }

    // ---------------------------------------------------------------------
    // Source health report
    // ---------------------------------------------------------------------

    #[test]
    fn source_health_maps_every_system_probe_state() {
        let cases = [
            (SystemProbeState::Ready, SourceHealthState::Ready),
            (SystemProbeState::NoSession, SourceHealthState::NoSession),
            (
                SystemProbeState::Unsupported,
                SourceHealthState::Unsupported,
            ),
            (SystemProbeState::Error, SourceHealthState::Error),
        ];
        for (probe_state, wire_state) in cases {
            let report = build_source_health(
                Some(Arc::new(AppConfig::default())),
                false,
                false,
                SystemProbeOutcome::state_only(probe_state, None),
                None,
            );
            assert_eq!(report.system.state, wire_state);
            if probe_state == SystemProbeState::Unsupported {
                assert_eq!(report.system.source_id, None);
            } else {
                assert_eq!(
                    report.system.source_id,
                    sources::system_source_id().map(|id| id.to_string())
                );
            }
        }
    }

    #[test]
    fn spotify_health_covers_ready_not_configured_and_error() {
        let ready = build_spotify_health(true, true, None);
        assert_eq!(ready.state, SourceHealthState::Ready);
        assert!(ready.configured);
        assert!(ready.client_id_present && ready.tokens_present);
        assert!(ready.detail.is_none());

        let no_client = build_spotify_health(false, true, None);
        assert_eq!(no_client.state, SourceHealthState::NotConfigured);
        assert!(!no_client.configured);
        assert!(no_client
            .detail
            .as_deref()
            .is_some_and(|d| d.contains("client id")));

        let no_tokens = build_spotify_health(true, false, None);
        assert_eq!(no_tokens.state, SourceHealthState::NotConfigured);
        assert!(!no_tokens.configured);

        let neither = build_spotify_health(false, false, None);
        assert_eq!(neither.state, SourceHealthState::NotConfigured);
        assert!(!neither.configured);

        let errored = build_spotify_health(true, true, Some("boom\n".repeat(200)));
        assert_eq!(errored.state, SourceHealthState::Error);
        let detail = errored.detail.expect("error detail");
        assert!(!detail.contains('\n'));
        assert!(detail.chars().count() <= 160);
    }

    #[test]
    fn source_health_reports_configured_source_and_auto_first() {
        for (kind, expected_auto) in [
            (PlaybackSourceKind::Auto, sources::auto_consults_first()),
            (PlaybackSourceKind::Spotify, sources::auto_consults_first()),
            (PlaybackSourceKind::System, sources::auto_consults_first()),
        ] {
            let mut config = AppConfig::default();
            config.playback.source = kind;
            let report = build_source_health(
                Some(Arc::new(config)),
                false,
                false,
                SystemProbeOutcome::state_only(SystemProbeState::NoSession, None),
                None,
            );
            assert_eq!(report.configured_source, kind);
            assert_eq!(report.auto_consults_first, expected_auto.to_string());
            assert_eq!(report.platform, sources::platform_name());
            assert_eq!(
                report.system_source_supported,
                sources::system_source_supported()
            );
        }
    }

    #[test]
    fn source_health_reports_session_facts_only_when_it_looked() {
        // Ready: count + selected travel through.
        let report = build_source_health(
            Some(Arc::new(AppConfig::default())),
            false,
            false,
            SystemProbeOutcome {
                player_count: Some(3),
                selected: Some("org.mpris.MediaPlayer2.spotify".to_string()),
                ..SystemProbeOutcome::state_only(SystemProbeState::Ready, None)
            },
            None,
        );
        assert_eq!(report.system.player_count, Some(3));
        assert_eq!(
            report.system.selected.as_deref(),
            Some("org.mpris.MediaPlayer2.spotify")
        );
        let json = serde_json::to_string(&report).expect("report must serialize");
        assert!(json.contains("player_count"));
        assert!(json.contains("selected"));

        // NoSession with a real count of 0: still a real answer.
        let report = build_source_health(
            Some(Arc::new(AppConfig::default())),
            false,
            false,
            SystemProbeOutcome {
                player_count: Some(0),
                selected: None,
                ..SystemProbeOutcome::state_only(
                    SystemProbeState::NoSession,
                    Some("no active media session".to_string()),
                )
            },
            None,
        );
        assert_eq!(report.system.player_count, Some(0));
        assert_eq!(report.system.selected, None);

        // Unsupported and Error: the probe never looked, so the facts are
        // dropped even if a caller passed them — no invented "0 players".
        for state in [SystemProbeState::Unsupported, SystemProbeState::Error] {
            let report = build_source_health(
                Some(Arc::new(AppConfig::default())),
                false,
                false,
                SystemProbeOutcome {
                    player_count: Some(9),
                    selected: Some("leftover".to_string()),
                    ..SystemProbeOutcome::state_only(state, None)
                },
                None,
            );
            assert_eq!(report.system.player_count, None, "state {state:?}");
            assert_eq!(report.system.selected, None, "state {state:?}");
        }
    }

    #[test]
    fn probe_details_reach_the_probe_outcome_for_a_system_source() {
        // A fake source that reports session facts: the probe must carry them
        // through the single-flight path's worker.
        struct DetailedSource;
        impl PlaybackSource for DetailedSource {
            fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError> {
                Ok(Some(np("Song", "Artist")))
            }
            fn capabilities(&self) -> SourceCaps {
                SourceCaps {
                    has_progress: false,
                    has_duration: true,
                    has_album_art: true,
                }
            }
            fn id(&self) -> PlaybackSourceId {
                PlaybackSourceId::Mpris
            }
            fn last_probe_details(&self) -> Option<sources::ProbeDetails> {
                Some(sources::ProbeDetails {
                    player_count: Some(2),
                    selected: Some("org.mpris.MediaPlayer2.spotify".to_string()),
                })
            }
            fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
                self
            }
        }
        let outcome = sources::probe_with_source(Box::new(DetailedSource), Duration::from_secs(1));
        assert_eq!(outcome.state, SystemProbeState::Ready);
        assert_eq!(outcome.player_count, Some(2));
        assert_eq!(
            outcome.selected.as_deref(),
            Some("org.mpris.MediaPlayer2.spotify")
        );
    }

    #[test]
    fn source_health_never_contains_token_values() {
        let mut config = AppConfig::default();
        config.spotify.client_id = "client-id-public".to_string();
        let state = seeded_state(config);
        *state.tokens.spotify_mut() = Some(spotify_tokens("secret-spotify-access-xyz"));
        *state.tokens.teams_mut() = Some(teams_tokens("secret-teams-access-xyz"));

        let report = source_health_with_probe(
            &state,
            SystemProbeOutcome::state_only(
                SystemProbeState::NoSession,
                Some("no active media session".to_string()),
            ),
            None,
        );
        assert_eq!(report.spotify.state, SourceHealthState::Ready);
        assert!(report.spotify.configured);
        let json = serde_json::to_string(&report).expect("report must serialize");
        assert!(!json.contains("secret-spotify-access-xyz"));
        assert!(!json.contains("secret-teams-access-xyz"));
        assert!(!json.contains("spotify-refresh"));
        assert!(!json.contains("teams-refresh"));
    }

    // ---------------------------------------------------------------------
    // Test-my-status dry run
    // ---------------------------------------------------------------------

    #[test]
    fn test_status_renders_exact_status_text_and_ok_when_teams_ready() {
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(np("Bohemian Rhapsody", "Queen"))));
        let result = test_status_with_builder(
            Some(Arc::new(AppConfig::default())),
            true,
            None,
            move |_| Some(Box::new(fake)),
        );
        assert!(result.ok);
        assert_eq!(result.code, TestStatusCode::Ok);
        assert_eq!(
            result.status_text,
            "\u{1F3B5} Queen - Bohemian Rhapsody \u{1F3A7}"
        );
        assert_eq!(result.source_id.as_deref(), Some("mpris"));
        assert_eq!(
            result.track,
            Some(TestStatusTrack {
                title: "Bohemian Rhapsody".to_string(),
                artist: "Queen".to_string(),
            })
        );
        assert!(result.teams_ready);
    }

    #[test]
    fn test_status_uses_custom_format_and_profanity_placeholder_path() {
        let mut config = AppConfig::default();
        config.teams.status_format = "{track} — {artist}".to_string();
        config.teams.profanity_placeholder = "Filtered".to_string();

        let clean = FakePlaybackSource::new(PlaybackSourceId::Spotify);
        clean.push(Ok(Some(np("Song", "Artist"))));
        let result = test_status_with_builder(
            Some(Arc::new(config.clone())),
            true,
            Some("tok".to_string()),
            move |_| Some(Box::new(clean)),
        );
        assert_eq!(result.status_text, "Song — Artist");

        let profane = FakePlaybackSource::new(PlaybackSourceId::Spotify);
        profane.push(Ok(Some(np("Shit", "Artist"))));
        let result = test_status_with_builder(
            Some(Arc::new(config.clone())),
            true,
            Some("tok".to_string()),
            move |_| Some(Box::new(profane)),
        );
        assert_eq!(result.status_text, "Filtered");

        let mut with_extra = config.clone();
        with_extra.teams.profanity_extra_words = vec!["frobnicate".to_string()];
        let extra = FakePlaybackSource::new(PlaybackSourceId::Spotify);
        extra.push(Ok(Some(np("Frobnicate", "Artist"))));
        let result = test_status_with_builder(
            Some(Arc::new(with_extra)),
            true,
            Some("tok".to_string()),
            move |_| Some(Box::new(extra)),
        );
        assert_eq!(result.status_text, "Filtered");

        let mut filter_off = config;
        filter_off.teams.profanity_filter = false;
        let unfiltered = FakePlaybackSource::new(PlaybackSourceId::Spotify);
        unfiltered.push(Ok(Some(np("Shit", "Artist"))));
        let result = test_status_with_builder(
            Some(Arc::new(filter_off)),
            true,
            Some("tok".to_string()),
            move |_| Some(Box::new(unfiltered)),
        );
        assert_eq!(result.status_text, "Shit — Artist");
    }

    #[test]
    fn test_status_reports_teams_not_connected_with_exact_text() {
        let fake = FakePlaybackSource::new(PlaybackSourceId::Spotify);
        fake.push(Ok(Some(np("Song", "Artist"))));
        let result = test_status_with_builder(
            Some(Arc::new(AppConfig::default())),
            false,
            Some("tok".to_string()),
            move |_| Some(Box::new(fake)),
        );
        assert!(!result.ok);
        assert_eq!(result.code, TestStatusCode::TeamsNotConnected);
        assert!(!result.teams_ready);
        assert_eq!(
            result.status_text, "\u{1F3B5} Artist - Song \u{1F3A7}",
            "the exact would-be status text is still reported"
        );
        assert!(result.track.is_some());
    }

    #[test]
    fn test_status_reports_no_track_source_unavailable_and_error() {
        let empty = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        empty.push(Ok(None));
        let result = test_status_with_builder(
            Some(Arc::new(AppConfig::default())),
            true,
            None,
            move |_| Some(Box::new(empty)),
        );
        assert!(!result.ok);
        assert_eq!(result.code, TestStatusCode::NoTrack);
        assert_eq!(result.status_text, "");
        assert_eq!(result.source_id, None);
        assert!(result.track.is_none());

        let unavailable =
            test_status_with_builder(Some(Arc::new(AppConfig::default())), true, None, |_| None);
        assert!(!unavailable.ok);
        assert_eq!(unavailable.code, TestStatusCode::SourceUnavailable);

        let errored = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        errored.push(Err(SourceError::Transient("bus down\ndetail".to_string())));
        let result = test_status_with_builder(
            Some(Arc::new(AppConfig::default())),
            true,
            None,
            move |_| Some(Box::new(errored)),
        );
        assert!(!result.ok);
        assert_eq!(result.code, TestStatusCode::Error);
        let message = result.message.expect("error message");
        assert!(!message.contains('\n'));
        assert!(message.chars().count() <= 160);
    }

    #[test]
    fn test_status_reports_paused_playback_like_the_write_path() {
        let paused_np = || {
            let mut p = np("Bohemian Rhapsody", "Queen");
            p.is_playing = false;
            p
        };

        // clear_on_pause on (the default): the paused placeholder is posted.
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(paused_np())));
        let result = test_status_with_builder(
            Some(Arc::new(AppConfig::default())),
            true,
            None,
            move |_| Some(Box::new(fake)),
        );
        assert!(result.ok);
        assert_eq!(result.code, TestStatusCode::Paused);
        // Default paused text, literal — a regression in the placeholder
        // helper itself fails this assertion.
        assert_eq!(result.status_text, "🎵 Paused");
        assert!(!result.suppressed);
        assert!(result.teams_ready);

        // A custom paused text renders through the same helper.
        let mut named_cfg = AppConfig::default();
        named_cfg.teams.paused_status_format = "BRB".to_string();
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(paused_np())));
        let result = test_status_with_builder(Some(Arc::new(named_cfg)), true, None, move |_| {
            Some(Box::new(fake))
        });
        assert_eq!(result.code, TestStatusCode::Paused);
        assert_eq!(result.status_text, "🎵 BRB");

        // clear_on_pause off: nothing would be posted while paused.
        let mut cfg = AppConfig::default();
        cfg.teams.clear_on_pause = false;
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(paused_np())));
        let result = test_status_with_builder(Some(Arc::new(cfg)), true, None, move |_| {
            Some(Box::new(fake))
        });
        assert!(!result.ok);
        assert_eq!(result.code, TestStatusCode::Paused);
        assert_eq!(result.status_text, "");

        // Teams not connected: not ok, but the exact placeholder is shown.
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(paused_np())));
        let result = test_status_with_builder(
            Some(Arc::new(AppConfig::default())),
            false,
            None,
            move |_| Some(Box::new(fake)),
        );
        assert!(!result.ok);
        assert_eq!(result.code, TestStatusCode::TeamsNotConnected);
        assert!(!result.status_text.is_empty());

        // Rule suppression wins over the paused placeholder too.
        let mut quiet_cfg = AppConfig::default();
        quiet_cfg
            .status_rules
            .quiet_hours
            .push(crate::config::QuietHoursEntry {
                enabled: true,
                start_minutes: 0,
                end_minutes: 1440,
                ..Default::default()
            });
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(paused_np())));
        let result = test_status_with_builder(Some(Arc::new(quiet_cfg)), true, None, move |_| {
            Some(Box::new(fake))
        });
        assert!(!result.ok);
        assert_eq!(result.code, TestStatusCode::Suppressed);
        assert_eq!(result.status_text, "");
        assert!(result.suppressed);
    }

    #[test]
    fn probe_system_source_is_single_flight_and_releases_its_flag() {
        let _probe_guard = PROBE_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        struct BlockingSource {
            delay: Duration,
        }
        impl PlaybackSource for BlockingSource {
            fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError> {
                std::thread::sleep(self.delay);
                Ok(None)
            }
            fn capabilities(&self) -> SourceCaps {
                SourceCaps {
                    has_progress: false,
                    has_duration: false,
                    has_album_art: false,
                }
            }
            fn id(&self) -> PlaybackSourceId {
                PlaybackSourceId::Mpris
            }
            fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
                self
            }
        }

        fn is_already(outcome: &SystemProbeOutcome) -> bool {
            outcome.detail.as_deref() == Some("a system source probe is already in progress")
        }

        // Retry past any production probe a parallel test may be running.
        fn probe_when_free<F>(mut build: F) -> SystemProbeOutcome
        where
            F: FnMut() -> Option<Box<dyn PlaybackSource>>,
        {
            for _ in 0..150 {
                let outcome = sources::probe_system_source_with(&mut build, Duration::from_secs(1));
                if !is_already(&outcome) {
                    return outcome;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            panic!("system probe in-flight flag never cleared");
        }

        // Hold the flag with a source slower than the timeout.
        let mut first = None;
        for _ in 0..150 {
            let outcome = sources::probe_system_source_with(
                || {
                    Some(Box::new(BlockingSource {
                        delay: Duration::from_millis(300),
                    }))
                },
                Duration::from_millis(20),
            );
            if !is_already(&outcome) {
                first = Some(outcome);
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let first = first.expect("system probe flag never cleared before timeout probe");
        assert_eq!(first.state, SystemProbeState::Error);
        assert!(first
            .detail
            .as_deref()
            .is_some_and(|d| d.contains("timed out")));

        // While the timed-out worker is still alive, a second call is
        // rejected instead of spawning another thread.
        let concurrent = sources::probe_system_source_with(
            || Some(Box::new(FakePlaybackSource::new(PlaybackSourceId::Mpris))),
            Duration::from_secs(1),
        );
        assert_eq!(concurrent.state, SystemProbeState::Error);
        assert!(is_already(&concurrent));

        // Once the worker returns, the flag clears and a probe succeeds.
        std::thread::sleep(Duration::from_millis(350));
        let ready = probe_when_free(|| {
            let source = FakePlaybackSource::new(PlaybackSourceId::Mpris);
            source.push(Ok(Some(np("Song", "Artist"))));
            Some(Box::new(source))
        });
        assert_eq!(ready.state, SystemProbeState::Ready);

        // Unsupported and error outcomes release the flag too.
        let unsupported = probe_when_free(|| None);
        assert_eq!(unsupported.state, SystemProbeState::Unsupported);
        let errored = probe_when_free(|| {
            let source = FakePlaybackSource::new(PlaybackSourceId::Mpris);
            source.push(Err(SourceError::Transient("boom".to_string())));
            Some(Box::new(source))
        });
        assert_eq!(errored.state, SystemProbeState::Error);
        let after = probe_when_free(|| {
            let source = FakePlaybackSource::new(PlaybackSourceId::Mpris);
            source.push(Ok(Some(np("Song", "Artist"))));
            Some(Box::new(source))
        });
        assert_eq!(after.state, SystemProbeState::Ready);

        // A panicking builder also releases the flag (its panic is caught).
        // Wrapped in `probe_when_free` like every other sub-case so a parallel
        // test holding the in-flight flag cannot turn this into "already in
        // progress".
        let builder_panic =
            probe_when_free(|| -> Option<Box<dyn PlaybackSource>> { panic!("builder exploded") });
        assert_eq!(builder_panic.state, SystemProbeState::Error);
        assert_eq!(
            builder_panic.detail.as_deref(),
            Some("source probe builder panicked")
        );
        let after_panic = probe_when_free(|| {
            let source = FakePlaybackSource::new(PlaybackSourceId::Mpris);
            source.push(Ok(Some(np("Song", "Artist"))));
            Some(Box::new(source))
        });
        assert_eq!(after_panic.state, SystemProbeState::Ready);
    }

    #[test]
    fn test_status_reports_rule_suppression_truthfully() {
        // Quiet hours with no replacement: the real write path posts nothing.
        let mut quiet_cfg = AppConfig::default();
        quiet_cfg
            .status_rules
            .quiet_hours
            .push(crate::config::QuietHoursEntry {
                enabled: true,
                start_minutes: 0,
                end_minutes: 1440,
                days: Vec::new(),
                replacement_status: String::new(),
                ..Default::default()
            });
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(np("Bohemian Rhapsody", "Queen"))));
        let result = test_status_with_builder(Some(Arc::new(quiet_cfg)), true, None, move |_| {
            Some(Box::new(fake))
        });
        assert!(!result.ok);
        assert!(result.suppressed);
        assert_eq!(result.code, TestStatusCode::Suppressed);
        assert_eq!(result.status_text, "");
        assert_eq!(result.gate_reason.as_deref(), Some("quiet-hours"));
        assert!(result.track.is_some());
        assert!(result.teams_ready);

        // A matching track rule with no replacement suppresses too.
        let mut track_cfg = AppConfig::default();
        track_cfg
            .status_rules
            .track_rules
            .push(crate::config::TrackRuleEntry {
                enabled: true,
                artist_substring: "Queen".to_string(),
                start_minutes: 0,
                end_minutes: 1440,
                ..Default::default()
            });
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(np("Bohemian Rhapsody", "Queen"))));
        let result = test_status_with_builder(Some(Arc::new(track_cfg)), true, None, move |_| {
            Some(Box::new(fake))
        });
        assert!(!result.ok);
        assert!(result.suppressed);
        assert_eq!(result.code, TestStatusCode::Suppressed);
        assert_eq!(result.gate_reason.as_deref(), Some("track-rule"));

        // Quiet hours WITH a replacement text posts that text instead.
        let mut repl_cfg = AppConfig::default();
        repl_cfg
            .status_rules
            .quiet_hours
            .push(crate::config::QuietHoursEntry {
                enabled: true,
                start_minutes: 0,
                end_minutes: 1440,
                days: Vec::new(),
                replacement_status: "🌙 Focus".to_string(),
                ..Default::default()
            });
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(np("Bohemian Rhapsody", "Queen"))));
        let result = test_status_with_builder(Some(Arc::new(repl_cfg)), true, None, move |_| {
            Some(Box::new(fake))
        });
        assert!(result.ok);
        assert!(!result.suppressed);
        assert_eq!(result.status_text, "🌙 Focus");
        assert_eq!(result.code, TestStatusCode::Ok);
        assert_eq!(result.gate_reason.as_deref(), Some("quiet-hours"));
    }

    #[test]
    fn test_status_honours_auto_spotify_and_system_selection() {
        // System kind: system source answers.
        let mut system_cfg = AppConfig::default();
        system_cfg.playback.source = PlaybackSourceKind::System;
        let sys = FakePlaybackSource::new(PlaybackSourceId::Smtc);
        sys.push(Ok(Some(np("System Song", "Artist"))));
        let result =
            test_status_with_builder(Some(Arc::new(system_cfg)), true, None, move |kind| {
                assert_eq!(kind, PlaybackSourceKind::System);
                Some(Box::new(sys))
            });
        assert_eq!(result.source_id.as_deref(), Some("smtc"));
        assert!(result.ok);

        // Spotify kind: Spotify source answers.
        let mut spotify_cfg = AppConfig::default();
        spotify_cfg.playback.source = PlaybackSourceKind::Spotify;
        let spot = FakePlaybackSource::new(PlaybackSourceId::Spotify);
        spot.push(Ok(Some(np("Spotify Song", "Artist"))));
        let result = test_status_with_builder(
            Some(Arc::new(spotify_cfg)),
            true,
            Some("tok".to_string()),
            move |kind| {
                assert_eq!(kind, PlaybackSourceKind::Spotify);
                Some(Box::new(spot))
            },
        );
        assert_eq!(result.source_id.as_deref(), Some("spotify"));
        assert!(result.ok);

        // Auto kind: prefers the OS source when it answers.
        let mut auto_cfg = AppConfig::default();
        auto_cfg.playback.source = PlaybackSourceKind::Auto;
        let sys = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        sys.push(Ok(Some(np("OS Song", "Artist"))));
        let spot = FakePlaybackSource::new(PlaybackSourceId::Spotify);
        let auto = AutoSource::with_sources(Some(Box::new(sys)), Box::new(spot));
        let result = test_status_with_builder(
            Some(Arc::new(auto_cfg.clone())),
            true,
            Some("tok".to_string()),
            move |kind| {
                assert_eq!(kind, PlaybackSourceKind::Auto);
                Some(Box::new(auto))
            },
        );
        assert_eq!(result.source_id.as_deref(), Some("mpris"));
        assert_eq!(result.track.expect("track").title, "OS Song");

        // Auto kind: falls back to Spotify when the OS source has no session.
        let sys = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        sys.push(Ok(None));
        let spot = FakePlaybackSource::new(PlaybackSourceId::Spotify);
        spot.push(Ok(Some(np("Fallback Song", "Artist"))));
        let auto = AutoSource::with_sources(Some(Box::new(sys)), Box::new(spot));
        let result = test_status_with_builder(
            Some(Arc::new(auto_cfg)),
            true,
            Some("tok".to_string()),
            move |kind| {
                assert_eq!(kind, PlaybackSourceKind::Auto);
                Some(Box::new(auto))
            },
        );
        assert_eq!(result.source_id.as_deref(), Some("spotify"));
        assert_eq!(result.track.expect("track").title, "Fallback Song");
    }

    #[test]
    fn test_status_dry_run_does_not_mutate_state_or_leak_tokens() {
        let mut config = AppConfig::default();
        config.spotify.client_id = "client-id".to_string();
        let state = seeded_state(config);
        *state.tokens.spotify_mut() = Some(spotify_tokens("secret-spotify-access-xyz"));
        *state.tokens.teams_mut() = Some(teams_tokens("secret-teams-access-xyz"));

        let config_before = state.config.snapshot().expect("seeded config");
        let fake = FakePlaybackSource::new(PlaybackSourceId::Mpris);
        fake.push(Ok(Some(np("Song", "Artist"))));
        let result = test_status_with_state_and_builder(&state, move |_| Some(Box::new(fake)));

        assert!(result.ok);
        assert_eq!(result.code, TestStatusCode::Ok);
        assert_eq!(result.source_id.as_deref(), Some("mpris"));

        // No polling state, config or token mutation.
        assert!(!state.polling.is_syncing());
        assert!(state.polling.current_track().is_none());
        assert!(state.polling.handle().is_none());
        assert!(state.polling.stop_tx().is_none());
        let config_after = state.config.snapshot().expect("config still present");
        assert!(Arc::ptr_eq(&config_before, &config_after));
        assert_eq!(
            state
                .tokens
                .spotify()
                .as_ref()
                .map(|t| t.access_token.as_str()),
            Some("secret-spotify-access-xyz")
        );
        assert_eq!(
            state
                .tokens
                .teams()
                .as_ref()
                .map(|t| t.access_token.as_str()),
            Some("secret-teams-access-xyz")
        );

        let json = serde_json::to_string(&result).expect("result must serialize");
        assert!(!json.contains("secret-spotify-access-xyz"));
        assert!(!json.contains("secret-teams-access-xyz"));
        assert!(!json.contains("client-id"));
    }

    #[test]
    fn test_status_source_has_no_write_path_or_network_call() {
        // Structural invariant: the dry-run module must never touch the
        // Teams write path, persist tokens/config, emit events or build an
        // HTTP client. The pure state test above covers the behaviour; this
        // pins the absence of the call identifiers in production source.
        let source = include_str!("sources.rs");
        let prod = source
            .split("#[cfg(test)]")
            .next()
            .expect("sources.rs has a cfg(test) module");
        for forbidden in [
            "set_teams_status_message(",
            "clear_teams_status_message(",
            "handle_no_track(",
            "process_track(",
            "set_teams_presence(",
            "persist_tokens(",
            "save_config(",
            "record_posted_status(",
            ".emit(",
            "reqwest::",
        ] {
            assert!(
                !prod.contains(forbidden),
                "commands/sources.rs must stay read-only: found `{forbidden}`"
            );
        }
    }
}
