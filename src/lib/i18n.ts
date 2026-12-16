/**
 * C6 i18n foundation (docs/scope-3.3.md §C6).
 *
 * Public barrel. Components import `{ i18n, t }` from `#lib/i18n`.
 * `t(key, params)` resolves the key against the active locale's dictionary
 * (falling back to English) and substitutes `{name}` placeholders from
 * `params`. Reading `t(...)` inside a template is
 * reactive: it tracks `i18n.locale`, so switching locales re-renders.
 * Numeric params go through `Intl.NumberFormat`, so an interpolated count,
 * interval or version carries the locale's grouping separators (#616).
 *
 * `tCount(key, count, params)` is the plural-aware sibling: it selects the
 * CLDR plural category for `count` via `Intl.PluralRules` and interpolates
 * `{count}` itself (#616).
 *
 * Known limitation (per scope doc §C6, re-confirmed by the V6-10 audit):
 * Rust-side error strings surfaced through `invoke()` rejections and event
 * payloads are interpolated verbatim (`{detail}`, `{error}`, `{bootError}`)
 * and remain English inside non-English views; classifying them would need
 * a stable error-code contract from the backend. See src/lib/i18n/en.ts.
 */

import { en } from './i18n/en';
import type { Dict } from './i18n/en';
import { de } from './i18n/de';
import { fr } from './i18n/fr';
// #984: model-written translations — human review pending per language
// (see CONTRIBUTING). The shared `Dict` type keeps every table at key
// parity with `en`, so a missing key fails `npm run check`.
import { es } from './i18n/es';
import { it } from './i18n/it';
import { pl } from './i18n/pl';
import { pt } from './i18n/pt';
import { nl } from './i18n/nl';
import { i18n } from './i18n/store.svelte';
import type { Locale } from './i18n/store.svelte';
import { devLog } from './utils/dev';

export { i18n };
export type { Locale } from './i18n/store.svelte';

const DICTS: Record<Locale, Dict> = { en, de, fr, es, it, pl, pt, nl };

// #616: built once per locale — `t()` runs on every render, and constructing
// an `Intl` formatter per call would be the expensive part of it.
const NUMBER_FORMATS: Record<Locale, Intl.NumberFormat> = {
  en: new Intl.NumberFormat('en'),
  de: new Intl.NumberFormat('de'),
  fr: new Intl.NumberFormat('fr'),
  es: new Intl.NumberFormat('es'),
  it: new Intl.NumberFormat('it'),
  pl: new Intl.NumberFormat('pl'),
  pt: new Intl.NumberFormat('pt-BR'),
  nl: new Intl.NumberFormat('nl')
};
// #616: CLDR categories. `fr` puts 0 in `one`, so the choice is not
// `count === 1` ("0 entrée", not "0 entrées").
const PLURAL_RULES: Record<Locale, Intl.PluralRules> = {
  en: new Intl.PluralRules('en'),
  de: new Intl.PluralRules('de'),
  fr: new Intl.PluralRules('fr'),
  es: new Intl.PluralRules('es'),
  it: new Intl.PluralRules('it'),
  pl: new Intl.PluralRules('pl'),
  pt: new Intl.PluralRules('pt-BR'),
  nl: new Intl.PluralRules('nl')
};

export type TKey = keyof typeof en;

export const WEEKDAY_KEYS: Readonly<Record<number, TKey>> = {
  1: 'rules.day1',
  2: 'rules.day2',
  3: 'rules.day3',
  4: 'rules.day4',
  5: 'rules.day5',
  6: 'rules.day6',
  7: 'rules.day7'
};

type StripPluralSuffix<K> = K extends `${infer Base}_one` ? Base : never;

/**
 * Base keys that carry a `_one`/`_other` pair plus a `_few` entry (#1154) —
 * the argument type of `tCount`. Derived from the dictionary, so a key
 * cannot be plural-formatted without its plural entries existing. Only
 * Polish selects CLDR `few` of the eight locales; every other dictionary's
 * `_few` mirrors its `_other` for `Dict` parity.
 */
export type PluralKey = StripPluralSuffix<Extract<TKey, `${string}_one`>>;

export function t(
  key: TKey,
  params?: Record<string, string | number>
): string {
  // #424: runtime degradation — Dict parity makes a miss impossible at
  // compile time, but a stale chunk / hand-cast TKey can still miss at
  // runtime. Fall back to the key itself instead of throwing in split.
  // Warn in dev so the fallback never masks a real dict bug (#review-4).
  const hit = DICTS[i18n.locale][key] ?? en[key];
  if (hit === undefined) devLog(`[I18N] missing key '${key as string}' for locale '${i18n.locale}' — falling back to key`);
  const text: string = hit ?? (key as string);
  if (params) {
    let out = text;
    const numbers = NUMBER_FORMATS[i18n.locale];
    for (const [name, value] of Object.entries(params)) {
      const rendered = typeof value === 'number' ? numbers.format(value) : String(value);
      out = out.split(`{${name}}`).join(rendered);
    }
    return out;
  }
  return text;
}

/**
 * Plural-aware `t()` (#616). `key` is the base key; the dictionary holds
 * `{key}_one` / `{key}_other` / `{key}_few` (#1154), and any other category
 * the locale reports for `count` falls back to `_other`. `count` is
 * interpolated as `{count}` — an explicit `count` in `params` wins.
 *
 * #1154: Polish `few` (2–4, 22–24…, e.g. "2 wpisy", "2 minuty") resolves to
 * the real form. No distinct `_many` key: for the covered nouns CLDR `many`
 * (0, 5–21…, e.g. "5 wpisów", "5 minut") IS the genitive plural `_other`
 * already carries, so `many` keeps falling through to `_other`. Locales
 * whose rules can report `many` for huge magnitudes (fr/es/it/pt at 10⁶+)
 * never reach it either — the covered counts are small UI numbers.
 */
export function tCount(
  key: PluralKey,
  count: number,
  params?: Record<string, string | number>
): string {
  const dictionary = DICTS[i18n.locale];
  const categoryKey = `${key}_${PLURAL_RULES[i18n.locale].select(count)}` as TKey;
  return t(dictionary[categoryKey] === undefined ? (`${key}_other` as TKey) : categoryKey, {
    count,
    ...params
  });
}
