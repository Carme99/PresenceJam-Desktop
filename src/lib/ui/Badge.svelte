<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';
    dot?: boolean;
    pulse?: boolean;
    children?: Snippet;
  }

  let { tone = 'neutral', dot = false, pulse = false, children }: Props = $props();
</script>

<span class="ui-badge ui-badge--{tone}">
  {#if dot}
    <span class="ui-badge__dot" class:ui-badge__dot--pulse={pulse} aria-hidden="true"></span>
  {/if}
  <span class="ui-badge__label">{@render children?.()}</span>
</span>

<style>
  .ui-badge {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    padding: 2px var(--sp-2);
    border: 1px solid var(--border);
    border-radius: var(--r-pill);
    background: var(--bg-elevated);
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    line-height: var(--lh-tight);
    white-space: nowrap;
  }
  .ui-badge--success {
    background: var(--success-soft);
    border-color: transparent;
    color: var(--success);
  }
  .ui-badge--warning {
    background: var(--warning-soft);
    border-color: transparent;
    color: var(--warning);
  }
  .ui-badge--danger {
    background: var(--danger-soft);
    border-color: transparent;
    color: var(--danger);
  }
  .ui-badge--info {
    background: var(--info-soft);
    border-color: transparent;
    color: var(--info);
  }
  .ui-badge--accent {
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent-text);
  }
  .ui-badge__dot {
    width: 6px;
    height: 6px;
    border-radius: var(--r-pill);
    background: currentColor;
    flex-shrink: 0;
  }
  .ui-badge__dot--pulse {
    animation: ui-badge-pulse 1.5s var(--ease-out) infinite;
  }
  @keyframes ui-badge-pulse {
    0% {
      box-shadow: 0 0 0 0 var(--success-soft);
    }
    70% {
      box-shadow: 0 0 0 6px transparent;
    }
    100% {
      box-shadow: 0 0 0 0 transparent;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ui-badge__dot--pulse {
      animation: none;
    }
  }
</style>
