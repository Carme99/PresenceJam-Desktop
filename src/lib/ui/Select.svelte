<script lang="ts">
  interface SelectOption {
    value: string;
    label: string;
    disabled?: boolean;
  }

  interface Props {
    options: SelectOption[];
    value?: string;
    label?: string;
    ariaLabel?: string;
    id?: string;
    name?: string;
    placeholder?: string;
    hint?: string;
    error?: string;
    required?: boolean;
    disabled?: boolean;
    onchange?: (value: string) => void;
  }

  let {
    options,
    value = $bindable(''),
    label,
    ariaLabel,
    id,
    name,
    placeholder,
    hint,
    error,
    required = false,
    disabled = false,
    onchange
  }: Props = $props();

  const uid = $props.id();
  let controlId = $derived(id ?? `ui-select-${uid}`);
  let hintId = $derived(hint ? `${controlId}-hint` : undefined);
  let errorId = $derived(error ? `${controlId}-error` : undefined);
  let describedBy = $derived([hintId, errorId].filter(Boolean).join(' ') || undefined);

  function handleChange(event: Event) {
    const target = event.currentTarget as HTMLSelectElement;
    value = target.value;
    onchange?.(value);
  }
</script>

<div class="ui-select" data-invalid={error ? 'true' : undefined}>
  {#if label}
    <label class="ui-select__label" for={controlId}>{label}</label>
  {/if}
  <select
    class="ui-select__control"
    id={controlId}
    {name}
    {disabled}
    required={required}
    aria-label={label ? undefined : ariaLabel}
    aria-invalid={error ? 'true' : undefined}
    aria-describedby={describedBy}
    value={value}
    onchange={handleChange}
  >
    {#if placeholder}
      <option value="" disabled>{placeholder}</option>
    {/if}
    {#each options as option (option.value)}
      <option value={option.value} disabled={option.disabled}>{option.label}</option>
    {/each}
  </select>
  {#if hint}
    <p class="ui-select__hint" id={hintId}>{hint}</p>
  {/if}
  {#if error}
    <p class="ui-select__error" id={errorId} role="alert">{error}</p>
  {/if}
</div>

<style>
  .ui-select {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
    max-width: 520px;
  }
  .ui-select__label {
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 600;
  }
  .ui-select__control {
    min-height: var(--ctl-h);
    padding: 0 var(--sp-3);
    border: 1px solid var(--border-input);
    border-radius: var(--r-md);
    background: var(--bg-elevated);
    color: var(--fg);
    font-family: var(--font-sans);
    font-size: var(--fs-base);
  }
  .ui-select__control:hover:not(:disabled) {
    border-color: var(--border-strong);
  }
  .ui-select__control:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ui-select__hint {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
  }
  .ui-select__error {
    margin: 0;
    color: var(--danger);
    font-size: var(--fs-xs);
  }
</style>
