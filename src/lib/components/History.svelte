<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { onMount } from 'svelte';
  import { Badge, Button, Card, EmptyState } from '#lib/ui';
  import { currentView, type View } from '#lib/stores/app';
  import { useListenerTeardown } from '#lib/utils/useAuthListeners';
  import { gateReasonKey } from '#lib/utils/gateReason';
  import type { PresenceHistoryEntry } from '#lib/types';
  import { t, i18n, type TKey } from '#lib/i18n';

  interface Props {
    onnavigate?: (target: View) => void;
  }

  let { onnavigate }: Props = $props();

  const KIND_KEYS: Record<string, TKey> = {
    'presence-updated': 'history.kind.presenceUpdated',
    'presence-gated': 'history.kind.presenceGated',
    'snooze-start': 'history.kind.snoozeStart',
    'snooze-end': 'history.kind.snoozeEnd',
    'preferred-presence-armed': 'history.kind.preferredPresenceArmed',
    'preferred-presence-cleared': 'history.kind.preferredPresenceCleared'
  };

  const KIND_TONES: Record<
    string,
    'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent'
  > = {
    'presence-updated': 'success',
    'presence-gated': 'warning',
    'snooze-start': 'warning',
    'snooze-end': 'warning',
    'preferred-presence-armed': 'info',
    'preferred-presence-cleared': 'info'
  };

  let entries = $state<PresenceHistoryEntry[]>([]);
  let loading = $state(true);
  let loadError = $state('');

  let sortedEntries = $derived.by(() => {
    const indexed = entries.map((entry, index) => ({
      entry,
      index,
      time: Date.parse(entry.at)
    }));
    indexed.sort((a, b) => {
      const aValid = Number.isFinite(a.time);
      const bValid = Number.isFinite(b.time);
      if (aValid && bValid) {
        if (a.time !== b.time) return b.time - a.time;
      } else if (aValid !== bValid) {
        return aValid ? -1 : 1;
      }
      return a.index - b.index;
    });
    return indexed.map((item) => item.entry);
  });

  async function load(showLoading = true): Promise<void> {
    if (showLoading) loading = true;
    loadError = '';
    try {
      const result = await invoke<PresenceHistoryEntry[] | null>('get_presence_history');
      entries = Array.isArray(result) ? result : [];
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  // Backend emits its event before appending the history entry; debounce the
  // reload so it reads after the append lands rather than racing the write.
  const REFRESH_DELAY_MS = 150;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleRefresh(): void {
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void load(false);
    }, REFRESH_DELAY_MS);
  }

  function showsNote(entry: PresenceHistoryEntry): boolean {
    // Known kinds already have a localized label (and a localized reason /
    // posted status where relevant); the backend `note` is English diagnostic
    // text and must not leak into the UI.
    return Boolean(entry.note?.trim()) && !(entry.kind in KIND_KEYS);
  }

  function kindKey(kind: string): TKey {
    return KIND_KEYS[kind] ?? 'history.kind.other';
  }

  function kindTone(kind: string) {
    return KIND_TONES[kind] ?? 'neutral';
  }

  function formatTime(at: string): string {
    const parsed = Date.parse(at);
    if (!Number.isFinite(parsed)) return at;
    return new Date(parsed).toLocaleString(i18n.locale, {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
  }

  function trackLabel(fingerprint: PresenceHistoryEntry['track_fingerprint']): string {
    if (!fingerprint) return '';
    const title = fingerprint.title?.trim() ?? '';
    const artist = fingerprint.artist?.trim() ?? '';
    return [title, artist].filter(Boolean).join(' — ');
  }

  function goNow(): void {
    if (onnavigate) onnavigate('dashboard');
    else currentView.set('dashboard');
  }

  const teardown = useListenerTeardown();
  const HISTORY_EVENTS = [
    'presence-updated',
    'presence-gated',
    'preferred-presence-updated',
    'config-changed',
    'snooze-start',
    'snooze-end'
  ];

  onMount(() => {
    void load();
    for (const event of HISTORY_EVENTS) {
      teardown.add(listen(event, scheduleRefresh));
    }
    return () => {
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      void teardown.dispose();
    };
  });
</script>

<div class="history" id="main-content" tabindex="-1">
  <header class="history__header">
    <h1 data-view-heading tabindex="-1">{t('history.title')}</h1>
    <p class="history__subtitle">{t('history.subtitle')}</p>
  </header>

  {#if loading}
    <p class="history__loading" role="status">{t('history.loading')}</p>
  {:else if loadError && sortedEntries.length === 0}
    <div class="history__error" role="alert">
      <p class="history__error-message">{t('history.error')}</p>
      <details class="history__error-details">
        <summary>{t('history.errorDetails')}</summary>
        <p class="history__error-detail">{loadError}</p>
      </details>
      <Button variant="outline" size="sm" onclick={() => void load()}>
        {t('history.retry')}
      </Button>
    </div>
  {:else if sortedEntries.length === 0}
    <Card padding="sm">
      <EmptyState
        icon="history"
        title={t('history.emptyTitle')}
        description={t('history.emptyBody')}
      >
        <Button variant="outline" size="sm" onclick={goNow}>{t('history.goNow')}</Button>
      </EmptyState>
    </Card>
  {:else}
    {#if loadError}
      <div class="history__refresh-error" role="alert">
        <p class="history__error-message">{t('history.refreshError')}</p>
        <details class="history__error-details">
          <summary>{t('history.errorDetails')}</summary>
          <p class="history__error-detail">{loadError}</p>
        </details>
        <Button variant="outline" size="sm" onclick={() => void load(false)}>
          {t('history.retry')}
        </Button>
      </div>
    {/if}
    <ol class="history__list" aria-label={t('history.title')}>
      {#each sortedEntries as entry, index (entry.at + entry.kind + index)}
        {@const track = trackLabel(entry.track_fingerprint)}
        <li class="history__item">
          <div class="history__head">
            <Badge tone={kindTone(entry.kind)}>
              <span data-kind={entry.kind}>{t(kindKey(entry.kind))}</span>
            </Badge>
            <time class="history__time" datetime={entry.at}>{formatTime(entry.at)}</time>
          </div>
          {#if entry.note && showsNote(entry)}
            <p class="history__note">{entry.note}</p>
          {/if}
          {#if entry.posted_status}
            <p class="history__meta">
              <span class="history__meta-label">{t('history.postedStatus')}</span>
              <span class="history__meta-value">{entry.posted_status}</span>
            </p>
          {/if}
          {#if entry.kind === 'presence-gated' && entry.gate_reason?.trim()}
            <p class="history__meta">
              <span class="history__meta-label">{t('history.gateReason')}</span>
              <span class="history__meta-value">{t(gateReasonKey(entry.gate_reason))}</span>
            </p>
          {/if}
          {#if track}
            <p class="history__meta">
              <span class="history__meta-label">{t('history.track')}</span>
              <span class="history__meta-value">{track}</span>
            </p>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .history {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    padding: var(--sp-5);
  }
  .history__header {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .history__header h1 {
    margin: 0;
    font-size: var(--fs-2xl);
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--fg);
  }
  .history__subtitle {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .history__loading {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .history__error {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-2);
    padding: var(--sp-4);
    border: 1px solid var(--danger);
    border-radius: var(--r-md);
    background: var(--danger-soft);
  }
  .history__refresh-error {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--warning);
    border-radius: var(--r-md);
    background: var(--warning-soft);
  }
  .history__error-message {
    margin: 0;
    color: var(--danger);
    font-size: var(--fs-base);
    font-weight: 600;
  }
  .history__refresh-error .history__error-message {
    color: var(--warning);
  }
  .history__error-details {
    width: 100%;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
  }
  .history__error-details summary {
    cursor: pointer;
    color: var(--fg);
  }
  .history__error-detail {
    margin: var(--sp-1) 0 0;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .history__list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .history__item {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
    padding: var(--sp-3) 0;
    border-bottom: 1px solid var(--border);
  }
  .history__item:last-child {
    border-bottom: none;
  }
  .history__head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
  }
  .history__time {
    margin-left: auto;
    color: var(--fg-subtle);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
  }
  .history__note {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-base);
    overflow-wrap: anywhere;
  }
  .history__meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    margin: 0;
    font-size: var(--fs-sm);
    min-width: 0;
  }
  .history__meta-label {
    color: var(--fg-subtle);
    font-weight: 600;
    white-space: nowrap;
  }
  .history__meta-value {
    color: var(--fg-muted);
    overflow-wrap: anywhere;
    min-width: 0;
  }
  @media (max-width: 600px) {
    .history {
      padding: var(--sp-3);
    }
  }
</style>
