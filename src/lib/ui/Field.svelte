<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    label?: string;
    /** id of the control this label describes; generated when omitted. */
    id?: string;
    hint?: string;
    error?: string;
    required?: boolean;
    optional?: boolean;
    children?: Snippet;
    class?: string;
  }

  let {
    label,
    id,
    hint,
    error,
    required = false,
    optional = false,
    children,
    class: className = ''
  }: Props = $props();

  const uid = $props.id();
  let controlId = $derived(id ?? `ui-field-${uid}`);
  let hintId = $derived(hint ? `${controlId}-hint` : undefined);
  let errorId = $derived(error ? `${controlId}-error` : undefined);
</script>

<div class="ui-field {className}" data-invalid={error ? 'true' : undefined}>
  {#if label}
    <label class="ui-field__label" for={controlId}>
      {label}
      {#if required}<span class="ui-field__required" aria-hidden="true">*</span>{/if}
      {#if optional}<span class="ui-field__optional">(optional)</span>{/if}
    </label>
  {/if}
  <div class="ui-field__control">
    {@render children?.()}
  </div>
  {#if hint}
    <p class="ui-field__hint" id={hintId}>{hint}</p>
  {/if}
  {#if error}
    <p class="ui-field__error" id={errorId} role="alert">{error}</p>
  {/if}
</div>

<style>
  .ui-field {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .ui-field__label {
    display: inline-flex;
    align-items: baseline;
    gap: var(--sp-1);
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 600;
  }
  .ui-field__required {
    color: var(--danger);
  }
  .ui-field__optional {
    color: var(--fg-subtle);
    font-weight: 400;
    font-size: var(--fs-xs);
  }
  .ui-field__control {
    min-width: 0;
  }
  .ui-field__hint {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    line-height: var(--lh-normal);
  }
  .ui-field__error {
    margin: 0;
    color: var(--danger);
    font-size: var(--fs-xs);
  }
</style>
