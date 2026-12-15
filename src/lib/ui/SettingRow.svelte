<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    label: string;
    description?: string;
    /** id of the control this row labels; renders a label element for it. */
    for?: string;
    stacked?: boolean;
    children?: Snippet;
  }

  let { label, description, for: forId, stacked = false, children }: Props = $props();
</script>

<div class="ui-setting-row" class:ui-setting-row--stacked={stacked}>
  <div class="ui-setting-row__text">
    {#if forId}
      <label class="ui-setting-row__label" for={forId}>{label}</label>
    {:else}
      <span class="ui-setting-row__label">{label}</span>
    {/if}
    {#if description}
      <p class="ui-setting-row__description">{description}</p>
    {/if}
  </div>
  {#if children}
    <div class="ui-setting-row__control">{@render children()}</div>
  {/if}
</div>

<style>
  .ui-setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-4);
    padding: var(--sp-3) 0;
    border-bottom: 1px solid var(--border);
  }
  .ui-setting-row:last-child {
    border-bottom: 0;
  }
  .ui-setting-row--stacked {
    flex-direction: column;
    align-items: stretch;
    gap: var(--sp-2);
  }
  .ui-setting-row__text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    max-width: 56ch;
  }
  .ui-setting-row__label {
    color: var(--fg);
    font-size: var(--fs-base);
    font-weight: 600;
  }
  .ui-setting-row__description {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .ui-setting-row__control {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    flex-shrink: 0;
    max-width: 420px;
  }
  .ui-setting-row--stacked .ui-setting-row__control {
    max-width: none;
  }
</style>
