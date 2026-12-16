<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { tick } from 'svelte';
  import { t, WEEKDAY_KEYS, type TKey } from '#lib/i18n';
  import type { AppConfig } from '#lib/types';
  import type { TrackRuleAction } from '#lib/types-generated/TrackRuleAction';
  import SettingsCard from './SettingsCard.svelte';
  import RuleCard from '#lib/ui/RuleCard.svelte';
  import Sheet from '#lib/ui/Sheet.svelte';
  import Field from '#lib/ui/Field.svelte';
  import Select from '#lib/ui/Select.svelte';
  import Switch from '#lib/ui/Switch.svelte';
  import Button from '#lib/ui/Button.svelte';
  import IconButton from '#lib/ui/IconButton.svelte';
  import EmptyState from '#lib/ui/EmptyState.svelte';
  import Card from '#lib/ui/Card.svelte';

  interface Props {
    /** Bindable slice: the card edits `status_rules.*` in place. */
    statusRules: AppConfig['status_rules'];
    /** Manual-status pair that lives on `teams.*` but renders on this card (S4 #672). */
    pausedStatusFormat: string;
    stoppedStatusFormat: string;
    /** Whether the parent draft has unsaved edits — gates the Undo affordance. */
    isDirty: boolean;
    /** Reset callback: restore shipped defaults (rules + manual-status pair). */
    onreset: () => void;
    /** Dirty-mark callback: the parent's `markDirty` (Save gate + parked-nav store). */
    onchange: () => void;
  }

  let {
    statusRules = $bindable(),
    pausedStatusFormat = $bindable(),
    stoppedStatusFormat = $bindable(),
    isDirty,
    onreset,
    onchange
  }: Props = $props();
  // Issue #432: status-rule rows reuse the card's form rhythm — a
  // wrapping flex row for quiet-hours entries, column variant for the
  // four-field track rules.
  const MAX_RULE_STATUS_CHARS = 128;

  /**
   * The five availability/activity pairs Graph `presence: setPresence`
   * accepts. Mirrors `config.rs::PRESENCE_COMBINATIONS` — the closed set the
   * backend normalizes against — the two the docs say have no effect omitted.
   *
   * #955: the wire pair is the value; the visible text is a dictionary key, so
   * the dropdown is translated like the rest of the card.
   */
  const PRESENCE_OPTIONS: readonly {
    availability: string;
    activity: string;
    labelKey: TKey;
  }[] = [
    { availability: 'Available', activity: 'Available', labelKey: 'rules.presenceAvailable' },
    { availability: 'Busy', activity: 'InACall', labelKey: 'rules.presenceBusyCall' },
    {
      availability: 'Busy',
      activity: 'InAConferenceCall',
      labelKey: 'rules.presenceBusyConference'
    },
    { availability: 'Away', activity: 'Away', labelKey: 'rules.presenceAway' },
    {
      availability: 'DoNotDisturb',
      activity: 'Presenting',
      labelKey: 'rules.presenceDndPresenting'
    }
  ];

  let presenceOptions = $derived([
    { value: '', label: t('rules.presenceNone') },
    ...PRESENCE_OPTIONS.map((option) => ({
      value: `${option.availability}|${option.activity}`,
      label: t(option.labelKey)
    }))
  ]);

  const MATCH_KIND_KEYS: readonly { value: 'substring' | 'exact' | 'glob'; labelKey: TKey }[] = [
    { value: 'substring', labelKey: 'rules.matchKindSubstring' },
    { value: 'exact', labelKey: 'rules.matchKindExact' },
    { value: 'glob', labelKey: 'rules.matchKindGlob' }
  ];

  const ACTION_KINDS: readonly { value: string; labelKey: TKey }[] = [
    { value: 'suppress', labelKey: 'rules.actionSuppress' },
    { value: 'replace', labelKey: 'rules.actionReplace' },
    { value: 'snoozeminutes', labelKey: 'rules.actionSnoozeMinutes' },
    { value: 'profile', labelKey: 'rules.actionProfile' },
    { value: 'presence', labelKey: 'rules.actionPresence' }
  ];

  let matchKindOptions = $derived(
    MATCH_KIND_KEYS.map((kind) => ({ value: kind.value, label: t(kind.labelKey) }))
  );
  let actionKindOptions = $derived(
    ACTION_KINDS.map((kind) => ({ value: kind.value, label: t(kind.labelKey) }))
  );
  let weekdayOptions = $derived(
    [1, 2, 3, 4, 5, 6, 7].map((day) => ({ value: String(day), label: t(WEEKDAY_KEYS[day]) }))
  );

  type PresenceFields = { presence_availability: string; presence_activity: string };

  /** `"Availability|Activity"` for the row's `<select>`, `''` when unset. */
  function presenceValue(availability: string, activity: string): string {
    return availability && activity ? `${availability}|${activity}` : '';
  }

  /** Write a selected pair back, or clear BOTH fields for "don't change". */
  function applyPresenceValue(target: PresenceFields, value: string) {
    const [availability, activity] = value.split('|');
    target.presence_availability = availability ?? '';
    target.presence_activity = activity ?? '';
  }

  // Issue #432: format minutes-since-midnight as HH:MM for time inputs.
  function minutesToTime(m: number): string {
    const h = Math.floor(m / 60) % 24;
    const mm = m % 60;
    return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }
  function timeToMinutes(value: string, fallback: number): number {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) return fallback;
    const h = Math.min(23, Math.max(0, Number(match[1])));
    const mm = Math.min(59, Math.max(0, Number(match[2])));
    return h * 60 + mm;
  }

  // S4 (issue #672): a rule's window END spans 0..=1440, where 1440 is
  // the end of the day (the config default). `<input type="time">` can only
  // express 00:00–23:59, and a picked 00:00 is midnight — the same instant as
  // 1440 — so it is stored as 1440 instead of 0, which would be an empty
  // window that never matches.
  function endMinutesFromTime(value: string, fallback: number): number {
    const minutes = timeToMinutes(value, fallback % 1440);
    return minutes === 0 ? 1440 : minutes;
  }

  // S4 (issue #672): array order is priority (the first matching rule wins), so
  // the card needs a way to reorder the rules.
  function moveRule(
    rules: AppConfig['status_rules']['track_rules'],
    index: number,
    delta: number
  ): void {
    const target = index + delta;
    if (target < 0 || target >= rules.length) return;
    const [moved] = rules.splice(index, 1);
    if (moved === undefined) return;
    rules.splice(target, 0, moved);
    onchange();
  }

  // #981: removing a quiet-hours row or a track rule is reversible. The
  // pending removal holds the entry object itself (spliced out of the proxy
  // array, not copied) and the index it came from, so Undo re-inserts the very
  // same values at the very same position instead of an empty row.
  type QuietHoursEntry = AppConfig['status_rules']['quiet_hours'][number];
  type TrackRule = AppConfig['status_rules']['track_rules'][number];
  type PendingRemoval =
    | { list: 'quiet_hours'; index: number; entry: QuietHoursEntry }
    | { list: 'track_rules'; index: number; entry: TrackRule };
  // Only the most recent removal is undoable; removing again replaces it.
  let pendingRemoval = $state<PendingRemoval | null>(null);

  function removeQuietHours(index: number): void {
    const list = statusRules.quiet_hours;
    const entry = list[index];
    if (entry === undefined) return;
    pendingRemoval = { list: 'quiet_hours', index, entry };
    list.splice(index, 1);
    onchange();
  }

  function removeTrackRule(index: number): void {
    const list = statusRules.track_rules;
    const entry = list[index];
    if (entry === undefined) return;
    pendingRemoval = { list: 'track_rules', index, entry };
    list.splice(index, 1);
    onchange();
  }

  /** #981: put the entry back where it was, then move focus onto it. */
  async function undoRemove(): Promise<void> {
    const pending = pendingRemoval;
    if (pending === null) return;
    if (pending.list === 'quiet_hours') {
      statusRules.quiet_hours.splice(pending.index, 0, pending.entry);
    } else {
      statusRules.track_rules.splice(pending.index, 0, pending.entry);
    }
    pendingRemoval = null;
    onchange();
    // The restored row is the same DOM position it held before, so focus goes
    // there rather than back to the top of the form: keyboard and screen-reader
    // users land on the row they just recovered instead of losing their place.
    await tick();
    document
      .querySelector<HTMLElement>(
        `[data-rule-list="${pending.list}"][data-rule-index="${pending.index}"]`
      )
      ?.querySelector<HTMLElement>('input, select, button')
      ?.focus();
  }

  /** #981: the removal is committed — nothing left to undo. */
  export function commitRemoval(): void {
    pendingRemoval = null;
  }

  /** #981: the draft was abandoned — its pending removal goes with it. */
  export function clearRemoval(): void {
    pendingRemoval = null;
  }

  // -----------------------------------------------------------------
  // V6-06: compact RuleCard summaries with an editor Sheet.
  // -----------------------------------------------------------------

  type QuietEditor = { kind: 'quiet'; index: number | null; draft: QuietHoursEntry };
  type TrackEditor = { kind: 'track'; index: number | null; draft: TrackRule };
  let editor = $state<QuietEditor | TrackEditor | null>(null);

  function newQuietEntry(): QuietHoursEntry {
    return {
      enabled: true,
      start_minutes: 1320,
      end_minutes: 420,
      days: [],
      replacement_status: '',
      presence_availability: '',
      presence_activity: '',
      pause_polling: false
    };
  }

  function newTrackRule(): TrackRule {
    return {
      enabled: false,
      artist_substring: '',
      track_substring: '',
      match_kind: 'substring',
      album_substring: '',
      show_substring: '',
      device_substring: '',
      playlist_uri: '',
      min_duration_seconds: 0,
      negate: false,
      replacement_status: '',
      presence_availability: '',
      presence_activity: '',
      action: { kind: 'suppress' },
      days: [],
      start_minutes: 0,
      end_minutes: 1440
    };
  }

  function cloneDraft<T>(value: T): T {
    return structuredClone($state.snapshot(value)) as T;
  }

  function openNewQuietHours(): void {
    editor = { kind: 'quiet', index: null, draft: newQuietEntry() };
  }

  function openQuietHoursEditor(index: number): void {
    const entry = statusRules.quiet_hours[index];
    if (entry === undefined) return;
    editor = { kind: 'quiet', index, draft: cloneDraft(entry) };
  }

  function openNewTrackRule(): void {
    editor = { kind: 'track', index: null, draft: newTrackRule() };
  }

  function openTrackRuleEditor(index: number): void {
    const rule = statusRules.track_rules[index];
    if (rule === undefined) return;
    editor = { kind: 'track', index, draft: cloneDraft(rule) };
  }

  function closeEditor(): void {
    editor = null;
  }

  /** Commit the editor draft into the list and mark the draft dirty. */
  function applyEditor(): void {
    const current = editor;
    if (current === null) return;
    if (current.kind === 'quiet') {
      const entry = cloneDraft(current.draft);
      // Validation: never store an inert 00:00–00:00 window — that is the
      // whole day (0..1440), the same mapping the time picker uses.
      if (entry.start_minutes === 0 && entry.end_minutes === 0) entry.end_minutes = 1440;
      if (current.index === null) statusRules.quiet_hours.push(entry);
      else statusRules.quiet_hours[current.index] = entry;
    } else {
      const rule = cloneDraft(current.draft);
      if (rule.start_minutes === 0 && rule.end_minutes === 0) rule.end_minutes = 1440;
      if (current.index === null) statusRules.track_rules.push(rule);
      else statusRules.track_rules[current.index] = rule;
    }
    editor = null;
    onchange();
  }

  let editorTitle = $derived(
    editor === null
      ? ''
      : editor.kind === 'quiet'
        ? t(editor.index === null ? 'rules.editorAddQuietTitle' : 'rules.editorEditQuietTitle')
        : t(editor.index === null ? 'rules.editorAddTrackRuleTitle' : 'rules.editorEditTrackRuleTitle')
  );

  function daysSummary(days: number[]): string {
    if (days.length === 0) return t('rules.dayEveryDay');
    return days.map((day) => t(WEEKDAY_KEYS[day])).join(', ');
  }

  function quietTitle(entry: QuietHoursEntry): string {
    return `${minutesToTime(entry.start_minutes)}–${minutesToTime(entry.end_minutes)}`;
  }

  function quietDescription(entry: QuietHoursEntry): string {
    const parts = [daysSummary(entry.days)];
    if (entry.pause_polling) parts.push(t('rules.pausePollingLabel'));
    if (entry.replacement_status.trim().length > 0) parts.push(entry.replacement_status.trim());
    return parts.join(' · ');
  }

  function trackActionLabel(action: unknown): string {
    const kind = (action as { kind?: string } | null)?.kind ?? 'suppress';
    const found = ACTION_KINDS.find((entry) => entry.value === kind);
    return t(found?.labelKey ?? 'rules.actionSuppress');
  }

  function trackTitle(rule: TrackRule): string {
    const bits = [rule.artist_substring, rule.track_substring]
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    return bits.length > 0 ? bits.join(' · ') : t('rules.untitledTrackRule');
  }

  function trackDescription(rule: TrackRule): string {
    const parts = [trackActionLabel(rule.action)];
    const windowStart = minutesToTime(rule.start_minutes);
    const windowEnd = minutesToTime(rule.end_minutes);
    if (rule.days.length > 0) parts.push(daysSummary(rule.days));
    if (rule.start_minutes !== 0 || rule.end_minutes !== 1440) {
      parts.push(`${windowStart}–${windowEnd}`);
    }
    return parts.join(' · ');
  }

  function actionKind(rule: TrackRule): string {
    return (rule.action as { kind?: string } | null)?.kind ?? 'suppress';
  }

  function toggleDay(target: { days: number[] }, day: number, on: boolean): void {
    target.days = on
      ? [...target.days, day].filter((d, i, all) => all.indexOf(d) === i).sort((a, b) => a - b)
      : target.days.filter((d) => d !== day);
  }

  // -----------------------------------------------------------------
  // Issue #876: Outlook "Work hours" import.
  // -----------------------------------------------------------------

  interface WorkingHoursImportEntry {
    enabled: boolean;
    start_minutes: number;
    end_minutes: number;
    days: number[];
    replacement_status: string;
    presence_availability: string;
    presence_activity: string;
    pause_polling: boolean;
  }

  interface WorkingHoursImportWorking {
    start_minutes: number;
    end_minutes: number;
    days: number[];
    time_zone_offset_minutes: number;
  }

  interface WorkingHoursImportPreview {
    entries: WorkingHoursImportEntry[];
    working: WorkingHoursImportWorking | null;
    message: string | null;
  }

  let workingHoursPreview = $state<WorkingHoursImportPreview | null>(null);
  let workingHoursReplaceExisting = $state(true);
  let workingHoursBusy = $state(false);
  let workingHoursError = $state('');

  // Issue #868: dry-run tester state.
  interface RuleTestSynthetic {
    artist: string;
    track: string;
    album: string;
    show: string;
    device: string;
    playlist_uri: string;
    duration_ms: number;
    weekday: number;
  }
  interface RuleTestStep {
    index: number;
    enabled: boolean;
    matched: boolean;
    reason: string | null;
    negated: boolean;
    action: unknown;
    match_kind: 'substring' | 'exact' | 'glob';
  }
  interface RuleTestResult {
    matched_index: number | null;
    summary: string;
    reason_chain: RuleTestStep[];
    synthetic_track: RuleTestSynthetic;
    now_minutes: number;
    weekday: number;
  }
  let ruleTest = $state<RuleTestSynthetic>({
    artist: '',
    track: '',
    album: '',
    show: '',
    device: '',
    playlist_uri: '',
    duration_ms: 0,
    weekday: 1
  });
  let ruleTestDurationInput = $state('');
  let ruleTestMinuteInput = $state('12:00');
  let ruleTestRunning = $state(false);
  let ruleTestResult = $state<RuleTestResult | null>(null);
  let ruleTestError = $state('');

  function parseDurationToMs(value: string): number {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const parts = trimmed.split(':');
    if (parts.length === 2) {
      const minutes = parseInt(parts[0], 10);
      const seconds = parseInt(parts[1], 10);
      if (Number.isFinite(minutes) && Number.isFinite(seconds) && minutes >= 0 && seconds >= 0) {
        return (minutes * 60 + seconds) * 1000;
      }
    }
    const single = parseInt(trimmed, 10);
    if (Number.isFinite(single) && single >= 0) {
      return single * 1000;
    }
    return 0;
  }

  function parseMinuteInputToNumber(value: string): number {
    if (!value) return 0;
    const parts = value.split(':');
    if (parts.length !== 2) return 0;
    const hours = parseInt(parts[0], 10);
    const minutes = parseInt(parts[1], 10);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
    return Math.max(0, Math.min(1439, hours * 60 + minutes));
  }

  // Issue #868: factory for the rule `action` discriminated union.
  function actionForKind(kind: string): TrackRuleAction {
    switch (kind) {
      case 'replace':
        return { kind: 'replace', status: '' };
      case 'snoozeminutes':
        return { kind: 'snoozeminutes', value: 30 };
      case 'profile':
        return { kind: 'profile', id: '' };
      case 'presence':
        return { kind: 'presence', availability: '', activity: '' };
      default:
        return { kind: 'suppress' };
    }
  }

  async function runRuleTest() {
    ruleTestError = '';
    ruleTestRunning = true;
    try {
      const now_minutes = parseMinuteInputToNumber(ruleTestMinuteInput);
      const synthetic = {
        ...ruleTest,
        duration_ms: parseDurationToMs(ruleTestDurationInput)
      };
      const result = (await invoke('explain_rules', {
        nowMinutes: now_minutes,
        weekday: ruleTest.weekday,
        syntheticTrack: synthetic
      })) as RuleTestResult;
      ruleTestResult = result;
    } catch (e) {
      ruleTestError = typeof e === 'string' ? e : t('common.retry');
    } finally {
      ruleTestRunning = false;
    }
  }

  async function requestWorkingHoursPreview() {
    workingHoursError = '';
    workingHoursBusy = true;
    try {
      const preview = (await invoke('import_working_hours')) as WorkingHoursImportPreview;
      workingHoursPreview = preview;
      if (preview.message) {
        workingHoursError = preview.message;
      }
    } catch (e) {
      workingHoursError = typeof e === 'string' ? e : t('common.retry');
    } finally {
      workingHoursBusy = false;
    }
  }

  function cancelWorkingHoursPreview() {
    workingHoursPreview = null;
    workingHoursError = '';
    workingHoursReplaceExisting = true;
  }

  function applyWorkingHoursPreview() {
    const preview = workingHoursPreview;
    if (!preview) return;
    const existing = statusRules.quiet_hours;
    const incoming = preview.entries.map((entry) => ({
      enabled: entry.enabled,
      start_minutes: entry.start_minutes,
      end_minutes: entry.end_minutes,
      days: [...entry.days].sort((a, b) => a - b),
      replacement_status: entry.replacement_status ?? '',
      presence_availability: entry.presence_availability ?? '',
      presence_activity: entry.presence_activity ?? '',
      pause_polling: entry.pause_polling ?? false
    }));
    statusRules.quiet_hours = workingHoursReplaceExisting
      ? incoming
      : [...existing, ...incoming];
    workingHoursPreview = null;
    workingHoursReplaceExisting = true;
    onchange();
  }

  /** Issue #876: one short, translated line per preview entry. */
  function previewEntryLine(entry: WorkingHoursImportEntry, _idx: number): string {
    const days =
      entry.days.length === 0
        ? t('rules.dayEveryDay')
        : entry.days.map((d) => t(WEEKDAY_KEYS[d])).join(', ');
    return `${days} · ${minutesToTime(entry.start_minutes)}–${minutesToTime(entry.end_minutes)}`;
  }

  /** Issue #876: the "Outlook reports ..." hint line above the entry list. */
  function formatWorkingHoursSummary(working: WorkingHoursImportWorking): string {
    if (working.days.length === 0) return t('rules.importWorkingHoursDaysAllOff');
    const days = working.days.map((d) => t(WEEKDAY_KEYS[d])).join(', ');
    return t('rules.importWorkingHoursDaysLabel', {
      days,
      start: minutesToTime(working.start_minutes),
      end: minutesToTime(working.end_minutes)
    });
  }
