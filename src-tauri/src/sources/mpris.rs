//! `MprisSource` — Linux MPRIS (issue #862).
//!
//! MPRIS is the freedesktop.org media-session spec. Every desktop audio
//! app that wants the system volume keys / player controls to "just
//! work" registers a D-Bus object under a name like
//! `org.mpris.MediaPlayer2.spotify` (or `…chromium`,
//! `…vlc`, `…mpd`, `…spotifyd`, `…firefox`, etc.) and exposes its
//! `Metadata` + `PlaybackStatus` properties over the session bus.
//!
//! PresenceJam's `MprisSource` walks **every** name under the well-known
//! MPRIS prefix, reads each one's `PlaybackStatus`, and hands the whole list
//! to the shared selection policy in [`super::selection`]. That policy — not
//! enumeration order — decides which player answers: a `Playing` session beats
//! a `Paused` one, then the most recent relevant activity wins, then the
//! previous winner, then the lexicographically smallest bus name. The chosen
//! player's `Metadata` map is then read once. The map's keys are the
//! spec-defined `xesam:title`, `xesam:artist` (array), `xesam:album`,
//! `mpris:artUrl`, `mpris:length` (microseconds), plus `mpris:trackid`.
//!
//! V6-15 adds two things on top of the original `Playing`-only scan:
//!
//! - **Multi-player selection.** A paused session is now a valid answer (the
//!   poll loop has a paused branch and `clear_on_pause` applies to it); the old
//!   code returned `Ok(None)` for a paused-only desktop, which made Auto fall
//!   back to Spotify while a paused local player was the truthful answer.
//! - **Event-driven recency.** The [`events`] relay subscribes to the
//!   `PropertiesChanged` / `Seeked` signals on `/org/mpris/MediaPlayer2` and
//!   records when each player last spoke. Its per-player recency is the
//!   policy's documented second tie-break, layered over this source's own
//!   "last seen playing" observation clock so selection stays useful when no
//!   bus or no signals are available. Both timestamps are milliseconds on one
//!   process-wide monotonic epoch ([`events::now_ms`]), so rebuilding the
//!   source does not reset one clock against the other. The relay never wakes
//!   or restructures the poll loop — see the module docs in `mpris_events.rs`.
//!
//! Implementation notes:
//!
//! - The blocking D-Bus connection is created lazily on the first poll
//!   and reused. `zbus::blocking::Connection::session` is the documented
//!   entry point; the polling thread does not have an async runtime,
//!   so the blocking flavour is required.
//! - If no session is registered, or every session is `Stopped`/unreadable,
//!   the source returns `Ok(None)`. A transport error on the bus becomes
//!   `SourceError::Transient` so the next poll can retry. A single player
//!   that cannot answer (`read_playback_status` → `Ok(None)`) is skipped
//!   rather than failing the whole poll.
//! - `mpris:length` is in microseconds; convert to milliseconds with
//!   integer division. A track without a known duration (a live radio,
//!   a podcast episode that has not advertised one) reports `length == 0`,
//!   which the trait surface represents as `duration_ms = 0` and the
//!   poll loop's duration-derived sleep skips.

#![cfg(target_os = "linux")]

use std::collections::HashMap;
use std::sync::OnceLock;

use zbus::blocking::{Connection, Proxy};
use zbus::names::OwnedBusName;

use super::selection::{self, SessionCandidate, SessionPlayback};
use super::{NowPlaying, PlaybackSource, PlaybackSourceId, ProbeDetails, SourceCaps, SourceError};

/// The MPRIS signal relay (V6-15). A submodule of this file's directory so the
/// relay's pure helpers (`relevant_member`, `backoff_ms`) stay unit-testable
/// without a bus; see its module docs for the degradation contract.
#[path = "mpris_events.rs"]
mod events;

/// `MprisSource` — the MPRIS-backed playback source.
pub struct MprisSource {
    /// Key of the session that answered the previous poll. The selection
    /// policy's step-3 stickiness tie-break (see [`super::selection`]).
    last_active: Option<String>,
    /// Per-bus-name monotonic timestamp (ms on the process-wide epoch shared
    /// with the relay) of the last poll in which the player was observed
    /// `Playing`. This is the fallback recency clock for when no event relay
    /// signal is available: it is less precise than a signal but honest, and
    /// it keeps selection from depending on enumeration order on a bus without
    /// signals. It shares its epoch with the relay so the two remain directly
    /// comparable across a source rebuild.
    observed_playing: HashMap<String, i64>,
    /// Enumerated-session facts from the most recent poll, for the read-only
    /// health probe. Never contains metadata, only the count and the chosen
    /// bus name.
    probe: Option<ProbeDetails>,
}

