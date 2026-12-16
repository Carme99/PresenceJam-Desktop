#!/usr/bin/env python3
"""Pin the accepted `cargo audit` inventory (issue #1233).

`cargo audit` exits 0 while only allowed warnings remain, so a fresh advisory
database update can add warnings that nothing notices until someone reads the
log. This script compares a live `cargo audit --json` run against the
checked-in baseline (`src-tauri/tests/fixtures/accepted-advisories.json`) and
fails on either direction of drift:

  * a live advisory that is not in the baseline (a new risk to triage), or
  * a baseline entry that is no longer live (a stale allowance to remove).

The version is part of the identity on purpose: bumping a crate to a fixed
release changes the entry's version, so the baseline is refreshed deliberately
rather than silently carrying an old claim.

Usage:
  check-advisory-inventory.py AUDIT_JSON [--baseline PATH]
                              [--summary-file PATH] [--print-comment]

Exit codes: 0 in sync, 1 drift or live vulnerability, 2 usage/read error.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

KIND_ORDER = ("unmaintained", "unsound", "notice", "other")


def load_json(path: Path, label: str) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        print(f"error: cannot read {label} {path}: {exc}", file=sys.stderr)
        raise SystemExit(2)
    except json.JSONDecodeError as exc:
        print(f"error: {label} {path} is not valid JSON: {exc}", file=sys.stderr)
        raise SystemExit(2)


def live_entries(audit: dict) -> tuple[int, list[dict]]:
    """Return (vulnerability_count, warning entries) from `cargo audit --json`."""
    vulns = audit.get("vulnerabilities") or {}
    if isinstance(vulns, list):
        vuln_count = len(vulns)
    else:
        vuln_count = int(vulns.get("count", 0))
        listed = vulns.get("list") or []
        if len(listed) > vuln_count:
            vuln_count = len(listed)

    warnings = audit.get("warnings") or {}
    entries: list[dict] = []
    if isinstance(warnings, dict):
        for kind, items in warnings.items():
            if not isinstance(items, list):
                continue
            for item in items:
                advisory = item.get("advisory") or {}
                package = item.get("package") or {}
                entries.append(
                    {
                        "kind": kind,
                        "id": advisory.get("id", ""),
                        "package": package.get("name", ""),
                        "version": package.get("version", ""),
                    }
                )
    elif isinstance(warnings, list):
        for item in warnings:
            advisory = item.get("advisory") or {}
            package = item.get("package") or {}
            entries.append(
                {
                    "kind": item.get("kind", "unknown"),
                    "id": advisory.get("id", ""),
                    "package": package.get("name", ""),
                    "version": package.get("version", ""),
                }
            )
    return vuln_count, entries


def key(entry: dict) -> tuple[str, str, str, str]:
    return (entry["kind"], entry["id"], entry["package"], entry["version"])


def describe(entry: dict) -> str:
    return f"{entry['kind']} {entry['id']} {entry['package']} {entry['version']}"


def group_lines(entries: list[dict]) -> list[str]:
    """Canonical human inventory lines: kind groups, packages alphabetical, xN for repeats."""
    by_kind: dict[str, list[str]] = {}
    for entry in entries:
        by_kind.setdefault(entry["kind"], []).append(entry["package"])
    kinds = [k for k in KIND_ORDER if k in by_kind] + sorted(
        k for k in by_kind if k not in KIND_ORDER
    )
    lines = []
    for kind in kinds:
        counts = Counter(by_kind[kind])
        items = ", ".join(
            f"{name} x{n}" if n > 1 else name
            for name, n in sorted(counts.items())
        )
        lines.append(f"{sum(counts.values())} {kind} ({items})")
    return lines


def summary_lines(vuln_count: int, entries: list[dict]) -> list[str]:
    total = len(entries)
    head = f"cargo audit: {vuln_count} vulnerabilities, {total} warnings"
    groups = group_lines(entries)
    if groups:
        head += " — " + "; ".join(groups)
    lines = [head]
    for entry in sorted(entries, key=key):
        lines.append(f"  {describe(entry)}")
    return lines


def comment_lines(vuln_count: int, entries: list[dict]) -> list[str]:
    """The canonical `dep-audit` header comment in ci.yml, from the baseline."""
    total = len(entries)
    groups = group_lines(entries)
    lines = [
        f"# Current `cargo audit` inventory ({total} allowed warnings, {vuln_count} vulnerabilities):"
    ]
    if groups:
        lines.append(f"# {groups[0]}")
        for group in groups[1:]:
            lines[-1] += f" and {group}."
        if len(groups) == 1:
            lines[-1] += "."
    lines += [
        "# Re-derive with `cargo audit --json` from src-tauri/. The glib acceptance is kept honest by",
        "# src-tauri/tests/accepted_risk_currency.rs (issue #1197); the inventory is pinned by",
        "# src-tauri/tests/fixtures/accepted-advisories.json, asserted against this comment and",
        "# SECURITY.md by src-tauri/tests/advisory_inventory.rs, and checked against the live run",
        "# by scripts/ci/check-advisory-inventory.py (issue #1233).",
    ]
    return lines


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audit_json", type=Path, nargs="?")
    repo_root = Path(__file__).resolve().parents[2]
    parser.add_argument(
        "--baseline",
        type=Path,
        default=repo_root / "src-tauri/tests/fixtures/accepted-advisories.json",
    )
    parser.add_argument("--summary-file", type=Path)
    parser.add_argument("--print-comment", action="store_true")
    parser.add_argument("--print-summary", action="store_true")
    args = parser.parse_args()

    baseline = load_json(args.baseline, "baseline")

    if args.print_comment:
        base_entries = baseline.get("warnings") or []
        for line in comment_lines(
            int(baseline.get("vulnerabilities", 0)), base_entries
        ):
            print(f"  {line}")
        return 0

    if args.audit_json is None:
        parser.error("AUDIT_JSON is required (or use --print-comment)")

    audit = load_json(args.audit_json, "audit report")
    vuln_count, entries = live_entries(audit)
    base_entries = baseline.get("warnings") or []
    base_vulns = int(baseline.get("vulnerabilities", 0))
    declared = int(baseline.get("warning_count", len(base_entries)))

    errors: list[str] = []
    if declared != len(base_entries):
        errors.append(
            f"baseline warning_count={declared} but it lists {len(base_entries)} warnings"
        )
    if vuln_count or base_vulns:
        errors.append(
            f"live run reports {vuln_count} vulnerabilities (baseline expects {base_vulns}); "
            "vulnerabilities are never accepted"
        )

    live_counts = Counter(key(e) for e in entries)
    base_counts = Counter(key(e) for e in base_entries)
    new = live_counts - base_counts
    stale = base_counts - live_counts
    for entry_key, n in sorted(new.items()):
        for _ in range(n):
            errors.append(f"new advisory not in baseline: {describe_key(entry_key)}")
    for entry_key, n in sorted(stale.items()):
        for _ in range(n):
            errors.append(
                f"stale baseline allowance (no longer reported): {describe_key(entry_key)}"
            )

    summary = summary_lines(vuln_count, entries)
    if args.summary_file:
        args.summary_file.write_text("\n".join(summary) + "\n", encoding="utf-8")
    if args.print_summary or not errors:
        print("\n".join(summary))

    if errors:
        for err in errors:
            print(f"error: {err}", file=sys.stderr)
        print(
            "error: cargo-audit inventory drifted from "
            f"{args.baseline}. Triage the change, then refresh the baseline and the "
            "dep-audit comment in ci.yml (issue #1233).",
            file=sys.stderr,
        )
        return 1
    return 0


def describe_key(entry_key: tuple[str, str, str, str]) -> str:
    return " ".join(entry_key)


if __name__ == "__main__":
    sys.exit(main())
