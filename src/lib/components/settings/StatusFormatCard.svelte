<script lang="ts">
  import { t } from '#lib/i18n';
  import type { AppConfig } from '#lib/types';
  import { Button, Card, Field, SettingRow, StatusPreview, Switch } from '#lib/ui';

  interface Props {
    /** Bindable slice: the card edits the status-format fields on `teams.*`. */
    teams: AppConfig['teams'];
    /** The lexicon textarea draft (owned by the parent: save adopts it). */
    extraWordsText: string;
    /** Display value for the placeholder input (localized default when unset). */
    placeholderDisplay: string;
    /** Live preview text rendered from `preview_status` by the parent. */
    previewText: string;
    /** Whether the preview runs through a profane sample (issue #342). */
    previewProfaneSample: boolean;
    /** Reset callback: restore shipped defaults (incl. the lexicon). */
    onreset: () => void;
    /** Lexicon textarea input: the parent owns the draft buffer. */
    onExtraWordsInput: (value: string) => void;
    /** Profane-sample toggle: the parent owns the preview flag. */
    onProfaneSampleChange: (value: boolean) => void;
  }

  let {
    teams = $bindable(),
    extraWordsText,
    placeholderDisplay,
    previewText,
    previewProfaneSample,
    onreset,
    onExtraWordsInput,
    onProfaneSampleChange
  }: Props = $props();

  const EXTRA_WORDS_MAX_ENTRIES = 64;
  const EXTRA_WORDS_MAX_CHARS = 32;

  /**
   * Rust bounds the lexicon to 64 entries of 32 chars at the IPC boundary
   * (issue #538). Counted here so the hint can say what will actually be
   * matched. The parent applies the clamp on save.
   */
  let extraWordsClamp = $derived.by(() => {
    const raw = extraWordsText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const kept = raw.map((word) => [...word].slice(0, EXTRA_WORDS_MAX_CHARS).join(''));
    const truncated = kept.slice(0, EXTRA_WORDS_MAX_ENTRIES);
    return {
      active: raw.length > EXTRA_WORDS_MAX_ENTRIES || kept.some((word, i) => word !== raw[i]),
      kept: truncated.length,
      maxEntries: EXTRA_WORDS_MAX_ENTRIES,
      maxChars: EXTRA_WORDS_MAX_CHARS,
      clamped: truncated
    };
  });
</script>

<Card title={t('settings.sectionStatusFormat')} headingLevel={2}>
  {#snippet actions()}
    <Button variant="ghost" size="sm" onclick={onreset}>{t('common.resetToDefault')}</Button>
  {/snippet}
  <div class="format-body">
    <Field label={t('settings.formatTemplate')} id="status-format">
      <input
        id="status-format"
        type="text"
        bind:value={teams.status_format}
        placeholder={t('settings.formatTemplatePlaceholder')}
      />
    </Field>
    <!-- #748: the sample is a reading-order element, not a live region.
         Announcing it re-read the whole sample after every typing pause,
         layered on top of the field's own echo, which made the template
         unusable with a screen reader. -->
    <StatusPreview
      label={t('settings.livePreview')}
      status={previewText}
    />
    <p class="hint">
      {t('settings.placeholdersHint')}
    </p>
    <!-- Issue #581: episodes use their own template, so a user editing the
         music template must know it does not apply to podcasts. -->
    <p class="hint">{t('settings.episodeFormatHint')}</p>
    <SettingRow label={t('settings.profanityFilterLabel')}>
      <Switch
        id="profanity-filter"
        ariaLabel={t('settings.profanityFilterLabel')}
        bind:checked={teams.profanity_filter}
      />
    </SettingRow>
    {#if teams.profanity_filter}
      <Field
        label={t('settings.placeholderTextLabel')}
        hint={t('settings.placeholderTextHint')}
        id="profanity-placeholder"
      >
        <input
          id="profanity-placeholder"
          type="text"
          aria-describedby="profanity-placeholder-hint"
          value={placeholderDisplay}
          oninput={(e) => {
            teams.profanity_placeholder = (e.currentTarget as HTMLInputElement).value;
          }}
          placeholder={t('settings.placeholderTextPlaceholder')}
        />
      </Field>
      <SettingRow label={t('settings.profaneSampleToggle')}>
        <span data-no-draft>
          <Switch
            id="profanity-preview-sample"
            ariaLabel={t('settings.profaneSampleToggle')}
            checked={previewProfaneSample}
            onchange={onProfaneSampleChange}
          />
        </span>
      </SettingRow>
      <!-- Issue #538: `teams.profanity_extra_words` was config-only until
           4.6. The counter mirrors Rust's `clamp_teams` (64 entries × 32
           chars) so the truncation is never silent. -->
      <Field label={t('settings.extraWordsLabel')} hint={t('settings.extraWordsHint')} id="profanity-extra-words">
        <textarea
          id="profanity-extra-words"
          aria-describedby="profanity-extra-words-hint"
          rows="3"
          value={extraWordsText}
          oninput={(e) => onExtraWordsInput((e.currentTarget as HTMLTextAreaElement).value)}
          placeholder={t('settings.extraWordsPlaceholder')}
        ></textarea>
      </Field>
      {#if extraWordsClamp.active}
        <p class="clamp-hint" role="status">
          {t('settings.extraWordsClampHint', {
            max: extraWordsClamp.maxEntries,
            chars: extraWordsClamp.maxChars,
            kept: extraWordsClamp.kept
          })}
        </p>
      {/if}
    {/if}
  </div>
</Card>

<style>
  .format-body {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
  }
  .format-body :global(.ui-status-preview) {
    background: var(--bg-elevated);
  }
</style>
