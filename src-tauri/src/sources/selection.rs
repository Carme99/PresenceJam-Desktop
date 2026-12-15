//! Pure, cross-platform media-session selection policy (V6-15).
//!
//! Both OS media-session sources enumerate **every** session the platform
//! reports and then ask this module which one should answer the poll:
//!
//! - `sources::mpris` walks every `org.mpris.MediaPlayer2.*` name on the
//!   session bus.
//! - `sources::smc` walks every
//!   `GlobalSystemMediaTransportControlsSession`.
//!
//! The rule has to be identical on both platforms, deterministic for equal
//! scores (the D-Bus `ListNames` order and the WinRT session order are both
//! unspecified, so "first one wins" would flap between polls), and it has to
//! be provable without a live bus or a Windows host. That is what this module
//! is: no I/O, no platform types, no globals.
//!
//! ## The rule (exact tie-break order)
//!
//! 1. **Playback rank.** `Playing` (3) beats `Paused` (2). `Stopped` (1) and
//!    `Unknown` (0) are never selected: a stopped session has no current item
//!    to report and an unreadable status cannot be trusted, so neither can
//!    answer a poll. Their rank still exists so a `Stopped` session is
//!    ordered above an unreadable one when the list is inspected for health.
//! 2. **Recency of the last relevant activity.** A candidate with a known
//!    timestamp beats one without; a larger timestamp wins. "Relevant
//!    activity" is whatever the platform can honestly supply: on Linux the
//!    MPRIS event relay's last `PropertiesChanged`/`Seeked` signal for that
//!    player, falling back to the last poll in which the source observed the
//!    player `Playing` (both on one process-wide monotonic epoch); on Windows
//!    the session's `LastUpdatedTime`.
//! 3. **Stickiness.** At equal rank and equal recency, the session that
//!    answered the previous poll wins, so a paused Spotify does not hand over
//!    to a paused browser tab that registers later.
//! 4. **Stable key order.** Otherwise the lexicographically smallest key
//!    (MPRIS bus name, SMTC app id) wins — deterministic for any input order,
//!    which is what keeps two identical polls identical.
//!
//! Every step is a total order on the fields, so `select_session` never
//! depends on iteration order for anything but the final, explicitly-specified
//! key comparison.

/// Playback status as the selection policy sees it, normalised across MPRIS
/// (`PlaybackStatus`: `Playing` / `Paused` / `Stopped`) and SMTC
/// (`GlobalSystemMediaTransportControlsSessionPlaybackStatus`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum SessionPlayback {
    /// Status could not be read. Ranked lowest and never selected.
    Unknown,
    /// The session reports it is not playing and has no current item.
    Stopped,
    /// A current item exists but playback is paused.
    Paused,
    /// A current item exists and playback is running.
    Playing,
}

impl SessionPlayback {
    /// Parse an MPRIS `PlaybackStatus` string. The spec defines exactly three
    /// values; anything else (a player that renders `"playing"`, a missing
    /// property) is `Unknown` rather than a guess.
    pub fn from_mpris_status(status: Option<&str>) -> Self {
        match status {
            Some("Playing") => SessionPlayback::Playing,
            Some("Paused") => SessionPlayback::Paused,
            Some("Stopped") => SessionPlayback::Stopped,
            _ => SessionPlayback::Unknown,
        }
    }

    /// Whether a session in this state has something to report. Only
    /// `Playing` and `Paused` qualify — see the module docs.
    pub fn can_answer(self) -> bool {
        matches!(self, SessionPlayback::Playing | SessionPlayback::Paused)
    }

