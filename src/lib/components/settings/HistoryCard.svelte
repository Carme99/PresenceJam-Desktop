<script lang="ts">
  import { t } from '#lib/i18n';
  import type { AppConfig } from '#lib/types';
  import SettingsCard from './SettingsCard.svelte';
  import SettingRow from '#lib/ui/SettingRow.svelte';
  import Switch from '#lib/ui/Switch.svelte';
  import Field from '#lib/ui/Field.svelte';

  interface Props {
    /** Bindable slice: the card edits `history.*` in place. */
    history: AppConfig['history'];
  }

  let { history = $bindable() }: Props = $props();

  /** Rust mirrors of `config.rs::clamp_history` (0 = no pruning, else 7..=3650). */
  const RETENTION_DAYS = { min: 0, max: 3650 } as const;
</script>

<!-- V6-12: the opt-in local listening-history store behind Stats and Wrapped.
     Off by default; the switch writes the draft and persists with Save. -->
<SettingsCard title={t('settings.historyTitle')}>
  <SettingRow label={t('settings.historyEnabledLabel')} description={t('settings.historyEnabledHint')}>
    <Switch
      id="history-enabled"
      checked={history.enabled}
      ariaLabel={t('settings.historyEnabledLabel')}
      onchange={(checked) => (history.enabled = checked)}
    />
  </SettingRow>
  <Field
    label={t('settings.historyRetentionLabel')}
    id="history-retention-days"
    hint={t('settings.historyRetentionHint')}
  >
    <input
      id="history-retention-days"
      type="number"
      aria-describedby="history-retention-days-hint"
      min={RETENTION_DAYS.min}
      max={RETENTION_DAYS.max}
      bind:value={history.retention_days}
    />
  </Field>
</SettingsCard>
