# Releasing PresenceJam

How a release is cut, what enforces the version numbers, and how the tag becomes
a published, auto-updatable build. Everything here is derived from
[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) and
[`.github/workflows/release.yml`](../.github/workflows/release.yml) — if this
page and a workflow disagree, the workflow wins; fix the page.

Index of the docs: [`README.md`](./README.md). Post-release verification lives in
[`STATE-OF-FEATURES.md`](./STATE-OF-FEATURES.md).

---

## 1. Version-bearing files

Five files, **six literals** — plus a seventh file (`com.presencejam.app.metainfo.xml`) that is not a literal but is gated the same way:

| # | File | Literal | Notes |
| --- | --- | --- | --- |
| 1 | [`package.json`](../package.json) | top-level `"version"` | npm package version |
| 2 | [`package-lock.json`](../package-lock.json) | top-level `"version"` | the lockfile's own version |
| 3 | [`package-lock.json`](../package-lock.json) | `packages[""].version` | the root package entry inside `packages` |
| 4 | [`src-tauri/tauri.conf.json`](../src-tauri/tauri.conf.json) | `"version"` | **the version the built binary self-reports** — the one the updater compares against |
| 5 | [`src-tauri/Cargo.toml`](../src-tauri/Cargo.toml) | `version = "…"` under `[package]` | crate `presence-jam` |
| 6 | [`src-tauri/Cargo.lock`](../src-tauri/Cargo.lock) | `version = "…"` in the `[[package]] name = "presence-jam"` block | the workspace member's locked version |
| 7 | [`src-tauri/linux/com.presencejam.app.metainfo.xml`](../src-tauri/linux/com.presencejam.app.metainfo.xml) | newest `<release version="…">` | **Not a plain literal.** `release.yml` greps the *first* `<release version=` and fails the build when it is not the version being tagged, so a cut must **prepend** a new `<release>` entry rather than edit the existing one. This is the gate that silently under-counts if it is missed. |

Find them all (replace `<old-version>` with the version you are leaving):

```bash
grep -n '"version"' package.json package-lock.json src-tauri/tauri.conf.json
grep -n '^version' src-tauri/Cargo.toml
grep -n -A2 '^name = "presence-jam"' src-tauri/Cargo.lock
grep -n -m1 '<release version=' src-tauri/linux/com.presencejam.app.metainfo.xml
```

### The `package-lock.json` trap

`package-lock.json` also carries a `"version"` for every dependency entry, and a
dependency's version is free to coincide with the app's — `cssstyle` did exactly
that at an earlier cut. Only **two** literals in that file are ours: the top-level
`version` and `packages[""].version`. Never touch a dependency block. Check the
pair against `package.json` rather than grepping for a version string, which
cannot tell the two apart:

```bash
jq -r '.version, .packages[""].version' package-lock.json   # both must be the new version
jq -r .version package.json                                 # and must match this
```

### How the six literals are gated

The PR-time and tag-time gates now check the same set of version-bearing sites
at different moments:

- `ci.yml`, job `version-consistency` — runs
  [`scripts/ci/check-version-consistency.sh`](../scripts/ci/check-version-consistency.sh),
  which compares all six literals (the three manifests plus both
  `package-lock.json` literals and `Cargo.lock`'s `presence-jam` entry), the
  newest `<release version="…">` in the AppStream metainfo, and the CHANGELOG's
  `[Unreleased]` / top released section / link-definition invariants. It also
  checks the single-line anchors `scripts/release/cut.sh` relies on and runs
  `cut.sh verify` as a cross-check, so a literal a cut script cannot edit fails
  at PR time rather than at a tag. The fixture suite
  [`tests/version-consistency-gate.test.sh`](../tests/version-consistency-gate.test.sh)
  proves each site fails independently and that the real tree passes; it runs
  in the `release-tooling-checks` job.
- `release.yml`, step "Verify version consistency" in the `resolve-tag` job —
  the tag-time gate compares the six literals against the tag being cut. It runs
  before the build matrix, so a tag cannot publish a lock that disagrees with the
  binary it ships.

The cargo steps also run with `--locked` (fmt takes no such flag), so a
`Cargo.lock` that has drifted from `Cargo.toml` fails the run instead of being
quietly rewritten on the runner. A legitimate dependency update therefore lands
in the PR that changes the lock, never in a release build.


Bump all six literals, every time.

[`scripts/release/cut.sh`](../scripts/release/cut.sh) does exactly this and
nothing else. Its regression suite,
[`tests/release-cut-script.test.sh`](../tests/release-cut-script.test.sh), runs
in CI as part of the `Release tooling checks` job.

## 2. CHANGELOG rules

`CHANGELOG.md` is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) with
`Added` / `Changed` / `Fixed` / `Security` sections. During development, entries
go under `## [Unreleased]`.

