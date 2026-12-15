<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from './icon-paths';
  import type { Snippet } from 'svelte';

  interface NavItem {
    id: string;
    label: string;
    icon: IconName;
    badge?: string;
    disabled?: boolean;
  }

  interface Props {
    items: NavItem[];
    active: string;
    footerItems?: NavItem[];
    /** Accessible name for the navigation landmark. */
    label: string;
    onselect?: (id: string) => void;
    footer?: Snippet;
  }

  let { items, active, footerItems = [], label, onselect, footer }: Props = $props();
</script>

<nav class="ui-navrail" aria-label={label}>
  <ul class="ui-navrail__list">
    {#each items as item (item.id)}
      <li class="ui-navrail__item">
        <button
          type="button"
          class="ui-navrail__button"
          class:ui-navrail__button--active={active === item.id}
          aria-current={active === item.id ? 'page' : undefined}
          aria-label={item.badge ? `${item.label} (${item.badge})` : item.label}
          title={item.label}
          disabled={item.disabled}
          onclick={() => onselect?.(item.id)}
        >
          <Icon name={item.icon} size={18} />
          <span class="ui-navrail__label">{item.label}</span>
          {#if item.badge}
            <span class="ui-navrail__badge">{item.badge}</span>
          {/if}
        </button>
      </li>
    {/each}
  </ul>
  {#if footerItems.length > 0 || footer}
    <div class="ui-navrail__footer">
      {#if footerItems.length > 0}
        <ul class="ui-navrail__list">
          {#each footerItems as item (item.id)}
            <li class="ui-navrail__item">
              <button
                type="button"
                class="ui-navrail__button"
                class:ui-navrail__button--active={active === item.id}
                aria-current={active === item.id ? 'page' : undefined}
                aria-label={item.badge ? `${item.label} (${item.badge})` : item.label}
                title={item.label}
                disabled={item.disabled}
                onclick={() => onselect?.(item.id)}
              >
                <Icon name={item.icon} size={18} />
                <span class="ui-navrail__label">{item.label}</span>
                {#if item.badge}
                  <span class="ui-navrail__badge">{item.badge}</span>
                {/if}
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      {#if footer}
        {@render footer()}
      {/if}
    </div>
  {/if}
</nav>

<style>
  .ui-navrail {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    width: 68px;
    min-height: 100%;
    padding: var(--sp-3) var(--sp-1);
    border-right: 1px solid var(--border);
    background: var(--bg-surface);
  }
  .ui-navrail__list {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .ui-navrail__item {
    min-width: 0;
  }
  .ui-navrail__button {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sp-1);
    width: 100%;
    min-height: var(--ctl-h);
    padding: var(--sp-2) 2px;
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--fg-muted);
    font-size: 9px;
    font-weight: 600;
    line-height: 1.1;
    cursor: pointer;
  }
  .ui-navrail__button:hover:not(:disabled) {
    background: var(--bg-elevated);
    color: var(--fg);
  }
  .ui-navrail__button--active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .ui-navrail__button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ui-navrail__label {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ui-navrail__badge {
    position: absolute;
    top: 2px;
    right: 6px;
    min-width: 14px;
    padding: 0 3px;
    border-radius: var(--r-pill);
    background: var(--accent);
    color: var(--fg-on-accent);
    font-size: 9px;
    line-height: 14px;
    text-align: center;
  }
  .ui-navrail__footer {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  @media (max-width: 680px) {
    .ui-navrail {
      width: 48px;
    }
    .ui-navrail__label {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
    }
  }
</style>
