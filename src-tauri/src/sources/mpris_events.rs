//! MPRIS event relay (V6-15) — Linux only.
//!
//! MPRIS players emit `org.freedesktop.DBus.Properties.PropertiesChanged` on
//! `/org/mpris/MediaPlayer2` whenever `PlaybackStatus`/`Metadata` change, and
//! `org.mpris.MediaPlayer2.Player.Seeked` when the user scrubs. Before V6-15
//! the `MprisSource` ignored both: every poll re-read every player's status,
//! and the only notion of "which player is active" was enumeration order plus
//! a sticky last-winner hint.
//!
//! This module is a **short-lived event relay**, not a second poll loop. One
//! detached thread subscribes to signals on that object path and records, per
//! *sender* (the bus's unique name, `:1.42`), when it last spoke. The
//! `MprisSource` then polls the relay for two things:
//!
//! 1. **Recency** — the documented second tie-break of
//!    [`super::selection::select_session`], so "the most recent relevant
//!    activity" is a real observation rather than enumeration order.
//! 2. **Liveness** — whether event-driven recency is available at all, so the
//!    source falls back to its own observation clock instead of treating
//!    absent signals as absent activity.
//!
//! ## Why this does not wake the poll loop
//!
//! The polling driver waits on its own stop channel
//! (`polling/loop.rs`, four `stop_rx.recv_timeout` sites, pinned by that
//! module's structural test) and the V6-15 scope explicitly forbids
//! restructuring it. There is no wake channel to piggyback on, and sending on
//! the stop channel would be read as "stop". So the relay feeds the existing
//! polling path — the source's own next poll — instead of changing the
//! cadence. The interval, the track-end clock and the smart sleep are
//! untouched.
//!
//! ## Degradation
//!
//! - **No session bus** (headless host, sandbox without `DBUS_SESSION_BUS_ADDRESS`,
//!   dbus-daemon not started yet): the worker retries on a bounded,
//!   exponentially-backed-off schedule (6 consecutive failed attempts,
//!   250 ms → 4 s, ≈ 7.7 s in total) and then gives up for the lifetime of the
//!   process. `is_live()` reports `false` and callers fall back to their own
//!   observation clock. Nothing panics, nothing busy-loops, and the source
//!   keeps polling.
//! - **Bus dies mid-stream**: the iterator ends, the worker re-subscribes, and
//!   the recorded recency survives (it is only ever read as a comparison key).
//!   Establishing a `Live` subscription resets the failure budget, so repeated
//!   bus restarts each get the full bounded retry schedule instead of
//!   exhausting a process-lifetime cap.
//! - **One shared clock**: every signal timestamp is milliseconds on the same
//!   process-wide monotonic epoch as `MprisSource`'s observation clock
//!   ([`now_ms`]), so rebuilding a source cannot reset one clock against the
//!   other.
//! - **Storage is bounded**: at most [`MAX_TRACKED_SENDERS`] senders are kept.
//!   Past that the map is cleared on the next event — a fresh map is always
//!   correct, just less informative, and it cannot grow without bound on a
//!   machine that churns short-lived players.
//! - **The relay is optional**: everything here is `Option`-shaped to the
//!   source. No signal, no sender and no bus all degrade to "recency unknown".

#![cfg(target_os = "linux")]

use std::collections::HashMap;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Mutex, Once, OnceLock};
use std::time::{Duration, Instant};

/// Senders remembered at once. A desktop has a handful of players; the cap
/// only exists so a pathological bus cannot grow this map indefinitely.
pub(super) const MAX_TRACKED_SENDERS: usize = 64;

/// Consecutive failed attempts before the worker gives up. A `Live`
/// subscription resets the budget, so this caps one outage rather than the
/// whole process lifetime.
pub(super) const MAX_ATTEMPTS: u32 = 6;

/// Largest backoff between attempts.
pub(super) const MAX_BACKOFF_MS: u64 = 4_000;

/// The MPRIS object path every player exposes both signal families on.
pub(super) const MPRIS_OBJECT_PATH: &str = "/org/mpris/MediaPlayer2";

