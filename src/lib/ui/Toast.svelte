<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import type { IconName } from './icon-paths';

  interface Props {
    open?: boolean;
    message?: string;
    tone?: 'info' | 'success' | 'warning' | 'danger';
    dismissible?: boolean;
    /** Caller-supplied accessible name for the dismiss control (required when `dismissible`). */
    dismissLabel?: string;
    actionLabel?: string;
    onDismiss?: () => void;
    onAction?: () => void;
    children?: Snippet;
  }

  let {
    open = true,
    message,
    tone = 'info',
    dismissible = false,
    dismissLabel,
    actionLabel,
    onDismiss,
    onAction,
    children
  }: Props = $props();

  let iconName: IconName = $derived(tone === 'success' ? 'check' : tone === 'danger' ? 'error' : tone === 'warning' ? 'warning' : 'info');
</script>

{#if open}
  <div class="ui-toast ui-toast--{tone}" role={tone === 'danger' ? 'alert' : 'status'} aria-live={tone === 'danger' ? 'assertive' : 'polite'}>
    <span class="ui-toast__icon" aria-hidden="true">
      <Icon name={iconName} size={16} />
    </span>
    <div class="ui-toast__content">
      {#if message}
        <p class="ui-toast__message">{message}</p>
      {/if}
      {#if children}
        <div class="ui-toast__extra">{@render children()}</div>
      {/if}
    </div>
    {#if actionLabel && onAction}
      <button type="button" class="ui-toast__action" onclick={onAction}>{actionLabel}</button>
    {/if}
    {#if dismissible}
      <button type="button" class="ui-toast__dismiss" aria-label={dismissLabel} title={dismissLabel} onclick={onDismiss}>
        <Icon name="close" size={14} />
      </button>
    {/if}
  </div>
{/if}

<style>
  .ui-toast {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-md);
    background: var(--bg-elevated);
    color: var(--fg);
    box-shadow: var(--shadow-2);
    max-width: 420px;
  }
  .ui-toast--success .ui-toast__icon {
    color: var(--success);
  }
  .ui-toast--warning .ui-toast__icon {
    color: var(--warning);
  }
  .ui-toast--danger .ui-toast__icon {
    color: var(--danger);
  }
  .ui-toast--info .ui-toast__icon {
    color: var(--info);
  }
  .ui-toast__icon {
    display: inline-flex;
    margin-top: 1px;
    flex-shrink: 0;
  }
  .ui-toast__content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
  }
  .ui-toast__message {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-base);
    line-height: var(--lh-normal);
  }
  .ui-toast__extra {
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .ui-toast__action {
    align-self: center;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--accent-text);
    font-size: var(--fs-sm);
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 3px;
    flex-shrink: 0;
  }
  .ui-toast__dismiss {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--ctl-h);
    height: var(--ctl-h);
    min-width: var(--ctl-h-sm);
    min-height: var(--ctl-h-sm);
    padding: 0;
    border: 0;
    border-radius: var(--r-sm);
    background: transparent;
    color: var(--fg-muted);
    cursor: pointer;
    flex-shrink: 0;
  }
  .ui-toast__dismiss:hover {
    background: var(--bg-surface);
    color: var(--fg);
  }
</style>