impl MprisSource {
    pub fn new() -> Self {
        Self {
            last_active: None,
            observed_playing: HashMap::new(),
            probe: None,
        }
    }

    /// Milliseconds on the process-wide monotonic epoch shared with the relay.
    fn now_ms(&self) -> i64 {
        events::now_ms()
    }
}

impl Default for MprisSource {
    fn default() -> Self {
        Self::new()
    }
}

/// Cached session-bus connection. `zbus::blocking::Connection::session()`
/// returns `Err` if there is no session bus (no `dbus-daemon` /
/// `dbus-broker` running), which on a headless build manifests as a
/// `SourceError::Transient` the next poll can retry — the daemon
/// starting later makes the source start working without a restart.
static CONNECTION: OnceLock<std::sync::Mutex<Option<Connection>>> = OnceLock::new();

fn connection_slot() -> &'static std::sync::Mutex<Option<Connection>> {
    CONNECTION.get_or_init(|| std::sync::Mutex::new(None))
}

fn acquire_connection() -> Result<Connection, SourceError> {
    {
        let slot = connection_slot().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(conn) = slot.as_ref() {
            return Ok(conn.clone());
        }
    }
    let conn = Connection::session()
        .map_err(|e| SourceError::Transient(format!("D-Bus session bus unavailable: {e}")))?;
    {
        let mut slot = connection_slot().lock().unwrap_or_else(|e| e.into_inner());
        *slot = Some(conn.clone());
    }
    Ok(conn)
}

impl PlaybackSource for MprisSource {
    fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError> {
        // Start the signal relay on the first poll. Idempotent, non-blocking,
        // and a no-op failure path (no bus) — recency then comes from this
        // source's own observation clock.
        events::ensure_started();
        let conn = acquire_connection()?;

        let names = list_mpris_bus_names(&conn)?;
        let player_count = names.len();
        if player_count == 0 {
            log::debug!("[SOURCES] MprisSource: no MPRIS sessions registered");
            self.probe = Some(ProbeDetails {
                player_count: Some(0),
                selected: None,
            });
            return Ok(None);
        }

        // One status read per registered player. A player that cannot answer
        // is `Unknown` (ranked last, never selected) rather than an error that
        // would fail the whole poll.
        let relay_live = events::status().is_live();
        let mut sessions: Vec<(String, Option<String>, Option<i64>)> =
            Vec::with_capacity(player_count);
        for name in &names {
            let bus_name = name.as_str().to_string();
            let status = read_playback_status(&conn, &bus_name)?;
            // Extra `GetNameOwner` round-trip only when the relay is live:
            // the relay keys recency by the bus's unique name, not by the
            // well-known one.
            let relay_recency = if relay_live {
                signal_recency(&conn, &bus_name)
            } else {
                None
            };
            sessions.push((bus_name, status, relay_recency));
        }

        let now_ms = self.now_ms();
        let candidates = build_candidates(&sessions, &mut self.observed_playing, now_ms);
        let Some(idx) = selection::select_session(&candidates, self.last_active.as_deref()) else {
            log::debug!(
                "[SOURCES] MprisSource: {player_count} sessions registered, none can answer \
                 (stopped or unreadable)"
            );
            self.probe = Some(ProbeDetails {
                player_count: Some(player_count as u32),
                selected: None,
            });
            return Ok(None);
        };

        let chosen = &candidates[idx];
        self.last_active = Some(chosen.key.clone());
        self.probe = Some(ProbeDetails {
            player_count: Some(player_count as u32),
            selected: Some(chosen.key.clone()),
        });
        log::debug!(
            "[SOURCES] MprisSource: selected {} of {player_count} session(s) ({:?})",
            chosen.key,
            chosen.playback
        );

        let metadata = read_metadata(&conn, &chosen.key)?;
        Ok(Some(metadata_to_now_playing(
            metadata,
            chosen.playback.as_mpris_status().map(str::to_string),
        )))
    }