/// The two signal members a player emits for a meaningful state change.
/// `PropertiesChanged` covers `PlaybackStatus`, `Metadata` and `Position`-style
/// property updates; `Seeked` is the scrub signal. Anything else on that path
/// (a player's own vendor signals) is ignored so the recency clock measures
/// playback activity, not arbitrary chatter.
pub(super) fn relevant_member(member: Option<&str>) -> bool {
    matches!(member, Some("PropertiesChanged") | Some("Seeked"))
}

/// Bounded exponential backoff: 250, 500, 1000, 2000, 4000, 4000 ms.
/// Pure so the schedule is unit-tested rather than inferred from a live bus.
pub(super) fn backoff_ms(attempt: u32) -> u64 {
    let shift = attempt.min(4);
    (250u64 << shift).min(MAX_BACKOFF_MS)
}

/// Worker lifecycle observed by the source.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum RelayPhase {
    /// Not started yet (no poll has asked).
    Idle,
    /// A worker is trying to connect / re-subscribe.
    Connecting,
    /// Subscribed; signals are being recorded.
    Live,
    /// Gave up after the bounded retries.
    Stopped,
}

impl RelayPhase {
    fn as_u8(self) -> u8 {
        match self {
            RelayPhase::Idle => 0,
            RelayPhase::Connecting => 1,
            RelayPhase::Live => 2,
            RelayPhase::Stopped => 3,
        }
    }

    fn from_u8(v: u8) -> Self {
        match v {
            1 => RelayPhase::Connecting,
            2 => RelayPhase::Live,
            3 => RelayPhase::Stopped,
            _ => RelayPhase::Idle,
        }
    }
}

/// What the source can ask about the relay.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct RelayStatus {
    pub phase: RelayPhase,
}

impl RelayStatus {
    pub(super) fn is_live(self) -> bool {
        self.phase == RelayPhase::Live
    }
}

/// Process-wide monotonic epoch shared by this relay and `MprisSource`'s
/// observation clock. Both stamp and compare on this one clock, so rebuilding
/// a source cannot reset one clock against the other.
static EPOCH: OnceLock<Instant> = OnceLock::new();

/// Milliseconds on the process-wide monotonic epoch shared with the relay.
pub(super) fn now_ms() -> i64 {
    EPOCH.get_or_init(Instant::now).elapsed().as_millis() as i64
}

/// The relay's mutable state. Every recorded timestamp is on the shared
/// process-wide epoch ([`now_ms`]).
pub(super) struct RelayState {
    phase: AtomicU8,
    senders: Mutex<HashMap<String, i64>>,
}

impl RelayState {
    fn new() -> Self {
        Self {
            phase: AtomicU8::new(RelayPhase::Idle.as_u8()),
            senders: Mutex::new(HashMap::new()),
        }
    }

    fn now_ms(&self) -> i64 {
        now_ms()
    }

    fn set_phase(&self, phase: RelayPhase) {
        self.phase.store(phase.as_u8(), Ordering::SeqCst);
    }

    /// Record one relevant signal from `sender` at `at_ms`. Bounded: past
    /// [`MAX_TRACKED_SENDERS`] the map starts over.
    fn record_at(&self, sender: &str, at_ms: i64) {
        {
            let mut map = self.senders.lock().unwrap_or_else(|e| e.into_inner());
            if map.len() >= MAX_TRACKED_SENDERS && !map.contains_key(sender) {
                map.clear();
            }
            map.insert(sender.to_string(), at_ms);
        }
    }

    /// Recency of the last relevant signal from `sender`, on the relay clock.
    fn recency_of(&self, sender: &str) -> Option<i64> {
        let map = self.senders.lock().unwrap_or_else(|e| e.into_inner());
        map.get(sender).copied()
    }

    fn status(&self) -> RelayStatus {
        RelayStatus {
            phase: RelayPhase::from_u8(self.phase.load(Ordering::SeqCst)),
        }
    }
}

static STATE: std::sync::OnceLock<RelayState> = std::sync::OnceLock::new();
static START: Once = Once::new();

fn state() -> &'static RelayState {
    STATE.get_or_init(RelayState::new)
}

