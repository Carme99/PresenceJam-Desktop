import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * V6-07b — two-step, local-first onboarding.
 *
 * Step 1 asks **where should we listen?** (`This computer` recommended, the
 * optional `Spotify account` branch behind it); step 2 is the Microsoft Teams
 * device-code flow with a Copy button and a read-only **Test my status** dry
 * run. There is no step 3 — the status template, poll interval and
 * launch-at-login live in Settings only.
 *
 * These are real-layout contracts: at the declared 600x700 minimum, the 760x860
 * shipped default and 1200x860 wide, the wizard must fit without horizontal
 * scrolling, show exactly two step dots and ≤4 primary actions, keep one
 * `#main-content` target, and keep the native radiogroup keyboard-navigable.
 */

const SIZES = [
  { label: '600x700 (declared minimum)', width: 600, height: 700 },
  { label: '760x860 (shipped default)', width: 760, height: 860 },
  { label: '1200x860 (wide)', width: 1200, height: 860 }
] as const;

const CONFIG = {
  spotify: {
    client_id: '',
    client_secret_set: false,
    client_secret_state: 'absent',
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

/** A platform with a real OS media session (Windows SMTC / Linux MPRIS). */
const HEALTH_SUPPORTED = {
  platform: 'windows',
  system_source_supported: true,
  system: { state: 'ready', source_id: 'smtc', detail: 'SMTC reports a session' },
  spotify: {
    state: 'not_configured',
    configured: false,
    client_id_present: false,
    tokens_present: false,
    detail: null
  },
  configured_source: 'auto',
  auto_consults_first: 'smtc'
};

/** macOS: no public now-playing API, so `This computer` cannot work there. */
const HEALTH_UNSUPPORTED = {
  platform: 'macos',
  system_source_supported: false,
  system: { state: 'unsupported', source_id: null, detail: null },
  spotify: {
    state: 'not_configured',
    configured: false,
    client_id_present: false,
    tokens_present: false,
    detail: null
  },
  configured_source: 'auto',
  auto_consults_first: 'spotify'
};

const DEVICE_CODE = {
  user_code: 'ABCD-1234',
  verification_url: 'https://microsoft.com/devicelogin',
  device_code: 'device-code-1',
  interval: 5,
  expires_in: 900
};

interface OpenOptions {
  health?: Record<string, unknown>;
  /** Fixed `test_status` responses, one per call, in order. */
  testStatus?: Record<string, unknown>[];
  /** `reject` makes `navigator.clipboard.writeText` throw. */
  clipboard?: 'ok' | 'reject';
  config?: Record<string, unknown>;
}

async function openWizard(page: Page, options: OpenOptions = {}): Promise<void> {
  const health = options.health ?? HEALTH_SUPPORTED;
  const config = options.config ?? CONFIG;
  const testStatus = options.testStatus ?? [];
  const clipboard = options.clipboard ?? 'ok';
  await page.addInitScript(
    ({ cfg, probe, statuses, clipboardMode, deviceCode }) => {
      localStorage.setItem('presencejam:locale', 'en');
      const queue = [...statuses];
      let callbackId = 0;
      const callbacks = new Map<number, (...args: unknown[]) => void>();
      const listeners = new Map<string, (...args: unknown[]) => void>();
      const bridge = window as unknown as {
        __pjEmit?: (event: string, payload: unknown) => void;
        __pjClipboard?: string | null;
        __pjCalls?: string[];
      };
      bridge.__pjClipboard = null;
      // Every command the wizard issues, so the read-only test can prove a
      // Test-my-status run saves nothing and finishes nothing.
      bridge.__pjCalls = [];
      bridge.__pjEmit = (event, payload) => {
        listeners.get(event)?.({ event, id: 1, payload });
      };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          async writeText(text: string): Promise<void> {
            if (clipboardMode === 'reject') throw new Error('clipboard unavailable');
            bridge.__pjClipboard = text;
          }
        }
      });
      const internals = {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback(callback: (...args: unknown[]) => void): number {
          const id = ++callbackId;
          callbacks.set(id, callback);
          return id;
        },
        async invoke(command: string, args?: Record<string, unknown>): Promise<unknown> {
          bridge.__pjCalls?.push(command);
          if (command === 'plugin:event|listen') {
            const event = String(args?.event ?? '');
            const callback = callbacks.get(Number(args?.handler));
            if (event && callback) listeners.set(event, callback);
            return args?.handler ?? callbackId;
          }
          if (command === 'plugin:event|unlisten') return null;
          // First run: nothing configured, so the boot gate lands here.
          if (command === 'is_onboarding_complete') return false;
          if (command === 'load_config') return structuredClone(cfg);
          if (command === 'save_config') return args?.config ?? cfg;
          if (command === 'get_source_health') return structuredClone(probe);
          if (command === 'start_teams_auth_device_code') return structuredClone(deviceCode);
          // Never resolves: the wizard stays in its device-code phase, which is
          // what the Copy button and the code box are rendered from.
          if (command === 'poll_teams_auth') return new Promise(() => undefined);
          if (command === 'open_external_url') return null;
          if (command === 'test_status') return queue.shift() ?? null;
          if (command === 'complete_onboarding') return null;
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
    { cfg: config, probe: health, statuses: testStatus, clipboardMode: clipboard, deviceCode: DEVICE_CODE }
  );

  await page.goto('/');
  // First paint pulls the whole SvelteKit module graph through the dev server,
  // so allow for a cold/slow compile before the wizard's own assertions start.
  await expect(page.locator('.onboarding')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('input[name="playback-source"]').first()).toBeAttached({
    timeout: 20_000
  });
}

async function newWizardPage(
  browser: Browser,
  size: { width: number; height: number },
  options: OpenOptions = {}
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: size.width, height: size.height }
  });
  const page = await context.newPage();
  await openWizard(page, options);
  return { page, close: () => context.close() };
}

