# Security

PresenceJam handles sensitive authentication credentials. Here's how it manages security.

## Reporting Security Issues

If you find a security vulnerability, please report it responsibly:

**How to report:**

1. **Preferred — GitHub Security Advisories** (private, no public disclosure):
   - Go to: [https://github.com/Carme99/PresenceJam-Desktop/security/advisories](https://github.com/Carme99/PresenceJam-Desktop/security/advisories)
   - Click **"Report a vulnerability"**
   - This creates a private advisory that only you and the repo maintainers can see
   - Expected response time: within 7 days

2. **Alternative — responsible public disclosure**:
   - File a GitHub Issue with the title prefix `security: ` and the label `security`
   - Mark the issue as ** confidential** (look for the "Keep this issue confidential" toggle in the issue form)
   - Do not include sensitive details in the issue body — just a summary, and note that full details will be shared privately via discussion

**Do:**
- Give a clear description of the vulnerability and how to reproduce it
- Wait for a response before disclosing publicly
- Include the affected version if known

**Don't:**
- File a regular public GitHub issue for security bugs
- Ask for compensation in exchange for reporting

Expected response time: within 7 days.

## Data Storage

| Token Type | Storage Location | Encryption |
|-----------|----------------|------------|
| Spotify access/refresh tokens | `<app-config-dir>/PresenceJam/tokens.json` (hand-rolled atomic write via `src-tauri/src/token_io.rs`) | **AES-256-GCM ciphertext** (issue #140). The file is `b"PJENC" \| version byte (0x01) \| 12-byte random nonce \| AES-256-GCM ciphertext`; the 256-bit key is generated on first use and held in the OS keychain (Windows Credential Manager, Linux Secret Service via the `keyring` crate; the macOS Keychain path is dormant — macOS is not shipped in V6) under the namespaced slot `tokens_aes_key:com.presencejam.app`. See "Encrypted tokens.json" below. |
| Teams access/refresh tokens | `<app-config-dir>/PresenceJam/tokens.json` when persistence succeeds (same hand-rolled atomic write); otherwise only in `AppState` until restart | **AES-256-GCM ciphertext** — same as Spotify above. |
| Spotify OAuth pending state (PKCE verifier, state) | **Not persisted to disk.** Lives in `AppState::PendingSpotifyAuth.state` only (in-memory); the deep-link callback resolves it before the user closes the app. If the process is killed mid-OAuth, the user re-starts the OAuth flow and Spotify issues a fresh code. | N/A — in-memory only. |

**Encrypted tokens.json on disk (v3.0 — issue #140):** OAuth access/refresh
tokens in `tokens.json` are AES-256-GCM ciphertext. The on-disk format is
`b"PJENC" || format-version byte (0x01) || 12-byte random nonce ||
AES-256-GCM ciphertext` (see `src-tauri/src/token_io.rs::encrypt_tokens`
and `decrypt_tokens`). The version byte lets a future cipher change
co-exist with the current format: unknown versions are rejected, never
mis-decrypted. The encryption key is a random 256-bit value generated on
first use (get-or-create) and stored in the OS keychain under the
bundle-identifier-namespaced slot `tokens_aes_key:com.presencejam.app`
(`src-tauri/src/keychain.rs::get_or_create_tokens_aes_key`). The GCM tag
authenticates the file, so bit-flips / tampering fail decryption instead
of yielding garbage tokens. No plaintext JSON ever reaches the disk: the
write path encrypts before creating the temp sidecar, and the temp file +
rename source hold ciphertext only (`src-tauri/src/token_io.rs::write_tokens_atomic`).

**Plaintext → ciphertext migration (v3.0 — issue #140):** every released
version through v2.10.0 stored `tokens.json` as plaintext JSON — under the
pre-v2.6.4 `tauri-plugin-store` write path and the post-#65 `token_io.rs`
hand-rolled atomic-write path (the #65 migration fixed two unrelated bugs
— a webview IPC credential leak and mid-write store corruption — it did
not add encryption). On first read after upgrading,
`src-tauri/src/token_io.rs::read_tokens_at` detects a file starting with
`{` (legacy plaintext JSON), parses it, and immediately re-writes it
encrypted through the atomic write path, which replaces the plaintext file
and pre-clears any stale plaintext temp sidecar. A file that is neither
`PJENC`-encrypted nor plaintext JSON is rejected. A missing keychain key,
corrupt ciphertext, or GCM tag mismatch surfaces as `Err` and drives
re-authentication — the same recovery as the pre-v3.0 corrupt-file path.

**File-mode history.** Prior to v2.8.x, PresenceJam did not explicitly
set a mode on `tokens.json` (or `config.json`); under the typical umask
022, the file ended up at mode 0644 on macOS / Linux, which is
world-readable on the local machine. On Windows, the default ACL
inherited the user-only parent permissions and was not world-readable.
Starting with v2.8.x (issue #135 path A), `tokens.json` and
`config.json` are explicitly set to mode 0600 on Unix-like systems at
write time, and any pre-existing loose file is tightened on first read;
on Windows, the default ACL remains user-only and no explicit ACL
change is required. See "File permissions (v2.8.x — issue #135 path A)"
below for source-of-truth citations, and "Limitations → Token Storage"
for the residual exposure.

Full-disk encryption (BitLocker / LUKS) remains the
strongest defense against offline-disk reads of `config.json` and of the
OS keychain itself (which holds the tokens.json decryption key and the
Spotify `client_secret`); revocation at the provider (Spotify / Microsoft
account settings) is the only way to invalidate the credentials once a
local-user compromise is suspected. See
[`docs/architecture/storage-and-config.md`](./docs/architecture/storage-and-config.md)
for the implementation reference — the file locations, atomic writes and
config-integrity layers live on that page, and
[`docs/architecture/overview.md`](./docs/architecture/overview.md) carries the
storage bullet naming `config/io.rs::save_config` → `atomic_write_json` and the
0600 file modes.

#### File permissions (v2.8.x — issue #135 path A)

`tokens.json` and `config.json` are explicitly set to mode **0600** (owner
read/write only) on Unix-like systems and inherit the user-only default
ACL on Windows. Since #920 the log directory is **0700** and every
`PresenceJam*.log*` file (the active `PresenceJam.log` plus rotated
archives) is **0600** on Unix (`app.rs::tighten_log_permissions`, run at
startup and re-run by a 60 s watchdog after rotation creates successors
with the process umask); on Windows the default ACL remains user-only and
no explicit ACL change is required. For `tokens.json` this is defense-in-depth **on top of**
the AES-256-GCM encryption (issue #140): the ciphertext is never
world-readable at any point of the write. For `config.json` (still
plaintext JSON — it holds no credentials, only settings) the mode is the
only file-level protection. The log holds track titles, artist names and — at Debug level — the bounded Graph token-response body `poll_teams_auth` writes, so its 0600 mode is load-bearing, not cosmetic. Claims tied to the source:

| Claim | Source |
|---|---|
| `tokens.json` temp sidecar is created with mode 0600 atomically and holds only AES-256-GCM ciphertext (no plaintext window) | `src-tauri/src/token_io.rs::write_tokens_atomic` — `OpenOptions::new().create_new(true).mode(0o600)` (Unix); `fs::File::create` (Windows, inherits user-only ACL); payload encrypted by `encrypt_tokens` before the temp file is opened. |
| `tokens.json` live file inherits 0600 from the rename source | POSIX `rename(2)` preserves the source mode; the source is the 0600 tmp. |
| `config.json` temp sidecar is created with mode 0600 atomically | `src-tauri/src/config/io.rs::atomic_write_json` — `OpenOptions::new().create_new(true).mode(0o600)` (Unix); `fs::File::create` (Windows). |
| Pre-existing loose files are tightened on read (upgrade path) | `src-tauri/src/token_io.rs::read_tokens_at` and `src-tauri/src/config/io.rs::load_config` — `fs::set_permissions(0o600)` after `fs::metadata` shows a non-0600 mode. Idempotent. |
| Stale `.tmp` sidecar from a prior crash is cleared before create_new (avoids `AlreadyExists` permanent save failure) | `src-tauri/src/token_io.rs::write_tokens_atomic` and `src-tauri/src/config/io.rs::atomic_write_json` — `fs::remove_file(&temp_path)` with `NotFound` tolerated. |
| Windows does NOT need an explicit DACL change | Windows default ACL on a new file in a user-owned directory inherits user-only access (issue #135 acceptance; verified by reading the existing `Encrypted tokens.json` paragraph above). |
| Log dir is 0700 and every `PresenceJam*.log*` file is 0600 on Unix, incl. after rotation (issue #920) | `src-tauri/src/app.rs::tighten_log_permissions` — `fs::set_permissions(0o700)` on the dir, `fs::set_permissions(0o600)` on each `PresenceJam*.log*` entry; run in `setup` from `app_log_dir()` and re-run every 60 s by the `log-perm-watchdog` thread because rotation creates successors with the process umask. |

**What this is NOT.** The file-mode tightening does not encrypt
`config.json` — it remains plaintext JSON on disk; only the OS-level file
mode (Unix) or default ACL (Windows) is narrowed for it. `tokens.json` is
*additionally* encrypted (AES-256-GCM, issue #140 — see "Encrypted
tokens.json" above). Full-disk encryption (BitLocker / LUKS)
remains the strongest defense against offline-disk reads of `config.json`
and of the OS keychain itself; revocation at the provider (Spotify /
Microsoft account settings) remains the only way to invalidate the
credentials once a local-user compromise is suspected.

**Decision recorded on issue #135:** Path A (file-mode tightening) was
chosen over Path B (full encryption with keychain-stored key) for v2.8.x
because it is a small, low-risk, cross-platform change that closes the
umask-022 → 0644 exposure surface without introducing a new crypto
dependency or breaking the atomic-write guarantees of `token_io.rs` and
`config/migrate.rs`. Path B landed in v3.0 for `tokens.json` (issue #140:
AES-256-GCM with a keychain-stored key — see "Encrypted tokens.json"
above). `config.json` intentionally remains plaintext JSON: it holds no
credentials (the Spotify `client_secret` lives in the keychain), only
non-secret settings, and encrypting it would add key-management burden
without closing a credential-exposure path.

### Configuration

App settings are stored in two files:

```
%APPDATA%\PresenceJam\config.json   (Windows)
~/Library/Application Support/PresenceJam/config.json   (macOS — not shipped in V6, dormant path)
$XDG_CONFIG_HOME/PresenceJam/config.json   (Linux; falls back to ~/.config/)
%APPDATA%\com.presencejam.app\PresenceJam\tokens.json   (Windows — bundle-id folder, NOT the same dir as config.json; issue #300)
~/Library/Application Support/com.presencejam.app/PresenceJam/tokens.json   (macOS — not shipped in V6, dormant path)
$XDG_CONFIG_HOME/com.presencejam.app/PresenceJam/tokens.json   (Linux)
```

Windows and Linux are the shipped V6 targets; the macOS paths above belong to
the dormant `cfg`-gated code and receive no builds or updates (see
[`docs/PLATFORMS.md`](./docs/PLATFORMS.md#macos--not-shipped-in-v6)).

`config.json` contains:

- Spotify Client ID — stored **plaintext** in `config.json`
- Spotify **Client Secret** is **NOT** in `config.json` as of v2.6.0 — it
  lives in the **OS keychain** (see "Status" note below). Older v2.5.0 and
  earlier configs that still carry the plaintext secret are auto-migrated
  to the keychain on first run after upgrade and the plaintext is stripped.
  Both values are validated at the IPC boundary before any keychain write
  or authorize URL: `client_id` must be exactly 32 ASCII-alphanumeric chars;
  `client_secret` 32–512 ASCII-alphanumeric (issues #67/#354).
- Status format template (`status_format`)
- Profanity filter settings (`profanity_filter`, `profanity_placeholder`)
- Polling configuration
- Logging preferences

`tokens.json` contains (AES-256-GCM ciphertext on disk — see "Encrypted
tokens.json" above; the plaintext payload is):

- Spotify access token + refresh token (`SpotifyTokens` JSON object)
- Teams access token + refresh token (`TeamsTokens` JSON object)

**⚠️ The `config.json` file (now) contains no secrets after a successful
v2.6.0+ migration**. As of v2.8.x (issue #135 path A), both `config.json`
and `tokens.json` are explicitly set to mode 0600 on Unix-like systems
(on Windows, the default ACL is already user-only). `config.json` remains
plaintext JSON (file-mode narrowing only); `tokens.json` is *additionally*
encrypted at rest with AES-256-GCM since v3.0 (issue #140 — see
"Encrypted tokens.json" above). Recommendations, ordered by effort:

1. Enable full-disk encryption on the OS (BitLocker on Windows, LUKS on
   Linux). This is the strongest defense against
   physical-disk theft and protects the OS keychain — which holds the
   tokens.json decryption key and the Spotify `client_secret` — against an
   offline read of the disk.
2. Do not run PresenceJam on a machine whose user account is shared with
   untrusted parties; on Unix-like systems, any other process running
   under the same user can read `config.json` and can request the
   tokens.json decryption key from the OS keychain (the keychain is
   unlocked while the user is logged into the graphical session).
3. **Revoke your Spotify and Teams app authorizations** from those
   providers' settings if you suspect the local machine is compromised.
   This is the only way to invalidate the credentials from the provider
   side; revocation is faster than waiting for the tokens to expire
   (Spotify refresh tokens are valid up to 6 months — on `invalid_grant`
   the app discards them and triggers re-auth).

> **Status:** As of v2.6.0, the Spotify `client_secret` is stored in the
> **OS keychain** (Windows DPAPI-backed credential store, or Linux Secret
> Service via the `keyring` crate; the macOS Keychain path is dormant —
> macOS is not shipped in V6) rather than in
> `config.json`. This supersedes the plaintext-storage approach used
> through v2.5.0 and earlier; on first run after upgrading, users will be
> prompted to re-authenticate Spotify so the secret can be migrated.
> `tokens.json` (access/refresh tokens) was stored **as plaintext JSON
> on disk in every released version through v2.10.0** (see the note
> above) — the v2.6.4 (#65) migration from `tauri-plugin-store` to
> `token_io.rs` was NOT introducing encryption; it was fixing two
> pre-existing bugs (webview IPC leak + crash-corruption) without adding
> encryption at any point.

> **Status:** As of **v3.0 (issue #140)**, `tokens.json` is **AES-256-GCM
> ciphertext** at rest. The 256-bit key is generated on first use and
> stored in the OS keychain under the namespaced slot
> `tokens_aes_key:com.presencejam.app`. Existing plaintext `tokens.json`
> files (≤ v2.10.0) are migrated to ciphertext on first read (parsed,
> then re-written encrypted via the atomic write path). A missing key or
> corrupt/tampered ciphertext causes the app to discard the tokens and
> re-authenticate rather than silently fall back to plaintext.

> **Status:** As of v2.8.0, the keychain user field is **namespaced by the
> Tauri bundle identifier** (`spotify_client_secret:com.presencejam.app`)
> so side-by-side installs on the same OS user (prod, dev, beta) get
> isolated slots. v2.7.2 and earlier stored the secret under the
> unnamespaced key `spotify_client_secret`; on first read after upgrading,
> the old entry is automatically migrated forward to the namespaced slot
> and deleted. The migration is conflict-safe: if the keychain already
> holds a *different* secret, the legacy plaintext (if any) is left
> untouched and the user is directed to Settings → Reconnect to resolve.

### Logs

Application logs are written to:

```
%LOCALAPPDATA%\com.presencejam.app\logs\   (Windows)
~/Library/Logs/com.presencejam.app/        (macOS — not shipped in V6, dormant path)
~/.local/share/com.presencejam.app/logs/   (Linux)
```

The macOS log path belongs to the dormant `cfg`-gated code; no macOS build is
published in V6.

The directory is Tauri's `app_log_dir()`, which appends the **bundle identifier** (`com.presencejam.app`, `src-tauri/tauri.conf.json`) to the platform's local data directory — the same bundle-id nesting that separates `tokens.json` from `config.json` (issue #300). It is the folder tray menu → **Open Logs Folder** opens.

Logs may contain:
- Track titles and artist names (from Spotify API responses)
- Timestamps and operational messages
- Error details (including API error messages)
- Redacted profanity filter events (the original profane status is **never** written to logs)

A Spotify token response without `refresh_token` surfaces the precise `token response omitted refresh_token` error (not a generic parse failure) — issue #350.

Logs are written to the `tauri-plugin-log` log directory (`app_log_dir()` + the bundle id — see [`docs/architecture/storage-and-config.md`](./docs/architecture/storage-and-config.md)). Since **4.7.0 (#673)** rotation and retention are real and user-configurable: `lib.rs::log_rotation_strategy` maps `logging.keep_files` (1–20, default 3) to `RotationStrategy::KeepSome(n)` and the file target sets `.max_file_size(max_file_size_mb * 1024 * 1024)` (1–500 MB, default 10), both clamped by `config.rs::clamp_logging` and editable in Settings → Logging. `keep_files` counts **archived** files only, so the folder holds at most `keep_files + 1` files. A previous version of this document claimed logs were "rotated daily and retained for 30 days"; that claim was removed because no rotation code existed at the time — the v2.5.0 `logging.retention_days` config field was a no-op and was removed in v2.6.0.

**Token response logging is bounded, not redacted (v2.6.3):** The `poll_teams_auth` debug log and the failed-response and parse-error paths in `refresh_teams_token` pass token-endpoint bodies through `truncate_for_log`. Bodies of 256 characters or fewer are logged unchanged; longer bodies are reduced to their first 256 Unicode scalar values plus a suffix containing the original byte count. The same helper bounds server-supplied descriptions before they are placed in user-visible sign-in failure messages. The helper does not separately redact `access_token` or `refresh_token` fields, so logs may contain those values when they occur in the unchanged short body or the retained prefix. Treat application logs as sensitive. `start_teams_auth_device_code` does not log its response body. The helper is char-boundary-safe (`body.char_indices().nth(256)`) and unit-tested against the multibyte-UTF-8 case. See [issue #62](https://github.com/Carme99/PresenceJam-Desktop/issues/62).


## Network Security

All API communication happens over **HTTPS/TLS**:

| API | Endpoint |
|-----|----------|
| Spotify Authorization | `https://accounts.spotify.com` |
| Spotify Web API | `https://api.spotify.com` |
| Microsoft Auth | `https://login.microsoftonline.com` |
| Microsoft Graph | `https://graph.microsoft.com` |
| GitHub Releases (update check) | `https://github.com/Carme99/PresenceJam-Desktop/releases/latest/download/latest.json`; Beta uses `https://github.com/Carme99/PresenceJam-Desktop/releases/download/beta/latest-beta.json` |

No data is sent to any third-party server other than Spotify and Microsoft Graph APIs and the GitHub Releases update check listed above — the update request carries no user data beyond the app version and this machine's IP address.

## No Telemetry

PresenceJam does **not** collect or transmit:
- Usage statistics
- Crash reports
- Error reports
- Personal identifying information
- Your music listening history

The only external network requests are the Spotify and Microsoft Graph API calls required for the app to function, plus the silent update check at startup and roughly every 24 hours. That check sends the app version and this machine's IP to `github.com` and nothing else; blocking `github.com` disables update discovery only — syncing keeps working. See README's auto-update bullet for the user-facing behaviour.

## Third-Party APIs

PresenceJam uses two third-party APIs:

### Spotify Web API

- [Spotify Developer Terms](https://developer.spotify.com/terms/)
- [Spotify Privacy Policy](https://www.spotify.com/legal/privacy-policy/)
- Scope: `user-read-currently-playing user-read-playback-state user-modify-playback-state` (the literal `SPOTIFY_SCOPES` constant in `src-tauri/src/commands/spotify_auth.rs`; `user-modify-playback-state` is the write scope that powers the tray playback controls — Play/Pause, Next, Previous, device transfer)

### Microsoft Graph API

- [Microsoft Services Agreement](https://www.microsoft.com/servicesagreement/)
- [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement/)

#### Borrowed Microsoft identity

PresenceJam's device-code flow uses client id `14d82eec-204b-4c2f-b7e8-296a70dab67e`, borrowed from the first-party **Microsoft Graph Command Line Tools** application registration. **PresenceJam does not currently use a PresenceJam-owned Microsoft Entra app registration.** The client id is a public identifier, not a client secret; PresenceJam has no Microsoft client secret or tenant credential to disclose.

The exact delegated scope set in `MICROSOFT_GRAPH_SCOPES` is `Presence.ReadWrite Presence.Read Calendars.ReadBasic MailboxSettings.Read openid profile offline_access`. `Presence.ReadWrite` covers status writes; `Presence.Read` covers presence gating; `Calendars.ReadBasic` supports the upcoming-calendar gate; `MailboxSettings.Read` supports working-hours import; `profile` supplies the `oid` claim used by the `/users/{oid}` presence fallback; and `openid` plus `offline_access` provide identity and refresh-token issuance.

Because that application identity is shared with Microsoft Graph CLI and any other consumer of the same first-party registration, Microsoft-side consent, policy, service, and revocation changes can affect PresenceJam along with those other consumers. PresenceJam's own grant may therefore be attributed to Microsoft Graph Command Line Tools, but that owner name alone does not prove that a particular grant came from PresenceJam because other consumers share the identity. Revoking PresenceJam's grant stops this flow, while changing or revoking the shared registration also affects other consumers; there is no isolated PresenceJam app-specific revocation. When persistence succeeds, Teams tokens use the encrypted local token store described above; otherwise they remain only in `AppState` until restart. Runtime token-endpoint logs may contain truncated token fields as described under **Logs**, but this documentation does not reproduce credentials.

Review these links to understand how your data is handled by each service.

## Limitations

### Token Storage

Since v3.0 (issue #140), successfully persisted OAuth tokens (`tokens.json`)
are **AES-256-GCM ciphertext on disk** in
`<app-config-dir>/PresenceJam/tokens.json` (encrypted and written atomically by
`src-tauri/src/token_io.rs::write_tokens_atomic`; decrypted by `read_tokens_at`).
The 256-bit key is generated on first use and stored in the OS keychain
(Windows Credential Manager, Linux Secret Service; the macOS Keychain path is
dormant — macOS is not shipped in V6) under the
namespaced slot `tokens_aes_key:com.presencejam.app`
(`src-tauri/src/keychain.rs::get_or_create_tokens_aes_key`). Legacy plaintext
files (≤ v2.10.0) are migrated on first read. Teams device-code sign-in keeps
new tokens in `AppState` and reports a warning if persistence fails, so an
unpersisted session remains available only until restart. See "Encrypted
tokens.json" under "Data Storage" for the format and source citations.

**Residual exposure:** the encryption key is protected by the OS keychain,
not by an app-level password — any process running in the same logged-in
OS user session can request the key from the unlocked keychain (on Linux,
the Secret Service is unlocked at graphical login). Tokens are also in
plaintext in the app's memory while it runs. `config.json` remains
plaintext JSON (mode 0600; it holds no credentials — the Spotify
`client_secret` lives in the keychain).

**Mitigation (file-mode tightening, v2.8.x — issue #135 path A):**
`tokens.json` and `config.json` are explicitly set to mode 0600 on
Unix-like systems (and inherit the user-only default ACL on Windows) at
write time, and any pre-existing loose file is tightened on first read.
For `tokens.json` this is defense-in-depth on top of the AES-256-GCM
encryption (the ciphertext is never world-readable); for `config.json` it
is the only file-level protection. See "File permissions (v2.8.x)" under
"Data Storage" for source citations.

**Mitigation (broader):** Use a strong Windows login password/PIN and
enable Windows Hello or BitLocker where possible.

### No Certificate Pinning

The app does not currently implement TLS certificate pinning for API calls. This is a future improvement to consider.

## Best Practices

For a more secure experience:

1. **Revoke access** when not using the app (via Spotify app settings and Microsoft account security page)
2. **Keep Windows updated** to receive DPAPI security patches
3. **Use a password/PIN** on your Windows account — no blank login
4. **Don't share your machine** with untrusted parties while tokens are active
5. **Uninstall the app** and delete both `%APPDATA%\PresenceJam` and `%APPDATA%\com.presencejam.app\PresenceJam` when done (tokens survive in the second folder if you only delete the first — issue #300)
6. **Rotate credentials** if you suspect compromise (Spotify Developer Dashboard → your app overview page → **ROTATE**)


## Release Pipeline

### Supply-chain hardening (SHA-pinned actions)

Every third-party GitHub Action used by `.github/workflows/ci.yml` and
`.github/workflows/release.yml` is pinned to a **full commit SHA** (with the
upstream version noted in a trailing comment), so a compromised or hijacked
tag on the action's own repository cannot change what executes here.
Reviewers should treat any new `uses:` entry that is not SHA-pinned as a
security regression.

### Build provenance attestation

Since v4.0.0, the release workflow generates a **SLSA build provenance
attestation** for every packaged artifact (Windows MSI/NSIS, Linux
`.deb`/`.rpm`/`.AppImage` and their updater companions) via
[actions/attest-build-provenance](https://github.com/actions/attest-build-provenance)
(itself SHA-pinned). The attestation is a signed DSSE document produced by
GitHub's artifact-attestation infrastructure; it binds the artifact's
SHA-256 digest to the exact workflow run, repository, and commit that built
it. It **supplements** — and does not replace — the minisign `.sig` files
that the Tauri auto-updater verifies. The workflow grants itself only the
minimal scopes needed for this (`id-token: write` + `attestations: write`),
scoped to the build job alone. The pipeline has been **exercised end-to-end
on the v4.0.0 tag run**: the attest step ran green, and the repository's
attestation store holds a SLSA provenance entry for the published artifacts
bound to `refs/tags/v4.0.0` and `.github/workflows/release.yml` (verified
via the attestations API).

**Verifying a downloaded artifact:**

1. Download the artifact from the official release page.
2. Run (requires GitHub CLI `gh` >= 2.63):

   ```sh
   gh attestation verify PresenceJam-v4.0.0.msi --repo Carme99/PresenceJam-Desktop
   ```

`gh attestation verify` fetches all attestations recorded for the file's
SHA-256 digest in the repository's attestation store, verifies the DSSE
signature chain (Sigstore Fulcio certificate with Rekor transparency-log
inclusion), and reports whether the file was produced by an unmodified run
of this repository's release workflow. Exit status 0 means verified; any
digest, signature, or repository mismatch exits non-zero. Example output:

```text
Loaded 1 digest for PresenceJam-v4.0.0.msi ✓
Successfully verified attestations:
Predicate types: [https://slsa.dev/provenance/v1]
```

If verification fails for a file obtained anywhere other than the official
[releases page](https://github.com/Carme99/PresenceJam-Desktop/releases),
treat it as untrusted and re-download from the release page.

### Accepted transitive risks

**`quick-xml` (RUSTSEC-2026-0194 / RUSTSEC-2026-0195) — cleared.** These
previously affected `quick-xml` 0.37.5 (via `tauri-winrt-notification` 0.7.2,
Windows toast notifications) and 0.39.4 (via `plist` 1.9.0, Tauri's macOS
bundling/config path). Both were accepted because PresenceJam never parses
untrusted XML at runtime — the affected paths are build-time tooling and XML
the app generates itself. They are no longer accepted risks. The two crates
cleared by different routes:

- **`plist` 1.10.1** now pulls a fixed `quick-xml` 0.42.0 (both advisories
  declare `patched = [">= 0.41.0"]`).
- **`tauri-winrt-notification` 0.7.3** dropped its `quick-xml` dependency
  entirely, moving to the Windows `Data_Xml_Dom` API. It no longer appears in
  the `quick-xml` path at all.

`cargo audit` now reports **0 vulnerabilities**. The matching
`ignore: RUSTSEC-2026-0194,RUSTSEC-2026-0195` was removed from the `dep-audit`
job in `.github/workflows/ci.yml` at the same time.

**Two further vulnerabilities cleared, 2026-12-03 — also no longer accepted.**
Both landed in the advisory database after the pass above and turned the gated
cargo leg red on every PR, which is why five Dependabot PRs each showed a
`Dependency audit` failure against an otherwise green run. Neither had a
released `patched` range (the fix was on a branch, not in a crates.io
release), so the only route out was to take the next published minor:

- **`cookie` 0.18.1 → 0.18.3 (RUSTSEC-2026-0594)** — private-cookie nonces can
  repeat in a process that forks. `cookie` is reached through Tauri's HTTP
  stack for the `presencejam://` deep-link callback and the localhost `--serve`
  API. The app does not `fork()` after the webview starts on any supported
  platform, so the precondition is absent rather than mitigated.
- **`url` 2.5.8 → 2.5.9 (RUSTSEC-2026-0592)** — stack overflow in `Url::origin()`
  on nested `blob:` URLs. The overflow needs an attacker-chosen, deeply nested
  `blob:` URL, and nothing in the app accepts a `blob:` URL from outside; the
  URLs it parses are the OAuth callback and its own config values.

The lockfile diff for both is two crates plus `form_urlencoded`, their only
transitive change — no API or behaviour difference.

**Three further vulnerabilities cleared, 2026-12-10 — serde_json.** An advisory
database update on 2026-12-06 added `RUSTSEC-2026-0649` (deserializing
`RawValue` from a Map skips JSON validation), `RUSTSEC-2026-0650` (parsing
untrusted `Value` can overflow the stack) and `RUSTSEC-2026-0659` (non-UTF-8
error message on a bool map key), all against `serde_json` 1.0.154. This is why
clearing `cookie` and `url` alone could not turn `dep-audit` green. The fixes
land in 1.0.157/1.0.157/1.0.156; the lockfile-only bump to 1.0.157 changes no
API and no behaviour.

**Four warnings cleared in the same pass.** `serde`, `serde_core` and
`serde_derive` 1.0.229 → 1.0.230 (all three 1.0.229 releases are yanked),
`pin-project-lite` 0.2.17 → 0.2.19 (yanked), and `rustix` 1.1.4 → 1.1.6
(`RUSTSEC-2026-0486`: zero-length xattr buffers mark unwritten bytes as
initialised). `rustix` is not called directly by app code — no `xattr` call
appears in `src-tauri/src/` — but the fix is a lockfile-only patch, so taking
it is cheaper than writing an argument for accepting it. The warning count is
now **11**: eight `unmaintained` entries and three `unsound` entries. The same
resolution moves one `cssparser-macros` edge from `syn 3.0.2` to `syn 2.0.117`
(`syn 3.0.2` remains in the tree for its other consumers) and three
`windows-sys` edges from 0.52 to 0.59; the full Rust gate set was re-run on the
resulting lockfile rather than assumed from the version numbers.

**The cargo leg is now gated.** For a time it was reporting-only:
`RustSec/audit-check@v2.0.0` fails only when `stats.critical > 0`, and it cannot
reach the Checks API under this job's `contents: read` permission, so
`continue-on-error: true` is load-bearing on push runs. That severity threshold
is why three vulnerabilities below shipped to `main` with this job green —
`cargo audit` exited 1 locally on every one of those runs. The `dep-audit` job
now runs `cargo audit --json` (with `dtolnay/rust-toolchain` +
`taiki-e/install-action`) and passes the JSON to
`scripts/ci/check-advisory-inventory.py`, which compares it against the pinned
inventory in `src-tauri/tests/fixtures/accepted-advisories.json` and writes the
generated summary (a new advisory, a stale allowance, or a version bump all
fail). `cargo audit` itself exits 1 on **any** vulnerability and exits 0 when
only allowed warnings remain, and both statuses gate the step: the accepted
risks in this section never block, a new advisory always does. The former
`RustSec/audit-check` advisory/reporting leg was removed in #1228: it pinned a
node20 action and could not publish a check under this job's `contents: read`
permission. The step mirrors its generated summary into
`$GITHUB_STEP_SUMMARY`, so the accepted warnings remain readable from the run
page. Tracked by issue #642.

**Three `cargo audit` vulnerabilities — FIXED 2026-11-08, no longer accepted.**
All three were live on `main` (lockfile resolves, `cargo audit` exit 1) while the
`dep-audit` job stayed green, and all three cleared in place with no semver bump
and no API change:

- **`ctutils` 0.4.2 → 0.4.4 (RUSTSEC-2026-0385)** — non-constant-time mask
  generation and `u128` comparisons. This one is on the app's own crypto path:
  `aes-gcm` is a direct dependency and is what encrypts the token store, so the
  timing leak sat in code that protects Spotify/Teams credentials, not in a
  dormant transitively-pulled crate.
- **`rustls-webpki` 0.103.15 → 0.103.16 (RUSTSEC-2026-0382)** — certificate
  verification may accept distrusted intermediates. Reached through
  `tauri-plugin-updater` → `reqwest` → `hyper-rustls`, i.e. the channel that
  downloads and executes signed updates: accepting a distrusted intermediate
  there is a supply-chain-shaped failure, not an academic one.
- **`webpki-root-certs` 1.0.9 → 1.0.10 (RUSTSEC-2026-0383)** — bundled root
  certificates allowed trust in distrusted emSign intermediates. Same updater
  path as above.

Two `unsound`/`yanked` warnings were also cleared in the same pass, both
in-place: **`tokio` 1.52.3 → 1.54.1** (RUSTSEC-2026-0386, `AsyncFd::new`
I/O-safety) and **`async-executor` 1.14.0 → 1.14.1** (yanked; pulled by `zbus`
through `notify-rust`, `tauri-plugin-opener` and `tauri-plugin-single-instance`).

**The unmaintained family — accepted.** Five crates in the tree are flagged
`unmaintained` (8 advisory entries: `zbus_names`, `zvariant` and
`zvariant_derive` are reported twice each, plus `proc-macro-error` and
`chrono` — see chrono's own entry below). The `zbus` family has no fix
available short of a `zbus` major, and `zbus` **is** a direct dependency
(`src-tauri/Cargo.toml`, Linux target) used for MPRIS playback detection —
`src-tauri/src/sources/mpris.rs` imports `zbus::blocking::{Connection, Proxy}`.
The same honest statement as `event-listener` below applies: the crates sit on a
dependency the app calls directly, so this is "no upstream fix exists", not "not
in the app's call path". `cargo audit` reports them as allowed warnings and
exits 0; they are recorded here so the CI job's warning count is explained
rather than merely tolerated.

**`glib` 0.18.5 (RUSTSEC-2024-0429) — accepted, unfixable on Tauri 2.x.** The
advisory covers unsoundness in `VariantStrIter`'s `Iterator`/`DoubleEndedIterator`
impls and is patched only in `glib >= 0.20`. No lockfile-only bump reaches it.
The tree pins the whole gtk-rs stack at 0.18. Counted from `Cargo.lock`
(direct `[dependencies]` edges only, the crate itself excluded): **eight**
crates depend on `gtk` — `libappindicator`, `muda`, `tao`, `tauri`,
`tauri-runtime`, `tauri-runtime-wry`, `webkit2gtk`, `wry` — and **twelve** on
`glib` (`atk`, `cairo-rs`, `gdk`, `gdk-pixbuf`, `gdkx11`, `gio`, `gtk`,
`javascriptcore-rs`, `libappindicator`, `pango`, `soup3`, `webkit2gtk`).
`rfd` is `gtk-sys`-only, so it appears in neither list; `tray-icon` is in
neither either — it reaches gtk only through `muda` and `libappindicator`.
Exactly one `glib` version is resolved, 0.18.5. Clearing the advisory needs a coordinated ecosystem bump in
which those crates move to gtk-rs 0.20 together.
RustSec classifies it `informational = "unsound"`, so `cargo audit` reports it
as an allowed **warning** and still exits 0. Reachability: the affected impls
require `glib` object iteration, which this app does not perform — it uses
Tauri's tray and dialog APIs and never iterates a `glib` object collection
itself. The only entry point to the unsound type is `Variant::array_iter_str`,
the sole constructor of `VariantStrIter`, and `grep -rn array_iter_str` over
every vendored crate in the dependency graph returns **zero** call sites outside
`glib` itself.

**Expiry is enforced, not remembered.** The "re-evaluate when Tauri 3 lands"
instruction this policy used to carry is prose, and prose does not notice that
the ecosystem moved. `src-tauri/tests/accepted_risk_currency.rs` now reads
`Cargo.lock` on every `cargo test` and **fails** the moment `glib` resolves at or
above 0.20.0 (or disappears from the tree entirely). That failure is the signal
to delete this section and the matching commentary in the `dep-audit` job of
`ci.yml`. Today's tree resolves 0.18.5, so the acceptance is live, and a
`cargo update -p glib --precise 0.22.10` probe confirms it cannot be raised in
place: `gtk v0.18.2` requires `glib "^0.18"`. Tauri 3.0.0-alpha.6 still takes
`gtk = "^0.18"` too, so the migration has not arrived.

Two further `unsound` warnings are accepted. Neither is a *direct* dependency of
this crate, but they differ in how far the app actually reaches them:

- **`anyhow` (RUSTSEC-2026-0190)** — unsoundness in `Error::downcast_mut()`.
  `src-tauri/Cargo.toml` has no `anyhow` entry; it is pulled transitively by
  `tauri`, `tauri-plugin`, `tauri-plugin-fs`, `tauri-utils` and the `wasm-*`
  tooling chain. `grep -rn anyhow src-tauri/src/` returns nothing — the app
  never imports it. Its own error paths use `Result<T, E>` with typed variants
  (AGENTS.md §4), so the affected `downcast_mut` call is unreachable from app
  code.
- **`event-listener` (RUSTSEC-2026-0221)** — allows `!Send` tags to cross a
  thread boundary. There is no `event-listener` entry in
  `src-tauri/Cargo.toml`, **but the app does reach it**: `zbus` IS a direct
  dependency (`src-tauri/Cargo.toml:117`, Linux target only), and the app
  calls zbus directly for Linux MPRIS playback detection —
  `src-tauri/src/sources/mpris.rs:36` imports `zbus::blocking::{Connection,
  Proxy}` and `:37` `zbus::names::OwnedBusName`. zbus pulls `event-listener`
  through its async stack (`async-broadcast`, `async-lock`, `async-process`).
  The app still never constructs an `event-listener` tag itself; every tag
  originates inside zbus's own async internals, and the app only uses zbus's
  blocking session-bus API. So the unsound crossing is confined to library
  code — but the honest statement is that it sits on a dependency the app
  calls directly, not that it is "not in the app's call path".

Both are `informational = "unsound"` in the RustSec database, so `cargo audit`
reports them as allowed warnings and still exits 0. They are recorded here so
the `dep-audit` job's warning count is explained rather than merely tolerated.

**`chrono` 0.4.45 (RUSTSEC-2026-0543) — accepted, no patched version exists.**
This one is a *direct* dependency (`src-tauri/Cargo.toml:71`, `features =
["serde"]`) and the app reaches it on real paths: token expiry in
`src-tauri/src/cli.rs:339` and `src-tauri/src/deep_link.rs:42`, presence gating
in `src-tauri/src/polling/gate.rs:12`, and the decision history in
`src-tauri/src/history.rs:24`. The advisory is a maintenance-status warning,
not a defect in a specific API: RustSec names `jiff` and `time` as
alternatives and publishes no fixed version, so no lockfile-only bump exists.
Replacing `chrono` changes timestamp parsing and the `ts-rs` `chrono-impl`
binding, so it needs a dedicated migration with its own tests, not a security
lockfile PR. It is an allowed warning and is recorded here so the remaining
count of 11 is explained rather than merely tolerated.

## Release Pipeline Token Rotation

The release workflow (`.github/workflows/release.yml`) uses one repository secret to publish to package managers: `WINGET_TOKEN`. It is a personal access token (PAT) held by the maintainer and must be rotated every 30 days to limit blast radius if the token leaks through any other channel (CI logs, fork history, developer machine, etc.). The former `HOMEBREW_TAP_TOKEN` was retired with the macOS release target in V6 and is no longer an active release secret (see `docs/RELEASING.md`).

| Secret | Scope | Stored where | Rotation check |
|---|---|---|---|
| `WINGET_TOKEN` | `public_repo` + `workflow` on `Carme99/winget-pkgs` fork only (classic PAT; `komac sync-fork` then PR fork → `microsoft/winget-pkgs`) | GitHub Actions secrets | When did the token last rotate? If >30 days, generate a new classic PAT with the same scope, update the secret, revoke the old one. |

**Rotation procedure:**
1. Generate a new PAT on GitHub: for `WINGET_TOKEN` create a **classic PAT** (Settings → Developer settings → Personal access tokens → Tokens (classic)) with scopes `public_repo` + `workflow` on the `Carme99/winget-pkgs` fork (vedantmgoyal2009/winget-releaser requires classic + workflow scope; fine-grained 422s with "workflow scope required"). See table above for scope.
2. In the PresenceJam-Desktop repo, go to Settings → Secrets and variables → Actions. Update the `WINGET_TOKEN` secret value to the new token.
3. Revoke the old token on GitHub (Settings → Developer settings → Personal access tokens → … → Delete).
4. Trigger a dry-run of the release workflow (push a `v0.0.0-test` tag, then delete it) to confirm the new token works.
5. Record the rotation in the repo's release notes / changelog under "Internal / security".

**Why a classic PAT is unavoidable here:** A classic PAT grants the token owner full access to every repository they can see, which is why a fine-grained PAT is preferred where a workflow supports it. The winget releaser action only supports classic PATs with `workflow` scope (fine-grained returns 422), so `WINGET_TOKEN` stays classic but is scoped to the `Carme99/winget-pkgs` fork, not `microsoft/winget-pkgs`, and that fork-scoping plus the 30-day rotation bounds its exposure.

**Why 30 days:** A compromise window of 30 days balances the operational cost of rotation against the average time-to-detection for token misuse in monitoring (per GitHub's own PAT guidance). A 30-day window bounds a leaked PAT's exposure to a month, and the token is fork-scoped so rotation is cheap. `docs/RELEASING.md` requires the same 30-day cadence; a longer one increases the blast radius of any leak.

## Open Source

PresenceJam is open source. You're encouraged to review the code yourself:

- [GitHub Repository](https://github.com/Carme99/PresenceJam-Desktop)
- Key security-sensitive files: `src-tauri/src/spotify.rs`, `src-tauri/src/teams.rs`, `src-tauri/src/polling/`, `src-tauri/src/token_io.rs`, `src-tauri/src/keychain.rs`, `src-tauri/src/profanity.rs`

Contributions that improve security are welcome.
