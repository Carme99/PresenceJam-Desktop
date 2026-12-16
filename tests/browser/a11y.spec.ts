import { expect, test, type Page } from '@playwright/test';

/**
 * V6-10 — copy/i18n/accessibility contracts in a real browser (Chromium and
 * WebKit). Hand assertions only: no axe dependency.
 *
 * Covers landmarks, heading outline, accessible names, History search focus
 * ring, computed control-boundary contrast, `<html lang>` on a live locale
 * switch, hint wiring via aria-describedby, and clipped controls at 600px.
 */
const CONFIG = {
  spotify: {
    client_id: 'test-client-id',
    client_secret_set: true,
    client_secret_state: 'present',
    redirect_uri: 'presencejam://callback'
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
    preferred_presence: { enabled: false, availability: '', activity: '', expiry_minutes: 60 },
    pre_meeting_suppress_minutes: 0
  },
  polling: {
    default_interval_seconds: 30,
    minimum_interval_seconds: 10,
    max_interval_seconds: 60,
    expiry_buffer_seconds: 10,
    pause_backoff_max_seconds: 300
  },
  logging: { enabled: true, log_level: 'Info', max_file_size_mb: 10, keep_files: 3, presence_history: false },
  history: { enabled: true, retention_days: 365, max_entries: 50000 },
  updates: { channel: 'stable' },
  autostart: false,
  notifications: { track_change: true, sync_stopped: true, auth_required: true, update_staged: true },
  locale: 'en',
  snooze_until: null,
  status_rules: { quiet_hours: [], track_rules: [] },
  presence_profiles: [],
  active_profile: null,
  playback: { source: 'auto' },
  shortcuts: { toggle_playback: 'CmdOrCtrl+Alt+P', toggle_sync: 'CmdOrCtrl+Alt+S' },
  schema_version: 3
};

const LISTENING = {
  entries: [
    {
      started_at: new Date(Date.now() - 3_600_000).toISOString(),
      title: 'Morning Song',
      artist: 'Alpha',
      album: 'First Light',
      duration_ms: 210_000,
      source: 'spotify'
    }
  ],
  total: 1,
  enabled: true
};

