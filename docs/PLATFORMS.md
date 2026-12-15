# Supported platforms

What the release pipeline actually builds and serves — the build matrix in
`.github/workflows/release.yml` and the `platforms` keys in the generated
`latest.json`. Anything not listed here is unsupported: it may run, but no
build, package or update path is produced for it.

| Platform | Architecture | Shipped packages | Update path | Caveats |
|----------|--------------|------------------|-------------|---------|
| Windows 10 / 11 | x64 | `PresenceJam-<tag>-setup.exe` (NSIS, per-user, the updater payload); `PresenceJam-<tag>.msi` for managed installs | in-app updater, `windows-x86_64` | The `.msi` installs per-machine and a non-admin cannot update it, so the updater ships the NSIS `setup.exe`. | Builds are unsigned — SmartScreen warns on first install. |
| Linux (glibc) | x86_64 | `PresenceJam-linux-amd64.deb`, `PresenceJam-linux-amd64.rpm`, `PresenceJam-linux-amd64.AppImage` | in-app updater, `linux-x86_64` (the AppImage payload; a `.deb`/`.rpm` install is offered its own asset instead) | A running Secret Service keyring daemon is a hard requirement. Non-glibc distributions (Alpine, Void) are unsupported. GNOME/Wayland needs the AppIndicator extension for the tray icon, and the AppImage ships no launcher entry of its own. |

Notes:

- The two updater keys in the table are the only ones published. A platform
  missing from `latest.json` cannot self-update even if a build exists for it.
- Changing the build matrix or the `platforms` block means updating this page in
  the same pull request, so the two cannot drift apart.
- Linux tray requirements are in
  [TROUBLESHOOTING.md — Linux: no tray icon and no window](../TROUBLESHOOTING.md#linux-no-tray-icon-and-no-window),
  the keyring requirement in [SETUP.md — Linux: System Keyring Required](../SETUP.md#linux-system-keyring-required),
  and the AppImage launcher recipe in [README.md](../README.md#linux-install).

## macOS — not shipped in V6

macOS was dropped from the release matrix for V6: a build users can actually
install needs paid Apple Developer signing and notarisation, which this project
does not fund (issue #90). There is therefore **no** `.dmg`, no Homebrew cask,
no `darwin-aarch64` key in `latest.json` and no `macos-latest` leg in
`release.yml` or `ci.yml`.

The macOS code paths still present in `src-tauri/` (the app menu,
`macos_deeplink.rs`, the dock-badge toggle and the `#[cfg(target_os = "macos")]`
arms) are dormant and untested by CI. They are kept because they are
`cfg`-gated and cost Windows/Linux nothing; a local macOS build may compile but
is **not** a supported target and receives no updates. Re-adding macOS means:
a `macos-latest` matrix entry with signing/notarisation, a `darwin-*` entry in
`latest.json`, and a distribution channel — not just reinstating the CI leg.
