<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from './icon-paths';
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    description?: string;
    icon?: IconName;
    small?: boolean;
    children?: Snippet;
  }

  let { title, description, icon, small = false, children }: Props = $props();
</script>

<div class="ui-empty" class:ui-empty--small={small}>
  {#if icon}
    <span class="ui-empty__icon" aria-hidden="true">
      <Icon name={icon} size={small ? 18 : 24} />
    </span>
  {/if}
  <p class="ui-empty__title">{title}</p>
  {#if description}
    <p class="ui-empty__description">{description}</p>
  {/if}
  {#if children}
    <div class="ui-empty__action">{@render children()}</div>
  {/if}
</div>

<style>
  .ui-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sp-2);
    min-height: 180px;
    padding: var(--sp-5);
    text-align: center;
  }
  .ui-empty--small {
    min-height: 60px;
    padding: var(--sp-2);
  }
  .ui-empty__icon {
    display: inline-flex;
    color: var(--fg-subtle);
  }
  .ui-empty__title {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .ui-empty__description {
    margin: 0;
    max-width: 42ch;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .ui-empty__action {
    margin-top: var(--sp-2);
  }
</style>
