<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from './icon-paths';
  import type { Snippet } from 'svelte';

  interface Props {
    tone?: 'info' | 'success' | 'warning' | 'danger';
    title?: string;
    icon?: IconName;
    dismissible?: boolean;
    /** Caller-supplied accessible name for the dismiss control (required when `dismissible`). */
    dismissLabel?: string;
    onDismiss?: () => void;
    children?: Snippet;
  }

  let {
    tone = 'info',
    title,
    icon,
    dismissible = false,
    dismissLabel,
    onDismiss,
    children
  }: Props = $props();

  let defaultIcon = $derived(
    icon ?? (tone === 'danger' ? 'error' : tone === 'warning' ? 'warning' : tone === 'success' ? 'check' : 'info')
  );
  let role = $derived(tone === 'danger' || tone === 'warning' ? 'alert' : 'status');
</script>

<div class="ui-banner ui-banner--{tone}" {role}>
  <span class="ui-banner__icon" aria-hidden="true">
    <Icon name={defaultIcon} size={16} />
  </span>
  <div class="ui-banner__content">
    {#if title}
      <p class="ui-banner__title">{title}</p>
    {/if}
    {#if children}
      <div class="ui-banner__text">{@render children()}</div>
    {/if}
  </div>
  {#if dismissible}
    <button type="button" class="ui-banner__dismiss" aria-label={dismissLabel} title={dismissLabel} onclick={onDismiss}>
      <Icon name="close" size={14} />
    </button>
  {/if}
</div>

<style>
  .ui-banner {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-3);
    padding: var(--sp-3);
    border: 1px solid var(--border);
    border-left-width: 3px;
    border-radius: var(--r-md);
    background: var(--bg-surface);
    color: var(--fg);
  }
  .ui-banner--info {
    border-left-color: var(--info);
    background: var(--info-soft);
  }
  .ui-banner--success {
    border-left-color: var(--success);
    background: var(--success-soft);
  }
  .ui-banner--warning {
    border-left-color: var(--warning);
    background: var(--warning-soft);
  }
  .ui-banner--danger {
    border-left-color: var(--danger);
    background: var(--danger-soft);
  }
  .ui-banner__icon {
    display: inline-flex;
    margin-top: 1px;
    color: var(--fg-muted);
  }
  .ui-banner--info .ui-banner__icon {
    color: var(--info);
  }
  .ui-banner--success .ui-banner__icon {
    color: var(--success);
  }
  .ui-banner--warning .ui-banner__icon {
    color: var(--warning);
  }
  .ui-banner--danger .ui-banner__icon {
    color: var(--danger);
  }
  .ui-banner__content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
  }
  .ui-banner__title {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-base);
    font-weight: 600;
  }
  .ui-banner__text {
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .ui-banner__dismiss {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--ctl-h-sm);
    height: var(--ctl-h-sm);
    padding: 0;
    border: 0;
    border-radius: var(--r-sm);
    background: transparent;
    color: var(--fg-muted);
    cursor: pointer;
    flex-shrink: 0;
  }
  .ui-banner__dismiss:hover {
    background: var(--bg-elevated);
    color: var(--fg);
  }
</style>
