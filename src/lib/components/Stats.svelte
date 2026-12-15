<script lang="ts">
  /**
   * Stats — the full, local-only listening summary (V6-12).
   *
   * Reads the opt-in on-device history through the merged
   * `get_listening_history` command and aggregates it in the browser
   * (`#lib/utils/stats`). No new Rust command, no network, no telemetry.
   *
   * Honesty rules the page keeps:
   * - listening time sums only the plays that reported a track length, and the
   *   coverage ("from N of M plays") is printed next to it;
   * - turning capture off never hides a history already on disk — the page
   *   says capture is off and still charts what is stored;
   * - an empty range says so instead of drawing an axis with no plays.
   */
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, tick } from 'svelte';
  import { Banner, Button, Card, EmptyState, SegmentedControl, Stat } from '#lib/ui';
  import { currentView, type View } from '#lib/stores/app';
  import { i18n, t, type TKey } from '#lib/i18n';
  import {
    STATS_RANGES,
    durationParts,
    filterByRange,
    hourLabel,
    normalizeEntries,
    summarize,
    type ListeningHistorySnapshotInput,
    type NormalizedEntry,
    type StatsRange
  } from '#lib/utils/stats';
  import Wrapped from './Wrapped.svelte';

  interface Props {
    onnavigate?: (target: View) => void;
  }

  let { onnavigate }: Props = $props();

  const RANGE_KEY: Record<StatsRange, TKey> = {
    '7': 'stats.range7',
    '30': 'stats.range30',
    '90': 'stats.range90',
    all: 'stats.rangeAll'
  };

  let entries = $state<NormalizedEntry[]>([]);
  let enabled = $state(true);
  let loading = $state(true);
  let loadError = $state('');
  let range = $state<StatsRange>('30');
  let nowMs = $state(Date.now());
  let wrappedOpen = $state(false);
  /** The control that opened Wrapped, so focus can go back to it on close. */
  let opener = $state<HTMLElement | null>(null);

  // The device's offset at render time: everything is bucketed in local time,
  // while the helpers stay deterministic because the offset is an argument.
  const offsetMinutes = -new Date().getTimezoneOffset();

  const countFormat = $derived(new Intl.NumberFormat(i18n.locale));
  const dateFormat = $derived(
    new Intl.DateTimeFormat(i18n.locale, { day: 'numeric', month: 'short' })
  );

  let ranged = $derived(filterByRange(entries, range, nowMs));
  let summary = $derived(summarize(ranged, nowMs, offsetMinutes));
  let rangeEmpty = $derived(entries.length > 0 && ranged.length === 0);
  let canWrap = $derived(summary.plays > 0);
  let rangeOptions = $derived(
    STATS_RANGES.map((value) => ({ value, label: t(RANGE_KEY[value]) }))
  );
  let rangeLabel = $derived(t(RANGE_KEY[range]));

  function selectRange(value: string): void {
    range = value as StatsRange;
  }

  function fmt(value: number): string {
    return countFormat.format(value);
  }

  function durationLabel(ms: number): string {
    const { hours, minutes } = durationParts(ms);
    if (hours === 0) return t('stats.durationMinutes', { minutes });
    return t('stats.durationHoursMinutes', { hours, minutes });
  }

  /**
   * What the listening-time figure is (and is not) made of. Shown even when
   * every play carried a length, so the number is never read as exact.
   */
  let durationNote = $derived.by(() => {
    if (summary.plays === 0) return '';
    if (summary.knownDurationEntries === 0) return t('stats.durationNone');
    return t('stats.durationKnown', {
      known: summary.knownDurationEntries,
      total: summary.plays
    });
  });

  let clockMax = $derived(Math.max(...summary.hourly, 0));
  let weekMax = $derived(
    Math.max(...summary.weekly.map((week) => week.count), 0)
  );

  function barPercent(value: number, max: number): number {
    if (max <= 0 || value <= 0) return 0;
    return Math.max(6, Math.round((value / max) * 100));
  }

  function weekLabel(date: string): string {
    const parsed = Date.parse(`${date}T00:00:00Z`);
    if (!Number.isFinite(parsed)) return date;
    return dateFormat.format(new Date(parsed));
  }

  function navigate(target: View): void {
    if (onnavigate) onnavigate(target);
    else currentView.set(target);
  }

  async function load(): Promise<void> {
    loading = true;
    loadError = '';
    try {
      const snapshot = await invoke<ListeningHistorySnapshotInput | null>(
        'get_listening_history'
      );
      const raw = snapshot ?? {};
      entries = normalizeEntries(raw.entries);
      // Absent means "no snapshot field" — treat only an explicit false as off.
      enabled = raw.enabled !== false;
      // One anchor instant for the range filter and the weekly window, so a
      // render never straddles midnight.
      nowMs = Date.now();
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  function openWrapped(event: MouseEvent): void {
    opener = event.currentTarget as HTMLElement;
    wrappedOpen = true;
  }

  function closeWrapped(): void {
    wrappedOpen = false;
    void tick().then(() => opener?.focus());
  }

  onMount(() => {
    void load();
  });
</script>

<div class="stats" id="main-content" tabindex="-1" data-stats>
  <header class="stats__header">
    <div class="stats__heading">
      <h1 data-view-heading tabindex="-1">{t('stats.title')}</h1>
      <p class="stats__subtitle">{t('stats.subtitle')}</p>
    </div>
    {#if !loading && loadError === '' && canWrap}
      <Button variant="primary" size="sm" icon="stats" onclick={openWrapped}>
        {t('stats.wrappedOpen')}
      </Button>
    {/if}
  </header>

  {#if loading}
    <p class="stats__status" role="status">{t('stats.loading')}</p>
  {:else if loadError !== '' && entries.length === 0}
    <div class="stats__error" role="alert">
      <p class="stats__error-message">{t('stats.error')}</p>
      <details class="stats__error-details">
        <summary>{t('stats.errorDetails')}</summary>
        <p class="stats__error-detail">{loadError}</p>
      </details>
      <Button variant="outline" size="sm" onclick={() => void load()}>
        {t('stats.retry')}
      </Button>
    </div>
  {:else if !enabled && entries.length === 0}
    <Card padding="sm">
      <EmptyState
        icon="stats"
        title={t('stats.disabledTitle')}
        description={t('stats.disabledBody')}
      >
        <Button variant="outline" size="sm" onclick={() => navigate('settings')}>
          {t('stats.disabledAction')}
        </Button>
      </EmptyState>
    </Card>
  {:else if entries.length === 0}
    <Card padding="sm">
      <EmptyState icon="stats" title={t('stats.emptyTitle')} description={t('stats.emptyBody')}>
        <Button variant="outline" size="sm" onclick={() => navigate('dashboard')}>
          {t('stats.goNow')}
        </Button>
      </EmptyState>
    </Card>
  {:else}
    {#if !enabled}
      <Banner tone="warning" title={t('stats.disabledBanner')} />
    {/if}

    <div class="stats__range">
      <SegmentedControl
        label={t('stats.rangeLabel')}
        size="sm"
        options={rangeOptions}
        value={range}
        onchange={selectRange}
      />
      <p class="stats__range-summary" data-range-label>{rangeLabel}</p>
    </div>

    {#if rangeEmpty}
      <Card padding="sm">
        <EmptyState
          icon="stats"
          title={t('stats.noDataForRange')}
          description={t('stats.noDataForRangeHint')}
        />
      </Card>
    {:else}
      <div class="stats__kpis">
        <Card padding="sm">
          <Stat label={t('stats.plays')} value={fmt(summary.plays)} />
        </Card>
        <Card padding="sm">
          <Stat
            label={t('stats.listeningTime')}
            value={summary.knownDurationEntries === 0 ? '—' : durationLabel(summary.knownDurationMs)}
            detail={durationNote}
          />
        </Card>
        <Card padding="sm">
          <Stat label={t('stats.distinctArtists')} value={fmt(summary.distinctArtists)} />
        </Card>
        <Card padding="sm">
          <Stat label={t('stats.distinctTracks')} value={fmt(summary.distinctTracks)} />
        </Card>
      </div>

      <div class="stats__grid">
        <Card title={t('stats.topArtists')}>
          {#if summary.topArtists.length === 0}
            <p class="stats__muted">{t('stats.noNamedArtists')}</p>
          {:else}
            <ol class="stats__list" data-top-artists>
              {#each summary.topArtists as artist, position (`artist-${artist.key}`)}
                <li class="stats__row">
                  <span class="stats__rank" aria-hidden="true">{position + 1}</span>
                  <span class="stats__name">{artist.name}</span>
                  <span class="stats__count">{fmt(artist.count)}</span>
                </li>
              {/each}
            </ol>
          {/if}
        </Card>

        <Card title={t('stats.topTracks')}>
          {#if summary.topTracks.length === 0}
            <p class="stats__muted">{t('stats.noNamedTracks')}</p>
          {:else}
            <ol class="stats__list" data-top-tracks>
              {#each summary.topTracks as track, position (`track-${track.key}`)}
                <li class="stats__row">
                  <span class="stats__rank" aria-hidden="true">{position + 1}</span>
                  <span class="stats__track">
                    <span class="stats__name">{track.title}</span>
                    {#if track.artist !== ''}
                      <span class="stats__sub">{track.artist}</span>
                    {/if}
                  </span>
                  <span class="stats__count">{fmt(track.count)}</span>
                </li>
              {/each}
            </ol>
          {/if}
        </Card>
      </div>

      <Card title={t('stats.listeningClock')} description={t('stats.listeningClockHint')}>
        <div class="stats__clock" aria-hidden="true" data-clock>
          {#each summary.hourly as count, hour (hour)}
            <span
              class="stats__clock-bar"
              class:stats__clock-bar--empty={count === 0}
              style="height: {barPercent(count, clockMax)}%"
            ></span>
          {/each}
        </div>
        <div class="stats__clock-axis" aria-hidden="true">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>23:00</span>
        </div>
        {#if summary.peakHour !== null}
          <p class="stats__peak" data-clock-peak>
            {t('stats.clockPeak', {
              hour: hourLabel(summary.peakHour),
              count: summary.hourly[summary.peakHour] ?? 0
            })}
          </p>
        {/if}
        <ul class="sr-only">
          {#each summary.hourly as count, hour (hour)}
            {#if count > 0}
              <li>{t('stats.hourAria', { hour: hourLabel(hour), count })}</li>
            {/if}
          {/each}
        </ul>
      </Card>

      <Card title={t('stats.weekly')} description={t('stats.weeklyHint')}>
        <ol class="stats__weeks" data-weeks>
          {#each summary.weekly as week (`week-${week.startDay}`)}
            <li
              class="stats__week"
              aria-label={t('stats.weekTip', { week: weekLabel(week.date), count: week.count })}
            >
              <span class="stats__week-count" aria-hidden="true">
                {week.count === 0 ? '' : fmt(week.count)}
              </span>
              <span class="stats__week-bar-wrap" aria-hidden="true">
                <span
                  class="stats__week-bar"
                  class:stats__week-bar--empty={week.count === 0}
                  style="height: {barPercent(week.count, weekMax)}%"
                ></span>
              </span>
              <span class="stats__week-label" aria-hidden="true">{weekLabel(week.date)}</span>
            </li>
          {/each}
        </ol>
      </Card>

      {#if summary.hasSourceData}
        <Card title={t('stats.sources')}>
          <ul class="stats__list" data-sources>
            {#each summary.sources as source (source.key)}
              <li class="stats__row">
                <span class="stats__name">
                  {source.name === '' ? t('stats.sourceUnknown') : source.name}
                </span>
                <span class="stats__count">{fmt(source.count)}</span>
              </li>
            {/each}
          </ul>
        </Card>
      {/if}
    {/if}
  {/if}
</div>

{#if wrappedOpen}
  <Wrapped
    {summary}
    {range}
    {rangeLabel}
    durationNote={durationNote}
    onclose={closeWrapped}
  />
{/if}

<style>
  .stats {
    position: relative;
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
  .stats__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    min-width: 0;
  }
  .stats__heading {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .stats__header h1 {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-2xl);
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .stats__subtitle {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    line-height: var(--lh-normal);
  }
  .stats__status,
  .stats__muted {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .stats__error {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-2);
    padding: var(--sp-4);
    border: 1px solid var(--danger);
    border-radius: var(--r-md);
    background: var(--danger-soft);
  }
  .stats__error-message {
    margin: 0;
    color: var(--danger);
    font-size: var(--fs-base);
    font-weight: 600;
  }
  .stats__error-details {
    width: 100%;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
  }
  .stats__error-details summary {
    cursor: pointer;
    color: var(--fg);
  }
  .stats__error-detail {
    margin: var(--sp-1) 0 0;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .stats__range {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--sp-2);
    min-width: 0;
  }
  .stats__range-summary {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .stats__kpis {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-3);
    min-width: 0;
  }
  .stats__grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-3);
    min-width: 0;
  }
  .stats__list {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .stats__row {
    display: flex;
    align-items: baseline;
    gap: var(--sp-2);
    min-width: 0;
    padding-bottom: var(--sp-2);
    border-bottom: 1px solid var(--border);
  }
  .stats__row:last-child {
    padding-bottom: 0;
    border-bottom: none;
  }
  .stats__rank {
    flex-shrink: 0;
    width: 1.25em;
    color: var(--fg-subtle);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
  }
  .stats__track {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }
  .stats__name {
    min-width: 0;
    flex: 1;
    color: var(--fg);
    font-size: var(--fs-base);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .stats__sub {
    min-width: 0;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .stats__count {
    flex-shrink: 0;
    margin-left: auto;
    color: var(--fg-muted);
    font-family: var(--font-mono);
    font-size: var(--fs-sm);
    font-variant-numeric: tabular-nums;
  }
  .stats__clock {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 96px;
    padding-bottom: var(--sp-1);
    border-bottom: 1px solid var(--border);
  }
  .stats__clock-bar {
    flex: 1;
    min-width: 0;
    border-radius: var(--r-sm) var(--r-sm) 0 0;
    background: var(--accent);
  }
  .stats__clock-bar--empty {
    background: var(--border);
  }
  .stats__clock-axis {
    display: flex;
    justify-content: space-between;
    margin-top: var(--sp-1);
    color: var(--fg-subtle);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
  }
  .stats__peak {
    margin: var(--sp-2) 0 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .stats__weeks {
    display: flex;
    align-items: flex-end;
    gap: var(--sp-1);
    margin: 0;
    padding: 0;
    min-height: 120px;
    list-style: none;
  }
  .stats__week {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-1);
    min-width: 0;
  }
  .stats__week-count {
    color: var(--fg-muted);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
  }
  .stats__week-bar-wrap {
    display: flex;
    align-items: flex-end;
    width: 100%;
    height: 64px;
    border-bottom: 1px solid var(--border);
  }
  .stats__week-bar {
    width: 100%;
    border-radius: var(--r-sm) var(--r-sm) 0 0;
    background: var(--accent);
  }
  .stats__week-bar--empty {
    background: var(--border);
  }
  .stats__week-label {
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    white-space: nowrap;
  }
  @media (max-width: 680px) {
    .stats {
      padding: var(--sp-3);
    }
    .stats__kpis,
    .stats__grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
