//! `SmcSource` — Windows `SystemMediaTransportControls` (issue #862).
//!
//! Windows publishes the active audio session's metadata through
//! `Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager`.
//! Every UWP / Win32 / browser audio app that registers with the OS (the
//! Spotify desktop client, `Spotify.exe` in a WebView, Chrome, Firefox,
//! Edge, Foobar2000, Apple Music, Tidal — anything that calls
//! `SystemMediaTransportControls`) shows up as a session here, so a
//! non-Premium user whose Spotify Web API read returns 403 still gets a
//! working status from whatever else is playing on the desktop.
//!
//! Implementation notes:
//!
//! - The manager / sessions / media-properties APIs are WinRT and
//!   `IAsyncOperation`-based. The `windows` crate's `.join()` blocks the
//!   current thread on the operation, so the polling thread can drive
//!   the read synchronously without an async runtime.
//! - V6-15: the source enumerates **every** session with
//!   `GetSessions()` and hands the list to the shared, cross-platform
//!   [`super::selection`] policy — the same rule Linux uses. `Playing` beats
//!   `Paused`; then the session whose `LastUpdatedTime` is newest wins; then
//!   the session that answered the previous poll; then the lexicographically
//!   smallest app id. `Stopped`/unreadable sessions never answer, and a
//!   session without a stable `SourceAppUserModelId` is skipped rather than
//!   keyed by enumeration index (which is not stable across polls). Before
//!   V6-15 the pick was "first `Playing` session in enumeration order", and a
//!   paused-only desktop produced "no track" even though a paused session has
//!   a current item.
//! - The previous winner is stored on the source instance, and the poll loop
//!   rebuilds the source when `playback.source` changes — which is exactly when
//!   a fresh stickiness state is wanted.
//! - Errors are converted into [`SourceError::Transient`] (WinRT
//!   transport glitches) or [`SourceError::Other`] (parse failures); an
//!   `Unauthenticated` variant is not used — SMTC does not require the
//!   user to sign into PresenceJam.
//!
//! ## Why the poll cadence stands (no SMTC event listener)
//!
//! The `windows` 0.62 crate does expose `SessionsChanged`,
//! `MediaPropertiesChanged` and `PlaybackInfoChanged` as `TypedEventHandler`
//! registrations, but wiring them here would be wrong for this architecture:
//!
//! - the session manager is a process-wide singleton while the
//!   `PlaybackSource` object is rebuilt per config change, so a handler would
//!   be attached to a source that is dropped with the old config;
//! - WinRT event callbacks arrive on the thread that registered them and need
//!   an `IInspectable`/`TypedEventHandler` that must outlive the registration —
//!   keeping it alive from a `Box<dyn PlaybackSource>` would leak per rebuild;
//! - there is no wake channel in the poll loop to feed (see the note in
//!   `src-tauri/src/sources/mpris_events.rs`), so the callback could only set
//!   a flag the next poll reads anyway.
//!
//! A handler is therefore a *documented follow-up* (AppHandle-level
//! subscription that signals the loop), not something faked here. The existing
//! cadence — interval polling plus the track-end window derived from the
//! reported duration — is unchanged and is what actually drives updates.
//!
//! This module compiles only on Windows; the cfg gate at the file root
//! keeps non-Windows builds free of the `windows` crate dependency.

#![cfg(target_os = "windows")]

use std::sync::OnceLock;

use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};

use super::selection::{self, SessionCandidate, SessionPlayback};
use super::{NowPlaying, PlaybackSource, PlaybackSourceId, ProbeDetails, SourceCaps, SourceError};

/// Cached singleton session manager. The first successful `RequestAsync`
/// is reused on every subsequent poll — WinRT's `RequestAsync` is the
/// documented way to obtain the manager and is cheap, but caching keeps
/// the per-poll cost down to a single `GetSessions` round-trip.
static MANAGER: OnceLock<
    std::sync::Mutex<Option<GlobalSystemMediaTransportControlsSessionManager>>,
> = OnceLock::new();

