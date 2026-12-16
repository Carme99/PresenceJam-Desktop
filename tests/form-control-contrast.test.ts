/**
 * #740 — a form control's boundary must clear the 3:1 non-text contrast
 * minimum (WCAG 1.4.11).
 *
 * An `input` / `textarea` / `select` is identified by its edge and its fill;
 * nothing else marks where it starts. The shared rule in `src/app.css` painted
 * that edge with `--border`, which is a *decorative* divider colour: 1.32:1 on
 * `--bg-surface` and 1.10:1 on the `--bg-elevated` field fill in the dark
 * theme (1.29:1 / 1.14:1 light). A low-vision user cannot see where the field
 * begins or how wide it is.
 *
 * The guard resolves the real cascade out of the token file — which custom
 * property the `input` rule paints, and the two surfaces that border has to be
 * seen against — and computes the WCAG ratio from it. It asserts the *ratio*,
 * never a hex value: a palette revision that keeps the ratio is a pass, one
 * that quietly slides the border back toward the surface is a failure.
 *
 * It fails against the pre-fix stylesheet in two independent ways:
 * `--border-input` is not declared at all, and the `input` rule resolves to
 * `--border`, which measures 1.32:1 / 1.10:1 (dark) and 1.29:1 / 1.14:1 (light).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';

const appCss = readFileSync('src/app.css', 'utf8');

type Rgb = [number, number, number];

const NON_TEXT_MINIMUM = 3;

const THEMES = ['dark', 'light'] as const;

/** WCAG 2.x relative luminance of an sRGB triple. */
function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** The WCAG contrast ratio between two opaque sRGB triples. */
function contrast(a: Rgb, b: Rgb): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

function toRgb(value: string): Rgb {
  const hex = value.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(`Expected a #RRGGBB token value, got: ${value}`);
  }
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16)
  ];
}

/** Each theme's custom properties, read out of its own block in the token file. */
function themeTokens(): Record<string, Record<string, string>> {
  const themes: Record<string, Record<string, string>> = {};

  postcss.parse(appCss).walkRules((rule) => {
    const selectors = rule.selectors.map((selector) => selector.trim());
    const name = selectors.includes("[data-theme='dark']")
      ? 'dark'
      : selectors.includes("[data-theme='light']")
        ? 'light'
        : null;
    if (name === null) return;

    themes[name] ??= {};
    rule.walkDecls(/^--/, (decl) => {
      themes[name][decl.prop] = decl.value.trim();
    });
  });

  return themes;
}

/**
 * The colour half of the `border` shorthand the shared field rule declares:
 * the width and the style keyword dropped, the custom property reference left
 * to be resolved against a theme.
 */
function fieldBorderDeclaration(): string {
  let found: string | undefined;

  postcss.parse(appCss).walkRules((rule) => {
    if (found !== undefined) return;
    const selector = rule.selectors.join(',').replace(/\s+/g, '');
    if (selector !== 'input,textarea,select') return;
    rule.walkDecls(/^border(-color)?$/, (decl) => {
      found ??= decl.value;
    });
  });

  if (found === undefined) throw new Error('No `input, textarea, select` rule in src/app.css');
  return found
    .replace(/\b(solid|dashed|dotted|double|none|hidden)\b/g, '')
    .replace(/[\d.]+px/g, '')
    .trim();
}

/** The colour half of a `border` / `border-color` declaration for a selector in a stylesheet. */
function borderDeclarationFor(cssText: string, selector: string, fileLabel: string): string {
  const wanted = selector.replace(/\s+/g, '');
  let found: string | undefined;

  postcss.parse(cssText).walkRules((rule) => {
    if (found !== undefined) return;
    const actual = rule.selectors.map((s) => s.trim()).join(',').replace(/\s+/g, '');
    if (actual !== wanted) return;
    rule.walkDecls(/^border(-color)?$/, (decl) => {
      found ??= decl.value;
    });
  });

  if (found === undefined) throw new Error(`No \`${selector}\` rule in ${fileLabel}`);
  return found
    .replace(/\b(solid|dashed|dotted|double|none|hidden)\b/g, '')
    .replace(/[\d.]+px/g, '')
    .trim();
}

