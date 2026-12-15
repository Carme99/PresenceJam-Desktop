/**
 * Studio design-token contract (DESIGN.md).
 *
 * Pins the V6 "Studio" palette, radii, typography, density ladders and the
 * preview-swatch mirror. The contrast guards stay in
 * tests/form-control-contrast.test.ts and tests/hygiene.test.ts; this file
 * adds the body-text AA check and the heading focus-ring regression.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import postcss from 'postcss';

const appCss = readFileSync('src/app.css', 'utf8');

type Rgb = [number, number, number];

function toRgb(value: string): Rgb {
  const hex = value.trim().replace('#', '');
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16)
  ];
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

function block(selector: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  postcss.parse(appCss).walkRules((rule) => {
    if (rule.selectors.map((s) => s.trim()).includes(selector)) {
      rule.walkDecls(/^--/, (decl) => {
        tokens[decl.prop] = decl.value.trim();
      });
    }
  });
  return tokens;
}

const dark = block("[data-theme='dark']");
const light = block("[data-theme='light']");
const root = block(':root');

describe('Studio dark palette', () => {
  it('uses the approved dark roles', () => {
    expect(dark['--bg-base']).toBe('#0a0c0b');
    expect(dark['--bg-surface']).toBe('#111413');
    expect(dark['--bg-elevated']).toBe('#161a18');
    expect(dark['--fg']).toBe('#e8ece9');
    expect(dark['--fg-muted']).toBe('#939e97');
    expect(dark['--fg-subtle']).toBe('#87938b');
    expect(dark['--fg-on-accent']).toBe('#07110b');
    expect(dark['--border']).toBe('#252b28');
    expect(dark['--border-strong']).toBe('#36403a');
    expect(dark['--border-input']).toBe('#5b6a60');
    expect(dark['--accent']).toBe('#44d18a');
    expect(dark['--accent-hover']).toBe('#5be39b');
    expect(dark['--accent-press']).toBe('#34b878');
    expect(dark['--accent-text']).toBe('#7be8ad');
    expect(dark['--success']).toBe('#44d18a');
    expect(dark['--warning']).toBe('#e0b34c');
    expect(dark['--danger']).toBe('#ff7a72');
    expect(dark['--info']).toBe('#a9c1cc');
  });

  it('keeps every semantic soft/selection token declared', () => {
    for (const token of [
      '--accent-soft',
      '--success-soft',
      '--warning-soft',
      '--danger-soft',
      '--info-soft',
      '--selection-bg',
      '--selection-fg'
    ]) {
      expect(dark[token], `dark ${token}`).toBeTruthy();
    }
  });
});

describe('Studio light palette', () => {
  it('uses the approved warm-neutral roles', () => {
    expect(light['--bg-base']).toBe('#f3f2ef');
    expect(light['--bg-surface']).toBe('#ffffff');
    expect(light['--bg-elevated']).toBe('#f8f7f4');
    expect(light['--fg']).toBe('#1b1a19');
    expect(light['--fg-muted']).toBe('#5c5955');
    expect(light['--fg-subtle']).toBe('#6b6864');
    expect(light['--fg-on-accent']).toBe('#ffffff');
    expect(light['--border']).toBe('#e4e1dc');
    expect(light['--border-strong']).toBe('#cfcbc5');
    expect(light['--border-input']).toBe('#8a857e');
    expect(light['--accent']).toBe('#0f6b3f');
    expect(light['--accent-hover']).toBe('#0c5b35');
    expect(light['--accent-press']).toBe('#094b2b');
    expect(light['--accent-text']).toBe('#0b5a33');
    expect(light['--success']).toBe('#0f6b3f');
    expect(light['--warning']).toBe('#8a5d00');
    expect(light['--danger']).toBe('#a4262c');
    expect(light['--info']).toBe('#3d5b66');
  });
});

describe('body text and accent contrast (WCAG AA)', () => {
  it('clears 4.5:1 for body/muted text and accent-on-fill in both themes', () => {
    for (const [name, theme] of [
      ['dark', dark],
      ['light', light]
    ] as const) {
      for (const text of ['--fg', '--fg-muted', '--fg-subtle'] as const) {
        for (const surface of ['--bg-base', '--bg-surface', '--bg-elevated'] as const) {
          expect(
            contrast(toRgb(theme[text]), toRgb(theme[surface])),
            `${name} ${text} on ${surface}`
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(
        contrast(toRgb(theme['--fg-on-accent']), toRgb(theme['--accent'])),
        `${name} --fg-on-accent on --accent`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(toRgb(theme['--accent-text']), toRgb(theme['--bg-surface'])),
        `${name} --accent-text on --bg-surface`
      ).toBeGreaterThanOrEqual(4.5);
      for (const status of ['--success', '--warning', '--danger', '--info'] as const) {
        expect(
          contrast(toRgb(theme[status]), toRgb(theme['--bg-surface'])),
          `${name} ${status} on --bg-surface`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps light and dark soft fills in the 12–16% alpha range', () => {
    for (const [name, theme] of [
      ['dark', dark],
      ['light', light]
    ] as const) {
      for (const token of [
        '--accent-soft',
        '--success-soft',
        '--warning-soft',
        '--danger-soft',
        '--info-soft'
      ]) {
        const match = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/.exec(theme[token] ?? '');
        expect(match, `${name} ${token} must be an rgba soft fill`).not.toBeNull();
        const alpha = Number(match?.[1]);
        expect(alpha, `${name} ${token} alpha`).toBeGreaterThanOrEqual(0.12);
        expect(alpha, `${name} ${token} alpha`).toBeLessThanOrEqual(0.16);
      }
    }
    expect(light['--danger-soft']).toBe('rgba(164, 38, 44, 0.14)');
    expect(light['--info-soft']).toBe('rgba(61, 91, 102, 0.14)');
  });
});

describe('Studio shape, type and density', () => {
  it('stacks the sheet layer above the update banner and tooltip', () => {
    expect(root['--z-tooltip']).toBe('100');
    expect(root['--z-update-banner']).toBe('1000');
    expect(root['--z-sheet']).toBe('1100');
    expect(Number(root['--z-sheet'])).toBeGreaterThan(Number(root['--z-update-banner']));
    const sheet = readFileSync('src/lib/ui/Sheet.svelte', 'utf8');
    expect(sheet).toMatch(/\.ui-sheet\s*\{[^}]*z-index:\s*var\(--z-sheet\)/);
  });

  it('uses the approved radii', () => {
    expect(root['--r-sm']).toBe('2px');
    expect(root['--r-md']).toBe('3px');
    expect(root['--r-lg']).toBe('6px');
    expect(root['--r-pill']).toBe('999px');
  });

  it('uses the platform stack plus mono, not Inter/JetBrains as the primary face', () => {
    expect(root['--font-sans']).toContain('Segoe UI Variable Text');
    expect(root['--font-sans'].startsWith("'Segoe UI Variable Text'")).toBe(true);
    expect(root['--font-sans']).not.toContain('Inter');
    expect(root['--font-mono']).toContain('ui-monospace');
    expect(root['--font-mono']).not.toContain('JetBrains');
  });

  it('declares the Studio type ladder', () => {
    expect(root['--fs-xs']).toBe('11px');
    expect(root['--fs-sm']).toBe('12px');
    expect(root['--fs-base']).toBe('13px');
    expect(root['--fs-md']).toBe('14px');
    expect(root['--fs-lg']).toBe('16px');
    expect(root['--fs-xl']).toBe('18px');
    expect(root['--fs-2xl']).toBe('22px');
    expect(root['--fs-3xl']).toBe('28px');
    expect(root['--sp-4']).toBe('16px');
  });

  it('mirrors the Studio palettes in the :root preview tokens', () => {
    expect(root['--preview-dark-1']).toBe(dark['--bg-base']);
    expect(root['--preview-dark-2']).toBe(dark['--bg-elevated']);
    expect(root['--preview-light-1']).toBe(light['--bg-base']);
    expect(root['--preview-light-2']).toBe(light['--bg-surface']);
  });

  it('keeps the fixed size tokens and compact shrinking contract', () => {
    expect(root['--ctl-h']).toBe('36px');
    expect(root['--ctl-h-sm']).toBe('32px');
    expect(root['--art-lg']).toBe('88px');
    expect(root['--badge-fs']).toBe('11px');
    expect(root['--spinner-size']).toBe('24px');
    expect(root['--log-col-ts']).toBe('88px');
    const compact = block("[data-density='compact']");
    for (const token of [
      '--fs-xs',
      '--fs-sm',
      '--fs-base',
      '--fs-md',
      '--fs-lg',
      '--fs-xl',
      '--fs-2xl',
      '--fs-3xl'
    ]) {
      expect(Number.parseFloat(compact[token]), `compact ${token}`).toBeLessThan(
        Number.parseFloat(root[token])
      );
    }
    expect(compact['--ctl-h']).toBeUndefined();
    expect(compact['--log-col-ts']).toBeUndefined();
  });
});

describe('heading focus-ring regression (DESIGN.md §Space)', () => {
  it('opts [data-view-heading] out of the focus outline', () => {
    const parsed = postcss.parse(appCss);
    const outlineFor = (selector: string) => {
      const values: string[] = [];
      parsed.walkRules((rule) => {
        if (rule.selectors.map((s) => s.trim()).includes(selector)) {
          rule.walkDecls('outline', (decl) => {
            values.push(decl.value.trim());
          });
        }
      });
      return values;
    };
    expect(outlineFor('[data-view-heading]:focus')).toContain('none');
    expect(outlineFor('[data-view-heading]:focus-visible')).toContain('none');
  });

  it('leaves every view heading programmatically focusable (tabindex="-1")', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.endsWith('.svelte')) files.push(full);
      }
    };
    walk('src');
    const headings = files.flatMap((file) => {
      const source = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
      return [...source.matchAll(/<[A-Za-z][^>]*\bdata-view-heading\b[^>]*>/g)].map(
        (m) => `${file}: ${m[0]}`
      );
    });
    expect(headings.length).toBeGreaterThan(0);
    for (const heading of headings) {
      expect(heading, heading).toContain('tabindex="-1"');
    }
  });
});
