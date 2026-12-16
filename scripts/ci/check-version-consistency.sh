#!/usr/bin/env bash
#
# scripts/ci/check-version-consistency.sh — the PR-time version-literal gate.
#
# Validates every version-bearing site in docs/RELEASING.md §1 agrees:
#   six literals: package.json, package-lock.json (top-level and packages[""]),
#   src-tauri/tauri.conf.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock
#   (the presence-jam [[package]] block)
#   plus the newest <release version="…"> in the AppStream metainfo,
#   plus the CHANGELOG's [Unreleased] bucket, top released section and its
#   compare-link definitions.
#
# It also checks the anchors scripts/release/cut.sh relies on (exactly one
# matching line per literal) and runs `cut.sh verify` as a cross-check, so a
# literal the cut script could not edit fails here instead of at a release.
#
# Usage: check-version-consistency.sh [--repo-root DIR]
# Exit codes: 0 consistent, 1 drift/malformed, 2 usage error.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

while [ $# -gt 0 ]; do
  case "$1" in
    --repo-root) REPO_ROOT="$2"; shift 2 ;;
    -h|--help) sed -n '2,${/^#/!q;s/^# \{0,1\}//p;}' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "error: unknown argument: $1" >&2; exit 2 ;;
  esac
done

[ -f "$REPO_ROOT/package.json" ] || { echo "error: not a repository root: $REPO_ROOT" >&2; exit 2; }
command -v jq >/dev/null 2>&1 || { echo "error: jq is required" >&2; exit 2; }
command -v perl >/dev/null 2>&1 || { echo "error: perl is required" >&2; exit 2; }

cd "$REPO_ROOT" || exit 2

ERRORS=0
err() { printf '::error::%s\n' "$*" >&2; ERRORS=$((ERRORS + 1)); }
ok()  { printf '  ok    %s\n' "$*"; }

count_lines() { grep -c -- "$1" "$2" 2>/dev/null || true; }

require_single() {
  local pattern="$1" file="$2" label="$3" n
  n=$(count_lines "$pattern" "$file")
  if [ "$n" != "1" ]; then
    err "${label}: expected exactly 1 line matching /${pattern}/, found ${n} — scripts/release/cut.sh anchors on this"
    return 1
  fi
  return 0
}

# --- extract literals -------------------------------------------------------

PKG_VERSION=""
if require_single '^  "version": ' package.json "package.json"; then
  PKG_VERSION=$(jq -r '.version // empty' package.json)
fi
PKG_LOCK_TOP=""
PKG_LOCK_ROOT=""
if require_single '^  "version": ' package-lock.json "package-lock.json (top-level)"; then
  PKG_LOCK_TOP=$(jq -r '.version // empty' package-lock.json)
fi
PKG_LOCK_ROOT=$(jq -r '.packages[""].version // empty' package-lock.json 2>/dev/null)
TAURI_VERSION=""
if require_single '^  "version": ' src-tauri/tauri.conf.json "src-tauri/tauri.conf.json"; then
  TAURI_VERSION=$(jq -r '.version // empty' src-tauri/tauri.conf.json)
fi
CARGO_VERSION=""
if require_single '^version = ' src-tauri/Cargo.toml "src-tauri/Cargo.toml"; then
  CARGO_VERSION=$(sed -nE 's/^version = "(.*)"/\1/p' src-tauri/Cargo.toml | head -1)
fi
CARGO_LOCK_VERSION=""
if require_single '^name = "presence-jam"$' src-tauri/Cargo.lock "src-tauri/Cargo.lock"; then
  CARGO_LOCK_VERSION=$(perl -0777 -ne 'print "$1\n" if /\[\[package\]\]\s*\nname = "presence-jam"\s*\nversion = "([^"]+)"/' src-tauri/Cargo.lock)
fi
METAINFO_VERSION=$(grep -o -m1 '<release version="[^"]*"' src-tauri/linux/com.presencejam.app.metainfo.xml 2>/dev/null \
  | head -1 | sed -E 's/.*version="([^"]*)".*/\1/')

BASE="$TAURI_VERSION"
[ -n "$BASE" ] || BASE="$PKG_VERSION"

