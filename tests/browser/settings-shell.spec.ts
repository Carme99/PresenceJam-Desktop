import { expect, test, type Page } from '@playwright/test';

/**
 * V6-05 — Settings five-section Studio shell.
 *
 * The Settings view navigates Connections, Presence, Rules, Appearance and
 * Advanced inside the V6 AppShell without horizontal overflow at the declared
 * 600x700 minimum, 760x860 default and 1200x860 wide window. Connections
 * presents Teams as required and Spotify as optional with live state; Presence
 * shows the exact Teams status string from the draft template and disables the
 * Windows-only probes with a visible reason; switching sections keeps the
 * unsaved draft and the dirty banner; #main-content appears exactly once.
 */
const SIZES = [
  { label: '600x700 (declared minimum)', width: 600, height: 700 },
  { label: '760x860 (shipped default)', width: 760, height: 860 },
  { label: '1200x860 (wide)', width: 1200, height: 860 }
] as const;

const CONFIG = {
  spotify: {
    client_id: 'test-client-id',
    client_secret_set: true,
    client_secret_state: 'present',
    redirect_uri: 'http://127.0.0.1:8899/callback'
  },
  teams: {
    status_format: '🎵 {artist} - {track} 🎧',
    clear_on_pause: true,
    profanity_filter: true,
    profanity_placeholder: 'Currently Listening to Spotify',
    start_minimized: false,
    availability_sync: false,
    presence_gate: true,
    profanity_extra_words: [],
    respect_manual_status: true,
    gate_when_out_of_office: false,
    gate_when_presenting: false,
    idle_away_after_seconds: 0,
    paused_status_format: 'Paused',
    stopped_status_format: 'Nothing playing on Spotify',
    preferred_presence: {
      enabled: false,
      availability: '',
      activity: '',
      expiry_minutes: 60
    },
    pre_meeting_suppress_minutes: 0
  },
  polling: {
    default_interval_seconds: 30,
    minimum_interval_seconds: 10,
    max_interval_seconds: 60,
    expiry_buffer_seconds: 10,
    pause_backoff_max_seconds: 300
  },
  logging: {
    enabled: true,
    log_level: 'Info',
    max_file_size_mb: 10,
    keep_files: 3,
    presence_history: false
  },
  history: { enabled: false, retention_days: 365, max_entries: 50000 },
  updates: { channel: 'stable' },
  autostart: false,
  notifications: {
    track_change: true,
    sync_stopped: true,
    auth_required: true,
    update_staged: true
  },
  locale: 'en',
  snooze_until: null,
  status_rules: { quiet_hours: [], track_rules: [] },
  presence_profiles: [],
  active_profile: null,
  playback: { source: 'auto' },
  shortcuts: { toggle_playback: 'CmdOrCtrl+Alt+P', toggle_sync: 'CmdOrCtrl+Alt+S' },
  schema_version: 3
};

interface OpenOptions {
  connected?: boolean;
  locale?: string;
  /** Extra fixed IPC responses, keyed by command name (V6-06 rule flows). */
  responses?: Record<string, unknown>;
  /** Override the seeded config (e.g. to pre-populate rules). */
  config?: Record<string, unknown>;
}