fn manager_slot(
) -> &'static std::sync::Mutex<Option<GlobalSystemMediaTransportControlsSessionManager>> {
    MANAGER.get_or_init(|| std::sync::Mutex::new(None))
}

/// `SmcSource` — the SMTC-backed playback source.
pub struct SmcSource {
    /// App id of the session that answered the previous poll (the policy's
    /// step-3 stickiness tie-break).
    last_selected: Option<String>,
    /// Session facts from the last poll, for the read-only health probe.
    probe: Option<ProbeDetails>,
}

impl SmcSource {
    pub fn new() -> Self {
        Self {
            last_selected: None,
            probe: None,
        }
    }
}

impl Default for SmcSource {
    fn default() -> Self {
        Self::new()
    }
}

impl PlaybackSource for SmcSource {
    fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError> {
        let manager = acquire_manager()?;
        let sessions = manager
            .GetSessions()
            .map_err(|e| SourceError::Other(format!("SMTC GetSessions failed: {e}")))?;
        let enumerated = enumerate_sessions(&sessions);
        let registered = enumerated.registered;
        if registered == 0 {
            log::debug!("[SOURCES] SmcSource: no SMTC sessions registered");
            self.probe = Some(ProbeDetails::from_enumeration(0, None));
            return Ok(None);
        }

        let candidates: Vec<SessionCandidate> = enumerated
            .sessions
            .iter()
            .map(|live| live.candidate.clone())
            .collect();
        let Some(idx) = selection::select_session(&candidates, self.last_selected.as_deref())
        else {
            log::debug!(
                "[SOURCES] SmcSource: {registered} sessions registered, none can answer \
                 (stopped or unreadable)"
            );
            self.probe = Some(ProbeDetails::from_enumeration(registered, None));
            return Ok(None);
        };

        let chosen = &enumerated.sessions[idx];
        self.last_selected = Some(chosen.candidate.key.clone());
        self.probe = Some(ProbeDetails::from_enumeration(
            registered,
            Some(chosen.candidate.key.clone()),
        ));
        log::debug!(
            "[SOURCES] SmcSource: selected {} of {registered} session(s) ({:?})",
            chosen.candidate.key,
            chosen.candidate.playback
        );
        let session = &chosen.session;

        let media_op = session.TryGetMediaPropertiesAsync().map_err(|e| {
            SourceError::Other(format!("SMTC TryGetMediaPropertiesAsync failed: {e}"))
        })?;
        let props = media_op.join().map_err(|e| {
            SourceError::Transient(format!("SMTC media-properties wait failed: {e}"))
        })?;

        let playback = session
            .GetPlaybackInfo()
            .map_err(|e| SourceError::Other(format!("SMTC GetPlaybackInfo failed: {e}")))?;

        Ok(Some(media_properties_to_now_playing(
            &props, &playback, session,
        )))
    }

    fn capabilities(&self) -> SourceCaps {
        // SMTC surfaces title, artist, album, album-art URL, playback
        // status and timeline (progress + duration) for every session
        // that registers with the OS. Some apps register only a subset
        // (a browser tab rarely reports duration) but the API itself
        // supports the full set, so we advertise it as available.
        SourceCaps {
            has_progress: true,
            has_duration: true,
            has_album_art: true,
        }
    }

    fn id(&self) -> PlaybackSourceId {
        PlaybackSourceId::Smtc
    }

    /// Session count + chosen app id from the last poll, for the read-only
    /// health probe (V6-15). No metadata, no title.
    fn last_probe_details(&self) -> Option<ProbeDetails> {
        self.probe.clone()
    }

    fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
        self
    }
}

/// Acquire (or reuse) the process-wide SMTC manager.
fn acquire_manager() -> Result<GlobalSystemMediaTransportControlsSessionManager, SourceError> {
    {
        let slot = manager_slot().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(m) = slot.as_ref() {
            return Ok(m.clone());
        }
    }

    let op = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .map_err(|e| SourceError::Transient(format!("SMTC RequestAsync failed: {e}")))?;
    let manager = op
        .join()
        .map_err(|e| SourceError::Transient(format!("SMTC RequestAsync wait failed: {e}")))?;
    {
        let mut slot = manager_slot().lock().unwrap_or_else(|e| e.into_inner());
        *slot = Some(manager.clone());
    }
    Ok(manager)
}

