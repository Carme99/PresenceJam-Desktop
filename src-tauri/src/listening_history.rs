//! Opt-in local listening-history store (V6-11).
//!
//! A bounded, append-only JSONL log of what the user listened to. **Off by
//! default** (`history.enabled = false`): the capture hook is a no-op and no
//! file is written until the user opts in. Existing entries on disk stay
//! readable and clearable while disabled, so turning capture off never hides
//! or locks away a history the user already has.
//!
//! Storage contract (AGENTS.md §8):
//! - File: `<config dir>/listening-history.jsonl` — one [`ListeningEntry`]
//!   per line, UTF-8 JSON, oldest first.
//! - Permissions: `0600` on Unix (user read/write only), re-applied on every
//!   write.
//! - Append path: one line appended per new track; when the file is over
//!   `history.max_entries`, outside `history.retention_days`, or carries
//!   malformed lines, the store rewrites atomically (temp sidecar → fsync →
//!   rename → directory fsync) so a crash can leave the old file or the new
//!   one, never a half-written one.
//! - Corruption tolerance: a missing file is an empty history; malformed or
//!   blank lines are skipped (and the count logged without the line content,
//!   which may contain track metadata) and never abort a load.
//! - Bounds: every append, load and compaction prunes entries older than the
//!   retention window (unless `retention_days == 0`) and drops the oldest
//!   beyond `max_entries`, so the store can never grow without bound.
//!
//! Capture: one [`ListeningEntry`] is recorded when a *new* track starts —
//! never on every poll, never for a paused track, and never twice for a
//! pause→resume of the same track. [`CaptureState::record_transition`] is the
//! pure decision helper the poll loop's capture hook uses, and it is driven
//! with an injected [`ListeningHistoryStore`] path in tests so no process-
//! global path is needed to test the behaviour.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{DateTime, Duration as ChronoDuration, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::config::HistoryConfig;
use crate::spotify::NowPlaying;

/// Log tag for this module (AGENTS.md §4).
const TAG: &str = "[LISTENING_HISTORY]";

/// Two entries for the same track whose derived start instants differ by at
/// most this window are treated as the same play (a pause→resume, a repeated
/// poll, or an app restart mid-track). The start instant is derived from
/// `now - progress_ms`, so pausing and resuming leaves it essentially
/// unchanged while a genuine replay resets the progress clock and moves it by
/// the played duration.
pub const DEDUPE_WINDOW_SECONDS: i64 = 60;

/// Serialises file access across the poll thread (capture) and the IPC
/// commands (read/clear/export). One lock for the single store file is enough.
static FILE_LOCK: Mutex<()> = Mutex::new(());

fn file_lock() -> std::sync::MutexGuard<'static, ()> {
    FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// One listening-history entry: a single track (or episode) play.
///
/// Stable on-disk and IPC shape. `started_at` is the derived play start in
/// RFC 3339 UTC (`now - progress_ms` at observation time, so a pause/resume
/// keeps the same value). Optional fields are omitted from JSON when absent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct ListeningEntry {
    /// Derived start instant, RFC 3339 UTC.
    pub started_at: DateTime<Utc>,
    /// Track / episode title.
    pub title: String,
    /// Artist name (show name for an episode).
    pub artist: String,
    /// Album name (publisher for an episode), when reported.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    /// Playback context label — the playlist / album / artist / show name
    /// Spotify reported, when any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    /// Playback device name, when reported.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// Track duration in milliseconds, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number | null")]
    pub duration_ms: Option<u64>,
    /// Stable provider track id when a source supplies one (reserved; the
    /// current flat source surface does not carry it yet).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub track_id: Option<String>,
    /// Which playback source observed the play (reserved for per-source
    /// capture; `None` on the current single-source poll hook).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// Result of one [`ListeningHistoryStore::append`] call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppendOutcome {
    /// A new line was appended to the existing file.
    Appended,
    /// The store was rewritten atomically (compaction / malformed-line repair).
    Compacted,
    /// The entry matched the newest stored entry within the dedupe window and
    /// was skipped.
    Duplicate,
}

/// Snapshot returned by `get_listening_history`.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../src/lib/types-generated/")]
pub struct ListeningHistorySnapshot {
    /// Entries, **newest first**, limited by the caller's `limit`.
    pub entries: Vec<ListeningEntry>,
    /// Total valid entries after retention/max pruning, before `limit`.
    #[ts(type = "number")]
    pub total: u32,
    /// Whether capture is currently enabled in the config.
    pub enabled: bool,
}

/// Pure identity of a play for dedupe: the provider track id when present,
/// otherwise `title\x1fartist` normalised (trimmed, lowercased).
pub fn track_fingerprint(entry: &ListeningEntry) -> String {
    if let Some(id) = entry
        .track_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty())
    {
        return format!("id:{id}");
    }
    format!(
        "{} {}",
        entry.title.trim().to_lowercase(),
        entry.artist.trim().to_lowercase()
    )
}

/// Build a [`ListeningEntry`] from the poll loop's `NowPlaying` item at wall
/// clock `wall`. `started_at` is `wall - progress_ms` (clamped at `wall`) so
/// repeated polls of the same play agree on the instant, and a pause→resume
/// (where Spotify keeps the position) still dedupes.
pub fn entry_from_now_playing(now: &NowPlaying, wall: DateTime<Utc>) -> ListeningEntry {
    let progress = now.media.progress_ms.unwrap_or(0);
    let progress = i64::try_from(progress).unwrap_or(i64::MAX);
    let started_at = wall
        .checked_sub_signed(ChronoDuration::milliseconds(progress))
        .unwrap_or(wall);
    let opt_trimmed = |value: &str| {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    };
    ListeningEntry {
        started_at,
        title: now.media.title.clone(),
        artist: now.media.artist.clone(),
        album: opt_trimmed(&now.media.album),
        context: opt_trimmed(&now.context.playlist),
        device: opt_trimmed(&now.context.device),
        duration_ms: if now.media.duration_ms > 0 {
            Some(now.media.duration_ms)
        } else {
            None
        },
        track_id: None,
        source: None,
    }
}