async function openSettings(page: Page, options: OpenOptions = {}): Promise<void> {
  const connected = options.connected ?? true;
  const locale = options.locale ?? 'en';
  const extraResponses = options.responses ?? {};
  await page.addInitScript(
    ({ config, isConnected, selectedLocale, responses }) => {
      localStorage.setItem('presencejam:locale', selectedLocale);
      const configCopy = structuredClone(config) as typeof config & {
        spotify: { client_secret_state: string; client_secret_set: boolean };
      };
      if (!isConnected) {
        configCopy.spotify.client_secret_state = 'absent';
        configCopy.spotify.client_secret_set = false;
      }
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      const listeners = new Map<string, (...args: unknown[]) => void>();
      const internals = {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback(callback: (...args: unknown[]) => void): number {
          const id = ++callbackId;
          callbacks.set(id, callback);
          return id;
        },
        async invoke(command: string, args?: Record<string, unknown>): Promise<unknown> {
          if (command === 'plugin:event|listen') {
            const event = String(args?.event ?? '');
            const callback = callbacks.get(Number(args?.handler));
            if (event && callback) listeners.set(event, callback);
            return args?.handler ?? callbackId;
          }
          if (command === 'plugin:event|unlisten') return null;
          if (command === 'is_onboarding_complete') return true;
          if (command === 'load_config') return structuredClone(configCopy);
          if (command === 'save_config') return args?.config ?? configCopy;
          if (command === 'get_sync_status') {
            return {
              is_syncing: false,
              current_track: null,
              spotify_connected: isConnected,
              teams_connected: isConnected,
              presence_paused: false,
              presence_gated: false,
              last_posted_status: null
            };
          }
          if (command === 'get_spotify_granted_scopes') {
            return isConnected ? ['user-modify-playback-state', 'user-read-playback-state'] : [];
          }
          if (command === 'get_spotify_auth_status') {
            return {
              connected: isConnected,
              auth_method: isConnected ? 'pkce' : null,
              authorized_at: null,
              refresh_expires_at: null,
              warning_at: null,
              refresh_expiring_soon: false,
              refresh_expired: false,
              warning_code: null,
              guidance: null,
              requires_client_secret: false
            };
          }
          if (command === 'get_teams_granted_scopes') {
            return isConnected ? ['Presence.Read', 'Presence.ReadWrite', 'profile'] : [];
          }
          if (command === 'preview_status') {
            const format = String(args?.format ?? '');
            return format
              .replaceAll('{artist}', 'The Artist')
              .replaceAll('{track}', 'The Track')
              .replaceAll('{album}', 'The Album')
              .replaceAll('{emoji}', '🎵')
              .replaceAll('{device}', 'Desktop')
              .replaceAll('{playlist}', 'Playlist')
              .replaceAll('{context}', 'Playlist')
              .replaceAll('{progress}', '1:00')
              .replaceAll('{shuffle}', '')
              .replaceAll('{repeat}', '');
          }
          if (command === 'get_presence_history') return [];
          if (command === 'load_manual_status_command') return null;
          if (Object.prototype.hasOwnProperty.call(responses, command)) {
            return responses[command];
          }
          return null;
        }
      };
      Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
        configurable: true,
        value: { unregisterListener: () => undefined }
      });
      Object.defineProperty(window, '__TAURI_INTERNALS__', {
        configurable: true,
        value: internals
      });
    },
    { config: options.config ?? CONFIG, isConnected: connected, selectedLocale: locale, responses: extraResponses }
  );

  await page.goto('/');
  await expect(page.locator('.dashboard')).toBeVisible();
  await page.locator('button[aria-label="Settings"]').click();
  await expect(page.locator('.shell .settings')).toBeVisible();
  await expect(page.locator('.settings-nav')).toBeVisible();
}

async function measureGeometry(page: Page) {
  return page.evaluate(() => {
    const settings = document.querySelector('.settings') as HTMLElement;
    const nav = document.querySelector('.settings-nav') as HTMLElement;
    const content = document.querySelector('.shell__content') as HTMLElement;
    const activePanel = document.querySelector(
      '.settings-panel:not([hidden])'
    ) as HTMLElement;
    const cards = [...activePanel.querySelectorAll('.ui-card, .card')] as HTMLElement[];
    const targets = [...document.querySelectorAll('[id="main-content"]')] as HTMLElement[];
    const wideControls = [
      ...activePanel.querySelectorAll('input, select, textarea, button')
    ]
      .map((el) => el.getBoundingClientRect())
      .filter((rect) => rect.width > 900);
    return {
      documentScrollWidth: document.documentElement.scrollWidth,
      documentClientWidth: document.documentElement.clientWidth,
      settingsScrollWidth: settings.scrollWidth,
      settingsClientWidth: settings.clientWidth,
      navScrollWidth: nav.scrollWidth,
      navClientWidth: nav.clientWidth,
      contentWidth: content.getBoundingClientRect().width,
      activePanelRight: activePanel.getBoundingClientRect().right,
      contentRight: content.getBoundingClientRect().right,
      cardCount: cards.length,
      maxCardWidth: cards.reduce((max, card) => Math.max(max, card.getBoundingClientRect().width), 0),
      wideControlCount: wideControls.length,
      mainTargetCount: targets.length,
      mainTargetMatches: targets.length === 1 && targets[0].matches('.settings .sections'),
      mainTargetTabindex: targets[0]?.getAttribute('tabindex') ?? null
    };
  });
}

