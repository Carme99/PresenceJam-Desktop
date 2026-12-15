<script lang="ts">
  import Icon from './Icon.svelte';

  interface Step {
    label: string;
    description?: string;
    status?: 'done' | 'active' | 'todo' | 'error';
  }

  interface Props {
    steps: Step[];
    /** Index of the active step; used when a step has no explicit status. */
    current?: number;
    /** Accessible name for the ordered step list. */
    label: string;
    orientation?: 'horizontal' | 'vertical';
  }

  let { steps, current = 0, label, orientation = 'vertical' }: Props = $props();

  function statusFor(step: Step, index: number): 'done' | 'active' | 'todo' | 'error' {
    return step.status ?? (index < current ? 'done' : index === current ? 'active' : 'todo');
  }
</script>

<ol class="ui-stepper ui-stepper--{orientation}" aria-label={label}>
  {#each steps as step, index (step.label)}
    {@const status = statusFor(step, index)}
    <li
      class="ui-stepper__step ui-stepper__step--{status}"
      aria-current={status === 'active' ? 'step' : undefined}
    >
      <span class="ui-stepper__marker" aria-hidden="true">
        {#if status === 'done'}
          <Icon name="check" size={12} />
        {:else if status === 'error'}
          <Icon name="error" size={12} />
        {:else}
          {index + 1}
        {/if}
      </span>
      <span class="ui-stepper__text">
        <span class="ui-stepper__label">{step.label}</span>
        {#if step.description}
          <span class="ui-stepper__description">{step.description}</span>
        {/if}
      </span>
    </li>
  {/each}
</ol>

<style>
  .ui-stepper {
    display: flex;
    gap: var(--sp-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .ui-stepper--vertical {
    flex-direction: column;
  }
  .ui-stepper--horizontal {
    flex-direction: row;
    flex-wrap: wrap;
  }
  .ui-stepper__step {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-2);
    min-width: 0;
  }
  .ui-stepper__marker {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-pill);
    background: var(--bg-elevated);
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    flex-shrink: 0;
  }
  .ui-stepper__step--active .ui-stepper__marker {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .ui-stepper__step--done .ui-stepper__marker {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--fg-on-accent);
  }
  .ui-stepper__step--error .ui-stepper__marker {
    border-color: var(--danger);
    background: var(--danger-soft);
    color: var(--danger);
  }
  .ui-stepper__text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .ui-stepper__label {
    color: var(--fg);
    font-size: var(--fs-base);
    font-weight: 600;
  }
  .ui-stepper__step--todo .ui-stepper__label {
    color: var(--fg-muted);
  }
  .ui-stepper__description {
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
  }
</style>
