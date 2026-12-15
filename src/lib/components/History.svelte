<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount } from 'svelte';
  import { Badge, Button, Card, EmptyState } from '#lib/ui';
  import { t, i18n, type TKey } from '#lib/i18n';

  interface TrackFingerprint {
    title: string;
    artist: string;
  }

  interface HistoryEntry {
    at: string;
    kind: string;
    note: string;
    track_fingerprint?: TrackFingerprint | null;
    posted_status?: string | null;
    gate_reason?: string | null;
  }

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

  let entries = $state<HistoryEntry[]>([]);
  let loading = $state(true);
  let loadError = $state('');

  let sortedEntries = $derived.by(() =>
    [...entries].sort((a, b) => {
      const ta = Date.parse(a.at);
      const tb = Date.parse(b.at);
      if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 0;
      return tb - ta;
    })
  );

  async function load(): Promise<void> {
    loading = true;
    loadError = '';
    try {
      const result = await invoke<HistoryEntry[] | null>('get_presence_history');
      entries = Array.isArray(result) ? result : [];
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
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

  onMount(() => {
    void load();
  });
</script>

<div class="history">
  <header class="history__header">
    <h1 data-view-heading tabindex="-1">{t('history.title')}</h1>
    <p class="history__subtitle">{t('history.subtitle')}</p>
  </header>

  {#if loading}
    <p class="history__loading" role="status">{t('history.loading')}</p>
  {:else if loadError}
    <div class="history__error" role="alert">
      <p class="history__error-message">{t('history.error')}</p>
      <p class="history__error-detail">{loadError}</p>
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
      />
    </Card>
  {:else}
    <ol class="history__list" aria-label={t('history.title')}>
      {#each sortedEntries as entry, index (entry.at + entry.kind + index)}
        <li class="history__item">
          <div class="history__head">
            <Badge tone={kindTone(entry.kind)}>
              <span data-kind={entry.kind}>{t(kindKey(entry.kind))}</span>
            </Badge>
            <time class="history__time" datetime={entry.at}>{formatTime(entry.at)}</time>
          </div>
          {#if entry.note}
            <p class="history__note">{entry.note}</p>
          {/if}
          {#if entry.posted_status}
            <p class="history__meta">
              <span class="history__meta-label">{t('history.postedStatus')}</span>
              <span class="history__meta-value">{entry.posted_status}</span>
            </p>
          {/if}
          {#if entry.gate_reason}
            <p class="history__meta">
              <span class="history__meta-label">{t('history.gateReason')}</span>
              <span class="history__meta-value">{entry.gate_reason}</span>
            </p>
          {/if}
          {#if entry.track_fingerprint}
            <p class="history__meta">
              <span class="history__meta-label">{t('history.track')}</span>
              <span class="history__meta-value">
                {entry.track_fingerprint.title} — {entry.track_fingerprint.artist}
              </span>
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
    min-width: 0;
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
  .history__error-message {
    margin: 0;
    color: var(--danger);
    font-size: var(--fs-base);
    font-weight: 600;
  }
  .history__error-detail {
    margin: 0;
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