for (const size of SIZES) {
  test(`Settings shell fits the Studio shell at ${size.label}`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width: size.width, height: size.height }
    });
    const page = await context.newPage();
    try {
      await openSettings(page);
      for (const section of ['connections', 'presence', 'rules', 'appearance', 'advanced']) {
        await page.locator(`#settings-tab-${section}`).click();
        await expect(page.locator(`#settings-panel-${section}`)).toBeVisible();
        const geometry = await measureGeometry(page);
        const label = `${size.label} ${section}`;
        expect(
          geometry.documentScrollWidth,
          `${label}: horizontal page scroll`
        ).toBeLessThanOrEqual(geometry.documentClientWidth);
        expect(
          geometry.settingsScrollWidth,
          `${label}: Settings horizontal overflow`
        ).toBeLessThanOrEqual(geometry.settingsClientWidth);
        expect(
          geometry.navScrollWidth,
          `${label}: section nav horizontal overflow`
        ).toBeLessThanOrEqual(geometry.navClientWidth + 1);
        expect(geometry.contentWidth, `${label}: content column too wide`).toBeLessThanOrEqual(
          860
        );
        expect(
          geometry.activePanelRight,
          `${label}: panel overflows the content column`
        ).toBeLessThanOrEqual(geometry.contentRight + 0.5);
        expect(geometry.cardCount, `${label}: active section has no cards`).toBeGreaterThan(0);
        expect(geometry.maxCardWidth, `${label}: card wider than content`).toBeLessThanOrEqual(
          860
        );
        expect(geometry.wideControlCount, `${label}: control wider than 900px`).toBe(0);
        expect(geometry.mainTargetCount, `${label}: #main-content count`).toBe(1);
        expect(geometry.mainTargetMatches, `${label}: #main-content target`).toBe(true);
        expect(geometry.mainTargetTabindex, `${label}: #main-content tabindex`).toBe('-1');
      }
    } finally {
      await context.close();
    }
  });
}

