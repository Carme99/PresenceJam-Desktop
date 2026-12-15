<script lang="ts">
  import Tooltip from '#lib/ui/Tooltip.svelte';

  interface Props {
    content?: string;
    placement?: 'top' | 'bottom' | 'left' | 'right';
    open?: boolean;
  }

  let { content = 'Tip', placement = 'bottom', open = false }: Props = $props();
</script>

<Tooltip {content} {placement} {open}>
  {#snippet children({ describedBy })}
    <button aria-describedby={describedBy}>Go</button>
  {/snippet}
</Tooltip>
