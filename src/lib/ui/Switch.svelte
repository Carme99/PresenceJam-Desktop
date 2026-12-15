<script lang="ts">
  interface Props {
    checked?: boolean;
    label?: string;
    /** Fallback accessible name when there is no visible label. */
    ariaLabel?: string;
    description?: string;
    disabled?: boolean;
    id?: string;
    onchange?: (checked: boolean) => void;
  }

  let {
    checked = $bindable(false),
    label,
    ariaLabel,
    description,
    disabled = false,
    id,
    onchange
  }: Props = $props();

  const uid = $props.id();
  let inputId = $derived(id ?? `ui-switch-${uid}`);
  let descriptionId = $derived(description ? `${inputId}-description` : undefined);

  function handleChange(event: Event) {
    const target = event.currentTarget as HTMLInputElement;
    checked = target.checked;
    onchange?.(checked);
  }
</script>

<div class="ui-switch" class:ui-switch--disabled={disabled}>
  <input
    class="ui-switch__input"
    type="checkbox"
    role="switch"
    id={inputId}
    checked={checked}
    {disabled}
    aria-checked={checked}
    aria-label={label ? undefined : ariaLabel}
    aria-describedby={descriptionId}
    onchange={handleChange}
  />
  <label class="ui-switch__control" for={inputId}>
    <span class="ui-switch__track" aria-hidden="true">
      <span class="ui-switch__thumb"></span>
    </span>
    {#if label}
      <span class="ui-switch__label">{label}</span>
    {/if}
  </label>
  {#if description}
    <p class="ui-switch__description" id={descriptionId}>{description}</p>
  {/if}
</div>

<style>
  .ui-switch {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
  }
  .ui-switch__input {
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
  .ui-switch__control {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    min-height: var(--ctl-h-sm);
    cursor: pointer;
    color: var(--fg);
    font-size: var(--fs-base);
  }
  .ui-switch__track {
    position: relative;
    display: inline-flex;
    align-items: center;
    width: 34px;
    height: 20px;
    padding: 2px;
    border-radius: var(--r-pill);
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    transition: background-color var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out);
  }
  .ui-switch__thumb {
    width: 14px;
    height: 14px;
    border-radius: var(--r-pill);
    background: var(--fg-muted);
    transition: transform var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out);
  }
  .ui-switch__input:checked + .ui-switch__control .ui-switch__track {
    background: var(--accent);
    border-color: var(--accent);
  }
  .ui-switch__input:checked + .ui-switch__control .ui-switch__thumb {
    transform: translateX(14px);
    background: var(--fg-on-accent);
  }
  .ui-switch__input:focus-visible + .ui-switch__control .ui-switch__track {
    outline: 2px solid var(--accent-text);
    outline-offset: 2px;
  }
  .ui-switch--disabled .ui-switch__control,
  .ui-switch__input:disabled + .ui-switch__control {
    cursor: not-allowed;
    opacity: 0.45;
  }
  .ui-switch__description {
    flex-basis: 100%;
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-sm);
  }
</style>
