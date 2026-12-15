<script lang="ts">
  import type { Snippet } from 'svelte';
  import IconButton from './IconButton.svelte';
  import Switch from './Switch.svelte';

  type BaseProps = {
    title: string;
    description?: string;
    enabled?: boolean;
    toggleLabel?: string;
    disabledReason?: string;
    onToggle?: (enabled: boolean) => void;
    onedit?: () => void;
    ondelete?: () => void;
    children?: Snippet;
  };
  type Props = BaseProps &
    (
      | { editable: true; editLabel: string }
      | { editable?: false; editLabel?: string }
    ) &
    (
      | { deletable: true; deleteLabel: string }
      | { deletable?: false; deleteLabel?: string }
    );

  let {
    title,
    description,
    enabled = $bindable(true),
    toggleLabel,
    disabledReason,
    editable = false,
    deletable = false,
    editLabel,
    deleteLabel,
    onToggle,
    onedit,
    ondelete,
    children
  }: Props = $props();

  let hasToggle = $derived(onToggle !== undefined || toggleLabel !== undefined || disabledReason !== undefined);
  let toggleDisabled = $derived(disabledReason !== undefined && disabledReason !== '');

  function handleToggle(next: boolean) {
    if (toggleDisabled) return;
    enabled = next;
    onToggle?.(next);
  }
</script>

<article class="ui-rulecard" class:ui-rulecard--disabled={toggleDisabled}>
  <header class="ui-rulecard__header">
    <div class="ui-rulecard__heading">
      <h3 class="ui-rulecard__title">{title}</h3>
      {#if description}
        <p class="ui-rulecard__description">{description}</p>
      {/if}
    </div>
    <div class="ui-rulecard__header-actions">
      {#if hasToggle}
        <Switch
          checked={enabled}
          label={toggleLabel}
          ariaLabel={toggleLabel ?? title}
          disabled={toggleDisabled}
          onchange={handleToggle}
        />
      {/if}
      {#if editable}
        <IconButton icon="edit" label={editLabel ?? title} size="sm" onclick={onedit} />
      {/if}
      {#if deletable}
        <IconButton icon="trash" label={deleteLabel ?? title} size="sm" variant="destructive" onclick={ondelete} />
      {/if}
    </div>
  </header>
  {#if disabledReason}
    <p class="ui-rulecard__reason">{disabledReason}</p>
  {/if}
  {#if children}
    <div class="ui-rulecard__body">{@render children()}</div>
  {/if}
</article>

<style>
  .ui-rulecard {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-4);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-surface);
  }
  .ui-rulecard--disabled {
    background: var(--bg-elevated);
  }
  .ui-rulecard__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
  }
  .ui-rulecard__heading {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .ui-rulecard__title {
    margin: 0;
    font-size: var(--fs-base);
    font-weight: 600;
    letter-spacing: 0;
    color: var(--fg);
  }
  .ui-rulecard__description {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .ui-rulecard__header-actions {
    display: flex;
    align-items: center;
    gap: var(--sp-1);
    flex-shrink: 0;
  }
  .ui-rulecard__reason {
    margin: 0;
    padding: var(--sp-2) var(--sp-3);
    border-radius: var(--r-md);
    background: var(--warning-soft);
    color: var(--warning);
    font-size: var(--fs-xs);
  }
  .ui-rulecard__body {
    min-width: 0;
    padding-top: var(--sp-2);
    border-top: 1px solid var(--border);
  }
</style>