/// Retention cutoff for `retention_days` at `now`; `None` when retention is
/// disabled (`0`). Entries with `started_at >= cutoff` are kept.
pub fn retention_cutoff(now: DateTime<Utc>, retention_days: u32) -> Option<DateTime<Utc>> {
    if retention_days == 0 {
        None
    } else {
        now.checked_sub_signed(ChronoDuration::days(i64::from(retention_days)))
    }
}

/// Prune `entries` in place to the retention window and `max_entries` cap.
/// Returns `true` when anything was dropped. Assumes chronological order
/// (oldest first); the newest `max_entries` survive.
pub fn prune_entries(
    entries: &mut Vec<ListeningEntry>,
    cfg: &HistoryConfig,
    now: DateTime<Utc>,
) -> bool {
    let before = entries.len();
    if let Some(cutoff) = retention_cutoff(now, cfg.retention_days) {
        entries.retain(|entry| entry.started_at >= cutoff);
    }
    let max = cfg.max_entries.max(1) as usize;
    if entries.len() > max {
        let drop = entries.len() - max;
        entries.drain(..drop);
    }
    entries.len() != before
}

/// Day bucket key for an instant: `YYYY-MM-DD` in UTC.
pub fn day_bucket(at: DateTime<Utc>) -> String {
    at.format("%Y-%m-%d").to_string()
}

/// Count entries per UTC day bucket (keys sorted chronologically).
pub fn count_by_day(entries: &[ListeningEntry]) -> BTreeMap<String, usize> {
    let mut counts = BTreeMap::new();
    for entry in entries {
        *counts.entry(day_bucket(entry.started_at)).or_insert(0) += 1;
    }
    counts
}