/** Resolve `var(--token)` against one theme's token table. */
function resolve(value: string, theme: Record<string, string>): string {
  const reference = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
  if (!reference) return value;
  const resolved = theme[reference[1]];
  if (!resolved) throw new Error(`Unresolved token in the theme block: ${reference[1]}`);
  return resolved;
}

describe('#740 form-control boundaries clear the 3:1 non-text minimum', () => {
  it('declares a dedicated boundary token in both themes', () => {
    const tokens = themeTokens();
    for (const theme of THEMES) {
      expect(tokens[theme]?.['--border-input'], `${theme} --border-input`).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it('paints the field border with that token, not the decorative divider colour', () => {
    const declaration = fieldBorderDeclaration();
    expect(declaration).toBe('var(--border-input)');
  });

  it('measures at least 3:1 against both surfaces a field can sit on', () => {
    const tokens = themeTokens();
    const declaration = fieldBorderDeclaration();
    const measured: string[] = [];

    for (const theme of THEMES) {
      const block = tokens[theme];
      expect(block, `${theme} token block`).toBeTruthy();
      const border = toRgb(resolve(declaration, block));
      for (const surface of ['--bg-surface', '--bg-elevated'] as const) {
        const ratio = contrast(border, toRgb(resolve(block[surface], block)));
        measured.push(`${theme} vs ${surface}: ${ratio.toFixed(2)}:1`);
        expect(ratio, `${theme} ${surface} (${surface} = ${block[surface]})`).toBeGreaterThanOrEqual(
          NON_TEXT_MINIMUM
        );
      }
    }

    // The numbers are part of the deliverable — the issue asks for the measured
    // ratios — so surface them in the run output rather than leaving a
    // reviewer to recompute them from the palette.
    console.log(`#740 measured field-boundary contrast — ${measured.join('; ')}`);
  });

  it('declares a hover boundary token in both themes', () => {
    const tokens = themeTokens();
    for (const theme of THEMES) {
      expect(tokens[theme]?.['--border-input-hover'], `${theme} --border-input-hover`).toMatch(
        /^#[0-9A-Fa-f]{6}$/
      );
    }
  });

  it('paints every control boundary with a >=3:1 token, including hover', () => {
    const tokens = themeTokens();
    const styleOf = (path: string) => {
      const source = readFileSync(path, 'utf8');
      const match = /<style>([\s\S]*?)<\/style>/.exec(source);
      if (!match) throw new Error(`No <style> block in ${path}`);
      return match[1];
    };
    const switchCss = styleOf('src/lib/ui/Switch.svelte');
    const segmentedCss = styleOf('src/lib/ui/SegmentedControl.svelte');
    const iconButtonCss = styleOf('src/lib/ui/IconButton.svelte');
    const buttonCss = styleOf('src/lib/ui/Button.svelte');
    const selectCss = styleOf('src/lib/ui/Select.svelte');
    const appearanceCss = styleOf('src/lib/components/settings/AppearanceCard.svelte');

    const controls: { name: string; css: string; selector: string; file: string }[] = [
      { name: 'input:hover', css: appCss, selector: 'input:hover,textarea:hover,select:hover', file: 'src/app.css' },
      { name: '.btn-secondary', css: appCss, selector: '.btn-secondary', file: 'src/app.css' },
      { name: '.btn-secondary:hover', css: appCss, selector: '.btn-secondary:hover:not(:disabled)', file: 'src/app.css' },
      { name: '.btn-quiet', css: appCss, selector: '.btn-quiet', file: 'src/app.css' },
      { name: '.btn-quiet:hover', css: appCss, selector: '.btn-quiet:hover:not(:disabled)', file: 'src/app.css' },
      { name: '.icon-btn', css: appCss, selector: '.icon-btn', file: 'src/app.css' },
      { name: '.icon-btn:hover', css: appCss, selector: '.icon-btn:hover:not(:disabled)', file: 'src/app.css' },
      { name: '.ui-btn--outline', css: buttonCss, selector: '.ui-btn--outline', file: 'src/lib/ui/Button.svelte' },
      { name: '.ui-btn--outline:hover', css: buttonCss, selector: '.ui-btn--outline:hover:not(:disabled)', file: 'src/lib/ui/Button.svelte' },
      { name: '.ui-btn--destructive', css: buttonCss, selector: '.ui-btn--destructive', file: 'src/lib/ui/Button.svelte' },
      { name: '.ui-icon-btn--outline', css: iconButtonCss, selector: '.ui-icon-btn--outline', file: 'src/lib/ui/IconButton.svelte' },
      { name: '.ui-icon-btn--outline:hover', css: iconButtonCss, selector: '.ui-icon-btn--outline:hover:not(:disabled)', file: 'src/lib/ui/IconButton.svelte' },
      { name: '.ui-icon-btn--destructive', css: iconButtonCss, selector: '.ui-icon-btn--destructive', file: 'src/lib/ui/IconButton.svelte' },
      { name: '.ui-icon-btn--pressed', css: iconButtonCss, selector: '.ui-icon-btn--pressed', file: 'src/lib/ui/IconButton.svelte' },
      { name: '.ui-select__control', css: selectCss, selector: '.ui-select__control', file: 'src/lib/ui/Select.svelte' },
      { name: '.ui-select__control:hover', css: selectCss, selector: '.ui-select__control:hover:not(:disabled)', file: 'src/lib/ui/Select.svelte' },
      { name: '.ui-switch__track', css: switchCss, selector: '.ui-switch__track', file: 'src/lib/ui/Switch.svelte' },
      {
        name: '.ui-switch__track:checked',
        css: switchCss,
        selector: '.ui-switch__input:checked+.ui-switch__control .ui-switch__track',
        file: 'src/lib/ui/Switch.svelte'
      },
      { name: '.ui-segmented__group', css: segmentedCss, selector: '.ui-segmented__group', file: 'src/lib/ui/SegmentedControl.svelte' },
      { name: '.theme-card', css: appearanceCss, selector: '.theme-card', file: 'src/lib/components/settings/AppearanceCard.svelte' },
      { name: '.theme-card:hover', css: appearanceCss, selector: '.theme-card:hover', file: 'src/lib/components/settings/AppearanceCard.svelte' }
    ];

    const failures: string[] = [];
    for (const control of controls) {
      const declaration = borderDeclarationFor(control.css, control.selector, control.file);
      for (const theme of THEMES) {
        const block = tokens[theme];
        const border = toRgb(resolve(declaration, block));
        for (const surface of ['--bg-surface', '--bg-elevated'] as const) {
          const ratio = contrast(border, toRgb(resolve(block[surface], block)));
          if (ratio < NON_TEXT_MINIMUM) {
            failures.push(
              `${control.name} ${theme} vs ${surface}: ${ratio.toFixed(2)}:1 (${declaration})`
            );
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('leaves the decorative divider colour alone, and too weak to pass as a boundary', () => {
    const tokens = themeTokens();
    expect(tokens.dark?.['--border'], 'dark --border').toBe('#252b28');
    expect(tokens.light?.['--border'], 'light --border').toBe('#e4e1dc');

    // If a later "simplification" folds `--border-input` back into `--border`,
    // the assertion above stops measuring a *field* boundary and starts
    // measuring this one — so pin that the divider stays under the minimum.
    for (const theme of THEMES) {
      const divider = toRgb(tokens[theme]['--border']);
      expect(contrast(divider, toRgb(tokens[theme]['--bg-surface'])), `${theme} --border`).toBeLessThan(
        NON_TEXT_MINIMUM
      );
    }
  });
});