async function openApp(page: Page, options: { locale?: string; onboarding?: boolean } = {}): Promise<void> {
  const locale = options.locale ?? 'en';
  const onboarding = options.onboarding ?? false;
  await page.addInitScript(
    ({ config, listening, selectedLocale, firstRun }) => {
      localStorage.setItem('presencejam:locale', selectedLocale);
      localStorage.setItem('presencejam:density', 'comfortable');
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      const listeners = new Map<string, (...args: unknown[]) => void>();
      (window as unknown as { __pjEmit?: (event: string, payload: unknown) => void }).__pjEmit = (
        event,
        payload
      ) => listeners.get(event)?.({ event, id: 1, payload });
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
          if (command === 'is_onboarding_complete') return !firstRun;
          if (command === 'load_config') {
            const cfg = structuredClone(config);
            if (firstRun) {
              cfg.spotify.client_id = '';
              cfg.spotify.client_secret_set = false;
              cfg.spotify.client_secret_state = 'absent';
            }
            return cfg;
          }
          if (command === 'save_config') return args?.config ?? structuredClone(config);
          if (command === 'get_source_health') {
            return {
              platform: 'linux',
              system_source_supported: true,
              system: { state: 'ready', source_id: 'mpris', detail: 'MPRIS reports a session' },
              spotify: {
                state: 'not_configured',
                configured: false,
                client_id_present: false,
                tokens_present: false,
                detail: null
              },
              configured_source: 'auto',
              auto_consults_first: 'mpris'
            };
          }
          if (command === 'get_sync_status') {
            return {
              is_syncing: true,
              current_track: null,
              spotify_connected: true,
              teams_connected: true,
              presence_paused: false,
              presence_gated: false,
              last_posted_status: null
            };
          }
          if (command === 'get_spotify_granted_scopes') {
            return ['user-modify-playback-state', 'user-read-playback-state'];
          }
          if (command === 'get_teams_granted_scopes') return ['Presence.Read', 'Presence.ReadWrite'];
          if (command === 'get_presence_history') return [];
          if (command === 'get_listening_history') return listening;
          if (command === 'get_recent_logs') {
            return ['[2026-01-01][12:00:00][pj_lib::polling][INFO] [POLLING] started'];
          }
          if (command === 'get_diagnostics_snapshot') return null;
          if (command === 'load_manual_status_command') return null;
          if (command === 'preview_status') return '🎵 A Track';
          if (command === 'plugin:app|version') return '6.0.0';
          if (command === 'plugin:updater|check') return null;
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
    { config: CONFIG, listening: LISTENING, selectedLocale: locale, firstRun: onboarding }
  );
  await page.goto('/');
}

async function expectHeadingStructure(page: Page, label: string): Promise<void> {
  const info = await page.evaluate(() => {
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null;
    const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
      .filter(visible)
      .map((h) => ({ level: Number(h.tagName[1]), text: (h.textContent ?? '').trim() }));
    return {
      mainCount: document.querySelectorAll('main, [role="main"]').length,
      headings
    };
  });
  expect(info.mainCount, `${label}: one main landmark`).toBe(1);
  const h1s = info.headings.filter((h) => h.level === 1);
  expect(h1s.length, `${label}: one visible h1 (${info.headings.map((h) => h.level).join(',')})`).toBe(1);
  expect(info.headings[0]?.level, `${label}: outline starts at h1`).toBe(1);
  for (let i = 1; i < info.headings.length; i++) {
    expect(
      info.headings[i].level - info.headings[i - 1].level,
      `${label}: skipped heading level at "${info.headings[i].text}"`
    ).toBeLessThanOrEqual(1);
  }
}

async function expectAccessibleNames(page: Page, label: string): Promise<void> {
  const unnamed = await page.evaluate(() => {
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null;
    const nameOf = (el: Element): string => {
      const aria = el.getAttribute('aria-label')?.trim();
      if (aria) return aria;
      const labelledby = el.getAttribute('aria-labelledby');
      if (labelledby) {
        const text = labelledby
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
          .join(' ')
          .trim();
        if (text) return text;
      }
      const id = el.getAttribute('id');
      if (id) {
        const label = document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent?.trim();
        if (label) return label;
      }
      const wrapping = el.closest('label')?.textContent?.trim();
      if (wrapping) return wrapping;
      return (el.textContent ?? '').trim();
    };
    return [...document.querySelectorAll('button,a[href],input,select,textarea')]
      .filter((el) => visible(el) && (el as HTMLInputElement).type !== 'hidden')
      .filter((el) => nameOf(el) === '')
      .map((el) => el.outerHTML.slice(0, 100));
  });
  expect(unnamed, `${label}: controls without an accessible name`).toEqual([]);
}

async function expectBoundaryContrast(page: Page, label: string): Promise<void> {
  const failures = await page.evaluate(() => {
    const rgb = (value: string): [number, number, number, number] | null => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
    };
    const lum = (c: [number, number, number]) => {
      const ch = c.map((v) => {
        const n = v / 255;
        return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const ratio = (a: [number, number, number], b: [number, number, number]) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null;
    const background = (start: Element | null): [number, number, number] => {
      let node: Element | null = start;
      while (node) {
        const parsed = rgb(getComputedStyle(node).backgroundColor);
        if (parsed && parsed[3] > 0.95) return [parsed[0], parsed[1], parsed[2]];
        node = node.parentElement;
      }
      return [17, 20, 19];
    };
    const selector = [
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="range"])',
      'textarea',
      'select',
      '.btn-secondary',
      '.btn-quiet',
      '.icon-btn',
      '.ui-btn--outline',
      '.ui-select__control',
      '.theme-card',
      '.ui-icon-btn--outline',
      '.ui-switch__track',
      '.ui-segmented__group'
    ].join(',');
    return [...document.querySelectorAll(selector)]
      .filter(visible)
      .filter((el) => !(el as HTMLInputElement).disabled)
      .filter((el) => !el.closest('.ui-switch--disabled'))
      .map((el) => {
        const style = getComputedStyle(el);
        if (style.borderStyle === 'none' || Number.parseFloat(style.borderWidth) <= 0) return null;
        const border = rgb(style.borderTopColor);
        if (!border || border[3] < 0.95) return null;
        const bg = background(el.parentElement);
        return {
          html: el.outerHTML.slice(0, 80),
          ratio: Number(ratio([border[0], border[1], border[2]], bg).toFixed(2))
        };
      })
      .filter((x): x is { html: string; ratio: number } => x !== null && x.ratio < 3);
  });
  expect(failures, `${label}: control boundaries under 3:1`).toEqual([]);
}

test('Now, Settings, History, Stats, Diagnostics, About and Logs expose one main landmark and a valid heading outline', async ({
  browser
}) => {
  const context = await browser.newContext({ viewport: { width: 760, height: 860 } });
  const page = await context.newPage();
  try {
    await openApp(page);
    await expect(page.locator('.shell .dashboard')).toBeVisible();
    await expectHeadingStructure(page, 'Now');
    await expectAccessibleNames(page, 'Now');
    await expectBoundaryContrast(page, 'Now');

    const views: { button: string; selector: string; label: string }[] = [
      { button: 'History', selector: '.history', label: 'History' },
      { button: 'Stats', selector: '.stats', label: 'Stats' },
      { button: 'Diagnostics', selector: '.diagnostics', label: 'Diagnostics' },
      { button: 'About', selector: '.about', label: 'About' },
      { button: 'Logs', selector: '.log-viewer', label: 'Logs' }
    ];
    for (const view of views) {
      await page.locator(`button[aria-label="${view.button}"]`).click();
      await expect(page.locator(view.selector)).toBeVisible();
      await expectHeadingStructure(page, view.label);
      await expectAccessibleNames(page, view.label);
      await expectBoundaryContrast(page, view.label);
    }

    await page.locator('button[aria-label="Settings"]').click();
    await expect(page.locator('.shell .settings')).toBeVisible();
    for (const section of ['connections', 'presence', 'rules', 'appearance', 'advanced']) {
      await page.locator(`#settings-tab-${section}`).click();
      await expectHeadingStructure(page, `Settings/${section}`);
      await expectAccessibleNames(page, `Settings/${section}`);
      await expectBoundaryContrast(page, `Settings/${section}`);
    }
  } finally {
    await context.close();
  }
});

test('Settings disclosure summaries carry distinct context-specific names', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 760, height: 860 } });
  const page = await context.newPage();
  try {
    await openApp(page);
    await page.locator('button[aria-label="Settings"]').click();
    await expect(page.locator('.shell .settings')).toBeVisible();
    for (const section of ['connections', 'presence', 'rules', 'appearance', 'advanced']) {
      await page.locator(`#settings-tab-${section}`).click();
      const names = await page.evaluate(() =>
        [...document.querySelectorAll('summary')]
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .map((el) => (el.textContent ?? '').trim())
      );
      const duplicates = names.filter((n, i) => names.indexOf(n) !== i);
      expect(duplicates, `Settings/${section}: duplicate disclosure names`).toEqual([]);
      expect(names, `Settings/${section}: generic disclosure name`).not.toContain('More details');
    }
  } finally {
    await context.close();
  }
});