/// Escape one CSV field per RFC 4180: quote when it carries a comma, quote,
/// CR or LF, and double embedded quotes.
pub fn csv_escape(field: &str) -> String {
    if field.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

/// CSV header, in the same order [`export_csv`] writes rows.
pub const CSV_HEADER: &str =
    "started_at,title,artist,album,context,device,duration_ms,track_id,source";

/// Export entries as RFC 4180 CSV (oldest first, matching storage order).
pub fn export_csv(entries: &[ListeningEntry]) -> String {
    let mut out = String::new();
    out.push_str(CSV_HEADER);
    out.push('\n');
    for entry in entries {
        let started = entry
            .started_at
            .to_rfc3339_opts(SecondsFormat::AutoSi, true);
        let fields = [
            started,
            csv_escape(&entry.title),
            csv_escape(&entry.artist),
            csv_escape(entry.album.as_deref().unwrap_or("")),
            csv_escape(entry.context.as_deref().unwrap_or("")),
            csv_escape(entry.device.as_deref().unwrap_or("")),
            entry.duration_ms.map(|d| d.to_string()).unwrap_or_default(),
            csv_escape(entry.track_id.as_deref().unwrap_or("")),
            csv_escape(entry.source.as_deref().unwrap_or("")),
        ];
        out.push_str(&fields.join(","));
        out.push('\n');
    }
    out
}

/// Export entries as pretty-printed JSON (oldest first).
pub fn export_json(entries: &[ListeningEntry]) -> Result<String, String> {
    serde_json::to_string_pretty(entries)
        .map_err(|e| format!("Failed to serialize listening history to JSON: {}", e))
}

/// The production store path: `<config dir>/listening-history.jsonl`.
///
/// Lives beside `config.json` in the OS config dir (`$XDG_CONFIG_HOME/PresenceJam`
/// on Linux, `~/Library/Application Support/PresenceJam` on macOS,
/// `%APPDATA%\PresenceJam` on Windows) so the docs' single "PresenceJam
/// folder" answer covers it.
pub fn listening_history_path() -> Result<PathBuf, String> {
    Ok(crate::config::config_dir()?.join("listening-history.jsonl"))
}

/// Bounded append-only JSONL store rooted at an injected path.
///
/// Every method takes the static file lock, so the poll thread's capture and
/// the IPC commands never interleave a rewrite with an append. Tests construct
/// one with a temp path; production resolves [`listening_history_path`].
#[derive(Debug, Clone)]
pub struct ListeningHistoryStore {
    path: PathBuf,
}

impl ListeningHistoryStore {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn temp_path(&self) -> PathBuf {
        let mut tmp = self.path.as_os_str().to_owned();
        tmp.push(".tmp");
        PathBuf::from(tmp)
    }

    fn ensure_parent(&self) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| {
                    format!(
                        "Failed to create listening history directory '{}': {}",
                        parent.display(),
                        e
                    )
                })?;
            }
        }
        Ok(())
    }

    /// Read valid entries oldest-first plus the number of malformed lines.
    /// A missing file is an empty history. Read failures other than
    /// `NotFound` are returned as an error. Lines that are not valid UTF-8 are
    /// counted as malformed and skipped, so a single corrupt byte sequence can
    /// never make the whole store unreadable.
    fn read_entries(&self) -> Result<(Vec<ListeningEntry>, usize), String> {
        let bytes = match fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Ok((Vec::new(), 0));
            }
            Err(e) => {
                return Err(format!(
                    "Failed to read listening history '{}': {}",
                    self.path.display(),
                    e
                ));
            }
        };
        let mut entries = Vec::new();
        let mut malformed = 0usize;
        for raw in bytes.split(|b| *b == b'\n') {
            if raw.is_empty() {
                continue;
            }
            let trimmed = match std::str::from_utf8(raw) {
                Ok(line) => line.trim(),
                Err(_) => {
                    malformed += 1;
                    continue;
                }
            };
            if trimmed.is_empty() {
                continue;
            }
            match serde_json::from_str::<ListeningEntry>(trimmed) {
                Ok(entry) => entries.push(entry),
                Err(_) => malformed += 1,
            }
        }
        if malformed > 0 {
            // Log only the count and line-free location: track metadata is
            // private and a malformed line may contain it.
            log::warn!(
                "{TAG} skipped {} malformed line(s) in '{}' while loading history",
                malformed,
                self.path.display()
            );
        }
        Ok((entries, malformed))
    }

    /// All valid entries on disk, oldest first (no retention pruning applied).
    pub fn load_all(&self) -> Result<Vec<ListeningEntry>, String> {
        let _guard = file_lock();
        Ok(self.read_entries()?.0)
    }

    /// Valid entries after retention / max pruning, oldest first. Prunes in
    /// memory only; call [`Self::compact`] to rewrite the file.
    pub fn load_pruned(
        &self,
        cfg: &HistoryConfig,
        now: DateTime<Utc>,
    ) -> Result<Vec<ListeningEntry>, String> {
        let _guard = file_lock();
        let (mut entries, _) = self.read_entries()?;
        prune_entries(&mut entries, cfg, now);
        Ok(entries)
    }

    /// Snapshot for `get_listening_history`: newest first, limited, with the
    /// post-prune total and the current enabled flag.
    pub fn snapshot(
        &self,
        cfg: &HistoryConfig,
        limit: Option<u32>,
        enabled: bool,
        now: DateTime<Utc>,
    ) -> Result<ListeningHistorySnapshot, String> {
        let mut entries = self.load_pruned(cfg, now)?;
        let total = u32::try_from(entries.len()).unwrap_or(u32::MAX);
        entries.reverse();
        if let Some(limit) = limit {
            entries.truncate(limit as usize);
        }
        Ok(ListeningHistorySnapshot {
            entries,
            total,
            enabled,
        })
    }

    fn append_line(&self, entry: &ListeningEntry) -> Result<(), String> {
        self.ensure_parent()?;
        let line = serde_json::to_string(entry)
            .map_err(|e| format!("Failed to serialize listening entry: {}", e))?;
        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&self.path).map_err(|e| {
            format!(
                "Failed to open listening history '{}': {}",
                self.path.display(),
                e
            )
        })?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.path, fs::Permissions::from_mode(0o600));
        }
        file.write_all(line.as_bytes())
            .and_then(|_| file.write_all(b"\n"))
            .and_then(|_| file.sync_all())
            .map_err(|e| {
                format!(
                    "Failed to append to listening history '{}': {}",
                    self.path.display(),
                    e
                )
            })
    }

    /// Atomic rewrite: temp sidecar (0600) → write all lines → fsync → rename
    /// over the live file → fsync parent directory on Unix.
    fn write_atomic(&self, entries: &[ListeningEntry]) -> Result<(), String> {
        self.ensure_parent()?;
        let tmp = self.temp_path();
        let mut options = OpenOptions::new();
        options.create(true).truncate(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file: File = options.open(&tmp).map_err(|e| {
            format!(
                "Failed to create listening history temp file '{}': {}",
                tmp.display(),
                e
            )
        })?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
        }
        let mut body = String::new();
        for entry in entries {
            let line = serde_json::to_string(entry)
                .map_err(|e| format!("Failed to serialize listening entry: {}", e))?;
            body.push_str(&line);
            body.push('\n');
        }
        if let Err(e) = file
            .write_all(body.as_bytes())
            .and_then(|_| file.sync_all())
        {
            let _ = fs::remove_file(&tmp);
            return Err(format!(
                "Failed to write listening history temp file '{}': {}",
                tmp.display(),
                e
            ));
        }
        drop(file);
        if let Err(e) = fs::rename(&tmp, &self.path) {
            let _ = fs::remove_file(&tmp);
            return Err(format!(
                "Failed to replace listening history '{}': {}",
                self.path.display(),
                e
            ));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.path, fs::Permissions::from_mode(0o600));
            if let Some(parent) = self.path.parent() {
                if let Ok(dir) = File::open(parent) {
                    let _ = dir.sync_all();
                }
            }
        }
        Ok(())
    }

    fn is_duplicate_of_tail(last: &ListeningEntry, new: &ListeningEntry) -> bool {
        if track_fingerprint(last) != track_fingerprint(new) {
            return false;
        }
        (new.started_at - last.started_at).num_seconds().abs() <= DEDUPE_WINDOW_SECONDS
    }

    /// Append an entry, enforcing dedupe and bounds.
    ///
    /// - Same fingerprint as the newest stored entry within
    ///   [`DEDUPE_WINDOW_SECONDS`] → [`AppendOutcome::Duplicate`], nothing
    ///   written.
    /// - Otherwise append one line (fast path), or rewrite atomically when
    ///   retention / `max_entries` pruning dropped anything or the existing
    ///   file had malformed lines.
    pub fn append(
        &self,
        entry: &ListeningEntry,
        cfg: &HistoryConfig,
        now: DateTime<Utc>,
    ) -> Result<AppendOutcome, String> {
        let _guard = file_lock();
        let (mut entries, malformed) = self.read_entries()?;
        if let Some(last) = entries.last() {
            if Self::is_duplicate_of_tail(last, entry) {
                return Ok(AppendOutcome::Duplicate);
            }
        }
        entries.push(entry.clone());
        let pruned = prune_entries(&mut entries, cfg, now);
        if malformed > 0 || pruned {
            self.write_atomic(&entries)?;
            Ok(AppendOutcome::Compacted)
        } else {
            self.append_line(entry)?;
            Ok(AppendOutcome::Appended)
        }
    }

    /// Rewrite the file atomically (pruned, valid entries only) when anything
    /// would be dropped or malformed lines are present. Returns `true` when a
    /// rewrite happened.
    pub fn compact(&self, cfg: &HistoryConfig, now: DateTime<Utc>) -> Result<bool, String> {
        let _guard = file_lock();
        let (mut entries, malformed) = self.read_entries()?;
        let pruned = prune_entries(&mut entries, cfg, now);
        if malformed > 0 || pruned {
            self.write_atomic(&entries)?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Remove the history file (and any stale temp sidecar) atomically.
    /// Missing files are a no-op.
    pub fn clear(&self) -> Result<(), String> {
        let _guard = file_lock();
        for path in [self.path.clone(), self.temp_path()] {
            match fs::remove_file(&path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    return Err(format!(
                        "Failed to remove listening history '{}': {}",
                        path.display(),
                        e
                    ));
                }
            }
        }
        Ok(())
    }
}

