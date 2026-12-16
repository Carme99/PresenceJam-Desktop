<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title?: string;
    description?: string;
    padding?: 'sm' | 'md';
    tone?: 'default' | 'inset';
    /** Heading level for the title; top-level cards under an h1 pass 2. */
    headingLevel?: 2 | 3 | 4 | 5 | 6;
    children?: Snippet;
    actions?: Snippet;
  }

  let {
    title,
    description,
    padding = 'md',
    tone = 'default',
    headingLevel = 3,
    children,
    actions
  }: Props = $props();
</script>

<section class="ui-card ui-card--{padding} ui-card--{tone}">
  {#if title || actions}
    <header class="ui-card__header">
      <div class="ui-card__heading">
        {#if title}
          <svelte:element this={`h${headingLevel}`} class="ui-card__title">{title}</svelte:element>
        {/if}
        {#if description}
          <p class="ui-card__description">{description}</p>
        {/if}
      </div>
      {#if actions}
        <div class="ui-card__actions">{@render actions()}</div>
      {/if}
    </header>
  {/if}
  <div class="ui-card__body">
    {@render children?.()}
  </div>
</section>

<style>
  .ui-card {
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-surface);
    min-width: 0;
  }
  .ui-card--md {
    padding: var(--sp-5);
  }
  .ui-card--sm {
    padding: var(--sp-3);
  }
  .ui-card--inset {
    background: var(--bg-elevated);
  }
  .ui-card__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    margin-bottom: var(--sp-3);
  }
  .ui-card__heading {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .ui-card__title {
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
    letter-spacing: 0;
    color: var(--fg);
  }
  .ui-card__description {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .ui-card__actions {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    flex-shrink: 0;
  }
  .ui-card__body {
    min-width: 0;
  }
</style>