test('Settings sections navigate, show active state and keep the unsaved draft', async ({
  browser
}) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openSettings(page);

    const tabs = page.locator('[role="tab"]');
    await expect(tabs).toHaveCount(5);
    await expect(tabs).toHaveText(['Connections', 'Presence', 'Rules', 'Appearance', 'Advanced']);
    await expect(page.locator('#settings-tab-connections')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(page.locator('#settings-panel-connections')).toBeVisible();
    await expect(page.locator('#settings-panel-presence')).toBeHidden();

    // Connections: required Teams card + optional Spotify card, live state.
    await expect(page.locator('#settings-panel-connections')).toContainText('Microsoft Teams');
    await expect(page.locator('#settings-panel-connections')).toContainText('Spotify');
    await expect(page.locator('#settings-panel-connections')).toContainText('Required');
    await expect(page.locator('#settings-panel-connections')).toContainText('Optional');
    await expect(
      page.locator('#settings-panel-connections .ui-badge--success').first()
    ).toBeVisible();

    // Each tab shows its own panel and only its own panel.
    for (const [id, label] of [
      ['presence', 'Presence'],
      ['rules', 'Rules'],
      ['appearance', 'Appearance'],
      ['advanced', 'Advanced'],
      ['connections', 'Connections']
    ] as const) {
      await page.locator(`#settings-tab-${id}`).click();
      await expect(page.locator(`#settings-tab-${id}`)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`#settings-tab-${id}`)).toHaveText(label);
      await expect(page.locator(`#settings-panel-${id}`)).toBeVisible();
      for (const other of ['connections', 'presence', 'rules', 'appearance', 'advanced']) {
        if (other !== id) await expect(page.locator(`#settings-panel-${other}`)).toBeHidden();
      }
    }

    // Keyboard navigation across the tablist.
    await page.locator('#settings-tab-connections').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#settings-tab-presence')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#settings-tab-presence')).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.locator('#settings-tab-advanced')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(page.locator('#settings-tab-connections')).toHaveAttribute('aria-selected', 'true');

    // Presence: exact live Teams status preview and platform no-ops.
    await page.locator('#settings-tab-presence').click();
    const exact =
      'Now playing: The Track — The Artist 🎧 an exact long clause that must never be paraphrased or truncated in the preview';
    await page.locator('#status-format').fill(
      'Now playing: {track} — {artist} 🎧 an exact long clause that must never be paraphrased or truncated in the preview'
    );
    const preview = page.locator('#settings-panel-presence .ui-status-preview__status');
    await expect(preview).toHaveText(exact);
    const previewLayout = await preview.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        text: el.textContent ?? '',
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        height: el.getBoundingClientRect().height,
        lineHeight: parseFloat(style.lineHeight)
      };
    });
    expect(previewLayout.text).toBe(exact);
    expect(previewLayout.scrollWidth).toBeLessThanOrEqual(previewLayout.clientWidth + 1);
    expect(previewLayout.height).toBeGreaterThan(previewLayout.lineHeight * 1.5);

    const presenting = page.locator('#gate-when-presenting');
    const idle = page.locator('#idle-away-after-seconds');
    if (!/Windows/i.test(await page.evaluate(() => navigator.userAgent))) {
      await expect(presenting).toBeDisabled();
      await expect(idle).toBeDisabled();
      const presentingRowText = await presenting.evaluate(
        (el) => el.closest('.ui-setting-row')?.textContent ?? ''
      );
      const idleRowText = await idle.evaluate(
        (el) => el.closest('.ui-setting-row')?.textContent ?? ''
      );
      expect(presentingRowText).toContain('Only available on Windows.');
      expect(idleRowText).toContain('Only available on Windows.');
    }

    // Switching sections keeps the unsaved draft and dirty banner.
    await expect(page.locator('.dirty-banner')).toBeVisible();
    await page.locator('#settings-tab-rules').click();
    await expect(page.locator('#settings-panel-rules')).toBeVisible();
    await expect(page.locator('.dirty-banner')).toBeVisible();
    await page.locator('#settings-tab-presence').click();
    await expect(page.locator('#status-format')).toHaveValue(
      'Now playing: {track} — {artist} 🎧 an exact long clause that must never be paraphrased or truncated in the preview'
    );
    await expect(page.locator('.dirty-banner')).toBeVisible();
    await page.locator('#settings-tab-connections').click();
    await page.locator('#settings-tab-presence').click();
    await expect(page.locator('#status-format')).toHaveValue(
      'Now playing: {track} — {artist} 🎧 an exact long clause that must never be paraphrased or truncated in the preview'
    );
  } finally {
    await context.close();
  }
});

test('Connections renders the disconnected states and Presence renders its switches', async ({
  browser
}) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openSettings(page, { connected: false });

    await expect(page.locator('#settings-panel-connections')).toContainText('Not connected');
    await expect(
      page.locator('#settings-panel-connections button', { hasText: 'Reconnect Teams' })
    ).toBeVisible();
    await expect(
      page.locator('#settings-panel-connections .connection-row button', {
        hasText: 'Reconnect Spotify'
      })
    ).toBeVisible();

    await page.locator('#settings-tab-presence').click();
    for (const id of [
      'availability-sync',
      'presence-gate',
      'respect-manual-status',
      'gate-out-of-office',
      'gate-when-presenting',
      'profanity-filter'
    ]) {
      await expect(page.locator(`#${id}`)).toBeVisible();
    }
    await expect(page.locator('#idle-away-after-seconds')).toBeVisible();
    await expect(page.locator('#settings-panel-presence')).toContainText('Presence profiles');
  } finally {
    await context.close();
  }
});