/** Land on step 2 and finish the Teams device-code flow (phase = done). */
async function connectTeams(page: Page): Promise<void> {
  await page.locator('button[data-action="connect-teams"]').click();
  // The device-code phase arrives after two IPC round-trips; give the
  // transition room when both browser projects share one dev server.
  await expect(page.locator('.code-display')).toHaveText(DEVICE_CODE.user_code, {
    timeout: 15_000
  });
  await page.evaluate(() => {
    (
      window as unknown as { __pjEmit?: (event: string, payload: unknown) => void }
    ).__pjEmit?.('teams-auth-complete', null);
  });
  await expect(page.locator('button[data-action="test-status"]')).toBeVisible();
}

async function measureStep(page: Page) {
  return page.evaluate(() => {
    const onboarding = document.querySelector('.onboarding') as HTMLElement;
    const card = document.querySelector('.step .wizard-card') as HTMLElement;
    const step = document.querySelector('.step') as HTMLElement;
    const targets = [...document.querySelectorAll('[id="main-content"]')] as HTMLElement[];
    const steps = [...document.querySelectorAll('.step-dots .dot')] as HTMLElement[];
    const buttons = [...step.querySelectorAll('button')].filter((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden';
    });
    // "Primary" = anything that is not a secondary/tertiary action.
    const primary = buttons.filter((el) => !el.classList.contains('btn-secondary'));
    return {
      documentScrollWidth: document.documentElement.scrollWidth,
      documentClientWidth: document.documentElement.clientWidth,
      onboardingScrollWidth: onboarding.scrollWidth,
      onboardingClientWidth: onboarding.clientWidth,
      cardWidth: card?.getBoundingClientRect().width ?? 0,
      onboardingWidth: onboarding.getBoundingClientRect().width,
      stepDotCount: steps.length,
      stepDotActive: steps.filter((el) => el.classList.contains('active')).length,
      buttonCount: buttons.length,
      primaryCount: primary.length,
      wideControlCount: [...step.querySelectorAll('input, button, fieldset')]
        .map((el) => el.getBoundingClientRect())
        .filter((rect) => rect.width > 900).length,
      mainTargetCount: targets.length,
      mainTargetTabindex: targets[0]?.getAttribute('tabindex') ?? null
    };
  });
}

