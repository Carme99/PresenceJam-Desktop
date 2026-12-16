<script lang="ts">
  import type { Snippet } from 'svelte';
  import IconButton from './IconButton.svelte';

  interface Props {
    open?: boolean;
    title: string;
    side?: 'right' | 'left' | 'bottom';
    /** Caller-supplied accessible name for the close control (no English default). */
    closeLabel: string;
    onclose?: () => void;
    children?: Snippet;
    footer?: Snippet;
  }

  let {
    open = $bindable(false),
    title,
    side = 'right',
    closeLabel,
    onclose,
    children,
    footer
  }: Props = $props();

  const uid = $props.id();
  let titleId = $derived(`ui-sheet-title-${uid}`);
  let panel: HTMLDivElement | undefined = $state();
  let root: HTMLDivElement | undefined = $state();

  let restoreTarget: HTMLElement | null = null;
  let previousOverflow = '';
  let scrollLocked = false;

  function close() {
    open = false;
    onclose?.();
  }

  function focusableElements(): HTMLElement[] {
    if (!panel) return [];
    return [
      ...panel.querySelectorAll<HTMLElement>(
        'a[href], button, textarea, input, select, [tabindex], [contenteditable="true"]'
      )
    ].filter((el) => {
      if (el.hasAttribute('disabled')) return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
      if (el.closest('[inert]')) return false;
      if (el.hasAttribute('hidden')) return false;
      if (el.tabIndex < 0) return false;
      return true;
    });
  }

  function handleKeydown(event: KeyboardEvent) {
    if (!open) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;

    const focusable = focusableElements();
    if (focusable.length === 0) {
      event.preventDefault();
      panel?.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const inside =
      active instanceof Node && active !== panel && panel !== undefined && panel.contains(active);

    if (!inside) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // Modal lifecycle: remember focus, lock body scroll, keep the rest of the
  // document inert, and restore all three on close. The background is inerted
  // by walking up from the overlay and marking each sibling along the ancestor
  // chain, so a screen reader's virtual cursor cannot wander behind the sheet.
  $effect(() => {
    if (!open) return;
    restoreTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    scrollLocked = true;

    const inerted: Element[] = [];
    let node: Element | null = root ?? null;
    while (node && node !== document.body) {
      const parent: Element | null = node.parentElement;
      if (!parent) break;
      const siblings: Element[] = Array.from(parent.children);
      for (const sibling of siblings) {
        if (sibling === node || sibling.hasAttribute('inert')) continue;
        if (sibling.tagName === 'SCRIPT' || sibling.tagName === 'STYLE') continue;
        sibling.setAttribute('inert', '');
        inerted.push(sibling);
      }
      node = parent;
    }

    return () => {
      if (scrollLocked) {
        document.body.style.overflow = previousOverflow;
        scrollLocked = false;
      }
      for (const el of inerted) el.removeAttribute('inert');
      const target = restoreTarget;
      restoreTarget = null;
      if (target && typeof target.focus === 'function') target.focus();
    };
  });

  $effect(() => {
    if (!open) return;
    panel?.focus();
  });
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <div
    bind:this={root}
    class="ui-sheet"
    class:ui-sheet--right={side === 'right'}
    class:ui-sheet--left={side === 'left'}
    class:ui-sheet--bottom={side === 'bottom'}
  >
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
    z-index: var(--z-sheet);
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