At release time, **in one commit**:

1. rename `## [Unreleased]` → `## [X.Y.Z] - YYYY-MM-DD`,
2. add a fresh, empty `## [Unreleased]` section on top for the next cycle (each
   cut leaves `Added` / `Changed` / … headings behind it, as the file does
   today), and
3. add the new section's link definition:

   ```markdown
   [X.Y.Z]: https://github.com/Carme99/PresenceJam-Desktop/compare/vPREVIOUS...vX.Y.Z
   ```

4. re-base the `[Unreleased]` definition on the tag you just created, or the new
   empty section links to the wrong diff range:

   ```markdown
   [Unreleased]: https://github.com/Carme99/PresenceJam-Desktop/compare/vX.Y.Z...HEAD
   ```

The `changelog-links` job in `ci.yml` iterates every `^## [X]` header and fails
on the first one whose `[X]:` definition is missing
(precedent: issues #437/#438). **This is the trap that shipped a broken run:**
on `release/4.6` the section was renamed without adding the link definition in
the same commit and CI run **#423** failed on exactly that job. Rename and
define together, or not at all.

## 3. CI gates a release PR must pass

`ci.yml` triggers on pull requests into `main` and pushes to `main`. Failable
jobs (the Name column is the check context shown on the PR's checks list):

| Job | Name | What it does |
| --- | --- | --- |
| `rust-platform-check` | Rust check (Windows) | `cargo check --all-targets` on Windows — the compile gate for `cfg(windows)` code |
| `windows-cli-smoke` | Windows CLI smoke (--help prints) | Real release build + `cmd /c --help` smoke + regression test |
| `frontend` | Frontend (npm build + ts-rs codegen) | `npm run build`, `cargo test --lib`, `npm run check`, `npm run test:coverage`, and `npm run test:browser` |
| `rust` | Rust (cargo check) | `cargo fmt --check`, `cargo check --all-targets`, and `cargo test --all-targets` on Linux |
| `rust-clippy` | Rust clippy | `cargo clippy -- -D warnings` |
| `changelog-links` | CHANGELOG link definitions | Every `## [X]` header needs a matching `[X]:` definition |
| `docs-links` | Docs links | Relative markdown links and `#anchor` targets resolve |
| `version-consistency` | Version consistency | All six literals, the metainfo release entry and the CHANGELOG invariants agree at PR time (`scripts/ci/check-version-consistency.sh`) |
| `secret-scan` | Secret scan (gitleaks) | Gitleaks scans repository history |
| `dep-audit` | Dependency audit (cargo + npm) | npm production audit gates; `cargo audit` gates on vulnerabilities and on drift from the pinned advisory inventory (`src-tauri/tests/fixtures/accepted-advisories.json`); the full npm tree is advisory |
| `no-vendored-binaries` | No vendored binaries | Fails on untracked, unignored root paths |
| `cargo-deny` | Cargo deny (licenses + sources) | Cargo-deny checks licenses and sources |
| `rust-coverage` | Rust coverage (llvm-cov) | Line coverage ≥ 72.7% plus per-file floors (polling/iteration.rs 36.0, polling/clocks.rs 95.9, config/mod.rs 96.6, token_io.rs 78.7), calibrated from the measured baseline on base dba0ccc |
| `release-tooling-checks` | Release tooling checks | `bash -n scripts/release/cut.sh` plus `tests/release-yaml-packaging-checks.test.sh`, `tests/release-cut-script.test.sh`, `tests/version-consistency-gate.test.sh` and `tests/advisory-inventory-check.test.sh` — the regression suites for the release YAML, the cut script, the PR-time version gate and the advisory pin. Failable, so a change to any tool is gated at PR time. |

The Rust test suite runs on **Linux only** — the `rust` job executes
`cargo test --all-targets`. The Windows leg (`rust-platform-check`) keeps
`cargo check --all-targets` because the current test binary aborts at loader
before tests run (`STATUS_ENTRYPOINT_NOT_FOUND`). Compiling platform-gated code
is still required there: a `cargo check` alone catches `cfg`-guarded breakage
even though it does not execute runtime tests. Re-expand the Windows test leg
**once the dev-dependency hazard is removed, not when an image changes** — see
the `rust-platform-check` job in `ci.yml` for the paired binary-fingerprint
evidence from PR #1116, and record any further platform-specific reduction
here rather than leaving it implied.

macOS is not a CI leg at all in V6: it was dropped from the release matrix
(paid signing/notarisation is out of scope, issue #90) and the cross-platform
job was reduced to its Windows leg with it.

## 4. The tag → publish chain (`release.yml`)

Trigger: a push of a `v*` tag, **or** `workflow_dispatch` with the `tag` input
(a manual re-cut of an existing tag; required when dispatching from a non-tag
ref). Concurrency keys on `release-<event>-<ref>`, so a re-cut does not queue
behind the tag-push run.

1. **`resolve-tag`** — resolves the tag (`inputs.tag` for a
   dispatch, else `GITHUB_REF_NAME`), rejects anything that is not `v*`,
   verifies the tag exists with `git ls-remote --exit-code --tags`, checks the
   repository out **at that tag**, then runs the tag/version check: `EXPECTED` =
   the tag without its leading `v`, compared against all six literals in §1 —
   `tauri.conf.json`, `package.json`, both `package-lock.json` literals,
   `Cargo.toml` and `Cargo.lock`'s `presence-jam` entry. Drift fails the run
   here — before any compile — because a mismatch means the shipped binary
   self-reports a different version than `latest.json` advertises, which makes
   the updater re-offer the same update forever (issue #605). The resolved
   `tag` output is consumed by every downstream job instead of
   `github.ref_name`. The same job then requires the release's documentation to
   exist *before* anything builds (issue #834): `CHANGELOG.md` must carry a
   `## [X.Y.Z]` section and `docs/STATE-OF-FEATURES.md` a
   `# State of Features — vX.Y.Z` header, or the run fails with an `::error::`
   naming the missing file. A pre-release tag (`vX.Y.Z-beta.N`) is gated
   against the section of the version it will become.
2. **`verify`** (`needs: resolve-tag`) — checks out the same tag and reruns the
   `ci.yml` gate set there (fmt, clippy, `cargo test`, `npm run check`,
   `npm run test:coverage` — the coverage ratchet, not bare `npm test` — and
   `npm run test:browser`, with Chromium plus Linux system deps). `ci.yml` only
   runs on PRs and `main`, so without this job the exact commit that produces
   user-facing binaries would never be tested — worst case on a re-cut of a
   commit that never saw CI.
3. **`build`** (`needs: [resolve-tag, verify]`) — two-OS matrix:

   | OS | Target | Artifact (upload) | Packaged files |
   | --- | --- | --- | --- |
   | `windows-latest` | default | `PresenceJam-<tag>-windows` | `PresenceJam-<tag>-setup.exe`, `PresenceJam-<tag>.msi` |
   | `ubuntu-latest` | default | `PresenceJam-<tag>-linux-amd64` | `PresenceJam-linux-amd64.deb`, `PresenceJam-linux-amd64.rpm`, `PresenceJam-linux-amd64.AppImage` |

   macOS is **not** in the matrix for V6 (see
   [PLATFORMS.md](./PLATFORMS.md#macos--not-shipped-in-v6)): no macOS artifact
   exists, so nothing downstream may depend on one.
   The Windows leg ships both installers: the per-user NSIS `setup.exe` (what
   `latest.json` points at, no elevation needed) and the per-machine MSI for
   managed machines. Uploads fail on missing files (`if-no-files-found: error`),
   the build job prints every packaged file with its byte count, and each
   packaged artifact also gets a SLSA attestation
   (`actions/attest-build-provenance`, `subject-path: matrix.bundle_path`).

   **Everything this job produces is unsigned, deliberately** (issue #828): the
   two `npx tauri build` steps run with an inline
   `--config '{"bundle":{"createUpdaterArtifacts":false}}'` and no signing
   secrets in their environment, because the compile executes far more than
   this crate — `npm run build` (Vite plus every plugin under `node_modules`)
   and build scripts for the whole dependency tree all inherit that
   environment, and anyone who can read it can sign an update every installed
   client accepts.

   The Linux leg also runs `appstreamcli validate` over
   `src-tauri/linux/com.presencejam.app.metainfo.xml` before the compile,
   requires that file's newest `<release>` entry to name the version being cut,
   and asserts afterwards that the metainfo is inside both the `.deb` and the
   `.rpm` — a package without it never appears in GNOME Software or KDE
   Discover.

4. **`sign`** (`needs: [resolve-tag, build]`, `environment: release-signing`) —
   the only job holding `TAURI_SIGNING_PRIVATE_KEY` and its password, exported
   to one step (`Sign updater payloads`) rather than the job, so `npm ci` and
   its lifecycle scripts never see them. It downloads the unsigned payloads and
   runs `npx tauri signer sign` over each: the Windows `setup.exe` and `.msi`,
   and the Linux `AppImage`. Signatures land in a flat
   `signatures` artifact (the release job reads them from there) and are
   attested too, which is the provenance the build job used to give them while
   it produced them. Add required reviewers to the `release-signing`
   environment in the repository settings, or a tag push can sign and publish
   without a human — until then the environment exists but gates nothing.
5. **`release`** (`needs: [resolve-tag, build, sign]`) — checks the tag out (it needs
   `CHANGELOG.md`), downloads all artifacts (`digest-mismatch: error`), writes
   `SHA256SUMS.txt` (one `"<sha256>  <filename>"` line per file; unsigned, and
   deliberately not covered by the build attestation), extracts this version's
   `CHANGELOG.md` section into `notes.md` — from the `## [X.Y.Z]` header to the
   next `## [` header, with an empty body failing the job — and publishes the
   Release with `ncipollo/release-action` **tagged explicitly with the resolved
   tag**, passing that file as `bodyFile`. `generateReleaseNotes` is off on
   purpose: the body users read is the curated section, not GitHub's generated
   PR list (`allowUpdates: true` so a re-cut replaces the body,
   `artifacts: artifacts/**/*`). It then generates `latest.json`:

   ```json
   {
     "version": "<tag without v>",
     "pub_date": "<UTC RFC3339>",
     "platforms": {
       "windows-x86_64": { "url": "…/PresenceJam-<tag>-setup.exe", "signature": "<.sig contents>" },
       "linux-x86_64":   { "url": "…/PresenceJam-linux-amd64.AppImage", "signature": "<.sig contents>" }
     }
   }
   ```

   Signature values are the **contents** of the `.sig` files (minisign output),
   not paths, and they come from the `sign` job's `signatures` artifact; a
   missing or empty `.sig` fails the job. `latest.json` is uploaded
   with `gh release upload --clobber`, then "Verify latest.json assets in
   release" requires every URL the manifest advertises to be a published
   asset, pins the `.deb`/`.rpm`/`AppImage`/`setup.exe` payload names on top of
   that, and (on a beta tag) resolves the rolling beta
   manifest — the updater has no GitHub auto-discovery and treats a 404 on a
   platform URL as "no update" **silently**, so a missing asset would strand
   every client (the v3.1.0 → v3.2.0 Windows incident, see
   [`archive/windows-update-chain-v3.2.md`](./archive/windows-update-chain-v3.2.md)).
6. **`winget`** (`needs: [resolve-tag, release]`) — `vedantmgoyal2009/winget-releaser`
   for `PresenceJam.PresenceJam`, submitting through the fork
   `Carme99/winget-pkgs` (`fork-user`). Requires `WINGET_TOKEN`: a **classic**
   PAT with `public_repo` **and** `workflow` scopes (fine-grained is
   unsupported; the fork must be synced with upstream before the manifest branch
   is created). The job runs behind the `winget-publish` GitHub environment —
   configure required reviewers for it, or the gate is decorative. The token is
   account-wide (`public_repo` reaches every public repository the account can
   push to, `workflow` reaches `.github/workflows` in this repository), so
   rotate it every 30 days and treat a leak as a full-repository compromise:
   revoke first, then review recent workflow runs and branch/tag history.

The former `homebrew` job (which rendered a cask from
`homebrew/presence-jam.rb` into `carme99/homebrew-tap`) was **removed with
macOS** in V6 — there is no DMG for a cask to point at. If macOS is ever
reinstated, that job, the cask template and the `HOMEBREW_TAP_TOKEN` secret have
to come back together with the build leg.

### Linux install channels

One `tauri build` produces three x86_64 formats: `.deb` (Debian, Ubuntu, Mint,
popOS), `.rpm` (Fedora, RHEL, openSUSE) and `.AppImage` (everything else).
`latest.json`'s `linux-x86_64` key points at the **AppImage**, because
tauri-plugin-updater replaces a running AppImage in place.

A `.deb` or `.rpm` install cannot use that payload directly — the plugin rejects
AppImage bytes as an invalid updater binary — so `updater_bg::install_method_for`
branches on the **running** bundle type and hands those users the matching
`.deb`/`.rpm` release asset instead (`UpdateInstall::Deb` / `Rpm`, resolved from
`installer_for_bundle_type`), with the banner agreeing with what the plugin will
eventually do. Every other bundle type — AppImage, Msi, Nsis and App — keeps the
in-app path, which is the behaviour that already works.

Policy for adding a channel:

- Flatpak, Snap and AUR are follow-ups (issue #900). Each must land together
  with the package-manager-aware update notice: without it, a package-managed
  install is offered the AppImage payload and the updater has nothing to
  replace — it either no-ops or leaves a stray AppImage behind.
- The arm64 Linux leg (`ubuntu-24.04-arm` plus a `linux-aarch64` key in
  `latest.json`) is deliberately **not** in the matrix yet, for that same
  reason: shipping it before the notice exists would repeat the
  AppImage-payload problem on a new architecture. It is a small matrix change
  once the notice is in.
- Every published format is asserted in the release job's asset check, so a run
  that silently stops producing one fails instead of shipping.

### Cutting a beta

A beta is an ordinary tag whose version carries a prerelease suffix —
`vX.Y.Z-beta.N`. The same pipeline cuts it, with four differences that keep the
Beta channel from leaking into the stable one:

- `ncipollo/release-action` publishes it with `prerelease: true`, so
  `/releases/latest/` — and therefore the `latest.json` every stable install
  reads — still resolves to the newest stable release.
- The CHANGELOG and AppStream gates are satisfied by the entries for the
  version the beta will become (`## [X.Y.Z]`, `# State of Features — vX.Y.Z`
  and the metainfo's newest `<release>`), so the notes are written once, not
  per beta.
- The job also publishes `latest-beta.json` — same body and signatures as
  `latest.json` — onto a rolling **prerelease tagged `beta`**, overwritten with
  `gh release upload --clobber` on every beta cut.
- The verification step downloads
  `https://github.com/Carme99/PresenceJam-Desktop/releases/download/beta/latest-beta.json`
  and requires it to name the beta's version, so a beta that fails to publish
  its manifest fails the run instead of leaving the channel dangling.

That URL is the contract: `BETA_ENDPOINT` in `src-tauri/src/updater_bg.rs` must
be exactly it, and it must never go through `/releases/latest/`, which
structurally cannot resolve to a prerelease — a beta published that way would
serve its own manifest to every stable user.

```bash
git tag -a vX.Y.Z-beta.1 -m "PresenceJam X.Y.Z-beta.1" <merge-sha>
git push origin vX.Y.Z-beta.1
```

The rolling `beta` release must stay a prerelease and must not be deleted: the
Beta channel downloads `latest-beta.json` from that tag, and a 404 there makes
every Beta-channel check fall through to stable silently.

## 5. Cutting a release — checklist

Steps 2 and 3 are mechanical and are scripted by
[`scripts/release/cut.sh`](../scripts/release/cut.sh). Run it; do not hand-edit
the literals. Everything it does NOT do — the prose, the row flips, the choice
of version — is yours.

1. `main` is green, and every slice PR for the release is merged.

2. Bump all six literals in §1 and prepend the metainfo entry:

   ```bash
   ./scripts/release/cut.sh bump X.Y.Z
   ```

   This rewrites the six literals and prepends `<release version="X.Y.Z">` to
   the metainfo. It anchors on the `packages` → `""` block rather than on
   indentation, because every dependency in `package-lock.json` puts its
   `"version"` at the same six-space indent — see §1. It leaves a `TODO` in the
   metainfo `<description>`: **replace it with the release summary before
   tagging.**

3. Rename the CHANGELOG section per §2:

   ```bash
   ./scripts/release/cut.sh changelog X.Y.Z
   ```

   This renames `## [Unreleased]`, opens a fresh one above it, and writes both
   link definitions — in one pass, which is what removes the §2 trap (rename and
   definition must land together). The release-notes **prose** underneath the
   new section is still yours to write; the script moves it, it does not author
   it.

   If the release changes shipped behaviour, update
   [`STATE-OF-FEATURES.md`](./STATE-OF-FEATURES.md) too, including its
   `# State of Features — vX.Y.Z` header.

   Both the CHANGELOG and the STATE-OF-FEATURES header are enforced at tag time
   as well: `resolve-tag` fails the run before any build when the `## [X.Y.Z]`
   section or the `# State of Features — vX.Y.Z` header is missing, so a
   forgotten rename surfaces at the tag instead of as a published release with
   an empty body.

   Check the whole thing before opening the PR — this is the safety net, and it
   catches any literal the script missed or anything you edited by hand:

   ```bash
   ./scripts/release/cut.sh verify X.Y.Z
   ```
4. Open the release PR and wait for `version-consistency`, `changelog-links`,
   `docs-links`, `rust`, `rust-clippy`, `rust-platform-check`, `windows-cli-smoke`,
   `frontend`, `secret-scan`, `dep-audit`, `no-vendored-binaries`, `cargo-deny`,
   `rust-coverage`, and `release-tooling-checks`.
5. Merge, then tag the **merge commit on `main`** — tag the commit that is on the
   branch, never the local pre-merge commit:

   ```bash
   git checkout main && git pull --ff-only
   git tag -a vX.Y.Z -m "PresenceJam X.Y.Z — <codename>" <merge-sha>
   git push origin vX.Y.Z
   ```

6. Watch the run: `gh run watch`.
7. Verify the published release:

   ```bash
   gh release view vX.Y.Z --json tagName,name,assets
   curl -sI https://github.com/Carme99/PresenceJam-Desktop/releases/latest/download/latest.json
   ```

   `latest.json` must report `X.Y.Z`, carry the two platform keys
   (`windows-x86_64`, `linux-x86_64`), and each
   referenced asset URL must return 200; `SHA256SUMS.txt` must be present.
8. Run the post-release smoke checklist in
   [`STATE-OF-FEATURES.md`](./STATE-OF-FEATURES.md#release-smoke-run-once-against-the-published-release): (1) install
   the previously published build, stage the update, quit, relaunch; (2) sign in,
   quit, leave the app closed **> 1 h**, relaunch and confirm the session
   refreshes. Then flip the ⚠ rows with the recorded results.

### Re-cutting an existing tag

Use the manual path instead of force-moving the tag:

```bash
gh workflow run release.yml -f tag=vX.Y.Z
```

`resolve-tag` validates the tag exists and checks it out, `build` re-produces
the artifacts, and the `release` job re-uploads them (`--clobber`, release action
`allowUpdates: true`). This is the recovery path for a failed or partial publish
— it is not a way to move a release onto different code. If the tag itself is
wrong, delete and re-push it deliberately (the tag decides the version written
into `latest.json`, and `resolve-tag` verifies it against all six version
literals in §1 before anything builds).
