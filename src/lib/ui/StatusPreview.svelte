<script lang="ts">
  import Badge from './Badge.svelte';

  interface Props {
    /** The exact Microsoft Teams status string; never truncated. */
    status: string;
    state?: string;
    tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent';
    meta?: string;
    /** Caller-supplied label for the preview region. */
    label: string;
  }

  let { status, state, tone = 'accent', meta, label }: Props = $props();
</script>

<section class="ui-status-preview" aria-label={label}>
  <div class="ui-status-preview__head">
    <span class="ui-status-preview__label">{label}</span>
    {#if state}
      <Badge tone={tone} dot>{state}</Badge>
    {/if}
  </div>
  <p class="ui-status-preview__status">{status}</p>
  {#if meta}
    <p class="ui-status-preview__meta">{meta}</p>
  {/if}
</section>

<style>
  .ui-status-preview {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-4);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-surface);
    min-width: 0;
  }
  .ui-status-preview__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
  }
  .ui-status-preview__label {
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  .ui-status-preview__status {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-2xl);
    font-weight: 600;
    line-height: var(--lh-tight);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  /* DESIGN.md §Type: status hero is 24–25px on wide layouts. */
  @media (min-width: 900px) {
    .ui-status-preview__status {
      font-size: 25px;
    }
  }
  .ui-status-preview__meta {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }
</style>