for (const size of SIZES) {
  test(`onboarding step 1 fits the window at ${size.label}`, async ({ browser }) => {
    const { page, close } = await newWizardPage(browser, size);
    try {
      await expect(page.locator('.step-label')).toHaveText('Step 1 of 2');
      const geometry = await measureStep(page);
      expect(
        geometry.documentScrollWidth,
        `${size.label}: horizontal page scroll`
      ).toBeLessThanOrEqual(geometry.documentClientWidth);
      expect(
        geometry.onboardingScrollWidth,
        `${size.label}: wizard horizontal overflow`
      ).toBeLessThanOrEqual(geometry.onboardingClientWidth);
      expect(geometry.cardWidth, `${size.label}: card wider than the wizard`).toBeLessThanOrEqual(
        geometry.onboardingWidth
      );
      expect(geometry.wideControlCount, `${size.label}: control wider than 900px`).toBe(0);
      // Two steps, and only two — there is no step 3 anywhere.
      expect(geometry.stepDotCount, `${size.label}: step indicator count`).toBe(2);
      expect(geometry.stepDotActive, `${size.label}: active step dot`).toBe(1);
      expect(
        await page.locator('.step-dots .dot').count(),
        `${size.label}: dots`
      ).toBe(2);
      // ≤4 primary actions on the Windows/Linux path.
      expect(
        geometry.primaryCount,
        `${size.label}: primary actions on step 1`
      ).toBeLessThanOrEqual(4);
      expect(geometry.buttonCount, `${size.label}: buttons on step 1`).toBeLessThanOrEqual(4);
      // One skip-link target, focusable programmatically.
      expect(geometry.mainTargetCount, `${size.label}: #main-content count`).toBe(1);
      expect(geometry.mainTargetTabindex, `${size.label}: #main-content tabindex`).toBe('-1');
      // The recommended path is preselected and needs no click.
      await expect(page.locator('input[value="system"]')).toBeChecked();
      await expect(page.locator('[data-testid="source-health-system"]')).toContainText('Ready');
      await expect(page.locator('button[data-action="continue"]')).toBeEnabled();
    } finally {
      await close();
    }
  });

  test(`onboarding step 2 fits the window at ${size.label}`, async ({ browser }) => {
    const { page, close } = await newWizardPage(browser, size);
    try {
      await page.locator('button[data-action="continue"]').click();
      await expect(page.locator('.step-label')).toHaveText('Step 2 of 2');
      const geometry = await measureStep(page);
      expect(
        geometry.documentScrollWidth,
        `${size.label}: horizontal page scroll on step 2`
      ).toBeLessThanOrEqual(geometry.documentClientWidth);
      expect(
        geometry.onboardingScrollWidth,
        `${size.label}: wizard horizontal overflow on step 2`
      ).toBeLessThanOrEqual(geometry.onboardingClientWidth);
      expect(geometry.stepDotCount, `${size.label}: step indicator count`).toBe(2);
      expect(geometry.stepDotActive, `${size.label}: second dot active`).toBe(1);
      expect(
        geometry.primaryCount,
        `${size.label}: primary actions on step 2`
      ).toBeLessThanOrEqual(4);
      expect(geometry.mainTargetCount, `${size.label}: #main-content count`).toBe(1);
      expect(geometry.mainTargetTabindex, `${size.label}: #main-content tabindex`).toBe('-1');

      // Connected step 2 is still within the primary-action budget.
      await connectTeams(page);
      const connected = await measureStep(page);
      expect(
        connected.primaryCount,
        `${size.label}: primary actions on connected step 2`
      ).toBeLessThanOrEqual(4);
    } finally {
      await close();
    }
  });
}

test('the wizard is two steps and offers no third-step controls', async ({ browser }) => {
  const { page, close } = await newWizardPage(browser, { width: 760, height: 860 });
  try {
    await expect(page.locator('.step-label')).toHaveText('Step 1 of 2');
    await expect(page.getByText(/Step 3 of/)).toHaveCount(0);
    await expect(page.locator('.step-dots .dot')).toHaveCount(2);
    await page.locator('button[data-action="continue"]').click();
    await expect(page.locator('.step-label')).toHaveText('Step 2 of 2');
    await expect(page.getByText(/Step 3 of/)).toHaveCount(0);
    // The template, poll interval and launch-at-login are Settings-only.
    await expect(page.locator('#status-format, #poll-interval, #autostart')).toHaveCount(0);
    // Step 2 asks for the Teams session first; Finish appears once it is done.
    await expect(page.locator('button[data-action="connect-teams"]')).toHaveCount(1);
    await expect(page.locator('button[data-action="finish"]')).toHaveCount(0);
    await connectTeams(page);
    await expect(page.locator('button[data-action="finish"]')).toHaveCount(1);
    await expect(page.getByText(/Step 3 of/)).toHaveCount(0);
  } finally {
    await close();
  }
});