test('Onboarding wizard starts at h1 inside a main landmark', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 760, height: 860 } });
  const page = await context.newPage();
  try {
    await openApp(page, { onboarding: true });
    await expect(page.locator('.onboarding')).toBeVisible();
    await expectHeadingStructure(page, 'Onboarding');
    await expectAccessibleNames(page, 'Onboarding');
    await expectBoundaryContrast(page, 'Onboarding');
  } finally {
    await context.close();
  }
});

test('History search shows a high-contrast focus ring', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 760, height: 860 } });
  const page = await context.newPage();
  try {
    await openApp(page);
    await page.locator('button[aria-label="History"]').click();
    await expect(page.locator('.history')).toBeVisible();
    await page.locator('#history-search').focus();
    const ring = await page.evaluate(() => {
      const wrap = document.querySelector('.history__search');
      const input = document.querySelector('#history-search');
      if (!wrap || !input) return null;
      const s = getComputedStyle(wrap);
      const i = getComputedStyle(input);
      return {
        wrapper: { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor },
        inputFocusVisible: input.matches(':focus-visible'),
        inputOutline: { style: i.outlineStyle, width: i.outlineWidth }
      };
    });
    expect(ring?.wrapper).toEqual({
      style: 'solid',
      width: '2px',
      color: expect.stringMatching(/^rgb\((123, 232, 173|11, 90, 51)\)$/)
    });
    // Single ring: the wrapper owns the focus indicator, and the inner input
    // suppresses the global :focus-visible outline while keyboard-focused.
    expect(ring?.inputFocusVisible, 'input matches :focus-visible').toBe(true);
    expect(ring?.inputOutline.style, 'inner input draws no second outline').toBe('none');
  } finally {
    await context.close();
  }
});