    fn capabilities(&self) -> SourceCaps {
        // Most MPRIS implementations populate the spec-required
        // `Metadata` keys (`xesam:title`, `xesam:artist`, `xesam:album`,
        // `mpris:artUrl`) and `PlaybackStatus`. `mpris:length` is
        // optional — many streaming clients leave it unset.
        SourceCaps {
            has_progress: false,
            has_duration: true,
            has_album_art: true,
        }
    }

    fn id(&self) -> PlaybackSourceId {
        PlaybackSourceId::Mpris
    }

    /// Enumerated-session facts from the last poll (count + chosen bus name),
    /// for the read-only health probe. Metadata never leaves `NowPlaying`.
    fn last_probe_details(&self) -> Option<ProbeDetails> {
        self.probe.clone()
    }

    fn as_any_mut(&mut self) -> &mut dyn std::any::Any {
        self
    }
}

/// Walk the session bus for every name under `org.mpris.MediaPlayer2.*`
/// and return them as owned names. The bus daemon exposes a name list
/// via the `org.freedesktop.DBus` interface; the call uses the standard
/// `ListNames` method.
fn list_mpris_bus_names(conn: &Connection) -> Result<Vec<OwnedBusName>, SourceError> {
    let dbus_proxy: Proxy<'_> = Proxy::new(
        conn,
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
    )
    .map_err(|e| SourceError::Transient(format!("MPRIS ListNames proxy build failed: {e}")))?;
    let raw: Vec<String> = dbus_proxy
        .call_method("ListNames", &())
        .map_err(|e| SourceError::Transient(format!("MPRIS ListNames failed: {e}")))?
        .body()
        .deserialize()
        .map_err(|e| SourceError::Transient(format!("MPRIS ListNames deserialize failed: {e}")))?;
    let prefix = "org.mpris.MediaPlayer2.";
    Ok(raw
        .into_iter()
        .filter_map(|n| {
            if n.starts_with(prefix) {
                OwnedBusName::try_from(n).ok()
            } else {
                None
            }
        })
        .collect())
}

/// Compose the selection policy's candidates from one enumeration.
///
/// `sessions` is `(bus name, raw PlaybackStatus, relay recency)` per registered
/// player. `observed` is this source's own fallback clock and is updated in
/// place: a session that reports `Playing` on this poll is stamped with
/// `now_ms`.
///
/// Recency is the relay's when the relay has seen that player speak, and this
/// source's coarse observation otherwise. Both are milliseconds on the same
/// process-wide monotonic epoch ([`events::now_ms`]), so they are directly
/// comparable even after the source is rebuilt; the observation is stamped in
/// place and the relay timestamp is never merged with `max` because the
/// observation ticks at the polling interval, so every player observed playing
/// in the same poll would tie at `now_ms` and drown out the precise signal.
/// The signal is the better measurement whenever it exists; the observation is
/// the honest fallback when it does not.
///
/// Pure apart from the `observed` map it owns — no D-Bus, so the whole
/// multi-player decision is testable with fixture data.
fn build_candidates(
    sessions: &[(String, Option<String>, Option<i64>)],
    observed: &mut HashMap<String, i64>,
    now_ms: i64,
) -> Vec<SessionCandidate> {
    let mut candidates = Vec::with_capacity(sessions.len());
    for (bus_name, raw_status, relay_recency) in sessions {
        let playback = SessionPlayback::from_mpris_status(raw_status.as_deref());
        if playback == SessionPlayback::Playing {
            observed.insert(bus_name.clone(), now_ms);
        }
        let recency = relay_recency.or_else(|| observed.get(bus_name).copied());
        candidates.push(SessionCandidate::new(bus_name.clone(), playback).with_activity(recency));
    }
    candidates
}

/// Relay recency for a well-known bus name, resolved through the bus's
/// `GetNameOwner`. The relay sees signals from a player's **unique** name
/// (`:1.42`), which is what it keys its map by. Any failure (owner looked up
/// between the name vanishing and this call, a bus hiccup) yields `None`,
/// which the policy treats as "recency unknown" rather than an error.
fn signal_recency(conn: &Connection, bus_name: &str) -> Option<i64> {
    let owner = get_name_owner(conn, bus_name).ok()?;
    events::recency_of(&owner)
}

