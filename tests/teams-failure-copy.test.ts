/**
 * V6-14 — the Teams failure-code → copy registry.
 *
 * The backend classifies a Teams auth failure into a stable, language-neutral
 * code and sends only that code (plus an English fallback sentence) over IPC.
 * The card localises from the code. Two things can therefore drift silently,
 * and both are pinned here:
 *
 *   1. a new Rust `TeamsFailureCode` variant with no frontend entry (the
 *      card would fall back to English for that locale), and
 *   2. a code whose `teams.failure.*` keys are missing from a dictionary
 *      (the card would render the raw key).
 *
 * The Rust enum is read from source, not duplicated by hand: `#[serde(
 * rename_all = "snake_case")]` makes the variant name the only place a code
 * is declared, so mapping it here is the real wire contract.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

import { en } from '#lib/i18n/en';
import type { Dict } from '#lib/i18n/en';
import { de } from '#lib/i18n/de';
import { es } from '#lib/i18n/es';
import { fr } from '#lib/i18n/fr';
import { it as itDict } from '#lib/i18n/it';
import { nl } from '#lib/i18n/nl';
import { pl } from '#lib/i18n/pl';
import { pt } from '#lib/i18n/pt';
import {
  TEAMS_ADMIN_FAILURE_CODES,
  TEAMS_FAILURE_COPY
} from '#lib/components/settings/teamsFailureCopy';

const DICTS: Record<string, Dict> = { en, de, fr, es, it: itDict, pl, pt, nl };

// Repo-root-relative, matching the other source-pinning guards
// (`tests/hygiene.test.ts`): vitest runs from the repository root.
const RUST_SOURCE = readFileSync('src-tauri/src/teams.rs', 'utf8');

/** `DeviceCodeFlowDisabled` → `device_code_flow_disabled`, the serde form. */
function snakeCase(variant: string): string {
  return variant
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

/** The variants declared on the Rust `TeamsFailureCode` enum. */
function rustCodes(): string[] {
  const enumBody = RUST_SOURCE.match(
    /pub enum TeamsFailureCode \{([\s\S]*?)\n\}/
  )?.[1];
  if (!enumBody) throw new Error('TeamsFailureCode enum not found in teams.rs');
  const variants: string[] = [];
  for (const line of enumBody.split('\n')) {
    // A variant line is `    Name,` with no indentation beyond the field
    // level; doc comments and attributes start with `///` / `#`.
    const match = line.match(/^ {4}([A-Z][A-Za-z0-9]*),\s*$/);
    if (match) variants.push(match[1]);
  }
  return variants.map(snakeCase);
}

describe('Teams failure-code registry (V6-14)', () => {
  it('covers exactly the codes the Rust backend can emit', () => {
    const codes = rustCodes();

    // Sanity: the parser actually found the enum, not an empty body.
    expect(codes.length).toBeGreaterThanOrEqual(11);
    expect(codes).toContain('device_code_flow_disabled');
    expect(codes).toContain('missing_teams_scope');
    expect(codes).toContain('unknown');

    // Both directions: a Rust variant with no copy would silently fall back
    // to English, and a leftover frontend code would never be reachable.
    expect(Object.keys(TEAMS_FAILURE_COPY).sort()).toEqual([...codes].sort());
  });

  it('names a title and a body key for every code', () => {
    for (const [code, copy] of Object.entries(TEAMS_FAILURE_COPY)) {
      expect(copy.title, `${code} has no title key`).toMatch(
        /^teams\.failure\.[a-z_]+\.[a-zA-Z]+$/
      );
      expect(copy.body, `${code} has no body key`).toMatch(
        /^teams\.failure\.[a-z_]+\.[a-zA-Z]+$/
      );
      // The key must belong to the code it is filed under, so a copy/paste
      // slip cannot serve one failure's explanation for another.
      expect(copy.title).toContain(`.${code}.`);
      expect(copy.body).toContain(`.${code}.`);
    }
  });

  it('has every copy key in every dictionary', () => {
    for (const [locale, dict] of Object.entries(DICTS)) {
      for (const [code, copy] of Object.entries(TEAMS_FAILURE_COPY)) {
        for (const key of [copy.title, copy.body]) {
          // `Dict` parity guarantees this at compile time; this catches a
          // hand-edited table or a key added to `en` only at runtime.
          expect(dict[key], `${locale} is missing ${key} (${code})`).toBeTruthy();
        }
      }
    }
  });

  it('carries no unresolved placeholder in the failure copy', () => {
    // These strings are rendered without params, so a stray `{name}` would
    // reach the user verbatim.
    for (const [code, copy] of Object.entries(TEAMS_FAILURE_COPY)) {
      for (const key of [copy.title, copy.body]) {
        expect(en[key], `${key} (${code}) has a placeholder`).not.toMatch(/\{[a-z]+\}/);
      }
    }
  });

  it('routes only admin-remedy codes to the administrator hint', () => {
    for (const code of TEAMS_ADMIN_FAILURE_CODES) {
      expect(TEAMS_FAILURE_COPY[code], `${code} is not a known code`).toBeDefined();
    }
    // A device-code block, tenant consent and a licence/policy refusal are
    // the three the user cannot clear alone; everything else (expiry,
    // network, a revoked token) is fixed by signing in again.
    expect([...TEAMS_ADMIN_FAILURE_CODES].sort()).toEqual([
      'admin_consent_required',
      'device_code_flow_disabled',
      'permission_or_licence'
    ]);
    // Network failures must never be escalated to an admin: the session is
    // still good and the remedy is to try again.
    expect(TEAMS_ADMIN_FAILURE_CODES.has('network_error')).toBe(false);
  });
});
