# Storage and config

> Where `config.json`, `tokens.json` and `window-state.json` live, how they are written atomically, the config-integrity layers, startup loading, reconnect, and process state.
>
> Part of the architecture docs — start at the [architecture index](../../ARCHITECTURE.md).
>
> **macOS is not shipped in V6:** macOS paths and behaviour on this page describe
> dormant `cfg`-gated code, not a supported target — see
> [PLATFORMS.md](../PLATFORMS.md#macos--not-shipped-in-v6).

## Window geometry persistence

The main window remembers its last logical size and position in
`<app_config_dir>/window-state.json` (Tauri's `app_config_dir()` is the
bundle-id folder, so this is `%APPDATA%\com.presencejam.app\window-state.json`
on Windows and `$XDG_CONFIG_HOME/com.presencejam.app/window-state.json` on
Linux. The `~/Library/Application Support/…` path is macOS-only and dormant
(macOS is not shipped in V6). `src-tauri/src/window_state.rs` owns the document:
`{ "width": f64, "height": f64, "x"?: f64, "y"?: f64 }` in logical pixels.

- `tauri.conf.json` declares the main window at 760x860 with a 600x700 minimum
  and `visible: false`. Setup loads `window-state.json`, validates the saved
  position against the current monitors (dropping it and centering when the
  window would land on no monitor, e.g. after a display is disconnected), applies
  the geometry, and only then shows the window — so it never flashes centred
  before jumping to its restored position. Start-minimized launches stay hidden.
- A missing, corrupt, or out-of-range file is ignored (debug log). Dimensions are
  clamped to the V6 minimum/10000 maximum; `x`/`y` are kept only as a pair inside
  `|x|, |y| <= 100000`. Wayland position read/write refusals are logged, never
  fatal.
- Geometry is captured on close-to-tray `CloseRequested` (before hiding) and on
  `RunEvent::Exit` — never on every Resize/Move event, so dragging does not flood
  the disk. Detached Logs/Settings panes never write this file.
- Writes go through a sibling `window-state.json.tmp` and rename (atomic). The
  document contains only geometry, no secrets.

## Config integrity (v4.6 → v5.0)

Four layers keep a damaged or partial `config.json` from destroying working
settings:

- **Field-level patch merge (#535):** `config::apply_patch` overwrites only the
  fields a `ConfigPatch` explicitly names; everything else — including `extra` and
  the binary-owned `schema_version` — is left exactly as it was. Named lists are
  replaced wholesale, not merged. `update_config` uses this; `save_config` is
  still a whole-document replace, which is why the patch API exists.
- **Wizard merge (#531/#542, V6-07b):** the onboarding wizard is reachable by
  returning users (Dashboard's setup link, Settings' *Run onboarding*,
  Reconnect), so `mergeWizardConfig` clones the **stored** config and writes only
  what its two steps actually ask for — the chosen `playback.source` (always),
  plus `spotify.client_id` **only** when the optional Spotify branch was used.
  The keychain-derived `client_secret_set` / `client_secret_state` pair is
  never written by the merge and stays as stored, because public-client PKCE
  onboarding stores no secret and must not claim one is present. That last
  condition is the point: a `This computer` install must never overwrite a
  Spotify app the user already registered. `status_format`,
  `polling.*`, `autostart`, `status_rules`, `logging`, `profanity_*`,
  `presence_gate`, `availability_sync` and `extra` survive verbatim — the
  status-template, poll-interval and launch-at-login controls live in Settings
  only now. The read is a deliberate
  `invoke('load_config')` rather than the store helper, because the helper
  swallows a failure into `defaultConfig` and would reintroduce exactly that
  clobber; a failed read aborts the save instead of inventing a base.
- **Corrupt-file quarantine (#379):** a `config.json` that fails
  `serde_json::from_str` is renamed beside itself to `config.json.bak` (fixed
  name, never timestamped), a `[CFG] corrupt config … quarantined to …` warning is
  logged, the per-`AppState` quarantine flag (`AppCaches`, issue #758 slice 2)
  is raised, and the app boots on
  `AppConfig::default()`. The rename is best-effort: a failure is logged and
  swallowed, and the flag is raised either way, so the original file is never
  truncated. A *schema-version* mismatch is **not** a quarantine — it goes through
  `migrate_config` in place.
- **Per-section fallback (#926):** a `config.json` that parses as JSON but whose
  body is only *partly* valid no longer fails as a whole. `config_from_sections`
  (`config/io.rs`) partitions the document by top-level section and runs each one
  through `field_or_fallback`, so a `teams` block with one out-of-range field
  loses only that section — every other section loads, and the bad one falls back
  to `AppConfig::default()` for that section with a `[CFG]` warning rather than
  triggering the quarantine rename above. This is the reason a single corrupt
  section no longer costs the user their whole configuration.

The current config writer has a monotonic `revision` field and rejects stale
whole-document payloads. The `revision` guard itself **is** live: a stale
whole-document payload is rejected. Live `config-changed` publication is
**not present at this main checkout** — `config/io.rs::emit_config_changed`
is defined and re-exported but has **no call site**, so nothing emits the
event after a save, and no webview listener subscribes to it. The typed
`ConfigChanged` envelope exists in `events.rs` and in
`src/lib/types-generated/`, so a future live-push implementation has its
payload shape ready. Until then, a config write is adopted by the **next**
load, not pushed to a running GUI — which is why the `--profile` path below is
described as a next-load write. The cross-process sidecar lock and the
reserved JavaScript-safe terminal boundary likewise remain **not present at
this main checkout**.
`--profile` path is a direct next-load write because it exits before the Tauri
event path; it does not publish a live profile change to a running GUI.

  > **Surfaced on the Diagnostics page (#537, completing #379):**
  > `ConfigSummary` carries `config_quarantined` and
  > `config_quarantine_backup`, injected at the command boundary from
  > `ConfigQuarantine::observe` so `build_snapshot` stays drivable from a test
  > with a planted quarantine (the same shape as the #603 failed-install
  > marker). `Diagnostics.svelte` renders a dismissible amber **Settings were
  > reset** banner from *either* fact: the per-process flag alone would vanish
  > on the first restart — exactly when the user notices their settings are
  > gone — while the `.bak` on disk outlives the launch that produced it. The
  > backup never travels as a path (`quarantine_backup_field` reduces any
  > incoming value to its last component and drops a relative path, holding the
  > #409 rule at the snapshot boundary), and the banner's location copy names
  > the PresenceJam folder rather than an absolute path. Dismiss is
  > session-local and invokes nothing: unlike the disposable failed-install
  > record, the backup is the only copy of the settings the user lost, so no UI
  > action may delete it.

The **keychain tri-state** is the other half of 4.6's honesty pass (#560/#561):
`keychain::KeychainPresence` splits `Present` / `Absent` / `Unavailable(help)`,
where `NoEntry` is the *only* error that means "never configured" and every other
`keyring::Error` (Linux `PlatformFailure`/`NoStorageAccess`: no Secret Service
daemon, locked keyring, denied access) is a recoverable platform problem. It is
carried over IPC as `ClientSecretState` (`present`/`absent`/`unavailable`,
lowercase on the wire) stamped onto the config by `with_keychain_flags`, and the
boot gate mirrors its own probe back into the in-memory config so a later save
cannot return a stale state. An *unavailable* keychain maps to
`RefreshFailure::Transient` — the session is kept and retried, exactly like a
flaky network — while only `Absent` justifies sending the user to setup.

## Listening history store (opt-in, V6-11)

The local listening-history store is **off by default** (`history.enabled =
false`): the poll loop calls `listening_history::capture_poll_now_playing` from
`process_track`, but while disabled that helper resets its marker and returns
without touching disk. Existing entries remain readable and clearable while
capture is off.

- **File:** `<config dir>/listening-history.jsonl` (`%APPDATA%\PresenceJam\`
  on Windows, `$XDG_CONFIG_HOME/PresenceJam/` on Linux; the macOS path is
  dormant) — one `ListeningEntry` JSON object
  per line, oldest first. Unix mode `0600`, re-applied on every write.
- **Entry shape:** `started_at` (RFC 3339 UTC; derived as `now - progress_ms`
  at observation time), `title`, `artist`, optional `album`, `context`,
  `device`, `duration_ms`, `track_id`, `source`. Optional fields are omitted
  when absent.
- **Capture + dedupe:** one entry per new playing track, never on every poll.
  `polling/write.rs::process_track` feeds the track path; `handle_no_track`
  resets the per-session capture marker on a genuine stop. Repeated polls of
  the same track and pause→resume keep the same derived start instant and are
  skipped by the `CaptureState` dedupe window (60 s) plus a store-tail dedupe
  check; a different track or a replay after a stop records again. Paused
  tracks are not recorded until playback resumes. A history write failure is
  logged and never breaks the poll loop.
- **Bounds and compaction:** every write enforces `history.retention_days`
  (default 365; `0` disables time-based pruning; non-zero clamped to
  `7..=3650`) and `history.max_entries` (default 50 000; clamped to
  `100..=500000`), dropping the oldest entries. Compaction rewrites the file
  atomically (temp sidecar → fsync → rename → directory fsync); otherwise an
  append adds one line.
- **Corruption tolerance:** a missing file is an empty history; malformed or
  blank lines are skipped (count logged without line content) and repaired on
  the next compaction/append; loads never abort.
- **Commands:** `get_listening_history(limit?)` returns a snapshot (`entries`
  newest first, `total`, `enabled`); `clear_listening_history()` removes the
  file atomically; `export_listening_history(format)` returns a JSON array or
  RFC 4180 CSV string (`"json"`/`"csv"`, oldest first; invalid format is an
  error). All three are main-window guarded and offload file IO to the
  blocking pool. `history` is a `#[serde(default)]` section on `AppConfig`
  with a `HistoryPatch` on `ConfigPatch`; unknown keys under it are retained
  like every other section.
- **UI:** the Studio History page
  ([frontend.md](frontend.md#history-page-v6-08)) is the only reader. It also
  writes `history.enabled`, `retention_days` and `max_entries` back through the
  `ConfigPatch::history` path, so Settings carries no duplicate controls and the
  Rust clamp stays the single authority on the band.

## Startup Loading

On app launch, PresenceJam loads persisted config and tokens into `AppState`:

```mermaid
sequenceDiagram
    participant App as Tauri App
    participant Config as config module
    participant TokenIO as token_io.rs
    participant Keychain as keychain.rs
    participant State as AppState

    App->>App: app.manage(AppState::new())
    App->>Keychain: prime optional legacy Spotify client_secret cache
    Keychain-->>App: Ok(missing) | Ok(secret)
    App->>Config: load_config()
    Config-->>App: AppConfig | Err (first-launch path)
    App->>State: config.set(cfg)
    App->>TokenIO: read_tokens_at(app_config_dir)
    TokenIO-->>App: TokensFile { spotify_tokens, teams_tokens }
    App->>State: tokens.spotify = Some(st)
    App->>State: tokens.teams = Some(tt)
    Note over App: deep-link handler can now resolve callbacks
```

This means:
- **First launch:** no tokens on disk, onboarding prompts are shown.
- **Subsequent launches:** tokens atomically re-read by `token_io.rs`, OAuth-tokens
  never re-enter `tauri-plugin-store` (issue #65 closed that path).
- **After a Spotify mid-OAuth crash:** pending auth *state* is no longer persisted to disk at all — the user restarts the OAuth flow. Crash-safe: PKCE verifier (a 10-min bearer credential) is in AppState only.
- **Reconnect** clears tokens from both memory and the tokens.json file on disk, forcing re-auth.
- **Boot gate (issue #530, V6-07):** `commands::onboarding::is_onboarding_complete`
  is the routing decision behind `dashboard` vs `onboarding`, and it is
  **source-aware**. "Complete" means Teams is usable **and** the configured
  playback path can produce a track here — `System` needs an OS media session
  (Windows SMTC / Linux MPRIS) and no Spotify account at all, `Spotify` needs a
  usable account session, and `Auto` is satisfied by either (it consults the OS
  source first wherever one exists, so on macOS it degrades to requiring
  Spotify). A locally-expired
  access token is **not** a dead session: the gate spends the refresh token
  under the shared CAS guard, persists the result, and only reports re-auth for
  `invalid_grant` (or unavailable Spotify credentials). The Spotify leg is
  skipped entirely when the selected path does not need it, so a local-first
  install never spends a refresh token for a source it will not read. An
  incomplete verdict
  with the Spotify Client ID + keychain secret still stored routes to the
  **Reconnect** view rather than the setup wizard
  (`src/lib/utils/boot.ts::bootView`) — a returning user is never asked to
  re-enter credentials the app already holds. `complete_onboarding` uses the
  same predicates (`needs_spotify_session`, `playback_path_usable`,
  `finish_gate_error`), so "finish" and "complete" cannot disagree; a
  `This computer` choice on a platform without an OS source is rejected with the
  routable code `source_unavailable`, which sends the wizard back to step 1
  instead of to a sign-in that could not help.

## Reconnect Flow

When the user clicks "Reconnect" in Settings, the app clears auth state for
one provider and triggers re-authentication:

```mermaid
sequenceDiagram
    actor User
    participant UI as Settings.svelte
    participant Commands as commands/onboarding.rs
    participant TokenIO as token_io.rs
    participant State as AppState

    User->>UI: Click Spotify reconnect
    UI->>Commands: invoke("reconnect_spotify")
    Commands->>State: tokens.spotify = None (in-memory)
    Commands->>TokenIO: token_io::persist_tokens()
    TokenIO->>TokenIO: atomic rewrite tokens.json (spotify: null)
    Commands->>Commands: onboarding_cache.invalidate()
    Commands->>UI: emit("spotify-reconnect-required")
    UI->>User: Show re-auth wizard (uses start_spotify_reconnect,<br/>public-client PKCE — no keychain client_secret required)
```

### Commands

| Command | Action |
|---------|--------|
| `reconnect_spotify_session` | Clears the live Spotify session and re-arms the reconnect flow — **the command the UI actually calls** (one `invoke()` site, from the persist-warning banner). |
| `reconnect_spotify` | Clears Spotify tokens (in-memory + atomic rewrite of tokens.json), emits `spotify-reconnect-required` event. Still registered in `generate_handler!` but has **no `invoke()` call site** in `src/` or `tests/` — superseded by `reconnect_spotify_session`, so it is a registered-but-callerless escape hatch, not a live path. |
| `reconnect_teams` | Clears Teams tokens (in-memory + atomic rewrite of tokens.json), emits `teams-reconnect-required` with `{user_initiated: true}` — this is the only user-initiated emitter, so the frontend can suppress its "session expired" notice for a reconnect the user just asked for (#675) |


### The token-commit seam (#932)

Both Spotify commit paths — the manual-paste command and the deep-link callback
— route through **one** `commit_spotify_session`
(`src-tauri/src/commands/spotify_auth.rs:98`), mirroring the Teams policy: a
failed keychain write is a `match`, not a `?`. A locked keychain, a full disk or
a failed AES-key write leaves the **in-memory** session in `AppState`,
invalidates the onboarding cache, emits `spotify-auth-complete` and returns
`Ok` — the persistence gap surfaces separately on `spotify-auth-persist-warning`
(routed to `reconnect_spotify_session`), never as a sign-in failure the UI would
misreport. Two source guards in `commands/spotify_auth.rs` pin both call sites so
a per-path wrapper cannot reappear between the production call site and the seam.

The Teams client and the shared retry/expiry helpers live in
`src-tauri/src/http.rs` and are built **once**, not per call site.

## State Management

### Rust State — `AppState` (struct-of-states, v2.7.5 refactor PR #80)

`AppState` is composed of private sub-structs, each with its own lock
acquired only via a method. Field access is encapsulated; the inner mutex
/atomic is **never named at call sites**:

```rust
pub struct AppState {
    pub tokens: Tokens,                       // #80 step 2: spotify + teams RwLocks
    pub polling: Polling,                     // #80 step 2: is_syncing + handle + stop_tx
    pub pending: PendingAuths,                // #80 step 2: spotify + teams RwLocks
    pub config: Config,                       // #80 step 2: AppConfig RwLock
    pub onboarding_cache: OnboardingCache,    // #80 step 1: 30s cache sub-struct
    pub calendar: CalendarGate,               // #867: cached Outlook calendar gate
    pub launch_binding: OnceLock<LaunchBinding>, // #66: per-launch OAuth anti-hijack binding
    pub tray_available: AtomicBool,           // #819: whether setup_tray succeeded
    pub deep_link_seen: DeepLinkDedup,        // #799: single-flight OAuth callback gate
    pub session: SessionState,                // #758: write-decision clocks + latches
    pub caches: AppCaches,                    // #758: throttled devices/queue + UI mirrors
    pub locale: LocaleState,                  // #758 slice 3: installed locale
    // + recovery markers, the last published SyncStatus, the manual-status
    //   record and the secret-conflict flag (see state.rs for the full set)
}
```

Each sub-struct exposes only lock-acquisition methods (`tokens.spotify_mut()`,
`polling.try_claim()`, `pending.spotify_mut()`, `config.get_mut()`,
`onboarding_cache.lock()`). Note `config.set()` no longer exists — the write path
is `get_mut()`, mirroring `try_get_mut()`.
The lock-encapsulation pattern is what makes future work like "lock must not be
held across await" enforceable: a `lock_async` method could replace `lock` later
without rewriting every call site.

**Lock ordering / concurrency rules:**

- `is_syncing` is owned only by `commands/sync::start_syncing::try_claim()`. The
  polling `loop` reads it under `Ordering::Acquire` and exits on `false`. The
  panic guard + spawn-error `map_err` in `polling/state.rs` **reset** it so
  future claims never wedge. Adding a second CAS to `is_syncing` from anywhere
  else (PR #60 was exactly this) will brick first-run onboarding. The
  `test_app_state_sub_encapsulation_no_pub_inner_fields` regression guard
  asserts no future contributor re-exposes a sub-struct's inner mutex as `pub`.
- **Token-refresh concurrency (PR #43):** all token-refresh paths (Spotify
  proactive, Spotify 401-retry, Teams refresh) share a CAS guard: re-read
  under the write lock, only commit if `access_token` is unchanged from
  the pre-refresh snapshot, otherwise discard. Prevents the lost-update race.
- **`onboarding_cache.lock()` (PR #47):** `parking_lot::Mutex<(Instant, bool)>`
  with a 30 s TTL — `is_onboarding_complete` calls upstream APIs only on cache
  miss. Plus `invalidate()` from every token-mutating command (issue #70). Its
  boot-time refresh shares the CAS guard above (issue #530).

### Frontend state

- `lib/stores/app.ts` (classic Svelte stores): `currentView`, `appError`. Pattern: `writable<View>('dashboard')`. Not Svelte 5 runes.
- `lib/stores/config.ts`: `configStore` (full AppConfig), `saveConfig` (mirrors
  `commands/save_config`'s atomic-write semantics on the Rust side; the
  frontend does not call `localStorage`).
- `lib/stores/authFlow.svelte.ts`: per-provider `phase` (`'idle' | 'waiting'`
  `| 'error' | 'done'`) plus `error` message, updated from the 4 backend auth
  events by `setSpotifyPhase` / `setTeamsPhase` (refactored from 3 duplicated
  listener setups in PR #73 via `useAuthListeners`).
- `lib/types.ts` / `lib/types-generated/` — Rust-side TS mirrors, see *ts-rs
  generated types* in [frontend.md](frontend.md#directory-structure).
