<script lang="ts">
  import { t, type TKey } from '#lib/i18n';
  import {
    NOTIFICATION_CLASSES,
    notificationPreferences,
    setNotificationPreference,
    type NotificationClass
  } from '#lib/stores/notifications';
  import SettingsCard from './SettingsCard.svelte';
  import SettingRow from '#lib/ui/SettingRow.svelte';
  import Switch from '#lib/ui/Switch.svelte';

  // Keys are `TKey`, so a class added on the Rust side cannot be rendered
  // with a missing dictionary entry.
  const NOTIFICATION_LABELS: Record<NotificationClass, TKey> = {
    track_change: 'settings.notificationsTrackChange',
    sync_stopped: 'settings.notificationsSyncStopped',
    auth_required: 'settings.notificationsAuthRequired',
    update_staged: 'settings.notificationsUpdateStaged'
  };

  // #675: one toggle per desktop-notification class. The store is the shared
  // state (persisted to `config.json` through `saveConfig`), so a toggle here
  // reaches the always-mounted main window. #549 still holds: the OS prompt's
  // answer decides whether a class may notify, and a denied permission must
  // not leave a checked toggle behind.
  let notificationsMessage = $state('');
  // The switches are controlled by this mirror so a refused permission can
  // put the control back where the store says it is without leaving the
  // click's optimistic flip behind (#549).
  let switchState = $state<Record<NotificationClass, boolean>>({
    track_change: false,
    sync_stopped: false,
    auth_required: false,
    update_staged: false
  });

  $effect(() => {
    for (const cls of NOTIFICATION_CLASSES) {
      const stored = $notificationPreferences[cls];
      if (switchState[cls] !== stored) switchState[cls] = stored;
    }
  });

  async function toggleNotificationClass(cls: NotificationClass, checked: boolean) {
    switchState[cls] = checked;
    const applied = await setNotificationPreference(cls, checked);
    if (!applied) {
      switchState[cls] = !checked;
      notificationsMessage = t('settings.notificationsDenied');
      return;
    }
    notificationsMessage = '';
  }
</script>

<SettingsCard title={t('settings.sectionNotifications')}>
  <div class="rows" data-no-draft>
    {#each NOTIFICATION_CLASSES as cls (cls)}
      <SettingRow label={t(NOTIFICATION_LABELS[cls])}>
        <Switch
          id={`notifications-${cls}`}
          checked={switchState[cls]}
          ariaLabel={t(NOTIFICATION_LABELS[cls])}
          onchange={(checked) => toggleNotificationClass(cls, checked)}
        />
      </SettingRow>
    {/each}
  </div>
  <p class="hint">{t('settings.notificationsHint')}</p>
  {#if notificationsMessage}
    <p class="error-message" role="alert">{notificationsMessage}</p>
  {/if}
</SettingsCard>

<style>
  .rows {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
</style>