for (const locale of ['de', 'fr', 'pl', 'pt'] as const) {
  test(`Settings shell has no horizontal overflow in ${locale} at 760x860`, async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:4173',
      viewport: { width: 760, height: 860 }
    });
    const page = await context.newPage();
    try {
      await openSettings(page, { locale });
      const geometry = await measureGeometry(page);
      expect(geometry.documentScrollWidth).toBeLessThanOrEqual(geometry.documentClientWidth);
      expect(geometry.settingsScrollWidth).toBeLessThanOrEqual(geometry.settingsClientWidth);
      expect(geometry.navScrollWidth).toBeLessThanOrEqual(geometry.navClientWidth + 1);
      expect(geometry.mainTargetCount).toBe(1);

      // Expansion hot-spots at the declared 600x700 minimum: no horizontal
      // overflow and no clipped label/control in the longest dictionaries.
      await page.setViewportSize({ width: 600, height: 700 });
      const minGeometry = await measureGeometry(page);
      expect(minGeometry.documentScrollWidth).toBeLessThanOrEqual(minGeometry.documentClientWidth);
      expect(minGeometry.settingsScrollWidth).toBeLessThanOrEqual(minGeometry.settingsClientWidth);
      expect(minGeometry.navScrollWidth).toBeLessThanOrEqual(minGeometry.navClientWidth + 1);
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll('button, label, .ui-setting-row__label, .settings-tab')]
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .filter((el) => el.scrollWidth > el.clientWidth + 1).length
      );
      expect(clipped, `${locale} at 600x700: clipped controls`).toBe(0);
    } finally {
      await context.close();
    }
  });
}


test('Rules cards use an editor Sheet with focus trap, undo and save', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openSettings(page);
    await page.locator('#settings-tab-rules').click();
    await expect(page.locator('#settings-panel-rules')).toBeVisible();

    // Add a quiet-hours window through the Sheet.
    await page.getByRole('button', { name: 'Add quiet hours' }).click();
    const sheet = page.locator('.ui-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.ui-sheet__title')).toHaveText('Add quiet hours');
    await sheet.locator('#quiet-start').fill('21:30');
    await sheet.locator('#quiet-end').fill('06:30');
    await sheet.locator('#quiet-replacement').fill('Night off');
    await sheet.getByLabel('Mon', { exact: true }).click();
    await sheet.getByRole('button', { name: 'Save rule' }).click();
    await expect(sheet).toBeHidden();

    const card = page.locator('[data-rule-list="quiet_hours"][data-rule-index="0"]');
    await expect(card.locator('.ui-rulecard__title')).toHaveText('21:30–06:30');
    await expect(card.locator('.ui-rulecard__description')).toContainText('Night off');
    await expect(page.locator('.dirty-banner')).toBeVisible();

    // Edit opens the same sheet prefilled; Escape closes and restores focus.
    const edit = card.getByRole('button', { name: 'Edit' });
    await edit.click();
    await expect(page.locator('.ui-sheet__title')).toHaveText('Edit quiet hours');
    await expect(page.locator('#quiet-replacement')).toHaveValue('Night off');
    await page.locator('#quiet-replacement').fill('Edited off');
    // Focus trap: Tab from the last control stays inside the dialog.
    await page.getByRole('button', { name: 'Save rule' }).focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('.ui-sheet')).toBeVisible();
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.ui-sheet')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('.ui-sheet')).toBeHidden();
    await expect(edit).toBeFocused();
    // Escape discarded the unapplied draft edit.
    await expect(card.locator('.ui-rulecard__description')).toContainText('Night off');

    // Edit again, save, then remove and undo.
    await edit.click();
    await page.locator('#quiet-replacement').fill('Edited off');
    await page.getByRole('button', { name: 'Save rule' }).click();
    await expect(card.locator('.ui-rulecard__description')).toContainText('Edited off');
    await card.getByRole('button', { name: 'Remove' }).click();
    await expect(card).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo remove' }).click();
    await expect(card).toHaveCount(1);
    await expect(card.locator('.ui-rulecard__description')).toContainText('Edited off');

    await page.locator('.actions .btn-full').click();
    await expect(page.locator('.dirty-banner')).toBeHidden();
  } finally {
    await context.close();
  }
});