/// Capture state: the last recorded play marker (fingerprint + start instant)
/// used to dedupe pause/resume and repeated same-track polls. One per app
/// session (`SessionState`), injected into the pure decision helper in tests.
#[derive(Debug, Default, Clone)]
pub struct CaptureState {
    last: Option<(String, DateTime<Utc>)>,
    /// True when the current play was seen with `progress_ms: None` (a live /
    /// unknown-position stream). Such a play keeps the same track identity
    /// across polls even though the wall-clock-derived `started_at` advances,
    /// so it must stay deduped until a stop or track change resets the marker.
    last_progress_unknown: bool,
}

impl CaptureState {
    pub fn reset(&mut self) {
        self.last = None;
        self.last_progress_unknown = false;
    }

    fn should_record(
        &self,
        entry: &ListeningEntry,
        cfg: &HistoryConfig,
        progress_known: bool,
    ) -> bool {
        let Some((key, started_at)) = &self.last else {
            return true;
        };
        if *key != track_fingerprint(entry) {
            return true;
        }
        // Same track with an unknown position on either side: it is the same
        // continuous play (a stop/track change resets the marker), never a
        // duplicate entry just because the wall clock moved past the window.
        if self.last_progress_unknown || !progress_known {
            return false;
        }
        // Same track: a new play only when the derived start instant moved
        // beyond the dedupe window. The window is fixed (not derived from the
        // config section) so a config change cannot resurrect a duplicate.
        let _ = cfg;
        (entry.started_at - *started_at).num_seconds().abs() > DEDUPE_WINDOW_SECONDS
    }

    fn note(&mut self, entry: &ListeningEntry, progress_known: bool) {
        self.last = Some((track_fingerprint(entry), entry.started_at));
        self.last_progress_unknown = !progress_known;
    }
}

/// Pure poll-loop transition recorder: the single dedupe decision the capture
/// hook uses. Given the running [`CaptureState`], the current entry (`None`
/// for "no track playing"), the enabled flag, and an injected store:
///
/// - disabled → resets state, writes nothing, returns `None`;
/// - `None` entry (genuine stop) → resets state so the next play records;
/// - same track within the dedupe window → skipped (pause→resume, repeated
///   poll);
/// - new track / replay / resume after a stop → appended once via `store`.
///
/// Returns `Some(result)` when a write was attempted.
pub fn record_transition(
    state: &mut CaptureState,
    entry: Option<&ListeningEntry>,
    enabled: bool,
    store: &ListeningHistoryStore,
    cfg: &HistoryConfig,
    now: DateTime<Utc>,
) -> Option<Result<AppendOutcome, String>> {
    record_transition_with_progress(state, entry, enabled, store, cfg, now, true)
}

/// [`record_transition`] with the caller's knowledge of whether the source
/// reported a real playback position. `progress_ms: None` marks a live /
/// unknown-position stream whose same-track polls must stay deduped.
pub fn record_transition_with_progress(
    state: &mut CaptureState,
    entry: Option<&ListeningEntry>,
    enabled: bool,
    store: &ListeningHistoryStore,
    cfg: &HistoryConfig,
    now: DateTime<Utc>,
    progress_known: bool,
) -> Option<Result<AppendOutcome, String>> {
    if !enabled {
        state.reset();
        return None;
    }
    let Some(entry) = entry else {
        state.reset();
        return None;
    };
    if !state.should_record(entry, cfg, progress_known) {
        return None;
    }
    let result = store.append(entry, cfg, now);
    if result.is_ok() {
        state.note(entry, progress_known);
    }
    Some(result)
}

