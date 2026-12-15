<script lang="ts">
  import { t } from '#lib/i18n';
  import SettingsCard from './SettingsCard.svelte';
  import Button from '#lib/ui/Button.svelte';
  import Banner from '#lib/ui/Banner.svelte';

  interface Props {
    onOpenLogs: () => void;
    onOpenDiagnostics: () => void;
    onRestoreDefaults: () => void;
  }

  let { onOpenLogs, onOpenDiagnostics, onRestoreDefaults }: Props = $props();

  let confirming = $state(false);

  function confirmRestore() {
    confirming = false;
    onRestoreDefaults();
  }
</script>

<SettingsCard title={t('settings.advancedSupportTitle')}>
  <p class="hint">{t('settings.advancedSupportHint')}</p>
  <div class="action-row">
    <Button variant="outline" icon="logs" onclick={onOpenLogs}>
      {t('settings.advancedOpenLogs')}
    </Button>
    <Button variant="outline" icon="diagnostics" onclick={onOpenDiagnostics}>
      {t('settings.advancedOpenDiagnostics')}
    </Button>
  </div>
</SettingsCard>

<SettingsCard title={t('settings.restoreDefaultsTitle')}>
  <p class="hint">{t('settings.restoreDefaultsHint')}</p>
  {#if confirming}
    <Banner tone="warning" title={t('settings.restoreDefaultsTitle')}>
      {t('settings.restoreDefaultsConfirm')}
    </Banner>
    <div class="action-row">
      <Button variant="destructive" onclick={confirmRestore}>
        {t('settings.restoreDefaultsConfirmAction')}
      </Button>
      <Button variant="ghost" onclick={() => (confirming = false)}>
        {t('settings.restoreDefaultsCancel')}
      </Button>
    </div>
  {:else}
    <div class="action-row">
      <Button variant="destructive" onclick={() => (confirming = true)}>
        {t('settings.restoreDefaultsAction')}
      </Button>
    </div>
  {/if}
</SettingsCard>

<style>
  .action-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
</style>