test('Rules preserves working-hours import and the rule tester', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openSettings(page, {
      responses: {
        import_working_hours: {
          entries: [
            {
              enabled: true,
              start_minutes: 720,
              end_minutes: 780,
              days: [1, 2],
              replacement_status: 'Lunch',
              presence_availability: '',
              presence_activity: '',
              pause_polling: false
            }
          ],
          working: {
            start_minutes: 540,
            end_minutes: 1020,
            days: [1, 2, 3, 4, 5],
            time_zone_offset_minutes: 0
          },
          message: null
        },
        explain_rules: {
          matched_index: null,
          summary: 'No match',
          reason_chain: [],
          synthetic_track: {
            artist: 'Artist',
            track: 'Track',
            album: '',
            show: '',
            device: '',
            playlist_uri: '',
            duration_ms: 0,
            weekday: 1
          },
          now_minutes: 720,
          weekday: 1
        }
      }
    });
    await page.locator('#settings-tab-rules').click();

    await page.getByRole('button', { name: 'Import Outlook working hours' }).click();
    await expect(page.getByText('Outlook working hours preview')).toBeVisible();
    await expect(page.locator('.ui-sheet')).toHaveCount(0);
    await page.getByRole('button', { name: 'Apply these rules' }).click();
    await expect(
      page.locator('[data-rule-list="quiet_hours"][data-rule-index="0"] .ui-rulecard__title')
    ).toHaveText('12:00–13:00');

    await page.getByRole('button', { name: 'Run test' }).click();
    await expect(page.getByText('No rule would match this track.')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('Advanced restores defaults only after confirmation', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  try {
    await openSettings(page);
    await page.locator('#settings-tab-rules').click();
    await page.getByRole('button', { name: 'Add quiet hours' }).click();
    await page.getByRole('button', { name: 'Save rule' }).click();
    await expect(page.locator('[data-rule-list="quiet_hours"]')).toHaveCount(1);

    await page.locator('#settings-tab-advanced').click();
    await expect(page.getByRole('button', { name: 'Open logs', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open diagnostics', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Restore defaults', exact: true }).click();
    await expect(page.getByText(/Restore every setting to its default value/)).toBeVisible();
    // Not applied yet: the rule is still there.
    await page.locator('#settings-tab-rules').click();
    await expect(page.locator('[data-rule-list="quiet_hours"]')).toHaveCount(1);

    await page.locator('#settings-tab-advanced').click();
    await page.getByRole('button', { name: 'Yes, restore defaults' }).click();
    await page.locator('#settings-tab-rules').click();
    await expect(page.locator('[data-rule-list="quiet_hours"]')).toHaveCount(0);
    await expect(page.locator('.dirty-banner')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('rule reorder arrows keep a 24px hit target in both densities', async ({ browser }) => {
  const trackRule = (artist: string, action: Record<string, unknown>) => ({
    enabled: true,
    artist_substring: artist,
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
    action,
    days: [1, 2, 3, 4, 5, 6, 7],
    start_minutes: 0,
    end_minutes: 1440
  });
  const config = {
    ...structuredClone(CONFIG),
    status_rules: {
      quiet_hours: [],
      track_rules: [
        trackRule('first', { kind: 'replace', status: '🎧 first' }),
        trackRule('second', { kind: 'snooze', minutes: 15 })
      ]
    }
  };
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 760, height: 860 }
  });
  const page = await context.newPage();
  const measure = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-rule-list="track_rules"] button.ui-icon-btn--sm')].map(
        (el) => {
          const r = el.getBoundingClientRect();
          return { width: r.width, height: r.height };
        }
      )
    );
  try {
    await openSettings(page, { config });
    await page.locator('#settings-tab-rules').click();
    await expect(page.locator('#settings-panel-rules')).toBeVisible();
    await expect(
      page.locator('[data-rule-list="track_rules"] button.ui-icon-btn--sm').first()
    ).toBeVisible();

    for (const density of ['comfortable', 'compact']) {
      if (density === 'compact') {
        await page.locator('#settings-tab-appearance').click();
        await page.locator('label[for="compact-density"]').click();
        await page.locator('#settings-tab-rules').click();
        await expect(page.locator('#settings-panel-rules')).toBeVisible();
      }
      const boxes = await measure();
      expect(boxes.length, `${density} arrows`).toBeGreaterThanOrEqual(2);
      for (const box of boxes) {
        expect(box.width, `${density} width`).toBeGreaterThanOrEqual(24);
        expect(box.height, `${density} height`).toBeGreaterThanOrEqual(24);
      }
    }
  } finally {
    await context.close();
  }
});