    /// Render back to the MPRIS `PlaybackStatus` spelling, for the metadata
    /// conversion helper (which historically takes the raw string). `Unknown`
    /// has no spelling — a status that could not be read stays unreadable.
    pub fn as_mpris_status(self) -> Option<&'static str> {
        match self {
            SessionPlayback::Playing => Some("Playing"),
            SessionPlayback::Paused => Some("Paused"),
            SessionPlayback::Stopped => Some("Stopped"),
            SessionPlayback::Unknown => None,
        }
    }

    /// Ordering rank: higher is better. Exposed for the health report and for
    /// tests that pin the ordering rather than duplicating it.
    pub fn rank(self) -> u8 {
        match self {
            SessionPlayback::Playing => 3,
            SessionPlayback::Paused => 2,
            SessionPlayback::Stopped => 1,
            SessionPlayback::Unknown => 0,
        }
    }
}

/// One enumerated media session, reduced to what the policy needs.
///
/// `key` is the session's stable identity on its platform: the MPRIS
/// well-known bus name (`org.mpris.MediaPlayer2.spotify`) or the SMTC
/// `SourceAppUserModelId`. It is also the tie-break of last resort, so it must
/// be stable for the lifetime of the session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionCandidate {
    pub key: String,
    pub playback: SessionPlayback,
    /// Platform-supplied recency of the last relevant activity, in whatever
    /// monotonic unit the platform uses (microseconds of `LastUpdatedTime`
    /// ticks on Windows; milliseconds on the process-wide monotonic epoch
    /// shared by the MPRIS relay and source observation clock). Only compared
    /// between candidates from the same poll, so the unit never has to be
    /// converted.
    pub last_activity: Option<i64>,
}

impl SessionCandidate {
    pub fn new(key: impl Into<String>, playback: SessionPlayback) -> Self {
        Self {
            key: key.into(),
            playback,
            last_activity: None,
        }
    }

    pub fn with_activity(mut self, last_activity: Option<i64>) -> Self {
        self.last_activity = last_activity;
        self
    }
}

/// True when `a` should be selected ahead of `b`.
fn ranks_ahead(
    a: &SessionCandidate,
    b: &SessionCandidate,
    previous: Option<&str>,
) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    // 1. Playback rank.
    match a.playback.rank().cmp(&b.playback.rank()) {
        Ordering::Equal => {}
        other => return other,
    }
    // 2. Recency: known beats unknown, then larger wins.
    let recency = match (a.last_activity, b.last_activity) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => Ordering::Greater,
        (None, Some(_)) => Ordering::Less,
        (None, None) => Ordering::Equal,
    };
    if recency != Ordering::Equal {
        return recency;
    }
    // 3. Stickiness: the previous winner keeps the slot on a tie.
    if let Some(prev) = previous {
        let a_is_prev = a.key == prev;
        let b_is_prev = b.key == prev;
        if a_is_prev != b_is_prev {
            return if a_is_prev {
                Ordering::Greater
            } else {
                Ordering::Less
            };
        }
    }
    // 4. Stable key order, reversed: the *smallest* key wins, and this
    // comparator's `Greater` means "a is selected first". Swapping the
    // operands makes the smallest key sort first.
    b.key.cmp(&a.key)
}

/// Pick the session that should answer this poll, as an index into
/// `candidates`. `previous` is the key that answered the last poll, used only
/// as the step-3 tie-break.
///
/// `None` means no session can answer: an empty enumeration, or only
/// `Stopped`/`Unknown` sessions.
pub fn select_session(candidates: &[SessionCandidate], previous: Option<&str>) -> Option<usize> {
    let mut best: Option<usize> = None;
    for (idx, candidate) in candidates.iter().enumerate() {
        if !candidate.playback.can_answer() {
            continue;
        }
        match best {
            None => best = Some(idx),
            Some(best_idx) => {
                if ranks_ahead(candidate, &candidates[best_idx], previous)
                    == std::cmp::Ordering::Greater
                {
                    best = Some(idx);
                }
            }
        }
    }
    best
}