test('hint-bearing settings fields point at their hint ids with aria-describedby', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 760, height: 860 } });
  const page = await context.newPage();
  try {
    await openApp(page);
    await page.locator('button[aria-label="Settings"]').click();
    await expect(page.locator('.shell .settings')).toBeVisible();

    await page.locator('#settings-tab-presence').click();
    for (const id of ['profanity-placeholder', 'profanity-extra-words']) {
      const field = page.locator(`#${id}`);
      await expect(field).toBeVisible();
      await expect(field).toHaveAttribute('aria-describedby', `${id}-hint`);
      await expect(page.locator(`#${id}-hint`)).toBeAttached();
    }

    await page.locator('#settings-tab-advanced').click();
    const retention = page.locator('#history-retention-days');
    await expect(retention).toBeVisible();
    await expect(retention).toHaveAttribute('aria-describedby', 'history-retention-days-hint');
    await expect(page.locator('#history-retention-days-hint')).toBeAttached();

    // RulesCard wraps its Select controls in <Field hint=…>; the Select must
    // consume the Field context so the hint id reaches aria-describedby.
    await page.locator('#settings-tab-rules').click();
    await page.getByRole('button', { name: 'Add quiet hours', exact: true }).click();
    const quietPresence = page.locator('#quiet-presence');
    await expect(quietPresence).toBeVisible();
    await expect(quietPresence).toHaveAttribute('aria-describedby', 'quiet-presence-hint');
    await expect(page.locator('#quiet-presence-hint')).toBeAttached();
    await page.keyboard.press('Escape');
    await expect(quietPresence).toHaveCount(0);

    await page.getByRole('button', { name: 'Add track rule', exact: true }).click();
    const trackPresence = page.locator('#track-presence');
    await expect(trackPresence).toBeVisible();
    await expect(trackPresence).toHaveAttribute('aria-describedby', 'track-presence-hint');
    await expect(page.locator('#track-presence-hint')).toBeAttached();
  } finally {
    await context.close();
  }
});