/// One enumerated SMTC session, paired with the policy's view of it.
struct LiveSession {
    session: GlobalSystemMediaTransportControlsSession,
    candidate: SessionCandidate,
}

/// Outcome of one SMTC enumeration.
struct EnumeratedSessions {
    /// Raw `GetSessions().Size()`: every session the OS registered, including
    /// sessions skipped from candidate selection for lacking a stable id.
    /// This is what the health probe reports as `player_count`.
    registered: u32,
    /// Sessions that have a stable key, in enumeration order.
    sessions: Vec<LiveSession>,
}

/// Map a WinRT playback status onto the shared policy's vocabulary. `Playing`
/// and `Paused` are the only answerable states; `Closed`/`Opened`/`Changing`
/// (no current item, or mid-transition) and an unreadable status are treated as
/// non-answerable. `Unknown` is reserved for "the status could not be read", so
/// a genuinely stopped session still outranks an unreadable one.
fn playback_from_smtc(
    status: Option<GlobalSystemMediaTransportControlsSessionPlaybackStatus>,
) -> SessionPlayback {
    match status {
        Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing) => {
            SessionPlayback::Playing
        }
        Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused) => {
            SessionPlayback::Paused
        }
        Some(_) => SessionPlayback::Stopped,
        None => SessionPlayback::Unknown,
    }
}

/// Enumerate every registered session into policy candidates.
///
/// The stable key is the session's `SourceAppUserModelId` (the app's identity,
/// e.g. `Spotify.exe`). A session that cannot report a non-empty app id is
/// skipped from selection: an enumeration index is not stable across polls, so
/// using it as a key would break the policy's stable-key contract (and
/// cross-poll stickiness). It is **still counted** in `registered`, the raw
/// `Size()` the health probe reports, because the OS did register that session.
/// A session whose playback info or timeline cannot be read still becomes a
/// candidate — with `Unknown` status or no recency — so one broken app cannot
/// hide the others.
fn enumerate_sessions(
    sessions: &windows_collections::IVectorView<GlobalSystemMediaTransportControlsSession>,
) -> EnumeratedSessions {
    let count = sessions.Size().ok().map(|s| s as usize).unwrap_or_default();
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let Ok(session) = sessions.GetAt(i as u32) else {
            continue;
        };
        let Some(app_id) = session
            .SourceAppUserModelId()
            .ok()
            .map(|id| id.to_string())
            .filter(|id| !id.is_empty())
        else {
            log::debug!(
                "[SOURCES] SmcSource: skipping session without SourceAppUserModelId (index {i})"
            );
            continue;
        };
        let status = session
            .GetPlaybackInfo()
            .ok()
            .and_then(|p| p.PlaybackStatus().ok());
        let playback = playback_from_smtc(status);
        let key = app_id;
        // `LastUpdatedTime` lives on the timeline object in 0.62 (it was a
        // session method in 0.61). The returned `DateTime` is a plain struct
        // in 0.62 whose `UniversalTime` field is the i64 ticks — no method
        // call. A session whose timeline cannot be read degrades to "no
        // recency" rather than a fake zero timestamp.
        let last_activity = session
            .GetTimelineProperties()
            .ok()
            .and_then(|t| t.LastUpdatedTime().ok())
            .map(|t| t.UniversalTime);
        out.push(LiveSession {
            session,
            candidate: SessionCandidate::new(key, playback).with_activity(last_activity),
        });
    }
    EnumeratedSessions {
        registered: count as u32,
        sessions: out,
    }
}