/// Pure capture decision shared by the production hook and tests: disabled or
/// paused observations write nothing (and leave/reset state accordingly); a
/// playing observation is deduped and appended through the injected store.
pub fn capture_now_playing_with_store(
    now: &NowPlaying,
    cfg: &HistoryConfig,
    capture: &mut CaptureState,
    store: &ListeningHistoryStore,
    wall: DateTime<Utc>,
) -> Option<Result<AppendOutcome, String>> {
    if !cfg.enabled {
        capture.reset();
        return None;
    }
    if !now.media.is_playing {
        return None;
    }
    let entry = entry_from_now_playing(now, wall);
    record_transition_with_progress(
        capture,
        Some(&entry),
        true,
        store,
        cfg,
        wall,
        now.media.progress_ms.is_some(),
    )
}

/// Capture hook called from the poll loop's track path (`process_track`). A
/// no-op when `history.enabled` is false (privacy default) or the track is
/// paused. On a new play it resolves the production store path and records
/// once; any failure is logged and never breaks the poll loop.
pub fn capture_poll_now_playing(
    now: &NowPlaying,
    cfg: &HistoryConfig,
    capture: &mut CaptureState,
    wall: DateTime<Utc>,
) {
    if !cfg.enabled {
        capture.reset();
        return;
    }
    // A paused response keeps the same track identity: do not record and do
    // not reset, so resuming the track does not look like a new play.
    if !now.media.is_playing {
        return;
    }
    let path = match listening_history_path() {
        Ok(path) => path,
        Err(e) => {
            log::warn!("{TAG} cannot resolve listening history path: {}", e);
            return;
        }
    };
    let store = ListeningHistoryStore::new(path);
    if let Some(Err(e)) = capture_now_playing_with_store(now, cfg, capture, &store, wall) {
        log::warn!("{TAG} failed to record listening entry: {}", e);
    }
}

