//! Accepted-advisory inventory pin (issue #1233).
//!
//! `SECURITY.md` explains the accepted `cargo audit` warnings in prose and the
//! `dep-audit` job in `ci.yml` summarises them in a comment, but nothing tied
//! either to the actual inventory: twice in 2026 the section went stale and the
//! CI comment carried an even older count.
//!
//! `src-tauri/tests/fixtures/accepted-advisories.json` is now the single
//! checked-in snapshot of the allowed warnings. This test holds the prose and
//! the CI comment to it; `scripts/ci/check-advisory-inventory.py` (run by the
//! `dep-audit` job) holds the snapshot to a live `cargo audit --json` run, so:
//!
//!   * a new advisory fails the live comparison until it is triaged,
//!   * a removed/fixed advisory fails it as a stale allowance,
//!   * editing the count in `ci.yml` or `SECURITY.md` without refreshing the
//!     baseline fails here.
//!
//! Refresh the baseline deliberately from `cargo audit --json` (see the header
//! of `check-advisory-inventory.py`), then update both prose sites.

use std::collections::BTreeMap;
use std::path::PathBuf;

use serde_json::Value;

fn repo_file(relative: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri has a parent")
        .join(relative)
}

fn read(relative: &str) -> String {
    let path = repo_file(relative);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
}

fn baseline() -> Value {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/accepted-advisories.json");
    let text =
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    serde_json::from_str(&text).expect("baseline is valid JSON")
}

fn entries(baseline: &Value) -> Vec<Value> {
    baseline["warnings"]
        .as_array()
        .expect("baseline.warnings is an array")
        .clone()
}

/// Spell a small count the way the SECURITY.md sentence does.
fn word(n: usize) -> String {
    const WORDS: [&str; 21] = [
        "zero",
        "one",
        "two",
        "three",
        "four",
        "five",
        "six",
        "seven",
        "eight",
        "nine",
        "ten",
        "eleven",
        "twelve",
        "thirteen",
        "fourteen",
        "fifteen",
        "sixteen",
        "seventeen",
        "eighteen",
        "nineteen",
        "twenty",
    ];
    match WORDS.get(n) {
        Some(w) => w.to_string(),
        None => n.to_string(),
    }
}

