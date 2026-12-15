<script lang="ts">
  interface Props {
    label: string;
    value: string | number;
    detail?: string;
    trend?: 'up' | 'down' | 'flat';
    tone?: 'neutral' | 'good' | 'bad';
  }

  let { label, value, detail, trend, tone = 'neutral' }: Props = $props();
</script>

<div class="ui-stat ui-stat--{tone}">
  <span class="ui-stat__label">{label}</span>
  <span class="ui-stat__value">{value}</span>
  {#if detail || trend}
    <span class="ui-stat__detail">
      {#if trend}
        <span class="ui-stat__trend ui-stat__trend--{trend}" aria-hidden="true">
          {trend === 'up' ? '↑' : trend === 'down' ? '↓' : '→'}
        </span>
      {/if}
      {detail}
    </span>
  {/if}
</div>

<style>
  .ui-stat {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .ui-stat__label {
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .ui-stat__value {
    color: var(--fg);
    font-size: var(--fs-2xl);
    font-weight: 600;
    line-height: var(--lh-tight);
    font-variant-numeric: tabular-nums;
  }
  .ui-stat--good .ui-stat__value {
    color: var(--success);
  }
  .ui-stat--bad .ui-stat__value {
    color: var(--danger);
  }
  .ui-stat__detail {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
  }
  .ui-stat__trend {
    font-family: var(--font-mono);
  }
  .ui-stat__trend--up {
    color: var(--success);
  }
  .ui-stat__trend--down {
    color: var(--danger);
  }
</style>