</script>

<SettingsCard title={t('rules.sectionTitle')} resetLabel={t('common.resetToDefault')} {onreset}>
  {#snippet actions()}
    <!-- #981: the card header is where a removal is announced and taken
         back. It lives here, not on each row, because a row that was just
         removed is by definition not on screen to host its own control. -->
    {#if pendingRemoval !== null && isDirty}
      <Button variant="ghost" size="sm" onclick={undoRemove}>{t('rules.undoRemove')}</Button>
    {/if}
  {/snippet}
  <p class="hint">{t('rules.sectionHint')}</p>
  {#if statusRules == null}
    <p class="hint">{t('rules.noQuietHours')}</p>
  {:else}
    <!-- Quiet hours -->
    <section class="rules-block" aria-labelledby="rules-quiet-heading">
      <header class="block-header">
        <div class="block-heading">
          <h3 id="rules-quiet-heading">{t('rules.quietHoursLabel')}</h3>
          <p class="hint">{t('rules.quietWindowHint')}</p>
          <details class="hint-more">
            <summary>{t('rules.quietHoursMore')}</summary>
            <p>{t('rules.quietWindowHintMore')}</p>
          </details>
        </div>
        <div class="block-actions">
          <Button variant="outline" size="sm" icon="plus" onclick={openNewQuietHours}>
            {t('rules.addQuietHours')}
          </Button>
        </div>
      </header>
      {#if statusRules.quiet_hours.length === 0}
        <EmptyState small title={t('rules.noQuietHours')} />
      {:else}
        <div class="rule-cards">
          {#each statusRules.quiet_hours as entry, i}
            <!-- #746: the ordinal is appended so two rows are not announced under
                 the same group name; the label keys carry no `{n}` placeholder. -->
            <div
              class="rule-item"
              role="group"
              aria-label={`${t('rules.quietHoursLabel')} ${i + 1}`}
              data-rule-list="quiet_hours"
              data-rule-index={i}
            >
              <RuleCard
                title={quietTitle(entry)}
                description={quietDescription(entry)}
                enabled={entry.enabled}
                toggleLabel={t('rules.ruleEnabled')}
                onToggle={(next) => {
                  entry.enabled = next;
                  onchange();
                }}
                editable={true}
                editLabel={t('rules.editRule')}
                onedit={() => openQuietHoursEditor(i)}
                deletable={true}
                deleteLabel={t('rules.removeRule')}
                ondelete={() => removeQuietHours(i)}
              />
            </div>
          {/each}
        </div>
      {/if}
      <!-- Issue #876: Outlook "Work hours" import. The button fires a
           `import_working_hours` IPC call (issue #876 reads Graph
           `mailboxSettings.workingHours`, returns a list of
           `QuietHoursEntry` candidates). The preview renders below so
           the user can see and reject the new rules before they
           overwrite the existing quiet_hours table. -->
      <div class="import-row">
        <Button
          variant="ghost"
          size="sm"
          onclick={requestWorkingHoursPreview}
          disabled={workingHoursBusy}>{t('rules.importWorkingHours')}</Button
        >
        <span class="hint">{t('rules.importWorkingHoursHint')}</span>
      </div>
      {#if workingHoursError}
        <p class="hint error" role="status">{workingHoursError}</p>
      {/if}
      {#if workingHoursPreview && workingHoursPreview.entries.length > 0}
        <Card padding="sm" tone="inset">
          <div
            class="import-preview"
            role="group"
            aria-label={t('rules.importWorkingHoursPreviewTitle')}
          >
            <span class="block-label">{t('rules.importWorkingHoursPreviewTitle')}</span>
            {#if workingHoursPreview.working}
              <p class="hint">{formatWorkingHoursSummary(workingHoursPreview.working)}</p>
            {/if}
            <ol class="hint preview-list">
              {#each workingHoursPreview.entries as entry, idx}
                <li>
                  {previewEntryLine(entry, idx)}
                </li>
              {/each}
            </ol>
            <Switch
              checked={workingHoursReplaceExisting}
              label={t('rules.importWorkingHoursReplace')}
              description={t('rules.importWorkingHoursReplaceHint')}
              onchange={(checked) => (workingHoursReplaceExisting = checked)}
            />
            <div class="block-actions">
              <Button variant="outline" size="sm" onclick={applyWorkingHoursPreview}>
                {t('rules.importWorkingHoursApply')}
              </Button>
              <Button variant="ghost" size="sm" onclick={cancelWorkingHoursPreview}>
                {t('rules.importWorkingHoursCancel')}
              </Button>
            </div>
          </div>
        </Card>
      {/if}
    </section>

    <!-- Track rules -->
    <section class="rules-block" aria-labelledby="rules-track-heading">
      <header class="block-header">
        <div class="block-heading">
          <h3 id="rules-track-heading">{t('rules.trackRulesLabel')}</h3>
          <p class="hint">{t('rules.trackRulesOrderHint')}</p>
          <details class="hint-more">
            <summary>{t('rules.trackRulesMore')}</summary>
            <p>{t('rules.trackRulesOrderHintMore')}</p>
          </details>
        </div>
        <div class="block-actions">
          <Button variant="outline" size="sm" icon="plus" onclick={openNewTrackRule}>
            {t('rules.addTrackRule')}
          </Button>
        </div>
      </header>
      {#if statusRules.track_rules.length === 0}
        <EmptyState small title={t('rules.noTrackRules')} />
      {:else}
        <div class="rule-cards">
          {#each statusRules.track_rules as rule, j}
            <!-- #746: same ordinal as the Move up/down buttons below. -->
            <div
              class="rule-item"
              role="group"
              aria-label={`${t('rules.trackRulesLabel')} ${j + 1}`}
              data-rule-list="track_rules"
              data-rule-index={j}
            >
              <RuleCard
                title={trackTitle(rule)}
                description={trackDescription(rule)}
                enabled={rule.enabled}
                toggleLabel={t('rules.ruleEnabled')}
                onToggle={(next) => {
                  rule.enabled = next;
                  onchange();
                }}
                editable={true}
                editLabel={t('rules.editRule')}
                onedit={() => openTrackRuleEditor(j)}
                deletable={true}
                deleteLabel={t('rules.removeRule')}
                ondelete={() => removeTrackRule(j)}
              >
                <div class="rule-order">
                  <IconButton
                    icon="arrow-up"
                    label={t('rules.moveRuleUp', { n: j + 1 })}
                    size="sm"
                    disabled={j === 0}
                    onclick={() => moveRule(statusRules.track_rules, j, -1)}
                  />
                  <IconButton
                    icon="arrow-down"
                    label={t('rules.moveRuleDown', { n: j + 1 })}
                    size="sm"
                    disabled={j === statusRules.track_rules.length - 1}
                    onclick={() => moveRule(statusRules.track_rules, j, 1)}
                  />
                </div>
              </RuleCard>
            </div>
          {/each}
        </div>
      {/if}
      <!-- Issue #868: dry-run tester for the live track-rule walker. The
           user types a synthetic track / minute / weekday and we invoke
           `explain_rules`, which runs the same matcher the live
           `process_track` path uses. -->
      <Card padding="md" tone="inset">
        <div class="rule-test" role="group" aria-label={t('rules.testTitle')}>
          <h4 class="block-label">{t('rules.testTitle')}</h4>
          <p class="hint">{t('rules.testHint')}</p>
          <div class="test-grid">
            <Field label={t('rules.testArtistLabel')} id="rule-test-artist">
              <input
                id="rule-test-artist"
                type="text"
                placeholder={t('rules.testArtistLabel')}
                aria-label={t('rules.testArtistLabel')}
                bind:value={ruleTest.artist}
              />
            </Field>
            <Field label={t('rules.testTrackLabel')} id="rule-test-track">
              <input
                id="rule-test-track"
                type="text"
                placeholder={t('rules.testTrackLabel')}
                aria-label={t('rules.testTrackLabel')}
                bind:value={ruleTest.track}
              />
            </Field>
            <Field label={t('rules.testAlbumLabel')} id="rule-test-album">
              <input
                id="rule-test-album"
                type="text"
                placeholder={t('rules.testAlbumLabel')}
                aria-label={t('rules.testAlbumLabel')}
                bind:value={ruleTest.album}
              />
            </Field>
            <Field label={t('rules.testShowLabel')} id="rule-test-show">
              <input
                id="rule-test-show"
                type="text"
                placeholder={t('rules.testShowLabel')}
                aria-label={t('rules.testShowLabel')}
                bind:value={ruleTest.show}
              />
            </Field>
            <Field label={t('rules.testDeviceLabel')} id="rule-test-device">
              <input
                id="rule-test-device"
                type="text"
                placeholder={t('rules.testDeviceLabel')}
                aria-label={t('rules.testDeviceLabel')}
                bind:value={ruleTest.device}
              />
            </Field>
            <Field label={t('rules.testPlaylistLabel')} id="rule-test-playlist">
              <input
                id="rule-test-playlist"
                type="text"
                placeholder={t('rules.testPlaylistLabel')}
                aria-label={t('rules.testPlaylistLabel')}
                bind:value={ruleTest.playlist_uri}
              />
            </Field>
            <Field label={t('rules.testDurationLabel')} id="rule-test-duration">
              <input
                id="rule-test-duration"
                type="text"
                placeholder={t('rules.testDurationLabel')}
                aria-label={t('rules.testDurationLabel')}
                bind:value={ruleTestDurationInput}
              />
            </Field>
            <Field label={t('rules.testWeekdayLabel')} id="rule-test-weekday">
              <Select
                id="rule-test-weekday"
                ariaLabel={t('rules.testWeekdayLabel')}
                options={weekdayOptions}
                value={String(ruleTest.weekday)}
                onchange={(value) => (ruleTest.weekday = Number(value))}
              />
            </Field>
            <Field label={t('rules.testMinuteLabel')} id="rule-test-minute">
              <input
                id="rule-test-minute"
                type="time"
                aria-label={t('rules.testMinuteLabel')}
                bind:value={ruleTestMinuteInput}
              />
            </Field>
          </div>
          <div class="block-actions">
            <Button
              variant="outline"
              size="sm"
              onclick={runRuleTest}
              disabled={ruleTestRunning}
              loading={ruleTestRunning}
            >
              {ruleTestRunning ? t('rules.testRunning') : t('rules.testRun')}
            </Button>
          </div>
          {#if ruleTestError}
            <p class="hint error" role="status">{ruleTestError}</p>
          {/if}
          {#if ruleTestResult}
            <p class="hint" role="status">
              {#if ruleTestResult.matched_index !== null && ruleTestResult.matched_index !== undefined}
                {t('rules.testSummaryRuleMatched', {
                  index: ruleTestResult.matched_index + 1,
                  summary: ruleTestResult.summary
                })}
              {:else}
                {t('rules.testSummaryNoMatch')}
              {/if}
            </p>
            <ol class="rule-test-chain">
              {#each ruleTestResult.reason_chain as step, stepIdx}
                <li class:matched={step.matched}>
                  <strong>{`#${stepIdx + 1}`}</strong>
                  {' — '}
                  {step.matched ? t('rules.testStepMatched') : t('rules.testStepNotMatched')}
                  {#if step.reason}
                    <span class="reason">{t('rules.testStepReason', { reason: step.reason })}</span>
                  {/if}
                  {#if step.negated}
                    <span class="reason">{t('rules.testStepNegated')}</span>
                  {/if}
                </li>
              {/each}
            </ol>
          {/if}
        </div>
      </Card>
    </section>

    <!-- Manual status texts -->
    <section class="rules-block" aria-labelledby="rules-manual-heading">
      <header class="block-header">
        <div class="block-heading">
          <h3 id="rules-manual-heading">{t('rules.manualStatusLabel')}</h3>
          <p class="hint">{t('rules.manualStatusHint')}</p>
        </div>
      </header>
      <div class="editor-row-2">
        <Field label={t('rules.pausedStatusLabel')} id="paused-status-format">
          <input
            id="paused-status-format"
            type="text"
            bind:value={pausedStatusFormat}
            maxlength={MAX_RULE_STATUS_CHARS}
            placeholder={t('rules.pausedStatusPlaceholder')}
            aria-label={t('rules.pausedStatusPlaceholder')}
          />
        </Field>
        <Field label={t('rules.stoppedStatusLabel')} id="stopped-status-format">
          <input
            id="stopped-status-format"
            type="text"
            bind:value={stoppedStatusFormat}
            maxlength={MAX_RULE_STATUS_CHARS}
            placeholder={t('rules.stoppedStatusPlaceholder')}
            aria-label={t('rules.stoppedStatusPlaceholder')}
          />
        </Field>
      </div>
    </section>
  {/if}
</SettingsCard>

<Sheet
  open={editor !== null}
  title={editorTitle}
  closeLabel={t('rules.editorClose')}
  onclose={closeEditor}
>
  {#snippet footer()}
    <Button variant="ghost" onclick={closeEditor}>{t('rules.editorCancel')}</Button>
    <Button variant="primary" onclick={applyEditor}>{t('rules.editorApply')}</Button>
  {/snippet}
  {#if editor !== null && editor.kind === 'quiet'}
    {@const q = editor.draft}
    <div class="editor-form" data-no-draft>
      <Switch
        id="quiet-enabled"
        checked={q.enabled}
        label={t('rules.ruleEnabled')}
        ariaLabel={t('rules.ruleEnabled')}
        onchange={(checked) => (q.enabled = checked)}
      />
      <div class="editor-row-2">
        <Field label={t('rules.quietStart')} id="quiet-start">
          <input
            id="quiet-start"
            type="time"
            aria-label={t('rules.quietStart')}
            value={minutesToTime(q.start_minutes)}
            onchange={(e) => {
              q.start_minutes = timeToMinutes(
                (e.currentTarget as HTMLInputElement).value,
                q.start_minutes
              );
            }}
          />
        </Field>
        <Field label={t('rules.quietEnd')} id="quiet-end">
          <!-- S4 (issue #672): the same `00:00`-means-midnight mapping the
               track-rule window uses, so the picker can never save a
               silently inert `00:00–00:00` quiet window. -->
          <input
            id="quiet-end"
            type="time"
            aria-label={t('rules.quietEnd')}
            value={minutesToTime(q.end_minutes)}
            onchange={(e) => {
              q.end_minutes = endMinutesFromTime(
                (e.currentTarget as HTMLInputElement).value,
                q.end_minutes
              );
            }}
          />
        </Field>
      </div>
      <div class="field-group">
        <span class="field-label">{t('rules.quietDays')}</span>
        <div class="days-row" role="group" aria-label={t('rules.quietDays')}>
          {#each [1, 2, 3, 4, 5, 6, 7] as day}
            <label class="day-check">
              <input
                type="checkbox"
                checked={q.days.includes(day)}
                onchange={(e) => toggleDay(q, day, (e.currentTarget as HTMLInputElement).checked)}
              />
              <span>{t(WEEKDAY_KEYS[day])}</span>
            </label>
          {/each}
        </div>
      </div>
      <Switch
        id="quiet-pause-polling"
        checked={q.pause_polling}
        label={t('rules.pausePollingLabel')}
        description={t('rules.pausePollingHint')}
        onchange={(checked) => (q.pause_polling = checked)}
      />
      <Field label={t('rules.replacementLabel')} id="quiet-replacement">
        <input
          id="quiet-replacement"
          type="text"
          bind:value={q.replacement_status}
          maxlength={MAX_RULE_STATUS_CHARS}
          placeholder={t('rules.replacementPlaceholder')}
          aria-label={t('rules.replacementPlaceholder')}
        />
      </Field>
      {#if q.replacement_status.length >= MAX_RULE_STATUS_CHARS}
        <p class="clamp-hint" role="status">
          {t('rules.replacementClampHint', { max: MAX_RULE_STATUS_CHARS })}
        </p>
      {/if}
      <Field label={t('rules.presenceLabel')} hint={t('rules.presenceHint')} id="quiet-presence">
        <Select
          id="quiet-presence"
          ariaLabel={t('rules.presenceLabel')}
          options={presenceOptions}
          value={presenceValue(q.presence_availability, q.presence_activity)}
          onchange={(value) => applyPresenceValue(q, value)}
        />
      </Field>
    </div>
  {:else if editor !== null && editor.kind === 'track'}
    {@const r = editor.draft}
    <div class="editor-form" data-no-draft>
      <div class="editor-switches">
        <Switch
          id="track-enabled"
          checked={r.enabled}
          label={t('rules.ruleEnabled')}
          ariaLabel={t('rules.ruleEnabled')}
          onchange={(checked) => (r.enabled = checked)}
        />
        <Switch
          id="track-negate"
          checked={r.negate}
          label={t('rules.negateLabel')}
          onchange={(checked) => (r.negate = checked)}
        />
      </div>
      <div class="editor-row-2">
        <Field label={t('rules.artistPlaceholder')} id="track-artist">
          <input
            id="track-artist"
            type="text"
            bind:value={r.artist_substring}
            placeholder={t('rules.artistPlaceholder')}
            aria-label={t('rules.artistPlaceholder')}
          />
        </Field>
        <Field label={t('rules.trackPlaceholder')} id="track-title">
          <input
            id="track-title"
            type="text"
            bind:value={r.track_substring}
            placeholder={t('rules.trackPlaceholder')}
            aria-label={t('rules.trackPlaceholder')}
          />
        </Field>
      </div>
      <div class="editor-row-2">
        <Field label={t('rules.albumSubstringLabel')} id="track-album">
          <input
            id="track-album"
            type="text"
            placeholder={t('rules.albumSubstringLabel')}
            aria-label={t('rules.albumSubstringLabel')}
            bind:value={r.album_substring}
          />
        </Field>
        <Field label={t('rules.showSubstringLabel')} id="track-show">
          <input
            id="track-show"
            type="text"
            placeholder={t('rules.showSubstringLabel')}
            aria-label={t('rules.showSubstringLabel')}
            bind:value={r.show_substring}
          />
        </Field>
      </div>
      <div class="editor-row-2">
        <Field label={t('rules.deviceSubstringLabel')} id="track-device">
          <input
            id="track-device"
            type="text"
            placeholder={t('rules.deviceSubstringLabel')}
            aria-label={t('rules.deviceSubstringLabel')}
            bind:value={r.device_substring}
          />
        </Field>
        <Field label={t('rules.playlistUriLabel')} id="track-playlist">
          <input
            id="track-playlist"
            type="text"
            placeholder={t('rules.playlistUriLabel')}
            aria-label={t('rules.playlistUriLabel')}
            bind:value={r.playlist_uri}
          />
        </Field>
      </div>
      <div class="editor-row-2">
        <Field label={t('rules.matchKindLabel')} id="track-match-kind">
          <Select
            id="track-match-kind"
            ariaLabel={t('rules.matchKindLabel')}
            options={matchKindOptions}
            value={r.match_kind ?? 'substring'}
            onchange={(value) => {
              r.match_kind = value as 'substring' | 'exact' | 'glob';
            }}
          />
        </Field>
        <Field label={t('rules.minDurationLabel')} id="track-min-duration">
          <input
            id="track-min-duration"
            type="number"
            min="0"
            placeholder={t('rules.minDurationLabel')}
            aria-label={t('rules.minDurationLabel')}
            value={r.min_duration_seconds ?? 0}
            onchange={(e) => {
              r.min_duration_seconds = Math.max(
                0,
                parseInt((e.currentTarget as HTMLInputElement).value, 10) || 0
              );
            }}
          />
        </Field>
      </div>
      <Field label={t('rules.replacementLabel')} id="track-replacement">
        <input
          id="track-replacement"
          type="text"
          bind:value={r.replacement_status}
          maxlength={MAX_RULE_STATUS_CHARS}
          placeholder={t('rules.replacementPlaceholder')}
          aria-label={t('rules.replacementPlaceholder')}
        />
      </Field>
      {#if r.replacement_status.length >= MAX_RULE_STATUS_CHARS}
        <p class="clamp-hint" role="status">
          {t('rules.replacementClampHint', { max: MAX_RULE_STATUS_CHARS })}
        </p>
      {/if}
      <Field label={t('rules.presenceLabel')} hint={t('rules.presenceHint')} id="track-presence">
        <Select
          id="track-presence"
          ariaLabel={t('rules.presenceLabel')}
          options={presenceOptions}
          value={presenceValue(r.presence_availability, r.presence_activity)}
          onchange={(value) => applyPresenceValue(r, value)}
        />
      </Field>
      <!-- S4 (issue #672): the rule's own window. -->
      <div class="editor-row-2">
        <Field label={t('rules.ruleStart')} id="track-start">
          <input
            id="track-start"
            type="time"
            aria-label={t('rules.ruleStart')}
            value={minutesToTime(r.start_minutes)}
            onchange={(e) => {
              r.start_minutes = timeToMinutes(
                (e.currentTarget as HTMLInputElement).value,
                r.start_minutes
              );
            }}
          />
        </Field>
        <Field label={t('rules.ruleEnd')} id="track-end">
          <input
            id="track-end"
            type="time"
            aria-label={t('rules.ruleEnd')}
            value={minutesToTime(r.end_minutes)}
            onchange={(e) => {
              r.end_minutes = endMinutesFromTime(
                (e.currentTarget as HTMLInputElement).value,
                r.end_minutes
              );
            }}
          />
        </Field>
      </div>
      <div class="field-group">
        <span class="field-label">{t('rules.ruleDays')}</span>
        <div class="days-row" role="group" aria-label={t('rules.ruleDays')}>
          {#each [1, 2, 3, 4, 5, 6, 7] as day}
            <label class="day-check">
              <input
                type="checkbox"
                checked={r.days.includes(day)}
                onchange={(e) => toggleDay(r, day, (e.currentTarget as HTMLInputElement).checked)}
              />
              <span>{t(WEEKDAY_KEYS[day])}</span>
            </label>
          {/each}
        </div>
      </div>
      <!-- Issue #868: action surface. -->
      <Field label={t('rules.actionLabel')} id="track-action">
        <Select
          id="track-action"
          ariaLabel={t('rules.actionLabel')}
          options={actionKindOptions}
          value={actionKind(r)}
          onchange={(value) => {
            r.action = actionForKind(value);
          }}
        />
      </Field>
      {#if actionKind(r) === 'replace'}
        <Field label={t('rules.actionReplace')} id="track-action-replace">
          <input
            id="track-action-replace"
            type="text"
            placeholder={t('rules.actionReplaceStatusPlaceholder')}
            aria-label={t('rules.actionReplaceStatusPlaceholder')}
            value={(r.action as { status?: string }).status ?? ''}
            oninput={(e) => {
              r.action = {
                kind: 'replace',
                status: (e.currentTarget as HTMLInputElement).value
              };
            }}
          />
        </Field>
      {/if}
      {#if actionKind(r) === 'snoozeminutes'}
        <Field label={t('rules.actionSnoozeMinutes')} id="track-action-snooze">
          <input
            id="track-action-snooze"
            type="number"
            min="1"
            placeholder={t('rules.actionSnoozePlaceholder')}
            aria-label={t('rules.actionSnoozePlaceholder')}
            value={(r.action as { value?: number }).value ?? 30}
            oninput={(e) => {
              r.action = {
                kind: 'snoozeminutes',
                value: Math.max(
                  1,
                  parseInt((e.currentTarget as HTMLInputElement).value, 10) || 30
                )
              };
            }}
          />
        </Field>
      {/if}
      {#if actionKind(r) === 'profile'}
        <Field label={t('rules.actionProfile')} id="track-action-profile">
          <input
            id="track-action-profile"
            type="text"
            placeholder={t('rules.actionProfilePlaceholder')}
            aria-label={t('rules.actionProfilePlaceholder')}
            value={(r.action as { id?: string }).id ?? ''}
            oninput={(e) => {
              r.action = {
                kind: 'profile',
                id: (e.currentTarget as HTMLInputElement).value
              };
            }}
          />
        </Field>
      {/if}
      {#if actionKind(r) === 'presence'}
        <div class="editor-row-2">
          <Field label={t('rules.actionAvailabilityPlaceholder')} id="track-action-availability">
            <input
              id="track-action-availability"
              type="text"
              placeholder={t('rules.actionAvailabilityPlaceholder')}
              aria-label={t('rules.actionAvailabilityPlaceholder')}
              value={(r.action as { availability?: string }).availability ?? ''}
              oninput={(e) => {
                const prev = r.action as { availability?: string; activity?: string };
                r.action = {
                  kind: 'presence',
                  availability: (e.currentTarget as HTMLInputElement).value,
                  activity: prev.activity ?? ''
                };
              }}
            />
          </Field>
          <Field label={t('rules.actionActivityPlaceholder')} id="track-action-activity">
            <input
              id="track-action-activity"
              type="text"
              placeholder={t('rules.actionActivityPlaceholder')}
              aria-label={t('rules.actionActivityPlaceholder')}
              value={(r.action as { activity?: string }).activity ?? ''}
              oninput={(e) => {
                const prev = r.action as { availability?: string; activity?: string };
                r.action = {
                  kind: 'presence',
                  availability: prev.availability ?? '',
                  activity: (e.currentTarget as HTMLInputElement).value
                };
              }}
            />
          </Field>
        </div>
      {/if}
    </div>
  {/if}
</Sheet>

<style>
  .rules-block {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
  }
  .block-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    flex-wrap: wrap;
  }
  .block-heading {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .block-heading h3 {
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
    color: var(--fg);
  }
  .block-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sp-2);
    flex-shrink: 0;
  }
  .rule-cards {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    min-width: 0;
  }
  .rule-item {
    min-width: 0;
  }
  .rule-order {
    display: flex;
    align-items: center;
    gap: var(--sp-1);
  }
  .import-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
  }
  .import-preview {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .preview-list {
    margin: 0;
    padding-left: var(--sp-5);
  }
  .block-label {
    margin: 0;
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--fg);
  }
  .hint.error {
    color: var(--danger);
  }
  .rule-test {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
  .test-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: var(--sp-3);
  }
  .rule-test-chain {
    margin: 0;
    padding-left: var(--sp-5);
    font-size: var(--fs-sm);
    color: var(--fg-muted);
  }
  .rule-test-chain .matched {
    color: var(--success);
  }
  .rule-test-chain .reason {
    color: var(--fg-subtle);
  }
  .editor-form {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }
  .editor-row-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
  }
  .editor-switches {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }
  .field-group {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
  }
  .field-label {
    color: var(--fg);
    font-size: var(--fs-sm);
    font-weight: 600;
  }
  .days-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .day-check {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    font-size: var(--fs-sm);
    color: var(--fg);
  }
  @media (max-width: 480px) {
    .editor-row-2 {
      grid-template-columns: 1fr;
    }
  }
</style>
