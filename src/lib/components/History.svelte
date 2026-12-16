<script lang="ts">
  /**
   * V6-08 — Studio History page.
   *
   * A day-grouped timeline of the opt-in local listening-history store
   * (V6-11: `get_listening_history` / `clear_listening_history` /
   * `export_listening_history`), with client-side search + range + source
   * filters, honest summary stats, a locally generated weekly recap with an
   * in-app PNG export, and the capture/retention controls that own the store's
   * own config section.
   *
   * Everything the page computes comes from the entries the backend returned:
   * durations are summed only where a play reported one (and the card says how
   * many did), and the recap covers the current local week from every loaded
   * entry — filters narrow the timeline, never the week's facts.
   */
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, tick } from 'svelte';
  import {
    Banner,
    Button,
    Card,
    EmptyState,
    Field,
    Icon,
    SegmentedControl,
    Select,
    Stat,
    Switch
  } from '#lib/ui';
  import { currentView, type View } from '#lib/stores/app';
  import { configStore, updateConfig } from '#lib/stores/config';
  import { devLog } from '#lib/utils/dev';
  import {
    buildWeeklyRecap,
    durationParts,
    filterEntries,
    formatClockDuration,
    groupByDay,
    startedAtMs,
    summarise,
    type RangeFilter,
    type SourceFilter
  } from '#lib/utils/historyInsights';
  import {
    drawRecapImage,
    recapImageFilename,
    readRecapPalette,
    RECAP_HEIGHT,
    RECAP_WIDTH,
    type RecapImageText
  } from '#lib/utils/historyRecapImage';
  import { downloadBlob, historyExportFilename } from '#lib/utils/download';
  import type { ListeningEntry } from '#lib/types-generated/ListeningEntry';
  import type { ListeningHistorySnapshot } from '#lib/types-generated/ListeningHistorySnapshot';
  import { t, tCount, i18n } from '#lib/i18n';

  interface Props {
    onnavigate?: (target: View) => void;
  }

  let { onnavigate }: Props = $props();

  /** Most recent plays requested from the store; the page filters in memory. */
  const PAGE_LIMIT = 5000;
  const RETENTION_MIN_DAYS = 7;
  const RETENTION_MAX_DAYS = 3650;
  const ENTRIES_MIN = 100;
  const ENTRIES_MAX = 500_000;

  let entries = $state<ListeningEntry[]>([]);
  let total = $state(0);
  let enabled = $state(true);
  let loading = $state(true);
  let loadError = $state('');

  // One clock reading per load: the range filter and the recap week must not
  // move between renders (a `Date.now()` per render would re-bucket mid-scroll).
  let nowMs = $state(Date.now());

  let query = $state('');
  let range = $state<RangeFilter>('all');
  let source = $state<SourceFilter>('all');

  let exportFormat = $state<'json' | 'csv'>('json');
  let exporting = $state(false);
  let clearing = $state(false);
  let clearArmed = $state(false);
  let captureBusy = $state(false);
  let actionMessage = $state('');
  let actionError = $state('');

  let retentionDays = $state(365);
  let retentionMax = $state(50_000);
  let retentionDirty = $state(false);
  let retentionSaving = $state(false);
  let retentionError = $state('');

  let drawing = $state(false);
  let recapNotice = $state('');
  let recapError = $state('');
  let recapFallback = $state('');
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let clearRegionEl = $state<HTMLElement | null>(null);

  // Mirror the persisted history section into the retention inputs until the
  // user edits them, then stop overwriting their draft. A successful save
  // clears the dirty flag, so the clamped values the backend persisted land in
  // the inputs (the Rust clamp is the authority, not this form).
  $effect(() => {
    const section = $configStore.history;
    if (!section || retentionDirty) return;
    retentionDays = section.retention_days;
    retentionMax = section.max_entries;
  });

  let filtered = $derived(filterEntries(entries, { query, range, source, nowMs }));
  let groups = $derived(groupByDay(filtered));
  let summary = $derived(summarise(filtered));
  let recap = $derived(buildWeeklyRecap(entries, nowMs));
  let clockPeak = $derived(Math.max(1, ...recap.hours));
  let filtersActive = $derived(query.trim() !== '' || range !== 'all' || source !== 'all');
  let historyOff = $derived(!enabled);

  // ── formatting ─────────────────────────────────────────────────────────
  function number(value: number): string {
    return value.toLocaleString(i18n.locale);
  }

  function formatDayLabel(group: { key: string; startMs: number }): string {
    if (group.key === 'unknown' || !Number.isFinite(group.startMs)) {
      return t('history.unknownDay');
    }
    return new Date(group.startMs).toLocaleDateString(i18n.locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  }

  function formatShortDay(ms: number): string {
    if (!Number.isFinite(ms)) return t('history.unknownDay');
    return new Date(ms).toLocaleDateString(i18n.locale, { month: 'short', day: 'numeric' });
  }

  function formatTimeOf(entry: ListeningEntry): string {
    const ms = startedAtMs(entry);
    if (!Number.isFinite(ms)) return '—';
    return new Date(ms).toLocaleTimeString(i18n.locale, {
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatDuration(ms: number): string {
    const { hours, minutes } = durationParts(ms);
    if (hours > 0) return t('history.durationHours', { hours, minutes });
    if (minutes > 0) return t('history.durationMinutes', { minutes });
    return t('history.durationUnderMinute');
  }

  function formatSummaryTime(value: { durationMs: number; timedPlays: number }): string {
    return value.timedPlays === 0 ? '—' : formatDuration(value.durationMs);
  }

  function metaOf(entry: ListeningEntry): string[] {
    const parts: string[] = [];
    for (const value of [entry.album, entry.context, entry.device]) {
      const trimmed = (value ?? '').trim();
      if (trimmed !== '') parts.push(trimmed);
    }
    return parts;
  }

  function recapRangeLabel(): string {
    return `${formatShortDay(recap.weekStart)} – ${formatShortDay(recap.weekEnd - 1)}`;
  }

  function recapText(): RecapImageText {
    return {
      title: t('history.recapTitle'),
      range: recapRangeLabel(),
      playsLabel: t('history.recapPlays'),
      playsValue: number(recap.plays),
      timeLabel: t('history.recapTime'),
      timeValue: formatSummaryTime(recap),
      artistsLabel: t('history.recapArtists'),
      artistsValue: number(recap.artistCount),
      topArtists: t('history.recapTopArtists'),
      topTracks: t('history.recapTopTracks'),
      clock: t('history.recapClock'),
      footer: t('history.recapFooter'),
      empty: t('history.recapEmpty')
    };
  }

  // ── loading ────────────────────────────────────────────────────────────
  async function load(showLoading = true): Promise<void> {
    if (showLoading) loading = true;
    loadError = '';
    nowMs = Date.now();
    try {
      const snapshot = await invoke<ListeningHistorySnapshot>('get_listening_history', {
        limit: PAGE_LIMIT
      });
      const list = snapshot && Array.isArray(snapshot.entries) ? snapshot.entries : [];
      entries = list;
      total = snapshot && typeof snapshot.total === 'number' ? snapshot.total : list.length;
      enabled = snapshot ? snapshot.enabled !== false : true;
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e);
      devLog('[HISTORY] load failed:', loadError);
    } finally {
      loading = false;
    }
  }

  // ── actions ────────────────────────────────────────────────────────────
  function announce(message: string): void {
    actionError = '';
    actionMessage = message;
  }

  function fail(message: string): void {
    actionMessage = '';
    actionError = message;
  }

  async function setCapture(next: boolean): Promise<void> {
    if (captureBusy) return;
    // The switch has already synced the new value through its binding, so the
    // prior state of a toggle is the negation — reading `enabled` here would
    // read the failed value itself.
    const previous = !next;
    captureBusy = true;
    try {
      const cfg = await updateConfig({ history: { enabled: next } });
      enabled = cfg.history.enabled;
      announce(next ? t('history.recordOn') : t('history.recordOff'));
    } catch (e) {
      devLog('[HISTORY] capture toggle failed:', e);
      // The switch moved optimistically; put it back so it never claims a
      // capture state the backend refused.
      enabled = previous;
      fail(t('history.recordFailed'));
    } finally {
      captureBusy = false;
    }
  }

  async function saveRetention(): Promise<void> {
    const days = Math.trunc(Number(retentionDays));
    const max = Math.trunc(Number(retentionMax));
    const daysValid =
      Number.isFinite(days) &&
      (days === 0 || (days >= RETENTION_MIN_DAYS && days <= RETENTION_MAX_DAYS));
    const maxValid = Number.isFinite(max) && max >= ENTRIES_MIN && max <= ENTRIES_MAX;
    if (!daysValid || !maxValid) {
      retentionError = t('history.retentionInvalid');
      return;
    }
    retentionError = '';
    retentionSaving = true;
    try {
      const cfg = await updateConfig({
        history: { retention_days: days, max_entries: max }
      });
      retentionDays = cfg.history.retention_days;
      retentionMax = cfg.history.max_entries;
      retentionDirty = false;
      announce(t('history.retentionSaved'));
    } catch (e) {
      devLog('[HISTORY] retention save failed:', e);
      retentionError = t('history.retentionFailed');
    } finally {
      retentionSaving = false;
    }
  }

  async function exportData(): Promise<void> {
    if (exporting) return;
    exporting = true;
    try {
      const text = await invoke<string>('export_listening_history', { format: exportFormat });
      const mime = exportFormat === 'json' ? 'application/json' : 'text/csv';
      const saved = downloadBlob(
        new Blob([typeof text === 'string' ? text : String(text ?? '')], {
          type: `${mime};charset=utf-8`
        }),
        historyExportFilename(exportFormat, Date.now())
      );
      if (saved) announce(t('history.exportDone'));
      else fail(t('history.exportFailed'));
    } catch (e) {
      devLog('[HISTORY] export failed:', e);
      fail(t('history.exportFailed'));
    } finally {
      exporting = false;
    }
  }

  async function clearHistory(): Promise<void> {
    if (clearing) return;
    clearing = true;
    try {
      await invoke('clear_listening_history');
      entries = [];
      total = 0;
      clearArmed = false;
      announce(t('history.cleared'));
      await load(false);
    } catch (e) {
      devLog('[HISTORY] clear failed:', e);
      fail(t('history.clearFailed'));
    } finally {
      clearing = false;
    }
  }

  function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
    return new Promise((resolve) => {
      try {
        if (typeof canvas.toBlob !== 'function') {
          resolve(null);
          return;
        }
        canvas.toBlob((blob) => resolve(blob), 'image/png');
      } catch {
        resolve(null);
      }
    });
  }

  /**
   * Draw the recap at 1080x1350 and save it. When the webview refuses the
   * anchor download (no download handler) the drawn image is revealed inline
   * with its own instruction, so the control still gets the user their file.
   */
  async function saveRecapPng(): Promise<void> {
    if (drawing || recap.plays === 0 || !canvasEl) return;
    drawing = true;
    recapNotice = '';
    recapError = '';
    recapFallback = '';
    try {
      const drawn = drawRecapImage(canvasEl, recap, recapText(), readRecapPalette());
      const blob = drawn ? await canvasToBlob(canvasEl) : null;
      if (!blob) {
        recapError = t('history.recapFailed');
        return;
      }
      if (downloadBlob(blob, recapImageFilename(recap.weekStart))) {
        recapNotice = t('history.recapSaved');
      } else {
        recapFallback = canvasEl.toDataURL('image/png');
        recapError = t('history.recapSaveManual');
      }
    } catch (e) {
      devLog('[HISTORY] recap export failed:', e);
      recapError = t('history.recapFailed');
    } finally {
      drawing = false;
    }
  }

  function clearFilters(): void {
    query = '';
    range = 'all';
    source = 'all';
  }

  async function armClear(): Promise<void> {
    clearArmed = true;
    await tick();
    clearRegionEl?.querySelector<HTMLButtonElement>('button')?.focus();
  }

  async function cancelClear(): Promise<void> {
    clearArmed = false;
    await tick();
    clearRegionEl?.querySelector<HTMLButtonElement>('button')?.focus();
  }

  function goNow(): void {
    if (onnavigate) onnavigate('dashboard');
    else currentView.set('dashboard');
  }

  onMount(() => {
    void load();
  });
</script>

<main class="history" id="main-content" tabindex="-1">
  <header class="history__header">
    <div class="history__heading">
      <h1 data-view-heading tabindex="-1">{t('history.title')}</h1>
      <p class="history__subtitle">{t('history.subtitle')}</p>
    </div>
    <Button
      variant="ghost"
      size="sm"
      icon="refresh"
      ariaLabel={t('history.refresh')}
      title={t('history.refresh')}
      disabled={loading}
      onclick={() => void load(false)}
    >
      {t('history.refresh')}
    </Button>
  </header>

  {#if loading}
    <p class="history__loading" role="status">{t('history.loading')}</p>
  {:else if loadError && entries.length === 0}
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

    {#if historyOff}
      <Banner tone="warning" title={t('history.captureOffTitle')}>
        {t('history.captureOffBody')}
      </Banner>
    {/if}

    {#if entries.length === 0}
      <Card padding="sm">
        {#if historyOff}
          <EmptyState
            icon="history"
            title={t('history.disabledTitle')}
            description={t('history.disabledBody')}
          >
            <Button size="sm" loading={captureBusy} onclick={() => void setCapture(true)}>
              {t('history.disabledAction')}
            </Button>
          </EmptyState>
        {:else}
          <EmptyState
            icon="music"
            title={t('history.emptyTitle')}
            description={t('history.emptyBody')}
          >
            <Button variant="outline" size="sm" onclick={goNow}>{t('history.goNow')}</Button>
          </EmptyState>
        {/if}
      </Card>
    {:else}
      <Card title={t('history.statsLabel')} headingLevel={2}>
        <div class="history__stats">
          <Stat
            label={t('history.statsPlays')}
            value={number(summary.plays)}
            detail={filtered.length === entries.length && entries.length === total
              ? t('history.statsPlaysAllDetail')
              : t('history.statsPlaysDetail', { total })}
          />
          <Stat
            label={t('history.statsArtists')}
            value={number(summary.artistCount)}
            detail={t('history.statsArtistsDetail')}
          />
          <Stat
            label={t('history.statsTime')}
            value={formatSummaryTime(summary)}
            detail={summary.timedPlays === 0
              ? t('history.statsTimeUnknown')
              : tCount('history.statsTimeDetail', summary.timedPlays)}
          />
          <Stat
            label={t('history.statsBusiestDay')}
            value={summary.busiestDay ? formatShortDay(summary.busiestDay.startMs) : '—'}
            detail={summary.busiestDay
              ? tCount('history.playCount', summary.busiestDay.count)
              : t('history.statsBusiestDayNone')}
          />
        </div>
      </Card>

      <section class="history__filters" aria-labelledby="history-filters-heading">
        <h2 id="history-filters-heading" class="history__section-title">
          {t('history.filtersTitle')}
        </h2>
        <div class="history__filter-grid">
          <Field label={t('history.searchLabel')} id="history-search">
            <div class="history__search">
              <Icon name="search" size={14} />
              <input
                id="history-search"
                class="history__search-input"
                type="search"
                autocomplete="off"
                spellcheck="false"
                placeholder={t('history.searchPlaceholder')}
                bind:value={query}
              />
            </div>
          </Field>
          <SegmentedControl
            label={t('history.rangeLabel')}
            name="history-range"
            size="sm"
            value={range}
            onchange={(next) => {
              range = next as RangeFilter;
            }}
            options={[
              { value: 'all', label: t('history.rangeAll') },
              { value: '7', label: t('history.range7') },
              { value: '30', label: t('history.range30') }
            ]}
          />
          <SegmentedControl
            label={t('history.sourceLabel')}
            name="history-source"
            size="sm"
            value={source}
            onchange={(next) => {
              source = next as SourceFilter;
            }}
            options={[
              { value: 'all', label: t('history.sourceAll') },
              { value: 'spotify', label: t('history.sourceSpotify') },
              { value: 'computer', label: t('history.sourceComputer') },
              { value: 'unknown', label: t('history.sourceUnknown') }
            ]}
          />
        </div>
        <div class="history__filter-foot">
          <p class="history__filter-summary" role="status" aria-live="polite">
            {t('history.filtersSummary', { shown: filtered.length, total: entries.length })}
          </p>
          {#if filtersActive}
            <Button variant="ghost" size="sm" onclick={clearFilters}>
              {t('history.filtersClear')}
            </Button>
          {/if}
        </div>
        {#if entries.length < total}
          <p class="history__filter-note">
            {t('history.truncatedNote', { shown: entries.length, total })}
          </p>
        {/if}
      </section>

      {#if filtered.length === 0}
        <Card padding="sm">
          <EmptyState
            icon="search"
            title={t('history.noMatchesTitle')}
            description={t('history.noMatchesBody')}
          >
            <Button variant="outline" size="sm" onclick={clearFilters}>
              {t('history.filtersClear')}
            </Button>
          </EmptyState>
        </Card>
      {:else}
        <section class="history__timeline" aria-labelledby="history-timeline-heading">
          <h2 id="history-timeline-heading" class="history__section-title">
            {t('history.timelineTitle')}
          </h2>
          {#each groups as group (group.key)}
            <div class="day">
              <h3 class="day__header">
                {#if group.key !== 'unknown'}
                  <time datetime={group.key}>{formatDayLabel(group)}</time>
                {:else}
                  <span>{formatDayLabel(group)}</span>
                {/if}
                <span class="day__count">{tCount('history.playCount', group.entries.length)}</span>
              </h3>
              <ol class="day__list">
                {#each group.entries as entry, index (entry.started_at + entry.title + entry.artist + index)}
                  {@const meta = metaOf(entry)}
                  <li class="track">
                    <time class="track__time" datetime={entry.started_at}>
                      {formatTimeOf(entry)}
                    </time>
                    <div class="track__body">
                      <p class="track__title">{entry.title}</p>
                      <p class="track__artist">{entry.artist}</p>
                      {#if meta.length > 0}
                        <p class="track__meta">{meta.join(' · ')}</p>
                      {/if}
                    </div>
                    <span class="track__duration">{formatClockDuration(entry.duration_ms)}</span>
                  </li>
                {/each}
              </ol>
            </div>
          {/each}
        </section>
      {/if}

      <Card title={t('history.recapTitle')} description={recapRangeLabel()}>
        {#if recap.plays === 0}
          <EmptyState small icon="music" title={t('history.recapEmpty')} />
        {:else}
          <div class="recap__stats">
            <Stat
              label={t('history.recapPlays')}
              value={number(recap.plays)}
              detail={t('history.recapPlaysDetail')}
            />
            <Stat
              label={t('history.recapTime')}
              value={formatSummaryTime(recap)}
              detail={recap.timedPlays === recap.plays
                ? t('history.recapTimeComplete')
                : tCount('history.statsTimeDetail', recap.timedPlays)}
            />
            <Stat
              label={t('history.recapArtists')}
              value={number(recap.artistCount)}
              detail={t('history.statsArtistsDetail')}
            />
          </div>
          {#if entries.length < total}
            <p class="recap__note">
              {t('history.recapLoadedNote', { shown: entries.length, total })}
            </p>
          {/if}

          <div class="recap__columns">
            <div class="recap__column">
              <h4 class="recap__heading">{t('history.recapTopArtists')}</h4>
              <ol class="recap__list">
                {#each recap.topArtists as artist (artist.name)}
                  <li class="recap__row">
                    <span class="recap__name">{artist.name}</span>
                    <span class="recap__count">{tCount('history.playCount', artist.count)}</span>
                  </li>
                {/each}
              </ol>
            </div>
            <div class="recap__column">
              <h4 class="recap__heading">{t('history.recapTopTracks')}</h4>
              <ol class="recap__list">
                {#each recap.topTracks as track (track.title + track.artist)}
                  <li class="recap__row">
                    <span class="recap__name">
                      {track.title}
                      {#if track.artist}<span class="recap__artist">{track.artist}</span>{/if}
                    </span>
                    <span class="recap__count">{tCount('history.playCount', track.count)}</span>
                  </li>
                {/each}
              </ol>
            </div>
          </div>

          <div class="recap__clock">
            <h4 class="recap__heading">{t('history.recapClock')}</h4>
            <p class="recap__clock-caption">{t('history.recapClockCaption')}</p>
            <ol class="clock" aria-label={t('history.recapClockCaption')}>
              {#each recap.hours as count, hour (hour)}
                <li class="clock__slot">
                  <span
                    class="clock__bar"
                    class:clock__bar--idle={count === 0}
                    style:height={`${count === 0 ? 2 : Math.max(4, (count / clockPeak) * 100)}%`}
                    aria-hidden="true"
                  ></span>
                  <span class="clock__label" aria-hidden="true">
                    {hour % 6 === 0 ? `${hour}` : ''}
                  </span>
                  <span class="sr-only">
                    {t('history.recapHourLabel', { hour, count })}
                  </span>
                </li>
              {/each}
            </ol>
          </div>
        {/if}

        <div class="recap__actions">
          <Button
            variant="outline"
            size="sm"
            icon="copy"
            loading={drawing}
            disabled={recap.plays === 0}
            onclick={() => void saveRecapPng()}
          >
            {drawing ? t('history.recapSaving') : t('history.recapSavePng')}
          </Button>
          {#if recapNotice}
            <p class="recap__message" role="status">{recapNotice}</p>
          {/if}
          {#if recapError}
            <p class="recap__message recap__message--error" role="alert">{recapError}</p>
          {/if}
        </div>
        {#if recapFallback}
          <img class="recap__fallback" src={recapFallback} alt={t('history.recapFallbackAlt')} />
        {/if}
        <canvas
          class="recap__canvas"
          bind:this={canvasEl}
          width={RECAP_WIDTH}
          height={RECAP_HEIGHT}
          aria-hidden="true"
          hidden
        ></canvas>
      </Card>

      <Card title={t('history.actionsTitle')}>
        <div class="history__actions">
          <div class="history__action-group">
            <Select
              label={t('history.exportLabel')}
              value={exportFormat}
              onchange={(next) => (exportFormat = next === 'csv' ? 'csv' : 'json')}
              options={[
                { value: 'json', label: t('history.exportJson') },
                { value: 'csv', label: t('history.exportCsv') }
              ]}
            />
            <Button variant="outline" size="sm" loading={exporting} onclick={() => void exportData()}>
              {t('history.exportAction')}
            </Button>
          </div>
          <div class="history__action-group history__action-group--danger" bind:this={clearRegionEl}>
            {#if clearArmed}
              <Banner tone="danger" title={t('history.clearConfirmTitle')}>
                {tCount('history.clearConfirmBody', total)}
              </Banner>
              <div class="history__action-buttons">
                <Button
                  variant="destructive"
                  size="sm"
                  loading={clearing}
                  onclick={() => void clearHistory()}
                >
                  {t('history.clearConfirmAction')}
                </Button>
                <Button variant="ghost" size="sm" onclick={() => void cancelClear()}>
                  {t('history.clearCancel')}
                </Button>
              </div>
            {:else}
              <p class="history__action-hint">{t('history.clearBody')}</p>
              <Button
                variant="destructive"
                size="sm"
                icon="trash"
                onclick={() => void armClear()}
              >
                {t('history.clearAction')}
              </Button>
            {/if}
          </div>
        </div>
        {#if actionMessage}
          <p class="history__action-message" role="status">{actionMessage}</p>
        {/if}
        {#if actionError}
          <p class="history__action-message history__action-message--error" role="alert">
            {actionError}
          </p>
        {/if}
      </Card>
    {/if}

    <Card title={t('history.storageTitle')}>
      <div class="history__storage">
        <Switch
          bind:checked={enabled}
          disabled={captureBusy}
          label={t('history.recordLabel')}
          description={t('history.recordHint')}
          onchange={(next) => void setCapture(next)}
        />
        <div class="history__retention">
          <h4 class="history__retention-title">{t('history.retentionTitle')}</h4>
          <div class="history__retention-grid">
            <Field label={t('history.retentionDaysLabel')} id="history-retention-days" hint={t('history.retentionDaysHint')}>
              <input
                id="history-retention-days"
                class="history__number"
                type="number"
                min="0"
                max={RETENTION_MAX_DAYS}
                step="1"
                aria-describedby="history-retention-days-hint"
                bind:value={retentionDays}
                oninput={() => (retentionDirty = true)}
              />
            </Field>
            <Field label={t('history.retentionMaxLabel')} id="history-retention-max" hint={t('history.retentionMaxHint')}>
              <input
                id="history-retention-max"
                class="history__number"
                type="number"
                min={ENTRIES_MIN}
                max={ENTRIES_MAX}
                step="100"
                aria-describedby="history-retention-max-hint"
                bind:value={retentionMax}
                oninput={() => (retentionDirty = true)}
              />
            </Field>
          </div>
          {#if retentionError}
            <p class="history__retention-error" role="alert">{retentionError}</p>
          {/if}
          <Button
            variant="outline"
            size="sm"
            loading={retentionSaving}
            onclick={() => void saveRetention()}
          >
            {t('history.retentionSave')}
          </Button>
        </div>
      </div>
    </Card>
  {/if}
</main>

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
    overflow-x: hidden;
    padding: var(--sp-5);
    /* A long timeline must not hand its scrollable overflow to the document:
       without paint containment the page (not just this column) scrolls once
       the day list outgrows the viewport, which breaks the shell's fixed
       layout contract. It also keeps offscreen rows out of the paint pass. */
    contain: paint;
  }
  .history__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    min-width: 0;
  }
  .history__heading {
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
  .history__section-title {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-md);
    font-weight: 700;
  }
  .history__loading {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  .history__error,
  .history__refresh-error {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--danger);
    border-radius: var(--r-md);
    background: var(--danger-soft);
  }
  .history__refresh-error {
    border-color: var(--warning);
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
  .history__stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: var(--sp-4);
    min-width: 0;
  }
  .history__filters {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    min-width: 0;
  }
  .history__filter-grid {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--sp-3);
    min-width: 0;
  }
  .history__search {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-height: var(--ctl-h-sm);
    max-width: 280px;
    padding: 0 var(--sp-2);
    border: 1px solid var(--border-input);
    border-radius: var(--r-md);
    background: var(--bg-elevated);
    color: var(--fg-muted);
  }
  .history__search:focus-within {
    border-color: var(--accent);
    outline: 2px solid var(--accent-text);
    outline-offset: 1px;
  }
  .history__search-input {
    flex: 1;
    min-width: 0;
    height: var(--ctl-h-sm);
    border: 0;
    background: transparent;
    color: var(--fg);
    font-family: var(--font-sans);
    font-size: var(--fs-base);
  }
  /* The wrapper's :focus-within ring is the single visible focus indicator;
     suppress the global :focus-visible outline on the inner input so
     keyboard focus does not draw two rings. */
  .history__search-input:focus-visible {
    outline: none;
  }
  .history__filter-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
  }
  .history__filter-summary {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    font-variant-numeric: tabular-nums;
  }
  .history__filter-note {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
  }
  .history__timeline {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
  }
  .day {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .day__header {
    display: flex;
    align-items: baseline;
    gap: var(--sp-2);
    margin: 0;
    padding-bottom: var(--sp-1);
    border-bottom: 1px solid var(--border);
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 700;
  }
  .day__count {
    margin-left: auto;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .day__list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .track {
    display: grid;
    grid-template-columns: 52px minmax(0, 1fr) auto;
    align-items: baseline;
    gap: var(--sp-3);
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--border);
    min-width: 0;
  }
  .track:last-child {
    border-bottom: none;
  }
  .track__time {
    color: var(--fg-subtle);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .track__body {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .track__title {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-base);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .track__artist {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .track__meta {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .track__duration {
    color: var(--fg-subtle);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .recap__stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: var(--sp-4);
    min-width: 0;
  }
  .recap__note {
    margin: var(--sp-2) 0 0;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
  }
  .recap__columns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: var(--sp-4);
    margin-top: var(--sp-4);
    min-width: 0;
  }
  .recap__column {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .recap__heading {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .recap__list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .recap__row {
    display: flex;
    align-items: baseline;
    gap: var(--sp-2);
    padding: 3px 0;
    border-bottom: 1px solid var(--border);
    min-width: 0;
  }
  .recap__row:last-child {
    border-bottom: none;
  }
  .recap__name {
    min-width: 0;
    color: var(--fg);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .recap__artist {
    margin-left: var(--sp-1);
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
  }
  .recap__count {
    margin-left: auto;
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .recap__clock {
    margin-top: var(--sp-4);
    min-width: 0;
  }
  .recap__clock-caption {
    margin: 2px 0 var(--sp-2);
    color: var(--fg-subtle);
    font-size: var(--fs-xs);
  }
  .clock {
    display: flex;
    align-items: flex-end;
    gap: 3px;
    height: 72px;
    margin: 0;
    padding: 0;
    list-style: none;
    border-bottom: 1px solid var(--border);
    min-width: 0;
  }
  .clock__slot {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: flex-end;
    height: 100%;
    min-width: 0;
  }
  .clock__bar {
    display: block;
    width: 100%;
    border-radius: var(--r-sm) var(--r-sm) 0 0;
    background: var(--accent);
  }
  .clock__bar--idle {
    background: var(--border-strong);
  }
  .clock__label {
    height: 12px;
    color: var(--fg-subtle);
    font-size: 9px;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .recap__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    margin-top: var(--sp-4);
  }
  .recap__message {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
  }
  .recap__message--error {
    color: var(--danger);
  }
  .recap__fallback {
    display: block;
    width: 100%;
    max-width: 360px;
    height: auto;
    margin-top: var(--sp-2);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
  }
  .recap__canvas {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  .history__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4);
    min-width: 0;
  }
  .history__action-group {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--sp-2);
    min-width: 0;
  }
  .history__action-group--danger {
    flex: 1;
    align-items: center;
    min-width: 240px;
  }
  .history__action-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .history__action-hint {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    max-width: 46ch;
  }
  .history__action-message {
    margin: var(--sp-2) 0 0;
    color: var(--fg-muted);
    font-size: var(--fs-xs);
  }
  .history__action-message--error {
    color: var(--danger);
  }
  .history__storage {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
  }
  .history__retention {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--border);
    min-width: 0;
  }
  .history__retention-title {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 700;
  }
  .history__retention-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: var(--sp-3);
    max-width: 520px;
    min-width: 0;
  }
  .history__number {
    min-height: var(--ctl-h);
    padding: 0 var(--sp-2);
    border: 1px solid var(--border-input);
    border-radius: var(--r-md);
    background: var(--bg-elevated);
    color: var(--fg);
    font-family: var(--font-sans);
    font-size: var(--fs-base);
    font-variant-numeric: tabular-nums;
    max-width: 180px;
  }
  .history__number:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .history__retention-error {
    margin: 0;
    color: var(--danger);
    font-size: var(--fs-xs);
  }
  @media (max-width: 640px) {
    .history {
      padding: var(--sp-3);
    }
    .track {
      grid-template-columns: 44px minmax(0, 1fr);
    }
    .track__duration {
      grid-column: 2;
      justify-self: start;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .clock__bar {
      transition: none;
    }
  }
</style>
