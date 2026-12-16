# PresenceJam

<img src="static/logo.svg" alt="PresenceJam logo" width="520" />

Sync what you're playing on Spotify into your Microsoft Teams status — automatically.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-000?logo=rust&style=flat-square)](https://www.rust-lang.org/)
[![Tauri](https://img.shields.io/badge/Tauri-2.0-ffc107?logo=tauri&style=flat-square)](https://tauri.app/)
[![Svelte](https://img.shields.io/badge/Svelte-5-ff3e00?logo=svelte&style=flat-square)](https://svelte.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178c6?logo=typescript&style=flat-square)](https://www.typescriptlang.org/)

## What it does

PresenceJam mirrors what you are playing into your Microsoft Teams status. On Windows and Linux it reads the media session your desktop already tracks — Windows SMTC or Linux MPRIS — so the local-first setup needs only a **Microsoft Teams** account: no Spotify account, no Spotify Developer app and no client secret. Spotify is an optional enrichment: connect it with a public-client PKCE sign-in (loopback redirect, no client secret for new sessions) if you want Spotify metadata and playback controls. When the track changes, your status updates automatically. When you pause or stop, it clears or replaces your status (if you've enabled that option).

The app lives in your system tray, syncs while you work, and stays out of the way.

V6 ships **Windows and Linux only** — macOS is not in the V6 release matrix.

## Features

- **Local-first playback source** — reads the OS media session (Windows SMTC / Linux MPRIS) with no Spotify account; Spotify Web API is optional enrichment through a Spotify Developer app.
- **Teams status sync** — sets your Teams custom status via Microsoft Graph; Teams is the required provider.
- **Hardened Teams connection states** — sign-in failures are classified (device-code flow disabled by tenant policy, admin consent required, Conditional Access/MFA, expired code, missing scope, revoked session, licence) and Settings renders actionable localised guidance; a rejected token never renders as Connected.
- **Studio interface (V6)** — a dark-first Studio design system with a matching light theme, left-rail navigation (Now, History, Stats, Settings) and a five-section Settings shell.
- **Opt-in local History, Stats and Wrapped** — off by default; when enabled, keeps a bounded on-device `listening-history.jsonl` and charts it client-side (no network, no telemetry) with a 7/30/90-day/all-time Stats page and a locally rendered Wrapped recap (Save as PNG / Share text).
- **Smart polling** — sleeps until the track ends; ETag conditional GETs skip redundant Spotify calls.
- **Auto-clear** — clears status when playback pauses or stops.
- **Profanity filter** — replaces profane track names with a safe placeholder.
- **Customisable status template** — `{artist}`, `{track}`, `{album}`, `{emoji}`, `{device}`, `{playlist}` (or `{context}`), `{progress}`, `{shuffle}` and `{repeat}` placeholders, substituted in a single pass.
- **Podcasts & audiobooks** — episodes get their own `🎙️ {show} - {episode}` template instead of being reported as "nothing playing" (adverts still clear the status).
- **Dark / Light / System themes** — pick whichever matches your desktop, or follow the OS live; a compact-density toggle tightens the spacing and type scale ([USAGE](USAGE.md#appearance)).
- **System tray** — runs silently in the background.
- **Tray playback controls** — Play/Pause, Previous, Next, Shuffle and Repeat toggles, plus Devices and Up Next submenus, straight from the tray icon (requires a connected Spotify account and Premium for player actions).
- **Tray snooze** — pause syncing for 30 minutes, 1 hour, or until tomorrow from the tray menu, with a Now-page chip and a **Resume now** button ([USAGE](USAGE.md#the-system-tray)).
- **Global shortcuts** — `CmdOrCtrl+Alt+P` toggles playback on your active Spotify device and `CmdOrCtrl+Alt+S` starts or stops the poller; both are rebindable in Settings ([USAGE](USAGE.md#global-shortcuts)).
- **Diagnostics page** — one-click local support snapshot (versions, sanitized config, token expiry metadata, redacted log tail). Never leaves your machine.
- **Detachable Logs & Settings** — pop Logs or Settings out into their own window and back in again.
- **Interface languages** — eight of them via an in-app language picker: English, German, French, Spanish, Italian, Polish, Brazilian Portuguese and Dutch. `pt-BR` resolves to `pt` longest-tag-first and an unknown tag falls back to English.
- **Availability sync (opt-in)** — optionally show yourself as **Available** in Teams while you listen, with the requested session bounded to the remaining listening time (Microsoft's `PT5M`–`PT4H` window) and cleared when you quit.
- **Meeting/call-aware gating** — skips status writes while you're busy, in a meeting, on a call, or presenting, with optionals for **out-of-office** and for never overwriting a status you set by hand. The Now page's status chip names which one fired.
- **Status rules (quiet hours & track rules)** — suppress the Teams status write during chosen hours/days or for matching tracks, post an optional replacement status, and set your Teams availability/activity while the rule applies.
- **Desktop notifications (opt-in)** — four independent classes: track change (throttled to one per 5 s, replaced in place where the OS supports it), sync stopped, Teams sign-in required, and update staged ([USAGE](USAGE.md#notifications)).
- **Auto-update** — silent update checks at startup and every ~24h; install immediately in-app, or defer with *Install on quit*, which stages the verified payload with live progress and a Cancel action and applies it as the app exits.
- **Launch at login** — optional auto-start on boot.
- **Settings export/import** — back up or restore your settings from a file; the export never contains your Spotify client secret or any token material ([USAGE](USAGE.md#backup)).
- **Secure auth** — Authorization Code + PKCE OAuth for Spotify (public client; loopback redirect by default, no client secret sent or stored for new sessions), Device Code flow for Teams.

## Screenshots

The V6 "Studio" interface — a left navigation rail over Now, History, Stats
and Settings, shown in the default dark theme (a matching light theme is
available in Settings → Appearance).

![Now](docs/screenshots/now.png)
*Now — your live Teams status, what is playing, and quick actions.*

![History](docs/screenshots/history.png)
*History — what you listened to, grouped by day, kept only on your computer.*

![Stats](docs/screenshots/stats.png)
*Stats — listening counts, top artists and tracks, and a listening clock.*

![Settings](docs/screenshots/settings.png)
*Settings — Connections, Presence, Rules, Appearance and Advanced.*

![About](docs/screenshots/about.png)
*About — version, sync/auth/storage summary, and support links.*

![Tray menu](docs/screenshots/tray-menu.png)
*System tray menu — playback controls, Devices and Up Next submenus, Settings and Logs shortcuts.*

![Teams status toast](docs/screenshots/teams-status-toast.png)
*The result in Teams — your status follows what's playing on Spotify.*

## Downloads

Latest release: [GitHub Releases](https://github.com/Carme99/PresenceJam-Desktop/releases/latest). See [CHANGELOG.md](CHANGELOG.md) for the full version history.

Download the installer for your platform from the [latest release](https://github.com/Carme99/PresenceJam-Desktop/releases/latest):

- **Windows 10/11 (64-bit)** — `PresenceJam-<tag>-setup.exe` (e.g. `PresenceJam-v4.0.0-setup.exe`). This NSIS installer is the one the in-app updater replaces, and it installs per-user with no elevation. `PresenceJam-<tag>.msi` is also published for managed/machine-wide installs, but it installs per-machine under Program Files and cannot be updated by a non-admin user, so use it only where you can install as administrator.
- **Debian / Ubuntu / Mint / popOS (64-bit)** — `PresenceJam-linux-amd64.deb`
- **Fedora / RHEL / openSUSE (64-bit)** — `PresenceJam-linux-amd64.rpm`. Install with `sudo dnf install ./PresenceJam-linux-amd64.rpm`.
- **Any modern Linux (64-bit, no install required)** — `PresenceJam-linux-amd64.AppImage`
- **Windows 10/11 via winget** — `winget install PresenceJam.PresenceJam`

**macOS is not shipped.** V6 releases are produced for Windows and Linux only
(see [docs/PLATFORMS.md](./docs/PLATFORMS.md)); no `.dmg`, Homebrew cask or
`darwin-*` updater entry is published for this major version.

<!-- Shipped asset names, as asserted by `release.yml`'s post-publish check against
     latest.json: PresenceJam-linux-amd64.deb,
     PresenceJam-linux-amd64.rpm, PresenceJam-linux-amd64.AppImage,
     PresenceJam-<tag>-setup.exe, PresenceJam-<tag>.msi (each + .sig),
     SHA256SUMS.txt, latest.json.
     NOTE: an earlier version of this comment cited `gh release view v4.0.0`,
     which predates both #900 (the .rpm) and #897 (the NSIS setup.exe target),
     so it could not have verified them. -->

Filenames are canonical: `PresenceJam-linux-amd64.deb` / `PresenceJam-linux-amd64.rpm` / `PresenceJam-linux-amd64.AppImage`, `PresenceJam-<tag>-setup.exe` (per-user, the updater payload) and `PresenceJam-<tag>.msi` (per-machine, managed installs) — see the [latest release](https://github.com/Carme99/PresenceJam-Desktop/releases/latest) for the current version.

### Linux install

**Debian / Ubuntu / Mint / popOS** (one-time):

```bash
sudo apt install ./PresenceJam-linux-amd64.deb
# or if apt refuses the local path:
sudo dpkg -i PresenceJam-linux-amd64.deb && sudo apt-get install -f
```

**AppImage** (any distro, no install required):

```bash
chmod +x PresenceJam-linux-amd64.AppImage
./PresenceJam-linux-amd64.AppImage
```

To get a launcher entry and an icon for the AppImage — without one, a hidden
window is only reachable by re-running the file from a terminal — copy it into
place and write a desktop entry:

```bash
mkdir -p ~/.local/bin ~/.local/share/applications ~/.local/share/icons
install -m755 PresenceJam-linux-amd64.AppImage ~/.local/bin/PresenceJam-linux-amd64.AppImage
cat > ~/.local/share/applications/presencejam.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=PresenceJam
Exec=/home/<you>/.local/bin/PresenceJam-linux-amd64.AppImage
Icon=presencejam
Terminal=false
Categories=Utility;
StartupWMClass=presencejam
EOF
update-desktop-database ~/.local/share/applications
```

Replace `/home/<you>` in `Exec=` with your real home path — desktop entries do not
expand `~` or `$HOME`. Name an icon at `~/.local/share/icons/presencejam.png` (or a
stock icon name in `Icon=`) so the launcher has artwork. Launch at Login does not
depend on this: the autostart plugin writes its own
`~/.config/autostart/PresenceJam.desktop` pointing at the AppImage. The recipe
copies the file, so the "no install required" description still holds.

### macOS is not shipped in V6

V6 releases build and publish Windows and Linux artifacts only. macOS was
dropped from the release matrix because distributing a working build requires
paid Apple signing and notarisation, which is out of scope for this project
(issue #90). The macOS code paths that still exist in the tree are dormant and
unsupported: there is no `.dmg`, no Homebrew cask and no `darwin-*` entry in
`latest.json`, so a macOS build can neither be downloaded nor self-update.

## Quickstart

**First time?** Follow the [Setup Guide](./SETUP.md) — install the app, connect Microsoft Teams with a one-time device code, and optionally register a Spotify Developer app only if you want Spotify enrichment (basic sync via your computer's media session needs neither a Spotify account nor a Developer app).

**Already set up?** Just run:

```bash
# Install dependencies
npm install

# Start development mode
npm run tauri dev

# Build for release
npm run tauri build
```

## Command-line flags

PresenceJam is a tray app, but the binary also answers ten CLI flags — useful from a script,
a cron job or a support session. None of them opens the app window, and any *other* argument is
ignored, so the app starts normally exactly as it always has.

| Command | What it does |
| --- | --- |
| `presencejam --status` | Prints the sync status as **JSON on stdout** and exits `0` — the same fields the app's `get_sync_status` command returns. Fully headless: builds no window and no tray icon and takes no single-instance lock. `spotify_connected` / `teams_connected` come from the same `config.json` and `tokens.json` the app reads. |
| `presencejam --sync-once` | Runs **exactly one poll iteration** (including the Teams status write) and exits `0` on success, or `1` with the reason on **stderr**. Needs a configured Spotify `client_id` and a sign-in to both Spotify and Teams; logs go to the normal log file.
| `presencejam --set-status <message>` | Writes a manual Teams status, then exits. Replacement text is capped at 128 characters.
| `presencejam --set-status-expiry <minutes>` | Sets how long that manual status lives before the poller clears it.
| `presencejam --clear-status` | Clears any manual status immediately.
| `presencejam --serve[=PORT]` | Serves a token-guarded localhost control API on `127.0.0.1` (default port `8649`). `GET /status` and `GET /events` are read-only; `POST /pause`, `/resume`, `/snooze` and `/profile` are mutating and require an `Authorization: Bearer <token>` header. All four mutate runtime state only — none writes `config.json`. See [docs/API.md](./docs/API.md). |
| `presencejam --serve-token-file <path>` | Writes the `--serve` bearer token to an owner-only file (`0600` on POSIX) and exits. The value is never in argv or the log; an existing file is never overwritten. See [docs/API.md](./docs/API.md#supported-way-to-read-the-token-back). |
| `presencejam --daemon` | Runs the background daemon without a window — what the systemd unit and the Windows Task Scheduler definitions under `packaging/` invoke. |
| `presencejam --profile <id>` | Switches the active presence profile to `<id>`, or to the base configuration with `--profile base`. Third switch surface alongside the tray submenu and the hotkey. |
| `presencejam --help` | Prints the usage text and exits `0`. Fully headless. |
| `presencejam --minimized` | Starts with the window hidden (what the autostart plugin passes at login). This is a normal GUI launch. |

**Platform requirement.** `--status` and `--help` need no desktop at all. `--sync-once` does on
Linux: it drives the **same poller as the app**, and that poller works through the app's Tauri
runtime, which needs a display server. On a bare machine run it under `xvfb-run` (wrapped by
`cron` or a CI step); without one it aborts at startup with an abnormal exit instead of the exit
codes below, because the runtime itself cannot be created.

Exit codes for `--sync-once`: `0` — the iteration completed (no track playing, a deduplicated
write and a suppressed gate are all completions); `1` — a transient or auth failure, with the
poller's own reason on stderr (`spotify: Failed to get currently playing: …`,
`reconnect-required: …`); an abnormal exit (101) when no display is available.

See [USAGE.md — Command-line flags](./USAGE.md#command-line-flags) for the field-by-field
details and the exact exit conditions.

## Documentation

| Doc | What it's for |
| --- | --- |
| [Docs index](./docs/README.md) | What to read for what — every guide, by task |
| [Setup](./SETUP.md) | Installing the app, connecting Teams, optional Spotify enrichment |
| [Supported platforms](./docs/PLATFORMS.md) | OS and architecture matrix, packages and update paths |
| [Usage](./USAGE.md) | Day-to-day guide — tray, Now, History, Stats, Settings |
| [Architecture](./ARCHITECTURE.md) | How it works under the hood |
| [Troubleshooting](./TROUBLESHOOTING.md) | Common problems and fixes |
| [Changelog](./CHANGELOG.md) | Version history |
| [Security](./SECURITY.md) | Token storage, privacy, network |
| [Contributing](./CONTRIBUTING.md) | Dev setup, coding standards, PR process |
| [Acknowledgements](./ACKNOWLEDGEMENTS.md) | Open-source dependencies |

## Architecture

The app is built with:

- **Backend:** Tauri 2 (Rust) — polling thread, API clients, token storage, system tray
- **Frontend:** Svelte 5 + TypeScript — SPA rendered via `@sveltejs/adapter-static`
- **Storage:** `tokens.json` encrypted at rest with AES-256-GCM (decryption key in the OS keychain — DPAPI on Windows, Secret Service on Linux), plaintext JSON for config
- **Auth:** Spotify Authorization Code + PKCE (public client; loopback redirect, no client secret for new sessions; existing pre-V6-13 sessions keep refreshing with their stored secret) + Microsoft Teams Device Code flow

See [ARCHITECTURE.md](./ARCHITECTURE.md) for deep-dive diagrams and explanation.

## Status Format

Customise your Teams status using placeholders:

| Placeholder | Output |
| --- | --- |
| `{artist}` | Artist name — on an episode, the show name |
| `{track}` | Track name — on an episode, the episode name |
| `{album}` | Album name — on an episode, the publisher |
| `{emoji}` | 🎵 (playing track), 🎙️ (playing episode) or ⏸️ (paused) |
| `{device}` | Name of the device Spotify is playing on |
| `{playlist}` / `{context}` | The playlist/album/artist/show it was started from (the two tokens are exact aliases) |
| `{progress}` | Playback position (`3:07`); empty when Spotify reports none |
| `{shuffle}` / `{repeat}` | 🔀 / 🔁 while on, nothing while off |
| `{show}` / `{episode}` / `{publisher}` | Episode-only fields; empty on a music track |

**Default:** `🎵 {artist} - {track} 🎧`
**Example:** `🎵 Daft Punk - One More Time 🎧`

Substitution is a **single pass**: text that a token produced is never re-scanned, so a track literally named `{album}` is not expanded into the album name. Podcast and audiobook episodes are formatted with their own built-in `🎙️ {show} - {episode}` template, so your music template is not applied to them. See [USAGE.md — Status Format](./USAGE.md#status-format) for the live-preview details.

## License

MIT — see [LICENSE](./LICENSE) for details.