# A literal that could not be read is already an error; any empty value is
# drift too (it would otherwise compare equal to another empty one).
for pair in \
  "package.json:${PKG_VERSION}" \
  "package-lock.json:${PKG_LOCK_TOP}" \
  "package-lock.json packages[\"\"]:${PKG_LOCK_ROOT}" \
  "src-tauri/tauri.conf.json:${TAURI_VERSION}" \
  "src-tauri/Cargo.toml:${CARGO_VERSION}" \
  "src-tauri/Cargo.lock presence-jam:${CARGO_LOCK_VERSION}" \
  "src-tauri/linux/com.presencejam.app.metainfo.xml (newest release):${METAINFO_VERSION}"; do
  file="${pair%:*}"
  version="${pair##*:}"
  printf '  %-56s %s\n' "$file" "${version:-<missing>}"
  if [ -z "$version" ]; then
    err "version literal missing in ${file}"
  elif ! printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'; then
    err "${file}: '${version}' is not a semver version"
  fi
done

for entry in \
  "package.json:${PKG_VERSION}" \
  "package-lock.json:${PKG_LOCK_TOP}" \
  "package-lock.json packages[\"\"]:${PKG_LOCK_ROOT}" \
  "src-tauri/Cargo.toml:${CARGO_VERSION}" \
  "src-tauri/Cargo.lock presence-jam:${CARGO_LOCK_VERSION}" \
  "src-tauri/linux/com.presencejam.app.metainfo.xml (newest release):${METAINFO_VERSION}"; do
  file="${entry%:*}"
  version="${entry##*:}"
  if [ -n "$version" ] && [ "$version" != "$BASE" ]; then
    err "version drift: ${file} says '${version}' but src-tauri/tauri.conf.json says '${BASE}'"
  fi
done

# --- CHANGELOG invariants (docs/RELEASING.md §2) ---------------------------

if [ ! -f CHANGELOG.md ]; then
  err "CHANGELOG.md is missing"
else
  if ! grep -q '^## \[Unreleased\]$' CHANGELOG.md; then
    err "CHANGELOG.md: missing '## [Unreleased]' bucket"
  fi

  top_header=$(grep -E '^## \[[^]]+\]' CHANGELOG.md | grep -v '^## \[Unreleased\]$' | head -1)
  if [ -z "$top_header" ]; then
    err "CHANGELOG.md: no released '## [X.Y.Z] - YYYY-MM-DD' section"
  else
    if ! printf '%s' "$top_header" | grep -Eq '^## \[[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?\] - [0-9]{4}-[0-9]{2}-[0-9]{2}$'; then
      err "CHANGELOG.md: top released header '${top_header}' is not '## [X.Y.Z] - YYYY-MM-DD'"
    fi
    top_version=$(printf '%s' "$top_header" | sed -E 's/^## \[([^]]+)\].*/\1/')
    if [ "$top_version" != "$BASE" ]; then
      err "CHANGELOG.md: top released section is '${top_version}' but the version literals say '${BASE}' (a cut renames [Unreleased] to the bumped version in the same commit)"
    fi
    if ! grep -q "^\[${top_version}\]:" CHANGELOG.md; then
      err "CHANGELOG.md: link definition '[${top_version}]:' is missing (issue #437/#438)"
    fi
  fi

  unreleased_line=$(grep -m1 '^\[Unreleased\]: ' CHANGELOG.md || true)
  if [ -z "$unreleased_line" ]; then
    err "CHANGELOG.md: missing '[Unreleased]:' link definition"
  else
    top_version=${top_version:-$BASE}
    case "$unreleased_line" in
      *"/compare/v${top_version}...HEAD") ;;
      *) err "CHANGELOG.md: [Unreleased] definition does not re-base on v${top_version}: ${unreleased_line}" ;;
    esac
  fi
fi

# --- release-script cross-check --------------------------------------------

CUT_SH="scripts/release/cut.sh"
if [ ! -f "$CUT_SH" ]; then
  err "${CUT_SH} is missing"
else
  if cut_out=$(bash "$CUT_SH" verify --repo-root "$REPO_ROOT" 2>&1); then
    ok "scripts/release/cut.sh verify agrees"
  else
    err "scripts/release/cut.sh verify failed: ${cut_out}"
  fi
fi

if [ "$ERRORS" -ne 0 ]; then
  printf 'version consistency: %d error(s)\n' "$ERRORS" >&2
  exit 1
fi
printf 'ok: all version literals, metainfo, CHANGELOG and release script agree at %s\n' "$BASE"
