# PresenceJam DESIGN.md — V6 “Studio”

This is the design contract for the V6 front end. Tokens live in `src/app.css`; components
consume tokens and never hard-code colour. Read this before changing a screen or adding a
component.

## Stance

PresenceJam is a status instrument, not a dashboard. The exact Microsoft Teams status is the
product; the track is context; the “why” is trust; history is memory; settings are a service
hatch. The interface is dark-first, dense and exact — a pro tool for people who notice.

## What we do not do

- No purple/indigo gradients, glow, glass or decorative colour blobs.
- No emoji as UI icons. Emoji only inside the user’s status text.
- No three-identical-card grids, no card-in-card nesting. Use space, type, rules and
  alignment for hierarchy.
- No one-radius-for-everything. Controls are sharp; panels are softly squared.
- No Inter/Roboto default stack. Use the platform stack plus mono data.
- No fake stats or decorative hero copy.
- No missing edge states. A screen without empty/loading/paused/gated/error states is unfinished.
- No implementation jargon in user copy (“presence read”, “mid-track”, “no-op”, “track rule”
  in explanatory text; the rule type can be named plainly).
- No platform no-op offered as a live toggle.
- No `File/Edit/View/Help` menu bar on Windows/Linux.

## Colour roles

Dark is the default identity. Light is the same structure with a warm-neutral surface ladder.
Keep the existing semantic token names (`--bg-base`, `--bg-surface`, `--bg-elevated`, `--fg`,
`--fg-muted`, `--fg-subtle`, `--fg-on-accent`, `--border`, `--border-strong`,
`--border-input`, `--accent`, `--accent-hover`, `--accent-press`, `--accent-soft`,
`--accent-text`, `--success`, `--success-soft`, `--warning`, `--warning-soft`, `--danger`,
`--danger-soft`, `--info`, `--info-soft`, `--selection-bg`, `--selection-fg`) because tests and
components already consume them. Add new roles only where they earn their keep.

| Role | Dark | Light |
|---|---|---|
| `--bg-base` | `#0a0c0b` | `#f3f2ef` |
| `--bg-surface` | `#111413` | `#ffffff` |
| `--bg-elevated` | `#161a18` | `#f8f7f4` |
| `--fg` | `#e8ece9` | `#1b1a19` |
| `--fg-muted` | `#939e97` | `#5c5955` |
| `--fg-subtle` | `#87938b` | `#6b6864` |
| `--fg-on-accent` | `#07110b` | `#ffffff` |
| `--border` | `#252b28` | `#e4e1dc` |
| `--border-strong` | `#36403a` | `#cfcbc5` |
| `--border-input` | `#5b6a60` | `#8a857e` |
| `--accent` | `#44d18a` | `#0f6b3f` |
| `--accent-hover` | `#5be39b` | `#0c5b35` |
| `--accent-press` | `#34b878` | `#094b2b` |
| `--accent-text` | `#7be8ad` | `#0b5a33` |
| `--success` | `#44d18a` | `#0f6b3f` |
| `--warning` | `#e0b34c` | `#8a5d00` |
| `--danger` | `#ff7a72` | `#a4262c` |
| `--info` | `#a9c1cc` | `#3d5b66` |

The dark `--border-input` is one step lighter than the draft `#4d5a52` so a field edge clears the
3:1 non-text contrast minimum against both `--bg-surface` and `--bg-elevated`.

Soft variants are 12–16% alpha of the semantic colour (light `--danger-soft` and `--info-soft`
are 14%). `--accent` is for primary actions, active
nav and live/OK. Amber is gated/attention. Red is failure/destructive. Do not use green for
destructive or warning.

## Type

- Sans: `"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Noto Sans", sans-serif`
- Mono: `ui-monospace, "Cascadia Mono", "SF Mono", Consolas, monospace`
- Scale (existing names preserved; compact density shrinks every rung):
  `--fs-xs: 11px`, `--fs-sm: 12px`, `--fs-base: 13px`, `--fs-md: 14px`, `--fs-lg: 16px`,
  `--fs-xl: 18px`, `--fs-2xl: 22px`, `--fs-3xl: 28px`.
- Line height: 1.25 tight / 1.5 normal. Sentence case. Left align. Tabular numerals for time.
- Uppercase only for 9–10px micro-labels with 0.12em tracking (section kickers, status labels).
- Page title 20–22px; section 15–16px; body 13px; metadata 11–12px. Status hero 24–25px on wide;
  allow wrapping; never truncate the user’s status.

## Space, shape, elevation

