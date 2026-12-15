<script lang="ts">
  import Logo from './Logo.svelte';
  import { appliedTheme, toggleTheme } from '#lib/stores/theme';
  import { t } from '#lib/i18n';

  /**
   * Standard top-of-page chrome used by Settings, Reconnect, LogViewer.
   * Provides a back button (left), an optional wordmark + title (centre),
   * and an optional theme-toggle icon button (right).
   *
   * On About: pass `showWordmark` to render Logo+title together,
   * otherwise use the centred `<h1>` form.
   *
   * C7: `backLabel` renames the left button (e.g. "Pop back in" when the
   * view is rendered in a detached window) and `onAction`/`actionLabel`
   * render one extra right-aligned button (e.g. "Pop out").
   */
  interface Props {
    title: string;
    onBack: () => void;
    backLabel?: string;
    /** True when the app shell's rail owns navigation (no duplicate Back). */
    hideBack?: boolean;
    showThemeToggle?: boolean;
    showLogo?: boolean;
    actionLabel?: string;
    actionTitle?: string;
    onAction?: () => void;
  }
  let {
    title,
    onBack,
    backLabel,
    hideBack = false,
    showThemeToggle = true,
    showLogo = true,
    actionLabel = '⧉',
    actionTitle = '',
    onAction
  }: Props = $props();
</script>

<header class="page-header">
  {#if !hideBack}
    <button type="button" class="back-btn btn-secondary" onclick={onBack}>
      <span aria-hidden="true">←</span>
      <span>{backLabel ?? t('common.back')}</span>
    </button>
  {/if}
  <div class="title-block">
    {#if showLogo}
      <Logo size={28} title={null} />
    {/if}
    <!-- #739: `+page.svelte` moves focus here when a navigation lands on this
         view, and #742 points the skip link at the body that follows this bar.
         `tabindex="-1"` makes it focusable programmatically without adding a
         tab stop, mirroring `#onboarding-step-heading`. -->
    <h1 data-view-heading tabindex="-1">{title}</h1>
  </div>
  {#if onAction}
    <button type="button" class="icon-btn" onclick={onAction}
      aria-label={actionTitle || t('common.moreActions')} title={actionTitle || t('common.moreActions')}>
      {actionLabel}
    </button>
  {/if}
  {#if showThemeToggle}
    <button type="button" class="icon-btn theme-btn" onclick={toggleTheme}
      aria-label={t('common.themeToggle')} title={t('common.themeToggle')}>
      <!-- #680: the glyph describes the *painted* theme, so a `system` user on a
        dark desktop sees the light-toggle icon, not the one meaning "already
        light" — and it follows an OS change live. -->
      {$appliedTheme === 'dark' ? '☀' : '☾'}
    </button>
  {:else}
    <span class="theme-slot" aria-hidden="true"></span>
  {/if}
</header>

<style>
  .page-header {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
  }
  .back-btn {
    width: auto;
    padding: var(--sp-2) var(--sp-4);
    font-size: var(--fs-sm);
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
  }
  .title-block {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    flex: 1;
    min-width: 0;
  }
  h1 {
    font-size: var(--fs-2xl);
    font-weight: 700;
    letter-spacing: -0.02em;
    /* Without this the flex item keeps its content width and the ellipsis
       below never engages — the title is the only shrinkable thing in the bar. */
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .theme-btn { flex-shrink: 0; }
  .theme-slot { width: 36px; height: 36px; flex-shrink: 0; }
</style>
