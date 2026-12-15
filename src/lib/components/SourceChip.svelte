<script lang="ts">
  /**
   * V6-15 — the Now page's "which source is answering" chip.
   *
   * Reads the real `get_source_health` report once on mount (it is a bounded,
   * read-only probe: platform support, a ≤1.5 s live OS media-session probe and
   * Spotify's *local* configuration state — no network call, no token values)
   * and renders exactly what it says:
   *
   *   This computer · MPRIS                 ← the OS session answered (ready:
   *                                           green dot, state in the tooltip)
   *   Spotify                               ← the Spotify Web API answered
   *   Spotify · Not configured              ← no client id / no account
   *   This computer · No media session      ← the bus exists, no player
   *   This computer · No active session     ← players registered, none answer
   *   This computer · Not available         ← macOS: no OS source exists
   *   Source · Checking… / Not checked      ← in flight / no report
   *
   * The chip is non-interactive (so there is no 24 px hit target to get wrong),
   * never truncates, and its tone/dot carry the health state. The tooltip and
   * `aria-label` carry the same state plus the backend detail and the session
   * count when the probe reported one. Nothing is retried automatically: a
   * re-mount (navigating back to Now) asks again, which keeps the probe
   * single-flight-safe.
   */
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { Badge } from '#lib/ui';
  import { t, tCount } from '#lib/i18n';
  import type { SourceHealthReport } from '#lib/types';
  import { chipTooltip, deriveSourceChip, type SourceChipPhase } from '#lib/utils/sourceChip';
  import { devLog } from '#lib/utils/dev';

  let phase = $state<SourceChipPhase>('checking');
  let report = $state<SourceHealthReport | null>(null);

  let view = $derived(deriveSourceChip(report, phase));

  let countLabel = $derived(
    view.playerCount === null ? null : tCount(view.playerCountKey, view.playerCount)
  );

  let tooltip = $derived(
    chipTooltip(view, { state: t(view.stateKey), players: countLabel })
  );

  /** The chip's visible text: the concrete source, plus the state when it is
   *  not "ready" (a ready source is carried by the tone/dot instead). */
  let labelText = $derived(
    view.state === 'ready'
      ? t(view.labelKey)
      : `${t(view.labelKey)} · ${t(view.stateKey)}`
  );

  async function load() {
    try {
      const result = await invoke<SourceHealthReport>('get_source_health');
      // A `null`/malformed answer is not a health claim — keep the report null
      // and let the chip render "Not checked".
      report = result && typeof result === 'object' ? result : null;
      phase = 'ok';
    } catch (e) {
      devLog('[SOURCE CHIP] get_source_health failed:', e);
      phase = 'failed';
    }
  }

  onMount(() => {
    void load();
  });
</script>

<span
  class="source-chip"
  data-source-chip
  data-source-state={view.state}
  title={tooltip}
  aria-label={t('sources.chipAria', { label: labelText, detail: tooltip })}
  role="status"
>
  <Badge tone={view.tone} dot pulse={view.state === 'ready'}>
    <!-- One text node: whatever the chip shows is exactly what `labelText`
         says, so the visible copy and the accessible name cannot drift. -->
    <span class="source-chip__label">{labelText}</span>
  </Badge>
</span>

<style>
  .source-chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    max-width: 100%;
    min-width: 0;
  }
  /* The chip never widens the header: the label can shrink and wrap its own
     text at the narrow layout instead of pushing the page sideways. */
  .source-chip :global(.ui-badge) {
    max-width: 100%;
    min-width: 0;
    white-space: normal;
    row-gap: 0;
  }
  .source-chip :global(.ui-badge__label) {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--sp-1);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .source-chip__label {
    color: inherit;
  }
</style>
