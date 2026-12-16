# Changelog

All notable changes to PresenceJam are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

Every change merged after 6.0.0 lands here. At the next cut this section is
renamed to the released version and a fresh empty one is opened on top (see
`docs/RELEASING.md` §2).

## [6.0.0] - 2026-12-16

V6.0.0 is the **Studio** release and the local-first one. PresenceJam now reads
the operating system's media session — Windows SMTC or Linux MPRIS — so a basic
install needs no Spotify account, no Spotify Developer app and no client secret;
two-step onboarding picks **This computer** by default and connects Microsoft
Teams, which remains the required provider. Spotify is an optional enrichment
through a public-client PKCE flow with a loopback redirect (no secret for new
sessions; legacy confidential sessions keep refreshing with their stored
keychain secret). The front end is rebuilt on the dark-first Studio design
system with a matching light theme: Now, History, Stats (with a Wrapped recap),
Logs, Diagnostics, About, Reconnect, the update banner and a five-section
Settings shell. Local listening History, Stats and Wrapped are opt-in and stay
on the device. The OS media sources and Teams connection states are hardened,
macOS is dropped from the V6 release matrix (Windows and Linux only), and the
quality gates are calibrated (coverage floor, pinned advisory inventory and a
PR-time version-consistency gate).

### Added

- **Studio design system and UI kit (V6-02).** The V6 "Studio" contract lives in
  `DESIGN.md` and its tokens in `src/app.css`: a dark-first palette with a
  warm-neutral light theme, preserved semantic roles, the existing space/type
  scales, sharp controls and soft panels, and the `--z-*`/`--shadow-*` layers.
  Twenty-one reusable primitives land under `src/lib/ui/` — `Icon`,
  `Button`, `IconButton`, `Switch`, `SegmentedControl`, `Field`, `Select`,
  `Card`, `Badge`, `Banner`, `EmptyState`, `Sheet`, `Stepper`, `NavRail`,
  `SettingRow`, `RuleCard`, `Timeline`, `Stat`, `Toast`, `Tooltip` and
  `StatusPreview` — built on the shared Studio tokens, with the global
  focus-visible ring and disabled states on interactive controls, loading
  states on `Button`/`IconButton`, error states on
  `Banner`/`Field`/`Select`/`Stepper`, and `EmptyState` as the empty-state
  primitive, with inline monoline SVG icons and a focus-trapped `Sheet`. Pinned
  by `tests/design-tokens.test.ts` and
  `tests/ui-primitives.test.ts`, plus `tests/browser/heading-focus.spec.ts`.
- **Studio app shell with rail navigation (V6-03a).** `AppShell.svelte` replaces
  the old page chrome with a left `NavRail` and a top bar carrying the wordmark,
  a live sync-status badge (idle / syncing / on hold / paused / snoozed, with
  the gate reason on hover) and a theme toggle. Primary destinations are Now,
  History, Stats and Settings; Logs, Diagnostics and About sit at the rail foot.
  The shell adds the History view branch in `+page.svelte` (no separate route
  file; rebuilt on the local history store in V6-08), a `history-appended`
  event consumed by the Now page's Today feed so new plays refresh the feed,
  and one `gateReasonKey` mapping so raw backend gate tokens never reach the UI.
  Covered by `tests/app-shell.test.ts` and
  `tests/browser/app-shell.spec.ts`.
- **Quality gates: calibrated Rust coverage floor, pinned advisory inventory, PR-time version gate (V6-17).** `rust-coverage` now enforces an overall line floor of 72.7% (measured baseline 29,461/40,490 = 72.76% on `--lcov` at base dba0ccc, fresh runs 29,459-29,463/40,490 = 72.75-72.77%, rust 1.96.1 / cargo-llvm-cov 0.9.1) plus per-file floors set ~0.3–0.4pp below their measured baselines for `polling/iteration.rs` (36.0), `polling/clocks.rs` (95.9), `config/mod.rs` (96.6) and `token_io.rs` (78.7), with the lcov artifact retained. `dep-audit` now pins the accepted advisory inventory in `src-tauri/tests/fixtures/accepted-advisories.json`, guarded by `src-tauri/tests/advisory_inventory.rs` (count, packages and id+version pin, asserted against `SECURITY.md` and the `ci.yml` comment) and by `scripts/ci/check-advisory-inventory.py`, which compares the live `cargo audit --json` run and writes the generated step summary. The `version-consistency` job now runs `scripts/ci/check-version-consistency.sh` at PR time (all six version literals, newest AppStream release, CHANGELOG invariants, `cut.sh` anchors), with fixture suites for both gates in `release-tooling-checks`.
- **System media source hardening + the Now page's source chip (V6-15).**
  Both OS media-session sources now enumerate **every** session and pick the
  answer through one pure, cross-platform policy
  (`src-tauri/src/sources/selection.rs`): `Playing` beats `Paused`, then the
  most recent relevant activity wins, then the session that answered the
  previous poll, then the lexicographically smallest bus name/app id — a total
  order, so two identical polls can no longer disagree because the D-Bus/WinRT
  enumeration order changed. A paused-only desktop is now a real answer instead
  of "nothing playing". Linux adds a bounded MPRIS signal relay
  (`sources/mpris_events.rs`) that subscribes to `PropertiesChanged` / `Seeked`
  on `/org/mpris/MediaPlayer2` and feeds per-player recency into that policy on
  the same process-wide monotonic epoch as the source's observation clock;
  it degrades quietly (no bus, bus death, bounded retries reset after a live
  subscription, capped sender map) and never touches the poll loop's cadence.
  `get_source_health` gains two additive fields — `system.player_count` and
  `system.selected` — populated only when the probe actually enumerated, so the
  UI can never show "0 players" for "did not look"; `player_count` is the raw
  platform enumeration size (including SMTC sessions skipped from selection for
  lacking a stable app id), never the filtered candidate count. The Now page shows a
  truthful source chip (Spotify / This computer · Windows media session /
  This computer · MPRIS) with the health state, backend detail and session
  count in its tooltip and `aria-label`, distinguishing "No media session"
  (no registered players) from "No active media session" (players registered,
  none answerable) with matching count copy, in all eight locales.
- **Two-step, local-first onboarding (V6-07b).** The setup wizard is now two
  steps. Step 1 asks **where should we listen?** — **This computer** (the OS
  media session: Windows SMTC / Linux MPRIS) is the recommended, zero-click
  default and needs no Spotify account, with the optional **Spotify account**
  branch keeping the existing credential + PKCE sign-in unchanged. The step
  renders a bounded, truthful health line from `get_source_health` (ready / no
  player open / unsupported / bounded probe error) and refuses `This computer`
  where no OS source exists instead of failing later. Step 2 is the Teams
  device-code flow with a **Copy code** button (and a visible failure when the
  clipboard refuses) plus a read-only **Test my status** dry run that renders
  every `TestStatusCode` — `ok` (exact status quoted), `no_track`, `paused` (with
  or without a placeholder), `suppressed` (named local rule), `source_unavailable`,
  `teams_not_connected` and `error` — and states plainly that nothing is posted
  and nothing is saved. Copy and the step indicator are in all 8 locales.
- **Studio History page (V6-08).** `History.svelte` is rebuilt on the V6-11
  listening-history store: a local-day-grouped timeline of plays (title, artist,
  album/context/device, time, duration) with client-side search over
  title/artist/album, a 7/30-day range filter and a Spotify / this-computer
  source filter; summary cards for plays, distinct artists, summed listening
  time (honest about plays with no reported duration) and the busiest day; and a
  locally generated weekly recap (totals, top artists/tracks, hour-of-day
  listening clock) with an in-app "Save as PNG" export drawn on a `<canvas>`
  from the live theme tokens. The page owns capture and retention (record
  switch, `retention_days`, `max_entries` through `update_config`), clear with a
  two-step confirmation (`clear_listening_history`) and export
  (`export_listening_history` JSON/CSV), plus the opt-in, empty, error and
  capture-off states. Strings added in all eight locales at `Dict` parity.
- **Local Stats page and Wrapped recap (V6-12).** New **Stats** destination in
  the primary nav that aggregates the opt-in on-device listening history
  client-side (no new command, no network, no telemetry): 7 / 30 / 90 day and
  all-time ranges, plays, distinct artists/tracks, listening time that sums
  only the plays with a known track length and prints the coverage next to it,
  top artists and tracks (count desc, name asc tie-break), a 24-hour listening
  clock, the last 8 weeks, and a source split only when plays carry one. The
  disabled, empty, out-of-range and load-error states are explicit, and a
  history already on disk stays readable while capture is off. **Wrapped** is a
  keyboard-navigable modal recap of the selected range with a local **Save as
  PNG** (canvas, no dependency) and **Share text** action. Settings > Advanced
  adds a **Listening history** card with the capture toggle and retention
  field. New strings in all eight locales.
- **Teams auth failure classification and truthful session health (V6-14).**
  A Teams sign-in failure is now classified into a stable, language-neutral
  `TeamsFailureCode` (device-code flow disabled by tenant policy, admin consent
  required, Conditional Access/MFA, expired or declined code, network/throttle,
  expired/revoked refresh token, missing Teams scope, permission/licence) and
  the Settings card renders actionable localised copy from that code in all
  eight locales instead of a bare error string. Classification reads the
  signals a token response actually carries: the OAuth `error` code, its
  description, `suberror`, and the numeric `error_codes` array. Only the three
  known Conditional Access/MFA `AADSTS` numbers (50076, 50079, 50158) are
  matched, numerically and as corroborating signals when the text is generic;
  arbitrary `AADSTS` numbers are not interpreted, so a future Microsoft change
  cannot silently produce a wrong message. The classified code is carried on
  the typed refresh error so the recorded verdict reflects the full
  token-endpoint envelope, every Graph error return is recorded (with a `/me`
  404 awaiting the documented `/users/{oid}` fallback before recording), and
  a verified successful Graph read or write clears the recorded failure instead
  of leaving stale card guidance. After a successful reconnect the fresh
  health snapshot is re-applied and its stale guard cleared, so a later
  dead-session snapshot is honoured rather than ignored.
  The card now shows a truthful `TeamsSessionState` — a token Microsoft has
  rejected never renders as Connected — behind one reconnect action, plus a
  scope rationale section that names the four requested Graph scopes (Teams
  presence, basic calendar event properties for the meeting gate, and working
  hours for the import) without claiming it cannot read calendar data, and
  `get_teams_connection_health` exposes the same
  non-secret snapshot (presence flags, timestamps, granted and missing required
  scopes, last refresh outcome, last failure code) to Diagnostics as the
  additive `teams_health` field. No token value crosses the IPC boundary.
- **Optional public-client Spotify auth (V6-13a).** Spotify is now optional and
  uses authorization-code + PKCE as a public client: `start_spotify_auth` takes
  a client ID and redirect URI, never requires a client secret, and the token
  exchange/refresh send `client_id` + `code_verifier` with no Basic auth. The
  onboarding Spotify branch now asks for the Client ID only (the Client Secret
  field is gone; all eight locales updated) and sends no secret, and
  `mergeWizardConfig` preserves the stored keychain-derived secret flags
  instead of marking a fresh PKCE onboarding as `present`. The default redirect
  is the RFC 8252 loopback listener `http://127.0.0.1:8899/callback`
  (ephemeral port supported; one-shot bounded listener with a short
  per-connection I/O timeout so a silent local connection cannot stall the
  accept loop; `error=` redirects are terminal only with a matching pending
  `state`), with `presencejam://callback` retained as the fallback. The
  redirect allowlist also accepts the default-port-80 loopback shape that `Url`
  normalises. New
  `get_spotify_auth_status` exposes the stored auth method, the authorization
  instant, the derived six-month refresh-token expiry and a ~5.5-month warning
  code/guidance. Tokens record `auth_method` and `authorized_at`; a pre-V6-13
  `tokens.json` deserializes as a legacy confidential session and keeps
  refreshing with its stored keychain secret, so no existing user is logged out.
  Token-endpoint 403 / `QUOTA_EXCEEDED` now maps to actionable guidance instead
  of a raw HTTP status, and the local OS media-session source no longer needs a
  Spotify session (Teams-only installs poll normally). Exported ts-rs types
  (`SpotifyAuthMethod`, `SpotifyAuthStatus`) are consumed by the V6-13b
  onboarding/Settings UI.
- **Source health and read-only Test my status backend (V6-07 PR 1).** Adds
  `get_source_health` (platform OS media-session support with a bounded live
  SMTC/MPRIS probe, local-only Spotify configuration state, configured
  `playback.source`, and what `Auto` consults first) and `test_status` (a
  read-only dry run that reads the configured source, renders the exact Teams
  status via the formatter/profanity pipeline and reports whether Teams
  credentials are present). Neither command writes to Teams, mutates state or
  config, or calls playback controls; exported ts-rs types are ready for the
  onboarding UI in PR 2.
- **Opt-in local listening history (V6-11).** Adds `history.enabled` (default **off**),
  `history.retention_days` (default 365, clamped 7–3650; 0 disables time pruning) and
  `history.max_entries` (default 50,000, clamped 100–500,000), backed by a bounded
  append-only `listening-history.jsonl` store with 0600 permissions, atomic compaction,
  corruption tolerance and pause/resume dedupe. `get_listening_history`,
  `clear_listening_history` and `export_listening_history` (JSON/CSV) are registered
  commands; capture runs only when the user opts in.

### Changed

- **Copy, i18n and accessibility sweep (V6-10).** User-facing copy is rewritten in outcome language across all eight dictionaries: the onboarding Spotify/Teams/source steps, the Teams permission scope list (moved behind a disclosure), long helper hints (moved behind a More disclosure with a distinct context-specific accessible name for each summary), count strings pluralised through `tCount()` with `_one/_other/_few` keys, the `(▶)` glyph replaced with the localised Resume sync control name, and implementation jargon removed (glossary notes added at the top of `en.ts`). Accessibility: secondary/icon/switch/segmented, outline-button, select-hover and theme-card control boundaries now clear 3:1 contrast via the new `--border-input-hover` token and `--border-input`-painted control edges; the History search gets a single visible 2px `--accent-text` focus ring (the inner input suppresses its own outline); every view renders one `<main>` landmark and one `<h1>` with no skipped heading levels (Onboarding headings corrected; the Teams card failure heading is h3 beneath its h2); Field hints in History, Status format and Rules-card Selects are wired through `aria-describedby`; `.btn-link` meets the 24px target floor; the onboarding redirect-URI code chip gets a contrasting base fill and boundary; placeholders use `--fg-subtle`; the Settings dirty-banner `role="status"` wraps only its text; the playback-toast dismiss uses `IconButton` and design tokens; `Sheet` marks the background `inert` while open and restores it and focus on close; and the 32/36px vs 44px target-size exception is documented in `DESIGN.md`. Tests: `tests/form-control-contrast.test.ts` covers all control boundaries (including outline button, select hover, theme card and checked switch) in both themes; new `tests/browser/a11y.spec.ts` (landmarks, heading outline, accessible names, single History search ring, computed boundary contrast, Rules-card Select hint `aria-describedby`, Sheet background `inert` + focus return, live `lang` switch, 600px clipping); locale overflow sweeps extended to `de/fr/pl/pt` and 600×700; i18n plural and `t()`-misuse scanner tests added. Known limitations kept and documented: raw Rust error strings remain untranslated inline, and inline unit strings (`{seconds}s`, `{minutes} min`) are unchanged.
- **Studio secondary views (V6-09).** Logs, Diagnostics, About, Reconnect and the update banner are rebuilt on the V6 Studio tokens and UI kit. Logs gains a search field with a live match count and a bounded `Showing x of y` tail, level filtering, copy-visible/copy-redacted-snapshot/clear/refresh actions, and explicit loading/error/empty states. Diagnostics groups Connections, Configuration, Sync and Logs with a copy action per group plus copy-all and save, a sticky refresh header, and specific wording for what is included, redacted and never included. About keeps one build-version source, renders real repository/release/licence links, and drops the duplicate stat card. Reconnect uses one state badge per provider with manage/reconnect actions and a confirmed destructive disconnect, keeping the corrupt-key reset flow. The update banner shows the running/candidate version pair, channel and release notes without changing updater behaviour. New copy is translated across all eight dictionaries; browser specs cover 600/760/1200 geometry.
- **The setup wizard no longer owns the finishing-touches settings (V6-07b).**
  The third step is gone: the status template, poll interval and
  launch-at-login live in Settings alone, so `mergeWizardConfig` now writes only
  the chosen playback source — plus the Spotify client id *only* when the
  Spotify branch was used, preserving the stored keychain-derived secret flags
  untouched (public-client PKCE stores no secret), so a `This computer`
  install cannot overwrite an app the user already registered. The completion
  gate and `complete_onboarding` are source-aware: `This computer` needs Teams
  and no Spotify session at all, `Auto` needs Spotify only where no OS media
  session exists (macOS), and a `This computer` choice on such a platform is
  refused with the routable `source_unavailable` code that returns the user to
  step 1 instead of a sign-in that could not help. A boot gate and a finish gate
  that disagree would bounce a Teams-only install straight back into the wizard,
  so a test walks every (source, platform, session) combination and asserts they
  agree.
- **macOS removed from the V6 release matrix (V6-16).** V6 ships **Windows and Linux
  only**: `release.yml` no longer builds a `macos-latest` leg or publishes a
  `.dmg`/`.app.tar.gz`, `latest.json` drops the `darwin-aarch64` key, the
  Homebrew tap job and cask template are gone, the `packaging/launchd` unit is
  retired, and `ci.yml`'s cross-platform job keeps only its Windows `cargo
  check` leg. A usable macOS build needs paid Apple Developer signing and
  notarisation, which is out of scope (#90). The `cfg`-gated macOS Rust modules
  (`menu.rs`, `macos_deeplink.rs`, the dock badge) stay dormant: they cost
  Windows/Linux nothing and keep the tree compilable if macOS is ever
  reinstated, but macOS is unsupported and receives no builds or updates.
- **Studio Settings Rules, Appearance and Advanced (V6-06).** Rules are rebuilt as compact RuleCard summaries with a focus-trapped editor Sheet for quiet hours and track rules (preserving every field, working-hours import, rule tester, undoable removal and validation), Appearance keeps the theme/density/language controls and follow-system language in Studio rows, and Advanced groups Polling, Notifications, Logging, Backup, Shortcuts and Updates with Logs/Diagnostics links and a confirmed Restore defaults action.
- **Studio Settings shell + Connections/Presence (V6-05).** Settings is now a keyboard-accessible five-section shell (Connections, Presence, Rules, Appearance, Advanced) with one active panel, preserved unsaved drafts across section switches, and the existing Save/Save-and-leave/Discard/Stay/Revert semantics. Connections rebuilds Teams (required) and Spotify (optional) as Studio cards with live connection state, scope warnings and reconnect/manage flows. Presence rebuilds the status-format editor around an exact, live Teams status preview, one-line presence switches, presence profiles, and Windows-only presentation/idle rows disabled with a visible reason off Windows.
- **Migrated the frontend toolchain to SvelteKit 3 / Vite 8 / TypeScript 6 (V6-01, #1204).**
  `@sveltejs/kit` 3.5, `@sveltejs/adapter-static` 4.0, `@sveltejs/vite-plugin-svelte` 7.3,
  Vite 8.4, TypeScript 6.0, `svelte-check` 4.8 and the `@opentelemetry/api` peer. SvelteKit 3
  removes `svelte.config.js` (adapter config now lives in `vite.config.js`) and the `$lib`
  alias (imports now use the `#lib/*` package subpath). Tauri JS packages stay pinned to the
  locked Rust crate versions so `npm run tauri build` still succeeds.
- **Studio window defaults, geometry persistence and tray “Open Now” (V6-03b).** The main
  window opens at 760×860 (minimum 600×700), remembers size and position in
  `window-state.json` (atomic 0600 write, off-monitor positions discarded), and starts
  hidden until saved geometry is applied. Windows and Linux drop the native
  File/Edit/View/Help menu bar; the tray gains **Open Now** and the app menu is
  macOS-only.
- **Studio Now page (V6-04).** The Now view is rebuilt inside the Studio shell: exact
  Teams status hero with state, last-updated/expiry meta and a Why? trace; now-playing
  card with album art, progress/seek and volume capability gates; quick actions (snooze
  presets, manual-status sheet, profile switcher); a three-item today feed; and a
  connection/health strip — with loading, paused, gated and error states and copy in all
  8 locales.

### Fixed

- **The Now page no longer demands Spotify from a local-first install.** The
  Now-page setup gate is source-aware: Teams is always required, but Spotify is
  required only when `playback.source` is `spotify`; `system` and `auto` render
  the Now page without a Spotify session or client id. The connection strip
  shows a disconnected Spotify as a neutral *Optional* badge when the source
  does not need it, instead of a red *Not connected* failure; a configured
  Spotify client id under `auto` (which falls back to Spotify when no OS media
  session is playing) shows a warning *Not connected* for the degraded fallback.
  **Continue setup** still routes to Reconnect when a Spotify client id is
  stored and to onboarding otherwise. Regression tests in `tests/now-page.test.ts`
  cover the `system`, `auto` (configured and unconfigured), `spotify` and
  Teams-disconnected combinations.