- 4px base: existing `--sp-1..10` (4, 8, 12, 16, 20, 24, 32, 40, 56, 72).
- Radii: `--r-sm: 2px` controls, `--r-md: 3px` buttons/inputs, `--r-lg: 6px` panels,
  `--r-pill: 999px` only for status chips/badges.
- No panel shadows. `--shadow-1` is for subtle controls only; `--shadow-2` only on floating
  sheets/menus. Hairline borders do the work.
- Floating layers: `--z-tooltip: 100`, `--z-update-banner: 1000`, `--z-sheet: 1100`.
- Focus: 2px solid `--accent-text`, 2px offset, on interactive elements only. **Never paint a
  focus ring on a programmatically focused heading** (`[data-view-heading]` must opt out while
  remaining screen-reader focusable).

## Layout

- Default window 760×860; min 600×700; remember size/position.
- Left rail 64–72px: icon + 8.5–9px label; primary Now / History / Settings; footer Logs /
  Diagnostics / About. Collapse to icons under 680px.
- Content max width 860px; two columns only where they earn it (Now: main + today/health;
  Settings: content + rules/connections summary). No 1,000px inputs or sliders.
- No native menu bar on Windows/Linux. Primary menu lives at the rail foot; tray remains the
  always-available surface (add “Open Now”).
- Detached Logs/Settings panes use the same shell/tokens.

## Components (`src/lib/ui/`)

Build and export: `Icon`, `Button`, `IconButton`, `Switch`, `SegmentedControl`, `Field`, `Select`,
`Card`, `Badge`, `Banner`, `EmptyState`, `Sheet`, `Stepper`, `NavRail`, `SettingRow`,
`RuleCard`, `Timeline`, `Stat`, `Toast`, `Tooltip`, `StatusPreview`.

Each component defines, where relevant: default, hover, active, focus-visible, disabled,
loading, error, empty. Use inline SVG icons only — one monoline family, 16px default, 1.5 stroke,
`currentColor`. No emoji icons.

### Control rules

- Switch for booleans; segmented control for 2–4 exclusive views/modes; select for long lists.
- One primary button per view/section. Outline for secondary. Ghost/quiet for tertiary.
  Destructive is red text or red outline, never green.
- Every control has a visible label; icon-only buttons have `aria-label` and `title`.
- Minimum 32px hit target in compact, 36px comfortable; 44px where the platform allows.
  Exception: desktop-dense rows keep the 32px/36px `--ctl-h-sm`/`--ctl-h` scale rather
  than 44px. Every interactive target still clears the 24px WCAG 2.5.8 AA floor
  (icon buttons 36px, small buttons 32px, text links 24px); the 44px AAA target is not
  adopted because it would break the Studio density contract and 600px layouts.

### State matrix

Every page ships its empty, loading, paused, gated, auth-expired, offline and error states.
Empty states explain what will appear and give one action. Errors state what happened, what to
try, and keep the diagnostic detail behind a disclosure.

## Screen IA

- **Now**: status hero (exact Teams string, state, last update, expiry, Refresh/Pause/Snooze,
  Why? trace) → now playing (art, track, progress, source chip, controls) → quick actions
  (snooze, manual status sheet, profile) → today feed (3 events → History) → connection/health
  strip → history-off prompt.
- **History**: opt-in empty state; day-grouped timeline with filters; stats; weekly recap +
  PNG export; clear/export; retention.
- **Settings**: Connections, Presence, Rules, Appearance, Advanced. Rules as cards + editor
  sheet, never a 3,645px inline block. Platform no-ops disabled with a reason.
- **Onboarding**: two labelled steps — Source (This computer recommended; Spotify optional)
  and Connect Teams (device code); finish with “Test my status”. ≤4 actions on Windows/Linux.
- **Secondary**: Logs (structured, searchable, “x of y”), Diagnostics (grouped), About (one
  version), Reconnect (manage/disconnect), UpdatePrompt in the same system.

## Anti-slop PR checklist

Reject a PR that:

- [ ] adds a gradient, glow, glass, or a colour outside the token roles;
- [ ] uses more than one accent per screen or green for destructive;
- [ ] puts everything in a card or uses one radius/padding for everything;
- [ ] uses emoji as a UI icon or mixes icon families;
- [ ] leaves a heading with a focus ring, or a control with no focus/disabled state;
- [ ] ships a screen without its edge states;
- [ ] leaks implementation jargon into user copy;
- [ ] repeats the same fact (version, “Connected”, last sync) in multiple places;
- [ ] has a 1,000px input/slider at 1200px or no max width;
- [ ] offers a platform no-op as a live toggle;
- [ ] could belong to any other app after removing the logo.
