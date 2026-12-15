<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from './icon-paths';

  interface TimelineEvent {
    id?: string;
    time?: string;
    title: string;
    detail?: string;
    tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent';
    icon?: IconName;
  }

  interface Props {
    events: TimelineEvent[];
    /** Accessible name for the timeline list. */
    ariaLabel: string;
  }

  let { events, ariaLabel }: Props = $props();
</script>

<ol class="ui-timeline" aria-label={ariaLabel}>
  {#each events as event, index (event.id ?? `${event.time ?? ''}-${index}`)}
    <li class="ui-timeline__item ui-timeline__item--{event.tone ?? 'neutral'}">
      <span class="ui-timeline__marker" aria-hidden="true">
        {#if event.icon}
          <Icon name={event.icon} size={12} />
        {:else}
          <span class="ui-timeline__dot"></span>
        {/if}
      </span>
      <div class="ui-timeline__content">
        <div class="ui-timeline__head">
          {#if event.time}
            <time class="ui-timeline__time">{event.time}</time>
          {/if}
          <span class="ui-timeline__title">{event.title}</span>
        </div>
        {#if event.detail}
          <p class="ui-timeline__detail">{event.detail}</p>
        {/if}
      </div>
    </li>
  {/each}
</ol>

<style>
  .ui-timeline {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .ui-timeline__item {
    display: flex;
    gap: var(--sp-3);
    padding-bottom: var(--sp-4);
    position: relative;
  }
  .ui-timeline__item:last-child {
    padding-bottom: 0;
  }
  .ui-timeline__marker {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-pill);
    background: var(--bg-elevated);
    color: var(--fg-muted);
    flex-shrink: 0;
    z-index: 1;
  }
  .ui-timeline__dot {
    width: 6px;
    height: 6px;
    border-radius: var(--r-pill);
    background: currentColor;
  }
  .ui-timeline__item:not(:last-child)::before {
    content: '';
    position: absolute;
    left: 9px;
    top: 20px;
    bottom: 0;
    width: 1px;
    background: var(--border);
  }
  .ui-timeline__item--success .ui-timeline__marker {
    color: var(--success);
    border-color: var(--success);
  }
  .ui-timeline__item--warning .ui-timeline__marker {
    color: var(--warning);
    border-color: var(--warning);
  }
  .ui-timeline__item--danger .ui-timeline__marker {
    color: var(--danger);
    border-color: var(--danger);
  }
  .ui-timeline__item--accent .ui-timeline__marker {
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .ui-timeline__content {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding-top: 1px;
  }
  .ui-timeline__head {
    display: flex;
    align-items: baseline;
    gap: var(--sp-2);
    min-width: 0;
  }
  .ui-timeline__time {
    color: var(--fg-subtle);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .ui-timeline__title {
    color: var(--fg);
    font-size: var(--fs-base);
    font-weight: 500;
  }
  .ui-timeline__detail {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
</style>
