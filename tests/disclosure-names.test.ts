/**
 * V6-10 — disclosure summaries must carry context-specific accessible names.
 *
 * Reviewer finding: seven new `<details>` disclosures originally shared the
 * generic `common.moreDetails` label, so e.g. the two Rules disclosures were
 * indistinguishable to screen-reader users. This test guards the fix at two
 * levels:
 *   1. No Svelte `<summary>{t('…')}</summary>` may use `common.moreDetails`.
 *   2. The six context-specific V6-10 keys are present, non-empty and
 *      pairwise distinct in every one of the eight dictionaries, and none of
 *      them collapses to that locale's generic "More details" string.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { en } from '#lib/i18n/en';
import { de } from '#lib/i18n/de';
import { es } from '#lib/i18n/es';
import { fr } from '#lib/i18n/fr';
import { it as itLocale } from '#lib/i18n/it';
import { nl } from '#lib/i18n/nl';
import { pl } from '#lib/i18n/pl';
import { pt } from '#lib/i18n/pt';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const LOCALES: Record<string, Record<string, string>> = {
  en: en as Record<string, string>,
  de: de as Record<string, string>,
  es: es as Record<string, string>,
  fr: fr as Record<string, string>,
  it: itLocale as Record<string, string>,
  nl: nl as Record<string, string>,
  pl: pl as Record<string, string>,
  pt: pt as Record<string, string>
};

const CONTEXT_KEYS = [
  'onboarding.macNoteMore',
  'reconnect.keychainUnavailableMore',
  'rules.quietHoursMore',
  'rules.trackRulesMore',
  'settings.logRotationMore',
  'settings.languageFollowSystemMore'
] as const;

function svelteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...svelteFiles(full));
    else if (entry.endsWith('.svelte')) out.push(full);
  }
  return out;
}

describe('disclosure summary accessible names (V6-10)', () => {
  const files = [...svelteFiles(join(root, 'src/lib/components')), ...svelteFiles(join(root, 'src/routes'))];

  it('no <summary> falls back to the generic common.moreDetails key', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const summaries = source.match(/<summary[\s\S]*?<\/summary>/g) ?? [];
      for (const summary of summaries) {
        if (/\{\s*t\(\s*['"]common\.moreDetails['"]\s*\)\s*\}/.test(summary)) {
          offenders.push(`${file.replace(root + '/', '')}: ${summary.replace(/\s+/g, ' ').slice(0, 120)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the V6-10 disclosure keys exist and are distinct in all eight locales', () => {
    const problems: string[] = [];
    for (const [locale, dict] of Object.entries(LOCALES)) {
      const generic = dict['common.moreDetails'];
      const seen = new Map<string, string>();
      for (const key of CONTEXT_KEYS) {
        const value = dict[key];
        if (!value || !value.trim()) {
          problems.push(`${locale}: ${key} missing or empty`);
          continue;
        }
        if (generic && value.trim() === generic.trim()) {
          problems.push(`${locale}: ${key} is the generic "${generic}"`);
        }
        const prior = seen.get(value.trim());
        if (prior) problems.push(`${locale}: ${key} duplicates ${prior} ("${value}")`);
        else seen.set(value.trim(), key);
      }
    }
    expect(problems).toEqual([]);
  });

  it('every summary key used in Svelte exists in all eight dictionaries', () => {
    const keys = new Set<string>();
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const m of source.matchAll(/<summary[\s\S]*?<\/summary>/g)) {
        for (const k of m[0].matchAll(/\{\s*t\(\s*['"]([^'"]+)['"]\s*\)\s*\}/g)) keys.add(k[1]);
      }
    }
    expect(keys.size).toBeGreaterThan(0);
    const missing: string[] = [];
    for (const key of keys) {
      for (const [locale, dict] of Object.entries(LOCALES)) {
        if (!dict[key]) missing.push(`${locale}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