/// `org.freedesktop.DBus.GetNameOwner` for a well-known name.
fn get_name_owner(conn: &Connection, bus_name: &str) -> Result<String, SourceError> {
    let dbus_proxy: Proxy<'_> = Proxy::new(
        conn,
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
    )
    .map_err(|e| SourceError::Transient(format!("MPRIS GetNameOwner proxy build failed: {e}")))?;
    let owner: String = dbus_proxy
        .call_method("GetNameOwner", &bus_name)
        .map_err(|e| SourceError::Transient(format!("MPRIS GetNameOwner failed: {e}")))?
        .body()
        .deserialize()
        .map_err(|e| {
            SourceError::Transient(format!("MPRIS GetNameOwner deserialize failed: {e}"))
        })?;
    Ok(owner)
}

/// Read `PlaybackStatus` from the `org.mpris.MediaPlayer2.Player` interface
/// of a given bus name. Returns `Ok(None)` on the "no such property" /
/// "no reply" path so the picker can ignore a missing peer.
fn read_playback_status(conn: &Connection, bus_name: &str) -> Result<Option<String>, SourceError> {
    let path = bus_name.to_string();
    let proxy: Proxy<'_> = match Proxy::new(
        conn,
        path.clone(),
        "/org/mpris/MediaPlayer2",
        "org.freedesktop.DBus.Properties",
    ) {
        Ok(p) => p,
        Err(_) => return Ok(None),
    };
    let reply = proxy.call_method("Get", &("org.mpris.MediaPlayer2.Player", "PlaybackStatus"));
    let msg = match reply {
        Ok(m) => m,
        Err(_) => return Ok(None),
    };
    let value: zbus::zvariant::OwnedValue = match msg.body().deserialize() {
        Ok(v) => v,
        Err(_) => return Ok(None),
    };
    Ok(Some(value.to_string()))
}

/// Read the `Metadata` property of the player and return it as a flat
/// `HashMap<String, String>`. The values are still typed (`Value::Str`,
/// `Value::Array`, etc.); the conversion to `NowPlaying` happens in
/// [`metadata_to_now_playing`]. Returning `String` keeps the trait
/// free of `zvariant`'s lifetime parameters — zvariant values are not
/// `'static`, and a `zvariant::Value<'a>` cannot outlive the D-Bus
/// reply it came from. Stringifying is lossy for arrays; the helper
/// readers (`read_first_string_array`) re-parse the comma-joined form.
fn read_metadata(
    conn: &Connection,
    bus_name: &str,
) -> Result<HashMap<String, String>, SourceError> {
    let path = bus_name.to_string();
    let proxy: Proxy<'_> = Proxy::new(
        conn,
        path,
        "/org/mpris/MediaPlayer2",
        "org.freedesktop.DBus.Properties",
    )
    .map_err(|e| SourceError::Transient(format!("MPRIS Properties proxy build failed: {e}")))?;
    let msg = proxy
        .call_method("Get", &("org.mpris.MediaPlayer2.Player", "Metadata"))
        .map_err(|e| SourceError::Transient(format!("MPRIS Metadata Get failed: {e}")))?;
    // Bind the body to a `let` so the deserialized `Value<'_>` lifetimes
    // are tied to a local that outlives the `let map = …` expression —
    // chaining `msg.body().deserialize()` would create a temporary
    // `MessageBody<'_>` that is dropped at the end of the statement,
    // dangling the borrowed `Value<'_>` entries inside the map.
    let body = msg.body();
    let map: HashMap<String, zbus::zvariant::Value<'_>> = body
        .deserialize()
        .map_err(|e| SourceError::Transient(format!("MPRIS Metadata deserialize failed: {e}")))?;
    Ok(map
        .into_iter()
        .map(|(k, v)| (k, value_to_string(&v)))
        .collect())
}

