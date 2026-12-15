<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    content: string;
    placement?: 'top' | 'bottom' | 'left' | 'right';
    /** Force the tooltip visible (useful for tests and pinned states). */
    open?: boolean;
    /** Snippet receives `describedBy` so it can label the interactive trigger. */
    children: Snippet<[{ describedBy: string }]>;
  }

  let { content, placement = 'top', open = false, children }: Props = $props();

  const uid = $props.id();
  let tooltipId = $derived(`ui-tooltip-${uid}`);
</script>

<span class="ui-tooltip" class:ui-tooltip--open={open} data-placement={placement}>
  <span class="ui-tooltip__trigger">
    {@render children({ describedBy: tooltipId })}
  </span>
  <span class="ui-tooltip__bubble" id={tooltipId} role="tooltip">{content}</span>
</span>

<style>
  .ui-tooltip {
    position: relative;
    display: inline-flex;
  }
  .ui-tooltip__trigger {
    display: inline-flex;
  }
  .ui-tooltip__bubble {
    position: absolute;
    z-index: var(--z-tooltip);
    padding: var(--sp-1) var(--sp-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-sm);
    background: var(--bg-elevated);
    color: var(--fg);
    font-size: var(--fs-xs);
    line-height: var(--lh-normal);
    white-space: nowrap;
    box-shadow: var(--shadow-1);
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .ui-tooltip[data-placement='top'] .ui-tooltip__bubble {
    bottom: calc(100% + var(--sp-1));
    left: 50%;
    transform: translateX(-50%);
  }
  .ui-tooltip[data-placement='bottom'] .ui-tooltip__bubble {
    top: calc(100% + var(--sp-1));
    left: 50%;
    transform: translateX(-50%);
  }
  .ui-tooltip[data-placement='left'] .ui-tooltip__bubble {
    right: calc(100% + var(--sp-1));
    top: 50%;
    transform: translateY(-50%);
  }
  .ui-tooltip[data-placement='right'] .ui-tooltip__bubble {
    left: calc(100% + var(--sp-1));
    top: 50%;
    transform: translateY(-50%);
  }
  .ui-tooltip:hover .ui-tooltip__bubble,
  .ui-tooltip:focus-within .ui-tooltip__bubble,
  .ui-tooltip--open .ui-tooltip__bubble {
    opacity: 1;
    visibility: visible;
  }
  @media (prefers-reduced-motion: reduce) {
    .ui-tooltip__bubble {
      transition: none;
    }
  }
</style>
