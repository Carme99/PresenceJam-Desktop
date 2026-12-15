<script lang="ts">
  import type { Snippet } from 'svelte';
  import NavRail from '#lib/ui/NavRail.svelte';
  import Badge from '#lib/ui/Badge.svelte';
  import IconButton from '#lib/ui/IconButton.svelte';
  import type { IconName } from '#lib/ui';
  import type { View } from '#lib/stores/app';
  import { presence } from '#lib/stores/presence';
  import { configStore } from '#lib/stores/config';
  import { appliedTheme, toggleTheme } from '#lib/stores/theme';
  import { gateReasonKey } from '#lib/utils/gateReason';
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
    // V6-12: Stats is its own destination; the Wrapped recap lives inside it.
    { id: 'stats', label: t('shell.stats'), icon: 'stats' },
    { id: 'settings', label: t('shell.settings'), icon: 'settings' }
  ]);

  let footerItems = $derived<ShellNavItem[]>([
    { id: 'logs', label: t('shell.logs'), icon: 'logs' },
    { id: 'diagnostics', label: t('shell.diagnostics'), icon: 'diagnostics' },
    { id: 'about', label: t('shell.about'), icon: 'about' }
  ]);

  let now = $state(Date.now());

  $effect(() => {
    const until = $configStore.snooze_until;
    const parsed = until ? Date.parse(until) : NaN;
    if (!Number.isFinite(parsed) || parsed <= Date.now()) return;
    now = Date.now();
    const id = setInterval(() => {
      now = Date.now();
      if (Date.now() >= parsed) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  });

  let snoozed = $derived.by(() => {
    const until = $configStore.snooze_until;
    if (!until) return false;
    const parsed = Date.parse(until);
    return Number.isFinite(parsed) && parsed > now;
  });

  // Gated/paused/snoozed are explicit "not advertising" states and must not be
  // masked by the background poller still running (syncing).
  let status = $derived(
    $presence.gated
      ? 'gated'
      : $presence.paused
        ? 'paused'
        : snoozed
          ? 'snoozed'
          : $presence.syncing
            ? 'syncing'
            : 'idle'
  );

  const STATUS_KEY: Record<typeof status, TKey> = {
    idle: 'shell.topStatusIdle',
    syncing: 'shell.topStatusSyncing',
    gated: 'shell.topStatusGated',
    paused: 'shell.topStatusPaused',
    snoozed: 'shell.topStatusSnoozed'
  };

  let statusTone = $derived<'neutral' | 'accent' | 'warning'>(
    status === 'syncing'
      ? 'accent'
      : status === 'gated' || status === 'paused' || status === 'snoozed'
        ? 'warning'
        : 'neutral'
  );

  let statusTitle = $derived(
    status === 'gated' && $presence.gatedReason
      ? t(gateReasonKey($presence.gatedReason))
      : undefined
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
      <div class="shell__actions">
        <span
          class="shell__status"
          data-status={status}
          role="status"
          aria-live="polite"
          title={statusTitle}
        >
          <Badge tone={statusTone} dot pulse={status === 'syncing'}>
            <span>{t(STATUS_KEY[status])}</span>
          </Badge>
        </span>
        <IconButton
          icon={$appliedTheme === 'dark' ? 'sun' : 'moon'}
          label={t('common.themeToggle')}
          onclick={toggleTheme}
        />
      </div>
    </header>
    <div class="shell__content">
      {@render children()}
    </div>
  </div>
</div>

<style>
  .shell {
    display: flex;
    align-items: stretch;
    height: 100vh;
    min-height: 0;
    overflow: hidden;
    background: var(--bg-base);
    color: var(--fg);
  }
  .shell__rail {
    flex-shrink: 0;
    display: flex;
    height: 100%;
    min-height: 0;
  }
  .shell__main {
    flex: 1;
    min-width: 0;
    min-height: 0;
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
  .shell__actions {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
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
    min-height: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  @media (max-width: 600px) {
    .shell__top {
      padding: var(--sp-2) var(--sp-3);
    }
  }
</style>
