<script lang="ts">
  import { ICON_PATHS, type IconName } from './icon-paths';

  interface Props {
    /** Glyph name from the single monoline icon family. */
    name: IconName;
    /** Rendered square size in px (DESIGN.md default: 16). */
    size?: number;
    /** Stroke width in the 24×24 viewBox (DESIGN.md default: 1.5). */
    strokeWidth?: number;
    /** Accessible label. When omitted the icon is decorative (aria-hidden). */
    label?: string;
    class?: string;
  }

  let { name, size = 16, strokeWidth = 1.5, label, class: className = '' }: Props = $props();

  let paths = $derived(ICON_PATHS[name]);
</script>

<svg
  class="ui-icon {className}"
  xmlns="http://www.w3.org/2000/svg"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={strokeWidth}
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
  focusable="false"
>
  {#each paths as d}
    <path d={d} />
  {/each}
</svg>

<style>
  .ui-icon {
    display: inline-block;
    flex-shrink: 0;
    vertical-align: middle;
  }
</style>
