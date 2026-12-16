# Auth and tokens

> Spotify PKCE, the Teams device-code flow, the Graph presence calls, and the `presencejam://` deep-link routing that binds them.
>
> Part of the architecture docs — start at the [architecture index](../../ARCHITECTURE.md).
>
> **macOS is not shipped in V6:** the macOS deep-link re-claim path described
> below is dormant `cfg`-gated code, not a supported target — see
> [PLATFORMS.md](../PLATFORMS.md#macos--not-shipped-in-v6).

## Authentication Flows

### Spotify OAuth (Authorization Code + PKCE, public client)

```mermaid
sequenceDiagram
    actor User
    participant App as PresenceJam
    participant Spotify as Spotify<br/>accounts.spotify.com
    participant Browser

    User->>App: Enter Client ID (Settings/Onboarding)
    App->>App: bind one-shot loopback listener 127.0.0.1:<port>/callback
    Note over App: busy fixed port retries on an ephemeral loopback port;<br/>presencejam://callback only if loopback cannot bind or caller configured it
    App->>App: generate PKCE code_verifier (64 random bytes)
    App->>App: compute code_challenge = SHA256(verifier)
    App->>App: build auth URL, open in system browser
    Note over App,Spotify: redirect_uri defaults to<br/>http://127.0.0.1:8899/callback<br/>(RFC 8252 loopback; Spotify redirects to the port we own)
    User->>Browser: Login + Authorize
    Browser-->>App: GET /callback?code=…&state=… (loopback)<br/>or presencejam://callback?code=…&state=… (fallback)
    App->>Spotify: POST /api/token (grant_type=authorization_code,<br/>code, code_verifier, client_id, redirect_uri)
    Note over App,Spotify: no client_secret, no Authorization: Basic
    Spotify-->>App: access_token + refresh_token
    App->>Spotify: POST /api/token (grant_type=refresh_token,<br/>refresh_token, client_id)
    Spotify-->>App: new access_token + refresh_token
    App->>App: persist tokens + auth_method + authorized_at<br/>to tokens.json (atomic encrypted write)
```

**Notes:**

- V6-13 makes Spotify an **optional public client**. A fresh authorization is
  authorization-code + PKCE (S256) with no client secret: the token exchange
  sends `client_id`, `code_verifier` and `redirect_uri`, and the refresh sends
  `client_id` in the form body. Neither carries an `Authorization: Basic`
  header. Spotify documents this shape for public PKCE clients:
  <https://developer.spotify.com/documentation/web-api/tutorials/code-flow>.
- The default redirect is the RFC 8252 loopback listener
  `http://127.0.0.1:8899/callback`. `start_spotify_auth` accepts any
  `http://127.0.0.1:<port>/callback` (port `0` requests an ephemeral port) and
  binds a **bounded** local listener for it (300 s, ignores stray/favicon
  requests without a valid code, a short per-connection read/write timeout so
  a silent local connection cannot hold the accept loop, a minimal success
  page written only after the token exchange succeeds). A busy fixed port
  retries binding on an ephemeral loopback port and uses that effective URI —
  it does **not** switch schemes,
  because a public-client app registered with the loopback URI would reject an
  unregistered `presencejam://callback` redirect. The deep-link fallback is
  reserved for platforms where loopback cannot be bound at all, or callers that
  explicitly configured `presencejam://callback`. The `state` parameter is
  still the CSRF token **and** the per-launch anti-hijack binding; the loopback
  listener redeems the code through the same `handle_spotify_callback` handler,
  so both redirect paths share the same validation ladder and token request.
  An `error=`/`error_description=` redirect (e.g. `access_denied`) is terminal
  only when its `state` matches the pending flow: it writes a failure page and
  emits `spotify-auth-failed`. A stray error callback without the pending state
  is ignored and the listener keeps waiting. The onboarding/Settings UI asks
  for the Client ID only; no Client Secret field is shown and the keychain
  flags are preserved rather than marked present after a PKCE onboarding. The
  redirect allowlist accepts any `http://127.0.0.1:<port>/callback`, including
  the default port 80 that `Url` normalises away.
- **Legacy sessions keep refreshing.** A `tokens.json` written before V6-13 has
  no `auth_method`; it deserializes as `legacy_secret` and refreshes with the
  client secret held in the OS keychain, exactly as before. New PKCE sessions
  set `auth_method: pkce`, and `authorized_at` records the authorization
  instant. There is no forced logout or credential rewrite on upgrade.
- **Refresh-token expiry.** Spotify expires a refresh token six months after
  authorization (and a refresh does not extend it). `get_spotify_auth_status`
  projects `authorized_at`, `refresh_expires_at` (182 days), `warning_at`
  (167 days, ~5.5 months), `refresh_expiring_soon` / `refresh_expired`, and a
  stable `spotify_refresh_expiring_soon` / `spotify_refresh_expired` code plus
  guidance. A pre-V6-13 session has no recorded authorization time, so the
  status reports no expiry rather than inventing one.
- **Errors are actionable.** A token-endpoint 403 with the documented
  `QUOTA_EXCEEDED` envelope maps to `SpotifyApiError::QuotaExceeded` (user code
  `quota_exceeded`, guidance: wait for the quota window to reset); a plain or
  other-reason 403 maps to `Http` 403 (user code `forbidden`, guidance pointing
  at the Spotify Developer Dashboard app settings). A 400 `invalid_grant` still
  means the refresh token is dead and raises the reconnect prompt.
  `SpotifyApiError::user_code()` and `guidance()` are the contract the V6-13b
  UI renders.
- **Spotify is optional.** Teams is the required provider. `is_onboarding_complete`
  accepts a Teams-only install, and the polling loop no longer requires a
  Spotify session for `playback.source = system` (or the OS-first `auto` path);
  only the explicit Spotify source waits for a session.
- The OS keychain / Secret Service write for a legacy secret happens via
  `keychain.rs`; failure to reach a working keychain surfaces a user-actionable
  error pointing at [SETUP.md#linux-keyring](../../SETUP.md#linux-keyring).

### Microsoft Teams Device Code Flow

```mermaid
sequenceDiagram
    actor User
    participant App
    participant Microsoft as Microsoft<br/>login.microsoftonline.com
    participant Teams as Microsoft Graph API

    User->>App: Click "Sign in with Microsoft"
    App->>Microsoft: POST /devicecode
    Microsoft-->>App: user_code + verification_uri
    App->>User: Display code + URL
    User->>Browser: Visit verification_uri, enter code
    User->>Microsoft: Enter code in browser
    loop Poll at server interval (clamped 1-15s)
        App->>Microsoft: POST /token (device_code)
        Note over Microsoft: authorization_pending
    end
    Microsoft-->>App: access_token + refresh_token
    App->>Teams: POST /me/presence/setStatusMessage
    Teams-->>App: 200 OK
```

The app polls Microsoft's token endpoint at the server-provided device-code `interval`, clamped to 1-15s per RFC 8628 §3.5 (+5s on each `slow_down` response), while the user completes the browser auth. Once authorized, tokens are stored and the status message is set via Graph API.

#### Borrowed application identity

The device-code flow does **not** use a PresenceJam-owned Microsoft Entra app registration. `teams.rs::MICROSOFT_GRAPH_CLIENT_ID` borrows the public-client id `14d82eec-204b-4c2f-b7e8-296a70dab67e` — *project assertion; the id itself is byte-exact and test-pinned, but this repository cannot verify whose tenant owns that registration, and it maintains no copy of the registration record.* The project treats it as Microsoft's first-party **Microsoft Graph Command Line Tools** registration. The id is not a secret, and this flow does not use a client secret or tenant credential.

That shared identity has shared consequences: Microsoft consent, attribution, policy, and service changes apply to PresenceJam and other consumers together. A user grant or revocation entry *may* be labelled Microsoft Graph Command Line Tools even when PresenceJam initiated it — this is the project's expectation from the borrowed-id design rather than something confirmed against the Entra consent UI — and revoking that grant or the shared registration affects PresenceJam as well. When persistence succeeds, tokens issued to PresenceJam are stored in the encrypted local token store; if persistence fails, they remain only in `AppState` until restart. Runtime token-endpoint logging is bounded by `truncate_for_log`: bodies of 256 characters or fewer are logged unchanged, while longer bodies retain their first 256 Unicode scalar values plus a suffix containing the original byte count. The helper does not separately redact `access_token` or `refresh_token` fields, so logs may contain those values in either an unchanged short body or a retained prefix. Since V6-14 the *user-visible* sign-in failure text no longer carries a server-supplied description at all — it is a classified sentence chosen from a fixed set (see [Failure classification and session health](#failure-classification-and-session-health-v6-14)), so an untrusted `error_description` reaches only the log, never the card.

The exact delegated scope set in `MICROSOFT_GRAPH_SCOPES` is `Presence.ReadWrite Presence.Read Calendars.ReadBasic MailboxSettings.Read openid profile offline_access`.

#### Failure classification and session health (V6-14)

A Teams sign-in can fail for reasons whose remedies are not interchangeable: a
revoked refresh token is fixed by signing in again, a tenant that blocks the
device-code flow is fixed by an administrator, and a throttled response is
fixed by waiting. A single "Teams sign-in failed, reconnect" message therefore
sent users round a loop that could not work, and the Settings card rendered
Connected off one `get_sync_status` flag even when Microsoft had already
rejected the token.

Both problems are now solved at the seam between classification and display.

`teams.rs::TeamsFailureCode` is the wire contract: a `#[serde(rename_all =
"snake_case")]` enum whose variants are stable, language-neutral codes. The
frontend maps each code to localised copy
(`src/lib/components/settings/teamsFailureCopy.ts`, a `Record<TeamsFailureCode,
…>` so a new Rust variant fails `npm run check`, plus
`tests/teams-failure-copy.test.ts`, which parses the Rust enum and asserts both
directions of the mapping). The eleven codes are
`device_code_flow_disabled`, `admin_consent_required`,
`conditional_access_required`, `code_expired`, `code_declined`, `network_error`,
`refresh_token_invalid`, `session_expired`, `missing_teams_scope`,
`permission_or_licence` and `unknown`.

`classify_oauth_failure` reads the signals a response can actually carry: the
OAuth `error` code, its `error_description`, the `subError`/`suberror` field and
the numeric `error_codes` array. Only the three known Conditional Access/MFA
`AADSTS` numbers (50076, 50079, 50158) are interpreted, matched numerically and
used as corroborating signals when the textual fields are generic; arbitrary
`AADSTS` numbers are deliberately not interpreted — the numbering is not a
complete documented stable contract, and pinning meaning to an unknown number
would turn a future Microsoft change into a confidently wrong message.
Device-code policy blocks are matched before consent
problems, because a tenant that disables the flow commonly reports
`invalid_client`/`unauthorized_client`, and treating that as a consent problem
sends the user to an administrator who cannot help.

Two booleans on the enum decide what the UI may offer. `requires_reconnect`
excludes `network_error` on purpose: a dropped connection is not a dead
session, and discarding the stored sign-in over one throttled response would be
a regression. `requires_admin_action` marks the three codes
(`device_code_flow_disabled`, `admin_consent_required`,
`permission_or_licence`) whose remedy is an administrator or a licence change
rather than another sign-in attempt.

`teams.rs::connection_health` builds `TeamsConnectionHealth`, the truthful
snapshot behind both the card and Diagnostics. A session is `Connected` only
when a token is present, unexpired and no terminal failure is recorded;
`Expired` marks a token past its `expires_at`, `ReauthRequired` a recorded
reconnect-remedy failure, `ActionRequired` an admin/licence one, and
`Disconnected` the absence of a token. Every field is safe to paste publicly:
timestamps, presence flags, the decoded `scp` claim and the last failure code —
never an access or refresh token value. `REQUIRED_TEAMS_SCOPES` restricts the
"missing permission" warning to `Presence.ReadWrite` and `Presence.Read`, so a
tenant that refuses the optional `Calendars.ReadBasic` or
`MailboxSettings.Read` is not told its connection is broken.

The last failure and the last refresh verdict are recorded process-wide in
`teams.rs` (a `parking_lot::Mutex` beside the API surface rather than in
`AppState`) so every call site — the device-code poller, the token refresh, the
Graph read and write paths and pure classifiers — records the same verdict. The
refresh path carries the classified `TeamsFailureCode` on
`TeamsApiError::ReauthRequired` so the recorded code is the one derived from the
full token-endpoint envelope (including `error_codes` and `suberror`), not a
re-parse of a truncated detail; every required-scope Graph error return —
transport, parse and status — routes through `record_api_failure`, and a `/me`
404 only records once the documented `/users/{oid}` fallback also fails. The
optional fail-open working-hours read (`MailboxSettings.Read`) is deliberately
different: its failures are returned only to the import caller and never touch
the process-wide failure snapshot, because a tenant refusing an optional scope
must not make the card or Diagnostics report the presence session as broken. A
verified success clears the recorded failure, including a successful
working-hours read. `get_teams_connection_health` exposes the snapshot over
IPC; `diagnostics.rs` embeds it as the additive `teams_health` field on
`TokenMetadata`. The Settings card renders the "What went wrong" guidance from
an explicit sign-in failure or a non-connected health snapshot; a
`lastFailureCode` on a `connected` snapshot (for example a transient network
error that recovered) is shown only as the historical last-failure value in
Connection details, not beside the green Connected badge.

### Teams Presence APIs (v3.0)

The Graph **presence** surface (`setPresence` / `clearPresence` /
`getPresence`) is v1.0, delegated through that scope set. `Presence.ReadWrite`
powers status writes, `Presence.Read` powers the status gate, and `profile`
adds the `oid` claim used by the `/users/{oid}` fallback to the access-token
JWT — Microsoft's access-token claims reference states this directly for `oid`:
*"Because the `oid` allows multiple applications to correlate principals, to
receive this claim for users use the `profile` scope."*
([Access token claims reference](https://learn.microsoft.com/entra/identity-platform/access-token-claims-reference))
`Calendars.ReadBasic` and `MailboxSettings.Read` support the calendar
gate and working-hours import. All three endpoints hit
`graph.microsoft.com/v1.0`, and `sessionId` is always the borrowed
Microsoft Graph Command Line Tools client id (`MICROSOFT_GRAPH_CLIENT_ID`),
which must remain stable across status set and clear operations.

- **`set_teams_presence(availability, activity, expiration_duration)`** —
  `POST /me/presence/setPresence` first, falling back to
  `POST /users/{oid}/presence/setPresence` on 404 (the docs document only
  `/users/{id}`). The object id comes from the `oid` claim of the Teams
  access-token JWT (`teams.rs::graph_oid_from_access_token`), which is
  present once `profile` is in the scope string. Only five
  availability/activity combinations are valid; PresenceJam uses
  `Available`/`Available` for availability sync, and the expiration is
  derived rather than fixed — `polling/presence.rs::presence_expiration_duration`
  adds one re-arm period (`AVAILABILITY_REARM_SECONDS`) to the remaining
  listening time and clamps the result into `PT5M`–`PT4H`, reserving
  `PT4H` for the unknown-position and live-stream branches (#165). See the
  presence-gating section of `polling.md` for the 240 s re-arm cadence.
- **`clear_teams_presence()`** — `POST /me/presence/clearPresence`, same
  `/users/{oid}` fallback; a 404 on either path is documented success (the
  session is already gone).
- **`get_teams_presence()`** — `GET /me/presence`, parsed
  case-insensitively into `PresenceInfo { availability, activity }`
  (the docs enumerate lowercase values; real responses are PascalCase).
  Powers the status gate (issue #3.0-P2) and availability re-arm timing.

Rate limits: getPresence 1,500 req/30 s/app/tenant; presence writes
10,000 req/30 s/app/tenant — the polling loop's cadences sit far inside
both. The entire presence surface is unsupported in the China (21Vianet)
national cloud (see `docs/STATE-OF-FEATURES.md`).

## Deep Link Routing

PresenceJam registers the custom URL scheme `presencejam://` (declared in
`tauri.conf.json` under `plugins.deep-link.desktop.schemes`) to handle OAuth
callbacks. The registration runs **on every launch**, not just at install:

| Scheme                          | Used For                          |
|---------------------------------|-----------------------------------|
| `presencejam://callback`        | Spotify OAuth **legacy fallback** redirect (used only when loopback cannot be bound or the caller explicitly configured it); the default redirect is `http://127.0.0.1:8899/callback` (V6-13) |

### Routing flow

`deep_link.rs::handle_deep_link` parses the URL, matches on scheme + path, and
dispatches to `handle_spotify_callback` — the only deep-link consumer.
Teams auth uses the **device-code flow exclusively**, which needs no
redirect URI at all (and therefore no callback route). The single-instance
plugin scans the launch argv for `presencejam://…` on Windows + Linux so
opening a callback URL routes to the running instance (via the
single-instance hook) instead of spawning a second copy.

### `state` parameter is both CSRF and anti-hijack binding

Spotify echoes the OAuth `state` parameter back verbatim in the callback URL.
We piggyback two things on it:

1. **CSRF token** (random 64-byte verifier-ish) — rejected on mismatch
   in `handle_spotify_callback`, defending against cross-site initiated flows.
2. **Per-launch anti-hijack binding** — the matching verifier is also in
   `AppState::PendingSpotifyAuth.state` (in-memory only, never persisted —
   issue #65). An interceptor who steals the OAuth `code` cannot exchange it
   for tokens without the verifier, and our polling thread's verifier cache
   keeps the secret off disk.

### Per-launch scheme re-registration (further mitigates #66)

`tauri-plugin-deep-link`'s `register_all()` is invoked in the desktop
`setup` block on every launch. Behavior by platform:

- **Windows:** writes `HKCU\Software\Classes\presencejam` — last-writer
  wins. A foreign app that pre-registered the scheme gets clobbered.
- **Linux:** writes `<binary>-handler.desktop` — for this build
  `~/.local/share/applications/presence-jam-handler.desktop` — with
  `MimeType=x-scheme-handler/presencejam`, then runs `update-desktop-database`
  on that directory and `xdg-mime default` against the file. The filename comes
  from the running binary's own name (`bin.file_name()` in the plugin), so it
  tracks `src-tauri/Cargo.toml`'s `name = "presence-jam"`, **not** the
  `presencejam` product name. The directory is Tauri's `data_dir()`, which on
  Linux is plain `$XDG_DATA_HOME`/`~/.local/share` with **no** bundle-id
  subfolder — so the file lands in the same XDG applications directory a
  package manager uses, under a different filename. Same last-writer
  semantics. (`~/.local/share/applications/presencejam.desktop` is a
  *different*, user-written launcher entry from the AppImage recipe in
  [README](../../README.md) / [SETUP](../../SETUP.md); the app never creates
  that one.)
- **macOS:** the plugin's `register` returns `Err(UnsupportedPlatform)`, and the
  error arm of that call is now the load-bearing path (4.6, #66/#628). macOS
  claims a URL scheme through the app bundle's `CFBundleURLTypes`, and
  LaunchServices gives the **first** claimant priority, so the plugin call cannot
  take `presencejam://` back from an app that registered it first. The setup hook
  therefore calls `macos_deeplink::claim`, which issues
  `LSSetDefaultHandlerForURLScheme` (CoreServices, via `objc2-core-services`) —
  that writes the user's *preferred* handler and does override first-come-first-
  served registration. The scheme list is read from the same
  `tauri.conf.json` the plugin reads, so a scheme added there is re-claimed
  automatically; the call is latched to at most once per process
  (`macos_deeplink::CLAIMED`, consumed on the *attempt*). Apple marks the symbol
  deprecated as of macOS 12 — the module documents accepting it deliberately,
  because the supported replacement
  (`-[NSWorkspace setDefaultApplicationAtURL:toOpenURLsWithScheme:completionHandler:]`)
  is asynchronous and would have to be re-entered from an Objective-C block
  during startup. Failure is only logged: under `tauri dev` the process is a bare
  binary rather than a bundle, so `kLSNotAnApplicationErr` is expected, and the
  #65 PKCE launch-binding defence covers the gap either way.

On a `name` mismatch (an attacker pre-registers before launch), the
local-machine registry / desktop file reflects our (last-write) entry. All three
platforms now re-claim on every launch: Windows and Linux through the plugin's
`register_all()`, macOS through the CoreServices call above. The residual risk is
an attacker that registers **between** our launch and the callback — accepted,
and mitigated by the PKCE verifier never leaving `AppState` (#65).