test('the source radiogroup is keyboard-navigable and gates Continue per branch', async ({
  browser
}) => {
  const { page, close } = await newWizardPage(browser, { width: 760, height: 860 });
  try {
    const fieldset = page.locator('fieldset.source-group');
    await expect(fieldset).toBeVisible();
    await expect(fieldset.locator('legend')).toHaveText('Playback source');
    const systemRadio = page.locator('input[value="system"]');
    const spotifyRadio = page.locator('input[value="spotify"]');
    await expect(systemRadio).toBeChecked();
    await expect(spotifyRadio).not.toBeChecked();

    // Native radio semantics: one tab stop for the group, arrows move the
    // selection, and the label copy follows.
    await systemRadio.focus();
    await page.keyboard.press('ArrowDown');
    await expect(spotifyRadio).toBeChecked();
    await expect(systemRadio).not.toBeChecked();
    await expect(page.locator('[data-testid="source-health-spotify"]')).toBeVisible();

    // The Spotify branch reveals the credential flow and needs a session.
    await expect(page.locator('#client-id')).toBeVisible();
    // Public-client PKCE needs no client secret: the field is not rendered.
    await expect(page.locator('#client-secret')).toHaveCount(0);
    await expect(page.locator('button[data-action="continue"]')).toBeDisabled();

    await page.keyboard.press('ArrowUp');
    await expect(systemRadio).toBeChecked();
    await expect(page.locator('#client-id')).toHaveCount(0);
    await expect(page.locator('button[data-action="continue"]')).toBeEnabled();
  } finally {
    await close();
  }
});

test('This computer is refused where the platform has no OS media session', async ({ browser }) => {
  const { page, close } = await newWizardPage(
    browser,
    { width: 760, height: 860 },
    { health: HEALTH_UNSUPPORTED }
  );
  try {
    await expect(page.locator('input[value="system"]')).toBeDisabled();
    await expect(page.locator('input[value="spotify"]')).toBeChecked();
    await expect(page.locator('[data-testid="source-health-system"]')).toContainText(
      'only available on Windows and Linux'
    );
    await expect(page.locator('button[data-action="continue"]')).toBeDisabled();
  } finally {
    await close();
  }
});

test('the device-code Copy button copies the code and says so', async ({ browser }) => {
  const { page, close } = await newWizardPage(browser, { width: 760, height: 860 });
  try {
    await page.locator('button[data-action="continue"]').click();
    await page.locator('button[data-action="connect-teams"]').click();
    await expect(page.locator('.code-display')).toHaveText(DEVICE_CODE.user_code);

    const copyStatus = page.locator('[data-testid="copy-status"]');
    await expect(copyStatus).toHaveAttribute('aria-live', 'polite');
    await expect(copyStatus).toHaveText('');

    await page.locator('button[data-action="copy-code"]').click();
    await expect(copyStatus).toHaveText('Code copied to the clipboard');
    const copied = await page.evaluate(
      () => (window as unknown as { __pjClipboard?: string | null }).__pjClipboard
    );
    expect(copied).toBe(DEVICE_CODE.user_code);
  } finally {
    await close();
  }
});

test('a refused clipboard write is reported instead of pretending', async ({ browser }) => {
  const { page, close } = await newWizardPage(
    browser,
    { width: 760, height: 860 },
    { clipboard: 'reject' }
  );
  try {
    await page.locator('button[data-action="continue"]').click();
    await page.locator('button[data-action="connect-teams"]').click();
    await expect(page.locator('.code-display')).toHaveText(DEVICE_CODE.user_code);
    await page.locator('button[data-action="copy-code"]').click();
    await expect(page.locator('[data-testid="copy-status"]')).toContainText(
      'Could not copy the code'
    );
  } finally {
    await close();
  }
});

