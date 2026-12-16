<svelte:options css="injected" />
<!--
  Studio Logs view (V6-09).

  The pane keeps the long-standing data contract: a bounded 500-row buffer
  (#399/#887), a keyed render window of the tail, live-tail stickiness
  (#400/#600) and the on-disk backfill (#595/#958). What changed is the
  presentation: a Studio toolbar with one search field, a level strip that
  stays reachable when it overflows, and a copy/clear/refresh action group.

  Copy snapshot remains the redacted support artifact (backend
  `get_diagnostics_snapshot`). Copy visible copies exactly the rows on screen;
  it is labelled with that distinction because the live buffer is the local
  file (`get_recent_logs`), not the redacted snapshot.
-->
<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { onMount, onDestroy, tick } from 'svelte';
  import PageHeader from './PageHeader.svelte';
  import { currentView } from '#lib/stores/app';
  import { t, tCount, i18n, type TKey } from '#lib/i18n';
  import type { LogPayload } from '#lib/types';
  import { popOut, popIn } from '#lib/stores/detach';
  import { useListenerTeardown } from '#lib/utils/useAuthListeners';
  import { Banner, Button, Icon, IconButton } from '#lib/ui';

  // When rendered in the detached `logs-detached` window, "Back" pops the
  // pane back into the main window (closes this one) instead of navigating
  // currentView; the in-main-window-only "Pop out" control is hidden.
  let { detached = false, inShell = false }: { detached?: boolean; inShell?: boolean } = $props();

  interface LogEntry {
    seq: number;
    // Localized HH:MM:SS — `date` is filled only when the row's local day
    // differs from today, so today's rows stay uncluttered.
    timestamp: string;
    date?: string;
    level: string;
    module?: string;
    message: string;
  }

  // #399: render-window cap (buffer stays 500, DOM renders the tail only).
  const RENDER_WINDOW = 100;
  // Buffer ceiling — one source for the live push path (#399) and for the
  // #595 backfill seed, and the number the backend clamps its own tail to.
  const MAX_BUFFER = 500;
  // #400: stickiness threshold in px (scrollHeight - scrollTop - clientHeight).
  const SCROLL_THRESHOLD = 48;

  // #887: eviction runs in whole batches. `logs.shift()` per streamed
  // record was an O(n) memmove over a 500-row buffer for every line, so
  // the cost scaled with the log rate; splicing the oldest rows once the
  // buffer overshoots MAX_BUFFER by a full batch makes it O(1) amortised.
  const EVICT_BATCH = 100;

  // #887: the coalescing latches for the streamed-record path. Two
  // per-frame costs used to be paid once per LINE — a forced layout read
  // (`isAtBottom`) plus a queued animation frame — so a Trace-level
  // burst queued one rAF per record and re-read geometry for each.
  // `geometrySampled` marks that this frame's pre-push geometry has been
  // read; `framePending` marks that its animation frame is already
  // queued. Both are per-frame, not per-record.
  let geometrySampled = false;
  let framePending = false;

  let seqCounter = 0;
  // #400: true while the list is pinned to the bottom.
  let atBottom = $state(true);
  let logs = $state<LogEntry[]>([]);
  // Studio search: one query across module, message, level and timestamp.
  let query = $state('');
  // Initial history read and the explicit Refresh action share this state.
  let seeding = $state(true);
  let seedError = $state('');

  // Filter buttons show canonical English level values (compared against
  // the backend's level strings) with translated labels.
  const LEVEL_KEYS: Record<string, TKey> = {
    All: 'logs.level.all',
    Trace: 'logs.level.trace',
    Debug: 'logs.level.debug',
    Info: 'logs.level.info',
    Warning: 'logs.level.warning',
    Error: 'logs.level.error'
  };
  // Backend level strings -> i18n keys; unknown levels render raw.
  // #401: Trace is kept — the listener levelMap produces Trace entries, so
  // LEVEL_LABELS must match LEVEL_KEYS or Trace logs are unfilterable.
  const LEVEL_LABELS: Record<string, TKey> = {
    All: LEVEL_KEYS.All,
    Trace: LEVEL_KEYS.Trace,
    Debug: LEVEL_KEYS.Debug,
    Info: LEVEL_KEYS.Info,
    Warning: LEVEL_KEYS.Warning,
    Error: LEVEL_KEYS.Error
  };
  let filter = $state('All');
  // #692: `listen()` resolves asynchronously, so a pane that unmounts while
  // the registration is still in flight used to leak that subscription.
  const teardown = useListenerTeardown();
  let logContainer: HTMLDivElement;

  // #400: stickiness helpers — single source for "pinned to bottom".
  function isAtBottom(): boolean {
    if (!logContainer) return atBottom;
    return logContainer.scrollHeight - logContainer.scrollTop - logContainer.clientHeight < SCROLL_THRESHOLD;
  }

  // #600: while the list is unpinned, hold the reader's place. The DOM
  // renders only the tail window (#399), so every appended entry evicts a
  // row from the top and the text would otherwise slide upward one row per
  // event — continuous at Trace level. Anchor on a row that survives the
  // eviction, then re-apply its content-space delta once the DOM updated.
  let anchorSeq = -1;
  let anchorOffset = 0;

  function captureScrollAnchor() {
    anchorSeq = -1;
    if (!logContainer || atBottom) return;
    const rows = logContainer.querySelectorAll<HTMLElement>('.log-entry');
    if (rows.length === 0) return;
    // Row 0 is exactly what an append evicts; anchor one behind it so the
    // anchor outlives the update in the common single-entry case.
    const row = rows[rows.length > 1 ? 1 : 0];
    const seq = Number(row.dataset.seq);
    if (!Number.isFinite(seq)) return;
    anchorSeq = seq;
    anchorOffset = row.offsetTop;
  }

  function restoreScrollAnchor() {
    if (anchorSeq < 0 || !logContainer) return;
    const seq = anchorSeq;
    anchorSeq = -1;
    if (atBottom) return;
    const row = logContainer.querySelector<HTMLElement>(`.log-entry[data-seq="${seq}"]`);
    if (!row) return;
    logContainer.scrollTop += row.offsetTop - anchorOffset;
  }

  // #887: one geometry read and one animation frame per frame, whatever
  // the log rate.
  function scheduleFrameWork() {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(runFrameWork);
  }

  function runFrameWork() {
    framePending = false;
    geometrySampled = false;
    const el = logContainer;
    if (!el) return;
    const scrollHeight = el.scrollHeight;
    const clientHeight = el.clientHeight;
    const scrollTop = el.scrollTop;
    const distance = scrollHeight - scrollTop - clientHeight;

    if (scrollHeight <= clientHeight + SCROLL_THRESHOLD || distance < SCROLL_THRESHOLD) {
      atBottom = true;
    }

    if (!atBottom) {
      restoreScrollAnchor();
      return;
    }

    el.scrollTop = scrollHeight;
  }

  // #887: sample the pre-push geometry at most once per animation frame.
  function sampleGeometry() {
    if (geometrySampled) return;
    geometrySampled = true;
    atBottom = isAtBottom();
    captureScrollAnchor();
  }

  // #887: amortised eviction.
  function evictOverflow() {
    if (logs.length > MAX_BUFFER + EVICT_BATCH) {
      logs.splice(0, logs.length - MAX_BUFFER);
    }
  }

  function selectFilter(f: string) {
    filter = f;
    void tick().then(() => scheduleFrameWork());
  }

  function describeCount(shown: number, total: number): string {
    if (shown < total) return t('logs.showingOf', { shown, total });
    return tCount('logs.count', total);
  }

  // #595: on-disk line format (tauri-plugin-log desktop default, UTC):
  //   [YYYY-MM-DD][HH:MM:SS][target][LEVEL] message
  const LOG_LINE_RE =
    /^\[(\d{4}-\d{2}-\d{2})\]\[(\d{2}:\d{2}:\d{2})\]\[([^\]]*)\]\[(\w+)\]\s?(.*)$/;
  const BACKFILL_LINES = MAX_BUFFER;

  function canonicalLevel(raw: string): string {
    const l = raw.toUpperCase();
    if (l === 'TRACE') return 'Trace';
    if (l === 'DEBUG') return 'Debug';
    if (l === 'WARN' || l === 'WARNING') return 'Warning';
    if (l === 'ERROR') return 'Error';
    return 'Info';
  }

  function localDateKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function parseLogLine(line: string): Omit<LogEntry, 'seq'> {
    const m = LOG_LINE_RE.exec(line);
    if (!m) {
      return { timestamp: '', level: 'Info', message: line };
    }
    const at = new Date(`${m[1]}T${m[2]}Z`);
    const locale = i18n.locale;
    if (Number.isNaN(at.getTime())) {
      return { date: m[1], timestamp: m[2], level: canonicalLevel(m[4]), module: `[${m[3]}]`, message: m[5] };
    }
    const date =
      localDateKey(at) === localDateKey(new Date()) ? undefined : at.toLocaleDateString(locale);
    return {
      date,
      timestamp: at.toLocaleTimeString(locale),
      level: canonicalLevel(m[4]),
      module: `[${m[3]}]`,
      message: m[5]
    };
  }

  // #595: Clear is an instruction to empty the pane.
  let seedCancelled = false;
  // A Refresh supersedes an older read; a late answer must not replace it.
  let seedGeneration = 0;

  // #958: composite key for the seed-vs-live dedupe.
  function dedupeKey(entry: { timestamp: string; level: string; module?: string; message: string }): string {
    // Seeded rows split the backend's `[target]` prefix into `module`, while a
    // live record carries the whole `[target] message` string. Joining them
    // the same way is what lets the #958 collision collapse.
    const combined = entry.module ? `${entry.module} ${entry.message}` : entry.message;
    return `${entry.timestamp}|${entry.level}|${combined}`;
  }

  async function seedHistory(): Promise<void> {
    const generation = ++seedGeneration;
    seeding = true;
    seedError = '';
    let lines: unknown;
    try {
      lines = await invoke<unknown>('get_recent_logs', { limit: BACKFILL_LINES });
    } catch (e) {
      console.warn('[LOGVIEWER] get_recent_logs failed:', e);
      if (generation === seedGeneration) {
        seeding = false;
        seedError = t('logs.loadError');
      }
      return;
    }
    if (generation !== seedGeneration) return;
    seeding = false;
    if (!Array.isArray(lines) || lines.length === 0 || seedCancelled) return;
    const seeded: LogEntry[] = (lines as string[]).map(line => ({
      seq: seqCounter++,
      ...parseLogLine(line)
    }));

    // #958: drop any seeded entry whose key already lives in `logs`.
    const liveKeys = new Set(logs.map(dedupeKey));
    const dedupedSeeded = seeded.filter((s) => !liveKeys.has(dedupeKey(s)));
    logs = [...dedupedSeeded, ...logs].slice(-MAX_BUFFER);
    if (!atBottom) return;
    await tick();
    scheduleFrameWork();
  }

  /** Re-read the on-disk tail without discarding the live listener. */
  async function refreshLogs(): Promise<void> {
    seedCancelled = false;
    seedError = '';
    // Empty first so the refreshed tail is exactly what the file holds now;
    // live records that land during the read are preserved by the merge.
    logs = [];
    await seedHistory();
  }

  onMount(async () => {
    teardown.add(listen<LogPayload>('log://log', (event) => {
      sampleGeometry();
      // Map numeric level (1=Trace, 2=Debug, 3=Info, 4=Warning, 5=Error) to string
      const levelMap: Record<number, string> = { 1: 'Trace', 2: 'Debug', 3: 'Info', 4: 'Warning', 5: 'Error' };
      const numericLevel = event.payload?.level;
      const levelStr = typeof numericLevel === 'number' ? (levelMap[numericLevel] ?? 'Info') : (numericLevel ?? 'Info');
      logs.push({
        seq: seqCounter++,
        timestamp: new Date().toLocaleTimeString(i18n.locale),
        level: levelStr,
        message: event.payload?.message || ''
      });
      evictOverflow();
      scheduleFrameWork();
    }));

    await seedHistory();
  });

  onDestroy(() => {
    void teardown.dispose();
  });

  let filteredLogs = $derived.by(() => {
    const needle = query.trim().toLocaleLowerCase(i18n.locale);
    return logs.filter((entry) => {
      if (filter !== 'All' && entry.level !== filter) return false;
      if (needle === '') return true;
      const haystack = `${entry.date ?? ''} ${entry.timestamp} ${entry.level} ${entry.module ?? ''} ${entry.message}`
        .toLocaleLowerCase(i18n.locale);
      return haystack.includes(needle);
    });
  });

  // #399: render-window over the tail — buffer keeps 500, DOM renders <= 100.
  let visibleLogs = $derived(filteredLogs.slice(-RENDER_WINDOW));

  // Count label as a derived string (cases live in describeCount).
  let countLabel = $derived(describeCount(visibleLogs.length, filteredLogs.length));
  let searchActive = $derived(query.trim() !== '');
  let searchCount = $derived(searchActive ? tCount('logs.matches', filteredLogs.length) : '');

  let feedback = $state('');
  let openFolderFeedback = $state('');

  function handleScroll() {
    geometrySampled = false;
    atBottom = isAtBottom();
  }

  function jumpToLatest() {
    atBottom = true;
    geometrySampled = false;
    if (logContainer) {
      logContainer.scrollTop = logContainer.scrollHeight;
    }
  }

  async function openFolder() {
    openFolderFeedback = '';
    try {
      await invoke('open_logs_folder');
    } catch (e) {
      console.warn('[LOGVIEWER] open_logs_folder failed:', e);
      const msg = String((e as Error)?.message ?? e).slice(0, 180);
      openFolderFeedback = msg || t('logs.openFolderError');
    }
  }

  async function copySnapshot() {
    feedback = '';
    try {
      const snap = await invoke<{
        app_version: string;
        os: { platform: string; arch: string; family: string };
        log_source_status: string;
        recent_logs: string[];
      }>('get_diagnostics_snapshot');
      const header = [
        `PresenceJam support snapshot v${snap.app_version}`,
        `Platform: ${snap.os.platform}/${snap.os.arch} (${snap.os.family})`,
        `Log source: ${snap.log_source_status} (redacted)`
      ].join('\n');
      await navigator.clipboard.writeText(`${header}\n\n${snap.recent_logs.join('\n')}`);
      feedback = t('logs.snapshotCopied');
    } catch (e) {
      console.warn('[LOGVIEWER] copySnapshot failed:', e);
      feedback = t('logs.snapshotCopyFailed');
    }
  }

  /**
   * Copy the rows the user is looking at. This is deliberately separate from
   * the redacted snapshot: the visible buffer is the local log tail, so the
   * action is named for it and the UI states which copy is which.
   */
  async function copyVisible() {
    feedback = '';
    if (visibleLogs.length === 0) return;
    const text = visibleLogs
      .map((entry) => {
        const time = entry.date ? `${entry.date} ${entry.timestamp}` : entry.timestamp;
        const module = entry.module ? `${entry.module} ` : '';
        return `${time} [${entry.level}] ${module}${entry.message}`.trim();
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      feedback = tCount('logs.visibleCopied', visibleLogs.length);
    } catch (e) {
      console.warn('[LOGVIEWER] copyVisible failed:', e);
      feedback = t('logs.visibleCopyFailed');
    }
  }

  function handlePopOut() {
    popOut('logs').catch((e: unknown) => console.warn('[LOGVIEWER] popOut failed:', e));
  }

  function clearLogs() {
    seedCancelled = true;
    seedGeneration += 1;
    seeding = false;
    seedError = '';
    logs = [];
    feedback = '';
  }

  function goBack() {
    if (detached) {
      popIn('logs').catch((e: unknown) => console.warn('[LOGVIEWER] popIn failed:', e));
      return;
    }
    currentView.set('dashboard');
  }

  function getLevelClass(level: string): string {
    const l = level.toLowerCase();
    if (l === 'trace') return 'level-debug';
    if (l === 'debug') return 'level-debug';
    if (l === 'info') return 'level-info';
    if (l === 'warning' || l === 'warn') return 'level-warning';
    if (l === 'error') return 'level-error';
    return 'level-info';
  }
</script>

<div class="log-viewer">
  <PageHeader title={t('logs.title')} onBack={goBack} hideBack={inShell} showLogo={false} showThemeToggle={false}
    backLabel={detached ? t('settings.popBackIn') : t('common.back')} />

  <div class="toolbar">
    <div class="seg" role="group" aria-label={t('logs.filterAria')}>
      {#each (Object.keys(LEVEL_LABELS) as (keyof typeof LEVEL_LABELS)[]) as f}
        <button type="button" class="seg-btn"
          class:is-active={filter === f}
          onclick={() => selectFilter(f)}
          aria-pressed={filter === f}>{t(LEVEL_LABELS[f])}</button>
      {/each}
    </div>

    <label class="search-field">
      <span class="search-icon" aria-hidden="true"><Icon name="search" size={14} /></span>
      <input
        type="search"
        class="search-input"
        bind:value={query}
        placeholder={t('logs.searchPlaceholder')}
        aria-label={t('logs.searchAria')}
      />
      {#if searchActive}
        <IconButton icon="close" size="sm" label={t('logs.clearSearch')} onclick={() => (query = '')} />
      {/if}
    </label>

    <span class="count">{countLabel}</span>
    {#if searchActive}
      <span class="match-count" aria-live="polite">{searchCount}</span>
    {/if}

    <div class="toolbar-actions">
      {#if !detached}
        <Button variant="ghost" size="sm" onclick={handlePopOut}>{t('logs.popOut')}</Button>
      {/if}
      <Button variant="outline" size="sm" icon="refresh" loading={seeding} onclick={() => void refreshLogs()}>
        {seeding ? t('logs.refreshing') : t('logs.refresh')}
      </Button>
      <Button variant="ghost" size="sm" icon="copy" onclick={() => void copyVisible()} disabled={visibleLogs.length === 0}>
        {t('logs.copyVisible')}
      </Button>
      <Button variant="ghost" size="sm" onclick={() => void copySnapshot()}>{t('logs.copySnapshot')}</Button>
      <Button variant="ghost" size="sm" onclick={clearLogs}>{t('logs.clear')}</Button>
      <Button variant="ghost" size="sm" onclick={() => void openFolder()}>{t('logs.openFolder')}</Button>
    </div>
  </div>

  {#if feedback}
    <p class="snapshot-feedback" role="status" aria-live="polite">{feedback}</p>
  {/if}
  {#if openFolderFeedback}
    <p class="snapshot-feedback" role="status" aria-live="polite">{openFolderFeedback}</p>
  {/if}
  {#if feedback}
    <p class="hint copy-hint">{t('logs.copyVisibleHint')}</p>
  {/if}
  {#if seedError && logs.length > 0}
    <Banner tone="warning" title={seedError}>
      <span>{t('logs.loadErrorHint')}</span>
    </Banner>
  {/if}

  <svelte:element
    this={detached ? 'div' : 'main'}
    class="log-wrap"
    id={detached ? undefined : 'main-content'}
    tabindex="-1"
  >
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="log-list" bind:this={logContainer} onscroll={handleScroll}
      tabindex="0" role="region" aria-label={t('logs.title')}>
      {#if logs.length === 0 && seeding}
        <div class="empty-state">
          <div class="spinner" aria-hidden="true"></div>
          <p>{t('logs.loading')}</p>
        </div>
      {:else if logs.length === 0 && seedError}
        <div class="empty-state" role="alert">
          <p>{seedError}</p>
          <p class="hint">{t('logs.loadErrorHint')}</p>
          <Button variant="outline" size="sm" onclick={() => void refreshLogs()}>{t('common.retry')}</Button>
        </div>
      {:else if filteredLogs.length === 0}
        <div class="empty-state">
          {#if logs.length === 0}
            <p>{t('logs.empty')}</p>
            <p class="hint">{t('logs.emptyHint')}</p>
          {:else}
            <p>{t('logs.noMatches')}</p>
            <p class="hint">{t('logs.noMatchesHint')}</p>
            <Button variant="outline" size="sm" onclick={() => { query = ''; selectFilter('All'); }}>
              {t('logs.clearFilters')}
            </Button>
          {/if}
        </div>
      {:else}
        {#each visibleLogs as log (log.seq)}
          <div class="log-entry" data-seq={log.seq}>
            <span class="timestamp">
              {#if log.date}<span class="date">{log.date}</span>{/if}
              {log.timestamp}
            </span>
            <span class="level-badge {getLevelClass(log.level)}">{LEVEL_KEYS[log.level] ? t(LEVEL_KEYS[log.level]) : log.level}</span>
            <span class="message">
              {#if log.module}<span class="module">{log.module}</span>{/if}{log.message}
            </span>
          </div>
        {/each}
      {/if}
    </div>
    {#if !atBottom && filteredLogs.length > 0}
      <button class="jump-latest" onclick={jumpToLatest}>{t('logs.jumpToLatest')}</button>
    {/if}
  </svelte:element>
</div>

<style>
  .log-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    padding: var(--sp-5);
    max-width: 980px;
    margin: 0 auto;
    gap: var(--sp-3);
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    row-gap: var(--sp-2);
    min-width: 0;
  }
  .count {
    min-width: 0;
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--fg-subtle);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    white-space: nowrap;
  }
  .match-count {
    font-size: var(--fs-xs);
    color: var(--fg-muted);
    white-space: nowrap;
  }
  .toolbar-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-1);
    row-gap: var(--sp-1);
    margin-left: auto;
    min-width: 0;
  }

  /* The level strip is incompressible; it scrolls its own overflow rather
     than pushing the toolbar past the pane edge (#948). */
  .seg {
    display: inline-flex;
    min-width: 0;
    max-width: 100%;
    overflow-x: auto;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: 3px;
    gap: 2px;
  }
  .seg-btn {
    border: none;
    background: transparent;
    color: var(--fg-muted);
    padding: 4px var(--sp-3);
    font-size: var(--fs-sm);
    border-radius: var(--r-sm);
    width: auto;
    min-height: var(--ctl-h-sm);
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease-out),
                color var(--dur-fast) var(--ease-out);
  }
  .seg-btn:hover { background: var(--bg-surface); color: var(--fg); }
  .seg-btn.is-active {
    background: var(--bg-surface);
    color: var(--fg);
    box-shadow: var(--shadow-1);
  }
  .seg-btn:focus-visible {
    outline: 2px solid var(--accent-text);
    outline-offset: -2px;
  }

  .search-field {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    flex: 1 1 180px;
    min-width: 120px;
    max-width: 280px;
    padding: 0 var(--sp-2);
    background: var(--bg-elevated);
    border: 1px solid var(--border-input);
    border-radius: var(--r-md);
  }
  .search-field:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
  .search-icon { display: inline-flex; color: var(--fg-subtle); flex-shrink: 0; }
  .search-input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    padding: var(--sp-2) 0;
    font-size: var(--fs-sm);
    color: var(--fg);
  }
  .search-input:focus { border: 0; background: transparent; box-shadow: none; }
  .search-input::-webkit-search-cancel-button { display: none; }

  .log-wrap {
    position: relative;
    flex: 1;
    display: flex;
    min-height: 0;
  }
  .log-list {
    flex: 1;
    overflow-y: auto;
    overflow-anchor: none;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: var(--sp-2);
    font-family: var(--font-mono);
  }
  .log-list:focus-visible {
    outline: 2px solid var(--accent-text);
    outline-offset: 2px;
  }
  .jump-latest {
    position: absolute;
    bottom: 12px;
    left: 50%;
    transform: translateX(-50%);
    padding: var(--sp-2) var(--sp-4);
    font-size: var(--fs-sm);
    background: var(--bg-elevated);
    color: var(--fg);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-md);
    box-shadow: var(--shadow-1);
    cursor: pointer;
  }
  .snapshot-feedback {
    margin: 0;
    font-size: var(--fs-xs);
    color: var(--fg-muted);
  }
  .copy-hint { margin: 0; }
  .log-list .empty-state { height: 100%; }

  .log-entry {
    display: grid;
    grid-template-columns: var(--log-col-ts) max-content 1fr;
    align-items: flex-start;
    gap: var(--sp-3);
    padding: var(--sp-2) var(--sp-3);
    border-radius: var(--r-sm);
    font-size: var(--fs-sm);
  }
  .log-entry:hover { background: var(--bg-elevated); }

  .timestamp {
    color: var(--fg-subtle);
    font-variant-numeric: tabular-nums;
    font-size: var(--fs-xs);
    white-space: nowrap;
  }
  .date {
    color: var(--fg-subtle);
    opacity: 0.7;
    font-size: var(--fs-xs);
    margin-right: var(--sp-2);
  }
  .level-badge {
    justify-self: start;
    padding: 2px 8px;
    border-radius: var(--r-sm);
    font-size: var(--badge-fs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .level-debug {
    background: var(--bg-elevated);
    color: var(--fg-subtle);
  }
  .level-info {
    background: var(--info-soft);
    color: var(--info);
  }
  .level-warning {
    background: var(--warning-soft);
    color: var(--warning);
  }
  .level-error {
    background: var(--danger-soft);
    color: var(--danger);
  }
  .message {
    color: var(--fg);
    word-break: break-all;
    line-height: 1.5;
  }
  .module {
    color: var(--fg-subtle);
    margin-right: var(--sp-1);
  }
</style>