/// Reset the capture marker on a genuine no-track observation so the same
/// track starting again later records as a new play.
pub fn capture_stopped(capture: &mut CaptureState) {
    capture.reset();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::HistoryConfig;

    fn temp_dir(name: &str) -> PathBuf {
        let base = std::env::temp_dir().join(format!(
            "pj-listening-history-{}-{}-{}",
            name,
            std::process::id(),
            Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        fs::create_dir_all(&base).unwrap();
        base
    }

    fn entry(title: &str, artist: &str, started_at: DateTime<Utc>) -> ListeningEntry {
        ListeningEntry {
            started_at,
            title: title.to_string(),
            artist: artist.to_string(),
            album: Some("Album".to_string()),
            context: Some("Playlist".to_string()),
            device: Some("Desk".to_string()),
            duration_ms: Some(180_000),
            track_id: None,
            source: None,
        }
    }

    fn enabled_cfg() -> HistoryConfig {
        HistoryConfig {
            enabled: true,
            retention_days: 365,
            max_entries: 50_000,
            extra: BTreeMap::new(),
        }
    }

    fn store_in(dir: &Path) -> ListeningHistoryStore {
        ListeningHistoryStore::new(dir.join("listening-history.jsonl"))
    }

    #[test]
    fn default_config_is_off_and_writes_nothing() {
        let dir = temp_dir("default-off");
        let store = store_in(&dir);
        let cfg = HistoryConfig::default();
        assert!(!cfg.enabled);
        let mut state = CaptureState::default();
        let now = Utc::now();
        let play = entry_from_now_playing(&test_now_playing("Song", "Band", true, Some(0)), now);
        let res = record_transition(&mut state, Some(&play), cfg.enabled, &store, &cfg, now);
        assert!(res.is_none(), "disabled capture must attempt no write");
        assert!(
            !store.path().exists(),
            "disabled capture must not write a file"
        );
        // And the production wrapper is a no-op too.
        capture_poll_now_playing(
            &test_now_playing("Song", "Band", true, Some(0)),
            &cfg,
            &mut state,
            now,
        );
        assert!(!store.path().exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn append_load_roundtrip_oldest_first() {
        let dir = temp_dir("roundtrip");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        let older = entry("A", "One", now - ChronoDuration::minutes(10));
        let newer = entry("B", "Two", now - ChronoDuration::minutes(5));
        assert_eq!(
            store.append(&older, &cfg, now).unwrap(),
            AppendOutcome::Appended
        );
        assert_eq!(
            store.append(&newer, &cfg, now).unwrap(),
            AppendOutcome::Appended
        );
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded, vec![older, newer]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn append_and_compaction_use_0600_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("perms");
        let store = store_in(&dir);
        let cfg = HistoryConfig {
            enabled: true,
            retention_days: 365,
            max_entries: 100,
            extra: BTreeMap::new(),
        };
        let now = Utc::now();
        store.append(&entry("A", "One", now), &cfg, now).unwrap();
        let mode = fs::metadata(store.path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "history file must be user-only (0600)");

        // Force a compacted rewrite (malformed line) and re-check.
        fs::OpenOptions::new()
            .append(true)
            .open(store.path())
            .unwrap()
            .write_all(b"not json\n")
            .unwrap();
        let outcome = store
            .append(
                &entry("B", "Two", now + ChronoDuration::minutes(1)),
                &cfg,
                now,
            )
            .unwrap();
        assert_eq!(outcome, AppendOutcome::Compacted);
        let mode = fs::metadata(store.path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "compacted history file must be 0600");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn retention_prunes_old_entries_at_boundary() {
        let dir = temp_dir("retention");
        let store = store_in(&dir);
        let now = Utc::now();
        let cfg = HistoryConfig {
            enabled: true,
            retention_days: 7,
            max_entries: 50_000,
            extra: BTreeMap::new(),
        };
        let cutoff = retention_cutoff(now, 7).unwrap();
        let exactly_cutoff = entry("At cutoff", "X", cutoff);
        let just_old = entry("Just old", "X", cutoff - ChronoDuration::seconds(1));
        let fresh = entry("Fresh", "X", now - ChronoDuration::minutes(1));
        store.append(&just_old, &cfg, now).unwrap();
        store.append(&exactly_cutoff, &cfg, now).unwrap();
        store.append(&fresh, &cfg, now).unwrap();
        // append pruned on the way, so the store is already bounded.
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.len(), 2, "entry one second before cutoff is pruned");
        assert_eq!(loaded[0].title, "At cutoff");
        assert_eq!(loaded[1].title, "Fresh");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn retention_zero_disables_time_pruning() {
        let dir = temp_dir("retention-zero");
        let store = store_in(&dir);
        let now = Utc::now();
        let cfg = HistoryConfig {
            enabled: true,
            retention_days: 0,
            max_entries: 50_000,
            extra: BTreeMap::new(),
        };
        let ancient = entry("Old", "X", now - ChronoDuration::days(5000));
        store.append(&ancient, &cfg, now).unwrap();
        assert_eq!(store.load_pruned(&cfg, now).unwrap().len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn max_entries_prunes_oldest_and_compacts_atomically() {
        let dir = temp_dir("max-entries");
        let store = store_in(&dir);
        let now = Utc::now();
        let cfg = HistoryConfig {
            enabled: true,
            retention_days: 365,
            max_entries: 100,
            extra: BTreeMap::new(),
        };
        for i in 0..105 {
            let e = entry(
                &format!("Track {i}"),
                "Artist",
                now - ChronoDuration::minutes((105 - i) as i64),
            );
            store.append(&e, &cfg, now).unwrap();
        }
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.len(), 100);
        assert_eq!(loaded.first().unwrap().title, "Track 5");
        assert_eq!(loaded.last().unwrap().title, "Track 104");
        // No temp sidecar left behind.
        let tmp = store.path().with_file_name("listening-history.jsonl.tmp");
        assert!(!tmp.exists(), "atomic rewrite must not leave .tmp behind");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn malformed_lines_are_skipped_and_repaired_on_append() {
        let dir = temp_dir("malformed");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        store.append(&entry("Good", "A", now), &cfg, now).unwrap();
        {
            let mut f = fs::OpenOptions::new()
                .append(true)
                .open(store.path())
                .unwrap();
            writeln!(f, "{{not json").unwrap();
            writeln!(f).unwrap();
            writeln!(f, "{{\"missing\":\"fields\"}}").unwrap();
        }
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].title, "Good");
        // Append rewrites atomically, dropping the corrupt lines.
        let outcome = store
            .append(
                &entry("Next", "B", now + ChronoDuration::minutes(1)),
                &cfg,
                now,
            )
            .unwrap();
        assert_eq!(outcome, AppendOutcome::Compacted);
        let raw = fs::read_to_string(store.path()).unwrap();
        assert_eq!(raw.lines().count(), 2);
        assert!(raw
            .lines()
            .all(|l| serde_json::from_str::<ListeningEntry>(l).is_ok()));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn non_utf8_lines_are_skipped_and_repaired_on_append() {
        let dir = temp_dir("non-utf8");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        store.append(&entry("Good", "A", now), &cfg, now).unwrap();
        {
            let mut f = fs::OpenOptions::new()
                .append(true)
                .open(store.path())
                .unwrap();
            f.write_all(b"\xff\xfe garbage bytes\n").unwrap();
        }
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].title, "Good");
        let outcome = store
            .append(
                &entry("Next", "B", now + ChronoDuration::minutes(1)),
                &cfg,
                now,
            )
            .unwrap();
        assert_eq!(outcome, AppendOutcome::Compacted);
        let raw = fs::read_to_string(store.path()).unwrap();
        assert_eq!(raw.lines().count(), 2);
        assert!(raw
            .lines()
            .all(|l| serde_json::from_str::<ListeningEntry>(l).is_ok()));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_file_with_no_valid_lines_recovers_to_empty() {
        let dir = temp_dir("corrupt");
        let store = store_in(&dir);
        fs::write(store.path(), "garbage\nmore garbage").unwrap();
        assert!(store.load_all().unwrap().is_empty());
        let cfg = enabled_cfg();
        let outcome = store
            .append(&entry("A", "B", Utc::now()), &cfg, Utc::now())
            .unwrap();
        assert_eq!(outcome, AppendOutcome::Compacted);
        assert_eq!(store.load_all().unwrap().len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn clear_removes_file_and_is_idempotent() {
        let dir = temp_dir("clear");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        store.append(&entry("A", "B", now), &cfg, now).unwrap();
        assert!(store.path().exists());
        store.clear().unwrap();
        assert!(!store.path().exists());
        store.clear().unwrap(); // missing file is OK
        assert!(store.load_all().unwrap().is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn snapshot_is_newest_first_and_limited() {
        let dir = temp_dir("snapshot");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        for i in 0..5 {
            store
                .append(
                    &entry(&format!("T{i}"), "A", now - ChronoDuration::minutes(5 - i)),
                    &cfg,
                    now,
                )
                .unwrap();
        }
        let snap = store.snapshot(&cfg, Some(2), true, now).unwrap();
        assert_eq!(snap.total, 5);
        assert!(snap.enabled);
        assert_eq!(snap.entries.len(), 2);
        assert_eq!(snap.entries[0].title, "T4");
        assert_eq!(snap.entries[1].title, "T3");
        let snap0 = store.snapshot(&cfg, Some(0), false, now).unwrap();
        assert!(snap0.entries.is_empty());
        assert_eq!(snap0.total, 5);
        assert!(!snap0.enabled);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_csv_escapes_commas_quotes_and_newlines() {
        let e = ListeningEntry {
            started_at: DateTime::parse_from_rfc3339("2026-01-02T03:04:05Z")
                .unwrap()
                .with_timezone(&Utc),
            title: "Hello, \"world\"".to_string(),
            artist: "Line\nBreak".to_string(),
            album: None,
            context: Some("Ctx".to_string()),
            device: None,
            duration_ms: Some(1234),
            track_id: None,
            source: None,
        };
        let csv = export_csv(&[e]);
        let mut lines = csv.lines();
        assert_eq!(lines.next().unwrap(), CSV_HEADER);
        let row = lines.next().unwrap();
        assert!(
            row.starts_with("2026-01-02T03:04:05Z,\"Hello, \"\"world\"\"\","),
            "row was: {row}"
        );
        // Quoted newline field keeps the CSV valid (it spans physical lines).
        assert!(csv.contains("\"Line\nBreak\""));
        assert!(csv.contains(",1234,,"));
        assert_eq!(csv_escape("plain"), "plain");
        assert_eq!(csv_escape("a,b"), "\"a,b\"");
    }

    #[test]
    fn export_json_roundtrips() {
        let entries = vec![entry("A", "B", Utc::now())];
        let json = export_json(&entries).unwrap();
        let parsed: Vec<ListeningEntry> = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, entries);
    }

    #[test]
    fn pause_resume_and_repeated_polls_record_once() {
        let dir = temp_dir("dedupe");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        let mut state = CaptureState::default();

        // First observation records.
        let first = entry("Song", "Band", now - ChronoDuration::minutes(1));
        assert_eq!(
            record_transition(&mut state, Some(&first), true, &store, &cfg, now)
                .unwrap()
                .unwrap(),
            AppendOutcome::Appended
        );
        // Repeated poll with jittered derived start (same play): skipped.
        let jitter = entry(
            "Song",
            "Band",
            now - ChronoDuration::minutes(1) + ChronoDuration::seconds(2),
        );
        assert!(record_transition(&mut state, Some(&jitter), true, &store, &cfg, now).is_none());
        // Pause: entry is None / paused track handled by caller; same identity
        // after resume is skipped.
        let resume = entry(
            "Song",
            "Band",
            now - ChronoDuration::minutes(1) + ChronoDuration::seconds(5),
        );
        assert!(record_transition(&mut state, Some(&resume), true, &store, &cfg, now).is_none());
        // A store-level duplicate on restart is also skipped.
        let outcome = store.append(&first, &cfg, now).unwrap();
        assert_eq!(outcome, AppendOutcome::Duplicate);

        assert_eq!(store.load_all().unwrap().len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn track_change_records_once_and_stop_then_same_track_records_again() {
        let dir = temp_dir("transition");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        let mut state = CaptureState::default();

        let a = entry("A", "Artist", now);
        let b = entry("B", "Artist", now + ChronoDuration::seconds(30));
        assert!(record_transition(&mut state, Some(&a), true, &store, &cfg, now).is_some());
        assert!(record_transition(&mut state, Some(&a), true, &store, &cfg, now).is_none());
        assert!(record_transition(&mut state, Some(&b), true, &store, &cfg, now).is_some());
        assert!(record_transition(&mut state, Some(&b), true, &store, &cfg, now).is_none());
        assert_eq!(store.load_all().unwrap().len(), 2);

        // Genuine stop clears the marker; the same track playing again later
        // records as a new play.
        assert!(record_transition(&mut state, None, true, &store, &cfg, now).is_none());
        let a_again = entry("A", "Artist", now + ChronoDuration::seconds(120));
        assert!(record_transition(&mut state, Some(&a_again), true, &store, &cfg, now).is_some());
        assert_eq!(store.load_all().unwrap().len(), 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn disabling_capture_resets_state_and_writes_nothing_until_reenabled() {
        let dir = temp_dir("privacy-toggle");
        let store = store_in(&dir);
        let mut cfg = enabled_cfg();
        let now = Utc::now();
        let mut state = CaptureState::default();
        let play = entry("A", "B", now);
        assert!(record_transition(&mut state, Some(&play), true, &store, &cfg, now).is_some());
        cfg.enabled = false;
        // Re-enable later: because disabled reset the marker, the same track
        // records again when the user opts back in.
        assert!(record_transition(&mut state, Some(&play), false, &store, &cfg, now).is_none());
        assert_eq!(store.load_all().unwrap().len(), 1);
        // Re-enabled: the reset marker attempts a record, and the store-tail
        // dedupe catches the same play (same start instant) as a Duplicate.
        assert_eq!(
            record_transition(&mut state, Some(&play), true, &store, &cfg, now),
            Some(Ok(AppendOutcome::Duplicate))
        );
        assert_eq!(store.load_all().unwrap().len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn paused_track_is_not_recorded_and_resume_records() {
        let dir = temp_dir("paused");
        // capture_poll_now_playing resolves the production path, so test the
        // pure pieces it uses with an injected store instead.
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        let mut state = CaptureState::default();
        let paused = test_now_playing("A", "B", false, Some(10_000));
        assert!(!paused.media.is_playing);
        // Drive the real pure capture decision: a paused observation must
        // write nothing and leave the marker untouched.
        assert!(capture_now_playing_with_store(&paused, &cfg, &mut state, &store, now).is_none());
        assert!(state.last.is_none());
        assert_eq!(store.load_all().unwrap().len(), 0);

        let resumed = test_now_playing("A", "B", true, Some(10_000));
        assert!(capture_now_playing_with_store(&resumed, &cfg, &mut state, &store, now).is_some());
        assert_eq!(store.load_all().unwrap().len(), 1);
        // Paused again then resumed at the same position: still one entry.
        assert!(capture_now_playing_with_store(
            &paused,
            &cfg,
            &mut state,
            &store,
            now + ChronoDuration::seconds(10)
        )
        .is_none());
        assert!(capture_now_playing_with_store(
            &test_now_playing("A", "B", true, Some(10_000)),
            &cfg,
            &mut state,
            &store,
            now + ChronoDuration::seconds(20),
        )
        .is_none());
        assert_eq!(store.load_all().unwrap().len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_progress_stream_records_once_across_advancing_wall_clock() {
        let dir = temp_dir("unknown-progress");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        let mut state = CaptureState::default();

        // progress_ms: None is Spotify's live/unknown-position shape; the
        // derived started_at is the wall clock, so subsequent polls move past
        // the dedupe window. The same continuous play must still record once.
        let first = test_now_playing("Live", "Stream", true, None);
        assert!(capture_now_playing_with_store(&first, &cfg, &mut state, &store, now).is_some());
        assert_eq!(store.load_all().unwrap().len(), 1);
        assert!(capture_now_playing_with_store(
            &test_now_playing("Live", "Stream", true, None),
            &cfg,
            &mut state,
            &store,
            now + ChronoDuration::seconds(120),
        )
        .is_none());
        assert_eq!(store.load_all().unwrap().len(), 1);

        // A genuine stop resets the marker, so starting the same stream again
        // records as a new play.
        capture_stopped(&mut state);
        assert!(capture_now_playing_with_store(
            &test_now_playing("Live", "Stream", true, None),
            &cfg,
            &mut state,
            &store,
            now + ChronoDuration::seconds(180),
        )
        .is_some());
        assert_eq!(store.load_all().unwrap().len(), 2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn entry_from_now_playing_derives_start_and_optional_fields() {
        let wall = DateTime::parse_from_rfc3339("2026-05-01T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let now = test_now_playing("Song", "Artist", true, Some(30_000));
        let e = entry_from_now_playing(&now, wall);
        assert_eq!(e.started_at, wall - ChronoDuration::seconds(30));
        assert_eq!(e.title, "Song");
        assert_eq!(e.artist, "Artist");
        assert_eq!(e.album.as_deref(), Some("Album"));
        assert_eq!(e.context.as_deref(), Some("Playlist"));
        assert_eq!(e.device.as_deref(), Some("Device"));
        assert_eq!(e.duration_ms, Some(180_000));
        assert_eq!(e.track_id, None);
    }

    #[test]
    fn day_bucketing_and_counts_are_utc_days() {
        let a: DateTime<Utc> = DateTime::parse_from_rfc3339("2026-05-01T23:59:59Z")
            .unwrap()
            .with_timezone(&Utc);
        let b: DateTime<Utc> = DateTime::parse_from_rfc3339("2026-05-02T00:00:01Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(day_bucket(a), "2026-05-01");
        assert_eq!(day_bucket(b), "2026-05-02");
        let entries = vec![entry("A", "X", a), entry("B", "X", b), entry("C", "X", a)];
        let counts = count_by_day(&entries);
        assert_eq!(counts.get("2026-05-01"), Some(&2));
        assert_eq!(counts.get("2026-05-02"), Some(&1));
    }

    #[test]
    fn track_fingerprint_prefers_id_else_normalized_pair() {
        let mut e = entry("  My Song ", " The Band ", Utc::now());
        assert_eq!(track_fingerprint(&e), "my song the band");
        e.track_id = Some(" spotify:track:abc ".to_string());
        assert_eq!(track_fingerprint(&e), "id:spotify:track:abc");
    }

    #[test]
    fn compact_rewrites_stale_entries_and_reports_no_change_when_clean() {
        let dir = temp_dir("compact");
        let store = store_in(&dir);
        let cfg = enabled_cfg();
        let now = Utc::now();
        store
            .append(
                &entry("Old", "X", now - ChronoDuration::days(400)),
                &cfg,
                now,
            )
            .unwrap();
        // The default retention is 365 days; append already pruned it. Write a
        // stale entry directly to prove compact() catches out-of-band growth.
        fs::write(
            store.path(),
            serde_json::to_string(&entry("Old", "X", now - ChronoDuration::days(400))).unwrap()
                + "\n",
        )
        .unwrap();
        assert!(store.compact(&cfg, now).unwrap());
        assert!(store.load_all().unwrap().is_empty());
        assert!(!store.compact(&cfg, now).unwrap());
        let _ = fs::remove_dir_all(&dir);
    }

    fn test_now_playing(
        title: &str,
        artist: &str,
        is_playing: bool,
        progress_ms: Option<u64>,
    ) -> NowPlaying {
        NowPlaying {
            media: crate::spotify::TrackInfo {
                title: title.to_string(),
                artist: artist.to_string(),
                album: "Album".to_string(),
                album_art_url: String::new(),
                is_playing,
                progress_ms,
                duration_ms: 180_000,
                volume_percent: None,
                supports_volume: None,
                actions: None,
            },
            episode: None,
            context: crate::spotify::PlaybackContext {
                device: "Device".to_string(),
                playlist: "Playlist".to_string(),
                shuffle: false,
                repeat: Default::default(),
            },
        }
    }
}
