#!/usr/bin/env bash
#
# tests/advisory-inventory-check.test.sh
#
# Regression tests for scripts/ci/check-advisory-inventory.py (issue #1233).
# The script is the live half of the pin: it compares `cargo audit --json`
# against src-tauri/tests/fixtures/accepted-advisories.json. Each case below
# mutates a synthetic audit report (or a copy of the baseline) in a temp dir
# and asserts the gate fails for the right reason and passes on a clean run.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
SCRIPT="$REPO/scripts/ci/check-advisory-inventory.py"
BASELINE="$REPO/src-tauri/tests/fixtures/accepted-advisories.json"
TMPROOT="$(mktemp -d)"
trap 'rm -rf "$TMPROOT"' EXIT

PASS=0
FAIL=0

ok()   { PASS=$((PASS + 1)); printf '  ok    %s\n' "$1"; }
bad()  { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; [ $# -gt 1 ] && printf '        %s\n' "$2"; }

# Build a `cargo audit --json`-shaped report from the baseline snapshot.
make_audit() {
  local out="$1"
  python3 - "$BASELINE" "$out" <<'PY'
import json, sys
base = json.load(open(sys.argv[1]))
warnings = {}
for w in base["warnings"]:
    warnings.setdefault(w["kind"], []).append({
        "kind": w["kind"],
        "advisory": {"id": w["id"], "package": w["package"]},
        "package": {"name": w["package"], "version": w["version"]},
    })
report = {
    "vulnerabilities": {"count": base["vulnerabilities"], "list": []},
    "warnings": warnings,
}
json.dump(report, open(sys.argv[2], "w"), indent=2)
PY
}

run_expect() { # name expected_exit pattern -- args...
  local name="$1" want="$2" pattern="$3"; shift 3
  local out rc
  out=$(python3 "$SCRIPT" "$@" 2>&1)
  rc=$?
  if [ "$rc" = "$want" ] && printf '%s' "$out" | grep -q -- "$pattern"; then
    ok "$name"
  else
    bad "$name" "exit $rc (want $want), output: $out"
  fi
}

mkdir -p "$TMPROOT"
make_audit "$TMPROOT/audit.json"

run_expect "clean run passes" 0 "cargo audit: 0 vulnerabilities, 11 warnings" \
  "$TMPROOT/audit.json"

# Summary file is written for the CI step summary.
python3 "$SCRIPT" "$TMPROOT/audit.json" --summary-file "$TMPROOT/summary.md" >/dev/null 2>&1
if grep -q "0 vulnerabilities, 11 warnings" "$TMPROOT/summary.md" 2>/dev/null; then
  ok "summary file written"
else
  bad "summary file written" "missing summary.md"
fi

# A new advisory (not in the baseline) fails.
python3 - "$TMPROOT/audit.json" "$TMPROOT/new.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
r["warnings"]["unsound"].append({
    "kind": "unsound",
    "advisory": {"id": "RUSTSEC-2099-0001", "package": "demo"},
    "package": {"name": "demo", "version": "1.0.0"},
})
json.dump(r, open(sys.argv[2], "w"))
PY
run_expect "new advisory fails" 1 "new advisory not in baseline: unsound RUSTSEC-2099-0001 demo 1.0.0" \
  "$TMPROOT/new.json"

# A stale allowance (baseline entry no longer reported) fails.
python3 - "$TMPROOT/audit.json" "$TMPROOT/stale.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
r["warnings"]["unmaintained"] = [
    w for w in r["warnings"]["unmaintained"]
    if w["package"]["name"] != "chrono"
]
json.dump(r, open(sys.argv[2], "w"))
PY
run_expect "stale allowance fails" 1 "stale baseline allowance (no longer reported): unmaintained RUSTSEC-2026-0543 chrono 0.4.45" \
  "$TMPROOT/stale.json"

# A version change is drift too: bumping past an advisory must be deliberate.
python3 - "$TMPROOT/audit.json" "$TMPROOT/version.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
for w in r["warnings"]["unsound"]:
    if w["package"]["name"] == "glib":
        w["package"]["version"] = "0.18.6"
json.dump(r, open(sys.argv[2], "w"))
PY
run_expect "version change fails as stale+new" 1 "glib 0.18.6" \
  "$TMPROOT/version.json"

# A live vulnerability always fails, even with the warning list unchanged.
python3 - "$TMPROOT/audit.json" "$TMPROOT/vuln.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
r["vulnerabilities"] = {"count": 1, "list": [{"advisory": {"id": "RUSTSEC-2099-0002"}}]}
json.dump(r, open(sys.argv[2], "w"))
PY
run_expect "live vulnerability fails" 1 "1 vulnerabilities" "$TMPROOT/vuln.json"

# A baseline whose declared count disagrees with its entries fails even when
# the live report matches the entries.
python3 - "$BASELINE" "$TMPROOT/bad-baseline.json" <<'PY'
import json, sys
b = json.load(open(sys.argv[1]))
b["warning_count"] = b["warning_count"] - 1
json.dump(b, open(sys.argv[2], "w"))
PY
run_expect "baseline count mismatch fails" 1 "warning_count=10" \
  "$TMPROOT/audit.json" --baseline "$TMPROOT/bad-baseline.json"

# --print-comment emits the block that must sit in ci.yml's dep-audit header.
comment=$(python3 "$SCRIPT" --print-comment)
if printf '%s' "$comment" | grep -q "11 allowed warnings, 0 vulnerabilities" \
   && printf '%s' "$comment" | grep -q "8 unmaintained (chrono, proc-macro-error, zbus_names x2, zvariant x2, zvariant_derive x2) and 3 unsound (anyhow, event-listener, glib)"; then
  ok "--print-comment emits the canonical inventory"
else
  bad "--print-comment emits the canonical inventory" "$comment"
fi
if grep -Fqx -- "$(printf '%s' "$comment" | sed -n '2p')" <(sed 's/^  //' "$REPO/.github/workflows/ci.yml") \
   || grep -Fq -- "$(printf '%s' "$comment" | sed -n '2p' | sed 's/^  //')" "$REPO/.github/workflows/ci.yml"; then
  ok "ci.yml carries the generated comment line"
else
  bad "ci.yml carries the generated comment line" "expected: $(printf '%s' "$comment" | sed -n '2p')"
fi

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]
