<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from './icon-paths';

  interface SegmentOption {
    value: string;
    label: string;
    icon?: IconName;
    disabled?: boolean;
  }

  interface Props {
    options: SegmentOption[];
    value?: string;
    /** Accessible group name (visible label or kicker). */
    label: string;
    hideLabel?: boolean;
    name?: string;
    size?: 'sm' | 'md';
    disabled?: boolean;
    onchange?: (value: string) => void;
  }

  let {
    options,
    value = $bindable(''),
    label,
    hideLabel = false,
    name,
    size = 'md',
    disabled = false,
    onchange
  }: Props = $props();

  const uid = $props.id();
  let groupName = $derived(name ?? `ui-segmented-${uid}`);

  function select(next: string) {
    value = next;
    onchange?.(next);
  }
</script>

<div class="ui-segmented" class:ui-segmented--sm={size === 'sm'}>
  <span class="ui-segmented__label" class:ui-segmented__label--hidden={hideLabel} id={`${groupName}-label`}>
    {label}
  </span>
  <div class="ui-segmented__group" role="radiogroup" aria-labelledby={`${groupName}-label`}>
    {#each options as option (option.value)}
      <label
        class="ui-segmented__item"
        class:ui-segmented__item--active={value === option.value}
        class:ui-segmented__item--disabled={disabled || option.disabled}
      >
        <input
          class="ui-segmented__input"
          type="radio"
          name={groupName}
          value={option.value}
          checked={value === option.value}
          disabled={disabled || option.disabled}
          onchange={() => select(option.value)}
        />
        {#if option.icon}
          <Icon name={option.icon} size={14} />
        {/if}
        <span>{option.label}</span>
      </label>
    {/each}
  </div>
</div>

<style>
  .ui-segmented {
    display: inline-flex;
    flex-direction: column;
    gap: var(--sp-1);
  }
  .ui-segmented__label {
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .ui-segmented__label--hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .ui-segmented__group {
    display: inline-flex;
    align-items: stretch;
    border: 1px solid var(--border-input);
    border-radius: var(--r-md);
    background: var(--bg-elevated);
    overflow: hidden;
  }
  .ui-segmented__item {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    min-height: var(--ctl-h);
    padding: 0 var(--sp-3);
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    font-weight: 600;
    cursor: pointer;
    border: 0;
    border-right: 1px solid var(--border);
    white-space: nowrap;
  }
  .ui-segmented__item:last-child {
    border-right: 0;
  }
  .ui-segmented__item:hover:not(.ui-segmented__item--disabled) {
    color: var(--fg);
  }
  .ui-segmented__item--active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .ui-segmented--sm .ui-segmented__item {
    min-height: var(--ctl-h-sm);
  }
  .ui-segmented__item--disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ui-segmented__input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }
  .ui-segmented__item:has(.ui-segmented__input:focus-visible) {
    outline: 2px solid var(--accent-text);
    outline-offset: -2px;
  }
</style>