/// Start the relay worker once per process. Idempotent, non-blocking and
/// panic-free: repeated calls from every poll cost an `Once` check.
pub(super) fn ensure_started() {
    START.call_once(|| {
        let spawned = std::thread::Builder::new()
            .name("mpris-events".to_string())
            .spawn(worker);
        if spawned.is_err() {
            log::debug!("[SOURCES] MPRIS event relay: could not start worker thread");
            state().set_phase(RelayPhase::Stopped);
        }
    });
}

/// Recency of the last relevant signal from `sender` (a unique bus name) on
/// the process-wide epoch, or `None` when no signal was recorded for that
/// sender.
pub(super) fn recency_of(sender: &str) -> Option<i64> {
    state().recency_of(sender)
}

/// Current relay status.
pub(super) fn status() -> RelayStatus {
    state().status()
}

/// The worker: bounded connect/subscribe attempts with exponential backoff.
/// Never blocks process shutdown — it is a detached thread and the test
/// harness does not wait for it.
fn worker() {
    let made = run_attempts(
        || {
            state().set_phase(RelayPhase::Connecting);
            listen_once()
        },
        |attempt| std::thread::sleep(Duration::from_millis(backoff_ms(attempt))),
    );
    state().set_phase(RelayPhase::Stopped);
    log::debug!(
        "[SOURCES] MPRIS event relay: stopped after {made} attempts; \
         MPRIS polls keep their own observation clock"
    );
}

/// The retry policy, factored out so the fallback path is provable without a
/// bus: `connect` is the attempt, `wait` is the delay between attempts. Up to
/// [`MAX_ATTEMPTS`] consecutive failures are retried before giving up; a
/// successful subscription (`Ok`, meaning the stream was `Live` and then
/// ended) resets the failure budget so repeated bus restarts do not exhaust a
/// lifetime cap. Returns the total number of attempts made. Pure: it touches
/// no global state, so tests can drive it with scripted outcomes and inspect
/// the schedule.
fn run_attempts<C, W>(mut connect: C, mut wait: W) -> u32
where
    C: FnMut() -> Result<(), String>,
    W: FnMut(u32),
{
    let mut attempt = 0u32;
    let mut made = 0u32;
    loop {
        made += 1;
        match connect() {
            Ok(()) => {
                // A `Live` subscription was established and then ended.
                log::debug!("[SOURCES] MPRIS event relay: subscription ended, retrying");
                attempt = 0;
            }
            Err(err) => {
                attempt += 1;
                log::debug!("[SOURCES] MPRIS event relay: subscribe failed: {err}");
                if attempt >= MAX_ATTEMPTS {
                    break;
                }
            }
        }
        wait(attempt.saturating_sub(1));
    }
    made
}