fn collapse_ws(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `kind (pkg, pkg x2)` groups, ordered `unmaintained`, `unsound`, then any
/// other kind alphabetically; packages sorted, repeats marked `xN`.
fn kind_groups(entries: &[Value]) -> Vec<String> {
    let mut by_kind: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    for entry in entries {
        let kind = entry["kind"].as_str().expect("kind").to_string();
        let package = entry["package"].as_str().expect("package").to_string();
        *by_kind.entry(kind).or_default().entry(package).or_insert(0) += 1;
    }
    let mut kind_names: Vec<String> = by_kind.keys().cloned().collect();
    kind_names.sort_by_key(|k| match k.as_str() {
        "unmaintained" => (0, k.clone()),
        "unsound" => (1, k.clone()),
        other => (2, other.to_string()),
    });
    kind_names
        .into_iter()
        .map(|kind| {
            let pkgs = &by_kind[&kind];
            let total: usize = pkgs.values().sum();
            let items: Vec<String> = pkgs
                .iter()
                .map(|(name, n)| {
                    if *n > 1 {
                        format!("{name} x{n}")
                    } else {
                        name.clone()
                    }
                })
                .collect();
            format!("{total} {kind} ({})", items.join(", "))
        })
        .collect()
}

/// Embedded copy of the accepted inventory's `(kind, id, package, version)`
/// tuples. Editing a fixture entry's version (or id/package/kind) without
/// updating this list fails `baseline_entries_match_pinned_versions` here,
/// even before the live Python comparison runs.
const PINNED: &[(&str, &str, &str, &str)] = &[
    (
        "unmaintained",
        "RUSTSEC-2024-0370",
        "proc-macro-error",
        "1.0.4",
    ),
    ("unmaintained", "RUSTSEC-2026-0370", "zvariant", "4.2.0"),
    ("unmaintained", "RUSTSEC-2026-0370", "zvariant", "5.12.0"),
    ("unmaintained", "RUSTSEC-2026-0371", "zbus_names", "3.0.0"),
    ("unmaintained", "RUSTSEC-2026-0371", "zbus_names", "4.3.2"),
    (
        "unmaintained",
        "RUSTSEC-2026-0372",
        "zvariant_derive",
        "4.2.0",
    ),
    (
        "unmaintained",
        "RUSTSEC-2026-0372",
        "zvariant_derive",
        "5.12.0",
    ),
    ("unmaintained", "RUSTSEC-2026-0543", "chrono", "0.4.45"),
    ("unsound", "RUSTSEC-2024-0429", "glib", "0.18.5"),
    ("unsound", "RUSTSEC-2026-0190", "anyhow", "1.0.102"),
    ("unsound", "RUSTSEC-2026-0221", "event-listener", "5.4.1"),
];

#[test]
fn baseline_entries_match_pinned_versions() {
    let base = baseline();
    let entries = entries(&base);
    let actual: std::collections::BTreeSet<(String, String, String, String)> = entries
        .iter()
        .map(|entry| {
            (
                entry["kind"].as_str().expect("kind").to_string(),
                entry["id"].as_str().expect("id").to_string(),
                entry["package"].as_str().expect("package").to_string(),
                entry["version"].as_str().expect("version").to_string(),
            )
        })
        .collect();
    let expected: std::collections::BTreeSet<(String, String, String, String)> = PINNED
        .iter()
        .map(|(kind, id, package, version)| {
            (
                kind.to_string(),
                id.to_string(),
                package.to_string(),
                version.to_string(),
            )
        })
        .collect();
    assert_eq!(
        actual, expected,
        "fixture entries (including versions) must match the pinned inventory in this test"
    );
}

#[test]
fn baseline_count_matches_its_own_entries() {
    let base = baseline();
    let entries = entries(&base);
    assert_eq!(base["schema"], 1, "baseline schema version");
    assert_eq!(
        base["vulnerabilities"].as_u64(),
        Some(0),
        "vulnerabilities are never accepted in the baseline"
    );
    assert_eq!(
        base["warning_count"].as_u64(),
        Some(entries.len() as u64),
        "warning_count must equal the number of pinned warnings"
    );
    let mut seen = std::collections::BTreeSet::new();
    for entry in &entries {
        assert!(entry["id"]
            .as_str()
            .is_some_and(|s| s.starts_with("RUSTSEC-")));
        assert!(entry["package"].as_str().is_some());
        assert!(entry["version"].as_str().is_some());
        let key = format!(
            "{}|{}|{}|{}",
            entry["kind"], entry["id"], entry["package"], entry["version"]
        );
        assert!(seen.insert(key), "duplicate baseline entry");
    }
}

/// The count sentence in `SECURITY.md` must be the one the baseline implies:
/// editing either side alone breaks this test instead of drifting silently.
#[test]
fn security_md_count_and_packages_match_baseline() {
    let base = baseline();
    let entries = entries(&base);
    let total = entries.len();

    let mut kind_counts: BTreeMap<String, usize> = BTreeMap::new();
    for entry in &entries {
        *kind_counts
            .entry(entry["kind"].as_str().unwrap().to_string())
            .or_insert(0) += 1;
    }
    let unmaintained = kind_counts.get("unmaintained").copied().unwrap_or(0);
    let unsound = kind_counts.get("unsound").copied().unwrap_or(0);

    let expected_sentence = format!(
        "The warning count is now **{total}**: {} `unmaintained` entries and {} `unsound` entries.",
        word(unmaintained),
        word(unsound)
    );
    let security = collapse_ws(&read("SECURITY.md"));
    assert!(
        security.contains(&expected_sentence),
        "SECURITY.md must carry the count derived from the baseline:\n  {expected_sentence}"
    );

    // The stale "7 advisory entries" sentence from before chrono was added
    // must not survive alongside the generated count.
    assert!(
        !security.contains("(7 advisory entries:"),
        "SECURITY.md still carries the stale 7-entry unmaintained count; derive it from the baseline"
    );

    for entry in &entries {
        let package = entry["package"].as_str().unwrap();
        assert!(
            security.contains(package),
            "SECURITY.md does not mention accepted advisory package `{package}`"
        );
    }
}

/// The `dep-audit` header comment in `ci.yml` is generated from the same
/// baseline, so its count and package breakdown cannot drift by hand.
#[test]
fn ci_dep_audit_comment_matches_baseline() {
    let base = baseline();
    let entries = entries(&base);
    let total = entries.len();
    let groups = kind_groups(&entries);
    let ci = read(".github/workflows/ci.yml");

    let header =
        format!("# Current `cargo audit` inventory ({total} allowed warnings, 0 vulnerabilities):");
    assert!(
        ci.contains(&header),
        "ci.yml dep-audit comment is missing the generated header:\n  {header}"
    );

    let body = if groups.len() == 1 {
        format!("# {}.", groups[0])
    } else {
        let mut lines = String::new();
        for (i, group) in groups.iter().enumerate() {
            if i == 0 {
                lines.push_str(&format!("# {group}"));
            } else if i + 1 == groups.len() {
                lines.push_str(&format!(" and {group}."));
            } else {
                lines.push_str(&format!(", {group}"));
            }
        }
        lines
    };
    assert!(
        ci.contains(&body),
        "ci.yml dep-audit comment must carry the baseline breakdown:\n  {body}\n\
         (regenerate with `python3 scripts/ci/check-advisory-inventory.py --print-comment`)"
    );

    // Every pinned advisory id is named in the baseline; the baseline is the
    // only place versions are recorded, so point future maintainers at it.
    assert!(
        ci.contains("src-tauri/tests/fixtures/accepted-advisories.json"),
        "ci.yml dep-audit comment must name the pinned baseline"
    );
}
