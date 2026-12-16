<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from './icon-paths';

  interface Props {
    icon: IconName;
    /** Required accessible name; also the default tooltip/title. */
    label: string;
    title?: string;
    variant?: 'ghost' | 'outline' | 'primary' | 'destructive';
    size?: 'sm' | 'md';
    pressed?: boolean;
    disabled?: boolean;
    loading?: boolean;
    type?: 'button' | 'submit' | 'reset';
    onclick?: (event: MouseEvent) => void;
  }

  let {
    icon,
    label,
    title,
    variant = 'ghost',
    size = 'md',
    pressed,
    disabled = false,
    loading = false,
    type = 'button',
    onclick
  }: Props = $props();

  let isDisabled = $derived(disabled || loading);
  let isPressed = $derived(pressed);
</script>

<button
  class="ui-icon-btn ui-icon-btn--{variant} ui-icon-btn--{size}"
  class:ui-icon-btn--pressed={pressed === true}
  {type}
  aria-label={label}
  aria-pressed={isPressed}
  aria-busy={loading ? 'true' : undefined}
  title={title ?? label}
  disabled={isDisabled}
  {onclick}
>
  {#if loading}
    <span class="ui-icon-btn__spinner" aria-hidden="true"></span>
  {:else}
    <Icon name={icon} size={size === 'sm' ? 14 : 16} />
  {/if}
</button>

<style>
  .ui-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--ctl-h);
    height: var(--ctl-h);
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--fg-muted);
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }
  .ui-icon-btn--sm {
    width: var(--ctl-h-sm);
    height: var(--ctl-h-sm);
  }
  .ui-icon-btn--ghost:hover:not(:disabled) {
    background: var(--bg-elevated);
    color: var(--fg);
  }
  .ui-icon-btn--outline {
    border-color: var(--border-input);
  }
  .ui-icon-btn--outline:hover:not(:disabled) {
    background: var(--bg-elevated);
    color: var(--fg);
    border-color: var(--border-input-hover);
  }
  .ui-icon-btn--primary {
    background: var(--accent);
    color: var(--fg-on-accent);
  }
  .ui-icon-btn--primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }
  .ui-icon-btn--destructive {
    color: var(--danger);
    border-color: var(--danger);
  }
  .ui-icon-btn--destructive:hover:not(:disabled) {
    background: var(--danger-soft);
  }
  .ui-icon-btn--pressed {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .ui-icon-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ui-icon-btn__spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: ui-iconbtn-spin 0.8s linear infinite;
  }
  @keyframes ui-iconbtn-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ui-icon-btn__spinner {
      animation: none;
    }
  }
</style>
