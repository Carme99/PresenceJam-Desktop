<script lang="ts">
  import { setContext, type Snippet } from 'svelte';
  import { FIELD_CONTEXT, type FieldContext } from './field-context';

  interface Props {
    label?: string;
    /** id of the control this label describes; generated when omitted. */
    id?: string;
    hint?: string;
    error?: string;
    required?: boolean;
    optional?: boolean;
    /** Caller-supplied optional marker text (no hard-coded English). */
    optionalLabel?: string;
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
    optionalLabel,
    children,
    class: className = ''
  }: Props = $props();

  const uid = $props.id();
  let controlId = $derived(id ?? `ui-field-${uid}`);
  let hintId = $derived(hint ? `${controlId}-hint` : undefined);
  let errorId = $derived(error ? `${controlId}-error` : undefined);
  let describedBy = $derived([hintId, errorId].filter(Boolean).join(' ') || undefined);
  let showOptional = $derived(optional && !required && Boolean(optionalLabel));

  // Callers (or a child control component reading getFieldContext()) can wire
  // these ids/aria state onto the control rendered in the children snippet.
  const context: FieldContext = {
    get id() {
      return controlId;
    },
    get describedBy() {
      return describedBy;
    },
    get invalid() {
      return Boolean(error);
    },
    get error() {
      return error;
    }
  };
  setContext(FIELD_CONTEXT, context);
</script>

<div class="ui-field {className}" data-invalid={error ? 'true' : undefined}>
  {#if label}
    <label class="ui-field__label" for={controlId}>
      {label}
      {#if required}<span class="ui-field__required" aria-hidden="true">*</span>{/if}
      {#if showOptional}<span class="ui-field__optional">{optionalLabel}</span>{/if}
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
