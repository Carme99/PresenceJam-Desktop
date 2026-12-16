<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onDestroy } from 'svelte';
  import { t } from '#lib/i18n';
  import type { AppConfig } from '#lib/types';
  import SettingsCard from './SettingsCard.svelte';
  import SettingRow from '#lib/ui/SettingRow.svelte';
  import Switch from '#lib/ui/Switch.svelte';
  import Field from '#lib/ui/Field.svelte';
  import Select from '#lib/ui/Select.svelte';
  import Button from '#lib/ui/Button.svelte';

  interface Props {
    /** Bindable slice: the card edits `logging.*` in place. */
    logging: AppConfig['logging'];
  }

  let { logging = $bindable() }: Props = $props();

  /** Rust mirrors of `config.rs::clamp_logging` (1..=500 MB, 1..=20 files). */
  const LOG_MAX_FILE_SIZE_MB = { min: 1, max: 500 } as const;
  const LOG_KEEP_FILES = { min: 1, max: 20 } as const;
  /**
   * The wire values `config.rs::apply_log_level` matches (case-insensitively).
   * Shown verbatim: identifiers a log reader is looking for, not prose to translate.
   */
  const LOG_LEVELS = ['Off', 'Error', 'Warn', 'Info', 'Debug', 'Trace'] as const;
  const LOG_LEVEL_OPTIONS = LOG_LEVELS.map((level) => ({ value: level, label: level }));

  // Issue #979: surface in-pane via the existing `saveMessage` channel
  // (same toast the rest of this view uses) instead of a console-only
  // warning. The backend now returns a non-empty error string for a
  // missing target instead of silently dispatching a no-op spawn.
  let saveMessage = $state('');
  let saveTimeout: ReturnType<typeof setTimeout> | null = null;

  async function openLogs() {
    saveMessage = '';
    try {
      await invoke('open_logs_folder');
    } catch (e) {
      console.warn('[SETTINGS] open_logs_folder failed:', e);
      const msg = String((e as Error)?.message ?? e).slice(0, 180);
      saveMessage = msg || t('logs.openFolderError');
      saveTimeout = setTimeout(() => (saveMessage = ''), 3000);
    }
  }

  onDestroy(() => {
    if (saveTimeout !== null) clearTimeout(saveTimeout);
  });
</script>

<!-- 4.7.0 (S5): log rotation. Rust owns the file target; this card is the
     only place `logging.*` is edited. `enabled`/`log_level` take effect
     immediately (config::apply_log_level, CfgDiag#4); size and retention
     are read once when the log plugin is built, i.e. at the next launch —
     the hint says so rather than implying an immediate effect. -->
<SettingsCard title={t('settings.sectionLogging')}>
  <SettingRow label={t('settings.loggingEnabledLabel')}>
    <Switch
      id="logging-enabled"
      checked={logging.enabled}
      ariaLabel={t('settings.loggingEnabledLabel')}
      onchange={(checked) => (logging.enabled = checked)}
    />
  </SettingRow>
  <Field label={t('settings.logLevelLabel')} id="log-level">
    <Select
      id="log-level"
      ariaLabel={t('settings.logLevelLabel')}
      options={LOG_LEVEL_OPTIONS}
      value={logging.log_level}
      onchange={(value) => (logging.log_level = value)}
    />
  </Field>
  <div class="row-2">
    <Field label={t('settings.logMaxSizeLabel')} id="log-max-size">
      <input
        id="log-max-size"
        type="number"
        min={LOG_MAX_FILE_SIZE_MB.min}
        max={LOG_MAX_FILE_SIZE_MB.max}
        bind:value={logging.max_file_size_mb}
      />
    </Field>
    <Field label={t('settings.logKeepFilesLabel')} id="log-keep-files">
      <input
        id="log-keep-files"
        type="number"
        min={LOG_KEEP_FILES.min}
        max={LOG_KEEP_FILES.max}
        bind:value={logging.keep_files}
      />
    </Field>
  </div>
  <p class="hint">{t('settings.logRotationHint')}</p>
  <details class="hint-more">
    <summary>{t('settings.logRotationMore')}</summary>
    <p>{t('settings.logRotationHintMore')}</p>
  </details>
  <div class="actions-row">
    <Button variant="outline" icon="logs" onclick={openLogs}>
      {t('settings.openLogsFolder')}
    </Button>
  </div>
  {#if saveMessage}
    <p class="hint" role="status">{saveMessage}</p>
  {/if}
</SettingsCard>

<style>
  .row-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
  }
  @media (max-width: 480px) {
    .row-2 {
      grid-template-columns: 1fr;
    }
  }
  .actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
</style>
