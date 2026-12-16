<script lang="ts">
  /**
   * Wrapped — the local, one-sitting recap of the selected Stats range (V6-12).
   *
   * Nothing here leaves the device: the slides are derived from the same
   * client-side aggregation the Stats page shows, the PNG is drawn on a
   * `<canvas>` in this webview, and the share action only writes text to the
   * clipboard. No network, no audio, no autoplaying media, no new dependency.
   *
   * Accessibility: the recap is a modal dialog (`role="dialog"`,
   * `aria-modal`), moves focus to its heading on open and back to the control
   * that opened it on close, closes on Escape, moves between slides with the
   * arrow keys, and keeps Tab inside the dialog. There is no animation to
   * disable for `prefers-reduced-motion` — the slides swap instantly.
   */
  import { tick } from 'svelte';
  import { Badge, Button, IconButton } from '#lib/ui';
  import { i18n, t } from '#lib/i18n';
  import {
    calendarDateLabel,
    durationParts,
    hourLabel,
    type StatsRange,
    type StatsSummary
  } from '#lib/utils/stats';
  import {
    drawWrappedPoster,
    posterFileName,
    POSTER_LAYOUT,
    type PosterContext,
    type PosterData,
    type PosterPalette,
    type PosterRow
  } from '#lib/utils/wrappedPoster';

  interface Props {
    summary: StatsSummary;
    range: StatsRange;
    /** Localized label for the selected range (e.g. "Last 30 days"). */
    rangeLabel: string;
    /** Localized note about how much of the total had a known length. */
    durationNote: string;
    /** Called when the user closes the recap. */
    onclose: () => void;
  }

  let { summary, range, rangeLabel, durationNote, onclose }: Props = $props();

  interface SlideStat {
    value: string;
    label: string;
  }

  interface WrappedSlide {
    id: string;
    heading: string;
    stats: SlideStat[];
    note?: string;
  }

  let dialogEl = $state<HTMLElement | null>(null);
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let index = $state(0);
  let feedback = $state('');

  const locale = $derived(i18n.locale);
  const countFormat = $derived(new Intl.NumberFormat(locale));

  function count(value: number): string {
    return countFormat.format(value);
  }

  function durationText(ms: number): string {
    const { hours, minutes } = durationParts(ms);
    if (hours === 0) return t('stats.durationMinutes', { minutes });
    return t('stats.durationHoursMinutes', { hours, minutes });
  }

  /**
   * Listening time as shown everywhere in the recap: an em dash when no play
   * reported a length, never "0 min".
   */
  function listeningTimeText(): string {
    if (summary.knownDurationEntries === 0) return '—';
    return durationText(summary.knownDurationMs);
  }

  function dayLabel(date: string): string {
    return calendarDateLabel(date, locale);
  }

  let slides = $derived.by<WrappedSlide[]>(() => {
    const out: WrappedSlide[] = [];
    out.push({
      id: 'intro',
      heading: t('wrapped.introHeading'),
      stats: [
        { value: count(summary.plays), label: t('stats.plays') },
        { value: listeningTimeText(), label: t('stats.listeningTime') }
      ],
      note: durationNote
    });

    const artist = summary.topArtists[0];
    if (artist !== undefined) {
      out.push({
        id: 'artist',
        heading: t('wrapped.topArtistHeading'),
        stats: [
          { value: artist.name, label: t('wrapped.labelTopArtist') },
          { value: count(artist.count), label: t('stats.plays') }
        ]
      });
    }

    const track = summary.topTracks[0];
    if (track !== undefined) {
      out.push({
        id: 'track',
        heading: t('wrapped.topTrackHeading'),
        stats: [
          { value: track.title, label: t('wrapped.labelTopTrack') },
          { value: count(track.count), label: t('stats.plays') }
        ],
        note: track.artist === '' ? undefined : track.artist
      });
    }

    if (summary.peakHour !== null) {
      out.push({
        id: 'clock',
        heading: t('wrapped.clockHeading'),
        stats: [
          { value: hourLabel(summary.peakHour), label: t('wrapped.labelPeakHour') },
          { value: count(summary.hourly[summary.peakHour] ?? 0), label: t('stats.plays') }
        ]
      });
    }

    if (summary.busiestDay !== null) {
      out.push({
        id: 'day',
        heading: t('wrapped.busiestDayHeading'),
        stats: [
          { value: dayLabel(summary.busiestDay.date), label: t('wrapped.labelBusiestDay') },
          { value: count(summary.busiestDay.count), label: t('stats.plays') }
        ]
      });
    }

    if (summary.hasSourceData) {
      out.push({
        id: 'sources',
        heading: t('wrapped.sourcesHeading'),
        stats: summary.sources.slice(0, 3).map((source) => ({
          value: count(source.count),
          label: source.name === '' ? t('stats.sourceUnknown') : source.name
        }))
      });
    }

    return out;
  });

  let current = $derived<WrappedSlide | undefined>(slides[index]);
  let isLast = $derived(index >= slides.length - 1);

  /** Poster rows, in the same order as the slides. */
  function posterRows(): PosterRow[] {
    const rows: PosterRow[] = [
      { label: t('stats.plays'), value: count(summary.plays) },
      { label: t('stats.listeningTime'), value: listeningTimeText() }
    ];
    const artist = summary.topArtists[0];
    if (artist !== undefined) rows.push({ label: t('wrapped.labelTopArtist'), value: artist.name });
    const track = summary.topTracks[0];
    if (track !== undefined) {
      rows.push({
        label: t('wrapped.labelTopTrack'),
        value: track.artist === '' ? track.title : `${track.title} — ${track.artist}`
      });
    }
    if (summary.peakHour !== null) {
      rows.push({ label: t('wrapped.labelPeakHour'), value: hourLabel(summary.peakHour) });
    }
    if (summary.busiestDay !== null) {
      rows.push({
        label: t('wrapped.labelBusiestDay'),
        value: dayLabel(summary.busiestDay.date)
      });
    }
    return rows.slice(0, 7);
  }

  /** Resolve a CSS custom property, with a readable fallback off-theme. */
  function token(name: string, fallback: string): string {
    if (typeof window === 'undefined') return fallback;
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value === '' ? fallback : value;
  }

  function palette(): PosterPalette {
    return {
      background: token('--bg-base', 'black'),
      surface: token('--border', 'grey'),
      text: token('--fg', 'white'),
      muted: token('--fg-muted', 'grey'),
      accent: token('--accent', 'white')
    };
  }

  let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

  function announce(message: string): void {
    feedback = message;
    if (feedbackTimer !== null) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      feedback = '';
      feedbackTimer = null;
    }, 6000);
  }

  /** Build the plain-text recap the Share action copies. */
  function shareText(): string {
    const lines: string[] = [t('wrapped.kicker'), rangeLabel, ''];
    for (const slide of slides) {
      const values = slide.stats
        .map((stat) => `${stat.label}: ${stat.value}`)
        .join(' · ');
      lines.push(values);
    }
    lines.push('', durationNote, t('wrapped.posterFooter'));
    return lines.join('\n');
  }

  async function shareSummary(): Promise<void> {
    try {
      await navigator.clipboard.writeText(shareText());
      announce(t('wrapped.copied'));
    } catch (e) {
      console.warn('[WRAPPED] clipboard write failed:', e);
      announce(t('wrapped.copyFailed'));
    }
  }

  async function savePng(): Promise<void> {
    const canvas = canvasEl;
    if (canvas === null) {
      announce(t('wrapped.saveFailed'));
      return;
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      announce(t('wrapped.saveFailed'));
      return;
    }
    const data: PosterData = {
      kicker: t('wrapped.kicker'),
      title: t('wrapped.title'),
      subtitle: rangeLabel,
      rows: posterRows(),
      footer: t('wrapped.posterFooter')
    };
    drawWrappedPoster(ctx as unknown as PosterContext, data, palette(), POSTER_LAYOUT);

    const blob = await new Promise<Blob | null>((resolve) => {
      if (typeof canvas.toBlob !== 'function') {
        resolve(null);
        return;
      }
      canvas.toBlob(resolve, 'image/png');
    });
    if (blob === null) {
      announce(t('wrapped.saveFailed'));
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = posterFileName(new Date().toISOString().slice(0, 10));
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    announce(t('wrapped.saved'));
  }

  function go(delta: number): void {
    const next = Math.min(Math.max(index + delta, 0), slides.length - 1);
    if (next !== index) index = next;
  }

  function close(): void {
    if (feedbackTimer !== null) clearTimeout(feedbackTimer);
    onclose();
  }

  /** Focusable controls inside the dialog, in DOM order. */
  function focusables(): HTMLElement[] {
    if (dialogEl === null) return [];
    return [...dialogEl.querySelectorAll<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])')]
      .filter((element) => !element.hasAttribute('disabled'));
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(1);
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(-1);
      return;
    }
    if (event.key !== 'Tab') return;
    // Keep Tab inside the dialog: a modal with focus escaping behind it is
    // the one thing a keyboard user notices immediately.
    const dialog = dialogEl;
    const items = focusables();
    if (dialog === null || items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (active === null || active === dialog || !dialog.contains(active)) {
      // Focus is on the dialog root (tabindex=-1) or somehow outside it:
      // start at the matching edge instead of letting Tab escape.
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  $effect(() => {
    // Move focus into the dialog once it exists, so Escape and the arrows work
    // without a Tab first.
    void tick().then(() => {
      dialogEl?.focus();
    });
    return () => {
      if (feedbackTimer !== null) clearTimeout(feedbackTimer);
    };
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<div
  class="wrapped"
  role="dialog"
  aria-modal="true"
  aria-labelledby="wrapped-title"
  tabindex="-1"
  bind:this={dialogEl}
  data-wrapped
  data-range={range}
>
  <div class="wrapped__frame">
    <header class="wrapped__header">
      <div class="wrapped__heading">
        <span class="wrapped__kicker">{t('wrapped.kicker')}</span>
        <h2 class="wrapped__title" id="wrapped-title" data-wrapped-heading>{t('wrapped.title')}</h2>
        <Badge tone="accent">
          <span data-wrapped-range>{rangeLabel}</span>
        </Badge>
      </div>
      <IconButton icon="close" label={t('wrapped.close')} onclick={close} />
    </header>

    {#if current}
      <section class="wrapped__slide" aria-live="polite" data-wrapped-slide={current.id}>
        <h3 class="wrapped__slide-heading">{current.heading}</h3>
        <dl class="wrapped__stats">
          {#each current.stats as stat (stat.label + stat.value)}
            <div class="wrapped__stat">
              <dt class="wrapped__stat-label">{stat.label}</dt>
              <dd class="wrapped__stat-value" data-wrapped-value>{stat.value}</dd>
            </div>
          {/each}
        </dl>
        {#if current.note}
          <p class="wrapped__note">{current.note}</p>
        {/if}
      </section>
    {/if}

    <div class="wrapped__progress" aria-hidden="true">
      {#each slides as slide, position (slide.id)}
        <span class="wrapped__dot" class:wrapped__dot--active={position === index}></span>
      {/each}
    </div>
    <p class="sr-only" role="status" data-wrapped-progress>
      {t('wrapped.stepAria', { current: index + 1, total: slides.length })}
    </p>

    <footer class="wrapped__footer">
      <div class="wrapped__nav">
        <Button
          variant="outline"
          size="sm"
          onclick={() => go(-1)}
          disabled={index === 0}
        >
          {t('wrapped.back')}
        </Button>
        {#if isLast}
          <Button variant="primary" size="sm" onclick={close}>
            {t('wrapped.done')}
          </Button>
        {:else}
          <Button variant="primary" size="sm" onclick={() => go(1)}>
            {t('wrapped.next')}
          </Button>
        {/if}
      </div>
      <div class="wrapped__actions">
        <Button variant="outline" size="sm" icon="download" onclick={() => void savePng()}>
          {t('wrapped.savePng')}
        </Button>
        <Button variant="ghost" size="sm" icon="copy" onclick={() => void shareSummary()}>
          {t('wrapped.share')}
        </Button>
      </div>
    </footer>

    <p class="wrapped__feedback" role="status" data-wrapped-feedback>{feedback}</p>
  </div>

  <canvas
    class="wrapped__canvas"
    width={POSTER_LAYOUT.width}
    height={POSTER_LAYOUT.height}
    aria-hidden="true"
    bind:this={canvasEl}
    data-wrapped-canvas
  ></canvas>
</div>

<style>
  .wrapped {
    position: fixed;
    inset: 0;
    z-index: 40;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--sp-4);
    background: var(--bg-base);
    overflow-y: auto;
    outline: none;
  }
  .wrapped__frame {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    width: 100%;
    max-width: 560px;
    max-height: 100%;
    padding: var(--sp-5);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-surface);
    overflow-y: auto;
  }
  .wrapped__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    min-width: 0;
  }
  .wrapped__heading {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-1);
    min-width: 0;
  }
  .wrapped__kicker {
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  .wrapped__title {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-2xl);
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .wrapped__slide {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
    padding: var(--sp-4);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-elevated);
  }
  .wrapped__slide-heading {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-lg);
    font-weight: 600;
  }
  .wrapped__stats {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    margin: 0;
    min-width: 0;
  }
  .wrapped__stat {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .wrapped__stat-label {
    color: var(--fg-muted);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .wrapped__stat-value {
    margin: 0;
    color: var(--fg);
    font-size: var(--fs-2xl);
    font-weight: 700;
    line-height: var(--lh-tight);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .wrapped__note {
    margin: 0;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .wrapped__progress {
    display: flex;
    align-items: center;
    gap: var(--sp-1);
  }
  .wrapped__dot {
    width: 8px;
    height: 8px;
    border-radius: var(--r-pill);
    background: var(--border-strong);
  }
  .wrapped__dot--active {
    background: var(--accent);
  }
  .wrapped__footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
    min-width: 0;
  }
  .wrapped__nav,
  .wrapped__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
  }
  .wrapped__feedback {
    margin: 0;
    min-height: 1em;
    color: var(--fg-muted);
    font-size: var(--fs-sm);
  }
  /* Off-layout: the 1080×1350 bitmap must exist, but must not paint or add
     scrollable overflow to the dialog. */
  .wrapped__canvas {
    position: absolute;
    top: 0;
    left: 0;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }
  @media (max-width: 600px) {
    .wrapped {
      padding: var(--sp-2);
    }
    .wrapped__frame {
      padding: var(--sp-4);
    }
  }
</style>
