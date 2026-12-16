#!/usr/bin/env bash
#
# tests/version-consistency-gate.test.sh
#
# Regression tests for scripts/ci/check-version-consistency.sh — the PR-time
# gate that compares every version-bearing site in docs/RELEASING.md §1:
# the six literals, the AppStream metainfo's newest <release>, the CHANGELOG's
# Unreleased/top-section/link invariants, and the anchors scripts/release/cut.sh
# relies on.
#
# Every case runs against a throwaway fixture; the final case runs the script
# against the real checkout so the gate itself cannot be wrong on the repo.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
GATE="$REPO/scripts/ci/check-version-consistency.sh"
CUT_SH="$REPO/scripts/release/cut.sh"
TMPROOT="$(mktemp -d)"
trap 'rm -rf "$TMPROOT"' EXIT

PASS=0
FAIL=0

ok()  { PASS=$((PASS + 1)); printf '  ok    %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; [ $# -gt 1 ] && printf '        %s\n' "$2"; }

build_fixture() {
  local d="$1"
  rm -rf "$d"
  mkdir -p "$d/scripts/ci" "$d/scripts/release" "$d/src-tauri/linux"
  cp "$GATE" "$d/scripts/ci/check-version-consistency.sh"
  cp "$CUT_SH" "$d/scripts/release/cut.sh"
  chmod +x "$d/scripts/ci/check-version-consistency.sh" "$d/scripts/release/cut.sh"

  cat > "$d/package.json" <<'JSON'
{
  "name": "presence-jam",
  "version": "1.2.3",
  "type": "module"
}
JSON

  cat > "$d/package-lock.json" <<'JSON'
{
  "name": "presence-jam",
  "version": "1.2.3",
  "lockfileVersion": 3,
  "packages": {
    "": {
      "name": "presence-jam",
      "version": "1.2.3",
      "license": "MIT"
    },
    "node_modules/collision": {
      "version": "1.2.3"
    }
  }
}
JSON

  cat > "$d/src-tauri/tauri.conf.json" <<'JSON'
{
  "productName": "PresenceJam",
  "version": "1.2.3"
}
JSON

  cat > "$d/src-tauri/Cargo.toml" <<'TOML'
[package]
name = "presence-jam"
version = "1.2.3"
edition = "2021"

[dependencies]
serde = { version = "1.0", features = ["derive"] }
TOML

  cat > "$d/src-tauri/Cargo.lock" <<'TOML'
version = 4

[[package]]
name = "serde"
version = "1.0.0"

[[package]]
name = "presence-jam"
version = "1.2.3"
dependencies = [
 "serde",
]
TOML

  cat > "$d/src-tauri/linux/com.presencejam.app.metainfo.xml" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>com.presencejam.app</id>
  <releases>
    <release version="1.2.3" date="2026-01-02">
      <description><p>Current.</p></description>
    </release>
    <release version="1.2.2" date="2025-12-01">
      <description><p>Previous.</p></description>
    </release>
  </releases>
</component>
XML

  cat > "$d/CHANGELOG.md" <<'MD'
# Changelog

## [Unreleased]

Nothing yet.

## [1.2.3] - 2026-01-02

### Added

- A thing.

[Unreleased]: https://github.com/Carme99/PresenceJam-Desktop/compare/v1.2.3...HEAD
[1.2.3]: https://github.com/Carme99/PresenceJam-Desktop/compare/v1.2.2...v1.2.3
MD

  mkdir -p "$d/docs"
  cat > "$d/docs/STATE-OF-FEATURES.md" <<'MD'
# State of Features — v1.2.3
MD
}

run_gate() { # dir
  bash "$1/scripts/ci/check-version-consistency.sh" --repo-root "$1" 2>&1
}

expect_pass() { # name dir
  local out rc
  out=$(run_gate "$2"); rc=$?
  if [ "$rc" = 0 ]; then ok "$1"; else bad "$1" "exit $rc: $out"; fi
}

expect_fail() { # name dir pattern
  local out rc
  out=$(run_gate "$2"); rc=$?
  if [ "$rc" != 0 ] && printf '%s' "$out" | grep -q -- "$3"; then
    ok "$1"
  else
    bad "$1" "exit $rc (want non-zero) matching '$3': $out"
  fi
}

FIX="$TMPROOT/fixture"
build_fixture "$FIX"
expect_pass "clean fixture passes" "$FIX"

# clone_fixture <name> -> prints path
clone_fixture() {
  local d="$TMPROOT/$1"
  cp -R "$FIX" "$d"
  printf '%s\n' "$d"
}

# edit_file <path> <python-expression operating on text `s`>
edit_file() {
  python3 - "$1" "$2" <<'PY'
import sys
path, expr = sys.argv[1], sys.argv[2]
s = open(path).read()
s2 = eval(expr, {"s": s})
open(path, "w").write(s2)
PY
}

# --- one drift case per literal --------------------------------------------

d=$(clone_fixture pkg-json)
edit_file "$d/package.json" 's.replace("\"version\": \"1.2.3\"", "\"version\": \"1.2.4\"")'
expect_fail "package.json drift fails" "$d" "package.json says '1.2.4'"

d=$(clone_fixture pkg-lock-top)
edit_file "$d/package-lock.json" 's.replace("  \"version\": \"1.2.3\"", "  \"version\": \"1.2.4\"", 1)'
expect_fail "package-lock top-level drift fails" "$d" "package-lock.json says '1.2.4'"

d=$(clone_fixture pkg-lock-root)
edit_file "$d/package-lock.json" 's.replace("\"version\": \"1.2.3\",\n      \"license\"", "\"version\": \"1.2.4\",\n      \"license\"")'
expect_fail "package-lock packages[\"\"] drift fails" "$d" "packages\[\"\"\] says '1.2.4'"

d=$(clone_fixture tauri-conf)
edit_file "$d/src-tauri/tauri.conf.json" 's.replace("\"version\": \"1.2.3\"", "\"version\": \"1.2.4\"")'
expect_fail "tauri.conf.json drift fails" "$d" "package.json says '1.2.3' but src-tauri/tauri.conf.json says '1.2.4'"

d=$(clone_fixture cargo-toml)
edit_file "$d/src-tauri/Cargo.toml" 's.replace("version = \"1.2.3\"", "version = \"1.2.4\"")'
expect_fail "Cargo.toml drift fails" "$d" "src-tauri/Cargo.toml says '1.2.4'"

d=$(clone_fixture cargo-lock)
edit_file "$d/src-tauri/Cargo.lock" 's.replace("name = \"presence-jam\"\nversion = \"1.2.3\"", "name = \"presence-jam\"\nversion = \"1.2.4\"")'
expect_fail "Cargo.lock presence-jam drift fails" "$d" "Cargo.lock presence-jam says '1.2.4'"

d=$(clone_fixture metainfo)
edit_file "$d/src-tauri/linux/com.presencejam.app.metainfo.xml" 's.replace("<release version=\"1.2.3\"", "<release version=\"1.2.4\"")'
expect_fail "metainfo newest release drift fails" "$d" "metainfo.xml (newest release) says '1.2.4'"

# --- CHANGELOG invariants ---------------------------------------------------

d=$(clone_fixture changelog-top)
edit_file "$d/CHANGELOG.md" 's.replace("## [1.2.3] - 2026-01-02", "## [1.2.2] - 2026-01-02")'
expect_fail "CHANGELOG top released version drift fails" "$d" "top released section is '1.2.2'"

d=$(clone_fixture changelog-date)
edit_file "$d/CHANGELOG.md" 's.replace("## [1.2.3] - 2026-01-02", "## [1.2.3]")'
expect_fail "CHANGELOG header without date fails" "$d" "is not '## \[X.Y.Z\] - YYYY-MM-DD'"

d=$(clone_fixture changelog-unreleased)
edit_file "$d/CHANGELOG.md" 's.replace("## [Unreleased]\n", "")'
expect_fail "CHANGELOG missing [Unreleased] fails" "$d" "missing '## \[Unreleased\]' bucket"

d=$(clone_fixture changelog-link-def)
edit_file "$d/CHANGELOG.md" 's.replace("[1.2.3]: https://github.com/Carme99/PresenceJam-Desktop/compare/v1.2.2...v1.2.3\n", "")'
expect_fail "CHANGELOG missing link definition fails" "$d" "link definition '\[1.2.3\]:' is missing"

d=$(clone_fixture changelog-unreleased-link)
edit_file "$d/CHANGELOG.md" 's.replace("compare/v1.2.3...HEAD", "compare/v1.2.2...HEAD")'
expect_fail "CHANGELOG [Unreleased] link base drift fails" "$d" "does not re-base on v1.2.3"

# --- release-script anchor assumptions -------------------------------------

d=$(clone_fixture ambiguous-cargo-toml)
edit_file "$d/src-tauri/Cargo.toml" 's.replace("[package]\n", "[package]\n# second anchored line\nversion = \"1.2.3\"\n")'
expect_fail "ambiguous Cargo.toml version anchor fails" "$d" "expected exactly 1 line matching /\^version = /"

d=$(clone_fixture duplicate-presence-jam)
edit_file "$d/src-tauri/Cargo.lock" 's + "\n[[package]]\nname = \"presence-jam\"\nversion = \"1.2.3\"\n"'
expect_fail "duplicate Cargo.lock presence-jam anchor fails" "$d" "expected exactly 1 line matching /\^name = \"presence-jam\"\$/"

d=$(clone_fixture bad-semver)
edit_file "$d/package.json" 's.replace("\"version\": \"1.2.3\"", "\"version\": \"1.2\"")'
expect_fail "non-semver literal fails" "$d" "is not a semver version"

# --- the real checkout ------------------------------------------------------

if out=$(bash "$GATE" 2>&1); then
  ok "real repository passes"
else
  bad "real repository passes" "$out"
fi

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