/// The candidate selected by [`select_session`], if any.
pub fn selected_session<'a>(
    candidates: &'a [SessionCandidate],
    previous: Option<&str>,
) -> Option<&'a SessionCandidate> {
    select_session(candidates, previous).map(|idx| &candidates[idx])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cand(key: &str, playback: SessionPlayback, activity: Option<i64>) -> SessionCandidate {
        SessionCandidate::new(key, playback).with_activity(activity)
    }

    fn played(key: &str, activity: Option<i64>) -> SessionCandidate {
        cand(key, SessionPlayback::Playing, activity)
    }

    #[test]
    fn playing_beats_paused_even_when_the_paused_session_is_more_recent() {
        let list = [
            cand(
                "org.mpris.MediaPlayer2.vlc",
                SessionPlayback::Paused,
                Some(9_000),
            ),
            played("org.mpris.MediaPlayer2.spotify", Some(1_000)),
        ];
        let picked = selected_session(&list, None).expect("a session answers");
        assert_eq!(picked.key, "org.mpris.MediaPlayer2.spotify");
    }

    #[test]
    fn more_recent_activity_wins_between_two_playing_sessions() {
        let list = [
            played("org.mpris.MediaPlayer2.a", Some(1_000)),
            played("org.mpris.MediaPlayer2.b", Some(2_000)),
        ];
        let picked = selected_session(&list, None).expect("a session answers");
        assert_eq!(picked.key, "org.mpris.MediaPlayer2.b");
        // Reversing the enumeration order must not change the answer.
        let reversed: Vec<_> = list.iter().rev().cloned().collect();
        let picked = selected_session(&reversed, None).expect("a session answers");
        assert_eq!(picked.key, "org.mpris.MediaPlayer2.b");
    }

    #[test]
    fn known_recency_beats_unknown_recency_at_equal_rank() {
        let list = [
            played("org.mpris.MediaPlayer2.unknown", None),
            played("org.mpris.MediaPlayer2.known", Some(1)),
        ];
        let picked = selected_session(&list, None).expect("a session answers");
        assert_eq!(picked.key, "org.mpris.MediaPlayer2.known");
    }

    #[test]
    fn the_previous_session_keeps_the_slot_on_a_full_tie() {
        let list = [
            played("org.mpris.MediaPlayer2.alpha", Some(500)),
            played("org.mpris.MediaPlayer2.zulu", Some(500)),
        ];
        let picked = selected_session(&list, None).expect("a session answers");
        assert_eq!(
            picked.key, "org.mpris.MediaPlayer2.alpha",
            "without a previous winner the smallest key wins"
        );
        let picked = selected_session(&list, Some("org.mpris.MediaPlayer2.zulu"))
            .expect("a session answers");
        assert_eq!(
            picked.key, "org.mpris.MediaPlayer2.zulu",
            "the previous winner is sticky on a full tie"
        );
        // Reversed input gives the same answers: the rule is order-free.
        let reversed: Vec<_> = list.iter().rev().cloned().collect();
        assert_eq!(
            selected_session(&reversed, Some("org.mpris.MediaPlayer2.zulu"))
                .map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.zulu")
        );
        assert_eq!(
            selected_session(&reversed, None).map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.alpha")
        );
    }

    #[test]
    fn a_previous_key_that_is_gone_does_not_affect_the_result() {
        let list = [
            played("org.mpris.MediaPlayer2.alpha", Some(500)),
            played("org.mpris.MediaPlayer2.zulu", Some(500)),
        ];
        let picked =
            selected_session(&list, Some("org.mpris.MediaPlayer2.gone")).expect("a session");
        assert_eq!(picked.key, "org.mpris.MediaPlayer2.alpha");
    }

    #[test]
    fn stickiness_loses_to_rank_and_to_recency() {
        // Previous is paused; a playing session must take over.
        let list = [
            cand(
                "org.mpris.MediaPlayer2.prev",
                SessionPlayback::Paused,
                Some(9_000),
            ),
            played("org.mpris.MediaPlayer2.new", Some(10)),
        ];
        assert_eq!(
            selected_session(&list, Some("org.mpris.MediaPlayer2.prev")).map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.new")
        );
        // Previous is playing but stale; the fresher playing session wins.
        let list = [
            played("org.mpris.MediaPlayer2.prev", Some(10)),
            played("org.mpris.MediaPlayer2.new", Some(10_000)),
        ];
        assert_eq!(
            selected_session(&list, Some("org.mpris.MediaPlayer2.prev")).map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.new")
        );
    }

    #[test]
    fn an_empty_enumeration_has_no_answer() {
        assert_eq!(select_session(&[], None), None);
        assert_eq!(selected_session(&[], Some("anything")), None);
    }

    #[test]
    fn stopped_and_unreadable_sessions_never_answer() {
        let list = [
            cand(
                "org.mpris.MediaPlayer2.stopped",
                SessionPlayback::Stopped,
                Some(9_000),
            ),
            cand(
                "org.mpris.MediaPlayer2.broken",
                SessionPlayback::Unknown,
                None,
            ),
        ];
        assert_eq!(select_session(&list, None), None);
        assert_eq!(selected_session(&list, None), None);
        // Health still sees a total order over them.
        assert!(SessionPlayback::Stopped.rank() > SessionPlayback::Unknown.rank());
        assert!(!SessionPlayback::Stopped.can_answer());
        assert!(!SessionPlayback::Unknown.can_answer());
    }

    #[test]
    fn a_paused_session_alone_still_answers() {
        let list = [cand(
            "org.mpris.MediaPlayer2.vlc",
            SessionPlayback::Paused,
            None,
        )];
        assert_eq!(
            selected_session(&list, None).map(|c| c.key.as_str()),
            Some("org.mpris.MediaPlayer2.vlc")
        );
    }

    #[test]
    fn selection_returns_an_index_into_the_original_slice() {
        let list = [
            cand("a-stopped", SessionPlayback::Stopped, Some(1)),
            cand("b-broken", SessionPlayback::Unknown, None),
            played("c-playing", Some(10)),
            cand("d-paused", SessionPlayback::Paused, Some(99)),
        ];
        assert_eq!(select_session(&list, None), Some(2));
        assert_eq!(list[2].key, "c-playing");
    }

    #[test]
    fn rank_is_strictly_ordered() {
        assert!(SessionPlayback::Playing.rank() > SessionPlayback::Paused.rank());
        assert!(SessionPlayback::Paused.rank() > SessionPlayback::Stopped.rank());
        assert!(SessionPlayback::Stopped.rank() > SessionPlayback::Unknown.rank());
    }

    #[test]
    fn mpris_status_parsing_is_exact_and_never_guesses() {
        assert_eq!(
            SessionPlayback::from_mpris_status(Some("Playing")),
            SessionPlayback::Playing
        );
        assert_eq!(
            SessionPlayback::from_mpris_status(Some("Paused")),
            SessionPlayback::Paused
        );
        assert_eq!(
            SessionPlayback::from_mpris_status(Some("Stopped")),
            SessionPlayback::Stopped
        );
        // A player that renders a non-spec spelling, an empty value, or a
        // property that could not be read is Unknown — never Playing.
        for status in [Some("playing"), Some(""), Some("Buffering"), None] {
            assert_eq!(
                SessionPlayback::from_mpris_status(status),
                SessionPlayback::Unknown,
                "status {status:?} must parse as Unknown"
            );
        }
    }

    #[test]
    fn candidate_builders_keep_their_fields() {
        let c = SessionCandidate::new("key", SessionPlayback::Playing);
        assert_eq!(c.key, "key");
        assert_eq!(c.playback, SessionPlayback::Playing);
        assert_eq!(c.last_activity, None);
        assert_eq!(c.clone().with_activity(Some(7)).last_activity, Some(7));
    }
}
