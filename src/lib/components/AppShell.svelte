<script lang="ts">
  import type { Snippet } from 'svelte';
  import NavRail from '#lib/ui/NavRail.svelte';
  import Badge from '#lib/ui/Badge.svelte';
  import type { IconName } from '#lib/ui';
  import type { View } from '#lib/stores/app';
  import { presence } from '#lib/stores/presence';
  import { t, type TKey } from '#lib/i18n';

  interface ShellNavItem {
    id: View;
    label: string;
    icon: IconName;
  }

  interface Props {
    view: View;
    onnavigate: (target: View) => void;
    children: Snippet;
  }

  let { view, onnavigate, children }: Props = $props();

  let primaryItems = $derived<ShellNavItem[]>([
    { id: 'dashboard', label: t('shell.now'), icon: 'now' },
    { id: 'history', label: t('shell.history'), icon: 'history' },
    { id: 'settings', label: t('shell.settings'), icon: 'settings' }
  ]);

  let footerItems = $derived<ShellNavItem[]>([
    { id: 'logs', label: t('shell.logs'), icon: 'logs' },
    { id: 'diagnostics', label: t('shell.diagnostics'), icon: 'diagnostics' },
    { id: 'about', label: t('shell.about'), icon: 'about' }
  ]);

  let status = $derived(
    $presence.syncing ? 'syncing' : $presence.gated ? 'gated' : $presence.paused ? 'paused' : 'idle'
  );

  const STATUS_KEY: Record<typeof status, TKey> = {
    idle: 'shell.topStatusIdle',
    syncing: 'shell.topStatusSyncing',
    gated: 'shell.topStatusGated',
    paused: 'shell.topStatusPaused'
  };

  let statusTone = $derived<'neutral' | 'accent' | 'warning'>(
    status === 'syncing'
      ? 'accent'
      : status === 'gated' || status === 'paused'
        ? 'warning'
        : 'neutral'
  );

  function handleSelect(id: string): void {
    onnavigate(id as View);
  }
</script>

<div class="shell">
  <div class="shell__rail">
    <NavRail
      label={t('shell.navLabel')}
      items={primaryItems}
      footerItems={footerItems}
      active={view}
      onselect={handleSelect}
    />
  </div>
  <div class="shell__main">
    <header class="shell__top">
      <span class="shell__wordmark">PresenceJam</span>
      <span class="shell__status" data-status={status}>
        <Badge tone={statusTone} dot pulse={status === 'syncing'}>
          <span>{t(STATUS_KEY[status])}</span>
        </Badge>
      </span>
    </header>
    <main class="shell__content">
      {@render children()}
    </main>
  </div>
</div>

<style>
  .shell {
    display: flex;
    align-items: stretch;
    min-height: 100vh;
    background: var(--bg-base);
    color: var(--fg);
  }
  .shell__rail {
    position: sticky;
    top: 0;
    align-self: flex-start;
    height: 100vh;
    flex-shrink: 0;
    display: flex;
  }
  .shell__main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .shell__top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    padding: var(--sp-2) var(--sp-4);
    border-bottom: 1px solid var(--border);
    background: var(--bg-surface);
    flex-shrink: 0;
  }
  .shell__wordmark {
    font-size: var(--fs-md);
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--fg);
    white-space: nowrap;
  }
  .shell__status {
    display: inline-flex;
    align-items: center;
    min-width: 0;
  }
  .shell__content {
    width: 100%;
    max-width: 860px;
    margin: 0 auto;
    min-width: 0;
    flex: 1;
  }
  @media (max-width: 600px) {
    .shell__top {
      padding: var(--sp-2) var(--sp-3);
    }
  }
</style>