- **An all-day quiet-hours window now covers 23:59 (#1260).** `quiet_entry_contains`
  clamped `end_minutes` to 1439 as well as the clock and start minutes, so the
  documented end-of-day bound `1440` lost its last minute and a `00:00–00:00`
  all-day window was inactive at 23:59. The start and clock stay clamped to
  `0..=1439`, `end_minutes` keeps `0..=1440`, and a regression test pins the
  last minute of the day through both the quiet-hours gate and the pause-polling
  path.

### Documentation

- **V6 feature rows verified and headless smoke recorded (V6-18).** The
  `docs/STATE-OF-FEATURES.md` V6 rows were checked against the merged code and
  test suites, rows that depended on a live OS keychain, Windows host or live
  tenant were explicitly marked as not exercised on the headless Linux host
  (#1234), and the `V6 smoke record` section captures the test counts, CLI
  smoke results and browser specs actually run at `23115b0`.
- **`SECURITY.md` no longer says the removed `RustSec/audit-check` action
  "stays".** #1228 deleted that reporting leg from `dep-audit`; the sentence
  describing it as live survived the merge. It now records the removal, why
  (node20 pin plus no Checks API permission), and that the gating step mirrors
  its output into the job summary.

## [5.1.0] - 2026-12-10


Security and operator-facing fixes: every cargo-audit advisory is now cleared,
two npm advisories are closed, the deprecated node20 audit action is gone, and
`--serve` has a supported first-boot token path. Before this release the
accepted-risk list omitted three of the nine advisories it reports, `dep-audit`'s reporting
leg could not publish its result, and the bearer token could only be read by
hand from the OS keychain. The new CLI flag adds a capability users did not
have, so this is a minor release rather than a patch.

### Security

- **Clear the two cargo-audit vulnerabilities that turned `dep-audit` red.** `cargo audit` reported `RUSTSEC-2026-0594` (`cookie` 0.18.1 — private-cookie nonces can repeat in a process that forks) and `RUSTSEC-2026-0592` (`url` 2.5.8 — stack overflow in `Url::origin()` on nested `blob:` URLs). Both have a fix published but no released advisory range, so the gating cargo leg failed on every PR regardless of what that PR touched — which is why five Dependabot PRs (#1214, #1215, #1217, #1218, #1219) all show a red `Dependency audit` while every other job is green. `cookie` moves to 0.18.3 and `url` to 2.5.9, which clears both; the lockfile diff is those two crates plus `form_urlencoded`, their only transitive change.

  Neither is reachable here. `cookie` arrives through Tauri's HTTP stack for the `presencejam://` deep-link callback and the localhost `--serve` API, and the process does not `fork()` after the webview starts on any supported platform; `url`'s overflow needs a deeply nested `blob:` URL, and nothing in the app accepts one from outside. Three further advisories landed on 2026-12-06 against `serde_json` 1.0.154 (`RUSTSEC-2026-0649/0650/0659`), which is why this PR also moves that crate to 1.0.157; all three are fixed in that release. The same pass clears five yanked/unsound warnings — `serde`, `serde_core` and `serde_derive` 1.0.229 → 1.0.230, `pin-project-lite` 0.2.17 → 0.2.19 and `rustix` 1.1.4 → 1.1.6 — taking the `cargo audit` result from 5 vulnerabilities / 16 allowed warnings to 0 vulnerabilities / 11 allowed warnings. The resolution also re-points one `cssparser-macros` edge from `syn 3.0.2` to `syn 2.0.117` and three `windows-sys` edges from 0.52 to 0.59; `cargo test --all-targets`, clippy, fmt, `npm run check` and the Vitest suite were all re-run on that exact lockfile. `SECURITY.md` now resolves the three entries #1226 found missing: `rustix` and `pin-project-lite` are fixed, and `chrono` is accepted with a direct-dependency reachability statement.

### Under the bonnet

- **Removed the node20 `RustSec/audit-check` step from `dep-audit` (#1228).** The
  action's latest release still declares `runs: using: node20`, so every run
  carried a deprecation annotation; under this job's `contents: read` permission
  it also could not publish its check, and its `stats.critical > 0` threshold is
  exactly what let three real vulnerabilities ship with a green job in 2026-11.
  The explicit `cargo audit` gating step stays and now pipes its full output to
  `$GITHUB_STEP_SUMMARY`, so accepted advisories are readable from the run page
  rather than buried in the log. A stub-cargo mutation check confirms the step
  still exits 1 when the audit fails and 0 when it passes.

### Documentation


- **Batched P2 documentation defects from the v5 grounding audit (#1171).** The
  Linux deep-link `.desktop` path was wrong in five files. `tauri-plugin-deep-link`
  names the file from the running binary's own filename, not the product name and
  not the scheme — so it is `presence-jam-handler.desktop`, written into Tauri's
  `data_dir()`, which on Linux is plain `~/.local/share` with no bundle-id
  subfolder. `SETUP.md` and `TROUBLESHOOTING.md` told the reader the app never
  creates that file, which is false and left a stale launcher behind on uninstall.
  Also corrected: the main-window guard count (13 → the actual 19 guarded
  commands, 18 in `commands/*.rs` plus `stage_deferred_update` in `updater_bg.rs`);
  the detached capability set (it never granted `opener`, and carries four
  notification grants, not one); the `RuleDecision` shape, which has had a fourth
  field, `preferred_presence`, since #866, plus its "the two presence fields can
  never both be `Some`" invariant; the config-integrity layer count (three →
  four — `config_from_sections`/`field_or_fallback` is the #926 fourth); the
  `commands/` family count in the system diagram (nine → thirteen); the glossary's
  CLI-flag count (five → nine); the tray rebuild dedup key (six → the actual nine
  inputs, adding `devices_bucket`, `queue_bucket` and `active_profile_key`); and
  the two stale `(vX)` section labels. The keychain slot names are now literal in
  `frontend.md` so they are greppable.
- **`link-audit.py`'s docstring now states its real scope.** It claimed to audit
  "every" relative link and "every anchor a browser can reach". Both were false:
  `LINK` matches only the inline markdown-link form, so the 48 reference-style
  definitions in `CHANGELOG.md` are never resolved, and `EXPLICIT_ANCHOR` requires
  a literal `<a`, so `<h2 id="…">` anchors are reported dead. No behaviour change —
  the docstring now says what the script does and does not cover.
- **The `profile` → `oid` auth claim is now cited rather than asserted.** The
  grounding audit marked it `EXTERNAL-UNVERIFIED` because the repo's own comment
  was the only source. Microsoft's access-token claims reference states it
  directly, so the page now quotes it with a link. Conversely, the borrowed
  app-registration's ownership and how the consent entry is *displayed* in the
  Entra portal are now marked as project assertions — the id is byte-exact and
  test-pinned, but the repository maintains no copy of the registration record and
  cannot verify either claim.


### Features


- **`--serve-token-file <path>` gives `--serve` a supported first-boot token path (#1230).** The `--serve` bearer token used to be retrievable only by reading the OS keychain with platform tools, a workflow the docs explicitly called unsupported and whose two documented commands were both wrong. The new flag reads (or creates) the keychain entry itself and writes it to an operator-chosen file: created `0600` on POSIX, one token plus a newline, `create_new(true)` so an existing file is never clobbered. Only the path is in `argv`; the value is never an argument and never logged. `docs/API.md` and `docs/HEADLESS.md` now lead with this path instead of the ⚠ gap, and the corrected keychain attributes are retained as an unsupported fallback. Tested by `serve_token_file_is_private_and_never_overwritten` plus the CLI parse table; this host has no Secret Service, so the keychain read itself was not exercised here.
- **`--serve`'s `/snooze` and `/profile` routes now do what they say.** Both
  previously validated their input, logged it, and returned `204` without
  changing anything — a documented trap, because an external scheduler saw
  success and concluded the snooze or profile switch had happened. They now
  publish a new in-memory `AppConfig` through the config write guard (via
  `clamped_config`, so the published snapshot is always inside the bounds a
  reader would enforce) and emit `config-changed`, which is what the poller's
  `snooze_gate` and `effective_config` read on the next iteration. The pause or
  switch is therefore immediate for the poller. The webview does not listen for
  `config-changed`, so an open Dashboard refreshes on its next mount rather than
  live — these routes are the event's first callers, not a push notification.

  The persistence contract is unchanged and now stated precisely: **no route
  writes `config.json`.** The tray's snooze and profile picker persist; these
  routes do not write on their own, so a restart returns to the pre-call on-disk
  state.

  One honest caveat, found in review: the value lives in the same in-memory
  `AppConfig` other writers clone before saving, so it can reach disk indirectly.
  In `--serve` mode the reachable path is `clear_snooze_if_expired`
  (`polling/gate.rs`), which saves the whole document when a snooze lapses —
  carrying a runtime-set `active_profile` with it. So `/profile` survives a
  restart *if* a snooze expires afterwards; `/snooze` does not, because that sweep
  clears the very field. `docs/API.md` carries the per-scenario matrix and a test
  pins the behaviour so it cannot change silently. Full isolation (runtime
  overrides in a layer a whole-config save cannot see) is a separate change.

  A previously valid call now takes effect, which is a behaviour change an
  existing scheduler may notice.

  `/profile` also gained real validation: an id that names no configured profile
  is now `404 unknown profile: <id>` instead of a silent success, `base` / `none`
  clear to the base configuration, and the id is matched against the config's own
  clamped profile list under the same guard that publishes the change — so a
  profile deleted mid-request cannot be selected. A request arriving before any
  config is loaded is `409 no config loaded` rather than a panic.

  The decision logic moved into two pure helpers (`snooze_deadline_from_query`,
  `active_profile_from_query`), which is what makes the bounds, the 400/404/409
  mapping and the length/character rules unit-testable without a live server. A
  source guard asserts `serve.rs` never calls `save_config`, `store_snooze` or
  `store_active_profile`, so the runtime-only contract cannot regress silently.

### Testing


- **The `glib` accepted risk now expires by test, not by memory (#1197).**
  `SECURITY.md` accepts `glib` 0.18.5 (RUSTSEC-2024-0429) as unfixable on
  Tauri 2.x and said to re-evaluate "when Tauri 3 lands" — an instruction in
  prose, which nothing enforces. `cargo update -p glib --precise 0.22.10` fails
  (`gtk v0.18.2` requires `glib "^0.18"`), and Tauri 3.0.0-alpha.6 still takes
  `gtk = "^0.18"`, so the migration genuinely has not arrived. The new
  `src-tauri/tests/accepted_risk_currency.rs` reads `Cargo.lock` and fails the
  moment `glib` resolves at or above 0.20.0 — or vanishes from the tree — so the
  exception cannot outlive the condition that justified it. The advisory's
  practical reach is also narrowed in `SECURITY.md`: the unsound type's only
  entry point is `Variant::array_iter_str`, which has zero call sites anywhere
  in the dependency graph outside `glib` itself.

### Fixed

- **Post-merge review follow-ups (#1171, #1197, #1201).** Adversarial review of
  the three merged PRs found six defects that shipped:

  - `polling.md` still said the rule-presence arm is "inert unless
    `availability_sync` is on". Since #866 a rule carrying a
    `preferred_presence` pair arms *before* the `availability_sync_enabled`
    check, so that sentence described pre-5.0 behaviour.
  - The CLI has **ten** documented flags, not nine: nine `_FLAG` consts in
    `cli.rs` plus `MINIMIZED_FLAG` in `app.rs`. `README.md`, `USAGE.md` (which
    also still said "seven plus `--help`") and the `AGENTS.md` glossary — whose
    list omitted `--help` — now agree.
  - `SECURITY.md`'s gtk-rs counts were both wrong. Counted from `Cargo.lock`:
    **eight** crates depend on `gtk` directly, **twelve** on `glib` — not twelve
    and twenty-six. `rfd` is `gtk-sys`-only and appears in neither list.
  - `serve.rs`'s module doc still promised that `config-changed` makes "a
    mounted dashboard repaint", which no frontend listener supports.

  Three of the four test-quality defects were also real and are now closed:

  - **The route handlers had zero coverage.** Replacing `handle_snooze` or
    `handle_profile` wholesale with the pre-fix inert body left all 26 serve
    tests green — every mutation test drove the helpers directly.
    `handlers_delegate_to_the_mutation_helpers` now brace-matches each handler
    and requires it to call its helper and handle the error.
  - **`runtime_routes_never_persist_config` was substring-evadable.** A real
    disk write via `save_config_persisted` slipped past it, as did
    `save_config (&cfg)` with a space. It now strips comments, matches on writer
    names rather than call syntax, and covers all four config writers.
  - **`clear_snooze_if_expired` could be gutted silently.** Its four marker
    assertions were all substring tests, so an early `return` at the top left
    the whole suite green. The test now pins the guard acquisition as the first
    statement.

  All three are mutation-proven: each defect is reintroduced and the specific
  test goes red.

### Known gaps

- **Advisory inventory is still guarded by prose.** #1233 tracks a test that
  pins the `cargo audit` advisory set so `SECURITY.md` and the `dep-audit`
  comment cannot drift again. The current tree is clean (0 vulnerabilities,
  11 allowed warnings), but a new advisory can make that sentence stale.
- **The keychain read in `--serve-token-file` was not executed here.** #1234
  tracks validation on macOS and a Linux host with Secret Service; the file
  writer, CLI contract and flag-shaped-path guards are unit-tested, and the
  CHANGELOG entry for the feature states the gap.

## [5.0.1] - 2026-10-31

Dependency refresh. No application behaviour changed.

### Changed

- **Rust / Tauri:** the grouped cargo minor-and-patch set (9 updates), including
  `tauri-plugin-notification` 2.5 → 2.7, `tauri-plugin-updater` 2.13 → 2.14,
  `tauri-plugin-dialog` 2.8.3, `tauri-plugin-opener` 2.7.2 and a
  `tauri-build` patch. `tauri-plugin-deep-link` is pinned at **2.6.3**, not the
  2.6.2 the group asked for: 2.6.2 builds an `ini::ParseOption` literal without
  the two fields `rust-ini` 0.21.3 added, so it does not compile (see #1189).
- **Frontend:** the grouped npm minor-and-patch set (10 updates) — Vite 6.4.5,
  Vitest 4.1.12, Playwright 1.64.1, `svelte-check` 4.7.7, `@tauri-apps/cli`
  2.12.4 and the matching JS plugins.
- **CI:** `Swatinem/rust-cache` 2.9.2 → 2.9.3 and a `taiki-e/install-action`
  pin refresh.

### Fixed

- **`/snooze` and `/profile` are now genuinely runtime-only (#1205).** They were
  documented as runtime-only, and the routes themselves never saved — but they
  published their change into the *shared* `AppConfig`, so any other writer that
  cloned the live config and saved the whole document carried the value to disk.
  The reachable case in `--serve` mode is the snooze-expiry sweep
  (`polling::gate::clear_snooze_if_expired`): a `POST /profile` followed by a
  lapsed snooze persisted the runtime profile, so it survived the restart it was
  documented not to survive.

  The overrides now live in a separate `RuntimeOverrides` layer beside the
  document instead of inside it. The routes write there; the sync loop reads
  through `AppState::snapshot_effective()`, the only place they are applied. Every
  writer takes the raw `config.get_mut()` guard, so none can see an override.
  This is structural rather than a convention to remember, and it also fixes a
  bug the old shape could not express: `id=base` must outrank a profile named in
  `config.json`, which needs an explicit pin rather than an `Option<String>` in
  the document.

  Behaviour change for callers: none observable, except that a runtime profile no
  longer leaks into `config.json`. `docs/API.md`'s restart matrix now says No for
  every sequence.

### Security

- `@vitest/mocker` is now 4.1.12, the release that fixes GHSA-qxg6-89mg-rqv8
  (code injection via unauthenticated manual mock registration) and
  GHSA-xp26-3454-mjgp (Windows path traversal). Test-only, but real.
- Still open upstream with no published fix: `@sveltejs/kit` (two low advisories,
  fixed only in the unreleased 3.x line), `source-map-js` (high, no patched
  version exists) and `glib` (fixed only in 0.20+, which needs a gtk-rs 0.20
  stack rather than the 0.18 line Tauri 2.12 pins). These are unchanged by this
  release and are not fixable by a bump.

## [5.0.0] - 2026-10-11

PresenceJam now knows more about whether you are busy than you do.

That is the whole release, really. In 4.7 the app watched Spotify and wrote a
status. In 5.0 it watches a calendar, a meeting, a full-screen slide deck, your
idle timer, a profile you switched from the tray, and a rule set you can
interrogate after the fact — and it can tell you which of those fired, and
why.

| | |
| --- | --- |
| **Profiles** | Named overlays of every rule, gate and format setting. Switch from the tray, a hotkey, or `presencejam --profile <id>`. |
| **Rules that explain themselves** | Match on album, show, device, playlist or duration; act with suppress / replace / snooze / profile / presence; then ask *why did this not fire?* and get a per-rule reason chain. |
| **A calendar that can veto** | Outlook busy blocks the write, and the un-gate lands within one poll of the meeting ending instead of whenever the cadence next elapses. Working hours import straight into quiet-hours rules, previewed before anything is written. |
| **Headless** | `--daemon` runs the same poller with no window and no tray, supervised, with packaging units for systemd, launchd and Task Scheduler. |
| **An Activity feed** | Every presence decision is recorded, shown on the Dashboard, and pasteable into a diagnostics snapshot. |
| **Polish plurals** | `few` and `many` render as themselves, not as `other`. |

**What it cost to build**

`lib.rs` was 4,900 lines. It is now four modules and a 34-line registry.
`poll_once.rs` was 11,988 lines. It is now ten files sharing one `PollState`.
`config.rs` was 8,313. It is now seven slices behind a re-export header that
kept every `crate::config::X` path stable, so nothing downstream had to move.

You will not notice any of that. It is the reason the things above were
possible without a rewrite, and it is why the next four of these releases will
be boring in the way this one was not.

**One thing 5.0.0 does not yet have**

A localhost control API. `--serve` exists and is documented in
[`docs/API.md`](./docs/API.md), but two of its four mutating routes accept a
request, validate it, and change nothing, and the bearer token that guards all
four has no supported way to be read back. Rather than headline a control
surface that cannot be driven, `--serve` is documented as a preview in 5.0.0
and lands properly in 5.1.

**Why these notes are so long**

Because they are the record, not the pitch. One hundred and thirty-five
entries and one hundred and forty-six issues sit between 4.7.0 and here, kept
verbatim with their issue numbers so that anyone can go and argue with any of
them. Read the table above, skim `Added`, and leave the rest alone until
something breaks — at which point search for it.

**One honest footnote**

5.0.0 was cut once already, on 6 October. The section was written, the six
version literals were bumped, and no tag was ever pushed — so the notes were
folded back into `Unreleased` and 5.0.0 sat there looking shipped for five
days. The version numbers are unchanged; this section is what was missing.

### Added

- **Five more UI locales with follow-system language (#984).** The webview ships Spanish, Italian, Polish, Brazilian Portuguese (`pt`, with the regional tag `pt-BR` resolving to it longest-tag-first) and Dutch alongside en/de/fr — the shared `Dict` type keeps all eight at key parity, and the Rust tray/menu tables carry the same eight so native surfaces render the same language. First-run detection prefix-matches every supported code (so `es-ES` no longer falls back to English), and a Settings "Follow the system language" toggle re-resolves from the OS language on every boot and on change. `en` stays the documented fallback for unknown tags. Provenance: the five new locales are model-written with human review pending (see CONTRIBUTING) — usable, but no native-speaker read yet.
- **OS presentation-state gate (#872).** `SHQueryUserNotificationState` is now folded into the existing presence gate through a new `PresentationState` enum behind a swappable trait in `src-tauri/src/platform/focus.rs`. A new opt-in `teams.gate_when_presenting` toggle pauses the Teams status write while a full-screen app, slide deck or Windows Focus Assist Quiet Time is on; the toggle defaults to OFF and is a no-op on Linux/macOS (where the probe answers `Unknown`). The new reason sits at the lowest precedence of the presence-class reasons so it can never outrank `busy` or `in a call`.
- **Desktop-idle gate (#873).** A second probe in `src-tauri/src/platform/idle.rs::seconds_since_last_input()` reports seconds since the last keyboard/mouse event — `GetLastInputInfo` on Windows, `None` on Linux/macOS — and feeds a new `teams.idle_away_after_seconds` threshold (0 = off, clamped to 60..=3600 by `clamp_teams`). The first iteration after the gate clears forces exactly one status write via a `force_resume_write` clock that overrides the #384 byte-identical dedup; a Dashboard chip and a Settings card expose both new opt-ins in en/de/fr.
- **A user-opt-in `setUserPreferredPresence` integration (#866).** The Teams config now carries `teams.preferred_presence { enabled, availability, activity, expiry_minutes }`. When the user opts in and `respect_manual_status` is OFF, a matching rule that does not name its own presence pair (or a freshly-armed snooze) drives Graph `setUserPreferredPresence` with the configured Busy/DND/BeRightBack/Away pair; the resulting session is cleared at the configured expiry, at the next snooze-end, and on `RunEvent::Exit`. National-cloud note: `setUserPreferredPresence` is a commercial-Graph surface that sovereign clouds have historically rejected; the call goes through the same `/users/{oid}` fallback the other Graph POSTs use.
- **A user-composed manual Teams status with an expiry (#870).** A Dashboard composer + tray "Recent statuses" submenu + `--set-status <message>` / `--clear-status` CLI flags let the user post a one-off Teams status (bounded to `MAX_RULE_STATUS_CHARS`, profanity-filtered, with an `expiry_minutes` clamped to 5..=720). The status expires locally and on Teams at the same instant, the Dashboard chip shows the active window, and the tray "Clear manual status" entry only appears while one is armed. The recent-statuses ring is capped at 5 entries and dedupes on identical messages.
- **Volume, seek, and the documented playback capability flags (#871).** `TrackInfo` now carries the active device's `volume_percent`, `supports_volume`, and `actions` fields (the latter as a typed `DeviceActions` struct mirroring Spotify's documented `device.actions` object). New `player_set_volume` and `player_seek` helpers join the existing `player_*` family; the Dashboard renders a volume slider and a click-to-seek progress bar; the tray gains a Volume submenu (0/25/50/75/100) and a Seek submenu (+/- 30 s) — both disabled when the active device refuses the capability, and the existing shuffle/repeat/previous/next items get the same disable treatment. The capability gate is the same on the Rust side (`commands/playback::set_volume` / `seek`) and on the tray rebuild, so a stale-capabilities click never reaches Graph.
- **Bounded status-decision history with a Dashboard "Activity" card (#877).** A new `history` module records every presence-updated, presence-gated, snooze-start, snooze-end, preferred-presence-armed, and preferred-presence-cleared decision into a `VecDeque<PresenceHistoryEntry>` ring capped at 200. The Dashboard's "Activity" card renders the newest 20 entries; the Diagnostics snapshot surfaces the same ring as `redact_sensitive`-passed lines (so a credential-shaped `note` cannot reach a public paste); an opt-in JSONL mirror lands in the same `app_log_dir()` folder the `tauri-plugin-log` already targets, gated by `logging.presence_history` (OFF so a noisy rule set cannot grow the log without bound).
- **Outlook calendar pre-gate with a same-poll un-gate (#867).** A new `calendar` module owns a cached, 5-minute-throttled `GET /me/calendarView` read with `Prefer: outlook.timezone` and the documented `$select` projection. A busy event (and an optional `pre_meeting_suppress_minutes` window ahead of it, capped at 60 minutes by the same clamp the other Teams fields share) suppresses the status write the same way the existing presence-gate does, with a fresh `GATE_REASON_CALENDAR` reason so the Dashboard chip and snapshot label it precisely. `gate_recheck_due` now also fires when the cached calendar's next boundary passes, so the un-gate lands within one poll of the meeting end rather than waiting up to `AVAILABILITY_REARM_SECONDS` for the cadence to elapse. The tray snooze submenu adds an "Until this meeting ends" entry, shown only while a busy meeting is in progress; clicking it writes the meeting's end as the deadline, with a graceful fall-back to "until tomorrow" when no meeting is active. `Calendars.ReadBasic` is added to the device-code scope list — it forces one Teams re-consent, every failure path is fail-open (a tenant that refuses the scope reproduces today's behaviour exactly), and the Settings copy says so.
- **Outlook working-hours import for quiet-hours rules (#876).** The Settings quiet-hours card gains an "Import Outlook working hours" button that calls the new `import_working_hours` IPC command. Rust reads Graph `mailboxSettings/workingHours` (with `MailboxSettings.Read` — one Teams re-consent, gated on the JWT `scp` claim), parses the `startTime` / `endTime` / `daysOfWeek` / `timeZone.offset` payload, and inverts each working day into a `QuietHoursEntry` so a Mon–Fri 09:00–17:00 schedule yields exactly five wrap-around entries (17:00–09:00 on each weekday) plus two full-day entries (Sat/Sun). The result is **previewed**, not persisted — the Settings card shows the proposed rules with a "Replace existing" toggle, and only `update_config` (the same read-merge-write lock every other edit uses) writes them to disk. A tenant that refuses the scope, a session that has not yet re-consented, or an Outlook user who has cleared the Work hours tab each produce a non-preview variant with the user-visible reconnect/try-again message and no rule overwrite.
- **Token-guarded localhost control and event API (`--serve[=PORT]`, #865).** A new `--serve` flag binds `127.0.0.1:PORT` (default `8649`) and serves a small HTTP API: `GET /status` returns the same JSON shape as `--status`; `GET /events` streams the three presence-related Tauri events (`presence-updated`, `spotify-track-changed`, `presence-gated`) as Server-Sent Events; `POST /pause`, `POST /resume`, `POST /snooze?minutes=N` and `POST /profile?id=<id>` are mutating and require `Authorization: Bearer <token>`. The token is 32 random bytes (base64url, 43 chars) generated and stored in the OS keychain under `serve_token:com.presencejam.app` — never on disk in plaintext, never in argv, never in env. Constant-time token comparison is the helper's only equality check; `redact_sensitive` scrubs the credential from any future log line. No route writes `config.json` or `tokens.json`; the keychain slot is the only place the token lives. Docs for the new flag and the operator's first-boot token-retrieval steps live in [`docs/HEADLESS.md`](docs/HEADLESS.md) (the `docs/API.md` half was folded into its route table rather than shipped as a second page).
- **Supervised headless daemon mode (`--daemon`, #896).** A new `--daemon` flag runs the same poller the GUI runs, but windowless: no tray icon, no app menu, no deep-link registration, no single-instance lock. A new `polling::daemon::run` supervisor installs SIGTERM/SIGINT handlers (Unix), starts the poller, and blocks on either a stop signal or a self-exiting poller; SIGTERM produces exit 0 (the systemd `ExecStop=` / launchd `Stop` contract). Three packaging units ship in `packaging/`: `systemd/presencejam.service` (`Restart=on-failure`, `Type=simple`, `WantedBy=default.target`), `launchd/com.presencejam.daemon.plist` (`KeepAlive SuccessfulExit=false`, `RunAtLoad`), and `windows/presencejam-task.xml` for Task Scheduler (`RunAtLogon`, `Delay=PT30S`, `HighestAvailable`). A locked or missing keychain at boot retries with exponential backoff (`token_io::read_or_create_serve_token_with_backoff`, 6 attempts, 1–30 s) rather than exiting 1.
- **Track rules now extend across device, album, show, playlist, and duration, with an explainable dry-run tester (#868).** `TrackRuleEntry` adds `match_kind` (`Substring | Exact | Glob`), `album_substring`, `show_substring`, `device_substring`, `playlist_uri`, `min_duration_seconds` (capped at 24 h by `clamp_track_rule_action`), `negate`, and a discriminated `action` (`Suppress | Replace { status } | SnoozeMinutes { value } | Profile { id } | Presence { availability, activity }`). The live `process_track` walker now feeds `album` / `show` / `device` / `playlist_uri` / `duration_ms` from the `NowPlaying` poll body; the new Settings "Test these rules" card runs the SAME walker through a new `explain_rules` Tauri command and surfaces a per-rule reason chain (matched / not matched / disabled / outside-window / negate-flipped) plus a one-line headline. A new Dashboard "why" `<details>` row expands under the existing `presence-gated` chip and re-runs the tester with the current track. The legacy `replacement_status` / `presence_availability` / `presence_activity` flat fields keep their documented "post this text instead of the track template" semantics: `decision_from_rule` projects through `action` first and falls back to the legacy fields when `action: Suppress` carries a populated replacement — so the pre-#868 Settings UI does not silently lose its rule text.
- **Named presence profiles, switchable from the tray, a hotkey and the CLI (#869).** `AppConfig` carries `presence_profiles: Vec<PresenceProfile>` and `active_profile: Option<String>`; a `PresenceProfile` is a named overlay of `status_format`, `clear_on_pause`, `availability_sync`, the gate flags (`gate_when_out_of_office`, `gate_when_presenting`, `idle_away_after_seconds`), `preferred_presence`, a `track_rules` subset, and `notifications`. Names are unique and at most 32 characters (`clamp_presence_profiles`); an unknown `active_profile` id clears to `None`. Switching resolves at READ time through `effective_config(&cfg)` (a non-mutating overlay merge — no on-disk write) so the tray "Active profile" submenu beside the snooze items (with a "Base configuration" sentinel that clears the active id), the `presencejam --profile <id>` CLI flag, and a Settings "Presence profiles" card all share the same switch path. The profile list travels through the existing config export / import (`presence_profiles` and `active_profile` are added to `IMPORT_SECTION_KEYS` and the schema-version floor rises from 2 to 3 — both additive with `#[serde(default)]`, so a pre-5.0 config loads unchanged). A third shortcut slot binds the same switch path; the dispatcher wiring lives in `commands/shortcuts.rs` and is intentionally left to that slice, which owns the slot enum and its registration.
- **OS-aware playback source (`Auto` / `System` / `Spotify`, #862).** A new `src-tauri/src/sources/` module defines `trait PlaybackSource { fn poll(&mut self) -> Result<Option<NowPlaying>, SourceError>; fn capabilities(&self) -> SourceCaps; }` with a flat `NowPlaying` shape that maps 1:1 onto the existing `TrackInfo` (artist, title, album, album art URL, progress, duration, is_playing) — so `process_track`, the rules walker, the status formatter and the presence gate need no change. Three implementations ship: `sources::spotify::SpotifySource` (wraps `get_currently_playing` and owns the existing `If-None-Match` cache so the conditional-GET round-trip is preserved), `sources::smc::SmcSource` (Windows `windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager`, picks the most-recently-updated session whose `PlaybackStatus == Playing`), and `sources::mpris::MprisSource` (Linux `zbus`, walks `org.mpris.MediaPlayer2.*`, prefers the previous winner and falls back to the first `PlaybackStatus == "Playing"`). An `AutoSource` wrapper picks the OS source first and falls back to Spotify when the OS source returns no session or fails. `AppConfig` carries `playback.source` (`auto | spotify | system`, default `auto`); a kind change from Settings rebuilds the source on the next poll, the Spotify ETag cache and the system-source singletons drop with the old source.

### Changed

- **Tray module split into one file per concern (#756).** `src-tauri/src/tray.rs` becomes `src-tauri/src/tray/` with `mod.rs` (menu ids, `handle_menu_event`, `setup_tray`, `rebuild_tray_menu`/`update_tray_menu`, badge, icon), `cache.rs` (device/queue caches, throttle, fetch mode), `dedup.rs` (state snapshot, playback-mode atoms, window visibility), `snooze.rs` (snooze/profile/manual-status builders and writers), `devices.rs` (device/volume/seek selection and builders), `actions.rs` (player actions, repaint/refresh, write lock), plus `testkit.rs` (shared source-scan helpers). All statics stay in place; the 35 tray tests move next to the arms they guard with identical assertions. No behaviour change.
- **Settings split into per-card components (#750).** New `src/lib/components/settings/` owns the repeated card shell (`SettingsCard`: `.card pane-card` + section header + optional Reset/actions slot) plus all thirteen extracted cards — slice 1: `RulesCard` (quiet hours, track rules, work-hours import, dry-run tester, manual-status pair), `LoggingCard` (`logging.*`), `BackupCard` (export/import), `ShortcutsCard` (capture, validation, registration status); slice 2: `SpotifyCard` (`spotify.*` + reconnect/manual-URL escape hatch), `TeamsCard` (`teams` connection + device-code + provider-routed persist banner), `PresenceCard` (availability sync + presence gates), `StatusFormatCard` (template + live preview + profanity filter/lexicon), `PollingCard` (`polling.*` + clamp hints), `NotificationsCard` (per-class toggles), `AppearanceCard` (theme radiogroup + density + locale + autostart), `ProfilesCard` (`presence_profiles` + active id), `UpdatesCard` (`updates.channel`). Cards take `$bindable()` slices and/or callbacks per their needs (`RulesCard` alone takes both `onreset` and `onchange`; `LoggingCard`/`UpdatesCard`/`ShortcutsCard` bind with no `onreset`; `NotificationsCard`/`BackupCard` are store- or callback-driven with no slice); `Settings.svelte` keeps `localConfig`/`isDirty`/save-discard/`pendingNav` and the `.actions` footer, with only the page-level styles (`.settings`/`.sections`/dirty banner/footer) remaining. `SettingsCard` renders header actions even without Reset (Rules Undo). Shared `normalizeShortcutReason`/`shortcutReasonLabel`/`validateShortcutBinding` live in `src/lib/utils/shortcuts.ts`.
- **Rust emit payloads are ts-rs-typed structs (#762).** New `src-tauri/src/events.rs` owns every structured Tauri event payload (`ErrorEvent` + `ErrorSeverity`/`ErrorRecovery`, `PresencePaused`, `PlaybackStateChanged`, `PresenceGated`, `PresenceUpdated`, `PresenceCleared`, `PresenceAvailabilityUpdated`, `PreferredPresenceUpdated`, `SyncStopped`, `ManualStatusUpdated`, `SpotifySecretConflict`, `ConfigChanged`, `TeamsReconnectRequired`, `AuthPersistWarning`) with `#[ts(export)]` into `src/lib/types-generated/`; all emit sites build the structs instead of inline `json!`, the tray parses `playback-state-changed` through the shared type, and `src/lib/types.ts` re-exports the generated types (the hand-written `ErrorEventPayload` and Dashboard-local `ManualStatusUpdatedPayload` are deleted). `test_event_payload_shapes_are_pinned` now pins all three canonical payloads including the previously unasserted `error` envelope with exact JSON. No wire-shape change.
- **Polling sync flag hardcodes its Acquire/Release ordering (#759).** `Polling::is_syncing()` and `Polling::set_syncing(value)` no longer take an `Ordering` parameter — the Acquire load / Release store pair lives inside the type, so no call site can silently drop the poller-exit → tray/UI happens-before chain with a weaker ordering. `try_claim()` keeps its AcqRel CAS. No behaviour change.
- **Redaction formatting unified behind one shared helper (#910).** `pkce::redact_len` / `pkce::redact_prefix` (both dead, `#[allow(dead_code)]`) are replaced by a single `redact::redact_len` module that owns the `[REDACTED len N]` construction; every deep-link, startup-URL, Spotify-auth, and diagnostics-snapshot site routes through it. The 4-character secret prefix the deep-link logs used to print (24 bits of a base64url secret) is deleted — those lines now log length only. No public function prints a secret prefix anymore.
- **Poll config reads share one immutable snapshot instead of deep-cloning per iteration (#893).** `Config` now holds `RwLock<Option<Arc<AppConfig>>>` with a `Config::snapshot()` getter that clones the pointer, not the document; `run_inner` and the exit-path cleanup take their config through it and never hold the read guard across the iteration body, so a save racing an in-flight poll completes without blocking and the iteration never observes a partially updated config. Writers publish a new `Arc` under the write guard (`Arc::make_mut` for the in-place keychain-stamp path). The Spotify bundle, write-clock snapshot, and tray dedup clones are untouched. No on-disk format change.
- **Config `u64` fields typed as `number`, not `bigint`, in generated types (#765).** `PollingConfig`, `LoggingConfig`, patch types, `ConfigSummary` counters, snooze minutes and stage-progress bytes carry `#[ts(type = "number")]`, matching the `serde_json` wire shape (JS numbers) and the existing `TrackInfo` override idiom. The `BIGINT_SECTIONS` normaliser, `BigInt(...)` defaults and bigint-aware stringify paths are gone; the store round-trips plain numbers. No value change.
- **Polling session state moves off module statics into `AppState::session` (#758, PARTIAL — polling half).** `SessionState` owns the write-decision clocks (with the D11 generation guard), the quiet/snooze latches, the last-now-playing cache, the preferred-presence session, the exit snapshot, and the #863 failure/gate mirrors; `poll_once`/`loop`/`state`/`sync`/`diagnostics` thread `&session` instead of touching statics. `global_state_lock` is deleted and each test constructs its own `SessionState::new()` (new `test_two_sessions_do_not_share_clocks_latches_or_caches` proves isolation). Tray/config `AppCaches` (slice 2) stay static for now, so `QUARANTINE_TEST_LOCK` and `LOCALE_TEST_LOCK` survive and the issue stays open. No behaviour change in the single-session path.
- **Tray/config caches move off module statics into `AppState::caches` (#758, PARTIAL — slice 2).** `AppCaches` owns the throttled devices/queue caches, post-action fetch instants, dedup snapshot, window/playing/mode mirrors, delayed-refresh guard, and the config quarantine/conflict flags; `load_config`/`quarantine_corrupt_config`/`emit_spotify_secret_conflict_once`, the tray rebuild/paint helpers, and every window/config/updater/snooze caller thread `&state.caches` instead of touching statics. `CONFIG_QUARANTINED`, `CONFLICT_EVENT_SENT`, and the tray cache statics are deleted and each test constructs its own `AppCaches::new()` (new `test_two_app_states_do_not_share_caches` proves isolation). `QUARANTINE_TEST_LOCK` is deleted; `LOCALE_TEST_LOCK` survives because the locale table (`i18n::CURRENT`) stays process-wide per the issue's keeps, so the issue stays open. No behaviour change in the single-session path.
- **Warm keychain presence avoids repeated OS probes during config loads (#881).** `config::load_config` reuses a fresh `Present` observation from the warm cache first; a cold or expired `Present` entry, or an `Unavailable` result, falls back to the direct tri-state probe. `Present`, `Absent`, and `Unavailable` semantics remain distinct, and `config::with_keychain_flags` stamps both derived fields from the result.
- **Cached shared HTTP client, validated playback device ids, unified provider log tags (#884, #822, #777 — #1132).** The Teams client is now built once in a new `src-tauri/src/http.rs` alongside the shared retry/expiry helpers instead of per call site; `playback_transfer` percent-encodes and validates the device id rather than passing it through; and `teams.rs` / `spotify.rs` carry a `[TEAMS]` / `[SPOTIFY]` tag constant with a guard test so a new failure path cannot log untagged.
- **Dashboard track-change events are typed at the IPC boundary (#780).** The `spotify-track-changed` listener uses `listen<TrackInfo>`, assigns the typed payload to the track card, and forwards the same `TrackInfo` to notifications.
- **`#932` rework — the per-path `commit_manual_spotify_session` / `commit_callback_spotify_session` wrappers are removed.** Both Spotify commit paths now route through the single `commit_spotify_session` seam directly, and two source guards in `commands/spotify_auth.rs` (`manual_paste_handler_uses_commit_spotify_session_seam`, `deep_link_handler_uses_commit_spotify_session_seam`) pin the call sites: any future regression that re-introduces the pre-#932 `token_io::persist_tokens(...)?` short-circuit, or that re-adds a per-path wrapper between the production call site and the seam, fails the suite. The behavioural tests for the manual-paste and deep-link paths now drive `commit_spotify_session` directly with the path's log prefix instead of going through a wrapper. The `routeReconnect` persistence-banner routing is extracted to `src/lib/utils/routeReconnect.ts` (`pickReconnectProvider`) and a new `tests/routeReconnect.test.ts` asserts the routing — the commit message on `e833931` claimed such a test existed but `grep -rn "routeReconnect" tests/` returned nothing before this rework.
- **Fixed control, artwork and log-column sizes are density tokens (#960).** `:root` declares `--ctl-h: 36px`, `--ctl-h-sm: 32px`, `--art-lg: 88px`, `--badge-fs: 11px`, `--spinner-size: 24px` and `--log-col-ts: 88px` (reusing the existing `--swatch-h`); compact density shrinks only artwork, badge, spinner and swatch, so every button keeps a ≥32px hit target in both densities. The icon buttons, album art, log grid, level badge, dismiss button and info icon paint through tokens. `tests/hygiene.test.ts` asserts the tokens, the compact floor and the literal-free selectors.
- **Empty-state and spinner are shared primitives (#961).** `.empty-state` (+ `.small` / `p` / `.hint`) is one `src/app.css` rule beside the #751 pane primitives; LogViewer's full-height fill and Diagnostics' left-pinned load-error hint are the only locals left. Diagnostics' loading branch renders the shared spinner above the collecting label (`aria-hidden="true"`, label in the status region). `tests/hygiene.test.ts` pins the single definitions and `tests/diagnostics-loading.test.ts` pins the loading-branch node.
- **The polling loop drives playback through `&mut dyn PlaybackSource`.** The pre-5.0 direct `get_currently_playing(&access_token, last_etag.as_deref())` call in `poll_once::run_inner` now goes through a trait object — the Spotify ETag cache and the system source singletons persist across iterations, the `last_source_kind` comparison key rebuilds the source on a kind change, and the existing `SourceError` taxonomy maps every `SpotifyApiError` arm (ExpiredToken → Auth, NotPremium → Auth, RateLimited → Transient, etc.) so the retry, 401-retry and 5-strikes paths keep their documented semantics. On Windows and Linux the system source runs even when the user has not connected Spotify, so a non-Premium user gets a working status from whatever else is playing on the desktop; on macOS the system source has no implementation (Apple has no public API for another app's now-playing) and the `Onboarding.svelte` wizard surfaces a platform-aware note explaining the Spotify-only fallback. Slack and Discord sinks are out of scope. The `NowPlaying` field set stays identical to the existing `TrackInfo` field set, so `matching_track_rule_at` and the formatter pipeline need no change.
- **The shell renders its page through the `children` snippet instead of `<slot />` (#779).** `src/routes/+layout.svelte` declares `let { children } = $props()` and renders `{@render children?.()}` inside the existing `{:else}` branch, so the last Svelte 4 API in the codebase is gone. `grep -rn '<slot' src/` returns nothing, and `npm run check` no longer reports the `slot_element_deprecated` warning it used to be the sole source of — route navigation still swaps the page body inside the shell chrome, pinned by `tests/shell-render.test.ts`.
- **Installed locale moves off the process-wide table into `AppState::locale` (#758 — COMPLETE).** `i18n::LocaleState` (AtomicU8 index + `tag()`/`strings()`/`install()` over the pure `resolve_tag`/`strings_for` helpers) is owned by `AppState`; the menu/tray/devices builders and the config install sites render from `state.locale`, and the locale-less `filter_status` wrapper is deleted (all production callers were already locale-explicit via `filter_status_for_locale`). `CURRENT`, `set_current`, `current()`, `current_tag()`, `install_from_app_state` and `LOCALE_TEST_LOCK` are deleted — the last of the three test-wide locks — and the four formerly locked tests install per-test locales on their own `AppState` (new `two_app_states_do_not_share_the_locale_table` proves isolation: one static could never hold two locales). Install/repaint semantics preserved line-for-line. No behaviour change in the single-session path.

### Under the bonnet

- **Monolithic `lib.rs` split into `app`/`cli`/`deep_link`/`state` modules (#757).** The ~4.9k-line `lib.rs` is now a 34-line module registry + state re-export shim; the Tauri `run()`/setup wiring lives in `app.rs` (with `setup_*` helpers), CLI parsing/dispatch in `cli.rs`, the Spotify-callback exchange in `deep_link.rs`, and `AppState` + token-commit seams in `state.rs`. Six source-scanner guards retargeted to the new homes (`generate_handler!` → `app.rs`, `handle_spotify_callback` → `deep_link.rs`, `forward_launch_to_running_instance` → `app.rs`, `polling::run_oneshot` call site → `cli.rs`, log-permission setup → `setup_log_permissions` helper, `macos_deeplink` module decl → `lib.rs`), and the redaction-literal sweep now covers the four new modules. No behaviour change.
- **Config split into 7-slice mod with re-exported surface (#755).** `src-tauri/src/config.rs` (8313 ln) becomes `src-tauri/src/config/{schema,clamp,snooze,patch,migrate,io,transfer}.rs` plus a 52-line re-export header in `mod.rs` that keeps every `crate::config::X` path stable. All 121 config tests remain centralized in `config/mod.rs` (identical set, 565 asserts) — the slices carry no `#[test]`; source-scan guards read the slices through one `concat!(include_str!(…))`, `redact.rs` aggregates the 8 slice sources, `LoggingConfig` lives only in `schema.rs`. `cargo check --all-targets` plus `cargo test --lib` (config 121/121, full 910/910) plus `clippy -D warnings` plus `fmt --check` are all clean.
- **Polling loop split into one file per concern with shared `PollState` (#754).** `src-tauri/src/polling/poll_once.rs` (11,988 ln) becomes `polling/{clocks,iteration,refresh,gate,rules,presence,status_text,write,timing,exit}.rs` plus a 10-module registry in `mod.rs`; the 17 `&mut` out-params travel as one `&mut PollState` (no `#[allow(clippy::too_many_arguments)]` on `run`/`run_inner`). All 121 polling tests move with their modules with identical assertions (incl. the restored `polling_dead_refresh_clear_uses_replacement_safe_authority` in `refresh.rs`); `Box::leak` in the preferred-presence arm is preserved verbatim. No behaviour change.

### Fixed

#### Interface, accessibility and theming

- **The skip link lands on the view body, not the view header (#742).** `id="main-content"` moves off the `.app-container` wrapper in `src/routes/+page.svelte` onto the region below each view's header — the Dashboard's `<main>`, Settings' `.sections`, the Logs `.log-wrap`, Diagnostics' and Reconnect's `.content`, Onboarding's `.step`, About's card — each with `tabindex="-1"` so the target takes focus without entering the tab order. Only one view mounts at a time, so the id stays unique per document, and the detached route's own pane-level target (#743) is untouched. `tests/skip-link-target.test.ts` pins one-below-the-header placement per view plus the Dashboard → Settings switch; `tests/browser/skip-link.spec.ts` proves the real-browser focus move and the first Tab into the body.
- **Panic and reconnect events survive a view switch (#704):** the last two Dashboard-scoped listeners — `polling-thread-panicked` and the generic `reconnect-required` — move to the always-mounted `+layout.svelte`, mirroring #670/#700. A poller panic or reconnect demand that lands while Settings/Logs/Diagnostics owns the screen now flips the shared sync mirror off instead of being dropped with the destroyed Dashboard; the panic's fatal message is recorded in the shared store so a Dashboard that mounts afterwards still renders it, and the reconnect navigation parks through the #817 dirty-draft guard instead of unmounting the form.
- **The build version meets normal-text contrast in both themes (#745).** The root-page version label uses the full `--fg-muted` color without the former opacity reduction; the regression test composites the actual DOM/CSSOM colors and requires at least 4.5:1 in dark and light themes.
- **Form-control boundaries meet the 3:1 non-text contrast minimum (#740).** A new `--border-input` token paints the shared `input` / `textarea` / `select` rule, because a field is identified only by its edge and its fill and the decorative `--border` measured 1.32:1 on `--bg-surface` and 1.10:1 on the `--bg-elevated` field fill in the dark theme (1.29:1 / 1.14:1 light). The new token measures **3.95:1** and **3.29:1** (dark) and **3.48:1** and **3.08:1** (light) against those two surfaces. `--border` itself is untouched, so every decorative divider and card edge renders exactly as before. A new `tests/form-control-contrast.test.ts` resolves the token each theme actually paints, computes the WCAG ratio from it, and requires at least 3:1 — asserting the ratio rather than a hex value, so a palette revision that holds the ratio passes and one that slides the border back toward the surface fails.
- **One-off button styles now ride the shared primitives (#903).** `.btn-sm` (size) and `.btn-quiet` (transparent-fill variant) join `.btn-secondary` in `src/app.css`, and the Dashboard's refresh and snooze-resume buttons plus the update banner's actions use them instead of re-declaring padding, border and radius locally. Equivalent actions now share one height and one radius. The refresh button's `filter: brightness(1.08)` hover is gone — it brightened the label and icon along with the box and bypassed the theme tokens, so a palette revision could not reach it — and it hovers through the shared tokens like every other button. Its `prefers-reduced-motion: reduce` override survives the rewrite: the button declares no transition of its own, so the override still outranks the one it inherits from the global `button` rule, and a Playwright spec asserts both directions so the override cannot be left inert. `tests/hygiene.test.ts` gains two guards — no component CSS sets `filter:`, and none re-declares padding/border/radius on a button class — and `tests/browser/button-primitives.spec.ts` measures the rendered geometry in Chromium and WebKit.
- **The localized LogViewer warning badge cannot overlap messages (#949).** The badge track is content-sized (`max-content`) and its font size comes from the density token, with coverage for all five levels in en/de/fr at comfortable and compact density.
- **The onboarding wizard offers a "Back to dashboard" step.** The header now offers it on installs that are already configured (Spotify + Teams both connected), and the main window honours the dashboard navigation target for that same install while keeping the C2 guard for first-run installs and every other navigation target (#967).
- **The LogViewer backfill no longer duplicates the live stream (#958).** Seed-vs-live rows merge on a stable key, so a record logged during the backfill renders and counts once.
- **Log timestamps keep their dates and follow the app locale (#969).** Backfilled rows from other days carry a date cell, and the log + snooze-chip clocks format with `config.locale` instead of the OS default.
- **Bare-key shortcut grabs are rejected (#810).** `validate_accelerator` requires a modifier unless F1–F24 or a media key; Escape/Enter cancel capture instead of binding system-wide.
- **Menu navigation respects unsaved Settings edits (#817).** Dirty drafts park the target and surface the Save/Discard banner instead of discarding.
- **Classless anchors use the app palette instead of browser defaults (#953).** `src/app.css` gains a base `a` rule (accent-text + underline, visited pinned to the palette); About's `.links a` keeps geometry only. Both dark and light contrast clear 4.5:1.
- **The Appearance reset resets the whole card (#970).** `resetAppearanceDefaults` now restores theme `system`, density `comfortable`, locale `en` (+ `i18n.set`) alongside autostart, mirroring the card's own change handlers.
- **The LogViewer filter strip drops its partial tab pattern (#734).** The `.seg` group is `role="group"` with `aria-pressed` toggles — no more `tablist` without tabpanel, roving tabindex or arrow handling.
- **The Dashboard snooze chip stops announcing its countdown every second (#736).** The chip's `role="status"` is moved off the per-second countdown onto a sibling `.snooze-status` node whose text is set once on entry ("Sync paused for X minutes") and once on exit ("Sync resumed"); the visible countdown now lives in a plain `.snooze-countdown` span with no live semantics and no `aria-hidden`. The 1 s tick is preserved (the chip already carried seconds resolution, and slowing it would be a UX regression), and the new timer that drives the exit announcement is cleared on destroy.
- **Color-scheme follows the painted theme, not the OS preference (#959).** `[data-theme='dark']` and `[data-theme='light']` in `src/app.css` now declare `color-scheme: dark / light`, and the `<meta name="color-scheme">` in `+layout.svelte` is driven by the live `appliedTheme` store. Native form controls and scrollbars match what the app actually paints (a dark-OS machine running the light theme now gets light native surfaces, and vice versa).
- **The update banner honours the theme token system (#902).** Six dead tokens (`--r-xl`, `--ease-in-out`, `--z-banner`, `--partner`, `--partner-soft`, `--bg-overlay`) and two dead classes (`button.ghost` / `.btn-ghost`, `.text-muted`) are removed from `src/app.css`. The banner's hardcoded `z-index: 1000;` and `box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);` are replaced by `--z-update-banner` and `--shadow-update-banner`.
- **LogViewer toolbar wrap and overflow contract (#948, #1134).** The toolbar now wraps (`flex-wrap: wrap` plus `row-gap`) and the level strip shrinks and scrolls its own overflow instead of forcing the row wider. At the shipped 600x750 default the toolbar previously overflowed the pane; at the 400x500 declared minimum the six-button strip was 425px inside a 360px pane.
- **Settings save/revert in the unsaved-changes banner (#966, #1135).** Commit and discard no longer require scrolling to the footer.
- **Undo for a removed quiet-hours row or track rule (#981, #1135).** Restores the row with its exact prior field values and a sensible focus position.
- **Theme preview swatches driven by tokens (#904, #1135).** `--preview-dark-*`, `--preview-light-*` and `--swatch-h` live in `src/app.css`; no hex literal remains in the component.
- **Detached Logs and Settings panes have a working skip link (#743).** The shared layout renders "Skip to main content" in every webview, but `src/routes/detached/[pane]/+page.svelte` mounted `LogViewer` / `Settings` bare, so in a popped-out pane the link was the first tab stop with no fragment target anywhere in the document. The route now wraps every pane branch (including the unknown-pane notice) in a container carrying `id="main-content"` and `tabindex="-1"`, mirroring the main window's `.app-container`, so activating the link moves focus into the pane body. The main window's copy of the id is untouched (#742 owns moving it). Covered by `tests/detached-skip-link.test.ts` and `tests/browser/detached-skip-link.spec.ts`.

#### Auth, tokens and reconnection

- **Spotify sign-in keeps the live session when the encrypted token write fails (#932).** The manual-paste command (`complete_spotify_auth_manual`) and the deep-link callback (`handle_spotify_callback` in `lib.rs`) now share a `commit_spotify_session` helper that mirrors the Teams policy from #562: the `?` on `token_io::persist_tokens` is replaced with a `match`, so a locked keychain, full disk or failed AES-key write leaves the in-memory session in `AppState`, invalidates the onboarding cache, emits `spotify-auth-complete` and returns `Ok` instead of propagating an IPC error the UI would render as a sign-in failure. The persistence gap surfaces on a new `spotify-auth-persist-warning` event that reuses the existing Settings banner — the Teams warning's payload shape is generalized to `{ provider, message }` so the same banner renders both providers and the retry routes to `reconnect_spotify_session` for Spotify / `reconnectTeams` for Teams. No tokens, refresh tokens, client secrets or PKCE verifiers are ever logged. **Wire-format break:** `teams-auth-persist-warning` now emits `{ provider: "teams", message: <string> }` instead of a bare `string`; external listeners that subscribed to the old shape will receive the stringified object.
- **Extra auth listeners obey teardown (#772).** The extra listeners now use the same disposed guard as the four auth events, so an event racing the asynchronous unlisten cannot call a handler after teardown; late registrations are released when they settle.
- **The Teams device-code request no longer blocks the window.** `start_teams_auth_device_code` runs its HTTP request on the blocking pool instead of the IPC thread (#878).
- **A superseded or abandoned device-code poll can no longer report success.** The poll's token write, persist, emit and navigation are gated on the flow that is still current, and the success state in Settings is skipped when the store no longer holds that code (#933).
- **`is_onboarding_complete` is single-flight.** A boot retry that races the first check shares its verdict instead of spending a second refresh token, and the gate's keychain read happens exactly once per call (#942, #760).
- **`complete_onboarding` returns machine-readable missing-token codes.** `spotify_not_connected` / `teams_not_connected` replace the internal English sentence; the wizard routing that consumes them is tracked in #978.
- **A failed refresh no longer wipes a newer session installed mid-flight (#798).** The slot verdict travels the failure path, so dead-credential branches clear and prompt reconnect only when the slot still holds the token the refresh actually tried.
- **The secret-conflict banner survives setup (#813).** The migration outcome persists on `AppState` and replays through `get_sync_status`, so Settings shows the reconnect prompt instead of emitting into the void.
- **A reconnect during an in-flight device-code poll no longer strands its code (#814).** The handler routes back to the on-screen code and queues the newest request instead of dropping it.
- **The corrupt-key error offers an in-app token-storage reset (#766).** New `reset_local_token_storage` command (main-window-guarded, keychain-before-file ordering, sidecar sweep) surfaced from the Reconnect corrupt-key banner and the Diagnostics connections card behind arm/confirm, with re-sign-in copy in en/de/fr.
- **Permanent token-endpoint 400s end the session instead of retrying forever (#787).** `interaction_required`/`consent_required`/`invalid_client`/`unauthorized_client`/`invalid_scope` map to `ReauthRequired`, clearing the session and emitting `teams-reconnect-required` once.

#### Polling, presence and gating

- **The sync-status snapshot serves the previous instant under token contention (#1126).** `commands/sync.rs::sync_status_from_state` probes both token slots with `Tokens::try_spotify()` / `try_teams()` (new `parking_lot` `try_read` seams in `lib.rs`, mirroring `Config::try_get_mut()`) ahead of its critical section, in the same #398 order. A writer holding either slot — the poller's commit, a reconnect/disconnect clear — makes the probe miss instead of parking the snapshot, and the fn returns the last cached `SyncStatus` (`AppState::last_sync_snapshot`, published by the fresh path only). The fallback is never a conservative default: a synthesized `teams_connected: false` would flash the Dashboard's disconnected banner during every refresh. Uncontended output is unchanged. A first call that races a writer before any fresh assembly ever ran has no previous instant to serve, so it takes the blocking fresh path once and fills the cache. The contention log names only the slot (`spotify` / `teams`); no token contents reach it. Closes the #879 residual (suggested fix 2).
- **The polling loop re-arms the presence session on no-op writes.** When a poll iteration finds the candidate status text byte-identical to the one already on Teams, the availability session is now re-armed with the same logic the sibling 304 arm uses, instead of silently drifting out of sync with what was actually being shown (#790).
- **`--sync-once` no longer registers global hotkeys.** A one-shot presence dump leaves no listener attached to the system, so a follow-up `start_syncing` call is the only thing that ever reaches `register_from_config` (#769).
- **Resume sync now ends the snooze within seconds instead of one polling interval (#962).** The polling loop's snooze wait is capped at 15 s, so a tray/Dashboard resume is honoured promptly while the deadline still ends the snooze by itself.
- **Playback stopping no longer clobbers a hand-typed Teams status (#791).** `handle_no_track` reads presence and honours the manual-status gate before the placeholder write, mirroring the paused path.
- **An ungated track notices a meeting starting mid-play (#792).** The unchanged-track path re-checks the gate on the `last_gate_check` clock, suppressing the keepalive write and showing the chip.
- **One-shot refreshes honour the quiet-hours pause (#793).** `run_oneshot` short-circuits on an active `pause_polling` window before any Spotify or Teams call; no override flag.
- **A midnight-crossing window now owns the night it starts (#794).** Quiet hours and scheduled track rules test each half of a wrap-around window against its own day through one shared helper, so Monday 22:00–07:00 covers Monday night into Tuesday morning (behaviour change from the calendar-day reading).
- **A matching rule's presence pair arms while nothing plays (#795).** `handle_no_track` routes a quiet-hours pair through `rule_presence_backoff` under `availability_sync`; pair-less track rules still clear their stale pair.
- **The sync-status snapshot stops holding the token slots across its tail work (#879).** `commands/sync.rs::sync_status_from_state` took its four read guards for the whole fn, so the Dashboard's `get_sync_status` held `current_track`, `tokens.spotify`, `config` and `tokens.teams` while it loaded the write clocks, cloned the manual-status record (a `std::sync::Mutex`) and formatted its log line — queueing the poller's track store, token commit and config save behind work that needed no lock. The guards now cover only the values that must share one instant (the `current_track` clone, the connected/paused booleans derived from the guarded values, `is_syncing`, `secret_conflict` and the write clocks — the poller publishes a track and then that track's clocks, so the clocks read must stay inside) and are dropped before the manual-status read, the struct assembly and the log line. A regression test stands a writer on all four slots at the release instant and asserts it gets in; removing any one of the four releases fails it. The command's `spawn_blocking` offload, which keeps the UI thread off these locks entirely, landed in #1002 and is unchanged.
- **Status snapshot no longer holds the token locks through its tail (#879, #1125).** `sync_status_from_state` releases the guards once it has cloned what it needs, and the write-clock read stays inside the guarded section so `current_track` and its clocks still come from one instant.

#### Teams writes and Graph errors

- **Retriable Teams write failures are warnings, not fatal errors (#972).** Rate-limited, transient, and other retriable Teams failures carry warning/retry-scheduled policy; permission/license and dead-credential failures remain errors with user-action/reconnect recovery.
- **Teams errors show an actionable sentence, not the raw Graph body (#974).** `TeamsApiError::user_message()` names the permission/license cause on 403; the Dashboard banner and device-code failures use it, the raw body stays in logs.
- **The paused-track clear retries once after a Teams token refresh and classifies its failures (#929).** The three Teams write paths (the playing write in `process_track`, the no-track clear in `handle_no_track`, and the paused-track clear in `process_track`) now share one helper, `teams_write_with_optional_refresh` in `src-tauri/src/polling/poll_once.rs`, that owns the reactive 401 refresh, `cas_refresh_teams` commit, `token_io::persist_tokens`, single retry, and typed classification. A 401 the local expiry check did not predict (server-side revocation, clock skew) used to fail silently on the paused branch and leave Teams showing the music status with no error event and no `teams-reconnect-required` prompt to the UI; the paused arm now retries once and surfaces `teams-reconnect-required` on `ExpiredToken` / `InvalidGrant` / `ReauthRequired` exactly like the playing arm. The paused arm additionally emits `emit_error(Warning)` for transient / rate-limited / other failures so the Dashboard sees a Warning instead of a stuck silent state. The playing write and no-track clear share the same helper, so the three sites cannot drift in their 401-handling shape again.

#### Updater and packaging

- **The update check and the deferred download are now bounded, and `.deb`/`.rpm` installs can actually update (#940, #894, #782 — #1133).** A hanging endpoint can no longer pin the updater, because both paths have timeouts. `install_method_for(bundle_type())` selects the install path from the running bundle, so the Debian/Ubuntu install `SETUP.md` recommends previously could never update at all — `latest.json` points `linux-x86_64` at the AppImage while the `.deb` installer rejects AppImage bytes as `invalid updater binary format`. The updater payloads are now exported through ts-rs rather than hand-mirrored in `src/lib/types.ts`.
- **Beta updater checks use the rolling prerelease manifest (#895).** `BETA_ENDPOINT` now points at `releases/download/beta/latest-beta.json` rather than the stable-release `releases/latest/` path, and a regression test rejects the structurally incorrect stable URL.
- **Cancelling a deferred update wins over a late completion (#711).** Rust binds stage and cancellation to a request id plus generation, including cancellation before `begin`; the frontend advances its generation and suppresses late command, progress, completion, and notification state.

#### Tray, windows and navigation

- **A deep link arriving before `AppState` is managed is replayed after setup instead of dropped (#1122).** `handle_deep_link`'s unmanaged-state guard now buffers the callback URL in a process-wide single slot (a second early callback overwrites; the slot drains once) and the setup closure re-dispatches it through `handle_deep_link_from_app` immediately after `app.manage(state.clone())`. The early arm returns before the #799 `deep_link_seen` claim, so the replay is the first delivery the dedup gate sees and true duplicates still drop. Both new log lines carry presence only — never the URL, code, verifier, or state contents.
- **Each Windows/Linux deep link dispatches exactly once (#799).** The argv re-scan is gone; a single-flight gate drops identical `(code, state)` repeats so one launch means one token exchange.
- **One menu click fires exactly once (#804).** Tray and window handlers unify in a single dispatcher; the duplicate registration and twin id arms are gone.
- **About no longer eats the onboarding wizard (#815).** `show-about` routes through the same navigation gate as every other programmatic navigation.
- **The tray and deep-link entry points can no longer panic on an unmanaged `AppState` (#937) — defence-in-depth, not a fix for a reachable crash.** `force_tray_refresh` and `handle_deep_link` each looked the managed state up with `app.state::<Arc<AppState>>()`, which panics with "state() called before manage()" if the lookup runs before the setup closure's `app.manage(state.clone())`. Both now go through one `try_state` lookup that returns early with a `[TRAY]` / `[DEEP_LINK]` `warn!` (raised from `debug!`, which the default tauri-plugin-log level filters) when the state is absent, and each drops a redundant second `app.state::<>()` on the same handle it already holds. Traced honestly: **no current caller can produce that window.** `force_tray_refresh` is reached only from the tray menu arms and the `save_config` locale repaint, both after `manage()`; the forwarded-second-launch path goes through `refresh_tray_from_state` → `repaint_tray_from_state`, which has used `try_state` since before this change; and both `handle_deep_link` call sites (`get_current()`'s drain and the `on_open_url` listener) are registered in setup after `manage()` — the deep-link plugin's `handle_cli_arguments` does run during `Builder::build`, but its `deep-link://new-url` emit has no listener yet, so the URL survives only in the plugin's `current` slot and is drained later. A deep link that *did* arrive unmanaged is logged and dropped, not replayed after setup (#1122). The managed-state lookup and the tray rebuild / token-exchange spawn are injected seams, so three behavioural unit tests drive the unmanaged and managed arms of both functions with no GUI runtime and no `tauri::test` mock — which also keeps Tauri's empty `test` feature out of the test binary, the flag that breaks the Windows lib test binary's load with `STATUS_ENTRYPOINT_NOT_FOUND`.
- **The logger flushes before the build-failure exit (#947).** `lib.rs::run`'s `Builder::build` failure arm now calls `log::logger().flush()` before `std::process::exit(1)`, mirroring the CLI failure path. The single diagnostic explaining "the app will not start" can no longer be lost to tauri-plugin-log's file-target buffer.
- **A second launch arriving before `AppState` is managed no longer panics (#937, #1123).** Both the tray-refresh and deep-link paths tolerate a missing managed state instead of calling `state()` before `manage()`.

#### Config, storage and diagnostics

- **Config import cannot lose an import to a competing writer (#946).** File replacement, reload/validation, and `AppState` adoption now run under one config write guard; a regression test interleaves a competing writer and verifies the imported document remains the adopted state.
- **The autostart toggle persists with the OS entry (#811).** The command writes `config.autostart` through the guarded path, so later unrelated saves stop reverting the login entry.
- **The diagnostics snapshot carries the live sync state (#863).** New `SyncState` block (running, snooze + minutes-left, manual-status block, gate reason, both failure counters) published from the poll loop and rendered under Connections, counters-and-reasons only.
- **Diagnostics Save/Copy/dismiss coverage (#781, #1134).** Those three actions now have executing tests rather than none.
- **Config: unknown keys survive a round trip, `schema_version` never lowers, imports stage first (#767, #938, #939, #1131).** Every section struct carries `#[serde(flatten)] pub extra`; `stamp_schema_version` uses `.max()`; `replace_with_backup` stages an incoming file before moving the live one aside.

#### Localization

- **Polish CLDR few/many plurals render the real forms (#1154).** `tCount` already resolved any `Intl.PluralRules` category with an `_other` fallback — the gap was data, not logic — so this adds `{key}_few` entries for both plural keys (`logs.count`, `dashboard.snoozeStatusStart`) in all eight dictionaries: real Polish nominative plurals ("2 wpisy", "2 minuty") plus `_other`-mirroring `_few` entries in the seven locales whose CLDR never selects `few`. No distinct `_many`: for the covered nouns CLDR `many` ("5 wpisów", "5 minut") IS the genitive plural `_other` carries, and the fr/es/it/pt `many`-at-10⁶+ magnitudes are unreachable for small UI counts. `tests/i18n.test.ts` asserts the real few/many forms (failing pre-fix with "2 wpisów"), and the key-coverage + placeholder-union scans now cover the `_one`/`_other`/`_few` trio. Provenance: the two Polish `_few` forms are model-written per #984 — human review pending.
- **Shortcut rejections render fully localized copy (#968).** Validation returns machine codes the Settings card maps to en/de/fr entries, with the backend text as fallback for unknown reasons.
- **Placeholder parity is enforced across en/de/fr (#752).** `tests/i18n.test.ts` asserts per-key `{param}` sets match in all three dicts and every literal `t()`/`tCount()` call passes exactly the en placeholders; five brace-literal keys are allowlisted by name.
- **German tray wording aligned with the webview terminology (#901).** Seven Rust tray/menu German strings (open-logs-folder, status-syncing and its no-track sibling, pause-sync, resume-sync, manual-status-clear, profile-empty) now use the same nouns as the webview Settings card and Dashboard chip — German was the only locale naming the same control or state two different ways in adjacent UI.

#### Content filtering

- **The profanity matcher has bounded exploration for adversarial titles (#880).** The matcher memoizes the full `(text position, word position, stretched, separator-skipped)` state, and the 59/60-character adversarial regression remains clean with at most 128 explored states.
- **The surname Dix no longer trips the profanity filter (#827).** Fold-origin matches need a glued profane continuation; `Dix`/`Dix's`/`Dixon` stay clean while `dixs` still flags.
- **Food and place names stop tripping the profanity filter (#812).** Continuations match whole inflections only, with per-stem carve-outs — `Spices`, `Spiced`, `crapes`, `Pizzeria` post clean.

#### CI, platform and repository gates

- **Lock-ordering guards go behavioural and every surviving source scan carries its invariant (#778 — COMPLETE).** The #398 snapshot guard (`test_get_sync_status_reads_under_single_critical_section`) no longer greps source text: a held-section probe fires while the snapshot holds its guards and each of the four write guards is `try_write`-refused individually, so rewording the "Single critical section" comment cannot fail the suite while a dropped or early-released guard does. A fused `section_order_recorder::acquire` seam records the guard-acquisition order at runtime, and `test_sync_status_section_acquires_guards_in_documented_order` asserts the exact `track → spotify → config → teams` sequence — a reordered or dropped acquisition fails it (proven by a scratch-copy line-swap mutant that fails the new test while 15 siblings stay green). Tray click ordering moves into the pure `tray_click_target` decision fn the dispatcher matches on, pinned by `tray_click_target_orders_every_arm`. Every surviving source scan tree-wide (130 sites) carries a `Why a source scan survives here` comment naming its invariant and why it is not observable behaviourally. No behaviour change.
- **The log file and directory are user-only on Unix (#920).** The logs dir is 0700 and every `PresenceJam*.log*` file is 0600, re-tightened by a watchdog after rotation.
- **Windows CLI flags print on release builds (#818).** The runner attaches to the parent console before CLI output; a CI smoke asserts `--help` via `cmd /c`.
- **Chrome-headless-shell downloads stay out of git (#753).** Anchored `/chrome-headless-shell/` ignore plus a read-only `no-vendored-binaries` CI guard.
- **Licences and sources are gated by cargo-deny (#776).** `src-tauri/deny.toml` allow-list + SHA-pinned `cargo-deny` job (`licenses` + `sources`); root crate declares `license = "MIT"`.
- **Relative markdown links are audited in CI (#831).** New `docs-links` job runs stdlib-only `docs/link-audit.py`; documented in `docs/RELEASING.md` §3 + §5.
- **The macOS leg executes the Rust suite; Windows keeps the compile gate (#836).** `rust-platform-check` runs `cargo test --all-targets` on macOS (`if: macos-latest`); the Windows lib test binary aborts at loader on the current image (`STATUS_ENTRYPOINT_NOT_FOUND`), so Windows stays check-only until the image links cleanly.
- **Rust line coverage is published with per-file floors (#838).** New `rust-coverage` job (llvm-cov + lcov artifact, floors start at 0 with calibration TODO) plus a jq per-file step for `poll_once.rs`/`config.rs`/`token_io.rs`.
- **Vitest loads the app Vite config (#839).** `vitest.config.js` derives from `vite.config.js` via `mergeConfig`, so `VITE_APP_BUILD` and `$app/*` resolve under test; new `about-build` test pins the injected version string.
- **The npm audit leg blocks on production advisories (#844).** `dep-audit` gains `contents: read`, step-scoped `continue-on-error`, a gating `npm audit --omit=dev --audit-level=high` leg and a separate advisory full-tree run; the `ignore:` list carries owner + expiry tied to #642.
- **The Tauri pin row cites the current manifest (#855).** `docs/STATE-OF-FEATURES.md` quotes `tauri ~2.11` at `src-tauri/Cargo.toml:45` with the deliberate-edit + Dependabot re-check clause; zero `v4.2.0` references remain.
- **Blocking Tauri commands run off the main thread (#928, #1130).** The remaining blocking commands moved behind `spawn_blocking` or became `async`, with per-command thread-id tests.

### Security

- **Unknown menu events no longer log payload-bearing or raw device ids (#918).** The shared dispatcher preserves known fixed ids but logs payload/unknown ids only as a safe prefix plus length; tests cover both the formatting helper and the production unknown-event record.
- **The main webview capability is least-privilege (#919).** Unused global-shortcut grants are absent from `src-tauri/capabilities/default.json`; the capability guard rejects plugin grants that have no frontend invocation.
- **The packaged webview CSP blocks form submissions (#924).** The Tauri CSP explicitly retains `base-uri 'self'` and adds `form-action 'none'`; the configuration-pinning test prevents either directive from disappearing.
- **Diagnostics saves are Rust-owned and bounded (#921).** The webview supplies no JSON or destination; Rust rebuilds the typed snapshot, enforces the 256 KiB limit and typed-shape validation, then atomically publishes the generated Downloads file.
- **Headless CLI token reads are strictly read-only (#840).** `--status` and headless reads use `TokenReadMode::ReadOnly`: legacy plaintext is parsed without keychain-key creation, migration, chmod, rename, or rewrite; GUI reads retain `MigrateLegacy`.
- **Detached windows are now opened from Rust.** The main window no longer carries the unscoped `core:webview:allow-create-webview-window` grant — any script in that window could previously raise a chromed window on an arbitrary origin. The grant is removed from `src-tauri/capabilities/default.json` and the windows are built by the new `detach_pane` command from a fixed label/URL/size table (#922).
- **The IPC guard matrix is enforced by a test and covers all 54 registered commands (#771).** `commands/mod.rs::test_guard_matrix_covers_every_registered_command` brace-counts the `generate_handler![...]` list out of `lib.rs` and asserts every registered name appears backticked in the caller-location matrix and vice versa, so a command added without its guarded / main-only-by-caller-location / detached-legit justification fails `cargo test`. The seven previously unlisted entries are documented: `load_config` and `set_locale` as detached-legit (the detached Settings pane invokes both), `is_onboarding_complete` and `save_diagnostics_snapshot` as main-only by caller location, `reconnect_spotify_session` as guarded, and `check_for_update` + `cancel_deferred_update` as main-only by caller location (UpdatePrompt mounts only under `{#if isMainWindow}`; neither takes a `window` param, so adding one plus a guard is the recorded defence-in-depth follow-up). The submodule map at the top of the same file now lists every `#[tauri::command]` each module owns, including the crate-root `updater_bg` / `diagnostics` / `history` commands and `detach_pane`.

- **Monolithic `lib.rs` split into `app`/`cli`/`deep_link`/`state` modules (#757).** The ~4.9k-line `lib.rs` is now a 34-line module registry + state re-export shim; the Tauri `run()`/setup wiring lives in `app.rs` (with `setup_*` helpers), CLI parsing/dispatch in `cli.rs`, the Spotify-callback exchange in `deep_link.rs`, and `AppState` + token-commit seams in `state.rs`. Six source-scanner guards retargeted to the new homes (`generate_handler!` → `app.rs`, `handle_spotify_callback` → `deep_link.rs`, `forward_launch_to_running_instance` → `app.rs`, `polling::run_oneshot` call site → `cli.rs`, log-permission setup → `setup_log_permissions` helper, `macos_deeplink` module decl → `lib.rs`), and the redaction-literal sweep now covers the four new modules. No behaviour change.
- **Config split into 7-slice mod with re-exported surface (#755).** `src-tauri/src/config.rs` (8313 ln) becomes `src-tauri/src/config/{schema,clamp,snooze,patch,migrate,io,transfer}.rs` plus a 52-line re-export header in `mod.rs` that keeps every `crate::config::X` path stable. All 121 config tests remain centralized in `config/mod.rs` (identical set, 565 asserts) — the slices carry no `#[test]`; source-scan guards read the slices through one `concat!(include_str!(…))`, `redact.rs` aggregates the 8 slice sources, `LoggingConfig` lives only in `schema.rs`. `cargo check --all-targets` plus `cargo test --lib` (config 121/121, full 910/910) plus `clippy -D warnings` plus `fmt --check` are all clean.
- **Polling loop split into one file per concern with shared `PollState` (#754).** `src-tauri/src/polling/poll_once.rs` (11,988 ln) becomes `polling/{clocks,iteration,refresh,gate,rules,presence,status_text,write,timing,exit}.rs` plus a 10-module registry in `mod.rs`; the 17 `&mut` out-params travel as one `&mut PollState` (no `#[allow(clippy::too_many_arguments)]` on `run`/`run_inner`). All 121 polling tests move with their modules with identical assertions (incl. the restored `polling_dead_refresh_clear_uses_replacement_safe_authority` in `refresh.rs`); `Box::leak` in the preferred-presence arm is preserved verbatim. No behaviour change.

### Test

- **Theme/density coverage is named for its actual subject (#775).** The former `tests/hygiene.test.ts` is now `tests/theme-density.test.ts`; no current config, script, workflow, or non-historical documentation reference names the old filename.
- **Static i18n coverage sees all weekday keys (#773).** `WEEKDAY_KEYS` is a typed 1–7 registry, Settings consumes it, and `tests/i18n.test.ts` pins all seven keys and includes them in the literal call-site coverage scan.
- **Detached Logs/Settings/unknown route branches are rendered in tests (#857).** The route test exercises both valid pane values and the unknown fallback, while the coverage exclusion remains unchanged for the intentionally uninstrumented route.
- **The native-literal guard catches new untranslated copy (#843).** The Rust i18n test scans production literals in `tray.rs` and `menu.rs`, including URL-containing ordinary and raw strings, while ignoring comments and correctly handling char/lifetime boundaries; it reports copy absent from the explicit allowlist and includes synthetic unknown-label coverage.
- **The shared Teams-write retry tests run without Tauri's `test` feature (#929 rework).** `src-tauri/Cargo.toml` no longer carries the `[dev-dependencies] tauri = { features = ["test"] }` line. The `test` feature is an empty upstream flag that only flips `#[cfg(any(test, feature = "test"))]` in tauri's lib, compiling the `tauri::test` module into the rlib the Windows test binary links — and the linked binary fails to load with `STATUS_ENTRYPOINT_NOT_FOUND` (exit 0xc0000139) on the Windows CI leg. The `teams_write_with_refresh_fn` and `handle_teams_refresh_failure` helpers now take the emit and persist seams as injectable closures (the same shape #932 used for `commit_spotify_session`), and the production wrapper `teams_write_with_optional_refresh` supplies `&AppHandle` + `token_io::persist_tokens`; the test module drives a module-scope `CapturingEmitter` (with a separate `markers` lane for the `null`-payload `teams-reconnect-required` event) and a recording persist closure. Production behaviour, event names, and event payloads are unchanged.
- **The shared Teams-write retry tests run WITH Tauri's `test` feature, TARGET-GATED to non-Windows (#929 rework, B1/B2 closure).** The dev-dependency from the prior attempt is restored under `[target.'cfg(not(windows))'.dev-dependencies]` so Linux/macOS tests can drive the production wrapper `teams_write_with_optional_refresh` through `tauri::test::mock_app()` and a real listener on `teams-reconnect-required`; the Windows dev-dep is still excluded because enabling the feature on Windows links `tauri::test` into the test binary, and the linked binary fails to load with `0xc0000139 STATUS_ENTRYPOINT_NOT_FOUND` on the Windows CI leg (binary-fingerprint evidence: branches WITH the dev-dep build `presence_jam_lib-352d250090363d71.exe` and FAIL; branches WITHOUT it build `presence_jam_lib-d797c262adba749f.exe` and PASS — 3 pass, 2 fail, no overlap; Linux/macOS unaffected). Windows keeps the `CapturingEmitter` coverage of `teams_write_with_refresh_fn` and gets the wrapper-level coverage on Linux/macOS only. The companion assertion that the wrapper injects `|s| token_io::persist_tokens(s, app)` as a closure is rewritten to drop `//`/`///` line comments AND the contents of every `"…"` string literal before matching, so a reviewer can no longer defeat it with `let _decoy: &str = "<pattern>";`. Production behaviour, wire event names (`teams-reconnect-required`), and payload (`json!(null)`) are unchanged.

### Docs

- **`AGENTS.md` is the single agent contract for the repo.** The deprecated `CLAUDE.md` is reduced to a redirect stub. `AGENTS.md` carries the toolchain pins (Rust `1.96`, Node `24`, Tauri 2, Svelte 5, Vitest 4), the full repository layout, the gate set, the Rust + Svelte authoring rules, the en/de/fr i18n contract, the auth/token storage contract, the CSP and capability allowlist, the atomic-write storage contract, the status-format placeholder table, Conventional Commits + two-reviewer 100/100 PR convention, the CI gate map (incl. cross-platform legs), the must-NOT list distilled from the v5 retrospectives, the per-issue recipe, and a glossary of recurring symbols.
- **Stale code citations in source comments corrected (#856).** Four long-standing comments pointed at `polling.rs` (now `polling/{mod,loop,poll_once,state}.rs`), `commands.rs` (now `commands/*.rs`) and a non-existent `ts_rs_export` module — every cited line or module now points at the live home. (`grep -rn 'polling\.rs\|commands\.rs' src-tauri/src` returns no matches.)
- **Stale comment citations swept across the codebase (#908).** Nine stale `file:line` comments — in `Dashboard.svelte`, `Settings.svelte`, `commands/spotify_auth.rs`, `teams.rs`, `stores/notifications.ts`, `commands/mod.rs`, `updater_bg.rs` and `sources/spotify.rs` — were replaced with symbol-name references or live line ranges. Comments only; no code, behaviour, or test changes.

## [4.7.0] - 2026-09-17

The first release built from a fresh audit of the codebase rather than from an issue
backlog. It opens with eleven correctness defects found by that audit — two of them HIGH, and
two of them interactions between 4.6 fixes that only surfaced once both shipped — then adds
the features the same audit identified as missing: a tray snooze, global hotkeys, a localized
tray and app menu, rule scheduling with priority, log rotation and config export/import, an
update channel with an honest fallback, four notification classes, a headless CLI, a
follow-system theme with compact density, and a coverage ratchet that fails on a decrease.
Every slice was reviewed before merge, and every claim in this file was re-verified against the
merged tree by a final docs pass.

### Added
- **Four desktop-notification classes, each with its own toggle (#675):** the
  3.1.0 opt-in was a single `localStorage` boolean that only ever governed
  track changes. It is now `AppConfig.notifications` —
  `track_change`, `sync_stopped`, `auth_required`, `update_staged`, all ON by
  default and persisted in `config.json` — with one Settings toggle per class.
  The three new classes are dispatched from the always-mounted layout, off
  events that were previously silent to the user: `sync-stopped` and
  `teams-reconnect-required` for the two recovery cases, and
  `update-stage-complete` ("update will install on quit"). Those two recovery
  events now carry the discriminator Rust already knows — `self_terminated`
  on `sync-stopped` (true from the poller's own exit, false from an explicit
  stop) and `user_initiated` on `teams-reconnect-required` — so a Pause Sync or
  a Reconnect the user just clicked is never reported back to them as a
  surprise. Track changes keep their 5 s throttle and replace-in-place
  notification id, and an install that still carries the old
  `notificationsEnabled` value has it migrated into `track_change` exactly
  once (only after the write lands, so a rejected save cannot lose an
  opt-out), after which the config is the only source of truth.
- **Global shortcuts for playback and sync, with a rebinding UI (#676):** two
  app-wide bindings — `CmdOrCtrl+Alt+P` toggles playback, `CmdOrCtrl+Alt+S`
  pauses or resumes sync — that work while the window is hidden, plus a
  Settings card that records a combination, clears a binding, and names the
  reason a combination is refused. Registration is per slot and never fatal: a
  desktop that cannot grab one binding (a Wayland compositor, or a combination
  another application already owns) reports that failure in the card and leaves
  the other binding — and the rest of the app — working. The bindings live in
  `config.json` beside the other settings, so they survive a relaunch, and the
  card's edits take part in the unsaved-changes gate. Both actions drive paths
  that already existed: the shortcuts call the same refresh-aware Spotify player
  policy as the playback commands and the tray, and the same polling lifecycle
  as `start_syncing` / `stop_syncing`, so there is no second implementation to
  drift. While a field is recording, the card releases the grabs — a live grab
  would swallow the key instead of letting it be captured.

- **Track rules can be scheduled, and quiet hours can stop polling (#672):** a
  track rule now carries its own weekday set and time window (empty weekdays =
  every day; the window supports wrap-around like quiet hours, and an end time
  of 00:00 means the end of the day), and the Settings card can reorder rules
  because array order is priority — the first matching rule wins. A quiet-hours
  entry can also carry **Stop polling during this window**: while it is active
  the app makes no Spotify or Teams request at all and touches no write clock,
  then resumes by itself when the window ends (the polling thread is never
  stopped or parked). The paused (`"🎵 Paused"`) and stopped (`"🎵 Nothing
  playing on Spotify"`) status texts are now user-editable in Settings
  (`teams.paused_status_format` / `teams.stopped_status_format`); their defaults
  render exactly as they did in 4.6, and clearing a field restores the default.
  All new fields are additive with serde defaults, so a pre-4.7 config loads
  unchanged.

- **Log rotation and config backup (#673):** the log file is now rotated at a
  configurable size (`logging.max_file_size_mb`, 1–500 MB, default 10) with a
  configurable number of *archived* log files kept (`logging.keep_files`,
  1–20, default 3 — the active log is kept in addition, so the directory holds
  at most `keep_files + 1`), wired into the `tauri-plugin-log` file target and
  editable in a new Settings → Logging card. The same release adds Settings →
  Backup: **Export settings** writes a copy of `config.json` (never the Spotify
  client secret, which is keychain-only) and **Import settings** replaces the
  stored settings from a file — asking first, refusing any document that carries
  a plaintext `client_secret`, clamping out-of-band values, and keeping the
  previous file as `config.json.bak`.
- **Release channel for the updater (#678):** Settings → Updates picks between
  the stable and beta channels, and the banner's candidate is resolved by the
  backend (`check_for_update`) from that choice instead of the plugin's JS
  `check()`, which cannot take an endpoint list. No beta manifest
  (`latest-beta.json`) is published yet, so a beta check falls through to the
  stable release — the fall-through is logged on every check, and the picker
  says so. On beta the immediate download-and-relaunch action is replaced by
  install-on-quit, because the JS path is hard-wired to the static stable
  endpoint in `tauri.conf.json`. A deferred stage that succeeds now also emits
  `update-stage-complete { version }`, so an always-mounted listener can
  notify when an update is ready to install on quit.

- **Tray and app-menu localization (#674):** the tray menu and the native
  application menu render in English, German or French. Every user-visible
  *label* of both surfaces now comes from a Rust string table
  (`src-tauri/src/i18n.rs`) — the app name, the playback symbols and the
  `invoke()`/event error strings stay English, as documented — a parity test
  fails when the three tables drift apart or when a label is hard-coded back
  into `tray.rs`/`menu.rs`, and `set_locale` persists the choice and relabels
  both menus without a restart.
- **Language lives in the config (#674):** `AppConfig::locale` is the single
  source of truth for the UI language. The Settings picker writes it, the
  webview dictionary store reconciles to it as soon as the config has loaded
  (a legacy `localStorage.locale` value is migrated into the config once — and
  only for a config that carries no locale), and the tray and app menu read
  the same field through the shared config write path, so the webview and the
  native surfaces cannot disagree. An unknown tag falls back to English and is
  logged.
- **System theme option (#680):** Settings → Appearance gains a third theme card
  beside Dark and Light. "System" tracks the OS appearance live — switching the
  desktop between light and dark repaints the app immediately, with no restart —
  while an explicit Dark or Light stays pinned and is never overridden by the OS.
  The pre-paint bootstrap resolves the stored preference too, so a System user
  never sees a flash of the wrong theme on launch, and a detached Logs/Settings
  window follows the main window's choice as before.
- **Compact density toggle (#680):** Settings → Appearance can switch the spacing
  and type scale to a tighter variant, persisted like the theme and applied
  before first paint. It is a token-scale override, so every existing component
  follows it; it is independent of the theme, including the new System option.

- **CLI flags (#679):** the binary now answers `--status` (print the sync
  status as JSON on stdout, exit 0), `--sync-once` (run exactly one poll
  iteration — status write included — and exit 0, or 1 with the reason on
  stderr) and `--help`. `--help` and `--status` are handled before any Tauri
  app is built, so they work on a machine with no display: no window, no tray
  icon, no single-instance lock. `--sync-once` gates on a configured Spotify
  client and a Spotify *and* Teams sign-in before it builds anything, and then
  runs the app's own poller in CLI mode — no window, no tray, no deep-link
  registration, no quit-time hooks (it must not clear the status it just
  wrote); like the GUI, that poller needs a display server on Linux, so a
  scripted run on a bare machine goes through `xvfb-run`. Unknown arguments
  keep their previous behaviour — ignored, GUI launches, exactly like
  `--minimized` and `presencejam://` deep links.

- **Snooze from the tray — "pause sync" for 30 minutes, 1 hour or until
  tomorrow (#677):** the tray menu gains a **Pause sync for…** submenu whose
  third preset means the next *local* midnight (never `now + 24 h`, so a snooze
  does not stretch or shrink by the machine's UTC offset), plus **Resume sync
  now** while one is active. The chosen deadline is persisted in UTC
  (`AppConfig::snooze_until`) so a relaunch keeps the snooze. While it is
  active the poller performs **no Spotify or Graph work at all** — it skips the
  iteration before the write clocks are loaded, sleeps at the configured
  maximum interval, leaves the existing Teams status untouched, and resumes by
  itself when the deadline passes (the thread is never stopped or parked); the
  tray's own countdown repaints are cache-only for the same reason. A deadline
  that passed while the app was closed is cleared and logged on the next
  launch. The Dashboard shows a countdown chip with a **Resume now** button, and
  the tray tooltip/status line states the remaining time. `snooze_until` is
  additive with a serde default, so a pre-4.7 config loads unchanged.

- **Frontend coverage ratchet, and tests for the polling driver (#681):** CI's
  `frontend` job now runs `npm run test:coverage` in place of `npm test` — the
  same vitest suite through the v8 provider, over the `src/**` source set (the
  generated `src/lib/types-generated/` output and the two files the provider
  cannot instrument are excluded explicitly, in the config, with the reason),
  failing the job when any of the four measured percentages (statements,
  branches, functions, lines) drops. The thresholds are the numbers measured on
  the tree the branch merges into rather than an aspiration, so the gate can
  only be raised deliberately. The same change adds the first behavioural tests
  for the polling driver's stop/restart handshake and for the process-wide
  write-decision clock and exit snapshot (`polling/loop.rs`,
  `polling/state.rs`), plus a source guard pinning the driver's three
  stop-aware wait sites. Rust coverage tooling stays out of scope in 4.7.0: the
  ratchet is frontend-only.

### Changed

- **The declared MSRV is now machine-enforced (#680):** `Cargo.toml` claimed
  `rust-version = "1.96"`, but a local `cargo fmt` / `cargo check` / `cargo clippy`
  ran on whatever toolchain happened to be installed. A `rust-toolchain.toml` now
  pins the channel to that declared release, so the floor cannot be dodged
  silently. CI keeps its SHA-pinned toolchain action.

- **The architecture docs are now an index plus six subject pages, and the
  docs tree has an entry point (#682):** the 1219-line `ARCHITECTURE.md` was
  split into `docs/architecture/{overview,polling,auth-and-tokens,storage-and-config,tray-and-shell,frontend}.md`,
  with `ARCHITECTURE.md` left as a short index (including a table mapping every
  old anchor to the page that now owns it, so inbound links keep resolving).
  `docs/README.md` indexes every guide by task, `docs/RELEASING.md` documents the
  release chain and its five version-bearing files, the superseded planning docs
  moved to `docs/archive/`, and `docs/link-audit.py` audits every relative link
  and `#anchor` in the tree.

### Fixed

- **Two stale code claims corrected (#697, #698):** the panic hook's comment named
  the pre-#300 macOS log directory (`~/Library/Logs/PresenceJam/`) instead of the
  `app_log_dir()` path carrying the bundle id, and a "wiring note" in `config.rs`
  claimed `lib.rs` still called the log-only secret-migration function when it had
  long since called the `_with_app` variant. Neither changed behaviour; both told
  the next maintainer something untrue.
- **Quit-time Teams cleanup was cancelled by the poller's own exit tail (#684):**
  `polling_loop` resets the write-decision clocks on its way out, and
  `RunEvent::Exit` runs `clear_presence_on_exit` *after* it — so a cleanup that
  decided from those clocks found two `None`s and returned early. Quitting
  mid-song therefore left the `🎵 …` status message and the armed `Available`
  session on Teams, which is the exact outcome #636 exists to prevent. The
  cleanup now reads a process-wide exit snapshot, written by every successful
  status write and presence arm, which neither the session-end reset nor a new
  session clears — Teams keeps showing that status across a stop/start. The
  snapshot also records the manual-status verdict observed on *every* presence
  read — the change-time gate, the paused clear and the due mid-track re-check
  all funnel through one recorder — so quitting never replaces a status message
  the *user* typed with the "Paused" placeholder (the shipped 4.6
  respect-the-manual-status behaviour) — while the app's own armed availability
  session is still cleared.
- **A gated clear was recorded as posted and could never be retried (#686,
  #687):** on the paused-track and no-track paths the byte-identity check ran
  *before* the gate verdict, and the suppressing branch then recorded the
  placeholder as posted although nothing was sent. A quiet window ending — or a
  meeting ending while the track stayed paused — re-ran the same dedup and
  skipped the clear for good. The verdict now comes first, a suppression is
  recorded as a suppression (never as a post), and the paused clear re-evaluates
  its recorded gate on the same re-check clock the playing branch uses. The
  no-track path also owns the gate state now: a gate recorded for a track is
  retired when that track ends (or when the clear is already showing), so
  `presence_gated` can no longer stay true — and the Dashboard chip keep saying
  "you're busy, in a call, or presenting" — above a "Nothing playing" card. A
  suppression with nothing playing is still reported as gated; it just carries
  the no-track marker instead of the finished track's key, and the two early
  returns (no Teams token, `clear_on_pause` off) retire it as well. The paused
  clear also keeps its pre-4.7 no-read fast path: while the placeholder Teams
  shows is the one the pause wants, no rule suppresses the clear and no recorded
  gate has reached its re-check, the outcome cannot change, so the steady pause
  no longer costs a Graph `/presence` GET per poll.
- **A poller that stopped itself never announced it (#688):** the five-strike
  auth exit (and every other thread exit that is not a `stop_syncing`) emitted
  nothing, so the Dashboard mirror stayed on "Syncing" and the tray on "Pause
  Sync" until a restart. The ownership-checked thread-exit point now emits the
  same `sync-stopped` payload the command does, and logs the exit reason —
  gated on whether a stop was actually *requested* (the stored stop sender being
  gone) rather than on `is_syncing`, which an explicit Stop leaves true until
  after the join (that gating emitted the event twice) and a self-terminating
  exit can leave false (that gating emitted nothing at all). Exactly one
  `sync-stopped` per stop, on both paths.
- **Pausing a track was invisible to everything downstream (#689):** `is_playing`
  is not part of the status change key and the stored track was only written on a
  track *change*, so pressing pause left the tray, the sync status and the
  Dashboard reporting the track as still playing. A playback-state change now
  re-stores the observed item and emits `playback-state-changed`.
- **A pause was reported as a stop (#690):** the paused-track clear emitted
  `presence-cleared`, which the Dashboard reads as "nothing is playing". Pauses
  now emit `presence-paused` with the posted status; `presence-cleared` is kept
  for the genuine no-track path.
- **A concurrent manual refresh could resurrect a pre-gate clock snapshot
  (#694):** `run_oneshot` loads the shared write-decision clocks once around its
  whole iteration while the loop loads per iteration, so a refresh that stored
  later wrote back a snapshot taken before the loop's gate decision — silently
  dropping `gated_track_key` and letting the next write through mid-meeting. The
  shared slot is now generation-checked: a snapshot whose generation was
  superseded is discarded and logged instead of resurrecting an old decision.
- **Presence state no longer dies with the Dashboard (#670, #547):** the
  `presence-updated` / `presence-cleared` / `presence-gated` /
  `presence-availability-updated` listeners (plus `presence-paused`,
  `playback-state-changed`, `sync-started` / `sync-stopped`) now live in the
  always-mounted `+layout.svelte` and write the shared store, so a status, gate
  or pause that lands while Settings/Logs/Diagnostics is on screen is no longer
  dropped with the destroyed Dashboard. A mounting Dashboard seeds the status
  preview, the gate chip and the track card from `get_sync_status`
  (`last_posted_status` / `presence_gated` / `presence_paused`, read from the
  poller's session clocks — never re-derived from a fresh API call), and a
  pause now keeps the track card in its paused state instead of reporting
  "Nothing playing".
- **Tray and log-pane hygiene (#671):** the tray's dedup key now includes the
  shuffle/repeat state, so a mode changed in another Spotify client repaints
  the check marks at the next poll instead of showing the wrong mode until an
  unrelated rebuild; the tray consumes the poller's
  `playback-state-changed` event, so a same-track pause moves the Play/Pause
  mark and the status line off "playing" without waiting for the next track;
  the Logs pane releases a `log://log` subscription that settles after it
  unmounts, instead of leaking one listener per visit; and a Teams session
  that could not be persisted (locked keychain, full disk) now surfaces as an
  amber banner in Settings naming the failure and the reconnect that retries
  it.
### Security

## [4.6.0] - 2026-09-16

The largest PresenceJam release since 4.0: a full repository audit produced 90
tracked findings, and the wave that fixed them reworked the config write path,
the reconnect flow, the token store, the polling loop, the tray remote, the
detached windows, the diagnostics snapshot, the release pipeline and the docs —
then added the features those same paths were missing.

### Added

- **Richer status placeholders (#580):** the status template now also substitutes
  `{device}`, `{playlist}` (alias `{context}`), `{progress}` and `{shuffle}` /
  `{repeat}` — every one of them fed by data the polling loop already receives on
  each 200 response, so no extra request, scope or failure mode. Substitution is
  a single pass over a token table, which fixes the old chained-replace
  re-expansion for templates that themselves contain a token.
- **Podcast and audiobook support (#581, #583):** episodes are no longer treated
  as "nothing playing". An episode renders through its own template
  (`🎙️ {show} - {episode}`, plus `{show}`, `{episode}`, `{publisher}`), the tray
  Up Next peek lists them, and the poll request now sends
  `additional_types=episode`. Adverts and unknown item types still map to
  "nothing playing", as before.
- **Tray Shuffle and Repeat toggles (#582):** both are real check-menu items
  driven by the `shuffle_state`/`repeat_state` already present in the poll
  response; Repeat cycles off → context → track and its label names the current
  mode. A non-Premium account or an inactive device leaves the menu showing the
  truth.
- **Rule-driven Teams availability (#633):** quiet hours and track rules can now
  *set* availability/activity instead of only suppressing the status (quiet hours
  take precedence, and a suppression-only rule still moves the presence bubble);
  a status the user set by hand is respected — the loop skips the Teams write
  while it is in force and the Dashboard chip says why; the Available session is
  bounded to real listening and cleared on quit; and the presence gate
  understands an out-of-office/away state, with the chip naming the reason
  instead of showing one generic string.
- **Settings controls for the rule and polling fields (#538):** quiet hours now
  carry a replacement status, the profanity filter takes extra words, and the
  paused-polling ceiling is configurable — each with clamp feedback that mirrors
  the Rust clamp.
- **Log viewer backfill (#595):** the Logs pane seeds itself from the on-disk
  log tail on mount instead of staying empty until the next live event. The read
  is bounded (500 lines / 256 KiB, read from the end of the file) and runs off
  the UI thread; a backfill that lands after the reader has scrolled away does
  not move the viewport.
- **Live update-staging progress and cancel (#590):** install-on-quit now
  streams throttled `update-stage-progress` events and can be cancelled, which
  releases the verified payload instead of pinning it in memory until the next
  quit.
- **Keychain state surface (#560):** a system keychain that is locked or missing
  is now reported as exactly that — "unlock it or install a Secret Service
  provider, your secret is still stored" — instead of being collapsed into "not
  configured", which used to send a fully-configured user back through first-run
  setup.
- **Config quarantine is visible (#537):** when a corrupt `config.json` is
  quarantined, the diagnostics snapshot and the UI now say so and name the
  backup, rather than silently reverting every setting to its default.
- **macOS deep-link re-claim (#628, #66):** the `presencejam://` scheme is
  re-registered as the default handler on every launch through CoreServices
  `LSSetDefaultHandlerForURLScheme` (the plugin returns `UnsupportedPlatform` on
  macOS), closing the scheme-hijack gap that PKCE alone had to cover.
- **i18n formatting and locale convergence (#616, #620):** plural and number
  formatting goes through `Intl.PluralRules`/`Intl.NumberFormat`, the language
  picker converges across webviews the way the theme already did, and
  `<html lang>` tracks the active locale.

### Changed

- **Config writes merge instead of replace (#535, #536, #542):** `update_config`
  applies a field-level patch, `save_config` is documented as the whole-document
  write, and `schema_version` is server-authoritative. The onboarding wizard now
  prefills from the stored config and patches only the fields it owns — a
  returning user routed back through setup no longer loses their quiet hours,
  track rules, profanity settings, poll bounds or logging level (#531).
- **Reconnect re-authorizes without destroying credentials (#554):** Settings'
  "Reconnect Spotify" used to run the disconnect command, deleting the keychain
  client secret and forcing full setup. The destructive path is now a separate
  `disconnect_spotify`, and the reconnect path clears only the session.
- **PKCE bindings are consumed only after a successful exchange (#555):** a
  transient exchange failure no longer burns the single-use launch binding, so
  the retry works.
- **Polling treats only dead credentials as dead (#568):** transient network and
  parse failures no longer count toward the exit that stops polling and opens a
  browser OAuth window; they back off (`min(300 s, 30 s · 2ⁿ)` with jitter) and
  warn. Quiet hours and track rules are now evaluated mid-track and on the
  paused-clear and no-track clear paths (#569, #570), the 429 backoff can never
  sleep below the server's `Retry-After` (#571), and a manual refresh shares the
  driver's write-decision clocks instead of bypassing them (#572).
- **Token store hardening (#561–#566):** one locked AES-key create, serialised
  token persists with a joint snapshot, a keychain tri-state that keeps a live
  session when the keychain merely cannot answer, persist failures that no
  longer discard a successful sign-in, a recoverable corrupt-key path, and the
  shared CAS refresh on both providers.
- **Detached windows behave (#594, #585):** the child capability grants
  `core:window:allow-close` so "Pop back in" works, and close-to-tray is now
  main-window only — a detached Logs/Settings pane is no longer hidden into an
  unreachable zombie.
- **Tray remote correctness (#586–#589, #591, #592):** playback and device
  actions use the refresh-aware token path (with one refresh + retry), the
  Show/Hide arm no longer performs blocking HTTP on the menu-event thread, the
  Pause/Resume label repaints from backend state, `--minimized` is honoured, and
  the tray derives its state from `AppState` rather than a frontend claim.
- **Dashboard and Settings state (#547–#551):** presence preview and the gate
  chip survive a view remount, the notification opt-in reaches a mounted
  Dashboard and a denied permission no longer renders the toggle as on, leaving
  Settings with unsaved edits prompts instead of discarding them, and the
  availability chip is localized and clears.
- **Diagnostics (#598, #602, #603):** `Authorization: Bearer <token>` is masked
  without a length threshold, absolute POSIX/Windows/UNC paths are stripped from
  the failed-update record, the support snapshot is written by the backend and
  reports its real outcome, and two collected fields are rendered.
- **Profanity filter (#578, #579):** scoped leet folds stop `Cox` and
  `Song (Uncut)` from flagging, and the strong-stem continuation list now
  catches `fuckboy`, `fuckface`, `fuckwad` and `shitpost` while `Fukushima`,
  `shitake`, `cocktail` and `Push It` stay clean.
- **Spotify client cost (#576, #577):** one HTTP client per process instead of
  one per request, and the steady-state 304 path no longer allocates a `String`
  it drops immediately.
- **Frontend listener lifecycle (#615):** `useAuthListeners` returns a
  synchronous disposer and tracks disposal itself, deleting five hand-rolled
  destroyed-flag dances (and giving Dashboard and `+page.svelte` one teardown
  helper for their raw `listen()` sites).

### Fixed (build, CI and release)

- **Tag/version consistency (#605):** the release workflow now fails when the
  pushed tag disagrees with `tauri.conf.json`/`package.json`/`Cargo.toml`, and
  the same three-way agreement runs on every PR — the mismatch that would make
  the updater re-offer one version forever can no longer ship.
- **Tagged commits are verified (#606):** the release pipeline runs
  `cargo fmt --check`, clippy `-D warnings`, `cargo test --all-targets`,
  `npm run check` and `npm test` before it builds, so a tag can no longer publish
  an unverified commit.
- **Frontend tests are a real gate (#607):** `npm test --if-present` is gone.
- **Node 24 (#608):** CI and release moved off the EOL Node 20, with `engines`
  aligned and `@types/node` tracked.
- **Job timeouts and packaging (#609, #610, #611, #612, #613):** the `rust` job's
  timeout is no longer below its own cold build, the Homebrew formula refuses
  Intel Macs (it installs an aarch64-only DMG), `withGlobalTauri` is off now that
  nothing consumes `window.__TAURI__`, dead plugin dependencies and duplicate
  capability grants are pruned, and the MSRV is declared.
- **Dependency advisories (#642):** `vitest`/`@vitest/mocker` bumped to the
  patched 4.1.11. The `glib` advisory is *not* clearable by a lockfile bump —
  `tauri 2.11.5` requires `gtk ^0.18` while glib's fix is 0.20.0 — and remains
  tracked.

### Documentation

- **Truth pass (#622–#626, #630–#632):** the log file is documented at its real
  per-platform location (Tauri's `app_log_dir()` appends the bundle id, and
  Windows uses `%LOCALAPPDATA%`), the v4.5.0 status rules and the opt-in desktop
  notifications are documented, the guarded-command count is corrected, the
  dependency attribution tables are re-derived from the manifests, the stale
  line anchors are gone, and `docs/STATE-OF-FEATURES.md` carries a release-smoke
  recipe for its ⚠ Partial rows.
### Known issues

- The `glib` advisory (GHSA-wrw7-89jp-8q8g) is not clearable by a dependency bump:
  `tauri 2.11.5` requires `gtk ^0.18` while glib's first patched release is
  `0.20.0`, so it needs a tauri/gtk-rs 0.20 migration. Tracked in #642.
- LogViewer virtualization (second half of #434) remains deferred.
- Playlist-id matching for track rules (second half of #432) is out of scope —
  it needs playlist context the status response does not carry.
- The two ⚠ Partial rows in `docs/STATE-OF-FEATURES.md` (sign-in persistence
  across a long idle, install-on-quit updates) are implemented and unit-tested
  but still need one live release cycle to be observed end to end; the smoke
  recipe is in that file.
- The dashboard's presence preview survives a remount via a frontend store
  (#547) rather than by promoting the poller's status/gate state into
  `AppState`; the user-visible defect is fixed, the backend-truth variant is
  still open.

## [4.5.2] - 2026-09-16

Follow-up to 4.5.1: a returning user whose Teams session alone needs a sign-in
no longer gets an unsolicited Spotify OAuth window.

### Fixed
- **Reconnect auto-started Spotify OAuth for a healthy session (#530):** 4.5.1
  routes an incomplete-but-configured install to the Reconnect view, and
  Reconnect's mount started `start_spotify_reconnect` whenever the Spotify
  *credentials* were present — `needsSpotify` never meant "the Spotify session
  is dead". A user whose Microsoft refresh token had lapsed while the Spotify one
  was still alive (idle long enough for the 90-day Teams window, not the 6-month
  Spotify one) therefore got a browser sign-in window they did not need. The
  auto-start now requires `SyncStatus.spotify_connected` to be false, via
  `src/lib/utils/reconnect.ts::shouldAutoStartSpotifyReconnect` (the Spotify card
  and its manual Reconnect button are unchanged).

## [4.5.1] - 2026-09-16

Sign-in persistence fix: relaunching after the app has been closed longer than
an access token's lifetime no longer sends a returning user back through
first-run setup.

### Fixed
- **Expired access token at launch forced full re-onboarding (#530):** the
  launch gate validated a locally-expired access token against the live APIs,
  took the unavoidable 401, and reported the session as dead — so every relaunch
  more than ~1 h after the last poll (the access-token lifetime) opened the
  Onboarding wizard and asked for the Spotify Client ID/Secret plus both OAuth
  flows again, even though nothing had been lost. The gate now spends the
  refresh token under the shared CAS guard and persists the result:
  `invalid_grant` (or unavailable credentials) is the only re-auth signal,
  transient failures keep the pre-existing "a flaky network is not a dead
  session" policy, and a locally-fresh token still short-circuits with no
  network call. The now-dead `validate_spotify_token` / `validate_teams_token`
  stale-bearer probes are removed.
- **A dead session was routed to the first-run wizard (#530):** an incomplete
  verdict with the Spotify Client ID + keychain secret still stored now lands on
  the Reconnect view (`src/lib/utils/boot.ts::bootView`), which re-runs the
  OAuth flow with the credentials already on disk instead of re-asking for
  them.

### Fixed (CI)
- **Dependency-audit job was red on every run (#357):** the npm audit step's
  `run` value was a plain YAML scalar containing ` #357`, so YAML ended the
  value at "see" and bash received an unterminated double quote ("unexpected
  EOF while looking for matching `"`") — the npm leg never executed. The value
  is now a block scalar, so the issue reference stays literal.

### Known issues
- The wizard's `finish()` still overwrites the stored config with defaults when
  it is completed by an existing user — tracked as #531.

## [4.5.0] - 2026-09-16

Feature-packed release: quiet-hours + track-based status rules, pending
status posts when the presence gate clears mid-track, detached windows
with theme sync and self-healing badges, one-click redacted support
snapshot from LogViewer, a 24-issue UX copy + accessibility sweep, a
frontend behavior wave with a real vitest harness, 19 Rust test holes
closed with behavioral tests, and CI/docs/deps modernization
(multi-platform legs, secret scan, dep audit, maintained crates).

### Added
- **Status rules: quiet hours + track rules (#432):** `StatusRulesConfig`
  on `AppConfig` (fully additive, serde defaults — pre-4.5 configs load
  unchanged). Quiet-hours entries support wrap-around ranges and ISO
  weekday selection; track rules match artist/title substrings
  (case-insensitive) with optional replacement status flowing through
  the #384 dedup. Rules flow through the presence-gate path with
  mid-track re-evaluation; Settings gains a rules card with weekday
  picker. New track rules default to disabled (no suppress-the-world
  footgun); frontend deep-backfills nested arrays.
- **Pending status posts on gate-clear (#430):** the #380 re-check branch
  falls through to the single late-post write when the presence gate
  clears mid-track, with debounce/keepalive clocks undisturbed.
- **Detached windows: theme sync + self-healing badges (#433, #422,
  #423):** pre-paint theme bootstrap in `app.html` (`?theme=` override +
  stored key + OS fallback, no hydration flash) plus cross-window
  storage sync; zombie detached flags clear with fall-through
  re-create and concurrent-popOut guard.
- **One-click redacted support snapshot from LogViewer (#434):**
  copy-snapshot button sources solely the backend-redacted
  `recent_logs` + version/platform — the live buffer is never pasted.
- **Frontend unit-test harness (#443):** vitest + jsdom +
  @testing-library/svelte with runtime tests (stores, i18n, LogViewer
  mount) running in CI via `npm test`.
- **Multi-platform CI + supply-chain gates (#355, #356, #357):**
  macOS + Windows check legs, gitleaks secret-scan, cargo/npm
  advisory audit.

### Fixed
- **UX copy sweep (16 issues: #451, #452, #454, #456, #457, #458, #459,
  #460, #461, #462, #463, #465, #467, #469, #471, #473):** tone, jargon,
  first-person, casing, dead-end errors, scope banners, and
  gated-presence wording brought in line across en/de/fr.
- **Accessibility + i18n structure (#381, #382, #385, #387, #390, #412,
  #413, #414):** Back-button i18n, labeled manual-URL input, focus
  management with live announcements, devLog discipline, decorative
  Logo silence, PageHeader action names, UpdatePrompt live-region
  roles.
- **Frontend behavior wave (#420, #422, #423, #424, #425, #426, #488,
  #492, #497, #498, #499, #500):** saveConfig BigInt normalization,
  configStore alias removal, t() runtime-miss degradation with dev
  warning, dead-key removal, neutral Reconnect Teams state, blank-page
  notice outside Tauri, xdg-mime fallback diagnostics, real version
  in logs, LogViewer/i18n behavior tests.
- **Rust behavioral tests (19 issues: #468, #474, #477–#485, #489–#491,
  #493–#496):** pure Teams error classifier funnelling all four Graph
  call sites, break-at-exactly-5 provider-scoped test, device-menu
  id edges + log redaction, unminimize on all Show arms, staged-update
  freshness guard, caller-location guard matrix, device-code expiry
  across IPC; three brittle source-text guards deleted and replaced
  with stronger behavioral tests. Deferred with justification: #393 +
  #478 (need a config.rs prod fix not in 4.5), Svelte halves of #489
  + #491 (covered by the frontend harness).
- **Deep-link fallback port:** the minimal-Linux association fallback
  now resolves HOME via `directories::BaseDirs` following the
  dirs → directories 6 migration (#418, #497).
- **Docs + deps (#358–#363, #365, #368, #369, #371, #372, #374, #418,
  #427):** trigger branch, toolchain/MSRV honesty, SECURITY/ARCHITECTURE/
  TROUBLESHOOTING/SETUP/scope-3.3/STATE/CONTRIBUTING accuracy,
  SHA256SUMS honesty note, tightened npm/Tauri pins, rand 0.9.

### Known limitations carried forward
- #393 (config.rs `[MODULE]` log tags) + #478 (its guard test) need a
  config.rs prod fix — open, low priority.
- LogViewer virtualization (second half of #434) deferred; jumpToLatest
  pre-exists.
- Playlist-id matching (second half of #432) out of scope — needs
  Spotify playlist context + extra API budget.

## [4.4.0] - 2026-09-14

Hardening wave: diagnostics redaction closes 10 secret shapes, profanity
folds shut `ph`/`fuk`/`fux`/z-plural evasions with clean controls intact,
Quit paths share one bounded graceful shutdown, click-path Spotify HTTP
moves off the menu-event thread, device menus pin stable ids with live
re-fetch, polling lifecycle recovers cleanly, playback paths share one
refresh policy, and the frontend auth + boot surfaces shed their races.

### Fixed
- **Diagnostics redaction allowlist gaps (#487):** `SECRET_KEYS` gains `passwd`, `api_key`, `code_challenge` and 7 sibling shapes (10 secret shapes closed); single-quote separators, whitespace-gap separators, and opaque JWT-shaped tokens now redact instead of leaking into the support snapshot.
- **Profanity evasions `ph`/`fuk`/`fux`/z-plurals (#377, #470):** `ph` → `f` pre-fold plus `x` → `ck` / `z` → `s` folds under unchanged boundary gating close `phuck`, `fuk`, `fux`, `niggaz`, `bitchez` (incl. case variants); `skillz`, `phone`, `photo`, `Phoenix`, `Fukushima`, `Jukebox`, `Explicit`, `Zombie` stay clean.
- **Tray + menu Quit shared graceful shutdown (#383, #415):** both Quit paths share `request_graceful_shutdown` with an 8 s bounded `is_syncing` drain and unconditional process exit — no more fixed-sleep race, no more surviving process.
- **Click-path Spotify HTTP off the menu-event thread (#386):** all tray/menu playback and device actions run on worker threads so Spotify network latency never blocks the UI.
- **Stable device-id menu ids with live re-fetch (#388):** tray device selection resolves by stable Spotify device id with live refresh; legacy index-based menu items keep working.
- **Show window unminimizes (#391):** showing the main window restores it from minimized before focusing.
- **Startup build-failure log + exit(1) (#417):** Tauri build failures log and exit non-zero instead of panicking.
- **5-strikes provider-specific reconnect event (#389):** polling exit after five consecutive transient failures emits the provider-matching reconnect event, consistent with the `InvalidGrant` arms.
- **Stop-polling no-handle recovery (#395):** the no-handle branch warn-logs and clears the wedged flag while preserving ownership during in-flight joins.
- **Atomic `get_sync_status` snapshot (#398):** related sync state reads under one critical section so the status surface never mixes generations.
- **No-track clear `ExpiredToken` refresh + retry (#455):** `handle_no_track` mirrors `process_track` with a single Teams refresh + retry before reconnect classification.
- **Playback source guards pin all player paths (#464):** every Spotify playback/query command routes through `player_with_refresh` with concurrent-refresh protection; persist-guard bound 8 → 10.
- **Spotify client builder pins for timeout/UA/`client_id` (#444, #446, #450):** test pins force `accounts.spotify.com` builders through `build_spotify_client` (10 s timeout, `PresenceJam/<version>` UA); `client_id` validator mirrors the secret validator (test-only, no prod change).
- **Frontend auth submit guards (#394):** Onboarding in-flight flags set pre-await plus a Reconnect `spotifyReconnecting` flag, so double-clicks no longer start duplicate auth flows.
- **Shared Teams poll mutex (#396):** one `teamsPollMutex` with finally-release at all 4 poll sites; Check-now stays disabled while held.
- **`expiresAt` plumbing (#397):** device-code expiry passed at the layout start site so layout-started flows keep their countdown.
- **HTTPS-only `verificationUrl` (#410):** `isSafeHttpUrl` gates all 3 verification anchors with a span fallback for unsafe URLs.
- **Honest async teardown with observed rejections (#419):** auth-listener teardown is honestly async with no floating promises.
- **Flow-scoped resets (#421):** `resetSpotifyAuthFlow` / `resetTeamsAuthFlow` at all 7 entries — starting one flow no longer wipes the other.
- **Destroyed guards on listeners (#392):** destroyed guards plus late-resolve release on all 3 listener setups.
- **Boot timeout + retry banner (#405):** bounded boot timeout surfaces a retry banner instead of hanging.
- **Diagnostics retry button (#404):** diagnostics surface gains a retry action on failure.
- **Dismiss guard during download/staging (#402):** update dismiss disabled while a download or stage is in flight.
- **Tracked `goToSetup` timer (#408):** setup-navigation timer tracked for lifecycle cleanup.
- **Live Trace tab (#401):** LogViewer Trace tab mirrors the backend level map.
- **PopOut rejection handling (#403):** catch-and-surface on all popOut/popIn sites.

## [4.3.0] - 2026-09-14

Poll-loop correctness wave: track changes inside the debounce window no
longer vanish, the no-track clear refreshes expired Teams tokens, fresh
threads clear stale status once, gated tracks re-check presence mid-track,
and byte-identical statuses skip the Graph write. Plus auth hardening,
config schema versioning with quarantine, the `sonofabitch` profanity gap,
and a LogViewer render-window with scroll stickiness.

### Added
- **Manual status refresh:** new `refresh_status` command runs one full poll iteration on demand (main window only, no-op while sync is idle) with a Refresh button on the Dashboard track card; successful tray transport actions (play/pause/next/previous/transfer) kick a coalesced delayed refresh so Teams catches up ~2 s after a skip instead of waiting for the next scheduled poll.
- **Config schema versioning with unknown-field retention and corrupt quarantine (#379):** `AppConfig` gains `schema_version` (default 1) plus a flattened `extra` map retained across load→save, so unknown future keys survive settings saves; corrupt `config.json` is quarantined to `.bak` with a diagnostics-visible flag and defaults loaded.

### Fixed
- **Diagnostics snapshot always failed:** `get_diagnostics_snapshot` looked up `AppState` but setup manages `Arc<AppState>` — every call panicked with `state() called before manage()`.
- **Tray next/previous failed with 411 Length Required:** empty-body Spotify player POSTs/PUTs now send `Content-Length: 0` via `.body("")`.
- **Debounced track change recorded but never posted (#364, #383):** the debounce check now runs before every side effect; a change inside the 500 ms window parks untouched on a 1 s fixed retry, so the retry re-detects the change and emits/posts exactly once instead of losing short tracks for up to 60 s.
- **No-track clear never refreshed expired token (#370, #388):** the Teams refresh block is now `teams_token_for_write()`, called from both `process_track` and `handle_no_track` — the clear refreshes instead of failing forever.
- **Fresh thread + no-track skipped Teams clear (#373, #391):** a `first_iteration` flag makes a fresh thread attempt one clear on first no-track poll (pre-restart status no longer survives for hours); later idle polls stay no-ops and one-shot refreshes stay silent when idle.
- **Presence gate never re-evaluated mid-track (#380):** the gated branch re-reads presence at most every 240 s on its own `last_gate_check` clock and posts late if the gate cleared; failed re-reads keep suppression (fail-safe).
- **Identical status re-POSTed every cycle (#384):** `last_posted_status` skips byte-identical writes inside a 5-min keepalive; fingerprint changes and lapsed keepalives force-write so Graph expiry never lapses.
- **Spotify exchange hard-failed without refresh_token (#350):** exchange-path `TokenResponse.refresh_token` is `Option`; omission surfaces a precise `token response omitted refresh_token` error instead of a generic parse failure after the single-use code is consumed.
- **Manual-code path destroyed pending auth before validation (#351):** peek-then-validate-then-take — a typo'd paste no longer burns the pending auth, so retrying works.
- **Legacy-plaintext read failed when keychain locked (#352):** legacy branch parses JSON before touching the keychain; the key is fetched only on parse success, and parse/migration share one helper.
- **Client-secret length-only validation (#354):** `validate_spotify_client_secret` enforces the sibling charset plus a 512-char cap at the IPC boundary.
- **Glued `sonofabitch` bypass (#411, #472, #378):** `is_strong_stem` now matches `shit | fuck | bitch`; carve-outs (`mustard`, `peacock`, `cockpit`, `spicy`, `tardy`) stay clean.
- **LogViewer re-render + scroll theft (#399, #400):** 500-entry buffer kept, newest 100 rendered keyed with a showing-X-of-Y note; stickiness captured before push and inside the rAF snap, filter switches share the helper, floating Jump-to-latest button; new `logs.showingOf` + `logs.jumpToLatest` strings in en/de/fr.
- **Stale polling default in SETUP:** polling-interval default corrected 10s → 30s.
- **Nonexistent Disconnect in TROUBLESHOOTING:** token-refresh and Teams-update fixes now say Reconnect (no Disconnect control exists).
- **Presence-gating prose vs mid-track re-check:** ARCHITECTURE polling flowchart + gating section describe the 4.3.0 helpers (`teams_token_for_write`, debounce, keepalive, `last_gate_check`, `first_iteration`).
- **Missing `spotify-secret-conflict` event row:** ARCHITECTURE event table gains the row; `show-about` row restored.
- **Never-re-auth SOF line ref:** STATE-OF-FEATURES points at `teams_token_for_write` (~line 984); 8 new 4.3.0 rows added.
- **Secret validation coverage:** SECURITY documents IPC charset+cap rules and the precise omitted-refresh error.

> **i18n note:** the new `logs.showingOf` / `logs.jumpToLatest` German and French strings are best-effort and need native-speaker review (the `dashboard.refresh*` strings above likewise).

## [4.2.1] - 2026-09-13

Docs-alignment patch: dead outbound links repaired, drifted claims corrected,
and CHANGELOG link hygiene pinned by CI so the file cannot rot again.

### Fixed
- **Scope-3.3 grounding links (#435):** 9 outbound URLs repaired after Tauri v2
  and GitHub Actions docs restructures (tray-icon, deep-link, window namespace,
  artifact-attestations IA).
- **README/USAGE/SETUP/CONTRIBUTING/SECURITY drift (#436, #439, #366, #440, #441):**
  Linux distribute link, polling-minimum 5s floor in both files, repo-pinned
  Tauri CLI note, three-platform log paths.
- **CHANGELOG link hygiene (#437, #438, #442):** 14 missing version link defs
  added, orphan [3.0.1] def deleted, missing ## [2.3.7] section reconstructed,
  def block sorted descending with [Unreleased] first, CI `changelog-links`
  job fails on any future header-without-def.

## [4.2.0] - 2026-09-12

Trust-wave release: expired-but-refreshable sessions no longer force a full
re-auth, device-code sign-ins show a live expiry countdown with one-click
recovery, quit-time deferred updates ask before installing anything stale,
and two secret-hygiene leaks (device-code bearer in logs, absolute log path
in diagnostics) are closed. Spotify HTTP clients are bounded and the
redirect URI is pinned at the IPC boundary.

### Added
- **Never-re-auth refresh-and-retry (#428, #367, #375):** an expired Teams token on status write now gets one `refresh_teams_token` + CAS-commit + persist + single retry before `teams-reconnect-required` is emitted; all six tray/playback commands share the same proactive-plus-one-retry policy, so only `InvalidGrant` (or a failed refresh) asks the user to sign in again.
- **Device-code expiry countdown with one-click fresh code (#429):** Onboarding, Settings, and Reconnect show a live countdown while a device code is valid and swap to an expired state with a Get-new-code button on the existing sign-in path; expired codes are refused at poll time.
- **Quit-time deferred-update confirmation with version check (#431):** Install-on-quit opens a candidate-vs-current confirm surface with install/skip; a stale stage (`staged <= current`) is skipped with a log + marker instead of installing, and a declined stale candidate shows a skipped state with an explicit Install-anyway (`force:true`) override. `allowDowngrades` is now `false`.
- **Keychain secret-conflict prompt (#376):** a legacy plaintext `spotify.client_secret` in `config.json` that conflicts with the keychain value now surfaces a one-time `spotify-secret-conflict` event with a Settings banner and reconnect action; the plaintext is never deleted.

### Fixed
- **Spotify token exchange + refresh had no HTTP timeout (#347):** all Spotify calls go through a shared `build_spotify_client()` (10 s timeout, `PresenceJam/<version>` User-Agent), matching the Teams client.
- **Device-code bearer was info-logged (#348):** the raw device-code response body and both `Err` paths are length-only in logs and errors; receipt logs carry `expires_in`/`interval` only.
- **`redirect_uri` unvalidated at the Spotify IPC boundary (#349):** exact-match allowlist against `SPOTIFY_REDIRECT_URI` (`presencejam://callback`) enforced in `start_spotify_auth` and `start_spotify_reconnect`.
- **Spotify clients sent no User-Agent (#353):** closed as a drive-by of the shared-client fix above.
- **Diagnostics embedded the absolute log path (#409):** snapshot statuses carry only `PresenceJam.log`; the full path stays in local error logs.
- **Vite config tripped `svelte-check` (#501):** removed the unused `@ts-expect-error` directive; no behavior change.

> **i18n note:** the new German and French strings in this release are best-effort and need native-speaker review (see the individual PR bodies).

## [4.1.1] - 2026-09-12

Profanity-filter correctness pass: the matcher no longer censors innocent
words or misses glued compounds, common evasions (separators, leet, Unicode
confusables) are closed, and the placeholder pipeline is hardened. Boundary
tests now cover phrases, not just bare words (#333).

### Fixed
- **Start-anchored false positives (#328):** `cockpit`, `Dickens`, and `Spice Girls` no longer trip the filter; the short-tail auto-flag is now a first-token boundary check.
- **Whitelist compared the whole remainder (#329):** `cocktail bar` and `cocktails` pass; only the first token after the stem is checked.
- **`head` whitelist immunized insults (#330):** `dickhead`/`shithead`/`fuckhead` flag; the whitelist is scoped to `cock`+`tail`.
- **Glued compounds evaded the filter (#331):** `bullshit`/`dipshit`/`horseshit` flag via strong stems needing only a clean right edge.
- **Duplicate-skip fabricated `shiitake` (#332):** stretched matches now require a right-side word boundary.
- **Separator insertion defeated the filter (#334):** `f*ck`/`f.u.c.k`/`f u c k` flag; separator-spanning matches must start and end at word boundaries, so `Push It` stays clean.
- **Leet gaps (#335):** `6`/`8` to `b`, `9` to `g`, `+` to `t`, `(` to `c`, `\/` to `v`, `2` to `i` (`sh2t` flags).
- **Unicode confusables bypassed the filter (#336):** zero-width/format chars are stripped, fullwidth folds to ASCII, and precomposed Latin is table-folded, with no new dependency.
- **Mixed repeat+leet bypass (#337):** `fuu1uck` flags.
- **Word-list gaps (#338):** `asshole`/`tits`/`twat` added as compounds (bare `ass` stays out to protect `class`/`assassin`).
- **Profane placeholder passed through (#339):** the effective placeholder is re-scanned and falls back to the default on hit.
- **`{emoji}` token was case-sensitive (#340):** placeholder tokens now match case-insensitively.
- **Track metadata expanded `{emoji}` (#341):** `{emoji}` substitutes before data fields, so data-inserted tokens survive verbatim.
- **Placeholder default triple-copied (#342):** `config.ts` is the single frontend source, and the Settings preview routes through `filter_status` with a profane-sample toggle.
- **Mid-track config flips left stale statuses (#343):** the change key fingerprints filter+placeholder+format, and the 304 arms force one rewrite.
- **Track metadata leaked into diagnostics (#344):** the track-found log lines are now debug level.

## [4.1.0] - 2026-09-12

A correctness and hardening pass over the 4.0.0 surface: a startup panic on a
truncated credential file, OAuth tokens no longer crossing into the webview, a
retry/re-auth policy that no longer discards a healthy session on a transient
blip, and a documentation sweep that reconciled drifted claims with the code.

### Security
- **OAuth tokens no longer reach the webview (#299):** the Spotify and Teams auth commands return `()` and their completion events carry no payload, so no `access_token`/`refresh_token` value is handed to a caller or broadcast on the event bus.
- **Single-use OAuth state binding routed through constant-time compares (#239):** full-state comparisons go through `pkce::ct_eq`, closing a timing side channel on the CSRF check.
- **Truncated credentials rejected instead of panicking (#294):** `decrypt_tokens` indexed the version byte before its length guard, so a 5-byte `tokens.json` panicked at startup. A malformed file now returns an error and drives re-authentication.
- **Main-window-only guards on 12 sensitive commands (#241):** detached Logs/Settings panes can no longer invoke config, auth, or window-management commands that assume the main window.
- **Unused `opener:default` permission dropped (#240)** from both the detached and default capability sets.

### Fixed
- **Settings save was completely broken (#285):** `structuredClone` in `toSavePayload` rejected the Svelte 5 `$state` proxy with a DataCloneError, aborting every save before IPC. The config is now snapshotted to a plain object first.
- **Clamped config reached disk but not memory (#297):** `save_config` persisted a clamped copy while `AppState` and the frontend store kept the raw input, so a typed `999` was recorded as `30` on disk but polled at `999` until restart. `clamped_config()` is now the single definition of what is persisted, and the command stores and returns it.
- **A transient Teams refresh failure forced a full re-auth (#295):** the `RefreshFailed` arm matched every error, so one 5xx or dropped connection discarded the session and drove a device-code sign-in. Only `invalid_grant` and a rejected access token now force re-auth.
- **Expired Spotify token with a cold keychain cache looped silently (#296):** the refresh path retried every 30 s with no user-visible escape. Missing credentials are now classified as unavailable, routed to reconnect, and counted toward the five-strike threshold.
- **Idle 304 responses discarded the ETag (#242):** the validator was dropped on every unchanged-track poll, so idle polling alternated conditional and unconditional GETs and doubled the request rate. The validator is retained and the pause backoff advances as it does on the 200-body path.
- **The presence gate omitted `focusing` (#254):** the documented Do-Not-Disturb-class state now suppresses status writes like `busy` and `presenting`.
- **Failed exit-time update installs were invisible (#244):** a marker recorded by the staged-update path is now surfaced in Diagnostics on the next launch.
- **Dashboard leaked all ten event listeners when unmounted mid-`onMount` (#287)**, and **sync-toggle failures became unhandled rejections (#289)**; a failed Spotify reconnect in Settings was likewise silent (#288).
- **Auth phase was set on mount rather than on flow start (#286)**, leaving Onboarding wedged in a permanent spinner when credentials were missing.
- **Release re-cut could publish onto the wrong tag's Release (#265)** and collided with the run it was recovering (#266); the Homebrew formula re-render also no-op'd on a stale version line (#268). The re-cut path now resolves and validates the tag once.
- **Max-interval input accepted values stricter than the backend clamp (#243):** its `min` is derived from `clamp_polling`'s effective minimum rather than hardcoded.

### Changed
- **Dependency refresh:** the npm and Cargo minor/patch groups were bumped (8 and 10 packages); Dependabot subjects no longer emit a doubled scope.
- **CI gates:** `cargo fmt --check` is now enforced alongside clippy and the test suite; CodeRabbit and Sourcery reviews are opt-in.
- **Documentation sweep:** drifted claims were reconciled with the code — OAuth scope sets, the `tokens.json`/`config.json` directory split, the 60 s placeholder expiry, the pause backoff ladder, the device-code cadence, the absence of a Disconnect control, Linux artifact filenames, and the dependency credits.

### Note on the 4.0.0 entry
- The 4.0.0 section says i18n was "landing separately (not yet in this history)". That is inaccurate: both i18n commits (`577b047`, `e205fa0`) are ancestors of the `v4.0.0` tag and are present in the published 4.0.0 installers. The entry is left as shipped rather than rewritten; the i18n language picker is part of v4.0.0.

### Added
- **Regression coverage:** the five-strike transient threshold, `status_expiry_str` arithmetic, a previously vacuous guard, profanity case-insensitivity, and 0600-at-creation for `tokens.json`.

## [4.0.0] - 2026-08-23

The scope-3.3 polish wave beyond Stratus: supply-chain and OAuth hardening, a local diagnostics page, silent background updates with install-on-quit, multi-window detach for Logs/Settings, conditional-GET polling, settings/notification UX polish, and a WCAG 2.2 AA accessibility pass. Landing separately (not yet in this history): i18n with an en/de/fr language picker (scope item C6).

### Security
- **Dependency prune (C13):** dropped the last remaining `@tauri-apps/plugin-shell` entry from `package.json` (+ `package-lock.json`) and pruned `tauri-plugin-shell`/`tauri-plugin-store` from `Cargo.lock`; removed their four ACKNOWLEDGEMENTS.md rows and reworded stale comments naming the store crate. No imports existed in Rust or Svelte code and no capability granted shell/store IPC — bundle-size and attack-surface reduction only, no behavior change.
- **Release attestations + manual re-cut (C10):** the release workflow now attests every packaged artifact via SHA-pinned `actions/attest-build-provenance` (SLSA build provenance; `id-token: write` + `attestations: write` scoped to the build job alone, `contents` downgraded to read there). New `workflow_dispatch` trigger with a `tag` input re-cuts an existing `v*` release without retagging; a `resolve-tag` job validates the tag exists and every downstream job consumes its output instead of `github.ref_name`. Full SHA-pinning audit of all `uses:` entries confirmed clean. Verification steps documented in `SECURITY.md`.
- **OAuth state binding hardened to single-use with constant-time compares (C1, defense-in-depth for #66):** `pkce::LaunchBinding` replaces the bare launch-secret slot — it holds the per-launch secret plus a single-use slot with the SHA-256 of the in-flight flow's PKCE verifier, bound at authorize time and validated at callback time (`handle_deep_link` + `complete_spotify_auth_manual`), tying the echoed `state` to the exact code_verifier presented at token exchange. Single-use consumption (`take()` after validation) makes replayed callbacks fail closed, mirroring what RFC 6749 §10.12 requires for authorization codes. Comparisons go through constant-time `pkce::ct_eq` (manual XOR-fold); strict `<csrf>.<secret>` structure check rejects truncated/malformed states before comparison.
- **deps: h2 bumped to 0.4.18**, clearing RUSTSEC-2026-0258.
- **Accepted transitive risks:** quick-xml 0.37.5 (via `plist`) and 0.39.x (via `tauri-winrt-notification`) carry RUSTSEC-2026-0194/-0195. Exposure here is build-time/self-generated XML only (no untrusted XML is parsed at runtime); held pending upstream fixes — documented under `SECURITY.md` → *Accepted transitive risks*.

### Fixed
- **WCAG 2.2 AA accessibility pass (C12):** added a visually-hidden skip-to-content link targeting `#main-content`; raised `--focus-ring` alphas (dark 0.45→0.75, light 0.35→0.90) so the indicator meets 3:1 non-text contrast; `prefers-reduced-motion` now disables decorative pulse animations (badge dot, Playing indicator); fixed failing contrast pairs in both themes — dark: fg-on-accent white→`#0F1226` on accent green (2.59→7.16:1), danger→`#FB8A8A` (5.29:1); light: fg-subtle→`#5A618F` (5.25:1), accent greens darkened so white text reaches 4.91–8.74:1, success/warning/danger/info/accent-text hues darkened to ≥5:1 on their soft backgrounds; fixed contradictory `role="alert"` + `aria-live="polite"` on the playback toast (kept `role="alert"`); verified `role="status"` regions across Dashboard/Diagnostics/UpdatePrompt.

### Added
- **Telemetry-free local diagnostics page (C5):** new `get_diagnostics_snapshot` command collects a support snapshot entirely locally — app/Tauri/OS versions, sanitized config summary, OAuth token metadata only (RFC3339 expiry timestamps + presence flags, never token values), keychain presence flags for both slots, and the last 50 lines of `PresenceJam.log` passed through a defensive second-pass redaction helper. New `Diagnostics.svelte` page (Copy diagnostics / Save to file, `role="status"` feedback) reachable from a dashboard icon button. No network calls anywhere, matching the No Telemetry promise.
- **Silent background update checks + install-on-quit (C3a+C3c):** `UpdatePrompt` re-checks GitHub Releases every ~24h while running (failed silent checks stay console-only, never banner/toast). New "Install on quit" path: `stage_deferred_update` runs its own check + download + signature verification on the blocking pool and holds the verified bytes in managed `PendingUpdate` state; `lib.rs` swaps to `build().run()` with a `RunEvent::Exit` arm that applies the staged update when quitting via tray Quit or app exit. The Windows installer relaunches automatically; macOS/Linux pick up the replaced bundle/AppImage on next launch.
- **Multi-window detach for Logs & Settings (C7):** each pane gains Pop out / Pop back in (VS Code detached-panel style). Child windows are created JS-side via `WebviewWindow` with stable labels `logs-detached`/`settings-detached`, rendered by a new `/detached/[pane]` SvelteKit route; `src/lib/stores/detach.ts` tracks popped-out state (main-window-only) and dashboard nav shows a dot badge + focuses the child instead of navigating. New `capabilities/detached.json` scopes the two child labels to a minimal mirrored permission set; `default.json` gains the runtime window-creation permissions. `+layout.svelte` guards its always-mounted reconnect/auth/update listeners behind a window-label check so detached windows never double-register. The app still boots single-window; tray/show_window, deep-link, and single-instance routing unchanged.
- **Deep-link navigate UX (C2):** after a validated Spotify deep-link callback token exchange the backend emits `navigate` (`dashboard`); after Teams device-code success it emits `navigate` (`settings`) — the app lands on the right view instead of just raising the window. The frontend listener ignores navigation while Onboarding owns the view.
- **Tray polish (C4):** live tray tooltip `Artist — Track (▶|⏸)` updated on each menu rebuild; Play/Pause is now a native CheckMenuItem (checked state from `LAST_PLAYING_STATE`) instead of label-swapped rebuilds; cfg-gated macOS dock badge helper (`set_presence_gated_badge`) wired into the polling loop so the badge reflects presence-gated sync state.
- **Conditional GET for currently-playing polls (C11):** the loop stores the ETag response header from `GET /me/player/currently-playing` and echoes it as `If-None-Match`; a 304 Not Modified becomes a no-op iteration identical to unchanged-track minus JSON parse/format_status/profanity work. Degrades gracefully: no stored validator → unconditional GET, missing header → next poll unconditional (Spotify does not document ETag support; relies only on RFC 9110 conditional-request semantics and is a behavioral no-op if Spotify never sends one).
- **Settings dirty-state + clamp feedback + reset buttons (C9):** unsaved-changes banner driven by a BigInt-safe deep compare of local config vs saved config; inline clamp feedback on the polling min/max inputs mirroring Rust `clamp_polling` semantics (min clamps to [5,30] first, max clamps to [effMin,300]) showing the effective saved value when min > max; per-section "Reset to default" buttons (Presence, Status format, Polling, Appearance).
- **Notification throttle + grouping (C8):** track-change desktop notifications throttled to at most one per 5 seconds (throttled tracks don't claim `lastNotifiedId`); replace-in-place per session via a stable notification id + group tag where the platform supports it; dedup and permission gates unchanged.

## [3.2.0] - 2026-08-22 — Stratus

Comprehensive hardening and UX polish covering 28 issues. Windows auto-update unblocked, main-thread stalls eliminated, token-revocation loop fixed, event contracts made reliable, and docs/build pipeline tightened.

### Security
- **OAuth hijack binding (#66, PR #235):** per-launch 32B secret bound into OAuth `state` as `<csrf>.<launch_secret>` (stored in `AppState OnceLock`), validated in `handle_deep_link`; mismatch → redacted warn + early return. Scheme stays `presencejam://` (macOS cannot runtime-register). `state` composition ~130 chars within limits.
- **Log redaction (#228, PR #235):** all deep-link/auth logs now redact `code`/`state` to `[REDACTED len N]` or 4-char prefix; byte-slice panic fixed via `chars().take(4)`.
- **Capabilities least-privilege (#227, PR #235):** removed `tauri-plugin-store`/`shell` registrations + Cargo deps + capability entries; audited `default.json` to minimal set; `package.json` store removed (lockfile synced).
- **Logging config wiring (#226, PR #235):** `logging.enabled`/`log_level` now applied via `log::set_max_level` after config load (disabled → `Off`, case-insensitive, default `Info`).

### Fixed
- **Windows auto-update 404 (#204, PR #232):** `release.yml` Windows `bundle_path` now uploads renamed `PresenceJam-<tag>.msi` (removed wildcard duplicate) + verification step checks published asset names via `gh api` before generating `latest.json` (advisory option a). Fleet on ≤3.1.0 can now auto-update to 3.2.0.
- **Update-chain checklist (#205, PR #232):** added `docs/windows-update-chain-v3.2.md` with curl/sig verification steps for the stuck Windows fleet.
- **Release concurrency (#206, PR #232):** `concurrency: group: release-${{ github.ref }}, cancel-in-progress: false` prevents retag double-fire.
- **Runner bump (#207, PR #232):** `ubuntu-22.04` → `ubuntu-latest` (24.04) in `release.yml`.
- **Digest mismatch hardening (#208, PR #232):** `digest-mismatch: warn` → `error` on both `download-artifact` steps.
- **SHA256SUMS (#209, PR #232):** release job now generates `SHA256SUMS.txt` (basename) from `artifacts/**/*` and uploads via `--clobber`.
- **CI on main pushes (#210, PR #232):** `ci.yml` now triggers on `push: branches: [main]`.
- **Least-privilege checkouts (#211, PR #232):** `persist-credentials: false` on release checkouts + `winget` job `contents: write` → `read`.
- **README asset table (#212, PR #232):** canonical names `PresenceJam-macos.dmg`, `PresenceJam-linux-amd64.AppImage/.deb`, `PresenceJam-<tag>.msi`.
- **ARCHITECTURE lockfile (#213, PR #232):** `pnpm-lock.yaml` → `package-lock.json`.
- **STATE-OF-FEATURES header (#214, PR #232):** `v3.0.0` → `v3.2.0` + digest rows updated to `error`.
- **Tray lock contention (#217, PR #233):** `cached_devices`/`cached_queue` now snapshot under short lock, drop, fetch outside lock, re-acquire only to store; `update_tray_menu` fetches before `tray_write_lock`, holds lock only around `set_menu`.
- **Play/Pause label staleness (#229, PR #233):** `track_key` now includes `is_playing` so same-track pause triggers rebuild; label flips immediately via `force_tray_refresh`.
- **Tray Pause/Resume dead when Dashboard not mounted (#230, release):** lifted `toggle-pause` listener from `Dashboard.svelte` to always-mounted `+page.svelte` (checks `get_sync_status` then toggles `start/stop_syncing`).
- **Main-thread stalls (#215, PRs #233 #234 #235 #236):** 12 IO-bound commands → `pub async fn` + `spawn_blocking` (`start/stop_syncing`, `app_exit`, `save_config`, playback 7, `start/poll_teams_auth`, `start_spotify_auth`, etc.); `complete_onboarding` made async to await `start_syncing`.
- **Stop/Exit join freeze (#218, PR #234):** `stop_polling_and_join` moved final `join` into `spawn_blocking` with ThreadId ownership check; `app_exit` detaches after grace, preserving #69 drain-first invariant.
- **Token-revocation infinite loop (#219, PR #234):** 401-retry `InvalidGrant` path now clears `*state.tokens.spotify_mut()=None`, persists, emits both `spotify-reconnect-required` + `reconnect-required`, increments `transient_failure_count` toward 5-strikes. Test `test_cas_helper_body_has_no_persist_and_call_sites_persist` updated to 5 sites (2 invalid_grant + 3 refresh-success).
- **Teams device-code 15-min block (#216, PR #236):** `poll_teams_auth` → `async fn` + `spawn_blocking`, `interval.clamp(1,15)`, chunked sleep max 30s, `slow_down` +5s cumulative, terminal errors short-circuit per RFC 8628 §3.5, `expires_in` 900s bound.
- **Dead teams-auth-failed listeners (#223, PR #236):** `teams-auth-failed` now emitted (string payload) from `start_teams_auth_device_code` and `poll_teams_auth` Err paths, matching `listen<string>` in 4 frontend sites.
- **Spotify reconnect only in Settings (#220, PR #237):** lifted `spotify-reconnect-required` from Settings-only to always-mounted `+layout.svelte` (mirrors teams #157), with keychain check → onboarding fallback.
- **Teams re-auth missing in Reconnect (#222, PR #237):** `Reconnect.svelte` now derives `needsTeams` from `teams_connected` and offers Teams device-code re-auth.
- **Playback errors silent (#224, PR #237):** layout-level `playback-error` toast (string payload, auto-dismiss 6s).
- **Autostart optimistic divergence (#221, PR #237):** `set_autostart_enabled` now try/catch with revert + OS-state re-query.
- **Frontend hygiene batch (#225, PR #237):** `show_window`/`open_logs_folder`/`is_spotify_client_secret_set` wrapped, `isPermissionGranted` dead pre-check removed/handled, `preview_status` debounce 300ms + seq guard, `AppConfig` now imports generated `../types` (BigInt `PollingConfig` fields fixed via `structuredClone` + `BigInt`↔`Number` helpers), listener micro-race `onDestroy` guards, `package.json` store removed + lockfile synced; follow-up BigInt clone fix (structuredClone + toSavePayload) and layout `open_external_url` isolation.

### Changed
- **PollingConfig BigInt handling (PR #237 follow-up):** `PollingConfig` `u64` fields remain `bigint` in `ts-rs` but frontend now uses `structuredClone` and converts via `BigInt()`/`Number()` at load/save boundaries to avoid `JSON.stringify(BigInt)` throws.
- **Clippy hygiene (PR #234):** `state.rs` `clone_on_copy` fixed via deref `*thread_id()`.


## [3.1.0] - 2026-08-20

### Fixed
- **Teams device-code fix (PR #202):** request `openid` whenever `profile` is requested (`MICROSOFT_GRAPH_SCOPES = "Presence.ReadWrite Presence.Read openid profile offline_access"`) — Microsoft Entra returns `AADSTS70011` without it, before Conditional Access. Regression test `teams_oauth_profile_scope_also_requests_openid` + DRY `decode_teams_granted_scopes` via constant. Credit: @BigChiefRick #200 (superseded).
- **Onboarding Teams Step 2 empty-URL startup (PR #202):** `connectTeams` used stale derived `teamsVerificationUrl` (`''` on first click) for `open_external_url('')` which threw `validate_http_url` and was caught as generic "Failed to start Teams sign-in" — now uses `response.verification_url` directly, makes opener non-fatal, surfaces `String(e)`.
- **Onboarding manual URL paste silent failure (PR #202):** pasting a URL without `?code=` or with rejected `state` now sets `validationError` instead of console-only logging.
- **Settings save generic error (PR #202):** `handleSave` now surfaces `String(e).slice(0,180)` instead of bare "Failed to save".
- **Settings preview race (PR #202):** `preview_status` invoke now has `.catch(() => previewText='(preview unavailable)')` to prevent unhandled rejection.
- **Polling config hardening (PR #202):** clamp `PollingConfig` on load + save (`default 5-300`, `minimum 5-30`, `maximum clamp(min,300)`, `expiry 0-60`) to prevent hand-edited `0` busy-loop / 429 storm; align Rust `default_min_interval_seconds` 5→10 with frontend store (`src/lib/stores/config.ts:85`); update `config_minimum_interval` fallback 5→10 and test expectations.
- **Dir permissions + durability (PR #202):** `config_dir()` + `tokens_file_path()` now `chmod 0700` after `create_dir_all` (completes 0600 file-mode promise at directory level, issue #135); `atomic_write_json` + `write_tokens_atomic_with_key` now `fsync` parent directory after `rename` (persists directory entry across power-loss, POSIX durability).

### Added
- **Track-change notifications (3.1.0):** optional desktop notification when the Spotify track changes — uses the dormant `tauri-plugin-notification` (capability `notification:default` + `allow-*`), opt-in via **Settings → Notifications** toggle (`localStorage notificationsEnabled`, default off), deduped by `lastNotifiedId`, permission flow via `isPermissionGranted`/`requestPermission`, `sendNotification` with title/artist — album and `album_art_url` icon. Gated to avoid spam.
- **Retry-After http-date parsing (3.1.0):** `parse_retry_after` in `teams.rs` + `spotify.rs` now supports both delta-seconds (`120`) and HTTP-date (`Wed, 21 Aug 2026 12:00:00 GMT`) per RFC 7231 §7.1.3 via `httpdate = "1"` crate, capped at 300s, shared `parse_retry_after_value` helper, `unwrap_or(0)` clock-skew handling, with two new unit tests.

### Changed
- **Polling fallback alignment (PR #202):** `playing_track_sleep` / `config_minimum_interval` now consistently use 10s minimum (was split 5s Rust fallback vs 10s UI).

### Docs
- **SECURITY.md WINGET_TOKEN (PR #202):** correct `fine-grained PAT on microsoft/winget-pkgs` → `classic PAT public_repo + workflow on Carme99/winget-pkgs fork (komac sync-fork)`, matching `release.yml`.
- **CHANGELOG compare link (PR #202):** `Unreleased` now `compare/v3.1.0...HEAD` + add missing `[3.0.0]` tag link (was `v2.9.0`).
- **CI header (PR #202):** `ci.yml` Rust job comment "Does NOT run tests" → "Runs cargo check + cargo test + clippy".

### Dependencies
- **deps(frontend): svelte 5.56.8 → 5.56.9, svelte-check 4.7.4 → 4.7.6 (PR #201).**

## [3.0.0] - 2026-08-09

### Breaking
- **One-time re-auth required for both providers:** the new scope set is not covered by existing grants. Spotify adds `user-modify-playback-state` (tray playback control); Teams adds `Presence.Read` + `profile` (presence features). After upgrading, reconnect Spotify and Teams once from Settings.
- **tokens.json is now encrypted at rest (PR #184):** the token file is AES-256-GCM encrypted, with the key stored in the OS keychain. Migration to the new format is one-way and happens on first read — **old builds cannot read the new format**, so downgrading requires a fresh re-auth.
- **Presence gating is ON by default:** status writes are suppressed while the Teams status is busy/DND, in a meeting, on a call, or presenting. Toggle it off in Settings if you want unconditional writes (#187).

### Added
- **Availability sync opt-in (PR #187):** the availability sync re-arms to Available when a previously-set Available presence is re-set within 5 minutes, and clears on pause.
- **Presence-aware gating (PR #187):** a `getPresence` gate feeds the gating logic, with new `presence-gated` and `presence-availability-updated` events so the frontend stays in sync.
- **Tray playback controls (PR #185):** Play/Pause/Next/Previous plus **Devices** and **Up Next** submenus in the tray menu.
- **Auto-update (PR #188):** `tauri-plugin-updater` wired to GitHub Releases with an update banner in the UI.
- **tokens.json encryption (PR #184).**

### Fixed
- **Polling refresh self-deadlock (PR #183):** a refresh triggered from within the polling iteration no longer blocks the loop.
- **Dependabot security alerts (PR #186):** postcss and quinn-proto bumped to clear the alerts.

### Security
- **tokens.json encrypted at rest (PR #184):** AES-256-GCM, key in the OS keychain; one-way migration on first read.
- **postcss 8.5.26 override + quinn-proto 0.11.16 (PR #186).**

### Docs
- **3.0 sweep:** release research and scope documented in `docs/3.0-release-research.md`.

## [2.10.0] - 2026-08-09

### Added
- **Teams auto-refresh restored (PR #177):** the device-code flow now requests the `offline_access` scope, so Microsoft issues a refresh token — previously Teams tokens died after the ~1h access-token lifetime and forced manual re-auth on every session. Refresh rotation also preserves the existing refresh token when the response omits a new one (#151).
- **Live-stream support (PR #178):** a null `progress_ms` (live/unknown position) now falls back to the default polling interval and sends no status expiry, instead of re-setting a status that expired in 10s (#165).
- **Spotify error classification (PR #175):** `invalid_grant` on refresh is now detected and triggers re-auth (Spotify refresh tokens expire after 6 months) (#160); 429 responses honor the documented `Retry-After` header (#159).

### Changed
- **Teams re-auth in Settings (PR #175):** the device-code flow is fully wired — user code + verification URL shown, browser auto-opened, polling started; `teams-reconnect-required` events are handled at the layout level so they're no longer lost while on the Dashboard (#152, #157).
- **Status-message expiry (PR #178):** `expiryDateTime.dateTime` is sent offset-less with six fractional digits per the Graph schema; pause/no-track placeholders carry a 60s expiry so they self-remove even on quit, and identical writes are gated (#155, #156).
- **403 handling (PR #177, #178):** Forbidden is classified separately from an expired token — a license/permission failure no longer triggers a re-auth loop (#153).
- **Item-type gate (PR #175):** currently-playing responses are gated on `currently_playing_type == "track"` — podcasts and ads no longer appear as "Nothing playing" (#161).
- **Dead code removed (PR #177):** the unused Teams auth-code path (`complete_teams_auth`, `presencejam://teams-callback`, `PendingTeamsAuth`) is deleted — device-code flow only (#158).
- **Manual Spotify fallback (PR #175):** the pasted-redirect-URL path now validates the OAuth `state` parameter (CSRF) and pending expiry, matching the deep-link path (#162).

### Removed
- **Dead Spotify scopes config (PR #175):** `SpotifyConfig.scopes` was never read by the auth flow — the authorize URL is the single source of truth (#163).
- **Unused `User.Read` scope (PR #177):** no Graph call used it; the device-code request is now `Presence.ReadWrite offline_access` (least privilege).

### Docs
- **MS Learn + Spotify alignment batch (PR #179):** 21 commits closing #166–#174 plus the doc halves of #151/#158/#160 — corrected ARCHITECTURE.md diagrams (POST → 200 OK), work/school-only Teams account requirement, status-expiry attribution to the app's own setting, Spotify app-creation walkthrough matching the current dashboard, "Authorization Code + PKCE (confidential client)" labeling, admin-consent claims, and polling call-math figures. Review report committed at `archive/reviews/mslearn-spotify-docs-alignment.md`.

## [2.9.1] - 2026-07-23

### Dependencies
- **deps(ci): bump `actions/setup-node` 6.4.0 → 6.5.0 (PR #144).** Minor via Dependabot weekly batch. Bundles security bumps underneath: `@actions/cache` 5.1.0, undici + fast-xml-parser security overrides. (CI github-actions group.)
- **deps(backend): bump the cargo-minor-and-patch group with 6 updates (PR #146).** `tauri-plugin-store` 2.4.3 → 2.4.4 (patch, iOS scanner fix), `tauri-plugin-log` 2.8.0 → 2.9.0 (minor, adds opt-in `FileOpenStrategy::Rotate` — default behaviour unchanged), `serde` 1.0.228 → 1.0.229, `serde_json` 1.0.150 → 1.0.151, `rand` 0.8.6 → 0.8.7, `tauri-plugin-single-instance` 2.4.2 → 2.4.3. (Backend cargo group.)
- **deps(frontend): bump the npm-minor-and-patch group with 5 updates (PR #145).** `@tauri-apps/plugin-log` 2.8.0 → 2.9.0, `@tauri-apps/plugin-store` 2.4.3 → 2.4.4 (mirror PR #146's Rust-side bumps — Tauri requires Rust ↔ JS plugin version sync), `@sveltejs/kit` 2.69.1 → 2.70.1 (minor; `defineEnvVars` moved to new `@sveltejs/kit/env` package — no impact since PresenceJam doesn't use `defineEnvVars`, runs in SPA mode via `@sveltejs/adapter-static`), `svelte` 5.56.4 → 5.56.6, `svelte-check` 4.7.1 → 4.7.3. (Frontend npm group.)

Patch-level bump because all three PRs are Dependabot minor/patch bumps with no user-visible behaviour changes.

## [2.9.0] - 2026-07-12

### Changed
- **feat(ui): visual refresh — design system, light & dark themes, new brand mark, refreshed app icons.** Replaces the ad-hoc 11-token CSS with a full token system (color, spacing, radius, type, motion). Adds a `<Logo>` Svelte component (`src/lib/components/Logo.svelte`) used in Dashboard header, About, and Onboarding chrome. Adds light & dark themes with a header toggle (round icon button) and a Settings → Appearance picker; `+layout.svelte` side-effect-imports the theme store so persisted themes apply on cold start regardless of which route mounts first. Status badges (Spotify / Teams / Syncing) gain a leading dot, an animated pulse on the active sync state, and a dedicated accent variant. Focus rings moved to `:focus-visible`. Custom scrollbars (WebKit + Firefox). All six components re-skimmed — card padding & border-radius are now sourced from tokens instead of being copy-pasted, log-level filter replaced with a segmented control, Onboarding gets an inline device-code display and the Spotify step supports a manual URL-paste backchannel.
- **feat(ui): regenerate app icons from a single source-of-truth SVG.** New `static/icon.svg` (Spotify-green EQ inside a Teams-purple "presence" pill on midnight background) is fed to `npx tauri icon` which regenerates the full matrix — PNG/ICO/ICNS/iOS/Android — under `src-tauri/icons/`. The previously-shipped amber/teal yin-yang icon is gone. `static/icon.svg` + `static/logo.svg` (full lockup with wordmark) used in README and as the in-app SVG.

### Dependencies
- **deps(backend): bump tauri (PR #138).** Patch via Dependabot weekly batch. (Backend cargo group.)
- **deps(frontend): bump @sveltejs/kit (PR #137).** Patch via Dependabot weekly batch. (Frontend npm dev-dependency group.)

### Removed
- **chore: drop stale brand artefacts.** `logos/_Design a modern desktop app logo for PresenceJam_.png` and `logos/_Design a modern desktop app logo for PresenceJam_ 2.png` (unused AI drafts) deleted. `static/svelte.svg`, `static/tauri.svg`, `static/vite.svg` sample assets removed. README no longer references non-existent `docs/screenshots/*.png` paths.

### Security
- **fix(security): tighten tokens.json + config.json file mode to 0600 (Unix), user-only ACL (Windows) — issue #135 path A.** `src-tauri/src/token_io.rs::write_tokens_atomic` and `src-tauri/src/config.rs::atomic_write_json` now create the temp sidecar with mode 0600 atomically via `OpenOptions::new().write(true).create_new(true).mode(0o600)` (Unix); the subsequent `rename()` preserves the source mode, so the live file ends up 0600 too. Pre-existing loose files are tightened on first read by `read_tokens_at` / `load_config`. Stale `.tmp` sidecars from a prior crash are pre-cleared so `create_new(true)` does not block the next write. This is **file-mode tightening, not encryption**; the file contents remain plaintext JSON. See `SECURITY.md` "Data Storage → File permissions (v2.8.x)" for source-of-truth citations and the A-vs-B decision. Adds two regression tests: `token_io::tests::recovers_from_stale_tmp_sidecar` and `config::tests::test_atomic_write_json_recovers_from_stale_tmp_sidecar`. Existing `test_atomic_write_json_does_not_remove_destination_first` (PR #133) tightened to forbid `remove_file(path)` on the destination while allowing `remove_file(&temp_path)` on the sidecar.

## [2.8.0] - 2026-07-04

### Security
- **fix(security): re-register presencejam:// scheme at every launch (further mitigates #66).** `src-tauri/src/lib.rs` previously called `tauri-plugin-deep-link`'s `register_all()` only on Windows (`#[cfg(windows)]` gate around the existing call site). The plugin's `register` is a no-op on macOS/Android/iOS (returns `Err(UnsupportedPlatform)`) and an effective re-registration on Windows (writes `HKCU\Software\Classes\<scheme>`) and Linux (writes `~/.local/share/applications/<scheme>.desktop` and runs `xdg-mime default`). This change removes the Windows-only gate so Linux also re-registers on every launch, defending against a foreign app pre-registering `presencejam://` to hijack the Spotify OAuth callback. **Windows + Linux coverage only**; macOS remains partially mitigated by #65 (PKCE verifier in AppState only, never on disk, never exposed via IPC — an interceptor can read the `code` but cannot exchange it for tokens). Native `LSSetDefaultHandlerForURLScheme` work for macOS is tracked separately. Does not modify the OAuth `redirect_uri` or `state` parameter — no Spotify re-registration required.

### CI/Build
- **ci: refresh pinned GitHub Action SHAs across ci.yml + release.yml (PR #130).** Bumps `actions/checkout` v4.3.1 → v7.0.0, `actions/setup-node` v4.4.0 → v6.4.0, `actions/upload-artifact` v4.6.2 → v7.0.1, `actions/download-artifact` v4.3.0 → v8.0.1. SHA pinning (PR #68 policy) preserved. **`actions/download-artifact` v8 introduces `digest-mismatch` (defaults to error) — set explicitly to `warn` in both release.yml occurrences as a safer first try; switch to `error` after one clean release cycle.** `ncipollo/release-action`, `vedantmgoyal2009/winget-releaser`, `dtolnay/rust-toolchain`, `Swatinem/rust-cache` deliberately not bumped (stable).
- **deps(frontend): bump `@tauri-apps/cli` 2.11.3 → 2.11.4 (PR #127).** Patch via Dependabot weekly batch. (Frontend npm group — confirms the minor-and-patch auto-update policy.)

### Documentation
- **docs: README and SETUP install instructions no longer pin a specific release version.** Install commands and download links now reference the [latest release](https://github.com/Carme99/PresenceJam-Desktop/releases/latest) instead of stale `PresenceJam-<v>.msi` filenames. (Landed via #131.)

### Tests
- Regression guard `test_register_all_not_gated_to_windows_only` added; uses `include_str!("lib.rs")` to assert `app.deep_link().register_all()` is not gated to Windows alone.


## [2.7.5] - 2026-06-25

### Refactored
- **refactor(frontend): type the 5 invoke<any> / listen<any> call sites (PR #116, #78 part 1).** Replaces 6 untyped invoke/listen sites with typed equivalents matching the Rust-side return shapes. Closes the silent-drift risk: a Rust-side field rename now produces a TypeScript compile error, not a runtime undefined. New interfaces in `src/lib/types.ts`: `SyncStatus`, `DeviceCodeResponse`, `LogPayload`.
- **refactor: error handling consistency (PR #117, #79 items 1+2).** Three sub-changes: (1) drop the silent-failure `eprintln!` in the panic hook (`lib.rs:407`) — stderr is not connected to the user's log file on macOS release builds. (2) Add a `severity` field to the `error` event payload via a centralised `emit_error(app, source, message, severity)` helper; the polling loop's 3 error emit sites now route through it. (3) Gate the Dashboard.svelte red banner on `severity === 'error'` — warnings (transient 401-retry, backoff) no longer alarm-fatigue the user. Includes a `test_error_event_emits_severity_field` regression guard in `polling.rs`.
- **refactor(commands): split commands.rs into 7 per-workflow modules (PR #122, #76, #79).** Extracts the 24 `#[tauri::command]` handlers + 3 helpers from the single 1113-line `src-tauri/src/commands.rs` into a `src-tauri/src/commands/` directory: `config.rs`, `spotify_auth.rs`, `teams_auth.rs`, `sync.rs`, `window.rs`, `onboarding.rs`, `misc.rs`, plus a thin `mod.rs`. The `tauri::generate_handler!` macro in `lib.rs` now references the 7 submodules via globs. Closes #76. Also includes the [CMD.<GROUP>] log tag namespace rename from #79 item 3: each per-workflow file uses a `const CMD: &str = "[CMD.<GROUP>]"` so the log tag differs by command category, making the existing log_tag sweep work easier to grep.
- **refactor: extract OnboardingCache sub-struct with lock encapsulation (PR #118, #80 step 1).** Pulls the 30s onboarding result cache out of the monolithic `AppState` into its own `OnboardingCache` sub-struct. The `lock()` and `invalidate()` methods encapsulate the inner mutex; the field is private. This is the load-bearing pattern for #80 step 2 (Tokens, Polling, PendingAuths, Config).
- **refactor: extract Tokens/Polling/PendingAuths/Config sub-structs with lock encapsulation (PR #120, #80 step 2).** Continues the #80 split: 4 new sub-structs with private inner fields, lock-acquisition methods (`spotify()`, `teams()`, `handle()`, `handle_mut()`, `try_claim()`, `set_syncing()`, `current_track()`, `current_track_mut()`, `stop_tx()`, `stop_tx_mut()`, `get()`, `get_mut()`), and `Default` impls for clippy. `try_claim()` encapsulates the `compare_exchange(false, true, AcqRel, Acquire)` pattern that was raw atomic on `is_syncing` in step 1. The 38/39 pre-existing tests still pass; 3 new regression tests added.
- **refactor: extract poll_once/state/loop modules (PR #123, #72).** Extracts the 1089-line `src-tauri/src/polling.rs` into 4 files: `polling/loop.rs` (thin driver, ~50 lines), `polling/poll_once.rs` (single source of truth for one iteration, with the unified CAS-discard helper `cas_refresh_or_discard<T>` and the unified 401-retry path), `polling/state.rs` (`start_polling`/`stop_polling` thread lifecycle), `polling/mod.rs` (re-exports + `ErrorSeverity` + `emit_error`). Closes all 3 documented drift points: (1) `consecutive_pauses` is now incremented in exactly one place (the `record_no_track_outcome` helper called by both the main `Ok(None)` and 401-retry `Ok(None)` paths); (2) the `error` event is emitted in exactly one place per failed poll (the unified `Err` arm at the bottom of `poll_once.rs`); (3) the CAS-discard re-read dance is shared between Spotify proactive, Spotify 401-retry, and Teams refresh via the `cas_refresh_or_discard<T>` helper, with one canonical log message. 9 regression tests added covering all 3 drift points.
- **refactor: ts-rs build-time codegen for AppConfig + token/track/sync types (PR #121, #78 part 2).** Adds `ts-rs` v12 (`chrono-impl` feature) as a regular dependency. Derives `ts_rs::TS` and `#[ts(export, export_to = "../../src/lib/types-generated/")]` on the wire-shape structs across `spotify.rs`, `teams.rs`, `commands/sync.rs`, and `config.rs`. The generated `.ts` files land in `src/lib/types-generated/` (gitignored, regenerated by `cargo test`). `src/lib/types.ts` re-exports the generated types so existing component imports (`import type { SpotifyTokens } from '$lib/types'`) keep working unchanged. `u64` fields (`TrackInfo.progress_ms`, `TrackInfo.duration_ms`, `DeviceCodeResponse.interval`, `DeviceCodeResponse.expires_in`) override the ts-rs default `bigint` with `#[ts(type = "number")]` because Tauri's serde_json IPC bridge decodes u64 as JS number (f64) at runtime. 5 round-trip regression tests added.

### Fixed (CI)
- **ci(frontend): run cargo test --lib to materialise ts-rs codegen before svelte-check (PR #124, #125).** The `frontend` CI job now runs `cargo test --lib` (with the generated `src/lib/types-generated/` directory cleared first to avoid stale-cache issues) before `npm run check`, so the ts-rs-generated TypeScript files exist when svelte-check runs the type-re-exports from `src/lib/types.ts`. Without this, the Frontend check fails on PRs that introduce new ts-rs types because the `.ts` files are only produced when the test binary runs.

## [2.7.4] - 2026-06-25

### Security
- **deps(npm): pin cookie >= 0.7.0 via package.json overrides (GHSA-pxg6-pf52-xh8x, PR #113).** The vulnerable `cookie@0.6.0` was pulled transitively via `@sveltejs/kit@2.68.0`. A top-level `overrides` block in `package.json` forces resolution to `^0.7.0` across the entire transitive graph. Dev-only (vite/svelte-kit dev server); no production binary impact.
- **security(ci): switch homebrew job to credential helper, document 90-day PAT rotation (PR #114, #68 finish).** The `homebrew` job in `release.yml` previously cloned the tap with `x-access-token:${HOMEBREW_TAP_TOKEN}@github.com/...` — the token leaked into `git remote -v` output, the process listing, and any error log captured by the job. Replaced with a non-persistent `git config credential.helper` that hands the token to git on demand. Added a new "Release Pipeline Token Rotation" section to `SECURITY.md` documenting the rotation procedure, why fine-grained PATs (not classic), and why 90 days.

### Fixed
- **refactor(frontend): type the 5 invoke<any> / listen<any> call sites (PR #116, #78 part 1).** Replaces 6 untyped invoke/listen sites with typed equivalents matching the Rust-side return shapes. Closes the silent-drift risk: a Rust-side field rename now produces a TypeScript compile error, not a runtime undefined. New interfaces in `src/lib/types.ts`: `SyncStatus`, `DeviceCodeResponse`, `LogPayload`.

### Changed
- **refactor: error handling consistency (PR #117, #79 items 1+2).** Three sub-changes: (1) drop the silent-failure `eprintln!` in the panic hook (`lib.rs:407`) — stderr is not connected to the user's log file on macOS release builds, so the panic was invisible. (2) Add a `severity` field to the `error` event payload via a centralised `emit_error(app, source, message, severity)` helper; the polling loop's 3 error emit sites now route through it. (3) Gate the Dashboard.svelte red banner on `severity === 'error'` — warnings (transient 401-retry, backoff) no longer alarm-fatigue the user. Includes a `test_error_event_emits_severity_field` regression guard in `polling.rs`.

### Refactored
- **refactor: extract OnboardingCache sub-struct with lock encapsulation (PR #118, #80 step 1).** Pulls the 30s onboarding result cache out of the monolithic `AppState` into its own `OnboardingCache` sub-struct. The `lock()` and `invalidate()` methods encapsulate the inner mutex; the field is private. This is the load-bearing pattern for #80 step 2 (Tokens, Polling, PendingAuths, Config). Includes 2 regression tests: `test_onboarding_cache_lock_and_invalidate` (exercises the public API) and `test_onboarding_cache_encapsulation_no_direct_state_access` (grep guard against re-exposing the field).

## [2.7.3] - 2026-06-25

### Security
- **fix: per-install keychain namespacing (audit M2).** `keychain.rs:19-34` — `SPOTIFY_CLIENT_SECRET_USER` is now namespaced by the Tauri bundle identifier (`spotify_client_secret:com.presencejam.app`). Side-by-side installs on the same OS user (prod, dev, beta) now get isolated slots. `get_spotify_client_secret` falls back to the legacy unnamespaced slot used through v2.7.2, migrates the value forward to the namespaced slot, and deletes the legacy entry — so existing v2.7.2 users do not have to re-onboard. `has_spotify_client_secret` and `delete_spotify_client_secret` consult both slots (legacy delete is best-effort).
- **fix: strip plaintext Spotify client_secret from config.json on startup (audit Q3).** `config.rs` adds `migrate_legacy_client_secret()`, called from `lib.rs:441` after `load_config`. If `config.json` contains a plaintext `spotify.client_secret` field (legacy ≤ v2.5.0), the value is written into the OS keychain and the plaintext is atomically stripped from the file. Conflict policy: if the keychain already holds a *different* secret, the migration is a no-op (the user is told to Reconnect via Settings) so a multi-install upgrade cannot clobber a working keychain entry.

### Fixed
- **fix(polling): count `SpotifyApiError::Other` toward `transient_failure_count` (audit M1).** `polling.rs:871-886` — the 5-strikes exit-to-reconnect-required previously only counted `RateLimited` and `ExpiredToken`. A reqwest send failure (DNS, TLS handshake, connection refused) or a non-200/204/401/429 HTTP response is wrapped into `Other`; that variant is now treated as transient so a permanent network outage eventually triggers `reconnect-required` instead of looping forever emitting `error` events.
- **feat: actionable keychain error on Linux (audit Q7).** `keychain.rs` adds `keychain_error_help()` / `map_keychain_err()` helpers that wrap every `Entry::new` / `set_password` / `delete_credential` call site. When the keychain is unavailable (no Secret Service daemon, locked `gnome-keyring`, missing `kwallet`), the returned error message points the user at `SETUP.md#linux-keyring` with install commands for the major distros and a `secret-tool` self-check recipe. `SETUP.md` adds a new "Linux: System Keyring Required" section documenting the dependency and the `secret-tool` smoke test. No encrypted-config fallback is added — a working keyring is a hard requirement, by design.
- **fix(frontend): `TeamsTokens.refresh_token` is `string | null` (audit S2).** `src/lib/types.ts:32` was previously typed as `string`, but the Rust side (`teams.rs:57`) declares `pub refresh_token: Option<String>` with `#[serde(default)]` and no `skip_serializing_if` — so the field is always emitted, defaulting to JSON `null` when the Microsoft token endpoint doesn't return one. TS was lying about the wire shape. Spotify's `refresh_token` is a plain `String` on both sides and remains `string`. No frontend code currently reads `.refresh_token` directly, so this is a latent-bug fix with zero call-site impact.
- **fix: forward deep-link argv via single-instance plugin (audit S5).** `lib.rs:340-362` — the `tauri_plugin_single_instance` callback was a no-op log line. Now it (1) raises, un-minimizes, and focuses the existing main window when a second instance launches, and (2) scans `argv` (skipping argv[0] = exe path) for any `presencejam://` URL and forwards it through `handle_deep_link`. macOS deep-link delivery via the plugin's `on_open_url` callback was already wired and is unaffected.

### Changed
- **chore(deps): drop unused `tauri-plugin-process` (audit Q6).** The plugin was registered in `lib.rs:372` and declared in `Cargo.toml:28` and `package.json:23`, but no frontend code imports `@tauri-apps/plugin-process` and no Rust code calls into the plugin's IPC. All three registration points and the `ACKNOWLEDGEMENTS.md` table entries have been removed. No behaviour change; pure attack-surface reduction.
- **feat(macOS): hide dock icon when Start minimized is on (audit Q4).** `lib.rs` setup now calls `app.set_activation_policy(ActivationPolicy::Accessory)` when `start_minimized` is true, and `commands::save_config` does the same on every save (symmetrically setting `Regular` when the user disables it) so the dock icon and menu-bar app menu disappear for tray-only use. No restart required to re-enable the dock icon. The change is `#[cfg(target_os = "macos")]`-gated; Windows and Linux are unaffected.
- **chore: User-Agent version from `CARGO_PKG_VERSION` (audit Q8).** `teams.rs:52` now uses `format!("PresenceJam/{}", env!("CARGO_PKG_VERSION"))` instead of the hardcoded `"PresenceJam/2.0"`, which had drifted since v2.0.0. `CONTRIBUTING.md` adds the rule "User-Agent and any version-stamped payload must use `env!("CARGO_PKG_VERSION")` — never hardcode the version." Spotify's `reqwest::blocking::Client` is unaffected — it doesn't set a User-Agent at all (pre-existing gap, out of scope).

### Chore
- **chore(nits): three mechanical cleanups.** `tauri.conf.json:30` drops the unused `https://api-secure.spotify.com` from the CSP `connect-src` (no Rust code calls it). `teams.rs:78` drops the redundant `serde(rename = "verification_uri")` on `DeviceCodeResponseRaw.verification_uri` (the field is already named that; only the `alias = "verification_url"` is doing real work). New `teams::is_token_expired(&TeamsTokens)` mirrors `spotify::is_token_expired`; the two inline `Utc::now() [<>]= expires_at - 60s` checks at `polling.rs:131` and `teams.rs:548` now call the helpers (the polling.rs import is aliased `is_token_expired as is_teams_token_expired` to avoid shadowing the Spotify one).

### Verified (no code change)
- **Verified: keychain cache priming at startup is race-free (audit Q1).** `lib.rs:406-415` reads the keychain on startup to populate the `OnceLock<RwLock<Option<String>>>` cache before the polling thread's first iteration. Because `keychain::store_spotify_client_secret` (called from `start_spotify_auth` during onboarding) also writes the cache on success, there is no race window where the polling thread could see a stale empty cache after onboarding completes. Left as-is.
- **Verified: tray Show/Hide label regression is fixed (audit Q5).** `tray.rs:158-211` already includes `is_window_visible` in the dedup key (`TrayStateSnapshot = (bool, bool, Option<String>)` for `(is_syncing, is_window_visible, track_key)`); `update_tray_menu` reads `window.is_visible()` at line 200 before computing the label. Per v2.6.4 #71 fix. No code change needed.

## [2.7.2] - 2026-06-20

### Fixed
- **fix(v2.7.2): verifier-flagged nits + release-hygiene catch (#92).** `Settings.svelte:73` log tag rename (`[SETTINGS] start_spotify_auth failed:` → `[SETTINGS] start_spotify_reconnect failed:`) — the catch block is for the reconnect-required listener (added in v2.7.1), not the original auth. `commands.rs:298` idiomatic `let _ = client_secret;` → `_client_secret` at declaration. `Cargo.lock` presence-jam version 2.7.0 → 2.7.1 (missed by the v2.7.1 release commit 856b613).

### Changed
- **chore(v2.7.2): a11y fix + project-wide rustfmt pass (#93).** `Settings.svelte:195` orphan `<label>` (no associated control — the client secret is stored in the keychain) changed to `<span class="form-label">` with a matching CSS rule. Project-wide rustfmt cleanup (was failing on `lib.rs:389/393/396` trailing whitespace — pre-existing rustfmt 1.9.0 internal bug; once stripped, rustfmt's backlog of legitimate reformatting was unblocked). Mechanical reformatting only: import reordering, long log/if/chain calls broken to multi-line. `cargo fmt --check` is now clean for the first time.

### Refactor
- **refactor: delete frontend dead stores, extract shared types (#91).** `src/lib/stores/spotify.ts` and `src/lib/stores/teams.ts` were writable stores that nothing ever wrote to. They also exported three type definitions (`SpotifyTokens`, `TrackInfo`, `TeamsTokens`) used in 4+ places. Extracted the types to new `src/lib/types.ts` and deleted the dead writables. `Settings.svelte` catch-block fallback (`isConnected = $spotifyConnected`) was always reading the never-written `false` default — replaced with explicit defaults.

### CI/Build
- **feat(ci): add Linux (.deb + .AppImage) to release matrix (#94).** Release workflow now builds Debian/Ubuntu (.deb) and AppImage artifacts alongside the existing macOS DMG and Windows MSI. `ubuntu-22.04` runner; Tauri 2's `tauri build` produces both formats in one invocation. No signing required on Linux (unlike macOS Gatekeeper / Windows SmartScreen). Skipped: .rpm, flatpak, snap, arm64. README updated with install instructions and the macOS unsigned-DMG Gatekeeper workaround note.

## [2.7.1] - 2026-06-19

### Fixed
- **fix: Reconnect Spotify flow was permanently broken (#88).** `Reconnect.svelte` and `Settings.svelte` were calling `start_spotify_auth` with `clientSecret: ''`, expecting the backend to read from the keychain. The #67 validator (≥32 chars) correctly rejected the empty string, so the Reconnect button was non-functional in shipped v2.6.4 / v2.7.0 builds. Fix: new `start_spotify_reconnect(client_id, redirect_uri)` IPC that reads the existing `client_secret` from the OS keychain and runs the same PKCE flow. The shared OAuth flow was extracted into a private `run_spotify_oauth_flow` helper so `start_spotify_auth` (writes secret to keychain) and `start_spotify_reconnect` (reads from keychain) share one implementation.

## [2.7.0] - 2026-06-19

### Refactor
- **refactor: dedup auth-listener setup across 3 Svelte components (#73).** Extracted a shared `useAuthListeners()` helper and an `authFlow` Svelte 5 reactive store to deduplicate the 4-event listener block (spotify-auth-complete/failed, teams-auth-complete/failed) across `Onboarding.svelte`, `Settings.svelte`, and `Reconnect.svelte`.
- **refactor: single source of truth for status-format placeholder substitution (#74).** Moved the placeholder substitution for the status-format template into Rust so the Svelte live preview and the runtime polling loop share one implementation.
- **refactor: extract pkce module, dedup helpers (#75).** Extracted the PKCE challenge/verifier generation logic from `spotify.rs` into a dedicated `pkce.rs` module.

### CI/Build
- **ci: pin third-party action SHAs and document token scoping (#68).** All third-party GitHub Actions are now pinned to full-length commit SHAs instead of version tags. Documented the required token scopes for `HOMEBREW_TAP_TOKEN` and `WINGET_TOKEN`.
- **ci: run cargo test and npm check on PRs (#81).** Added a `ci.yml` workflow that runs `cargo test`, `cargo clippy`, and `npm run check` (Svelte type-check) on every PR.

### Deferred
- **#66 (deep-link hijack)** remains deferred to v2.7.1. Per-launch custom-scheme registration (OS-specific) is required for the full fix. Partial mitigation from #65 (PKCE verifier in `AppState` only) is still in place.

### Follow-ups (not addressed here)
- **Reconnect Spotify flow.** `Reconnect.svelte` and `Settings.svelte` pass `clientSecret: ''` which the #67 validator rejects. Pre-existing bug, not introduced by this release.
- **Frontend dead stores.** `src/lib/stores/spotify.ts` and `src/lib/stores/teams.ts` are still present. Tracked separately.

## [2.6.4] - 2026-06-14

### Security
- **security: tokens.json security boundary (#65).** Dropped `"store:default"` from `capabilities/default.json` — the webview no longer has any path to the tokens file. Deleted the `get_spotify_tokens` and `get_teams_tokens` Tauri commands (registered but unused, and a token-exfil endpoint in waiting). Stopped persisting `pending_spotify_auth.verifier` and `pending_teams_auth.verifier` (PKCE verifier + Teams device code) to disk — both are 10–15 min bearer credentials that filesystem-level attackers could read. Replaced `tauri-plugin-store` token I/O with a new `token_io` module that writes `<app-config-dir>/PresenceJam/tokens.json` **atomically** using temp-file + rename + fsync (mirroring the `config::save_config` pattern). A process kill mid-write can no longer corrupt the tokens file and bounce the user back through Onboarding.
- **security: backend input validation at IPC boundary (#67).** Moved the Spotify `client_id` (`^[A-Za-z0-9]{32}$`) and `client_secret` (≥32 chars) regex checks from the frontend to `start_spotify_auth` — a devtools-pasted `invoke()` with arbitrary strings was previously accepted. Hardened `validate_http_url` to reject URLs with no host and with `userinfo` (`user:pass@`). Deleted the non-manual `complete_spotify_auth` command — it accepted `verifier`/`client_id`/`redirect_uri` from the webview unverified, and the manual variant covers all real flows.
- **security: dead Tauri commands + frontend stores removed (#77).** Deleted 7 commands that were registered but never invoked: `open_external` (alias of `open_external_url`), `hide_window`, `get_autostart_enabled`, `get_recent_logs`, `get_config_dir`, `get_current_track`, `complete_teams_auth_manual`. The frontend stores `spotify.ts` and `teams.ts` (writables that nothing ever wrote) are still present — see follow-up below.

### Fixed
- **fix: polling state machine races (#69).** `start_syncing` now drains the previous polling thread via `stop_polling_and_join` **before** claiming the `is_syncing` flag. A fast Stop+Start cycle (within the 2s stop budget) can no longer leave a stale thread running while a new one starts. The OS keychain is no longer hit on every polling iteration: `keychain::get_spotify_client_secret` now caches the secret in a module-level `OnceLock<RwLock<Option<String>>>`, and the polling thread's hot path uses a new `peek_spotify_client_secret` (cache-only). The cache is primed once at app start, eliminating the macOS keychain prompt mid-poll.
- **fix: onboarding cache was never invalidated (#70).** The 30s result cache for `is_onboarding_complete` is now cleared in every token-mutating command (`complete_spotify_auth_manual`, `poll_teams_auth`, `complete_teams_auth_manual`, `reconnect_spotify`, `reconnect_teams`, `handle_spotify_callback`, `handle_teams_callback`). The user is no longer told "onboarding not complete" for up to 30s after a successful reconnect.
- **fix: tray menu concurrent rebuilds (#71).** `update_tray_menu` now skips the full menu rebuild if `is_syncing` and the current track key haven't changed (the polling thread called this on every successful poll; the menu only needs to change when the state actually changes). A module-level `Mutex<()>` serialises the two writers (polling thread + frontend command) so a `set_menu` from one never interleaves with the other.

### Deferred
- **#66 (deep-link hijack) was deliberately not fully fixed in this release.** A per-launch UUID in the redirect URI path was the proposed defence, but Spotify requires exact redirect-URI match in the registered app — a path component breaks the OAuth round-trip. A full fix needs per-launch custom-scheme registration (OS-specific: Windows registry, macOS `LSSetDefaultHandlerForURLScheme`, Linux XDG MIME). The threat is **partially mitigated** by #65: a foreign app that intercepts `presencejam://callback?code=***` can read the code, but cannot exchange it for tokens — the PKCE verifier is in `AppState` only, not on disk, and not exposed via any IPC. Tracked for a follow-up release.

### Follow-ups (not addressed here)
- Delete `src/lib/stores/spotify.ts` and `src/lib/stores/teams.ts` (writables that nothing writes). The verifier flagged these as still present; they're cosmetic dead code at this point, not a security risk. Tracked separately.
- Update `Settings.svelte:7-8` to drop the `import { spotifyConnected } from '$lib/stores/spotify'` and the dead `isConnected = $spotifyConnected` fallback in the catch block. Tracked separately.

## [2.6.3] - 2026-06-10

### Fixed
- fix(race): drop the double-claim on `is_syncing` between `commands::start_syncing` and `polling::start_polling`. Fresh installs could not complete onboarding — every Finish click after a successful Spotify + Teams auth hit `"Polling is already running"` and rolled back to no-sync state. `commands::start_syncing` is now the **sole claimer** of the flag; `polling::start_polling` is a pure thread-spawner that trusts its caller. A source-grep regression guard (`test_start_polling_does_not_claim_is_syncing`) catches a re-introduced `compare_exchange` inside `start_polling`. Closes #60.
- fix(autostart): gate `disable()` on `is_enabled()` to swallow the "key not present" case. On Windows, `RegDeleteValueW` on a missing Run-key entry returned `os error 2` on every `save_config` call when autostart was never enabled (or was removed externally). The plugin no-op path now returns `Ok(())` with an `info!` log and never calls the registry. Closes #61.
- fix(security): truncate the Microsoft Graph token-poll body in debug logs. The full token response (access_token + refresh_token, ~3.5 KB, ~77 min lifetime, `Presence.ReadWrite` + 50+ scopes) was previously written to the log file at `debug!` level. The `truncate_for_log` helper now records only the first 256 chars + byte count — enough to recognise the error envelope shape, not the credential. The truncation is applied at every `raw_body` interpolation in `teams.rs`: the three success-path debug logs, the three `info!`-level request-body logs, and the eight user-facing error format strings used by token parse failures, device-code failures, and unknown error fallbacks. A second pass hardened the helper against the UTF-8 panic risk at byte 256 (now cuts at a char boundary via `char_indices().nth(256)`), with four unit tests covering the under-limit, ASCII-boundary, multibyte-boundary, and truncation cases. Closes #62.
- fix(ui): make the build version reflect the actual build in both the About panel and the main page footer. The Vite `define` used a bare `__APP_BUILD__` token that esbuild's `define` plugin only matches as a top-level identifier; the consumers read `import.meta.env.__APP_BUILD__` (a member expression), which esbuild never matched against the bare-token define. Result: both surfaces had been hardcoded-fallback'd since 2.6.0 (the v2.6.1 "fix" was a prettier fallback string, not a real fix). Switched to the canonical `import.meta.env.VITE_APP_BUILD` path-based define, swapped `||` for `??` in both consumers (so an empty version doesn't fall through to the dev-build label), and used `'dev build'` as the footer fallback (more honest than the previous hardcoded `'2.6.0'`). The build version is also logged to the DevTools console at boot for faster stale-install triage. Closes #63.

Closes #60 #61 #62 #63

## [2.6.2] - 2026-06-09

### Chore
- chore(release): re-submit to winget. v2.6.1 winget submission got rejected at validation because the manifest pointed to the v2.6.0-named MSI (deleted when the v2.6.1 MSI was uploaded). The winget-releaser action's `komac update` skips on ANY existing PR for the version (open or closed), so closing the broken PR didn't help — only a version bump produces a fresh submission. No source changes; identical binaries as v2.6.1.

## [2.6.1] - 2026-06-09

### Fixed
- fix(ui): show build date in About panel as ISO date instead of Unix epoch milliseconds. The previous `${pkg.version}.${Date.now()}` format produced strings like `2.6.0.1749350400000` in the About panel; now shows `2.6.1 (2026-06-09)`.

### Chore
- chore(docs): condense the stale `retention_days` historical NOTE in `src/lib/stores/config.ts` from 4 lines to 1. Field was removed in v2.6.0 (PR #49, GH #13); the 4-line block was carrying its own weight as removed code rather than a note.

## [2.6.0] - 2026-06-08

### Security
- fix(security): use HTTPS for Authenticode timestampUrl (#28, PR #44)
- chore(security): strip 12+ unused Tauri capabilities (#29, PR #44)

### Fixed
- fix(race): Spotify token-refresh lost-update race (#35, PR #43)
- fix(race): Teams token-refresh lost-update race (#36, PR #43)
- fix(race): apply CAS guard to 401-retry refresh (#PR #43)
- fix(polling): close if_committed block in 401-retry CAS guard (PR #43 follow-up)
- fix(config): wire polling interval config fields; remove dead retention_days (#37, PR #45)
- fix(polling): thread configured default_interval_seconds into pause_backoff (PR #45 follow-up)
- fix(polling): reset consecutive_pauses before debounce early-return on track resume (PR #45 follow-up)
- fix(ux): is_first_poll guard prevents legitimate presence-clearing on app start (#39, PR #45)
- fix(lifecycle): wire polling-thread-panicked and reconnect-required listeners in frontend (#33, PR #44)
- fix(oauth): re-check pending auth expiry at submit time (#34, PR #44)
- fix(perf): use spawn_blocking for OAuth callback HTTP calls (#42, PR #46)
- fix(perf): distinguish panic from cancellation in spawn_blocking error messages (PR #46 follow-up)

### Changed
- refactor(state): use AtomicBool for is_syncing flag (#32, PR #44)
- refactor(cmd): make is_onboarding_complete async with 30s result cache (#41, PR #47)
- perf(api): pause-aware exponential backoff in polling loop (#38, PR #45)
- perf(api): validate_*_token checks local expires_at before network call (#40, PR #45)
- refactor(cmd): extract ONBOARDING_CACHE_TTL as a named constant (PR #47 follow-up)

### Chore
- chore(deps): drop unused tokio dependency (#30, PR #44)
- chore(build): commit Cargo.lock for reproducible builds (#31, PR #44)

### Cleanup (outstanding issues)
- chore(security): migrate Spotify client_secret to OS keychain (closes #9, PR #49)
- chore(logging): demote entry/exit logs to debug level (closes #12, PR #49)
- fix(config): remove retention_days from Rust/TS (closes #13, PR #49)
- refactor(commands): consolidate get_*_tokens via shared helper (closes #16, PR #49)

## [2.5.0] - 2026-05-30

### Fixed

- Teams refresh token rotation — now preserves existing refresh token when Microsoft doesn't return a new one
- Config atomic write on Windows — uses backup-and-rename pattern instead of unsafe remove-then-rename
- Polling config defaults aligned between TypeScript (10s) and Rust (was 5s, now 10s)
- Manual URL paste error now displays to user instead of silently spinning
- Polling config interval fields removed (were dead code — engine uses hardcoded constants)
- Over-permissioned Tauri capabilities — 5 unused permissions removed
- Version string in vite.config.js now reads from package.json dynamically
- Clippy warnings fixed (needless_borrow, manual_clamp x2)
- Quit handler now logs exit failure instead of silently discarding Result
- Stale config.tmp files cleaned up on startup
- Auth callback expiry now checked at callback time (defense-in-depth)
- Token length removed from production logs (downgraded to debug)
- Clear-on-pause now sends "🎵 Paused" placeholder instead of empty string
- Tray menu builds partial menu on item failure instead of aborting entirely
- npm audit: 5 vulnerabilities fixed (2 high, 2 moderate, 1 low)

### Improved

- Tray menu separator logic simplified — no double separators when idle
- User-Agent now reports actual app version from CARGO_PKG_VERSION
- Auth callback expiry check added for both Spotify and Teams
- AssertUnwindSafe in polling loop now has safety comment
- Log retention enforcement added — deletes logs older than configured retention_days

### Removed

- Dead Credentials struct and load/save functions (~132 lines)
- Dead start_spotify_auth() function (unused — command generates its own PKCE)
- Dead frontend token stores (spotifyTokens, teamsConnected) and unused Settings imports

### Security

- Capabilities reduced to minimum required permissions
- Token metadata no longer logged at info level


## [2.4.2] - 2026-05-05

### Fixed

- **is_first_poll guard brace placement** — tightened indentation of the `if !is_first_poll` block around `clear_teams_status_message` in `process_track` so the control flow is readable
- **Inconsistent event payload conventions** — standardised all polling-path event emissions (`reconnect-required`, `spotify-reconnect-required`, `teams-reconnect-required`) to use `serde_json::json!(null)` instead of bare `()` tuples, matching the existing `polling-thread-panicked` payload shape
- **is_syncing wedge on spawn failure** — `start_polling` now resets `is_syncing` and clears `stop_tx` in the `map_err` path when `thread::Builder::spawn` fails, preventing future `start_polling` calls from being permanently rejected

- **B1: Flicker on startup** — `handle_no_track` now skips on first poll to avoid clearing Teams status before any track was ever set; sends "🎵 Nothing playing on Spotify" instead of empty string
- **B3: "Unknown" status message** — `clear_teams_status_message` now receives a human-readable placeholder text instead of empty string
- **B4: Duplicate polling thread** — `start_polling` now guards against spawning a duplicate thread using a `stop_tx.is_some()` check in addition to the `is_syncing` lock
- **is_onboarding_complete: Non-401 errors treated as valid** — RateLimited (429) → valid; all other errors → invalid (was incorrectly treating all errors as valid)
- **complete_onboarding: Missing tokens accepted** — now returns error if Spotify or Teams tokens are missing instead of always succeeding
- **refresh_spotify: State updated after persistence** — AppState tokens now updated before persistence; if persistence fails the error is returned rather than silently consumed
- **onboarding Teams auth: stale error not cleared** — `connectTeams` now clears `teamsAuthError` before starting new auth; `pollTeamsAuth` now guards against empty `teamsDeviceCode`
- **R2: Infinite retry on transient failures** — polling loop now tracks `transient_failure_count` (max 5); after 5 consecutive 5xx/network failures, exits and emits reconnect-required event
- **R5: Polling thread panic kills loop silently** — `start_polling` now wraps the polling loop in `panic::catch_unwind` with proper downcast logging; emits `polling-thread-panicked` event on panic so the frontend can react
- **is_first_poll never flipped on track-playing first poll** — `is_first_poll` flag now reset to `false` on `Ok(Some(track))` path as well, ensuring `clear_on_pause` guard fires correctly from the first poll onward
- **transient_failure_count incremented for non-transient errors** — counter now only increments for `RateLimited` and `ExpiredToken` variants; auth/Other errors are non-transient and do not contribute to the retry limit
- **transient_failure_count not reset on Ok(None)** — counter now resets to 0 in the `Ok(None)` arm so any successful poll (even with no track) breaks the failure streak
- **Auth errors not displayed to user in connectSpotify** — `connectSpotify` catch block now sets `spotifyAuthError` so backend errors like missing credentials are visible to users
- **Missing closing paren in redirect URL placeholder** — `Onboarding.svelte` redirect URL input placeholder now correctly ends with `...)"` instead of truncated `"`
- **R7: Empty client_id/client_secret accepted** — `start_spotify_auth` now rejects empty credentials early with a clear error
- **Redirect URI: wrong URL in onboarding instructions** — onboarding step 3 now says `presencejam://callback` instead of `http://localhost:43210/callback`
- **HTTP body errors silently dropped** — `unwrap_or_default()` on `response.text()` in `spotify.rs` and `teams.rs` now properly propagated as errors instead of discarded
- **Spotify auth errors silently swallowed** — `handleManualUrlPaste` and `connectSpotify` now display errors to user via `spotifyAuthError`; stale errors cleared on retry

### Security (assessed — no code changes)

- **S2: CSP unsafe-inline** — required for Svelte scoped styles; cannot be removed without rearchitecting CSS handling
- **S3: redirect_uri sent from frontend** — always sends `presencejam://callback` which is in the allowlist; defended
- **S4: OAuth scopes hardcoded** — validated by Spotify's OAuth server at runtime; low risk for desktop app
- **L1: Teams device code flow CSRF** — device code flow is CSRF-resistant per NIST 800-63C; not applicable
- **L2: PKCE verifier in tauri-plugin-store** — store uses OS keychain encryption (DPAPI/Keychain); acceptable
- **L3: open_logs_folder file://** — path is `app_log_dir()` (OS-controlled app directory); not user-controlled

### Already correct (confirmed)

- **R3: pending_auth lost on crash** — already wired in `lib.rs`; auth state survives page reload
- **R4: profanity_filter not wired** — already confirmed wired; `process_track` calls `filter_profanity()`
- **R6: polling drift** — both Spotify and Teams polled in same single loop; cannot drift independently

## [2.4.1] - 2026-04-28

### Fixed

- Settings: reconnect buttons now properly trigger auth flow when clicked (were silently failing before)
- Settings: show "Reconnecting..." state while auth is in progress
- Polling: Teams token now auto-refreshes when expired (similar to existing Spotify behavior)
- Dashboard: "Go to Setup" checks for both client_id AND client_secret before routing to reconnect vs onboarding
- Reconnect: checks for both credentials before allowing reconnect; auto-start only when credentials exist
- Version: corrected version strings to 2.4.1

## [2.4.0] - 2026-04-27

### Added

- `SETUP.md` — First-time setup guide: installing the app, registering a Spotify Developer app, connecting Teams, file locations, uninstalling
- `USAGE.md` — Day-to-day guide covering the system tray, dashboard, settings, log viewer, and common tasks

### Changed

- `README.md` rewritten as entry point — shorter, no duplication, links to all docs
- `CONTRIBUTING.md` — project structure section removed (now in ARCHITECTURE.md), references updated
- `CLAUDE.md` — stripped to conventions and key files only; duplicated tech stack and feature list removed

### Removed

- `BUGFIX_TRACKER.md` — moved to GitHub Issues; no longer ships with the repo

### Fixed

- Polling: interruptible stop channel replaces thread::sleep — tray freeze on pause is now instant (fixes #10)
- Polling: `get_sync_status` validates tokens via real API calls, emits reconnect-required events on failure (fixes #11, #12)
- Config: `clear_on_pause` now respected — Teams status only cleared when Spotify pauses if user enabled it (fixes #4)
- Config: `start_minimized` properly wired to Rust `TeamsConfig`, app window hides on startup when set (fixes #5)
- Config: `launch_at_login` moved to `AppConfig.autostart`, binding fixed to `localConfig.autostart`, syncs to OS autostart manager (fixes #6)
- Polling: refreshed Spotify tokens now persisted to tauri-plugin-store so they survive app restarts (fixes #8)
- Deep links: Windows deep link registration now runs in release builds (was debug-only) (fixes #9)
- Onboarding: `is_onboarding_complete` validates tokens via API calls instead of just checking presence (fixes #10, #12)
- Tray: initial tray menu now reflects actual sync state via immediate `update_tray_menu` call (fixes #11)
- Sync: `start_syncing` TOCTOU race fixed by acquiring write lock before checking `is_syncing` (fixes #14)
- OAuth: redundant `client_id` removed from `refresh_spotify_token` form body (was doubled in Basic auth) (fixes #19)
- Tray: tray menu updated after each track change via polling loop call to `update_tray_menu` (fixes #24, #25)
- Tray: `update_tray_menu` errors now logged at warn! level instead of silently ignored (fixes #7)
- Polling: `progress_ms` corrected by elapsed time since last poll to prevent stale position data (fixes #13)
- Onboarding: placeholder OAuth URL replaced with real Spotify app setup instructions (fixes #15)
- Frontend: Dashboard now handles `sync-started`/`sync-stopped` events from backend (fixes #16)
- Polling: 500ms debounce added to prevent Teams status flicker on rapid track changes (fixes #17)
- Quit: redundant quit handler thread removed — `on_window_event(CloseRequested)` handles it (fixes #18)
- LogViewer: wired to `tauri_plugin_log` Webview target, listens on `log://log` event (fixes #21)
- Auth: pending Spotify/Teams auth state persisted to store with expiry, recovered on startup (fixes #22, #23)
- Config: `save_config` now holds config write lock for entire read-modify-write to prevent race (fixes #26)

### Developer

- Frontend: removed unused `isSyncing` store from `app.ts` — stores are actively used, not dead code (note: Bug 20 stores are actually the navigation backbone and were correctly preserved)

## [2.3.7] - 2026-04-27

### Fixed

- Spotify auth: crash recovery now properly restores pending OAuth state from persistent store on app restart (fixes #1)
- Teams auth: proactively refresh Teams token before use in polling loop to avoid 401 errors mid-session (fixes #4)
- Config: `start_minimized` now properly wired — app window hides on startup when configured (fixes #7)
- Config: `clear_on_pause` now functional — respects user setting when pausing Spotify playback (fixes #6)
- Onboarding: Spotify client ID/secret now validated before initiating auth (min 20 chars) (fixes #19)

### Developer

- Frontend: replaced ~130 verbose `console.log` calls with `devLog()` utility that only outputs in development builds — production builds are no longer polluted with dev traces

## [2.3.6] - 2026-04-24

### Added

- Application menu bar with File, Edit, View, Help menus (macOS/Windows)
- Dynamic tray menu that updates based on sync state (Pause/Resume toggles automatically)
- Build number displayed in bottom-right corner of app window (injected at build time)
- About dialog accessible from Help menu

### Fixed

- Duplicate tray icon: removed automatic tray icon from tauri.conf.json (was conflicting with manual setup)
- Tray icon now properly displays in macOS menu bar
- Left-click tray: now shows window via tray-click event (not automatic menu popup)
- Tray menu label now refreshes after show/hide toggle
- Back-to-back separators fixed when no track is playing

### Changed

- `update_menu_state` command renamed to `update_tray_menu_state` for clarity

## [2.3.5] - 2026-04-23

### Fixed

- Teams auth: `pending_teams_auth` now populated during device code flow, fixing `complete_teams_auth_manual` (closes #8)
- Onboarding: `is_onboarding_complete` now checks both Spotify and Teams auth status (closes #11)
- URL validation: `open_external_url` and `open_external` now reject non-http(s) schemes (closes #14)
- Polling: retry intervals now include +/- 20% jitter to prevent thundering herd (closes #17)
- Polling: HTTP requests have 10s timeout, stop_syncing bounded to 2s (partial fix for #10)

### Security

- CSP: replaced broad `*.microsoft.com` wildcard with explicit `login.microsoftonline.com` and `graph.microsoft.com` (closes #15)
- URL commands: only http/https schemes allowed, preventing javascript: and file: attacks

### Documentation

- Token loading duplication in commands.rs documented as intentional (closes #16 - won't fix)

## [2.3.4] - 2026-04-12

### Fixed

- Memory leak: event listeners not cleaned up on component unmount (Onboarding)
- Polling: 401 responses now trigger token refresh instead of silent failure
- Config: default max polling interval now 60s (was incorrectly set to 10s)
- Config: atomic file writes prevent data loss on save failure
- Config: Windows rename fix — removes destination file before rename to prevent failure when file exists
- Auth: CSRF state now properly verified on Spotify OAuth callback
- Auth: CSRF state persisted to store for crash recovery
- Shutdown: polling thread now properly stopped on app quit
- UI: buttons no longer allow double-click during async operations
- UI: error messages now properly display instead of "[object Object]"
- Polling: stale error in retry path now correctly emitted to frontend
- Polling: `get_spotify_credentials()` helper removes credential extraction duplication
- Polling: `SpotifyApiError::RateLimited` errors get 60s backoff instead of 30s

### Security

- CSRF protection now functional for Spotify OAuth flow
- Credentials file writes now atomic (prevents corruption)

## [2.3.3] - 2026-04-12

### Fixed

- Clear validationError when connections complete and fix log placement

## [2.3.2] - 2026-04-12

### Fixed

- No functional changes — re-merged PR #4 (fix/bugfixes-2.3.1) onto updated main

## [2.3.1] - 2026-04-11

### Fixed

- Proper async cleanup of event listeners in Onboarding (prevent memory leaks)
- Validate connections before finishing onboarding
- Correct toggle bindings in Settings.svelte
- Align polling interval defaults with Rust backend
- Display error events to user in Dashboard
- Add validation in extractCodeFromUrl
- Store setTimeout reference for proper cleanup in Settings

## [2.3.0] - 2026-04-12

### Added

- Profanity filter for Spotify track status (`profanity_filter` toggle in Settings)
- Customizable profanity placeholder text (`profanity_placeholder`) with `{emoji}` token support
- Leetspeak normalization (1→i, 3→e, $→s, @→a, 0→o, etc.) and repeated-char collapse
- Word-boundary detection to avoid false positives (class, assassin, cocktail, etc.)
- Safe default placeholder: "Currently Listening to Spotify"

### Changed

- `config.teams.clear_on_pause` field restored (was dropped during serde round-trip)
- Logging: profanity filter no longer logs original profane status (security hardening)
- Polling: added TODO note about future refactor to filter raw Spotify fields before formatting

### Fixed

- `matches_at_pos` boundary tracking: was skipping arbitrary chars instead of only repeated chars
- `at_end` match: now validates left boundary before detection (peacock/cock false positive)
- Config test: uses `profanity::safe_placeholder_default()` instead of hardcoded literal
- Frontend TS config: added NOTE that Rust is canonical source for placeholder default

## [2.2.0] - 2026-04-11

### Added

- macOS support (Apple Silicon build)
- GitHub Actions CI/CD pipeline for automated releases
- Automatic builds for Windows (.msi) and macOS (.app zip) on tag push

### Changed

- Version bumped to 2.2.0 for macOS release

## [2.1.0] - 2026-04-11

### Fixed

- Config persistence: Load saved Spotify/Teams tokens and config on app startup
- Reconnect flow: Added `reconnect_spotify` and `reconnect_teams` commands to re-authenticate
- Reconnect now properly clears persisted tokens from store (not just in-memory state)
- `get_sync_status` now validates client_id presence
- Settings UI: Removed non-functional Teams Client ID field
- Spotify redirect_uri normalized to `presencejam://callback` in frontend config
- Emit error handling in reconnect commands (errors are now logged vs silently ignored)

## [2.0.0] - 2026-04-09

### Added

- Tauri 2 + Svelte 5 + TypeScript rewrite (completely new codebase)
- System tray integration (minimize to tray, tray menu with Show/Pause/Quit)
- Deep link support (`presencejam://callback`) for OAuth flows
- Spotify PKCE OAuth authentication
- Microsoft Teams Device Code flow authentication
- Smart polling that sleeps until track ends (no wasted API calls)
- Automatic status clearing when Spotify pauses/stops
- Token refresh handling for both Spotify and Teams
- Configurable status format with `{artist}`, `{track}`, `{album}`, `{emoji}` placeholders
- Polling interval configuration
- Launch-at-login via Windows registry
- Single-instance enforcement (prevents multiple app windows)
- Log viewer in-app (daily rotating logs, 30-day retention)
- Per-window CSP policy

### Changed

- Completely new desktop app architecture (Rust backend + Svelte frontend)
- Status message expiry set to track end time + 10s buffer
- Teams device code auth instead of browser redirect
### Removed

- PowerShell script version — this is a full rewrite
[5.0.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.7.0...v5.0.0
[4.7.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.6.0...v4.7.0
[5.0.1]: https://github.com/Carme99/PresenceJam-Desktop/compare/v5.0.0...v5.0.1
[5.1.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v5.0.1...v5.1.0
[6.0.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v5.1.0...v6.0.0
[Unreleased]: https://github.com/Carme99/PresenceJam-Desktop/compare/v6.0.0...HEAD
[4.6.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.5.2...v4.6.0
[4.5.2]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.5.1...v4.5.2
[4.5.1]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.5.0...v4.5.1
[4.5.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.4.0...v4.5.0
[4.4.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.3.0...v4.4.0
[4.3.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.2.1...v4.3.0
[4.2.1]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.2.0...v4.2.1
[4.2.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.1.1...v4.2.0
[4.1.1]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.1.0...v4.1.1
[4.1.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/Carme99/PresenceJam-Desktop/compare/v3.2.0...v4.0.0
[3.2.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v3.2.0
[3.1.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v3.1.0
[3.0.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v3.0.0
[2.10.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.10.0
[2.9.1]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.9.1
[2.9.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.9.0
[2.8.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.8.0
[2.7.5]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.7.5
[2.7.4]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.7.4
[2.7.3]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.7.3
[2.7.2]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.7.2
[2.7.1]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.7.1
[2.7.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.7.0
[2.6.4]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.6.4
[2.6.3]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.6.3
[2.6.2]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.6.2
[2.6.1]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.6.1
[2.6.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.6.0
[2.5.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.5.0
[2.4.2]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.4.2
[2.4.1]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.4.1
[2.4.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.4.0
[2.3.7]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.3.7
[2.3.6]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.3.6
[2.3.5]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.3.5
[2.3.4]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.3.4
[2.3.3]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.3.3
[2.3.2]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.3.2
[2.3.1]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.3.1
[2.3.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.3.0
[2.2.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.2.0
[2.1.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.1.0
[2.0.0]: https://github.com/Carme99/PresenceJam-Desktop/releases/tag/v2.0.0