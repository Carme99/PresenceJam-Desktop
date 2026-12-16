<script lang="ts">
  import { t } from '#lib/i18n';
  import type { AppConfig } from '#lib/types';
  import { Button, Card, SettingRow, Switch } from '#lib/ui';

  interface Props {
    /** Bindable slice: the card edits the presence-gate fields on `teams.*`. */
    teams: AppConfig['teams'];
    /** Reset callback: restore shipped defaults. */
    onreset: () => void;
  }

  let { teams = $bindable(), onreset }: Props = $props();

  // #872/#873: the focus/presentation and desktop-idle probes are Windows
  // only (`platform::focus` / `platform::idle` report Unknown/None on Linux
  // and macOS). The rows stay visible so the stored policy is not hidden,
  // but they are disabled with the reason shown instead of offered as a
  // live toggle that cannot fire.
  let isWindows = $derived(
    typeof navigator !== 'undefined' && /windows|win32|win64/i.test(navigator.userAgent ?? '')
  );
</script>

<Card title={t('settings.sectionPresence')} headingLevel={2}>
  {#snippet actions()}
    <Button variant="ghost" size="sm" onclick={onreset}>{t('common.resetToDefault')}</Button>
  {/snippet}
  <div class="presence-rows">
    <SettingRow
      label={t('settings.availabilitySyncLabel')}
      description={t('settings.availabilitySyncHint')}
    >
      <Switch
        id="availability-sync"
        ariaLabel={t('settings.availabilitySyncLabel')}
        bind:checked={teams.availability_sync}
      />
    </SettingRow>
    <SettingRow
      label={t('settings.presenceGateLabel')}
      description={t('settings.presenceGateHint')}
    >
      <Switch
        id="presence-gate"
        ariaLabel={t('settings.presenceGateLabel')}
        bind:checked={teams.presence_gate}
      />
    </SettingRow>
    <!-- Findings #635/#637: the manual-status policy (ON by default) and the
         opt-in out-of-office gate, in the card the meeting/call gate lives in. -->
    <SettingRow
      label={t('settings.respectManualStatusLabel')}
      description={t('settings.respectManualStatusHint')}
    >
      <Switch
        id="respect-manual-status"
        ariaLabel={t('settings.respectManualStatusLabel')}
        bind:checked={teams.respect_manual_status}
      />
    </SettingRow>
    <SettingRow
      label={t('settings.gateOutOfOfficeLabel')}
      description={t('settings.gateOutOfOfficeHint')}
    >
      <Switch
        id="gate-out-of-office"
        ariaLabel={t('settings.gateOutOfOfficeLabel')}
        bind:checked={teams.gate_when_out_of_office}
      />
    </SettingRow>
    <!-- Issue #872: OS-level presentation gate (full-screen app, slide
         deck, Windows Focus Assist Quiet Time). OFF by default; disabled on
         Linux/macOS where the probe always returns `Unknown`. -->
    <SettingRow
      label={t('settings.gateWhenPresentingLabel')}
      description={isWindows
        ? t('settings.gateWhenPresentingHint')
        : `${t('settings.gateWhenPresentingHint')} ${t('settings.platformWindowsOnly')}`}
    >
      <Switch
        id="gate-when-presenting"
        ariaLabel={t('settings.gateWhenPresentingLabel')}
        disabled={!isWindows}
        bind:checked={teams.gate_when_presenting}
      />
    </SettingRow>
    <!-- Issue #873: desktop-idle gate. `0` (the default) keeps 4.7
         behaviour; non-zero values are clamped to 60–3600 by the
         Rust loader. The number field sits next to the toggle so the
         reason the gate fires is clear from the form. -->
    <SettingRow
      label={t('settings.idleAwayLabel')}
      description={isWindows
        ? t('settings.idleAwayHint')
        : `${t('settings.idleAwayHint')} ${t('settings.platformWindowsOnly')}`}
      for="idle-away-after-seconds"
    >
      <input
        id="idle-away-after-seconds"
        class="idle-input"
        type="number"
        min="0"
        max="3600"
        step="60"
        disabled={!isWindows}
        bind:value={teams.idle_away_after_seconds}
      />
    </SettingRow>
  </div>
</Card>

<style>
  .presence-rows {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .idle-input {
    width: 110px;
    max-width: 100%;
  }
</style>
