<script lang="ts">
  import type { Snippet } from 'svelte';
  import IconButton from './IconButton.svelte';

  interface Props {
    open?: boolean;
    title: string;
    side?: 'right' | 'left' | 'bottom';
    closeLabel?: string;
    onclose?: () => void;
    children?: Snippet;
    footer?: Snippet;
  }

  let {
    open = $bindable(false),
    title,
    side = 'right',
    closeLabel = 'Close',
    onclose,
    children,
    footer
  }: Props = $props();

  const uid = $props.id();
  let titleId = $derived(`ui-sheet-title-${uid}`);
  let panel: HTMLDivElement | undefined = $state();

  function close() {
    open = false;
    onclose?.();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  $effect(() => {
    if (!open) return;
    panel?.focus();
  });
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <div class="ui-sheet" class:ui-sheet--right={side === 'right'} class:ui-sheet--left={side === 'left'} class:ui-sheet--bottom={side === 'bottom'}>
    <div class="ui-sheet__backdrop" aria-hidden="true" onclick={close}></div>
    <div
      class="ui-sheet__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabindex="-1"
      bind:this={panel}
    >
      <header class="ui-sheet__header">
        <h2 class="ui-sheet__title" id={titleId}>{title}</h2>
        <IconButton icon="close" label={closeLabel} size="sm" onclick={close} />
      </header>
      <div class="ui-sheet__body">
        {@render children?.()}
      </div>
      {#if footer}
        <footer class="ui-sheet__footer">
          {@render footer()}
        </footer>
      {/if}
    </div>
  </div>
{/if}

<style>
  .ui-sheet {
    position: fixed;
    inset: 0;
    z-index: var(--z-update-banner);
    display: flex;
  }
  .ui-sheet--right {
    justify-content: flex-end;
  }
  .ui-sheet--left {
    justify-content: flex-start;
  }
  .ui-sheet--bottom {
    align-items: flex-end;
  }
  .ui-sheet__backdrop {
    position: absolute;
    inset: 0;
    background: var(--bg-base);
    opacity: 0.72;
  }
  .ui-sheet__panel {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    background: var(--bg-surface);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-2);
    padding: var(--sp-5);
    max-width: 100%;
    max-height: 100%;
    overflow: auto;
  }
  .ui-sheet--right .ui-sheet__panel,
  .ui-sheet--left .ui-sheet__panel {
    width: min(440px, 92vw);
    height: 100%;
  }
  .ui-sheet--bottom .ui-sheet__panel {
    width: 100%;
    max-height: 80vh;
    border-left: 0;
    border-right: 0;
    border-bottom: 0;
  }
  .ui-sheet__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
  }
  .ui-sheet__title {
    margin: 0;
    font-size: var(--fs-lg);
    font-weight: 600;
  }
  .ui-sheet__body {
    flex: 1;
    min-height: 0;
  }
  .ui-sheet__footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sp-2);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--border);
  }
</style>
