<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import type { IconName } from './icon-paths';

  interface Props
    extends Omit<HTMLButtonAttributes, 'type' | 'disabled' | 'onclick' | 'title' | 'children'> {
    variant?: 'primary' | 'outline' | 'ghost' | 'destructive';
    size?: 'sm' | 'md';
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    loading?: boolean;
    fullWidth?: boolean;
    icon?: IconName;
    ariaLabel?: string;
    /** Kebab-case accessible name accepted through the HTML rest props; `ariaLabel` wins when both are given. */
    'aria-label'?: string;
    title?: string;
    onclick?: (event: MouseEvent) => void;
    children?: Snippet;
  }

  let {
    variant = 'primary',
    size = 'md',
    type = 'button',
    disabled = false,
    loading = false,
    fullWidth = false,
    icon,
    ariaLabel,
    'aria-label': ariaLabelAttr,
    title,
    onclick,
    children,
    class: className = '',
    ...rest
  }: Props = $props();

  let isDisabled = $derived(disabled || loading);
</script>

<button
  class="ui-btn ui-btn--{variant} ui-btn--{size} {className}"
  class:ui-btn--full={fullWidth}
  class:ui-btn--loading={loading}
  {...rest}
  {type}
  disabled={isDisabled}
  aria-busy={loading ? 'true' : undefined}
  aria-label={ariaLabel ?? ariaLabelAttr}
  {title}
  {onclick}
>
  {#if loading}
    <span class="ui-btn__spinner" aria-hidden="true"></span>
  {:else if icon}
    <Icon name={icon} size={size === 'sm' ? 14 : 16} />
  {/if}
  {#if children}
    <span class="ui-btn__label">{@render children()}</span>
  {/if}
</button>

<style>
  .ui-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--sp-2);
    min-height: var(--ctl-h);
    padding: 0 var(--sp-4);
    border: 1px solid transparent;
    border-radius: var(--r-md);
    font-family: var(--font-sans);
    font-size: var(--fs-base);
    font-weight: 600;
    line-height: var(--lh-tight);
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }
  .ui-btn--sm {
    min-height: var(--ctl-h-sm);
    padding: 0 var(--sp-3);
    font-size: var(--fs-sm);
  }
  .ui-btn--full {
    width: 100%;
  }
  .ui-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ui-btn--primary {
    background: var(--accent);
    color: var(--fg-on-accent);
  }
  .ui-btn--primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }
  .ui-btn--primary:active:not(:disabled) {
    background: var(--accent-press);
  }
  .ui-btn--outline {
    background: transparent;
    color: var(--fg);
    border-color: var(--border-input);
  }
  .ui-btn--outline:hover:not(:disabled) {
    background: var(--bg-elevated);
    border-color: var(--border-input-hover);
  }
  .ui-btn--outline:active:not(:disabled) {
    background: var(--bg-surface);
  }
  .ui-btn--ghost {
    background: transparent;
    color: var(--fg-muted);
    border-color: transparent;
  }
  .ui-btn--ghost:hover:not(:disabled) {
    background: var(--bg-elevated);
    color: var(--fg);
  }
  .ui-btn--ghost:active:not(:disabled) {
    background: var(--bg-surface);
  }
  .ui-btn--destructive {
    background: transparent;
    color: var(--danger);
    border-color: var(--danger);
  }
  .ui-btn--destructive:hover:not(:disabled) {
    background: var(--danger-soft);
  }
  .ui-btn--destructive:active:not(:disabled) {
    background: var(--danger-soft);
    color: var(--danger);
  }
  .ui-btn__label {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
  }
  .ui-btn__spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: ui-btn-spin 0.8s linear infinite;
  }
  @keyframes ui-btn-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ui-btn {
      transition: none;
    }
    .ui-btn__spinner {
      animation: none;
    }
  }
</style>
