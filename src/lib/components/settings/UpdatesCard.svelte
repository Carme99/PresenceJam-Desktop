<script lang="ts">
  import { t } from '#lib/i18n';
  import type { AppConfig } from '#lib/types';
  import SettingsCard from './SettingsCard.svelte';
  import Field from '#lib/ui/Field.svelte';
  import Select from '#lib/ui/Select.svelte';

  interface Props {
    /** Bindable slice: the card edits `updates.channel` in place. */
    updates: AppConfig['updates'];
  }

  let { updates = $bindable() }: Props = $props();

  let channelOptions = $derived([
    { value: 'stable', label: t('settings.updateChannelStable') },
    { value: 'beta', label: t('settings.updateChannelBeta') }
  ]);
</script>

<!-- 4.7.0 (issue #678): release channel the updater reads. The saved
     value is the backend's single source of truth — the banner and the
     deferred staging path both resolve it on every check. -->
<SettingsCard title={t('settings.sectionUpdates')}>
  <Field label={t('settings.updateChannelLabel')} id="update-channel">
    <Select
      id="update-channel"
      ariaLabel={t('settings.updateChannelLabel')}
      options={channelOptions}
      value={updates.channel}
      onchange={(value) => (updates.channel = value === 'beta' ? 'beta' : 'stable')}
    />
  </Field>
  <p class="hint">{t('settings.updateChannelHint')}</p>
</SettingsCard>
