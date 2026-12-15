//! Polling driver.
//!
//! `polling_loop` is the outermost loop: it owns the per-thread state whose
//! lifetime spans iterations (`consecutive_pauses`, `transient_failure_count`,
//! `consecutive_network_failures`, `last_etag`, `first_iteration`) and the
//! write-decision clocks (`WriteClocks`, which live in [`super::clocks`]
//! because the manual `run_oneshot` refresh shares them), checks the stop
//! channel and the `is_syncing` flag, dispatches one iteration to
//! [`super::poll_once::run`], refreshes the tray, and sleeps for the duration
//! the iteration returned.
//!
//! S4 (issue #672): a quiet-hours entry with `pause_polling` short-circuits the
//! dispatch — the iteration is skipped before the clocks are loaded, so it
//! performs no request and moves no clock.
//!
//! The actual fetch / 401-retry / no-track / CAS-discard logic lives in
//! [`super::iteration`] — the single source of truth for one iteration,
//! per issue #72. The driver owns state lifetime; `iteration` mutates
//! state as a side effect.

use std::sync::mpsc;
use std::sync::Arc;
use std::time::Duration as StdDuration;

use tauri::AppHandle;

use crate::tray;
use crate::AppState;

/// Issue #962: upper bound on the snooze pause's `recv_timeout`. The snooze
/// gate returns `polling.max_interval_seconds` as the wait (default 60 s, up
/// to 300 s), and a tray/Dashboard `Resume sync now` click only rewrites
/// `config.json` — it does not signal the driver. Without this cap the thread
/// sits in `recv_timeout` for the whole derived wait and the gate re-derives
/// only when it expires, so the snooze ends by itself but a manual resume
/// leaves the app performing no Spotify or Graph work for up to one
/// `max_interval` even though the tray entry and the Dashboard chip have
/// already disappeared. Clipping the wait to `SNOOZE_WAKE_SECONDS` bounds the
/// wake-up while keeping the original behaviour for the first iteration; the
/// gate is re-evaluated on every tick, so the next loop sees the cleared
/// deadline and falls out of `Skipped`. A closed stop channel still breaks
/// the wait at once (see the `Ok(()) | Err(...::Disconnected)` arm).
pub const SNOOZE_WAKE_SECONDS: u64 = 15;

/// Issue #866: the snooze-start path of the preferred-presence feature.
/// Resolves the configured pair and POSTs `setUserPreferredPresence` so the
/// user's Teams bubble carries Busy/DND/BeRightBack/Away for the duration of
/// the snooze, then clears at expiry (the poll-loop tick in
/// `poll_once::clear_expired_preferred_presence`) and on `RunEvent::Exit`.
/// No-op when the feature is off, the user's manual-status window is in
/// force, the snooze is for an unsupported pair, or the Teams token is
/// unavailable — every gate the rule path uses, just routed through the
/// snooze trigger instead of a matching rule.
fn arm_preferred_for_snooze(state: &AppState, app: &tauri::AppHandle) {
    let cfg = state.config.get();
    let Some(config) = cfg.as_ref() else { return };
    let pair = match crate::config::preferred_presence_pair(
        &config.teams,
        config.teams.respect_manual_status,
    ) {
        Some(p) => p,
        None => return,
    };
    let Some(tokens) = state.tokens.teams().clone() else {
        return;
    };
    super::presence::arm_preferred_presence_session(
        &state.session,
        app,
        &tokens.access_token,
        &pair,
        &crate::config::preferred_presence_expiry_duration(&config.teams),
        "Snooze preferred presence",
    );
}

/// Issue #866: the snooze-end sibling of [`arm_preferred_for_snooze`]. Called
/// when `snooze_gate` reports the deadline lapsed, before the
/// `clear_snooze_if_expired` step that resets the stored value. No-op when no
/// preferred-presence session is armed — a snooze that started without the
/// feature must end without firing a clear.
fn clear_preferred_for_snooze(state: &AppState, app: &tauri::AppHandle) {
    let Some(tokens) = state.tokens.teams().clone() else {
        return;
    };
    super::presence::clear_preferred_presence_session(
        &state.session,
        app,
        &tokens.access_token,
        "Snooze preferred presence cleared",
    );
}