/// Subscribe to the signal family and record every event until the stream
/// ends. Returns an error only when the subscription itself cannot be made.
fn listen_once() -> Result<(), String> {
    use zbus::blocking::{Connection, MessageIterator};
    use zbus::message::Type;
    use zbus::MatchRule;

    let conn = Connection::session().map_err(|e| format!("session bus unavailable: {e}"))?;
    let rule = MatchRule::builder()
        .msg_type(Type::Signal)
        .path(MPRIS_OBJECT_PATH)
        .map_err(|e| format!("match rule path invalid: {e}"))?
        .build();
    let stream = MessageIterator::for_match_rule(rule, &conn, Some(64))
        .map_err(|e| format!("signal subscribe failed: {e}"))?;
    state().set_phase(RelayPhase::Live);
    for message in stream {
        let message = match message {
            Ok(message) => message,
            Err(err) => {
                log::debug!("[SOURCES] MPRIS event relay: signal stream error: {err}");
                break;
            }
        };
        let header = message.header();
        if !relevant_member(header.member().map(|m| m.as_str())) {
            continue;
        }
        if let Some(sender) = header.sender() {
            let at = state().now_ms();
            state().record_at(sender.as_str(), at);
        }
    }
    // The stream ended (bus closed, daemon restarted). Hand control back to
    // the retry loop; the recorded recency stays as a comparison key.
    state().set_phase(RelayPhase::Connecting);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The backoff schedule is bounded and monotonic — no zero-delay retry
    /// storm, no unbounded growth.
    #[test]
    fn backoff_is_bounded_and_monotonic() {
        let schedule: Vec<u64> = (0..MAX_ATTEMPTS).map(backoff_ms).collect();
        assert_eq!(schedule, vec![250, 500, 1_000, 2_000, 4_000, 4_000]);
        for window in schedule.windows(2) {
            assert!(window[1] >= window[0], "backoff must never shrink");
        }
        assert!(schedule.iter().all(|ms| *ms <= MAX_BACKOFF_MS));
        // A caller cannot make the schedule explode by passing a huge attempt.
        assert_eq!(backoff_ms(u32::MAX), MAX_BACKOFF_MS);
    }

    /// Only the two meaningful signal members count as activity.
    #[test]
    fn only_state_signals_count_as_activity() {
        assert!(relevant_member(Some("PropertiesChanged")));
        assert!(relevant_member(Some("Seeked")));
        assert!(!relevant_member(Some("NameOwnerChanged")));
        assert!(!relevant_member(Some("Introspect")));
        assert!(!relevant_member(Some("")));
        assert!(!relevant_member(None));
    }

    /// Recording and reading back work per sender on a local state — no bus,
    /// no globals, no timing — and a fresh state is idle, not live.
    #[test]
    fn recording_is_per_sender() {
        let state = RelayState::new();
        let status = state.status();
        assert_eq!(status.phase, RelayPhase::Idle);
        assert!(!status.is_live());
        state.record_at(":1.10", 1_000);
        state.record_at(":1.11", 2_000);
        state.record_at(":1.10", 3_000);
        assert_eq!(state.recency_of(":1.10"), Some(3_000));
        assert_eq!(state.recency_of(":1.11"), Some(2_000));
        assert_eq!(state.recency_of(":1.99"), None);
        assert_eq!(state.status().phase, RelayPhase::Idle);
    }

    /// The sender map is bounded: a flood of new senders resets it instead of
    /// growing, and the newest sender is still recorded.
    #[test]
    fn sender_tracking_is_bounded() {
        let state = RelayState::new();
        for i in 0..(MAX_TRACKED_SENDERS * 3) {
            state.record_at(&format!(":1.{i}"), i as i64);
        }
        let tracked = state
            .senders
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .len();
        assert!(
            tracked <= MAX_TRACKED_SENDERS,
            "sender map grew to {tracked}"
        );
        assert_eq!(
            state.recency_of(&format!(":1.{}", MAX_TRACKED_SENDERS * 3 - 1)),
            Some((MAX_TRACKED_SENDERS * 3 - 1) as i64),
            "the most recent sender must survive the reset"
        );
    }

    /// Phase round-trips through its atomic representation.
    #[test]
    fn phase_round_trips() {
        for phase in [
            RelayPhase::Idle,
            RelayPhase::Connecting,
            RelayPhase::Live,
            RelayPhase::Stopped,
        ] {
            assert_eq!(RelayPhase::from_u8(phase.as_u8()), phase);
        }
        assert_eq!(RelayPhase::from_u8(200), RelayPhase::Idle);
    }

    /// The bounded retry loop gives up after exactly `MAX_ATTEMPTS` attempts and
    /// waits the documented schedule in between — no zero-delay retry storm and
    /// no unbounded loop. Deterministic: the "bus" always fails to connect.
    #[test]
    fn a_failing_bus_is_retried_a_bounded_number_of_times() {
        let mut attempts = 0;
        let mut waits: Vec<u64> = Vec::new();
        let made = run_attempts(
            || {
                attempts += 1;
                Err("session bus unavailable: No such file or directory".to_string())
            },
            |attempt| waits.push(backoff_ms(attempt)),
        );
        assert_eq!(made, MAX_ATTEMPTS);
        assert_eq!(attempts, MAX_ATTEMPTS);
        assert_eq!(waits, vec![250, 500, 1_000, 2_000, 4_000]);
        // The last attempt is never followed by a wait: giving up is immediate.
        assert_eq!(waits.len() as u32, MAX_ATTEMPTS - 1);
    }

    /// A live subscription that ends resets the failure budget: two failures
    /// before it, then a full `MAX_ATTEMPTS` schedule after it, instead of the
    /// pre-live failures eating into a process-lifetime cap.
    #[test]
    fn a_live_subscription_resets_the_retry_budget() {
        let mut outcomes = vec![
            Err("bus down".to_string()),
            Err("bus down".to_string()),
            Ok(()),
        ];
        outcomes.extend((0..MAX_ATTEMPTS).map(|_| Err("bus died again".to_string())));
        let mut idx = 0usize;
        let mut waits: Vec<u64> = Vec::new();
        let made = run_attempts(
            || {
                let outcome = outcomes[idx].clone();
                idx += 1;
                outcome
            },
            |attempt| waits.push(backoff_ms(attempt)),
        );
        assert_eq!(idx as u32, made);
        assert_eq!(
            made,
            2 + 1 + MAX_ATTEMPTS,
            "the post-live failure budget must be the full MAX_ATTEMPTS"
        );
        assert_eq!(
            waits,
            vec![250, 500, 250, 250, 500, 1_000, 2_000, 4_000],
            "pre-live backoff, 250 ms after the stream ends, then a full post-reset schedule"
        );
    }

    /// Environment flag for the child half of
    /// [`starting_without_a_bus_degrades_quietly_and_is_idempotent`].
    const NO_BUS_CHILD_ENV: &str = "PJ_MPRIS_NO_BUS_CHILD";

    /// Without a session bus the worker must give up quietly and report
    /// itself stopped — this is the fallback the source depends on — and it
    /// must be idempotent: a second call never spawns a second worker.
    ///
    /// The real path runs in a child copy of this test binary with
    /// `DBUS_SESSION_BUS_ADDRESS` pointed at a path that cannot exist. An
    /// unset variable is not a no-bus host: zbus 4 falls back to
    /// `$XDG_RUNTIME_DIR/bus`, which exists on CI runners (and many developer
    /// desktops), so the worker legitimately becomes `Live` and a parent-side
    /// wait for `Stopped` would time out on a healthy host. Forcing the
    /// variable keeps the scenario host-independent.
    #[test]
    fn starting_without_a_bus_degrades_quietly_and_is_idempotent() {
        if std::env::var_os(NO_BUS_CHILD_ENV).is_none() {
            let exe = std::env::current_exe().expect("current test executable");
            let phantom =
                std::env::temp_dir().join(format!("pj-mpris-no-such-bus-{}", std::process::id()));
            let output = std::process::Command::new(exe)
                .args([
                    "--exact",
                    "sources::mpris::events::tests::starting_without_a_bus_degrades_quietly_and_is_idempotent",
                    "--nocapture",
                ])
                .env(NO_BUS_CHILD_ENV, "1")
                .env(
                    "DBUS_SESSION_BUS_ADDRESS",
                    format!("unix:path={}", phantom.display()),
                )
                .output()
                .expect("spawn the no-bus child test process");
            assert!(
                output.status.success(),
                "no-bus child test failed (status {:?})\nstdout:\n{}\nstderr:\n{}",
                output.status,
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            // A renamed test would make the exact filter match nothing and the
            // harness still exit 0 ("0 passed"). Pin that the child actually
            // ran this one test and it passed, so the scenario cannot pass
            // vacuously.
            let stdout = String::from_utf8_lossy(&output.stdout);
            assert!(
                stdout.contains("running 1 test")
                    && stdout.contains("test result: ok. 1 passed; 0 failed"),
                "no-bus child did not run exactly one passing test\nstdout:\n{stdout}\nstderr:\n{}",
                String::from_utf8_lossy(&output.stderr)
            );
            return;
        }

        ensure_started();
        ensure_started();
        // Give the bounded worker room to fail all its attempts.
        let deadline = Instant::now() + Duration::from_secs(20);
        while Instant::now() < deadline {
            let status = status();
            if status.phase == RelayPhase::Stopped {
                assert!(!status.is_live());
                assert_eq!(recency_of(":1.1"), None);
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("MPRIS event relay never gave up with an unreachable session bus");
    }
}