test('an open Sheet makes the background inert and restores it and focus on Escape', async ({
  browser
}) => {
  const context = await browser.newContext({ viewport: { width: 760, height: 860 } });
  const page = await context.newPage();
  try {
    await openApp(page);
    await expect(page.locator('.shell .dashboard')).toBeVisible();
    const opener = page.getByRole('button', { name: 'Set a manual status', exact: true });
    await expect(opener).toBeVisible();
    await opener.evaluate((el) => el.setAttribute('data-sheet-opener', '1'));
    await opener.focus();
    await opener.click();
    await expect(page.locator('.ui-sheet [role="dialog"]')).toBeVisible();

    const openState = await page.evaluate(() => {
      const sheet = document.querySelector('.ui-sheet');
      if (!sheet) return null;
      const background: { tag: string; className: string; inert: boolean }[] = [];
      let node: Element | null = sheet;
      while (node && node !== document.body) {
        const parent: Element | null = node.parentElement;
        if (!parent) break;
        for (const sibling of Array.from(parent.children)) {
          if (sibling === node) continue;
          if (sibling.tagName === 'SCRIPT' || sibling.tagName === 'STYLE') continue;
          background.push({
            tag: sibling.tagName,
            className: typeof sibling.className === 'string' ? sibling.className : '',
            inert: sibling.hasAttribute('inert')
          });
        }
        node = parent;
      }
      return {
        background,
        inertCount: document.querySelectorAll('[inert]').length,
        panelInert: document.querySelector('.ui-sheet__panel')?.hasAttribute('inert') ?? null,
        sheetInert: sheet.hasAttribute('inert')
      };
    });

    expect(openState).not.toBeNull();
    expect(openState!.background.length, 'background siblings found').toBeGreaterThan(0);
    expect(
      openState!.background.filter((entry) => !entry.inert),
      'every background sibling is inert while the sheet is open'
    ).toEqual([]);
    expect(openState!.inertCount).toBeGreaterThan(0);
    expect(openState!.sheetInert, 'the sheet itself is never inert').toBe(false);
    expect(openState!.panelInert, 'the dialog panel is never inert').toBe(false);

    await page.keyboard.press('Escape');
    await expect(page.locator('.ui-sheet')).toHaveCount(0);
    const closedState = await page.evaluate(() => ({
      inertCount: document.querySelectorAll('[inert]').length,
      focusRestored: document.activeElement?.getAttribute('data-sheet-opener') === '1'
    }));
    expect(closedState.inertCount, 'inert removed on close').toBe(0);
    expect(closedState.focusRestored, 'focus returned to the opener').toBe(true);
  } finally {
    await context.close();
  }
});

test('html lang follows a live locale switch', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 760, height: 860 } });
  const page = await context.newPage();
  try {
    await openApp(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.locator('button[aria-label="Settings"]').click();
    await expect(page.locator('.shell .settings')).toBeVisible();
    await page.locator('#settings-tab-appearance').click();
    await page.locator('#language').selectOption('de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  } finally {
    await context.close();
  }
});

test('no clipped controls at the 600px minimum width', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 600, height: 700 } });
  const page = await context.newPage();
  try {
    await openApp(page);
    const check = async (label: string) => {
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll('button, label, .ui-setting-row__label, .settings-tab')]
          .filter((el) => (el as HTMLElement).offsetParent !== null)
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => ({
            html: el.outerHTML.slice(0, 80),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth
          }))
      );
      expect(clipped, `${label}: clipped controls at 600px`).toEqual([]);
    };
    await expect(page.locator('.shell .dashboard')).toBeVisible();
    await check('Now');
    for (const view of ['History', 'Stats', 'Diagnostics', 'About', 'Logs']) {
      await page.locator(`button[aria-label="${view}"]`).click();
      await expect(page.locator('.shell__content')).toBeVisible();
      await check(view);
    }
    await page.locator('button[aria-label="Settings"]').click();
    await expect(page.locator('.shell .settings')).toBeVisible();
    for (const section of ['connections', 'presence', 'rules', 'appearance', 'advanced']) {
      await page.locator(`#settings-tab-${section}`).click();
      await check(`Settings/${section}`);
    }
  } finally {
    await context.close();
  }
});