/// Convert a zvariant value to its string form. Arrays render as
/// comma-joined elements; numbers as their base-10 representation;
/// everything else falls back to `format!("{v:?}")` so an unrecognised
/// type is still observable in the diagnostic snapshot.
fn value_to_string(v: &zbus::zvariant::Value<'_>) -> String {
    use zbus::zvariant::Value;
    match v {
        Value::Str(s) => s.to_string(),
        Value::U8(n) => n.to_string(),
        Value::I16(n) => n.to_string(),
        Value::U16(n) => n.to_string(),
        Value::I32(n) => n.to_string(),
        Value::U32(n) => n.to_string(),
        Value::I64(n) => n.to_string(),
        Value::U64(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Array(arr) => arr
            .iter()
            .map(value_to_string)
            .collect::<Vec<_>>()
            .join(", "),
        _ => format!("{v:?}"),
    }
}

/// Flatten the MPRIS metadata map + playback status into the trait
/// shape. Each field has a default so a sparse metadata map (a player
/// that did not advertise album art, for example) still produces a
/// `NowPlaying` — the formatter pipeline treats empty strings as
/// "substitute the placeholder".
fn metadata_to_now_playing(
    map: HashMap<String, String>,
    playback_status: Option<String>,
) -> NowPlaying {
    let title = read_string(&map, "xesam:title");
    let album = read_string(&map, "xesam:album");
    let artist = read_first_string_array(&map, "xesam:artist").unwrap_or_default();
    let album_art_url = read_string(&map, "mpris:artUrl");
    let is_playing = playback_status.as_deref() == Some("Playing");
    let duration_ms = read_u64(&map, "mpris:length") / 1_000;
    // `Position` is not in the Metadata map; it is exposed via the
    // `Position` property of `org.mpris.MediaPlayer2.Player`, which we
    // intentionally skip here to keep the poll cycle to one D-Bus call
    // per session. A future enhancement can add a second read.
    let progress_ms: Option<u64> = None;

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

fn read_string(map: &HashMap<String, String>, key: &str) -> String {
    map.get(key).cloned().unwrap_or_default()
}

fn read_u64(map: &HashMap<String, String>, key: &str) -> u64 {
    map.get(key)
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0)
}

/// MPRIS exposes multi-valued strings (`xesam:artist` is an array of
/// names). After the stringifying pass in `read_metadata` an array
/// renders as a comma-joined string — split on the first comma and
/// take the head. The formatter has no concept of "artist 1 / artist
/// 2" today.
fn read_first_string_array(map: &HashMap<String, String>, key: &str) -> Option<String> {
    let raw = map.get(key)?;
    let head = raw.split(',').next()?.trim();
    if head.is_empty() {
        None
    } else {
        Some(head.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn metadata_with(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        let mut m: HashMap<String, String> = HashMap::new();
        for (k, v) in pairs {
            m.insert((*k).to_string(), (*v).to_string());
        }
        m
    }

    /// The conversion from a populated metadata map must produce a
    /// `NowPlaying` whose every field matches the map. The MPRIS spec
    /// stores `mpris:length` in microseconds — the conversion divides by
    /// 1_000 to produce milliseconds.
    #[test]
    fn metadata_to_now_playing_full_map() {
        let map = metadata_with(&[
            ("xesam:title", "Bohemian Rhapsody"),
            ("xesam:artist", "Queen"),
            ("xesam:album", "A Night at the Opera"),
            ("mpris:artUrl", "https://example.com/art.jpg"),
            ("mpris:length", "355000000"),
        ]);
        let np = metadata_to_now_playing(map, Some("Playing".into()));
        assert_eq!(np.title, "Bohemian Rhapsody");
        assert_eq!(np.artist, "Queen");
        assert_eq!(np.album, "A Night at the Opera");
        assert_eq!(np.album_art_url, "https://example.com/art.jpg");
        assert!(np.is_playing);
        assert_eq!(np.duration_ms, 355_000);
        assert!(np.progress_ms.is_none());
    }

    /// `PlaybackStatus == "Paused"` must produce `is_playing == false`
    /// even with a populated metadata map — the user-facing status
    /// reflects a paused track.
    #[test]
    fn metadata_to_now_playing_paused_is_not_playing() {
        let map = metadata_with(&[("xesam:title", "Bohemian Rhapsody")]);
        let np = metadata_to_now_playing(map, Some("Paused".into()));
        assert!(!np.is_playing);
    }

    /// A sparse map (no album art, no length) still produces a
    /// `NowPlaying` — the formatter treats the empty string as "use the
    /// placeholder". This is the common case for many browser-based
    /// players that do not advertise album art.
    #[test]
    fn metadata_to_now_playing_sparse_map() {
        let map: HashMap<String, String> = HashMap::new();
        let np = metadata_to_now_playing(map, Some("Playing".into()));
        assert!(np.title.is_empty());
        assert!(np.artist.is_empty());
        assert!(np.album.is_empty());
        assert!(np.album_art_url.is_empty());
        assert!(np.is_playing);
        assert_eq!(np.duration_ms, 0);
    }

    /// `read_first_string_array` returns the first entry of a
    /// comma-joined artist list — the formatter does not understand
    /// "artist 1 / artist 2" today.
    #[test]
    fn read_first_string_array_picks_first_artist() {
        let mut m: HashMap<String, String> = HashMap::new();
        m.insert("xesam:artist".into(), "First, Second".into());
        let first = read_first_string_array(&m, "xesam:artist");
        assert_eq!(first.as_deref(), Some("First"));
    }

    #[test]
    fn source_id_is_mpris() {
        let s = MprisSource::new();
        assert_eq!(s.id(), PlaybackSourceId::Mpris);
    }

    #[test]
    fn capabilities_advertises_full_set() {
        let s = MprisSource::new();
        let caps = s.capabilities();
        assert!(caps.has_duration);
        assert!(caps.has_album_art);
        // MPRIS does not surface `Position` cheaply — the poll loop
        // skips it for now and the gate treats `progress_ms = None`
        // like Spotify's live-track case.
        assert!(!caps.has_progress);
    }

    // -----------------------------------------------------------------
    // V6-15: multi-player selection with fixture data (no D-Bus)
    // -----------------------------------------------------------------

    fn session(
        name: &str,
        status: &str,
        relay: Option<i64>,
    ) -> (String, Option<String>, Option<i64>) {
        (name.to_string(), Some(status.to_string()), relay)
    }

    /// The whole point of V6-15: a `Playing` player beats a `Paused` one even
    /// when the paused player spoke more recently.
    #[test]
    fn playing_player_beats_a_more_recent_paused_one() {
        let sessions = vec![
            session("org.mpris.MediaPlayer2.vlc", "Paused", Some(9_000)),
            session("org.mpris.MediaPlayer2.spotify", "Playing", Some(10)),
        ];
        let mut observed = HashMap::new();
        let candidates = build_candidates(&sessions, &mut observed, 100);
        let picked = selection::selected_session(&candidates, None).expect("a session answers");
        assert_eq!(picked.key, "org.mpris.MediaPlayer2.spotify");
        assert_eq!(picked.playback, SessionPlayback::Playing);
    }

    /// Between two playing players the more recent activity wins, and the
    /// enumeration order does not matter.
    #[test]
    fn most_recent_playing_player_wins_in_either_order() {
        let mut forward = vec![
            session("org.mpris.MediaPlayer2.a", "Playing", Some(1_000)),
            session("org.mpris.MediaPlayer2.b", "Playing", Some(2_000)),
        ];
        let mut observed = HashMap::new();
        let candidates = build_candidates(&forward, &mut observed, 5_000);
        assert_eq!(
            selection::selected_session(&candidates, None).map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.b")
        );
        forward.reverse();
        let mut observed = HashMap::new();
        let candidates = build_candidates(&forward, &mut observed, 5_000);
        assert_eq!(
            selection::selected_session(&candidates, None).map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.b")
        );
    }

    /// A player that says nothing on the bus still gets a recency from this
    /// source's own "last seen playing" clock — that is what keeps selection
    /// deterministic when the relay is not live.
    #[test]
    fn observation_clock_supplies_recency_without_signals() {
        let sessions = vec![
            session("org.mpris.MediaPlayer2.a", "Playing", None),
            session("org.mpris.MediaPlayer2.b", "Paused", None),
        ];
        let mut observed = HashMap::new();
        let candidates = build_candidates(&sessions, &mut observed, 42);
        let playing = candidates
            .iter()
            .find(|c| c.key.ends_with(".a"))
            .expect("player a");
        assert_eq!(playing.last_activity, Some(42));
        let paused = candidates
            .iter()
            .find(|c| c.key.ends_with(".b"))
            .expect("player b");
        assert_eq!(paused.last_activity, None, "a paused player is not stamped");
        assert_eq!(observed.get("org.mpris.MediaPlayer2.a"), Some(&42));
    }

    /// The signal clock is preferred over the coarse observation clock
    /// whenever the relay has seen the player speak — even if the signal
    /// timestamp is numerically older, because the observation only ticks at
    /// the polling interval.
    #[test]
    fn signal_recency_is_preferred_over_the_observation_clock() {
        let mut observed = HashMap::new();
        observed.insert("org.mpris.MediaPlayer2.spotify".to_string(), 100);
        let sessions = vec![session(
            "org.mpris.MediaPlayer2.spotify",
            "Playing",
            Some(500),
        )];
        let candidates = build_candidates(&sessions, &mut observed, 1_000);
        assert_eq!(candidates[0].last_activity, Some(500));
        // With no signal for the player the observation is used instead.
        let sessions = vec![session("org.mpris.MediaPlayer2.spotify", "Playing", None)];
        let candidates = build_candidates(&sessions, &mut observed, 2_000);
        assert_eq!(candidates[0].last_activity, Some(2_000));
    }

    /// An unreadable player is `Unknown`: ranked last and never selected even
    /// though it is the only session with a fresh signal.
    #[test]
    fn unreadable_player_is_never_selected() {
        let sessions = vec![
            (
                "org.mpris.MediaPlayer2.broken".to_string(),
                None,
                Some(9_999),
            ),
            session("org.mpris.MediaPlayer2.vlc", "Stopped", Some(9_998)),
        ];
        let mut observed = HashMap::new();
        let candidates = build_candidates(&sessions, &mut observed, 10_000);
        assert_eq!(candidates[0].playback, SessionPlayback::Unknown);
        assert_eq!(candidates[1].playback, SessionPlayback::Stopped);
        assert_eq!(selection::select_session(&candidates, None), None);
    }

    /// A source rebuild must not reset the observation clock against the
    /// process-wide relay clock: two `MprisSource`s built at different times
    /// read the same monotonic epoch.
    #[test]
    fn source_rebuild_keeps_the_shared_process_epoch() {
        let first = MprisSource::new();
        let t0 = first.now_ms();
        std::thread::sleep(std::time::Duration::from_millis(15));
        let rebuilt = MprisSource::new();
        let t1 = rebuilt.now_ms();
        assert!(
            t1 > t0,
            "a rebuilt source must stay on the shared epoch (t0={t0}, t1={t1})"
        );
    }

    /// After a source rebuild, a fresh observation on the shared epoch must
    /// beat a stale relay timestamp left over from before the rebuild. The
    /// pre-rebuild observation (100) and stale relay stamp (90_000) are older
    /// than the new observation tick (90_500); before the clocks were unified
    /// the stale relay value outranked the fresh observation near zero.
    #[test]
    fn fresh_observation_beats_stale_relay_after_source_clock_reset() {
        let mut observed = HashMap::new();
        observed.insert("org.mpris.MediaPlayer2.fresh".to_string(), 100);
        let sessions = vec![
            session("org.mpris.MediaPlayer2.stale", "Playing", Some(90_000)),
            session("org.mpris.MediaPlayer2.fresh", "Playing", None),
        ];
        let candidates = build_candidates(&sessions, &mut observed, 90_500);
        let picked = selection::selected_session(&candidates, None).expect("a session answers");
        assert_eq!(picked.key, "org.mpris.MediaPlayer2.fresh");
        let fresh = candidates
            .iter()
            .find(|c| c.key.ends_with(".fresh"))
            .expect("fresh candidate");
        assert_eq!(fresh.last_activity, Some(90_500));
    }

    /// An empty enumeration produces no candidates and no answer.
    #[test]
    fn no_registered_players_produce_no_candidates() {
        let mut observed = HashMap::new();
        let candidates = build_candidates(&[], &mut observed, 1);
        assert!(candidates.is_empty());
        assert_eq!(selection::select_session(&candidates, None), None);
        assert!(observed.is_empty());
    }

    /// The previous winner keeps the slot when two playing players tie.
    #[test]
    fn previous_winner_is_sticky_on_a_tie() {
        let sessions = vec![
            session("org.mpris.MediaPlayer2.alpha", "Playing", None),
            session("org.mpris.MediaPlayer2.zulu", "Playing", None),
        ];
        let mut observed = HashMap::new();
        let candidates = build_candidates(&sessions, &mut observed, 7);
        // Both were stamped with 7 by the observation clock, so this is a
        // genuine tie on rank and recency.
        assert_eq!(
            selection::selected_session(&candidates, None).map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.alpha")
        );
        assert_eq!(
            selection::selected_session(&candidates, Some("org.mpris.MediaPlayer2.zulu"))
                .map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.zulu")
        );
    }
}