/// Drive the polling loop. Owns the mutable per-thread state across
/// iterations; each iteration's logic lives in
/// [`super::iteration::run`].
pub(crate) fn polling_loop(state: Arc<AppState>, app: AppHandle, stop_rx: mpsc::Receiver<()>) {
    log::info!("[POLLING] polling_loop: STARTED");
    // Tracks consecutive empty/paused responses so we can widen the poll
    // interval (30→60→120→300s) instead of hammering the API on a paused user.
    // See issue #38. Owned by the driver because the counter's lifetime spans
    // iterations; `iteration::run` mutates it as a side effect of computing
    // the per-iteration sleep. There is exactly ONE increment site per
    // no-track outcome — inside iteration::run — so the 401-retry no-track
    // branch and the main no-track branch cannot drift apart. (Issue #72
    // drift point #1.)
    let mut consecutive_pauses: u8 = 0;
    // Counts consecutive AUTH failures toward the 5-strikes exit that emits
    // `reconnect-required`. Owned by the driver because the counter's lifetime
    // spans iterations; `iteration::run` mutates it inside the single error arm.
    // Reset by `iteration` on any non-error iteration. Finding PollCore#0
    // (issue #568): this counter is bumped ONLY for genuinely dead credentials
    // (`ExpiredToken`/`InvalidGrant`) — a network failure can no longer stop the
    // session nor pop an OAuth window.
    let mut transient_failure_count: u8 = 0;
    // Finding PollCore#0 (issue #568): consecutive NETWORK failures (transport
    // errors, 5xx, JSON parse failures and 429s). Warning-only: once it reaches
    // its own higher threshold it escalates the backoff (capped) and is
    // surfaced as a warning — it never breaks the loop and never asks for a
    // reconnect. Reset by any successful iteration.
    let mut consecutive_network_failures: u8 = 0;
    // Candidate C11 (docs/scope-3.3.md §C11): the ETag validator from the
    // last conditional GET /me/player/currently-playing response. Owned by the
    // driver because its lifetime spans iterations; `poll_once::run` stores it
    // from each 200/204 and echoes it back as `If-None-Match` on the next poll.
    // Absent ⇒ unconditional GET (graceful degradation: Spotify's ETag support
    // is empirical, not documented).
    //
    // Issue #862: the ETag now lives inside the Spotify playback source
    // (see `sources::spotify`). Constructing the source fresh each
    // iteration would reset the etag; we therefore reuse the source
    // across iterations, which means the `iteration::run` signature
    // drops the explicit `last_etag: &mut Option<String>` parameter and
    // accepts `&mut Box<dyn PlaybackSource>` instead. A change to
    // `config.playback.source` (Spotify / System / Auto) from Settings
    // rebuilds the source on the next iteration — the kind stored in
    // `last_source_kind` is the comparison key.
    let mut playback_source: Box<dyn crate::sources::PlaybackSource> =
        crate::sources::build_source(
            state
                .config
                .get()
                .as_ref()
                .map(|c| c.playback.source)
                .unwrap_or_default(),
        )
        .unwrap_or_else(|| Box::new(crate::sources::spotify::SpotifySource::new()));
    let mut last_source_kind: crate::sources::PlaybackSourceKind = state
        .config
        .get()
        .as_ref()
        .map(|c| c.playback.source)
        .unwrap_or_default();
    // Issue #373: fresh threads start with `last_track_key=None` — this
    // flag lets the first no-track poll attempt one clear instead of
    // returning early and leaving pre-restart status stale. Consumed
    // exactly once; `iteration` owns the consumption.
    let mut first_iteration = true;

    loop {
        log::debug!("[POLLING] polling_loop: iteration start");

        // Check if we should stop — use interruptible channel so stop_syncing
        // can wake the thread immediately instead of waiting for the sleep to expire.
        // Also check the is_syncing flag for external stop requests.
        match stop_rx.recv_timeout(StdDuration::ZERO) {
            Ok(()) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                log::info!("[POLLING] polling_loop: stop signal received, breaking loop");
                break;
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                // Continue if no stop signal
            }
        }
        if !state.polling.is_syncing() {
            log::info!("[POLLING] polling_loop: is_syncing=false, breaking loop");
            break;
        }

        // S9 (issue #677): a tray snooze outranks everything else here — the
        // user asked for quiet on purpose. Same shape as the quiet-hours pause
        // below and ahead of it, so a snoozed iteration issues no
        // Spotify/Graph request and moves no keepalive/debounce clock. The
        // deadline is re-derived from the stored value on every iteration, so
        // the snooze ends by itself and the thread is never stopped or parked.
        let snooze_gate = {
            // Scoped: the config read guard must not be held across the sleep.
            let config = state.config.get();
            super::gate::snooze_gate(&state.session, &config)
        };
        match snooze_gate {
            super::gate::SnoozeGate::Skipped(seconds) => {
                // Issue #866: the snooze transition is the second site (after
                // `rule_gate_at`) where the app drives the
                // `setUserPreferredPresence` POST. `snooze_gate` already
                // emitted the start-of-snooze log line on the false→true edge,
                // so we only POST here when the same edge fired — the
                // `Skipped` arm is reached on every iteration the snooze
                // remains live, and the helper's own debounce suppresses the
                // re-arms.
                //
                // The trigger fires once per snooze, the `Box::leak` in
                // `arm_preferred_presence_session` makes the label stable
                // across iterations, and the `Eq` arm there skips the POST
                // while we are still inside the same expiry window.
                arm_preferred_for_snooze(&state, &app);
                // Issue #877: append a "snooze-start" entry to the bounded
                // decision history so the Dashboard's Activity card can show
                // a snooze episode as a single decision, not as a series of
                // suppressed writes.
                crate::history::append(
                    &app,
                    crate::history::PresenceHistoryEntry {
                        at: chrono::Utc::now(),
                        kind: "snooze-start".to_string(),
                        note: format!("snoozed for {}s", seconds),
                        track_fingerprint: super::state::current_track_fingerprint(&state.session),
                        posted_status: None,
                        gate_reason: Some("snooze".to_string()),
                    },
                    state.config.get().as_ref(),
                );
                // Repaint the tray so its countdown line and the submenu's
                // "Resume sync now" entry follow the snooze. The rebuild is
                // forced into its cache-only fetch mode by the active snooze
                // itself, so this costs no Spotify request. Skipped when the
                // cache is cold — the Devices/Up Next submenus then show what
                // they last showed, exactly like any other rebuild.
                let is_syncing = state.polling.is_syncing();
                let current_track = state.polling.current_track().clone();
                if let Err(e) = tray::update_tray_menu(&app, is_syncing, current_track) {
                    log::warn!(
                        "[POLLING] polling_loop: tray update while snoozed failed: {}",
                        e
                    );
                }
                log::debug!(
                    "[POLLING] polling_loop: snoozed, sleeping for up to {} seconds \
                     (capped from {} by SNOOZE_WAKE_SECONDS={}, issue #962)",
                    seconds.min(SNOOZE_WAKE_SECONDS),
                    seconds,
                    SNOOZE_WAKE_SECONDS
                );
                // Issue #962: cap the snooze wait at SNOOZE_WAKE_SECONDS so a
                // tray/Dashboard `Resume sync now` click — which rewrites
                // `config.json` only — takes effect within a few seconds
                // instead of after up to `polling.max_interval_seconds`
                // (default 60, max 300). The gate is re-evaluated on every
                // iteration; once the deadline is cleared the next tick
                // returns `Inactive`/`Expired` and the iteration runs.
                let wait = seconds.min(SNOOZE_WAKE_SECONDS);
                match stop_rx.recv_timeout(StdDuration::from_secs(wait)) {
                    Ok(()) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                        log::info!(
                            "[POLLING] polling_loop: stop signal during a snooze, breaking loop"
                        );
                        break;
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                }
            }
            super::gate::SnoozeGate::Expired => {
                // Issue #866: a snooze ending is the natural clear of the
                // preferred-presence session — the user opted into
                // "be Busy/DND for the duration of the snooze" and the
                // duration just elapsed. The clear runs through the regular
                // `clear_preferred_presence_session` so the dashboard's
                // `preferred-presence-updated` event lands and the tray
                // submenu can drop its preferred-state badge.
                clear_preferred_for_snooze(&state, &app);
                // Issue #877: append a "snooze-end" entry so the Activity
                // card's timeline shows the snooze episode as a
                // self-contained event.
                crate::history::append(
                    &app,
                    crate::history::PresenceHistoryEntry {
                        at: chrono::Utc::now(),
                        kind: "snooze-end".to_string(),
                        note: "snooze cleared".to_string(),
                        track_fingerprint: super::state::current_track_fingerprint(&state.session),
                        posted_status: None,
                        gate_reason: Some("snooze".to_string()),
                    },
                    state.config.get().as_ref(),
                );
                // The deadline passed while the thread slept. Clear the stored
                // value once, so the chip and the tray stop claiming a snooze,
                // then fall through to a normal iteration.
                super::gate::clear_snooze_if_expired(&state);
            }
            super::gate::SnoozeGate::Inactive => {}
        }
        // S4 (issue #672): quiet hours may stop polling entirely for the
        // duration of the window. Decided BEFORE the write clocks are loaded
        // and before `iteration::run`, so a skipped iteration issues no
        // Spotify/Graph request and moves no keepalive/debounce clock. The
        // window is re-derived from the local clock on every iteration — the
        // thread is never stopped or parked, because a parked thread could not
        // notice the window ending — and the pause/resume transition is logged
        // once each by the gate itself.
        let quiet_pause_seconds = {
            // Scoped: the config read guard must not be held across the sleep.
            let config = state.config.get();
            super::gate::quiet_pause_iteration(&state.session, &config)
        };
        if let Some(seconds) = quiet_pause_seconds {
            log::debug!(
                "[POLLING] polling_loop: quiet hours pause, sleeping for {} seconds",
                seconds
            );
            match stop_rx.recv_timeout(StdDuration::from_secs(seconds)) {
                Ok(()) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    log::info!(
                        "[POLLING] polling_loop: stop signal during a quiet-hours pause, breaking loop"
                    );
                    break;
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            }
        }

        // Finding PollCore#4 (issue #572): the write-decision clocks describe
        // the single Teams status this app shows, so they are process-wide
        // rather than per-thread. Load them for this iteration and store them
        // back afterwards — the manual refresh (`run_oneshot`) loads the same
        // slot, which is what stops it re-arming the availability session on a
        // fresh clock or re-POSTing a status the #384 guard would skip. A
        // concurrent load/store can only lose dedup precision (one redundant
        // write), never correctness.
        let mut ps = super::clocks::PollState {
            clocks: super::clocks::load_write_clocks(&state.session),
            consecutive_pauses,
            transient_failure_count,
            consecutive_network_failures,
            playback_source,
            last_source_kind,
            first_iteration,
        };

        // Delegate the iteration. The driver passes `&mut` to per-iteration
        // state (issue #754: one bundled `PollState`) so the iteration can
        // mutate consecutive_pauses / transient counters / the shared write
        // clocks without owning them.
        // The returned `PollIteration` tells the driver what to do next:
        // sleep N seconds, or break.
        let iteration = super::iteration::run(
            &state,
            &app,
            &stop_rx,
            &mut ps,
            super::iteration::RunMode::Loop,
        );
        super::clocks::store_write_clocks(&state.session, &ps.clocks);
        // Restore the driver-owned handles the iteration advanced.
        consecutive_pauses = ps.consecutive_pauses;
        transient_failure_count = ps.transient_failure_count;
        consecutive_network_failures = ps.consecutive_network_failures;
        playback_source = ps.playback_source;
        last_source_kind = ps.last_source_kind;
        first_iteration = ps.first_iteration;
        let clocks = ps.clocks;
        // Issue #863: mirror the driver's per-iteration failure counters into
        // the shared polling-state slot (the `token_metadata` slot pattern on
        // the consume side in `diagnostics.rs`) so the diagnostics snapshot
        // can tell reconnect-versus-backoff apart. Relaxed atomics: best-effort
        // triage data, read once per snapshot.
        super::state::record_failure_counters(
            &state.session,
            transient_failure_count,
            consecutive_network_failures,
        );
        // Issue #863: the same publish point retires the gate reason. The emit
        // funnel records it whenever a suppression is announced; every retire
        // path funnels through `gated_track_key = None` on the clocks just
        // stored, so clearing here covers all of them — past and future —
        // with no per-site edits. Reason token only, never posted text.
        if clocks.gated_track_key.is_none() {
            super::state::record_gate_reason(&state.session, None);
        }

        // Post-iteration tray sync — independent of the API result.
        let is_syncing = state.polling.is_syncing();
        let current_track = state.polling.current_track().clone();
        if let Err(e) = tray::update_tray_menu(&app, is_syncing, current_track) {
            log::warn!("[POLLING] polling_loop: failed to update tray menu: {}", e);
        }

        tray::set_presence_gated_badge(&app, clocks.gated_track_key.is_some());
        match iteration {
            super::iteration::PollIteration::Break => {
                log::info!("[POLLING] polling_loop: poll_once requested break");
                break;
            }
            super::iteration::PollIteration::Sleep { seconds } => {
                log::debug!("[POLLING] polling_loop: sleeping for {} seconds", seconds);
                match stop_rx.recv_timeout(StdDuration::from_secs(seconds)) {
                    Ok(()) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                        log::info!("[POLLING] polling_loop: stop signal during sleep, breaking");
                        break;
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                        // Normal timeout — continue to next poll
                    }
                }
            }
        }
    }

    // Finding PollCore#4 (issue #572): a session's clocks die with the
    // session. Without this the next session (or a manual refresh issued while
    // no session runs) would read a stale `last_track_key`/gate and skip the
    // `spotify-track-changed` emit and the `current_track` update for a track
    // that is already playing.
    super::clocks::reset_write_clocks(&state.session);
    // Issue #863: the mirrored counters/gate reason die with the session too —
    // a stopped poller reports zeros/`None` instead of the last session's
    // values. Deliberately NOT `reset_exit_snapshot`: the exit residue must
    // survive this tail (finding D1, see the comment below).
    super::state::reset_sync_state(&state.session);
    // Finding D1 (issue #684): the clocks die here, but what this session left
    // on TEAMS does not — the exit snapshot in `polling/state.rs` is
    // deliberately NOT reset on this path. `RunEvent::Exit` runs
    // `clear_presence_on_exit` AFTER this tail, so resetting the snapshot here
    // (or deciding the cleanup from these now-cold clocks) is precisely the
    // defect: a quit mid-song would leave the music status and the armed
    // `Available` session live. Only a newer write/arm (which records over it)
    // or a completed exit cleanup clears it — never a session boundary.
    tray::set_presence_gated_badge(&app, false);

    log::info!("[POLLING] polling_loop: ENDED");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::RecvTimeoutError;

    /// #681, start/stop/restart: the driver's only two waits are
    /// `stop_rx.recv_timeout(ZERO)` at the top of an iteration and the
    /// stop-aware sleep between iterations; both break on `Ok(())` /
    /// `Disconnected` and continue on `Timeout`. `stop_polling` is the ONLY
    /// writer that clears the stored sender, and that drop is what wakes the
    /// driver immediately instead of after up to one `max_interval` (issue #10
    /// — the 300 s freeze) and what the exit block reads to decide whether
    /// `commands::sync` already owns the `sync-stopped` emit (finding D5).
    ///
    /// Companion: `test_every_driver_wait_site_is_stop_aware` below. This test
    /// exercises the handshake through the real `stop_polling`, but it cannot
    /// execute `polling_loop` (that needs an `AppHandle<Wry>` and this crate has
    /// no mock runtime), so the driver's own wait *calls* are pinned at the
    /// source there rather than left implicitly assumed here.
    #[test]
    fn test_stop_handshake_wakes_the_driver_and_restart_isolates_the_old_thread() {
        let state = AppState::new();
        // Exactly the pair `start_polling` installs before handing `rx` to the
        // driver; `stop_polling` only has to drop the stored sender.
        let (tx, rx) = mpsc::channel::<()>();
        *state.polling.stop_tx_mut() = Some(tx);
        state.polling.set_syncing(true);

        assert!(
            matches!(
                rx.recv_timeout(StdDuration::ZERO),
                Err(RecvTimeoutError::Timeout)
            ),
            "with a live stop channel the driver's pre-iteration check must \
             report no stop, so the loop keeps polling"
        );

        crate::polling::state::stop_polling(&state);

        assert!(
            state.polling.stop_tx().is_none(),
            "stop_polling must clear the stored sender: it is the sole writer \
             that does, which is how the driver's exit block tells a requested \
             stop from a self-termination (finding D5)"
        );
        assert!(
            matches!(
                rx.recv_timeout(StdDuration::ZERO),
                Ok(()) | Err(RecvTimeoutError::Disconnected)
            ),
            "closing the channel must wake the driver's very next wait — Pause \
             Sync may not block for up to one poll interval (issue #10)"
        );
        assert!(
            state.polling.is_syncing(),
            "stop_polling must leave is_syncing set for the join side: a \
             concurrent Stop->Start must not be able to claim the flag while \
             the old thread is still in blocking HTTP (#69)"
        );

        // Restart: a new session installs a fresh pair. The superseded
        // receiver stays dead, so the old driver cannot be woken into — or
        // mistaken for — the new session.
        let (tx2, rx2) = mpsc::channel::<()>();
        *state.polling.stop_tx_mut() = Some(tx2);
        assert!(
            matches!(
                rx.recv_timeout(StdDuration::ZERO),
                Ok(()) | Err(RecvTimeoutError::Disconnected)
            ),
            "a superseded driver's waits must stay closed across a restart"
        );
        assert!(
            matches!(
                rx2.recv_timeout(StdDuration::ZERO),
                Err(RecvTimeoutError::Timeout)
            ),
            "the restarted session must get a live stop channel"
        );
    }

    /// Finding D1 (issue #684), driver side: the exit tail's first act leaves
    /// the session's clocks cold, and the quit cleanup must NOT be decided from
    /// them — the Teams residue lives in the exit snapshot, which no session
    /// boundary clears. Asserted through the accessors the cleanup reads and
    /// across a stop->start boundary (this tail, then the next session's start,
    /// which resets the same slot), so a tail that started clearing the
    /// snapshot fails here instead of silently leaving the music status and the
    /// armed `Available` session live on Teams after a quit.
    #[test]
    fn test_a_cold_session_end_still_carries_the_teams_residue() {
        // A fresh session IS the clean slate — no recorders, no reset, no
        // lock. This file must stay free of a snapshot-reset call (the D1
        // source guard in `poll_once.rs` reads this file, and the driver must
        // never retire the residue — only a completed exit cleanup may).
        let session = crate::polling::SessionState::new();
        crate::polling::state::record_posted_status(&session, Some("\u{1F3B5} A - T \u{1F3A7}"));
        crate::polling::state::record_armed_presence(
            &session,
            Some(("Available", "Available", "Listening (Available)")),
        );

        // The exit tail, verbatim...
        crate::polling::clocks::reset_write_clocks(&session);
        // ...and the next session's start, which resets the same slot.
        crate::polling::clocks::reset_write_clocks(&session);

        let cold = crate::polling::clocks::load_write_clocks(&session);
        assert!(
            cold.last_track_key.is_none()
                && cold.last_posted_status.is_none()
                && cold.armed_presence.is_none(),
            "the tail must leave the clocks cold — that is precisely why the \
             cleanup cannot read them (finding D1)"
        );

        let residue = crate::polling::state::load_exit_snapshot(&session);
        assert_eq!(
            residue.last_posted_status.as_deref(),
            Some("\u{1F3B5} A - T \u{1F3A7}"),
            "a cold session boundary must not erase the status Teams still \
             shows (finding D1)"
        );
        assert_eq!(
            residue
                .armed_presence
                .as_ref()
                .map(|(availability, _, _)| availability.as_str()),
            Some("Available"),
            "a cold session boundary must not erase the armed presence session \
             (finding D1)"
        );
        // The retirement of a completed cleanup is asserted in `state.rs`
        // (`test_snapshot_fields_record_and_retire_independently`); the driver
        // owns only the "do not clear it here" half of that contract, and this
        // file is deliberately free of a `reset_exit_snapshot` call — the D1
        // source guard in `poll_once.rs` reads this file to prove it.
    }

    /// #681, the driver's wait sites themselves. `polling_loop` cannot be driven
    /// in a unit test — it takes an `AppHandle<Wry>` and this crate has no mock
    /// runtime — so a change *inside* the loop (to a wait call, or to how a wait
    /// decides) would leave the behavioural test above green. Rather than hide
    /// that gap, this pins the driver's wait contract at the source, in the shape
    /// this repo already uses for exactly that reason (the #572/D1 and S4 guards
    /// in `poll_once.rs`): exactly four stop-aware wait sites — the
    /// non-blocking pre-iteration probe, the **snooze pause** (S9, #677) and the
    /// quiet-hours pause, and the between-iteration sleep — no plain
    /// `thread::sleep`, and a closed channel treated as "break" at every one of
    /// them, which is what makes `stop_polling` immediate (issue #10).
    ///
    /// The count is deliberately exact: adding a fifth gate that waits without
    /// consulting `stop_rx` is precisely the regression this pins, so a new
    /// wait site must be added here *and* be stop-aware.
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is exactly four `stop_rx.recv_timeout(` sites and no plain `thread::sleep`; the driver needs an `AppHandle`, so the wait contract is pinned at the source.
    #[test]
    fn test_every_driver_wait_site_is_stop_aware() {
        let source = include_str!("loop.rs");
        // Production half only: this module's own text names these calls in prose
        // and would otherwise be scanned.
        let prod = &source[..source
            .find("#[cfg(test)]")
            .expect("loop.rs must keep its test module last")];

        assert_eq!(
            prod.matches("stop_rx.recv_timeout(").count(),
            4,
            "the driver must wait on the STOP-AWARE receiver at all four sites: \
             the pre-iteration probe, the snooze pause, the quiet-hours pause and \
             the between-iteration sleep"
        );
        assert!(
            !prod.contains("thread::sleep("),
            "no plain sleep in the driver: it cannot be woken by stop_polling, \
             which is the up-to-30s Pause Sync freeze (issue #10)"
        );
        assert_eq!(
            prod.matches("StdDuration::ZERO").count(),
            1,
            "the pre-iteration probe must stay non-blocking, so a stop lands \
             before the next iteration does any work"
        );
        assert_eq!(
            prod.matches("StdDuration::from_secs(").count(),
            3,
            "every wait that can outlive a request — the snooze pause, the \
             quiet-hours pause and the iteration sleep — must be bounded by the \
             returned interval"
        );
        for (idx, _) in prod.match_indices("stop_rx.recv_timeout(") {
            // Wide enough to swallow the longest arm — the snooze and quiet-hours
            // pause arms (each ~400 bytes: they log before breaking) — while still
            // being local to the site, so a matched arm cannot come from the next
            // wait.
            let arm = &prod[idx..(idx + 700).min(prod.len())];
            assert!(
                arm.contains("Ok(()) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected)"),
                "every wait site must treat a closed channel as 'break': dropping \
                 the stored stop_tx is exactly how stop_polling wakes the driver"
            );
            assert!(
                arm.contains("RecvTimeoutError::Timeout"),
                "every wait site must spell out the timeout arm, so 'no stop yet' \
                 is an explicit continue rather than a catch-all"
            );
        }
    }

    /// Issue #962: a snooze pause must end within a few seconds when the user
    /// clicks `Resume sync now` from the tray or the Dashboard chip. Without a
    /// cap, the driver's `recv_timeout(seconds)` sits idle for the whole wait
    /// returned by `snooze_pause_at` (`polling.max_interval_seconds`, default
    /// 60 s, up to 300 s) and the gate re-derives only when that sleep
    /// expires — so a manual resume rewrites `config.json`, the tray entry and
    /// the chip disappear immediately, and the app performs no Spotify or
    /// Graph work for up to one `max_interval` even though the user asked for
    /// the snooze to end. `USAGE.md:22` documents the action as ending the
    /// snooze immediately, so the wait must be bounded by
    /// [`SNOOZE_WAKE_SECONDS`] (a `pub const` this module owns).
    ///
    /// Pinned at the source rather than as a behavioural assertion because
    /// `polling_loop` cannot be driven in a unit test — it takes an
    /// `AppHandle<Wry>` and this crate has no mock runtime (the rationale
    /// `test_every_driver_wait_site_is_stop_aware` spells out above). A
    /// regression that re-introduced the bare `from_secs(seconds)` wait would
    /// fail both assertions below; a future change that wants to raise the
    /// cap must update the literal value (and the doc comment) here at the
    /// same time, so the contract stays explicit.
    /// Why a source scan survives here (issue #778 allows exactly this
    /// shape): the invariant is the `SNOOZE_WAKE_SECONDS` cap value and its use at the snooze wait site; the driver needs an `AppHandle`, so the cap is pinned at the source.
    #[test]
    fn test_snooze_pause_wait_is_bounded_by_snooze_wake_seconds() {
        let source = include_str!("loop.rs");
        let prod = &source[..source
            .find("#[cfg(test)]")
            .expect("loop.rs must keep its test module last")];

        // The cap must exist at module scope with the documented value. The
        // public name, the `u64` type and the literal `15` are all part of
        // the contract — the gate code below reads `SNOOZE_WAKE_SECONDS` by
        // name, and a typo (or a switch to a runtime value) would silently
        // un-cap the wait. Asserted as a single string match so the test
        // compiles (and fails with a clear message) even against the
        // pre-fix source where the constant does not exist yet.
        assert!(
            prod.contains("pub const SNOOZE_WAKE_SECONDS: u64 = 15;"),
            "`SNOOZE_WAKE_SECONDS` must be declared as `pub const SNOOZE_WAKE_SECONDS: u64 = 15;` \
             (issue #962): the cap is what makes `Resume sync now` end the \
             snooze within a few seconds instead of up to one \
             `polling.max_interval_seconds`"
        );
        // The cap must be small enough to be "a few seconds" — the doc comment
        // promises an immediate end, and a 60 s cap would still leave the
        // app visibly frozen between the click and the next iteration.
        // Parsed from the source rather than read off the constant so the
        // assertion is independent of the symbol's existence: against
        // pre-fix source the previous assertion already failed; this one
        // catches a future edit that raises the cap.
        let cap_literal: u64 = {
            let needle = "pub const SNOOZE_WAKE_SECONDS: u64 = ";
            let Some(start) = prod.find(needle).map(|i| i + needle.len()) else {
                unreachable!("the previous assertion already proved the constant is declared");
            };
            let end_rel = prod[start..]
                .find(';')
                .expect("SNOOZE_WAKE_SECONDS declaration must end with `;`");
            prod[start..start + end_rel]
                .trim()
                .parse()
                .expect("SNOOZE_WAKE_SECONDS must be a u64 literal")
        };
        assert!(
            cap_literal > 0 && cap_literal <= 15,
            "SNOOZE_WAKE_SECONDS must stay within (0, 15] so the snooze wake \
             remains 'a few seconds' (issue #962); the documented value is 15, \
             got {}",
            cap_literal
        );

        // The `SnoozeGate::Skipped` arm must clip the wait at the cap. The arm
        // is long because it does side-effect work (preferred-presence POST,
        // history append, tray rebuild, log line) BEFORE the actual wait, so
        // a narrow window can land before the `let wait = ...;` line and
        // miss both the clip and the recv_timeout argument. A 6 KiB window
        // comfortably covers the full arm at the current scale.
        let skip_start = prod
            .find("SnoozeGate::Skipped(seconds)")
            .expect("the SnoozeGate::Skipped arm must exist");
        let skip_arm = &prod[skip_start..(skip_start + 6_000).min(prod.len())];

        assert!(
            skip_arm.contains("seconds.min(SNOOZE_WAKE_SECONDS)"),
            "the snooze pause wait must be capped at `SNOOZE_WAKE_SECONDS` \
             (issue #962): `from_secs(seconds.min(SNOOZE_WAKE_SECONDS))` is \
             what bounds the wake-up to a few seconds so the gate re-derives \
             promptly after a `Resume sync now` click"
        );
        assert!(
            !skip_arm.contains("from_secs(seconds)"),
            "the snooze pause wait must NOT be the raw `seconds` value \
             (issue #962): writing `from_secs(seconds)` would leave \
             `Resume sync now` waiting up to `polling.max_interval_seconds` \
             (default 60 s, max 300 s) before the gate notices the cleared \
             deadline"
        );
        assert!(
            skip_arm.contains("from_secs(wait)"),
            "the snooze pause wait must use the clipped value, not a separate \
             recomputation (issue #962): `let wait = seconds.min(SNOOZE_WAKE_SECONDS); \
             recv_timeout(StdDuration::from_secs(wait))`"
        );

        // The behavioural half — "the wait returns, the loop re-evaluates
        // the gate" — falls out of the four assertions above: the bounded
        // `recv_timeout` returns `Err(RecvTimeoutError::Timeout)` on a live
        // channel with no signal (asserted by
        // `test_every_driver_wait_site_is_stop_aware`), the clip proves the
        // bound is `SNOOZE_WAKE_SECONDS`, and the `continue` arm in the
        // match (visible in `skip_arm` because it contains
        // `RecvTimeoutError::Timeout` from the scan above) re-enters the
        // loop. Driving `polling_loop` itself is out of reach here — it
        // takes an `AppHandle<Wry>` and this crate has no mock runtime,
        // which is also why `test_every_driver_wait_site_is_stop_aware`
        // pins the driver's wait contract at the source.
        assert!(
            skip_arm.contains("Err(std::sync::mpsc::RecvTimeoutError::Timeout)"),
            "the snooze pause wait's `Timeout` arm must be matched so the \
             loop re-evaluates the gate on the next tick (issue #962): \
             without a `continue` the bounded wait would still leave the \
             driver parked after `Resume sync now` clears the deadline"
        );
    }
}