const STATUS_CASES: {
  label: string;
  result: Record<string, unknown>;
  expected: string[];
}[] = [
  {
    label: 'ok — renders the exact status as a quote',
    result: {
      ok: true,
      status_text: '🎵 An Artist - A Track 🎧',
      source_id: 'smtc',
      track: {
        title: 'A Track',
        artist: 'An Artist',
        album: 'An Album',
        album_art_url: null,
        duration_ms: 200000,
        progress_ms: 1000,
        is_playing: true
      },
      teams_ready: true,
      code: 'ok',
      suppressed: false,
      gate_reason: null,
      message: null
    },
    expected: ['would post this status', '🎵 An Artist - A Track 🎧']
  },
  {
    label: 'no_track — says nothing would be posted',
    result: {
      ok: false,
      status_text: '',
      source_id: null,
      track: null,
      teams_ready: true,
      code: 'no_track',
      suppressed: false,
      gate_reason: null,
      message: null
    },
    expected: ['Nothing is playing right now']
  },
  {
    label: 'paused with a placeholder — renders the paused status',
    result: {
      ok: false,
      status_text: 'Paused',
      source_id: 'smtc',
      track: null,
      teams_ready: true,
      code: 'paused',
      suppressed: false,
      gate_reason: null,
      message: null
    },
    expected: ['Playback is paused', 'Paused']
  },
  {
    label: 'paused with clear-on-pause off — says nothing is posted',
    result: {
      ok: false,
      status_text: '',
      source_id: 'smtc',
      track: null,
      teams_ready: true,
      code: 'paused',
      suppressed: false,
      gate_reason: null,
      message: null
    },
    expected: ['clear-on-pause is off, so nothing would be posted']
  },
  {
    label: 'suppressed by quiet hours',
    result: {
      ok: false,
      status_text: '',
      source_id: 'smtc',
      track: null,
      teams_ready: true,
      code: 'suppressed',
      suppressed: true,
      gate_reason: 'quiet-hours',
      message: null
    },
    expected: ['A status rule suppresses your status', 'quiet hours']
  },
  {
    label: 'suppressed by a track rule',
    result: {
      ok: false,
      status_text: '',
      source_id: 'smtc',
      track: null,
      teams_ready: true,
      code: 'suppressed',
      suppressed: true,
      gate_reason: 'track-rule',
      message: null
    },
    expected: ['A status rule suppresses your status', 'a track rule']
  },
  {
    label: 'suppressed by an unnamed local rule',
    result: {
      ok: false,
      status_text: '',
      source_id: 'smtc',
      track: null,
      teams_ready: true,
      code: 'suppressed',
      suppressed: true,
      gate_reason: 'manual-status',
      message: null
    },
    expected: ['A status rule suppresses your status', 'a local rule']
  },
  {
    label: 'source_unavailable — names the playback source',
    result: {
      ok: false,
      status_text: '',
      source_id: null,
      track: null,
      teams_ready: true,
      code: 'source_unavailable',
      suppressed: false,
      gate_reason: null,
      message: null
    },
    expected: ['The chosen playback source is not available']
  },
  {
    label: 'teams_not_connected — points back at the connect button',
    result: {
      ok: false,
      status_text: '',
      source_id: null,
      track: null,
      teams_ready: false,
      code: 'teams_not_connected',
      suppressed: false,
      gate_reason: null,
      message: null
    },
    expected: ['Connect Microsoft Teams above, then test again']
  },
  {
    label: 'error — renders a bounded detail',
    result: {
      ok: false,
      status_text: '',
      source_id: null,
      track: null,
      teams_ready: true,
      code: 'error',
      suppressed: false,
      gate_reason: null,
      message: 'MPRIS bus unavailable'
    },
    expected: ['The status test failed', 'MPRIS bus unavailable']
  }
];

for (const statusCase of STATUS_CASES) {
  test(`Test my status renders ${statusCase.label}`, async ({ browser }) => {
    const { page, close } = await newWizardPage(
      browser,
      { width: 760, height: 860 },
      { testStatus: [statusCase.result] }
    );
    try {
      await page.locator('button[data-action="continue"]').click();
      await connectTeams(page);
      await expect(page.getByText('A preview only')).toBeVisible({ timeout: 15_000 });
      await page.locator('button[data-action="test-status"]').click();
      const result = page.locator('[data-testid="test-status-result"]');
      await expect(result).toBeVisible({ timeout: 15_000 });
      for (const text of statusCase.expected) {
        await expect(result).toContainText(text);
      }
    } finally {
      await close();
    }
  });
}

test('Test my status is read-only: nothing is saved and nothing is finished', async ({
  browser
}) => {
  const { page, close } = await newWizardPage(
    browser,
    { width: 760, height: 860 },
    { testStatus: [STATUS_CASES[0].result] }
  );
  try {
    await page.locator('button[data-action="continue"]').click();
    await connectTeams(page);
    const before = await page.evaluate(
      () => (window as unknown as { __pjCalls?: string[] }).__pjCalls?.length ?? 0
    );
    await page.locator('button[data-action="test-status"]').click();
    await expect(page.locator('[data-testid="test-status-result"]')).toBeVisible();
    // The read-only contract: the only command a Test-my-status click adds is
    // `test_status` itself — it saves no config and finishes no setup.
    const calls = await page.evaluate(
      () => (window as unknown as { __pjCalls?: string[] }).__pjCalls ?? []
    );
    const added = calls.slice(before);
    expect(added, 'commands issued by the Test my status click').toEqual(['test_status']);
    expect(calls).not.toContain('save_config');
    expect(calls).not.toContain('complete_onboarding');
    await expect(page.locator('.step-label')).toHaveText('Step 2 of 2');
  } finally {
    await close();
  }
});