/// Translate SMTC's `MediaProperties` + `PlaybackInfo` + session-timeline
/// triple into the flat trait shape. The timeline lives on the session
/// (`GetTimelineProperties`), not on `PlaybackInfo`, so the session is
/// passed in alongside the media-properties / playback-info pair.
fn media_properties_to_now_playing(
    props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
    playback: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackInfo,
    session: &GlobalSystemMediaTransportControlsSession,
) -> NowPlaying {
    let title = props.Title().ok().unwrap_or_default().to_string();
    let artist = props.Artist().ok().unwrap_or_default().to_string();
    let album = props.AlbumTitle().ok().unwrap_or_default().to_string();
    let album_art_url = props
        .Thumbnail()
        .ok()
        .and_then(|_| {
            // The WinRT thumbnail is an `IRandomAccessStreamReference` whose
            // payload is bitmap bytes fetched through `OpenReadAsync`, not a
            // URL. The existing Teams / SyncStatus consumers already expect a
            // URL (they set it via `MediaInfo.album_art_url`), so we leave the
            // URL blank here: a future `tauri-plugin-http` fetch can fill it in.
            None::<String>
        })
        .unwrap_or_default();

    let status = playback
        .PlaybackStatus()
        .ok()
        .unwrap_or(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Stopped);
    let is_playing = status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing;

    // Timeline lives on the session, not on PlaybackInfo. Read it here
    // so the caller only needs to pass three handles.
    let timeline = session.GetTimelineProperties().ok().and_then(|t| {
        let pos = t.Position().ok().map(|d| (d.Duration / 10_000) as u64);
        let end = t.EndTime().ok().map(|d| (d.Duration / 10_000) as u64);
        Some((pos, end))
    });
    let (progress_ms, duration_ms) = match timeline {
        Some((Some(p), Some(e))) => (Some(p), e),
        Some((Some(p), None)) => (Some(p), 0),
        _ => (None, 0),
    };

    NowPlaying {
        title,
        artist,
        album,
        album_art_url,
        is_playing,
        progress_ms,
        duration_ms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_id_is_smtc() {
        let s = SmcSource::new();
        assert_eq!(s.id(), PlaybackSourceId::Smtc);
    }

    #[test]
    fn capabilities_advertises_full_set() {
        let s = SmcSource::new();
        let caps = s.capabilities();
        assert!(caps.has_progress);
        assert!(caps.has_duration);
        assert!(caps.has_album_art);
    }

    /// The enum mapping the policy depends on: only `Playing`/`Paused` can
    /// answer, every other WinRT status is non-answerable, and only "could not
    /// read" is `Unknown`. Windows-only (the WinRT type cannot be built on a
    /// Linux host) — see the module docs for the honest platform split.
    #[test]
    fn playback_status_maps_onto_the_shared_policy() {
        use GlobalSystemMediaTransportControlsSessionPlaybackStatus as WinRt;
        assert_eq!(
            playback_from_smtc(Some(WinRt::Playing)),
            SessionPlayback::Playing
        );
        assert_eq!(
            playback_from_smtc(Some(WinRt::Paused)),
            SessionPlayback::Paused
        );
        assert_eq!(
            playback_from_smtc(Some(WinRt::Stopped)),
            SessionPlayback::Stopped
        );
        assert_eq!(playback_from_smtc(None), SessionPlayback::Unknown);
        assert!(playback_from_smtc(Some(WinRt::Playing)).can_answer());
        assert!(!playback_from_smtc(Some(WinRt::Stopped)).can_answer());
        assert!(!playback_from_smtc(None).can_answer());
    }

    /// A fresh source reports no session facts until it has polled — the health
    /// probe must not invent a count.
    #[test]
    fn a_fresh_source_has_no_probe_details() {
        assert!(SmcSource::new().last_probe_details().is_none());
    }

    // The session *enumeration* itself (`enumerate_sessions`) needs a live
    // SMTC manager: `IVectorView` has no `Default`/constructor, so it cannot be
    // hand-built in a unit test. That is exactly why V6-15 moved the decision
    // into `super::selection`, which is pure, always compiled and tested on
    // every host, and why the health-probe count semantics (`raw Size()`, not
    // the filtered candidate count) are pinned by
    // `ProbeDetails::from_enumeration`'s cross-platform test in
    // `sources::mod`. `windows-cli-smoke` still builds and runs a lib test
    // binary on `windows-latest`, so this module is compiled and its pure
    // helpers run there even though the full suite does not.
}
