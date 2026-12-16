/**
 * #548 / #549 / #550 / #552 — Settings navigation, notifications and the
 * theme picker, exercised through the real component.
 *
 *   - unsaved edits gate Back instead of being silently discarded (#548);
 *   - a denied OS permission must not leave the notification toggle on (#549);
 *   - a detached pane forwards reconnect navigation to the main window and
 *     never drives `reconnect_*` itself (#550);
 *   - the theme cards are a real radiogroup with arrow-key navigation (#552).
 *
 * Fails pre-fix: Back navigates away with the edits dropped, the toggle stays
 * checked after a denial, the detached pane invokes `reconnect_teams`, and the
 * cards expose `aria-pressed` inside a `radiogroup`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { tick } from 'svelte';
import type { Mock } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
  emitTo: vi.fn(async () => {})
}));
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => 'granted')
}));
vi.mock('#lib/stores/detach', () => ({
  popOut: vi.fn(async () => {}),
  popIn: vi.fn(async () => {}),
  focusDetached: vi.fn(async () => {})
}));

import { invoke } from '@tauri-apps/api/core';
import { emitTo } from '@tauri-apps/api/event';
import { isPermissionGranted, requestPermission } from '@tauri-apps/plugin-notification';
import { popIn } from '#lib/stores/detach';
import Settings from '#lib/components/Settings.svelte';
import { currentView } from '#lib/stores/app';
import { configStore, defaultConfig } from '#lib/stores/config';
import { notificationPreferences } from '#lib/stores/notifications';
import { authFlow, resetSpotifyAuthFlow, resetTeamsAuthFlow, setSpotifyPhase, setTeamsFailure, setTeamsPhase } from '#lib/stores/authFlow.svelte';
import { theme, density } from '#lib/stores/theme';
import { t, i18n, type TKey, type Locale } from '#lib/i18n';
// #955: the presence dropdown's labels are dictionary entries, so the test
// reads the three dictionaries the app ships rather than restating the copy.
import { en, type Dict } from '#lib/i18n/en';
import { de } from '#lib/i18n/de';
import { fr } from '#lib/i18n/fr';

// #693: the persist warning is captured in the always-mounted layout listener
// and rendered from the shared presence store, so the test drives the store,
// not an event this pane no longer subscribes to.
import { presence, INITIAL_PRESENCE, markAuthPersistWarning } from '#lib/stores/presence';

const invokeMock = invoke as unknown as Mock;
const emitToMock = emitTo as unknown as Mock;
const popInMock = popIn as unknown as Mock;
const isPermissionGrantedMock = isPermissionGranted as unknown as Mock;
const requestPermissionMock = requestPermission as unknown as Mock;

/** A configured install: the Spotify reconnect button needs a stored Client ID. */
function configuredConfig() {
  const cfg = structuredClone(defaultConfig);
  cfg.spotify.client_id = 'test-client-id';
  return cfg;
}

/** A configured install with every notification class off; tests opt in. */
function notificationsOffConfig() {
  const cfg = configuredConfig();
  cfg.notifications = {
    track_change: false,
    sync_stopped: false,
    auth_required: false,
    update_staged: false
  };
  return cfg;
}

/**
 * A configured install carrying two populated quiet-hours rows and two
 * populated track rules — the state #981's undo has to put back exactly, and
 * the state #741's reorder arrows are only rendered in.
 */
function populatedRulesConfig() {
  const cfg = configuredConfig();
  cfg.status_rules = {
    quiet_hours: [
      {
        enabled: true,
        start_minutes: 1320,
        end_minutes: 420,
        days: [1, 3],
        replacement_status: '🙈 quiet',
        presence_availability: '',
        presence_activity: '',
        pause_polling: true
      },
      {
        enabled: false,
        start_minutes: 600,
        end_minutes: 660,
        days: [2],
        replacement_status: 'later',
        presence_availability: '',
        presence_activity: '',
        pause_polling: false
      }
    ],
    track_rules: [
      {
        enabled: true,
        artist_substring: 'first',
        track_substring: 'opener',
        match_kind: 'substring',
        album_substring: '',
        show_substring: '',
        device_substring: '',
        playlist_uri: '',
        min_duration_seconds: 0,
        negate: false,
        replacement_status: '🎧 first',
        presence_availability: 'Busy',
        presence_activity: 'InACall',
        action: { kind: 'replace', status: '🎧 first' },
        days: [1, 2],
        start_minutes: 60,
        end_minutes: 1380
      },
      {
        enabled: false,
        artist_substring: 'second',
        track_substring: '',
        match_kind: 'exact',
        album_substring: 'album',
        show_substring: '',
        device_substring: 'laptop',
        playlist_uri: '',
        min_duration_seconds: 30,
        negate: true,
        replacement_status: '',
        presence_availability: '',
        presence_activity: '',
        action: { kind: 'snooze', minutes: 15 },
        days: [],
        start_minutes: 0,
        end_minutes: 1440
      }
    ]
  } as unknown as typeof cfg.status_rules;
  return cfg;
}

/**
 * Mount Settings and wait until `onMount` has adopted the loaded config: the
 * connected badge only renders once `get_sync_status` has answered, so the
 * form cannot be overwritten underneath the test.
 */
async function mountSettings(detached = false) {
  const result = render(Settings, { detached });
  await waitFor(() => {
    expect(result.container.querySelector('.ui-badge--success')).not.toBeNull();
  });
  return result;
}

const backButton = (container: HTMLElement) =>
  container.querySelector('.back-btn') as HTMLButtonElement;

const formatInput = (container: HTMLElement) =>
  container.querySelector('#status-format') as HTMLInputElement;

/** Find a button by its exact visible label (studio primitives replaced .btn-link/.btn-secondary). */
const findButton = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label
  ) as HTMLButtonElement;

const editRowButton = (container: HTMLElement, list: string, index: number) =>
  container.querySelector(
    `[data-rule-list="${list}"][data-rule-index="${index}"] button[aria-label="${t('rules.editRule')}"]`
  ) as HTMLButtonElement;

const removeRowButton = (container: HTMLElement, list: string, index: number) =>
  container.querySelector(
    `[data-rule-list="${list}"][data-rule-index="${index}"] button[aria-label="${t('rules.removeRule')}"]`
  ) as HTMLButtonElement;

function previewPayload(args: unknown): { locale?: string; profane_sample?: boolean } {
  if (typeof args !== 'object' || args === null) return {};
  const locale = 'locale' in args && typeof args.locale === 'string' ? args.locale : undefined;
  const profaneSample =
    'profane_sample' in args && typeof args.profane_sample === 'boolean'
      ? args.profane_sample
      : undefined;
  return { locale, profane_sample: profaneSample };
}
beforeEach(() => {
  presence.set({ ...INITIAL_PRESENCE });
  currentView.set('dashboard');
  configStore.set(configuredConfig());
  theme.set('dark');
  resetSpotifyAuthFlow();
  resetTeamsAuthFlow();
  isPermissionGrantedMock.mockResolvedValue(true);
  requestPermissionMock.mockResolvedValue('granted');
  emitToMock.mockClear();
  popInMock.mockClear();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
    switch (cmd) {
      case 'load_config':
        // The store's current value, not a fresh default: a test that seeds a
        // config before mounting must get that config back (#675).
        return get(configStore);
      case 'save_config':
        // The backend echoes the copy it persisted (#297).
        return args != null && typeof args === 'object' && 'config' in args ? args.config : undefined;
      case 'update_config':
        // Issue #789: the partial-write twin of save_config — the backend
        // merges the patch and echoes the converged document, same as #297.
        return args != null && typeof args === 'object' && 'patch' in args
          ? { ...get(configStore), ...(args.patch as object) }
          : get(configStore);
      case 'get_sync_status':
        return {
          is_syncing: false,
          current_track: null,
          spotify_connected: true,
          teams_connected: true
        };
      case 'get_spotify_granted_scopes':
        return ['user-modify-playback-state'];
      case 'get_teams_granted_scopes':
        return ['Presence.Read', 'profile'];
      default:
        return [];
    }
  });
});

afterEach(() => {
  cleanup();
});

describe('Settings dirty-navigation gate (#548)', () => {
  it('keeps the user on the form when Back is pressed with unsaved edits', async () => {
    const { container, getByRole } = await mountSettings();
    currentView.set('settings');
    expect(container.querySelector('.dirty-banner')).toBeNull();

    await fireEvent.input(formatInput(container), { target: { value: '🎧 {track}' } });
    await tick();
    expect(container.querySelector('.dirty-banner')).not.toBeNull();

    await fireEvent.click(backButton(container));
    // No navigation until the banner's Save / Discard / Stay choice is made.
    expect(get(currentView)).toBe('settings');
    expect(getByRole('button', { name: t('settings.stayHere') })).toBeTruthy();

    await fireEvent.click(getByRole('button', { name: t('settings.stayHere') }));
    await tick();
    expect(get(currentView)).toBe('settings');
    expect(container.querySelector('.dirty-banner')).not.toBeNull();
  });

  it('discards the edits and navigates once the user confirms', async () => {
    const { container, getByRole } = await mountSettings();
    currentView.set('settings');

    await fireEvent.input(formatInput(container), { target: { value: '🎧 {track}' } });
    await fireEvent.click(backButton(container));
    await fireEvent.click(getByRole('button', { name: t('settings.discardChanges') }));

    await waitFor(() => expect(get(currentView)).toBe('dashboard'));
  });

  it('saves first and then navigates', async () => {
    const { container, getByRole } = await mountSettings();
    currentView.set('settings');

    await fireEvent.input(formatInput(container), { target: { value: '🎧 {track}' } });
    await fireEvent.click(backButton(container));
    await fireEvent.click(getByRole('button', { name: t('settings.saveAndLeave') }));

    await waitFor(() => expect(get(currentView)).toBe('dashboard'));
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(true);
  });

  it('navigates straight through when nothing is dirty', async () => {
    const { container } = await mountSettings();
    currentView.set('settings');

    await fireEvent.click(backButton(container));
    expect(get(currentView)).toBe('dashboard');
    expect(container.querySelector('.dirty-banner')).toBeNull();
  });
});

describe('Settings detached reconnect guard (#550)', () => {
  it('forwards a detached Teams reconnect to the main window instead of invoking it', async () => {
    const { getByRole } = await mountSettings(true);

    await fireEvent.click(getByRole('button', { name: t('reconnect.reconnectTeams') }));

    await waitFor(() => expect(emitToMock).toHaveBeenCalledWith('main', 'navigate', 'settings'));
    expect(popInMock).toHaveBeenCalledWith('settings');
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_teams')).toBe(false);
  });

  it('forwards a detached Spotify reconnect the same way', async () => {
    const { getByRole } = await mountSettings(true);

    await fireEvent.click(getByRole('button', { name: t('settings.reconnectSpotify') }));

    await waitFor(() => expect(emitToMock).toHaveBeenCalledWith('main', 'navigate', 'settings'));
    expect(popInMock).toHaveBeenCalledWith('settings');
    expect(invokeMock.mock.calls.some(([cmd]) => cmd.startsWith('reconnect_spotify'))).toBe(false);
  });

  it('re-authorizes from the main window without clearing stored credentials (#554)', async () => {
    const { getByRole } = await mountSettings(false);

    await fireEvent.click(getByRole('button', { name: t('settings.reconnectSpotify') }));

    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_spotify_session')).toBe(true)
    );
    // `reconnect_spotify` wipes the tokens *and* the keychain client_secret.
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_spotify')).toBe(false);
    const call = invokeMock.mock.calls.find(([cmd]) => cmd === 'reconnect_spotify_session');
    expect(call?.[1]).toEqual({
      clientId: 'test-client-id',
      redirectUri: 'http://127.0.0.1:8899/callback'
    });
  });

  it('still drives the reconnect command from the main window', async () => {
    const { getByRole } = await mountSettings(false);

    await fireEvent.click(getByRole('button', { name: t('reconnect.reconnectTeams') }));

    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_teams')).toBe(true)
    );
    expect(emitToMock).not.toHaveBeenCalled();
  });
});

/**
 * #549's rule, now one toggle per class (#675): the OS prompt's answer
 * decides whether a class may notify, a denial leaves the toggle off and
 * says why, and a granted opt-in is persisted into the config — the
 * `localStorage` boolean the pre-4.7 card wrote is gone.
 */
describe('Settings notification classes (#549, #675)', () => {
  const classToggle = (container: HTMLElement, cls: string) =>
    container.querySelector(`#notifications-${cls}`) as HTMLInputElement;

  it('renders one toggle per class', async () => {
    const { container } = await mountSettings();

    for (const cls of ['track_change', 'sync_stopped', 'auth_required', 'update_staged']) {
      expect(classToggle(container, cls)).not.toBeNull();
    }
    expect(classToggle(container, 'track_change').checked).toBe(true);
  });

  it('leaves the toggle off and explains when permission is denied', async () => {
    configStore.set(notificationsOffConfig());
    isPermissionGrantedMock.mockResolvedValue(false);
    requestPermissionMock.mockResolvedValue('denied');
    const { container } = await mountSettings();
    const box = classToggle(container, 'sync_stopped');

    await fireEvent.click(box);
    await waitFor(() =>
      expect(container.querySelector('.error-message')?.textContent).toBe(
        t('settings.notificationsDenied')
      )
    );

    expect(box.checked).toBe(false);
    expect(get(notificationPreferences).sync_stopped).toBe(false);
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(false);
  });

  it('records the opt-in in the config when permission is granted', async () => {
    configStore.set(notificationsOffConfig());
    const { container } = await mountSettings();
    const box = classToggle(container, 'sync_stopped');

    await fireEvent.click(box);
    await waitFor(() => expect(get(notificationPreferences).sync_stopped).toBe(true));
    expect(get(configStore).notifications.sync_stopped).toBe(true);
    // The pre-4.7 key is not written any more — config.json owns the value.
    expect(localStorage.getItem('notificationsEnabled')).toBeNull();
  });

  /**
   * #675 regression: two Settings views genuinely coexist (C7 — a popped-out
   * pane opens beside the main window's own Settings). The form's
   * `localConfig` is a snapshot, so before the notifications section started
   * following the shared store, a Save in the *other* view wrote its stale
   * section back and un-ticked the class the user had just turned on — a
   * failure mode the pre-4.7 `localStorage` flag could not have, since no Save
   * touched it.
   */
  it('keeps a toggle made in the sibling Settings view when this view saves', async () => {
    configStore.set(notificationsOffConfig());
    const main = await mountSettings();
    const sibling = await mountSettings(true);

    await fireEvent.click(classToggle(sibling.container, 'sync_stopped'));
    await waitFor(() => expect(get(notificationPreferences).sync_stopped).toBe(true));

    // The main view's form was loaded before that toggle and is not dirty for
    // the class, so its Save now has to carry the choice the sibling made.
    const savesBefore = invokeMock.mock.calls.filter(([cmd]) => cmd === 'save_config').length;
    await fireEvent.click(main.container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() =>
      expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'save_config').length).toBeGreaterThan(
        savesBefore
      )
    );

    const saved = invokeMock.mock.calls.filter(([cmd]) => cmd === 'save_config').at(-1)?.[1] as {
      config: { notifications: Record<string, boolean> };
    };
    expect(saved.config.notifications.sync_stopped).toBe(true);
  });
});

describe('Settings theme picker semantics (#552, #680)', () => {
  it('exposes three radios with aria-checked, a roving tabindex and arrow keys', async () => {
    const { container } = await mountSettings();
    await waitFor(() => expect(container.querySelectorAll('[role="radio"]').length).toBe(3));

    const radios = [...container.querySelectorAll<HTMLElement>('[role="radio"]')];
    const [dark, light, system] = radios;
    expect(dark.getAttribute('aria-checked')).toBe('true');
    expect(light.getAttribute('aria-checked')).toBe('false');
    expect(system.getAttribute('aria-checked')).toBe('false');
    expect(dark.getAttribute('aria-pressed')).toBeNull();
    expect(radios.filter((r) => r.getAttribute('tabindex') === '0').length).toBe(1);

    await fireEvent.keyDown(dark, { key: 'ArrowRight' });
    await tick();
    expect(get(theme)).toBe('light');
    expect(light.getAttribute('aria-checked')).toBe('true');
    expect(dark.getAttribute('aria-checked')).toBe('false');
    expect(document.activeElement).toBe(light);

    // #680: the third card is reachable by the same walk, and wraps around.
    await fireEvent.keyDown(light, { key: 'ArrowRight' });
    await tick();
    expect(get(theme)).toBe('system');
    expect(system.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(system);

    await fireEvent.keyDown(system, { key: 'ArrowLeft' });
    await tick();
    expect(get(theme)).toBe('light');
    await fireEvent.keyDown(light, { key: 'ArrowLeft' });
    await tick();
    expect(get(theme)).toBe('dark');
  });

  it('selects the system preference and toggles compact density (#680)', async () => {
    const { container } = await mountSettings();
    await waitFor(() => expect(container.querySelectorAll('[role="radio"]').length).toBe(3));

    const radios = [...container.querySelectorAll<HTMLElement>('[role="radio"]')];
    await fireEvent.click(radios[2]);
    await tick();
    expect(get(theme)).toBe('system');
    // jsdom has no matchMedia here, so `system` resolves to the dark default.
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    const compact = container.querySelector('#compact-density') as HTMLInputElement;
    expect(compact).not.toBeNull();
    expect(compact.checked).toBe(false);

    await fireEvent.click(compact);
    await tick();
    expect(document.documentElement.getAttribute('data-density')).toBe('compact');
    expect(localStorage.getItem('presencejam:density')).toBe('compact');

    await fireEvent.click(compact);
    await tick();
    expect(document.documentElement.getAttribute('data-density')).toBe('comfortable');
  });
});

/**
 * Findings #634/#635/#637 + issue #538: the 4.6 Settings controls.
 *
 * Every one of these fields existed in `config.json` (or in Rust) with no
 * editor at all, so a user could only reach them by hand-editing the file:
 * the quiet-hours replacement status, the custom profanity lexicon, the
 * paused-backoff ceiling, the manual-status policy, the out-of-office gate and
 * the per-rule presence action. They are exercised through the real component,
 * with the same clamps the backend applies (`clamp_teams` /
 * `clamp_polling` / `clamp_rules`).
 *
 * Fails pre-fix: none of these controls renders, so every `querySelector`
 * below returns null.
 */
describe('Settings presence-rules and orphaned-field controls (#538/#634/#635/#637)', () => {
  it('renders the manual-status and out-of-office policies, off/on by default', async () => {
    const { container } = await mountSettings();

    const manual = container.querySelector('#respect-manual-status') as HTMLInputElement;
    const ooo = container.querySelector('#gate-out-of-office') as HTMLInputElement;
    expect(manual).not.toBeNull();
    expect(ooo).not.toBeNull();
    // Mirrors the Rust serde defaults: manual status respected, OOO opt-in.
    expect(manual.checked).toBe(true);
    expect(ooo.checked).toBe(false);

    await fireEvent.click(ooo);
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => expect(get(configStore).teams.gate_when_out_of_office).toBe(true));
  });

  it('posts the quiet-hours replacement text and its presence action', async () => {
    const { container } = await mountSettings();

    const addQuiet = findButton(container, t('rules.addQuietHours'));
    await fireEvent.click(addQuiet);
    await tick();

    const replacement = container.querySelector(
      'input[aria-label="' + t('rules.replacementPlaceholder') + '"]'
    ) as HTMLInputElement;
    expect(replacement).not.toBeNull();
    await fireEvent.input(replacement, { target: { value: '🌙 Back at 09:00' } });

    const presence = container.querySelector(
      'select[aria-label="' + t('rules.presenceLabel') + '"]'
    ) as HTMLSelectElement;
    expect(presence).not.toBeNull();
    // Only the five documented setPresence combinations are offered — the
    // "don't change my presence" option plus the closed set.
    expect(presence.querySelectorAll('option').length).toBe(6);
    await fireEvent.change(presence, { target: { value: 'Away|Away' } });
    await fireEvent.click(findButton(container, t('rules.editorApply')));
    await tick();

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      const entry = get(configStore).status_rules.quiet_hours[0];
      expect(entry.replacement_status).toBe('🌙 Back at 09:00');
      expect(entry.presence_availability).toBe('Away');
      expect(entry.presence_activity).toBe('Away');
    });
  });

  it('bounds the custom lexicon to the same 64x32 the backend enforces', async () => {
    const { container } = await mountSettings();

    const area = container.querySelector('#profanity-extra-words') as HTMLTextAreaElement;
    expect(area).not.toBeNull();
    const longWord = 'x'.repeat(40);
    const many = [...Array(70).keys()].map((i) => `word${i}`);
    await fireEvent.input(area, { target: { value: [longWord, ...many].join('\n') } });
    await tick();

    // The clamp hint tells the user what will actually be matched.
    expect(container.querySelector('.clamp-hint')?.textContent).toContain('64');

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      const words = get(configStore).teams.profanity_extra_words;
      expect(words.length).toBe(64);
      expect(words[0].length).toBe(32);
    });
  });

  it('bounds the paused-backoff ceiling to the backend clamp range', async () => {
    const { container } = await mountSettings();

    const input = container.querySelector('#pause-backoff-max') as HTMLInputElement;
    expect(input).not.toBeNull();
    // The native bounds mirror clamp_polling's 60..=3600.
    expect(input.min).toBe('60');
    expect(input.max).toBe('3600');

    await fireEvent.input(input, { target: { value: '99999' } });
    await tick();
    // Out-of-range input surfaces the effective value instead of silently
    // storing something the backend will rewrite.
    // The hint names the effective range/value the backend will store (the
    // test harness's `save_config` echo is an identity, so the clamp itself is
    // pinned by the Rust test `test_clamp_polling_...`).
    const hint = container.querySelector('.clamp-hint')?.textContent ?? '';
    expect(hint).toContain('3');
    expect(hint).toContain('60');
  });
});

/**
 * Issue #538 follow-up: the custom lexicon must reach the MATCHER, not just
 * the store. The Settings preview is the one call site where that is
 * observable without a playing track, so it pins the wiring: `preview_status`
 * receives the same (clamped) list the save path persists.
 *
 * Fails pre-fix: the preview invoked `preview_status` without `extra_words`,
 * so a word the user just added showed no effect in the preview.
 */
describe('Settings custom lexicon reaches the profanity matcher (#538)', () => {
  it('passes the clamped extra words to preview_status', async () => {
    const { container } = await mountSettings();

    const area = container.querySelector('#profanity-extra-words') as HTMLTextAreaElement;
    expect(area).not.toBeNull();
    await fireEvent.input(area, { target: { value: 'flurble\nbadword' } });

    await waitFor(() => {
      const call = invokeMock.mock.calls.find(
        ([cmd, args]) =>
          cmd === 'preview_status' &&
          (args as { extra_words?: unknown })?.extra_words instanceof Array
      );
      expect(call).toBeTruthy();
      expect((call![1] as { extra_words: string[] }).extra_words).toEqual([
        'flurble',
        'badword'
      ]);
    });
  });
});

/**
 * #693 — a Teams sign-in whose tokens could not be persisted (locked
 * keychain, full disk) used to fail silently: `poll_teams_auth` kept the
 * session in memory and emitted `teams-auth-persist-warning`, but nothing
 * listened, so the user only found out when the session was gone after a
 * restart. The always-mounted layout listener captures it into the shared
 * presence store (S2's half); this pane renders it and offers the retry.
 *
 * Fails pre-fix: nothing stored or rendered the warning, so no banner
 * appeared and no retry path existed.
 */
describe('Settings Teams persistence warning (#693)', () => {
  const persistBanner = (container: HTMLElement, text: string) =>
    [...container.querySelectorAll('.ui-banner')].find((el) =>
      el.textContent?.includes(text)
    ) as HTMLElement | undefined;

  it('renders the captured warning and clears it from the reconnect that retries the save', async () => {
    markAuthPersistWarning('teams', 'tokens could not be written');
    const { container } = await mountSettings();

    const text = t('settings.authPersistWarning', { provider: t('settings.sectionTeams') });
    const banner = persistBanner(container, text);
    expect(banner).toBeDefined();
    const reconnect = [...(banner?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent?.trim() === t('common.reconnect')
    ) as HTMLButtonElement | undefined;
    expect(reconnect?.textContent).toContain(t('common.reconnect'));

    // The retry path: reconnecting re-runs the sign-in (and its persist), and
    // the warning clears so a success leaves no banner behind.
    await fireEvent.click(reconnect as HTMLButtonElement);
    await waitFor(() => expect(get(presence).authPersistWarning).toBeNull());
    expect(persistBanner(container, text)).toBeUndefined();
    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_teams')).toBe(true)
    );
  });

  it('is dismissable without a reconnect, so an unfixable cause is not a permanent banner', async () => {
    markAuthPersistWarning('teams', 'keychain is locked');
    const { container } = await mountSettings();
    const text = t('settings.authPersistWarning', { provider: t('settings.sectionTeams') });
    const banner = persistBanner(container, text);
    expect(banner).toBeDefined();

    const dismiss = banner?.querySelector(
      `button[aria-label="${t('common.dismiss')}"]`
    ) as HTMLButtonElement | null;
    expect(dismiss).not.toBeNull();
    await fireEvent.click(dismiss as HTMLButtonElement);

    await waitFor(() => expect(get(presence).authPersistWarning).toBeNull());
    expect(persistBanner(container, text)).toBeUndefined();
    // Dismissing is not a retry: it must not re-run the sign-in.
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_teams')).toBe(false);
  });

  it('shows no banner while the store holds no persistence fault', async () => {
    const { container } = await mountSettings();
    expect(
      persistBanner(
        container,
        t('settings.authPersistWarning', { provider: t('settings.sectionTeams') })
      )
    ).toBeUndefined();
    expect(
      persistBanner(
        container,
        t('settings.authPersistWarning', { provider: t('settings.sectionSpotify') })
      )
    ).toBeUndefined();
  });

  // Issue #932: the Spotify mirror of the Teams banner. Same component,
  // different provider — the copy must mention "Spotify" and the retry
  // must drive `reconnect_spotify_session` (not `reconnect_teams`).
  it('renders a Spotify persistence warning and triggers reconnect_spotify_session (#932)', async () => {
    markAuthPersistWarning('spotify', 'spotify tokens could not be written');
    const { container } = await mountSettings();

    const text = t('settings.authPersistWarning', { provider: t('settings.sectionSpotify') });
    const banner = persistBanner(container, text);
    expect(banner).toBeDefined();

    const reconnect = [...(banner?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent?.trim() === t('common.reconnect')
    ) as HTMLButtonElement | undefined;
    expect(reconnect?.textContent).toContain(t('common.reconnect'));
    await fireEvent.click(reconnect as HTMLButtonElement);
    await waitFor(() => expect(get(presence).authPersistWarning).toBeNull());
    expect(persistBanner(container, text)).toBeUndefined();
    await waitFor(() =>
      expect(
        invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_spotify_session')
      ).toBe(true)
    );
    // The provider must drive the *Spotify* retry, not Teams — the old
    // banner hard-coded `reconnectTeams` (#693/562) which would have sent
    // the user to the wrong place for a Spotify persist failure.
    expect(
      invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_teams')
    ).toBe(false);
  });
});


/**
 * S4 (issue #672): the rules card's scheduling, priority and manual-status
 * controls, exercised through the real component.
 *
 * Fails pre-fix: a track-rule row has no window inputs, no weekday picker and
 * no reorder controls, quiet hours have no pause-polling toggle, and the two
 * manual-status texts have no editor — so every `querySelector` below is null
 * and a saved rule carries no schedule.
 */
describe('Settings rule scheduling and priority controls (S4/#672)', () => {
  async function openAddTrack(container: HTMLElement) {
    await fireEvent.click(findButton(container, t('rules.addTrackRule')));
    await tick();
  }
  async function openAddQuiet(container: HTMLElement) {
    await fireEvent.click(findButton(container, t('rules.addQuietHours')));
    await tick();
  }
  async function applySheet(container: HTMLElement) {
    await fireEvent.click(findButton(container, t('rules.editorApply')));
    await tick();
  }
  async function openEdit(container: HTMLElement, list: string, index: number) {
    await fireEvent.click(editRowButton(container, list, index));
    await tick();
  }

  it('saves a track rule window and weekday set', async () => {
    const { container } = await mountSettings();

    await openAddTrack(container);
    const sheet = container.querySelector('.ui-sheet') as HTMLElement;
    expect(sheet).not.toBeNull();
    const start = sheet.querySelector(
      'input[aria-label="' + t('rules.ruleStart') + '"]'
    ) as HTMLInputElement;
    const end = sheet.querySelector(
      'input[aria-label="' + t('rules.ruleEnd') + '"]'
    ) as HTMLInputElement;
    // The new rule starts as the config default — every day, the whole day
    // (the 1440 end renders as midnight).
    expect(start.value).toBe('00:00');
    expect(end.value).toBe('00:00');

    await fireEvent.change(start, { target: { value: '08:00' } });
    await fireEvent.change(end, { target: { value: '17:00' } });
    const days = sheet.querySelector(
      '[role="group"][aria-label="' + t('rules.ruleDays') + '"]'
    ) as HTMLElement;
    // Index 0 is Monday.
    await fireEvent.click(days.querySelectorAll('input[type="checkbox"]')[0] as HTMLElement);
    await tick();
    await applySheet(container);

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      const rule = get(configStore).status_rules.track_rules[0];
      expect(rule.start_minutes).toBe(480);
      expect(rule.end_minutes).toBe(1020);
      expect(rule.days).toEqual([1]);
    });
  });

  it('treats a picked 00:00 end time as the end of the day, not an empty window', async () => {
    const { container } = await mountSettings();

    await openAddTrack(container);
    let end = container.querySelector(
      'input[aria-label="' + t('rules.ruleEnd') + '"]'
    ) as HTMLInputElement;
    await fireEvent.change(end, { target: { value: '23:00' } });
    await applySheet(container);
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      expect(get(configStore).status_rules.track_rules[0].end_minutes).toBe(1380);
    });

    // Reopen the saved rule: 00:00 is midnight — the same instant as the
    // config's 1440 end of day, not an empty 0..0 window that would silently
    // never match.
    await openEdit(container, 'track_rules', 0);
    end = container.querySelector(
      'input[aria-label="' + t('rules.ruleEnd') + '"]'
    ) as HTMLInputElement;
    await fireEvent.change(end, { target: { value: '00:00' } });
    await applySheet(container);
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      expect(get(configStore).status_rules.track_rules[0].end_minutes).toBe(1440);
    });
  });

  it('reorders rules, because the first match wins', async () => {
    const { container } = await mountSettings();

    await openAddTrack(container);
    await fireEvent.input(
      container.querySelector('input[aria-label="' + t('rules.artistPlaceholder') + '"]') as HTMLElement,
      { target: { value: 'first' } }
    );
    await applySheet(container);
    await openAddTrack(container);
    await fireEvent.input(
      container.querySelector('input[aria-label="' + t('rules.artistPlaceholder') + '"]') as HTMLElement,
      { target: { value: 'second' } }
    );
    await applySheet(container);
    await tick();

    // The first row's "up" control is disabled; the second row moves up.
    const upFirst = container.querySelector(
      'button[aria-label="' + t('rules.moveRuleUp', { n: 1 }) + '"]'
    ) as HTMLButtonElement;
    expect(upFirst.disabled).toBe(true);
    await fireEvent.click(
      container.querySelector(
        'button[aria-label="' + t('rules.moveRuleUp', { n: 2 }) + '"]'
      ) as HTMLElement
    );
    await tick();

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      expect(
        get(configStore).status_rules.track_rules.map((r) => r.artist_substring)
      ).toEqual(['second', 'first']);
    });
  });

  it('resets the two manual-status editors the rules card renders', async () => {
    const { container } = await mountSettings();

    const pausedText = container.querySelector(
      'input[aria-label="' + t('rules.pausedStatusPlaceholder') + '"]'
    ) as HTMLInputElement;
    const stoppedText = container.querySelector(
      'input[aria-label="' + t('rules.stoppedStatusPlaceholder') + '"]'
    ) as HTMLInputElement;
    await fireEvent.input(pausedText, { target: { value: 'Back in 5' } });
    await fireEvent.input(stoppedText, { target: { value: 'Idle' } });
    await tick();

    // Scope to the rules card: three other cards carry a "reset to default"
    // control, and the first one in DOM order belongs to the presence card.
    const rulesCard = [...container.querySelectorAll('section.card')].find(
      (section) => section.querySelector('h2')?.textContent?.trim() === t('rules.sectionTitle')
    ) as HTMLElement;
    const reset = findButton(rulesCard, t('common.resetToDefault'));
    await fireEvent.click(reset);
    await tick();

    // The visible editors are back to the defaults, not left stale.
    expect(pausedText.value).toBe(defaultConfig.teams.paused_status_format);
    expect(stoppedText.value).toBe(defaultConfig.teams.stopped_status_format);

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      expect(get(configStore).teams.paused_status_format).toBe(
        defaultConfig.teams.paused_status_format
      );
      expect(get(configStore).teams.stopped_status_format).toBe(
        defaultConfig.teams.stopped_status_format
      );
    });
  });

  it('treats a picked 00:00 end time as midnight on a quiet window too', async () => {
    const { container } = await mountSettings();

    await openAddQuiet(container);

    // The new entry defaults to 22:00–07:00; picking 00:00 for the end must save
    // midnight (= 1440, the end of the day) rather than 0, which would be an
    // empty window the user cannot tell from a broken rule.
    const start = container.querySelector(
      'input[aria-label="' + t('rules.quietStart') + '"]'
    ) as HTMLInputElement;
    const end = container.querySelector(
      'input[aria-label="' + t('rules.quietEnd') + '"]'
    ) as HTMLInputElement;
    expect(start.value).toBe('22:00');
    expect(end.value).toBe('07:00');
    await fireEvent.change(start, { target: { value: '00:00' } });
    await fireEvent.change(end, { target: { value: '00:00' } });
    await applySheet(container);
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);

    await waitFor(() => {
      const entry = get(configStore).status_rules.quiet_hours[0];
      expect(entry.start_minutes).toBe(0);
      expect(entry.end_minutes).toBe(1440);
    });
  });

  it('saves the pause-polling toggle and the two manual-status texts', async () => {
    const { container } = await mountSettings();

    await openAddQuiet(container);

    const pauseToggle = container.querySelector('#quiet-pause-polling') as HTMLInputElement;
    expect(pauseToggle).not.toBeNull();
    expect(pauseToggle.checked).toBe(false);

    const pausedText = container.querySelector(
      'input[aria-label="' + t('rules.pausedStatusPlaceholder') + '"]'
    ) as HTMLInputElement;
    const stoppedText = container.querySelector(
      'input[aria-label="' + t('rules.stoppedStatusPlaceholder') + '"]'
    ) as HTMLInputElement;
    // The editors show the Rust serde defaults.
    expect(pausedText.value).toBe('Paused');
    expect(stoppedText.value).toBe('Nothing playing on Spotify');

    await fireEvent.click(pauseToggle);
    await fireEvent.input(pausedText, { target: { value: 'Back in 5' } });
    await fireEvent.input(stoppedText, { target: { value: 'Idle' } });
    await tick();
    await applySheet(container);

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      expect(get(configStore).status_rules.quiet_hours[0].pause_polling).toBe(true);
      expect(get(configStore).teams.paused_status_format).toBe('Back in 5');
      expect(get(configStore).teams.stopped_status_format).toBe('Idle');
    });
  });
});

/**
 * 4.7.0 (#673): the Logging and Backup cards.
 *
 * The Rust half is covered by `config.rs` tests (rotation clamps, the export
 * document, import validation); what only this test can pin is the seam —
 * the logging fields ride the normal `save_config` path, and the two backup
 * buttons reach the commands the Rust side registers, with the localized
 * dialog title as the only argument.
 */
describe('Settings logging and backup cards (#673)', () => {
  const buttonByText = (container: HTMLElement, label: string) =>
    [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === label
    ) as HTMLButtonElement;

  /** Serve the backup commands; everything else keeps the harness default. */
  function armBackupCommands(exportPath: string | null, importPath: string | null) {
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'load_config') return configuredConfig();
      if (cmd === 'get_sync_status') {
        return {
          is_syncing: false,
          current_track: null,
          spotify_connected: true,
          teams_connected: true
        };
      }
      if (cmd === 'get_spotify_granted_scopes') return ['user-modify-playback-state'];
      if (cmd === 'get_teams_granted_scopes') return ['Presence.Read', 'profile'];
      if (cmd === 'export_config') return exportPath;
      if (cmd === 'import_config') {
        // `null` is the command's "declined or dismissed" answer (the
        // confirmation lives in Rust), so a null path here exercises the
        // decline branch rather than the success one.
        return importPath === null ? null : { path: importPath, config: configuredConfig() };
      }
      if (args != null && typeof args === 'object' && 'config' in args) return args.config;
      return [];
    });
  }

  it('saves the rotation fields through the normal save path', async () => {
    const { container } = await mountSettings();

    const keepInput = container.querySelector('#log-keep-files') as HTMLInputElement;
    expect(keepInput).not.toBeNull();
    await fireEvent.input(keepInput, { target: { value: '7' } });

    await fireEvent.click(buttonByText(container, t('settings.saveChanges')));

    await waitFor(() => {
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(true);
      // The harness echoes the payload back and Settings adopts it (#297), so
      // the store holding the typed value proves the card's binding is live —
      // the u64 wire encoding is pinned in tests/stores.test.ts, where the
      // payload shape is the subject rather than a harness artefact.
      expect(get(configStore).logging.keep_files).toBe(7);
    });
  });

  it('exports through export_config and reports the resolved path', async () => {
    const { container } = await mountSettings();
    const exportPath = '/tmp/presencejam-config-4.7.0-20260917-040506.json';
    armBackupCommands(exportPath, '/tmp/imported.json');

    await fireEvent.click(buttonByText(container, t('settings.backupExport')));

    await waitFor(() => {
      const call = invokeMock.mock.calls.find(([cmd]) => cmd === 'export_config');
      expect(call).toBeTruthy();
      // The dialog title is the localized string: Rust renders the native
      // dialog and has no dictionary of its own.
      expect(call![1]).toEqual({ title: t('settings.backupExportDialogTitle') });
    });
    await waitFor(() => {
      expect(container.textContent).toContain(exportPath);
    });
  });

  // The overwrite confirmation is the Rust command's native message dialog (so
  // it behaves the same in the main window and a popped-out pane); the card's
  // only job is to hand it the localized copy and honour a decline.
  const importArgs = (container: HTMLElement) => {
    const call = invokeMock.mock.calls.find(([cmd]) => cmd === 'import_config');
    expect(call).toBeTruthy();
    return call![1];
  };

  it('passes the localized confirm copy, and a decline changes nothing', async () => {
    const { container } = await mountSettings();
    // A null import outcome is the command's "declined or dismissed" answer.
    armBackupCommands(null, null);
    const loadsBefore = invokeMock.mock.calls.filter(([cmd]) => cmd === 'load_config').length;

    await fireEvent.click(buttonByText(container, t('settings.backupImport')));

    await waitFor(() => {
      // Rust has no dictionary: every user-visible string of the confirmation
      // travels with the call, including both button labels (the plugin's own
      // defaults are English).
      expect(importArgs(container)).toEqual({
        title: t('settings.backupImportDialogTitle'),
        confirmBody: t('settings.backupConfirmOverwrite'),
        confirmOk: t('common.yes'),
        confirmCancel: t('common.no')
      });
    });
    // Drain the click's await chain before asserting on its absence: the
    // `waitFor` above returns as soon as the call is recorded, which is before
    // the card's continuation would have run. Two flushes (Svelte's update plus
    // the promise chain behind the mocked invoke) are deterministic and, unlike
    // a timer, do not tie the test to wall-clock time. Without this the
    // "no message" check could pass by winning a race — the positive half of
    // the pair is the next test, which does see `settings.backupImported`.
    await tick();
    await tick();
    // A decline is a clean no-op in the card: no reload, and no status message
    // (neither the imported path nor an error). That the file itself was left
    // alone is `declined_import_touches_nothing`'s business on the Rust side,
    // where the real files are. Scoped to the backup card: other cards now
    // carry `role="status"` lines of their own (the shortcuts rows, #676), and
    // an unscoped query would be asserting about *them*.
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'load_config').length).toBe(loadsBefore);
    const backupCard = buttonByText(container, t('settings.backupImport')).closest('.card');
    expect(backupCard?.querySelector('[role="status"]')).toBeNull();
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'import_config')).toHaveLength(1);
  });

  it('imports after confirmation and adopts the reloaded config', async () => {
    const { container } = await mountSettings();
    armBackupCommands(null, '/tmp/imported.json');
    const loadsBefore = invokeMock.mock.calls.filter(([cmd]) => cmd === 'load_config').length;

    await fireEvent.click(buttonByText(container, t('settings.backupImport')));

    await waitFor(() => {
      expect(importArgs(container)).toEqual({
        title: t('settings.backupImportDialogTitle'),
        confirmBody: t('settings.backupConfirmOverwrite'),
        confirmOk: t('common.yes'),
        confirmCancel: t('common.no')
      });
    });
    // The UI reloads from the file the import wrote rather than trusting a
    // pre-import copy — the store must come from `load_config`, not the
    // `ImportOutcome` payload alone.
    await waitFor(() => {
      expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'load_config').length).toBeGreaterThan(
        loadsBefore
      );
    });
    await waitFor(() => {
      expect(container.textContent).toContain('/tmp/imported.json');
    });
  });
});

/**
 * #678 (update-channel slice) — the release channel is a real config field:
 * the picker must both save the choice into the persisted payload and show
 * the persisted value on the next launch.
 *
 * Fails pre-fix: there is no channel field and no Updates card.
 */
describe('Settings update channel (#678)', () => {
  it('saves the chosen channel into the config payload', async () => {
    const { container, getByRole } = await mountSettings();
    const select = container.querySelector('#update-channel') as HTMLSelectElement;
    expect(select.value).toBe('stable');

    await fireEvent.change(select, { target: { value: 'beta' } });
    await tick();
    // #966: the banner carries a Save of the same name while the draft is
    // dirty, so this test names the footer control explicitly.
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLButtonElement);

    // The harness's `save_config` echo returns exactly the payload it was
    // given (#297), so a store that settled on `beta` can only have received
    // it from the picker's saved payload.
    await waitFor(() => expect(get(configStore).updates.channel).toBe('beta'));
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(true);
  });

  it('shows the persisted channel after a relaunch', async () => {
    const base = invokeMock.getMockImplementation()!;
    const beta = structuredClone(defaultConfig);
    beta.updates = { channel: 'beta' };
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) =>
      cmd === 'load_config' ? beta : base(cmd, args)
    );

    const { container } = await mountSettings();
    const select = container.querySelector('#update-channel') as HTMLSelectElement;
    expect(select.value).toBe('beta');
  });
});

/**
 * #733 — the profanity card used to render the "preview profane sample"
 * toggle twice against the same state and the same DOM id, so one `label[for]`
 * resolved to two controls and any `getElementById` lookup was ambiguous.
 *
 * Fails pre-fix: two elements carry `profanity-preview-sample` in both filter
 * states, and two labels point at it.
 */
describe('Settings profanity card a11y (#733)', () => {
  function profanityConfig(on: boolean) {
    const cfg = configuredConfig();
    cfg.teams.profanity_filter = on;
    return cfg;
  }

  /** The name a browser computes: aria-labelledby, aria-label, `label[for]`,
   * or an ancestor `<label>`. */
  function accessibleName(el: HTMLElement): string {
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      return labelledBy
        .split(/\s+/)
        .map((id) => el.ownerDocument.getElementById(id)?.textContent?.trim() ?? '')
        .join(' ')
        .trim();
    }
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) return ariaLabel.trim();
    if (el.id) {
      const forLabel = el.ownerDocument.querySelector(`label[for="${el.id}"]`);
      if (forLabel) return (forLabel.textContent ?? '').trim();
    }
    return (el.closest('label')?.textContent ?? '').trim();
  }

  for (const on of [true, false]) {
    it(`renders unique ids and names every checkbox (filter ${on ? 'on' : 'off'})`, async () => {
      configStore.set(profanityConfig(on));
      const { container } = await mountSettings();

      const ids = [...container.querySelectorAll<HTMLElement>('[id]')].map((el) => el.id);
      expect(ids.length).toBeGreaterThan(0);
      expect(new Set(ids).size).toBe(ids.length);

      const checkboxes = [
        ...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
      ];
      expect(checkboxes.length).toBeGreaterThan(0);
      for (const box of checkboxes) {
        expect(accessibleName(box)).not.toBe('');
      }
    });
  }

  it('associates the preview-sample toggle with exactly one label and one input', async () => {
    configStore.set(profanityConfig(true));
    const { container } = await mountSettings();

    const labels = [...container.querySelectorAll('label[for="profanity-preview-sample"]')];
    const boxes = [...container.querySelectorAll<HTMLInputElement>('#profanity-preview-sample')];
    expect(labels).toHaveLength(1);
    expect(boxes).toHaveLength(1);
    // The pair is the row the user sees, not two rows sharing one id.
    expect(boxes[0].closest('.ui-setting-row')?.contains(labels[0])).toBe(true);
  });
});

/**
 * #746 — every rule row is a `role="group"`; both rows of a list used to carry
 * the same `aria-label`, so rule 2 announced itself as rule 1 and the reorder
 * and Remove controls gave the user nothing to disambiguate them with.
 *
 * Fails pre-fix: the names come back as two bare labels with no position.
 */
describe('Settings rule group names (#746)', () => {
  function twoRulesConfig() {
    const cfg = configuredConfig();
    cfg.status_rules = {
      quiet_hours: [
        {
          enabled: true,
          start_minutes: 1320,
          end_minutes: 420,
          days: [],
          replacement_status: '',
          presence_availability: '',
          presence_activity: '',
          pause_polling: false
        },
        {
          enabled: false,
          start_minutes: 600,
          end_minutes: 660,
          days: [1],
          replacement_status: '',
          presence_availability: '',
          presence_activity: '',
          pause_polling: true
        }
      ],
      track_rules: [
        {
          enabled: true,
          artist_substring: 'first',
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
        },
        {
          enabled: true,
          artist_substring: 'second',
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
        }
      ]
    };
    return cfg;
  }

  it('names each row after its position, matching the Move buttons', async () => {
    configStore.set(twoRulesConfig());
    const { container } = await mountSettings();

    const groupNames = [...container.querySelectorAll('[role="group"]')].map(
      (el) => el.getAttribute('aria-label') ?? ''
    );

    expect(groupNames.filter((name) => name.startsWith(t('rules.quietHoursLabel')))).toEqual([
      `${t('rules.quietHoursLabel')} 1`,
      `${t('rules.quietHoursLabel')} 2`
    ]);
    expect(groupNames.filter((name) => name.startsWith(t('rules.trackRulesLabel')))).toEqual([
      `${t('rules.trackRulesLabel')} 1`,
      `${t('rules.trackRulesLabel')} 2`
    ]);

    // The row's ordinal is the one its reorder controls use.
    const upSecond = container.querySelector(
      'button[aria-label="' + t('rules.moveRuleUp', { n: 2 }) + '"]'
    ) as HTMLButtonElement;
    expect(upSecond.closest('[role="group"]')?.getAttribute('aria-label')).toBe(
      `${t('rules.trackRulesLabel')} 2`
    );
  });
});

/**
 * #748 — the live preview was a `polite` live region, so every typing pause
 * re-announced the whole rendered sample on top of the field's own echo.
 *
 * Fails pre-fix: `.preview-box` carries `aria-live="polite"` while the
 * template is being edited.
 */
describe('Settings status preview announcements (#748)', () => {
  it('exposes no live region while the template is being edited', async () => {
    const { container } = await mountSettings();
    const input = formatInput(container);
    input.focus();
    await fireEvent.input(input, { target: { value: '🎵 {artist} - {track}' } });
    await tick();

    const preview = container.querySelector('.ui-status-preview__status') as HTMLElement;
    expect(preview).not.toBeNull();
    expect(preview.getAttribute('aria-live')).toBeNull();
    // A live region may also be implied by the role: this one has none.
    expect(preview.getAttribute('role')).toBeNull();
    // The sample itself is still in the reading order under its label.
    expect(preview.closest('.ui-status-preview')?.getAttribute('aria-label')).toBe(
      t('settings.livePreview')
    );
  });
});

/**
 * #816 — every Teams failure path calls `setTeamsPhase('error', …)`, which is
 * exactly what clears `teamsAuthWaiting`; the block that rendered the message
 * lived inside the waiting branch, so the card reverted to a green Connected
 * badge and the same button with no reason shown.
 *
 * Fails pre-fix: with the phase at `error` nothing in the tree renders it.
 */
describe('Settings Teams reconnect failure (#816)', () => {
  it('shows the failure on the card and clears it on a fresh attempt', async () => {
    setTeamsPhase('error', 'device code rejected');
    const { container, getByRole } = await mountSettings();

    const teamsCard = [...container.querySelectorAll('.ui-card')].find(
      (card) =>
        card.querySelector('.ui-card__title')?.textContent?.trim() ===
        t('settings.sectionTeams')
    ) as HTMLElement;
    // The badge is the pre-condition of the defect: still Connected.
    expect(teamsCard.querySelector('.ui-badge--success')?.textContent).toContain(
      t('common.connected')
    );
    // V6-14: an unclassified failure (no stable code from the backend) is
    // still rendered on the card, in the failure block rather than the old
    // `.error-message` paragraph.
    expect(teamsCard.querySelector('.failure-guidance .failure-body')?.textContent).toBe(
      'device code rejected'
    );

    // The retry the card offers clears the reason and starts a new attempt.
    await fireEvent.click(getByRole('button', { name: t('reconnect.reconnectTeams') }));
    await waitFor(() => expect(authFlow.teams.error).toBeNull());
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_teams')).toBe(true);
  });

  it('shows localised copy without the raw backend English sentence for a classified failure', async () => {
    const rawBackend =
      'Microsoft revoked or expired the saved sign-in. Reconnect Microsoft Teams to sign in again.';
    setTeamsFailure('refresh_token_invalid', rawBackend);
    const { container } = await mountSettings();

    const teamsCard = [...container.querySelectorAll('.ui-card')].find(
      (card) =>
        card.querySelector('.ui-card__title')?.textContent?.trim() ===
        t('settings.sectionTeams')
    ) as HTMLElement;
    expect(teamsCard.querySelector('.failure-guidance')?.textContent).toContain(
      t('teams.failure.refresh_token_invalid.title')
    );
    // The localised copy explains the failure; the backend's English message
    // must not leak into the card beside it.
    expect(teamsCard.textContent).not.toContain(rawBackend);
  });
});

/**
 * #955 — the five availability/activity pairs were the one user-visible string
 * set in the rules UI that never went through `t()`: a German or French user
 * got an English dropdown inside an otherwise translated card.
 *
 * Fails pre-fix: the options render hardcoded English in every locale, and in
 * `de`/`fr` the rendered text is the English one rather than the dictionary's.
 */
describe('Settings presence option labels (#955)', () => {
  const PRESENCE_LABELS: readonly { key: TKey; wire: string }[] = [
    { key: 'rules.presenceAvailable', wire: 'Available|Available' },
    { key: 'rules.presenceBusyCall', wire: 'Busy|InACall' },
    { key: 'rules.presenceBusyConference', wire: 'Busy|InAConferenceCall' },
    { key: 'rules.presenceAway', wire: 'Away|Away' },
    { key: 'rules.presenceDndPresenting', wire: 'DoNotDisturb|Presenting' }
  ];

  it('renders the dictionary labels in en, de and fr, with the wire values unchanged', async () => {
    await i18n.set('en');
    const { container } = await mountSettings();

    const assertSelect = (select: HTMLSelectElement, dict: Dict) => {
      expect(select).not.toBeNull();
      // Index 0 is "don't change my presence"; the five pairs follow it.
      const pairs = [...select.querySelectorAll('option')].slice(1);
      // A key missing from any dictionary surfaces here as `undefined`.
      expect(pairs.map((o) => [o.getAttribute('value'), o.textContent?.trim()])).toEqual(
        PRESENCE_LABELS.map(({ key, wire }) => [wire, dict[key]])
      );
    };

    for (const [locale, dict] of Object.entries({ en, de, fr }) as [Locale, Dict][]) {
      await i18n.set(locale);
      await tick();

      // Quiet-hours editor sheet exposes one presence select.
      await fireEvent.click(findButton(container, t('rules.addQuietHours')));
      await tick();
      assertSelect(
        container.querySelector(
          'select[aria-label="' + t('rules.presenceLabel') + '"]'
        ) as HTMLSelectElement,
        dict
      );
      await fireEvent.click(findButton(container, t('rules.editorCancel')));
      await tick();

      // Track-rule editor sheet exposes the other.
      await fireEvent.click(findButton(container, t('rules.addTrackRule')));
      await tick();
      assertSelect(
        container.querySelector(
          'select[aria-label="' + t('rules.presenceLabel') + '"]'
        ) as HTMLSelectElement,
        dict
      );
      await fireEvent.click(findButton(container, t('rules.editorCancel')));
      await tick();
    }

    await i18n.set('en');
  });
});

/**
 * #964 — the poller's `spotify-reconnect-required` event lands the user on
 * Settings with the flow already waiting, and the card offered only "Complete
 * authentication in the browser": `reconnectSpotify` refuses to restart a
 * waiting flow, so a lost browser tab was a dead end here (Reconnect has had
 * both escapes since #558).
 *
 * Fails pre-fix: neither control is in the waiting branch.
 */
describe('Settings Spotify waiting-state escape (#964)', () => {
  it('offers Restart sign-in, which begins a fresh flow instead of being refused', async () => {
    setSpotifyPhase('waiting');
    const { container, getByRole } = await mountSettings();

    expect(container.querySelector('#spotify-manual-url')).not.toBeNull();
    await fireEvent.click(getByRole('button', { name: t('reconnect.restartSignIn') }));

    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_spotify_session')).toBe(true)
    );
    // The restart put the flow back in the waiting state, i.e. it ran.
    expect(authFlow.spotify.phase).toBe('waiting');
  });

  it('completes the flow from a pasted redirect URL, and refuses one without a code', async () => {
    setSpotifyPhase('waiting');
    const { container, getByRole } = await mountSettings();
    const input = container.querySelector('#spotify-manual-url') as HTMLInputElement;
    const submit = getByRole('button', { name: t('onboarding.submitCode') });

    await fireEvent.input(input, { target: { value: 'presencejam://callback?state=xyz' } });
    await fireEvent.click(submit);
    await waitFor(() =>
      expect(container.querySelector('.error-message')?.textContent).toBe(t('validation.noCodeInUrl'))
    );
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'complete_spotify_auth_manual')).toBe(false);

    await fireEvent.input(input, {
      target: { value: 'presencejam://callback?code=abc&state=xyz' }
    });
    await fireEvent.click(submit);
    await waitFor(() => {
      const call = invokeMock.mock.calls.find(([cmd]) => cmd === 'complete_spotify_auth_manual');
      expect(call?.[1]).toEqual({ code: 'abc', oauthState: 'xyz' });
    });
  });
});

/**
 * #965 — the connection row's `{#if} … {:else if waiting}` chain had no final
 * `{:else}`, so a disconnected Spotify account rendered the red "Not connected"
 * badge and no action at all, while the Teams card beside it falls through to
 * its own reconnect.
 *
 * Fails pre-fix: the disconnected row renders no control.
 */
describe('Settings disconnected Spotify card (#965)', () => {
  /** `get_sync_status` with Spotify down and Teams up. */
  function spotifyDisconnected() {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) =>
      cmd === 'get_sync_status'
        ? {
            is_syncing: false,
            current_track: null,
            spotify_connected: false,
            teams_connected: true
          }
        : base(cmd, args)
    );
  }

  it('offers a reconnect when the account is disconnected', async () => {
    const cfg = configuredConfig();
    cfg.spotify.client_secret_state = 'present';
    configStore.set(cfg);
    spotifyDisconnected();
    const { container } = await mountSettings();

    // The Spotify card's action row.
    const spotifyCard = [...container.querySelectorAll('.ui-card')].find(
      (card) =>
        card.querySelector('.ui-card__title')?.textContent?.trim() ===
        t('settings.sectionSpotify')
    ) as HTMLElement;
    const row = spotifyCard.querySelector('.connection-row') as HTMLElement;
    const action = [...row.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === t('settings.reconnectSpotify')
    ) as HTMLButtonElement;
    expect(action?.textContent?.trim()).toBe(t('settings.reconnectSpotify'));

    await fireEvent.click(action);
    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_spotify_session')).toBe(true)
    );
  });

  it('still offers reconnect when no legacy client secret is stored', async () => {
    const cfg = configuredConfig();
    cfg.spotify.client_secret_state = 'absent';
    configStore.set(cfg);
    spotifyDisconnected();
    const { container } = await mountSettings();

    const spotifyCard = [...container.querySelectorAll('.ui-card')].find(
      (card) =>
        card.querySelector('.ui-card__title')?.textContent?.trim() ===
        t('settings.sectionSpotify')
    ) as HTMLElement;
    const row = spotifyCard.querySelector('.connection-row') as HTMLElement;
    const action = [...row.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === t('settings.reconnectSpotify')
    ) as HTMLButtonElement;
    // V6-13: a fresh public-client PKCE reconnect needs only the client id,
    // so an absent legacy client secret does not force full onboarding.
    expect(action?.textContent?.trim()).toBe(t('settings.reconnectSpotify'));

    await fireEvent.click(action);
    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'reconnect_spotify_session')).toBe(true)
    );
  });
});

/**
 * #890 — dirty state used to be recovered by serialising the whole document
 * twice inside a `$derived` (`localConfig` vs `$configStore`), which every
 * write to the deep proxy invalidated: one keystroke in any field paid two full
 * `JSON.stringify` passes over the rules and the lexicon on the UI thread.
 *
 * Fails pre-fix: the input event re-serialises the config.
 */
describe('Settings dirty flag (#890)', () => {
  it('marks a text edit dirty without serialising the config', async () => {
    // The old detection was `JSON.stringify(cfg, replacer)`; nothing else in
    // this pane passes a replacer function.
    const stringifySpy = vi.spyOn(JSON, 'stringify');
    const serialisations = () =>
      stringifySpy.mock.calls.filter((call) => typeof call[1] === 'function').length;
    try {
      const { container } = await mountSettings();
      const before = serialisations();
      expect(container.querySelector('.dirty-banner')).toBeNull();

      await fireEvent.input(formatInput(container), { target: { value: '🎧 {track}' } });
      await tick();

      expect(container.querySelector('.dirty-banner')).not.toBeNull();
      expect(serialisations()).toBe(before);
    } finally {
      stringifySpy.mockRestore();
    }
  });

  it('clears the flag once the draft is saved, and keeps it when the save fails', async () => {
    const { container } = await mountSettings();
    await fireEvent.input(formatInput(container), { target: { value: '🎧 {track}' } });
    await tick();
    expect(container.querySelector('.dirty-banner')).not.toBeNull();

    // #966: the banner now offers a Save too, so the footer one is named here.
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLButtonElement);
    await waitFor(() => expect(container.querySelector('.dirty-banner')).toBeNull());

    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'save_config') throw new Error('disk full');
      return base(cmd, args);
    });

    await fireEvent.input(formatInput(container), { target: { value: '🎧 {track} — {artist}' } });
    await tick();
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLButtonElement);
    await waitFor(() => expect(container.querySelector('.settings')?.textContent).toContain('disk full'));
    // A save that never happened must not clear the flag: Back still asks.
    expect(container.querySelector('.dirty-banner')).not.toBeNull();
  });

  it('does not flag the draft for a control that applies itself', async () => {
    const { container } = await mountSettings();
    const density = container.querySelector('#compact-density') as HTMLInputElement;

    await fireEvent.click(density);
    await tick();

    // Spacing is applied and stored by its own store — there is nothing for
    // Save to commit, so the banner must not claim otherwise.
    expect(container.querySelector('.dirty-banner')).toBeNull();
  });
});

/**
 * Issue #973: the reconnect banner exists for a *missing* playback scope, and
 * must stay away when the scopes are simply unknown — an access token whose JWT
 * payload cannot be decoded (opaque format, truncation, a future Spotify token
 * change, or a failed lookup). Reconnecting cannot change any of those, so
 * showing "your account is missing a permission" sends the user through a
 * browser round-trip that lands back on the same banner.
 *
 * Fails pre-fix: an empty scope list was indistinguishable from an undecodable
 * token, so all three cases rendered the banner.
 */
describe('Settings Spotify playback-scope banner (#973)', () => {
  const hasScopeBanner = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('.ui-banner')).some((el) =>
      el.textContent?.includes(t('settings.playbackScopeBanner'))
    );

  /**
   * Answers the scope command from a promise the test releases itself, so the
   * render that follows the fetch is observed instead of racing onMount.
   */
  function gateScopeFetch() {
    let release!: (scopes: string[] | null) => void;
    const gated = new Promise<string[] | null>((resolve) => {
      release = resolve;
    });
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) =>
      cmd === 'get_spotify_granted_scopes' ? gated : base(cmd, args)
    );
    return release;
  }

  it('shows the banner when the decoded scopes lack playback control', async () => {
    const release = gateScopeFetch();
    const { container } = await mountSettings();
    expect(hasScopeBanner(container)).toBe(false);

    release(['user-read-currently-playing']);
    await waitFor(() => expect(hasScopeBanner(container)).toBe(true));
  });

  it('shows no banner when the access token cannot be decoded', async () => {
    const release = gateScopeFetch();
    const { container } = await mountSettings();

    release(null);
    await tick();
    await tick();

    expect(
      invokeMock.mock.calls.some(([cmd]) => cmd === 'get_spotify_granted_scopes')
    ).toBe(true);
    expect(hasScopeBanner(container)).toBe(false);
  });

  it('shows no banner when the scope lookup itself fails', async () => {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'get_spotify_granted_scopes') throw new Error('ipc down');
      return base(cmd, args);
    });
    const { container } = await mountSettings();

    await waitFor(() =>
      expect(
        invokeMock.mock.calls.some(([cmd]) => cmd === 'get_spotify_granted_scopes')
      ).toBe(true)
    );
    await tick();
    await tick();

    expect(hasScopeBanner(container)).toBe(false);
  });
});

/**
 * Issue #813: the startup migration conflict must be replayable. The one-shot
 * `spotify-secret-conflict` event fires from the setup hook before any webview
 * has mounted, so Settings seeds the banner from `get_sync_status`'s
 * `spotify_secret_conflict` field alone — no event delivery required.
 *
 * Fails pre-fix: `onMount` never reads the flag, so the banner never renders.
 */
describe('Settings Spotify secret-conflict banner replay (#813)', () => {
  const hasConflictBanner = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('.ui-banner')).some((el) =>
      el.textContent?.includes(t('settings.spotifySecretConflict'))
    );

  function syncStatusWithConflict(conflict: boolean) {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'get_sync_status') {
        const status = await base(cmd, args);
        return { ...(status as object), spotify_secret_conflict: conflict };
      }
      return base(cmd, args);
    });
  }

  it('renders the reconnect banner from the flag alone, with no event', async () => {
    syncStatusWithConflict(true);
    const { container } = await mountSettings();
    await waitFor(() => expect(hasConflictBanner(container)).toBe(true));
  });

  it('renders no banner when the flag is absent', async () => {
    syncStatusWithConflict(false);
    const { container } = await mountSettings();
    await tick();
    await tick();
    expect(hasConflictBanner(container)).toBe(false);
  });
});

/**
 * Issue #970: the Appearance card's "reset to default" only restored the
 * launch-at-login flag, leaving theme, density and language on whatever the
 * user had picked. The reset must return the whole card to defaults.
 *
 * Fails pre-fix: theme stays 'dark', density stays 'compact' and the locale
 * stays 'de' — only autostart is restored.
 */
describe('Settings appearance reset (#970)', () => {
  it('resets theme, density, language and launch-at-login to defaults', async () => {
    // Autostart off-default before mount so the draft adopts it on load.
    configStore.set({ ...configuredConfig(), autostart: true });
    const { container } = await mountSettings();

    // Drive every Appearance control off its default, the way a user would.
    theme.set('dark');
    density.set('compact');
    const language = container.querySelector('#language') as HTMLSelectElement;
    await fireEvent.change(language, { target: { value: 'de' } });
    await tick();
    expect(get(theme)).toBe('dark');
    expect(get(density)).toBe('compact');
    expect(i18n.locale).toBe('de');
    expect((container.querySelector('#autostart') as HTMLInputElement).checked).toBe(true);

    // Scope to the Appearance card: four other cards carry their own
    // "reset to default" control.
    const appearanceCard = [...container.querySelectorAll('section.card')].find(
      (section) => section.querySelector('h2')?.textContent?.trim() === t('settings.sectionAppearance')
    ) as HTMLElement;
    const reset = findButton(appearanceCard, t('common.resetToDefault'));
    await fireEvent.click(reset);

    await waitFor(() => {
      expect(get(theme)).toBe('system');
      expect(get(density)).toBe('comfortable');
      expect(i18n.locale).toBe('en');
    });
    expect((container.querySelector('#language') as HTMLSelectElement).value).toBe('en');
    expect((container.querySelector('#autostart') as HTMLInputElement).checked).toBe(false);

    await i18n.set('en');
  });
});

describe('Settings status default provenance (#980)', () => {
  it('resets to the English sentinel, then follows a later locale switch', async () => {
    await i18n.set('de');
    const seeded = structuredClone(configuredConfig());
    seeded.locale = 'de';
    seeded.teams.profanity_placeholder = 'Eigener Status';
    configStore.set(seeded);

    const { container, getByRole } = await mountSettings();
    const statusCard = [...container.querySelectorAll('.ui-card')].find(
      (card) =>
        card.querySelector('.ui-card__title')?.textContent?.trim() ===
        t('settings.sectionStatusFormat')
    ) as HTMLElement;
    const reset = [...statusCard.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === t('common.resetToDefault')
    ) as HTMLButtonElement;
    const input = container.querySelector('#profanity-placeholder') as HTMLInputElement;

    await fireEvent.click(reset);
    expect(input.value).toBe(de['settings.placeholderTextPlaceholder']);
    // #966: the banner's Save carries the same label while dirty — name the footer.
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLButtonElement);

    await waitFor(() => expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(true));
    const saved = invokeMock.mock.calls.filter(([cmd]) => cmd === 'save_config').at(-1)?.[1] as {
      config: { teams: { profanity_placeholder: string } };
    };
    expect(saved.config.teams.profanity_placeholder).toBe(
      en['settings.placeholderTextPlaceholder']
    );
    const previewCount = invokeMock.mock.calls.filter(([cmd]) => cmd === 'preview_status').length;
    await i18n.set('fr');
    await tick();
    expect(i18n.locale).toBe('fr');
    expect(input.value).toBe(fr['settings.placeholderTextPlaceholder']);
    expect(get(configStore).teams.profanity_placeholder).toBe(
      en['settings.placeholderTextPlaceholder']
    );
    await waitFor(() =>
      expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'preview_status').length).toBeGreaterThan(previewCount)
    );
    const previewCalls = invokeMock.mock.calls.filter(([cmd]) => cmd === 'preview_status');
    expect(previewCalls.at(-1)?.[1]).toMatchObject({
      placeholder: en['settings.placeholderTextPlaceholder'],
      locale: 'fr'
    });
    await i18n.set('en');
  });

  it('renders the selected locale while set_locale persistence is still pending', async () => {
    await i18n.set('de');
    const seeded = structuredClone(configuredConfig());
    seeded.locale = 'de';
    seeded.teams.profanity_filter = true;
    configStore.set(seeded);

    const baseInvoke = invokeMock.getMockImplementation()!;
    const persistence = Promise.withResolvers<unknown>();
    let backendLocale: 'de' | 'fr' = 'de';
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'set_locale') {
        const requested = previewPayload(args).locale;
        return persistence.promise.then(() => {
          if (requested === 'de' || requested === 'fr') backendLocale = requested;
          return get(configStore);
        });
      }
      if (cmd === 'preview_status') {
        const preview = previewPayload(args);
        if (preview.profane_sample !== true) return 'backend sample status';
        const effectiveLocale = preview.locale ?? backendLocale;
        return effectiveLocale === 'fr'
          ? fr['settings.placeholderTextPlaceholder']
          : de['settings.placeholderTextPlaceholder'];
      }
      return baseInvoke(cmd, args);
    });

    const { container } = await mountSettings();
    const sample = container.querySelector('#profanity-preview-sample') as HTMLInputElement;
    await fireEvent.click(sample);
    const language = container.querySelector('#language') as HTMLSelectElement;
    await fireEvent.change(language, { target: { value: 'fr' } });

    await waitFor(() => {
      const call = invokeMock.mock.calls.find(
        ([cmd, args]) =>
          cmd === 'preview_status' &&
          previewPayload(args).locale === 'fr' &&
          previewPayload(args).profane_sample === true
      );
      expect(call).toBeTruthy();
    });
    await waitFor(() => {
      expect((container.querySelector('.ui-status-preview__status') as HTMLElement).textContent).toBe(
        fr['settings.placeholderTextPlaceholder']
      );
    });
    expect(i18n.locale).toBe('fr');

    persistence.resolve(get(configStore));
    await tick();
    await i18n.set('en');
  });

  it('rejects a stale de response across a de-to-fr-to-de switch', async () => {
    await i18n.set('de');
    const baseInvoke = invokeMock.getMockImplementation()!;
    const firstPreview = Promise.withResolvers<string>();
    let previewCount = 0;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'preview_status') {
        previewCount += 1;
        if (previewCount === 1) return firstPreview.promise;
        const preview = previewPayload(args);
        return preview.locale === 'fr'
          ? fr['settings.placeholderTextPlaceholder']
          : de['settings.placeholderTextPlaceholder'];
      }
      return baseInvoke(cmd, args);
    });

    const { container } = await mountSettings();
    const language = container.querySelector('#language') as HTMLSelectElement;
    await waitFor(() => expect(previewCount).toBe(1));
    await fireEvent.change(language, { target: { value: 'fr' } });
    await waitFor(() => expect(previewCount).toBe(2));
    await fireEvent.change(language, { target: { value: 'de' } });
    await waitFor(() => expect(previewCount).toBe(3));
    await tick();
    expect((container.querySelector('.ui-status-preview__status') as HTMLElement).textContent).toBe(
      de['settings.placeholderTextPlaceholder']
    );

    firstPreview.resolve('stale German response');
    await tick();
    expect((container.querySelector('.ui-status-preview__status') as HTMLElement).textContent).toBe(
      de['settings.placeholderTextPlaceholder']
    );
    await i18n.set('en');
  });
 });

// ---------------------------------------------------------------------------
// #966 — the dirty banner is a commit point, not just a status line.
// ---------------------------------------------------------------------------
describe('Settings unsaved-changes banner commits and reverts (#966)', () => {
  const bannerButton = (container: HTMLElement, name: string) =>
    [...container.querySelectorAll('.dirty-banner button')].find(
      (btn) => btn.textContent?.trim() === name
    ) as HTMLButtonElement | undefined;

  it('commits the draft from the banner, without the footer Save', async () => {
    const { container } = await mountSettings();

    await fireEvent.input(formatInput(container), { target: { value: '🎧 from the banner' } });
    await tick();

    // The whole point: the commit control is above the fold, in the banner the
    // edit itself triggered. Pre-fix the banner rendered no actions at all
    // unless a navigation was parked.
    const save = bannerButton(container, t('settings.saveChanges'));
    expect(save).toBeDefined();
    expect(container.querySelector('.actions .btn-full')).not.toBeNull(); // still there, no longer the only way

    await fireEvent.click(save!);

    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(true)
    );
    await waitFor(() => expect(container.querySelector('.dirty-banner')).toBeNull());
    const saved = invokeMock.mock.calls.find(([cmd]) => cmd === 'save_config')?.[1] as
      | { config: { teams: { status_format: string } } }
      | undefined;
    expect(saved?.config.teams.status_format).toBe('🎧 from the banner');
  });

  it('reverts the draft to the last saved values and clears the dirty flag', async () => {
    configStore.update((cfg) => ({ ...cfg, teams: { ...cfg.teams, status_format: 'stored {track}' } }));
    const { container } = await mountSettings();
    expect(formatInput(container).value).toBe('stored {track}');

    await fireEvent.input(formatInput(container), { target: { value: 'half-finished edit' } });
    await tick();
    expect(container.querySelector('.dirty-banner')).not.toBeNull();

    const revert = bannerButton(container, t('settings.revertChanges'));
    expect(revert).toBeDefined();
    await fireEvent.click(revert!);
    await tick();

    expect(formatInput(container).value).toBe('stored {track}');
    expect(container.querySelector('.dirty-banner')).toBeNull();
    // Reverting is not saving: nothing reached the backend.
    expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// #981 — removing a rule is reversible for as long as the form is dirty.
// ---------------------------------------------------------------------------
describe('Settings undo for a removed rule (#981)', () => {

  const rowsOf = (container: HTMLElement, list: 'quiet_hours' | 'track_rules') =>
    [...container.querySelectorAll<HTMLElement>(`[data-rule-list="${list}"]`)];


  async function mountWithRules() {
    configStore.set(populatedRulesConfig());
    const result = await mountSettings();
    // Rules live in their own Settings section; the tab makes the panel
    // visible so role queries resolve its controls.
    await fireEvent.click(
      result.container.querySelector('#settings-tab-rules') as HTMLButtonElement
    );
    await tick();
    return result;
  }

  it('restores a populated track rule at its original index, values and focus', async () => {
    const { container, getByRole } = await mountWithRules();
    const before = structuredClone(get(configStore).status_rules.track_rules);

    const rows = rowsOf(container, 'track_rules');
    expect(rows).toHaveLength(2);
    await fireEvent.click(removeRowButton(container, 'track_rules', 0));
    await tick();

    expect(rowsOf(container, 'track_rules')).toHaveLength(1);
    // The undo affordance only exists while the removal is recoverable.
    const undo = getByRole('button', { name: t('rules.undoRemove') }) as HTMLButtonElement;
    expect(undo).toBeTruthy();

    await fireEvent.click(undo);
    await tick();

    const restored = rowsOf(container, 'track_rules');
    expect(restored).toHaveLength(2);
    expect(restored[0].querySelector('.ui-rulecard__title')?.textContent).toContain('first');
    // Focus lands on the row that came back, not back at the top of the form.
    await waitFor(() => expect(restored[0].contains(document.activeElement)).toBe(true));
    // …and the undo is spent.
    expect(
      [...container.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === t('rules.undoRemove')
      )
    ).toBe(false);

    // The whole entry survived: save and compare the payload field for field.
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLButtonElement);
    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(true)
    );
    const saved = invokeMock.mock.calls.find(([cmd]) => cmd === 'save_config')?.[1] as
      | { config: { status_rules: { track_rules: unknown[] } } }
      | undefined;
    expect(saved?.config.status_rules.track_rules).toEqual(before);
  });

  it('restores a quiet-hours row at its original index', async () => {
    const { container, getByRole } = await mountWithRules();
    const before = structuredClone(get(configStore).status_rules.quiet_hours);

    const rows = rowsOf(container, 'quiet_hours');
    await fireEvent.click(removeRowButton(container, 'quiet_hours', 1));
    await tick();
    expect(rowsOf(container, 'quiet_hours')).toHaveLength(1);

    await fireEvent.click(getByRole('button', { name: t('rules.undoRemove') }));
    await tick();

    const restored = rowsOf(container, 'quiet_hours');
    expect(restored).toHaveLength(2);
    expect(restored[1].querySelector('.ui-rulecard__title')?.textContent).toBe('10:00–11:00');
    // Open the editor to confirm the restored row carries its real time value.
    await fireEvent.click(editRowButton(container, 'quiet_hours', 1));
    await tick();
    expect(
      (container.querySelector('input[aria-label="' + t('rules.quietStart') + '"]') as HTMLInputElement).value
    ).toBe('10:00');
    await fireEvent.click(findButton(container, t('rules.editorCancel')));
    await tick();

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLButtonElement);
    await waitFor(() =>
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'save_config')).toBe(true)
    );
    const saved = invokeMock.mock.calls.find(([cmd]) => cmd === 'save_config')?.[1] as
      | { config: { status_rules: { quiet_hours: unknown[] } } }
      | undefined;
    expect(saved?.config.status_rules.quiet_hours).toEqual(before);
  });

  it('drops the undo once the removal is saved', async () => {
    const { container } = await mountWithRules();
    const rows = rowsOf(container, 'track_rules');
    expect(rows).toHaveLength(2);
    await fireEvent.click(removeRowButton(container, 'track_rules', 0));
    await tick();
    expect(
      [...container.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === t('rules.undoRemove')
      )
    ).toBe(true);

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLButtonElement);
    await waitFor(() =>
      expect(
        [...container.querySelectorAll('button')].some(
          (b) => b.textContent?.trim() === t('rules.undoRemove')
        )
      ).toBe(false)
    );
  });
});

// ---------------------------------------------------------------------------
// #741 / #904 — the stylesheet is loaded into jsdom so the cascade the browser
// would apply is the one under test, not a copy of it.
// ---------------------------------------------------------------------------
describe('Settings CSS token contracts (#741, #904)', () => {
  const appCss = readFileSync('src/app.css', 'utf8');
  const rootToken = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  beforeEach(() => {
    const style = document.createElement('style');
    style.setAttribute('data-test', 'app-css');
    style.textContent = appCss;
    document.head.appendChild(style);
  });

  afterEach(() => {
    document.head.querySelectorAll('style[data-test="app-css"]').forEach((el) => el.remove());
    document.documentElement.removeAttribute('data-density');
    document.documentElement.removeAttribute('data-theme');
  });

  it('gives every reorder arrow at least a 24x24 target, in both densities', async () => {
    configStore.set(populatedRulesConfig());
    const { container } = await mountSettings();
    const arrows = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-rule-list="track_rules"] button.ui-icon-btn'
      )
    ].filter(
      (btn) =>
        btn.getAttribute('aria-label')?.startsWith('Move rule') ||
        btn.getAttribute('aria-label')?.startsWith(t('rules.moveRuleUp', { n: 1 }).split('1')[0])
    );
    expect(arrows.length).toBeGreaterThanOrEqual(2);

    // Reorder arrows use the Studio IconButton primitive (size sm): its box is
    // the density-scaled control-height token with a >= 24px floor in both
    // density modes, so the hit target clears WCAG 2.5.8.
    const smToken = getComputedStyle(document.documentElement)
      .getPropertyValue('--ctl-h-sm')
      .trim();
    expect(parseFloat(smToken || '32px')).toBeGreaterThanOrEqual(24);
    const iconButtonSrc = readFileSync('src/lib/ui/IconButton.svelte', 'utf8');
    expect(iconButtonSrc).toMatch(/\.ui-icon-btn--sm\s*\{[^}]*width:\s*var\(--ctl-h-sm\)/s);
    expect(iconButtonSrc).toMatch(/\.ui-icon-btn--sm\s*\{[^}]*height:\s*var\(--ctl-h-sm\)/s);
    // The rendered box is `var(--ctl-h-sm)` resolved per density: check the
    // token stays >= 24px in both modes; the browser test additionally measures
    // the real arrow boxes.
    for (const density of ['comfortable', 'compact']) {
      document.documentElement.setAttribute('data-density', density);
      const size = parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--ctl-h-sm').trim() || '32px'
      );
      expect(size, `${density} --ctl-h-sm`).toBeGreaterThanOrEqual(24);
    }
    for (const arrow of arrows) {
      expect(arrow.classList.contains('ui-icon-btn')).toBe(true);
      expect(arrow.classList.contains('ui-icon-btn--sm')).toBe(true);
    }
  });

  it('paints the theme previews from tokens and scales the swatch with density', async () => {
    const { container } = await mountSettings();

    // The three previews the picker offers are all still painted…
    expect(container.querySelector('.swatch-dark')).not.toBeNull();
    expect(container.querySelector('.swatch-light')).not.toBeNull();
    expect(container.querySelector('.swatch-system')).not.toBeNull();

    // …and each palette's preview tokens resolve to the palette they stand in
    // for, so revising a palette moves the swatch without touching Settings.
    // (Pre-fix these tokens did not exist at all; the swatches carried their
    // own copies of the same values.)
    document.documentElement.setAttribute('data-theme', 'dark');
    expect(rootToken('--preview-dark-1')).toBe(rootToken('--bg-base'));
    expect(rootToken('--preview-dark-2')).toBe(rootToken('--bg-elevated'));
    document.documentElement.setAttribute('data-theme', 'light');
    expect(rootToken('--preview-light-1')).toBe(rootToken('--bg-base'));
    expect(rootToken('--preview-light-2')).toBe(rootToken('--bg-surface'));

    document.documentElement.setAttribute('data-density', 'comfortable');
    expect(rootToken('--swatch-h')).toBe('64px');
    document.documentElement.setAttribute('data-density', 'compact');
    expect(rootToken('--swatch-h')).toBe('48px');
  });
});


/**
 * #750 slice 2: the nine extracted cards mount standalone — Spotify, Teams,
 * Presence, StatusFormat, Polling, Notifications, Appearance, Profiles and
 * Updates — instead of only inside the whole page.
 * Fails pre-fix: the components do not exist.
 */
describe('Settings extracted cards slice 2 (#750)', () => {
  it('mounts PollingCard alone and resets to defaults', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: PollingCard } = await import('#lib/components/settings/PollingCard.svelte');
    const polling = structuredClone(defaultConfig.polling);
    polling.minimum_interval_seconds = 25;
    polling.max_interval_seconds = 20;
    let resetCalled = false;
    const result = render(PollingCard, { polling, onreset: () => { resetCalled = true; } });
    await tick();
    expect(result.container.querySelector('#min-interval')).not.toBeNull();
    expect(result.container.querySelector('#max-interval')).not.toBeNull();
    // min > max surfaces the clamp hint…
    expect(result.container.querySelector('.clamp-hint')).not.toBeNull();
    // …and Reset delegates to the parent callback.
    const reset = findButton(result.container, t('common.resetToDefault'));
    await fireEvent.click(reset);
    expect(resetCalled).toBe(true);
  });

  it('mounts NotificationsCard alone and toggles a class', async () => {
    const { notificationPreferences } = await import('#lib/stores/notifications');
    const { default: NotificationsCard } =
      await import('#lib/components/settings/NotificationsCard.svelte');
    const result = render(NotificationsCard, {});
    await tick();
    const toggle = result.container.querySelector('#notifications-track_change') as HTMLInputElement;
    expect(toggle).not.toBeNull();
    const before = get(notificationPreferences).track_change;
    await fireEvent.click(toggle);
    await waitFor(() => {
      expect(get(notificationPreferences).track_change).toBe(!before);
    });
  });

  it('mounts AppearanceCard alone and switches the theme', async () => {
    const { default: AppearanceCard } =
      await import('#lib/components/settings/AppearanceCard.svelte');
    const cfg = structuredClone(defaultConfig);
    let saveMsg = '';
    let followSys = false;
    const result = render(AppearanceCard, {
      locale: cfg.locale,
      autostart: cfg.autostart,
      saveMessage: saveMsg,
      followSystemChecked: followSys,
      onreset: () => {},
      onAutostartError: () => {}
    });
    await tick();
    const system = [...result.container.querySelectorAll('button.theme-card')].find(
      (b) => b.textContent?.includes(t('settings.themeSystem'))
    ) as HTMLButtonElement;
    expect(system).not.toBeUndefined();
    await fireEvent.click(system);
    await tick();
    expect(get(theme)).toBe('system');
  });

  it('mounts AppearanceCard alone: autostart invokes the command and raises no error on success', async () => {
    const { default: AppearanceCard } =
      await import('#lib/components/settings/AppearanceCard.svelte');
    const cfg = structuredClone(defaultConfig);
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'set_autostart_enabled') return null;
      if (cmd === 'update_config')
        return args != null && typeof args === 'object' && 'patch' in args
          ? { ...get(configStore), ...(args.patch as object) }
          : get(configStore);
      return null;
    });
    let autodirty = 0;
    const result = render(AppearanceCard, {
      locale: cfg.locale,
      autostart: false,
      saveMessage: '',
      followSystemChecked: false,
      onreset: () => {},
      // Gap 5: the card no longer takes `onchange`, so there is no dirty
      // callback to count — the toggle must not raise the banner at all.
      onAutostartError: () => { autodirty += 1; }
    });
    await tick();
    const toggle = result.container.querySelector('#autostart') as HTMLInputElement;
    await fireEvent.click(toggle);
    await waitFor(() => {
      expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'set_autostart_enabled')).toBe(true);
    });
    // Self-applying toggle: no dirty banner may appear from the invoke path.
    expect(autodirty).toBe(0);
  });

  it('mounts AppearanceCard alone: autostart failure surfaces through the parent callback', async () => {
    const { default: AppearanceCard } =
      await import('#lib/components/settings/AppearanceCard.svelte');
    const cfg = structuredClone(defaultConfig);
    vi.useFakeTimers();
    try {
      invokeMock.mockImplementation(async (cmd: string) => {
        if (cmd === 'set_autostart_enabled') throw new Error('os denied');
        return null;
      });
      let cleared: string | null = null;
      const result = render(AppearanceCard, {
        locale: cfg.locale,
        autostart: false,
        saveMessage: '',
        followSystemChecked: false,
        onreset: () => {},
        // Gap 6: the parent callback owns main's 3000ms clear window. The card
        // reports through it; the expiry is proven by the full-page test below.
        onAutostartError: (message: string) => { cleared = message; }
      });
      await tick();
      const toggle = result.container.querySelector('#autostart') as HTMLInputElement;
      await fireEvent.click(toggle);
      await waitFor(() => {
        expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'set_autostart_enabled')).toBe(true);
      });
      // The failure line reaches the parent channel (non-empty message)…
      expect(cleared).not.toBeNull();
      expect((cleared as unknown as string).length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('autostart failure message auto-clears after 3s on the full page', async () => {
    vi.useFakeTimers();
    try {
      invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === 'set_autostart_enabled') throw new Error('os denied');
        if (cmd === 'update_config')
          return args != null && typeof args === 'object' && 'patch' in args
            ? { ...get(configStore), ...(args.patch as object) }
            : get(configStore);
        if (cmd === 'load_config') return get(configStore);
        if (cmd === 'save_config')
          return args != null && typeof args === 'object' && 'config' in args ? args.config : undefined;
        if (cmd === 'get_sync_status')
          return { spotify_connected: true, teams_connected: true };
        if (cmd === 'get_spotify_granted_scopes') return ['user-modify-playback-state'];
        if (cmd === 'get_teams_granted_scopes') return ['Presence.Read', 'profile'];
        return [];
      });
      const { container } = await mountSettings();
      const toggle = container.querySelector('#autostart') as HTMLInputElement;
      await fireEvent.click(toggle);
      // The failure line shares the footer `saveMessage` channel…
      await waitFor(() => {
        expect(container.querySelector('.save-message')).not.toBeNull();
      });
      // …and the parent's 3000ms window clears it (gap 6: main's saveTimeout).
      await vi.advanceTimersByTimeAsync(3000);
      await waitFor(() => {
        expect(container.querySelector('.save-message')).toBeNull();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('mounts UpdatesCard alone and switches the channel', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: UpdatesCard } = await import('#lib/components/settings/UpdatesCard.svelte');
    const updates = structuredClone(defaultConfig.updates);
    const result = render(UpdatesCard, { updates });
    await tick();
    const select = result.container.querySelector('#update-channel') as HTMLSelectElement;
    expect(select).not.toBeNull();
    await fireEvent.change(select, { target: { value: 'beta' } });
    await tick();
    expect(updates.channel).toBe('beta');
  });

  it('mounts PresenceCard alone and resets to defaults', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: PresenceCard } = await import('#lib/components/settings/PresenceCard.svelte');
    const teams = structuredClone(defaultConfig.teams);
    let resetCalled = false;
    const result = render(PresenceCard, { teams, onreset: () => { resetCalled = true; } });
    await tick();
    expect(result.container.querySelector('#availability-sync')).not.toBeNull();
    expect(result.container.querySelector('#idle-away-after-seconds')).not.toBeNull();
    const reset = [...result.container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === t('common.resetToDefault')
    ) as HTMLButtonElement;
    await fireEvent.click(reset);
    expect(resetCalled).toBe(true);
  });

  it('mounts StatusFormatCard alone and edits the template', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: StatusFormatCard } =
      await import('#lib/components/settings/StatusFormatCard.svelte');
    const teams = structuredClone(defaultConfig.teams);
    teams.status_format = 'custom {artist}';
    let resetCalled = false;
    const result = render(StatusFormatCard, {
      teams,
      extraWordsText: '',
      placeholderDisplay: 'custom {artist}',
      previewText: 'preview',
      previewProfaneSample: false,
      onreset: () => { resetCalled = true; },
      onExtraWordsInput: (_v: string) => {},
      onProfaneSampleChange: (_v: boolean) => {}
    });
    await tick();
    const input = result.container.querySelector('#status-format') as HTMLInputElement;
    expect(input.value).toBe('custom {artist}');
    await fireEvent.input(input, { target: { value: 'next {track}' } });
    await tick();
    expect(teams.status_format).toBe('next {track}');
    const reset = [...result.container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === t('common.resetToDefault')
    ) as HTMLButtonElement;
    await fireEvent.click(reset);
    expect(resetCalled).toBe(true);
  });

  it('mounts ProfilesCard alone, adds a profile, and marks the draft dirty', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: ProfilesCard } = await import('#lib/components/settings/ProfilesCard.svelte');
    const profiles: typeof defaultConfig.presence_profiles = [];
    let active: string | null = null;
    const cfg0 = structuredClone(defaultConfig);
    let changed = 0;
    const result = render(ProfilesCard, {
      presenceProfiles: profiles,
      activeProfile: active,
      teams: cfg0.teams,
      saveMessage: '',
      onchange: () => { changed += 1; }
    });
    await tick();
    const add = [...result.container.querySelectorAll('button.btn-secondary')].find(
      (b) => b.textContent?.trim() === t('profiles.addProfile')
    ) as HTMLButtonElement;
    await fireEvent.click(add);
    await tick();
    expect(profiles.length).toBe(1);
    expect(profiles[0].name).toBe('Profile 1');
    // The add button bypasses the form's oninput/onchange listeners, so the
    // card must mark the draft dirty itself (gap 1: `markDirty` was lost).
    expect(changed).toBeGreaterThan(0);
  });

  it('mounts SpotifyCard alone and reconnects', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: SpotifyCard } = await import('#lib/components/settings/SpotifyCard.svelte');
    const spotify = structuredClone(defaultConfig.spotify);
    spotify.client_id = 'test-client-id';
    let reconnected = false;
    const result = render(SpotifyCard, {
      spotify,
      isConnected: true,
      requiresClientSecret: false,
      waiting: false,
      playbackScopeMissing: false,
      secretConflict: false,
      onReconnect: () => { reconnected = true; },
      onGoToOnboarding: () => {},
      onRestartSignIn: () => {}
    });
    await tick();
    expect(result.container.querySelector('#spotify-client-id')).not.toBeNull();
    const btn = [...result.container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === t('settings.reconnectSpotify')
    ) as HTMLButtonElement;
    expect(btn).not.toBeUndefined();
    await fireEvent.click(btn);
    expect(reconnected).toBe(true);
  });

  it('mounts TeamsCard alone and reconnects', async () => {
    const { default: TeamsCard } = await import('#lib/components/settings/TeamsCard.svelte');
    let reconnected = false;
    const result = render(TeamsCard, {
      teamsConnected: false,
      waiting: false,
      remainingMs: null,
      codeExpired: false,
      scopesMissing: false,
      onReconnect: () => { reconnected = true; },
      onReconnectSpotify: () => {},
      spotifyWaiting: false,
      onCheckNow: () => {}
    });
    await tick();
    const btn = [...result.container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === t('reconnect.reconnectTeams')
    ) as HTMLButtonElement;
    expect(btn).not.toBeUndefined();
    await fireEvent.click(btn);
    expect(reconnected).toBe(true);
  });
});

describe('Settings extracted cards (#750)', () => {
  it('mounts RulesCard alone and resets to defaults', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: RulesCard } = await import('#lib/components/settings/RulesCard.svelte');
    const cfg = structuredClone(defaultConfig);
    cfg.status_rules.quiet_hours = [
      {
        enabled: true,
        start_minutes: 1320,
        end_minutes: 420,
        days: [1],
        replacement_status: 'custom',
        presence_availability: '',
        presence_activity: '',
        pause_polling: false
      }
    ];
    let changed = 0;
    let resetCalled = false;
    const result = render(RulesCard, {
      statusRules: cfg.status_rules,
      pausedStatusFormat: 'custom-paused',
      stoppedStatusFormat: 'custom-stopped',
      isDirty: false,
      onreset: () => {
        resetCalled = true;
      },
      onchange: () => {
        changed += 1;
      }
    });
    await tick();
    // The seeded row renders as a compact card summary with its custom
    // replacement status…
    const card = result.container.querySelector('[data-rule-list="quiet_hours"]') as HTMLElement;
    expect(card.querySelector('.ui-rulecard__title')?.textContent).toBe('22:00–07:00');
    expect(card.querySelector('.ui-rulecard__description')?.textContent).toContain('custom');
    // …the editor sheet carries the full field set on demand…
    await fireEvent.click(editRowButton(result.container, 'quiet_hours', 0));
    await tick();
    const statusInput = result.container.querySelector(
      'input[aria-label="' + t('rules.replacementPlaceholder') + '"]'
    ) as HTMLInputElement;
    expect(statusInput.value).toBe('custom');
    await fireEvent.click(findButton(result.container, t('rules.editorCancel')));
    await tick();
    // …removing it marks the draft dirty through the callback…
    const remove = result.container.querySelector(
      '[data-rule-list="quiet_hours"] button[aria-label="' + t('rules.removeRule') + '"]'
    ) as HTMLButtonElement;
    await fireEvent.click(remove);
    await tick();
    expect(changed).toBeGreaterThan(0);
    // …and Reset delegates to the parent callback.
    const reset = findButton(result.container, t('common.resetToDefault'));
    await fireEvent.click(reset);
    expect(resetCalled).toBe(true);
  });

  it('mounts LoggingCard alone and toggles logging', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: LoggingCard } = await import('#lib/components/settings/LoggingCard.svelte');
    const logging = structuredClone(defaultConfig.logging);
    const result = render(LoggingCard, { logging });
    await tick();
    expect(result.container.querySelector('#logging-enabled')).not.toBeNull();
    expect(result.container.querySelector('#log-level')).not.toBeNull();
    const toggle = result.container.querySelector('#logging-enabled') as HTMLInputElement;
    await fireEvent.click(toggle);
    await tick();
    expect(logging.enabled).toBe(!defaultConfig.logging.enabled);
  });

  it('mounts BackupCard alone and exports through the command', async () => {
    const { default: BackupCard } = await import('#lib/components/settings/BackupCard.svelte');
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'export_config') return '/tmp/pj-backup.json';
      return null;
    });
    let imported = false;
    const result = render(BackupCard, {
      onimported: () => {
        imported = true;
      }
    });
    await tick();
    const exportBtn = [...result.container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === t('settings.backupExport')
    ) as HTMLButtonElement;
    await fireEvent.click(exportBtn);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'export_config',
        expect.objectContaining({ title: expect.any(String) })
      );
    });
    expect(imported).toBe(false);
  });

  it('mounts ShortcutsCard alone and records a combination', async () => {
    const { defaultConfig } = await import('#lib/stores/config');
    const { default: ShortcutsCard } =
      await import('#lib/components/settings/ShortcutsCard.svelte');
    const shortcuts = { ...defaultConfig.shortcuts };
    let changed = 0;
    const result = render(ShortcutsCard, {
      shortcuts,
      onchange: () => {
        changed += 1;
      }
    });
    await tick();
    const field = result.container.querySelector('#shortcut-toggle_playback') as HTMLInputElement;
    expect(field).not.toBeNull();
    // Clearing the row writes through the bindable prop and marks dirty.
    const clear = findButton(result.container, t('settings.shortcutClear'));
    await fireEvent.click(clear);
    await tick();
    expect(changed).toBeGreaterThan(0);
    await waitFor(() => {
      expect((field as HTMLInputElement).value).toBe('');
    });
  });
});

/**
 * V6-05 — the five-section Settings shell.
 *
 * The Settings view is a tabbed shell (Connections, Presence, Rules,
 * Appearance, Advanced) with one active panel, keyboard-operable tabs, and a
 * draft that survives switching sections. Connections separates required Teams
 * from optional Spotify; Presence owns the status-format preview and the
 * presence switches, with Windows-only probes disabled and explained off
 * Windows.
 */
describe('Settings five-section shell (V6-05)', () => {
  const tab = (container: HTMLElement, id: string) =>
    container.querySelector(`#settings-tab-${id}`) as HTMLButtonElement;
  const panel = (container: HTMLElement, id: string) =>
    container.querySelector(`#settings-panel-${id}`) as HTMLElement;

  it('renders five sections with Connections active and aria-selected state', async () => {
    const { container } = await mountSettings();
    const ids = ['connections', 'presence', 'rules', 'appearance', 'advanced'];
    const labels = [
      t('settings.sectionConnections'),
      t('settings.sectionPresence'),
      t('settings.sectionRules'),
      t('settings.sectionAppearance'),
      t('settings.sectionAdvanced')
    ];
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    expect(tabs).toHaveLength(5);
    expect(tabs.map((el) => el.textContent?.trim())).toEqual(labels);
    expect(tabs.map((el) => el.id)).toEqual(ids.map((id) => `settings-tab-${id}`));

    for (const id of ids) {
      const isActive = id === 'connections';
      expect(tab(container, id).getAttribute('aria-selected')).toBe(String(isActive));
      expect(tab(container, id).getAttribute('aria-controls')).toBe(`settings-panel-${id}`);
      expect(tab(container, id).tabIndex).toBe(isActive ? 0 : -1);
      expect(panel(container, id).hasAttribute('hidden')).toBe(!isActive);
      expect(panel(container, id).getAttribute('aria-labelledby')).toBe(`settings-tab-${id}`);
    }
  });

  it('switches sections by click and preserves unsaved draft edits', async () => {
    const { container } = await mountSettings();
    const format = formatInput(container);
    await fireEvent.input(format, { target: { value: '🎧 draft {track}' } });
    await tick();
    expect(container.querySelector('.dirty-banner')).not.toBeNull();

    await fireEvent.click(tab(container, 'rules'));
    await tick();
    expect(tab(container, 'rules').getAttribute('aria-selected')).toBe('true');
    expect(tab(container, 'connections').getAttribute('aria-selected')).toBe('false');
    expect(panel(container, 'rules').hasAttribute('hidden')).toBe(false);
    expect(panel(container, 'connections').hasAttribute('hidden')).toBe(true);

    await fireEvent.click(tab(container, 'presence'));
    await tick();
    expect(formatInput(container).value).toBe('🎧 draft {track}');
    expect(container.querySelector('.dirty-banner')).not.toBeNull();
    expect(get(currentView)).toBe('dashboard');
  });

  it('moves tab selection and focus with arrow, Home and End keys', async () => {
    const { container } = await mountSettings();
    const connections = tab(container, 'connections');
    connections.focus();
    await fireEvent.keyDown(connections, { key: 'ArrowRight' });
    await tick();
    expect(tab(container, 'presence').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab(container, 'presence'));

    await fireEvent.keyDown(tab(container, 'presence'), { key: 'ArrowLeft' });
    await tick();
    expect(tab(container, 'connections').getAttribute('aria-selected')).toBe('true');

    await fireEvent.keyDown(tab(container, 'connections'), { key: 'End' });
    await tick();
    expect(tab(container, 'advanced').getAttribute('aria-selected')).toBe('true');

    await fireEvent.keyDown(tab(container, 'advanced'), { key: 'Home' });
    await tick();
    expect(tab(container, 'connections').getAttribute('aria-selected')).toBe('true');
  });

  it('marks Teams required, Spotify optional, and labels both connection cards', async () => {
    const { container } = await mountSettings();
    const connections = panel(container, 'connections');
    const titles = [...connections.querySelectorAll('.ui-card__title')].map((el) =>
      el.textContent?.trim()
    );
    expect(titles).toEqual([t('settings.sectionTeams'), t('settings.sectionSpotify')]);
    expect(connections.textContent).toContain(t('settings.connectionRequired'));
    expect(connections.textContent).toContain(t('settings.connectionOptional'));
    expect(connections.textContent).toContain(t('settings.teamsRequiredHint'));
    expect(connections.textContent).toContain(t('settings.spotifyOptionalHint'));
  });

  it('shows the exact live Teams status preview from the draft template', async () => {
    const base = invokeMock.getMockImplementation()!;
    const exact = '🎵 The Artist — The Track 🎧 (exact, untruncated status)';
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'preview_status') return exact;
      return base(cmd, args);
    });

    const { container } = await mountSettings();
    const input = formatInput(container);
    await fireEvent.input(input, { target: { value: '🎧 {track}' } });
    await waitFor(() => {
      const preview = container.querySelector('.ui-status-preview__status') as HTMLElement;
      expect(preview.textContent).toBe(exact);
    });
    expect(
      invokeMock.mock.calls.some(
        ([cmd, args]) =>
          cmd === 'preview_status' && (args as { format?: string }).format === '🎧 {track}'
      )
    ).toBe(true);
  });

  it('disables Windows-only presence probes with a visible reason off Windows', async () => {
    const { container } = await mountSettings();
    const presenting = container.querySelector('#gate-when-presenting') as HTMLInputElement;
    const idle = container.querySelector('#idle-away-after-seconds') as HTMLInputElement;
    expect(presenting.disabled).toBe(true);
    expect(idle.disabled).toBe(true);
    const presentingRow = presenting.closest('.ui-setting-row') as HTMLElement;
    const idleRow = idle.closest('.ui-setting-row') as HTMLElement;
    expect(presentingRow.textContent).toContain(t('settings.platformWindowsOnly'));
    expect(idleRow.textContent).toContain(t('settings.platformWindowsOnly'));
  });

  it('enables the Windows-only presence probes when the host is Windows', async () => {
    const original = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PresenceJamTest',
      configurable: true
    });
    try {
      const { container } = await mountSettings();
      const presenting = container.querySelector('#gate-when-presenting') as HTMLInputElement;
      const idle = container.querySelector('#idle-away-after-seconds') as HTMLInputElement;
      expect(presenting.disabled).toBe(false);
      expect(idle.disabled).toBe(false);
      expect(
        (presenting.closest('.ui-setting-row') as HTMLElement).textContent
      ).not.toContain(t('settings.platformWindowsOnly'));
    } finally {
      Object.defineProperty(navigator, 'userAgent', { value: original, configurable: true });
    }
  });

  it('updates the live preview when the draft format changes', async () => {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'preview_status') {
        const format = (args as { format?: string }).format ?? '';
        return `posted: ${format}`;
      }
      return base(cmd, args);
    });
    const { container } = await mountSettings();
    await fireEvent.input(formatInput(container), { target: { value: 'first {artist}' } });
    await waitFor(() =>
      expect(
        (container.querySelector('.ui-status-preview__status') as HTMLElement).textContent
      ).toBe('posted: first {artist}')
    );
    await fireEvent.input(formatInput(container), { target: { value: 'second {track}' } });
    await waitFor(() =>
      expect(
        (container.querySelector('.ui-status-preview__status') as HTMLElement).textContent
      ).toBe('posted: second {track}')
    );
  });
});

/**
 * V6-06 — Rules, Appearance and Advanced rebuilt in the Studio system: compact
 * RuleCard summaries with a focus-trapped editor Sheet, the working-hours
 * import and rule tester preserved, the Advanced section grouped with
 * diagnostics links and a confirmed restore-defaults action.
 */
describe('Settings V6-06 Rules, Appearance and Advanced', () => {
  it('renders rule summaries and edits a quiet-hours entry through the Sheet', async () => {
    configStore.set(populatedRulesConfig());
    const { container } = await mountSettings();

    const card = container.querySelector('[data-rule-list="quiet_hours"][data-rule-index="0"]') as HTMLElement;
    expect(card.querySelector('.ui-rulecard__title')?.textContent).toBe('22:00–07:00');
    expect(card.querySelector('.ui-rulecard__description')?.textContent).toContain('🙈 quiet');

    await fireEvent.click(editRowButton(container, 'quiet_hours', 0));
    await tick();
    expect(container.querySelector('.ui-sheet__title')?.textContent).toBe(
      t('rules.editorEditQuietTitle')
    );
    const replacement = container.querySelector(
      'input[aria-label="' + t('rules.replacementPlaceholder') + '"]'
    ) as HTMLInputElement;
    expect(replacement.value).toBe('🙈 quiet');
    await fireEvent.input(replacement, { target: { value: '🌙 Edited' } });
    await fireEvent.click(findButton(container, t('rules.editorApply')));
    await tick();

    expect(container.querySelector('.ui-sheet')).toBeNull();
    const updated = container.querySelector(
      '[data-rule-list="quiet_hours"][data-rule-index="0"] .ui-rulecard__description'
    );
    expect(updated?.textContent).toContain('🌙 Edited');
    expect(container.querySelector('.dirty-banner')).not.toBeNull();

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      expect(get(configStore).status_rules.quiet_hours[0].replacement_status).toBe('🌙 Edited');
    });
  });

  it('traps focus in the editor Sheet, closes on Escape and restores focus to Edit', async () => {
    configStore.set(populatedRulesConfig());
    const { container } = await mountSettings();
    const editButton = editRowButton(container, 'quiet_hours', 0);
    editButton.focus();
    await fireEvent.click(editButton);
    await tick();

    const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    const focusable = [
      ...dialog.querySelectorAll<HTMLElement>(
        'a[href], button, textarea, input, select, [tabindex], [contenteditable="true"]'
      )
    ].filter((el) => !el.hasAttribute('disabled') && el.tabIndex >= 0);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    expect(focusable.length).toBeGreaterThan(2);

    last.focus();
    await fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Escape closes without applying any unsaved edit inside the sheet.
    await fireEvent.keyDown(window, { key: 'Escape' });
    await tick();
    expect(container.querySelector('.ui-sheet')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(editButton));
  });

  it('imports Outlook working hours through the preview, then saves', async () => {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'import_working_hours') {
        return {
          entries: [
            {
              enabled: true,
              start_minutes: 60,
              end_minutes: 480,
              days: [1, 2],
              replacement_status: 'Off from Outlook',
              presence_availability: 'Away',
              presence_activity: 'Away',
              pause_polling: true
            }
          ],
          working: {
            start_minutes: 540,
            end_minutes: 1020,
            days: [1, 2, 3, 4, 5],
            time_zone_offset_minutes: 0
          },
          message: null
        };
      }
      return base(cmd, args);
    });
    const { container } = await mountSettings();

    await fireEvent.click(findButton(container, t('rules.importWorkingHours')));
    await waitFor(() => {
      expect(container.textContent).toContain(t('rules.importWorkingHoursPreviewTitle'));
    });
    expect(container.textContent).toContain('01:00–08:00');
    await fireEvent.click(findButton(container, t('rules.importWorkingHoursApply')));
    await tick();

    expect(container.querySelector('[data-rule-list="quiet_hours"]')).not.toBeNull();
    expect(container.querySelector('.dirty-banner')).not.toBeNull();
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      const entry = get(configStore).status_rules.quiet_hours[0];
      expect(entry.start_minutes).toBe(60);
      expect(entry.end_minutes).toBe(480);
      expect(entry.days).toEqual([1, 2]);
      expect(entry.replacement_status).toBe('Off from Outlook');
    });
  });

  it('runs the rule tester through explain_rules and surfaces failures', async () => {
    const base = invokeMock.getMockImplementation()!;
    let fail = false;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'explain_rules') {
        if (fail) throw 'explain failed';
        return {
          matched_index: 0,
          summary: 'A match',
          reason_chain: [
            {
              index: 0,
              enabled: true,
              matched: true,
              reason: null,
              negated: false,
              action: { kind: 'suppress' },
              match_kind: 'substring'
            }
          ],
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
        };
      }
      return base(cmd, args);
    });
    const { container } = await mountSettings();
    await fireEvent.input(
      container.querySelector('textarea, input[aria-label="' + t('rules.testArtistLabel') + '"]') as HTMLElement,
      { target: { value: 'Artist' } }
    );
    await fireEvent.click(findButton(container, t('rules.testRun')));
    await waitFor(() => {
      expect(
        invokeMock.mock.calls.some(([cmd]) => cmd === 'explain_rules')
      ).toBe(true);
    });
    await waitFor(() => {
      expect(container.textContent).toContain(
        t('rules.testSummaryRuleMatched', { index: 1, summary: 'A match' })
      );
    });

    fail = true;
    await fireEvent.click(findButton(container, t('rules.testRun')));
    await waitFor(() => expect(container.textContent).toContain('explain failed'));
  });

  it('exposes the listening-history capture toggle and persists it with Save', async () => {
    const cfg = configuredConfig();
    cfg.history = { enabled: false, retention_days: 365, max_entries: 50000 };
    configStore.set(cfg);
    const { container } = await mountSettings();

    const toggle = container.querySelector('#history-enabled') as HTMLInputElement;
    expect(toggle).not.toBeNull();
    expect(toggle.checked).toBe(false);
    expect(container.textContent).toContain(t('settings.historyEnabledHint'));

    await fireEvent.click(toggle);
    await tick();
    const retention = container.querySelector('#history-retention-days') as HTMLInputElement;
    expect(retention.value).toBe('365');
    await fireEvent.input(retention, { target: { value: '90' } });
    await tick();
    expect(container.querySelector('.dirty-banner')).not.toBeNull();

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      expect(get(configStore).history.enabled).toBe(true);
      expect(get(configStore).history.retention_days).toBe(90);
    });
  });

  it('preserves every Advanced field, renders diagnostics links and navigates', async () => {
    const { container } = await mountSettings();
    for (const id of [
      'default-interval',
      'min-interval',
      'max-interval',
      'pause-backoff-max',
      'notifications-track_change',
      'logging-enabled',
      'history-enabled',
      'history-retention-days',
      'log-level',
      'log-max-size',
      'log-keep-files',
      'shortcut-toggle_playback',
      'shortcut-toggle_sync',
      'update-channel'
    ]) {
      expect(container.querySelector(`#${id}`), id).not.toBeNull();
    }
    expect(findButton(container, t('settings.backupExport'))).toBeTruthy();
    expect(findButton(container, t('settings.backupImport'))).toBeTruthy();

    await fireEvent.click(findButton(container, t('settings.advancedOpenLogs')));
    expect(get(currentView)).toBe('logs');
    currentView.set('settings');
    await fireEvent.click(findButton(container, t('settings.advancedOpenDiagnostics')));
    expect(get(currentView)).toBe('diagnostics');
  });

  it('gates the diagnostics link behind the unsaved-changes banner when dirty', async () => {
    const { container, getByRole } = await mountSettings();
    currentView.set('settings');
    await fireEvent.input(formatInput(container), { target: { value: '🎧 {track}' } });
    await tick();
    await fireEvent.click(findButton(container, t('settings.advancedOpenLogs')));
    await tick();
    expect(get(currentView)).toBe('settings');
    expect(getByRole('button', { name: t('settings.saveAndLeave') })).toBeTruthy();
  });

  it('requires confirmation before restoring all defaults, then resets the draft', async () => {
    configStore.set(populatedRulesConfig());
    theme.set('dark');
    density.set('compact');
    const seeded = get(configStore);
    seeded.polling.default_interval_seconds = 55;
    seeded.updates.channel = 'beta';
    configStore.set(seeded);
    const { container } = await mountSettings();

    await fireEvent.click(findButton(container, t('settings.restoreDefaultsAction')));
    await tick();
    // The confirmation step is a real gate: nothing is applied yet.
    expect(container.textContent).toContain(t('settings.restoreDefaultsConfirm'));
    expect(container.querySelector('[data-rule-list="quiet_hours"]')).not.toBeNull();
    expect(get(theme)).toBe('dark');

    await fireEvent.click(findButton(container, t('settings.restoreDefaultsCancel')));
    await tick();
    expect(container.textContent).not.toContain(t('settings.restoreDefaultsConfirm'));
    expect(get(theme)).toBe('dark');

    await fireEvent.click(findButton(container, t('settings.restoreDefaultsAction')));
    await tick();
    await fireEvent.click(findButton(container, t('settings.restoreDefaultsConfirmAction')));
    await tick();

    expect(container.querySelector('[data-rule-list="quiet_hours"]')).toBeNull();
    expect(get(theme)).toBe('system');
    expect(get(density)).toBe('comfortable');
    expect(container.querySelector('.dirty-banner')).not.toBeNull();
    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => {
      expect(get(configStore).status_rules.quiet_hours).toEqual([]);
      expect(get(configStore).polling.default_interval_seconds).toBe(30);
      expect(get(configStore).updates.channel).toBe('stable');
    });
  });

  it('restore defaults clears follow-system and resets notification preferences', async () => {
    await i18n.followSystemLanguage();
    configStore.set(configuredConfig());
    const seeded = get(configStore);
    seeded.notifications.sync_stopped = false;
    configStore.set(seeded);
    notificationPreferences.set({ ...defaultConfig.notifications, sync_stopped: false });
    const { container } = await mountSettings();

    const followSwitch = container.querySelector('#follow-system-language') as HTMLInputElement;
    expect(followSwitch.checked).toBe(true);
    expect(get(notificationPreferences).sync_stopped).toBe(false);

    await fireEvent.click(findButton(container, t('settings.restoreDefaultsAction')));
    await tick();
    await fireEvent.click(findButton(container, t('settings.restoreDefaultsConfirmAction')));
    await tick();
    await waitFor(() => expect(get(notificationPreferences).sync_stopped).toBe(true));
    await waitFor(() => expect(i18n.followSystem).toBe(false));
    await waitFor(() => expect(followSwitch.checked).toBe(false));
    expect(get(configStore).notifications).toEqual(defaultConfig.notifications);

    await fireEvent.click(container.querySelector('.actions .btn-full') as HTMLElement);
    await waitFor(() => expect(get(configStore).notifications.sync_stopped).toBe(true));
  });

  it('does not mark the draft dirty when cancelling the rule editor Sheet', async () => {
    configStore.set(populatedRulesConfig());
    const { container } = await mountSettings();
    expect(container.querySelector('.dirty-banner')).toBeNull();

    await fireEvent.click(editRowButton(container, 'quiet_hours', 0));
    await tick();
    const replacement = container.querySelector(
      'input[aria-label="' + t('rules.replacementPlaceholder') + '"]'
    ) as HTMLInputElement;
    await fireEvent.input(replacement, { target: { value: 'Never saved' } });
    await fireEvent.click(findButton(container, t('rules.editorCancel')));
    await tick();

    expect(container.querySelector('.ui-sheet')).toBeNull();
    expect(container.querySelector('.dirty-banner')).toBeNull();
    expect(
      container.querySelector(
        '[data-rule-list="quiet_hours"][data-rule-index="0"] .ui-rulecard__description'
      )?.textContent
    ).toContain('🙈 quiet');
  });

  it('offers all eight languages plus follow-system in Appearance', async () => {
    const { container } = await mountSettings();
    const language = container.querySelector('#language') as HTMLSelectElement;
    expect([...language.querySelectorAll('option')].map((o) => o.value)).toEqual([
      'en',
      'de',
      'fr',
      'es',
      'it',
      'pl',
      'pt',
      'nl'
    ]);
    expect(container.querySelector('#follow-system-language')).not.toBeNull();
    expect(container.querySelector('#compact-density')).not.toBeNull();
    expect(container.querySelectorAll('[role="radio"]').length).toBe(3);
    await i18n.set('en');
  });
});
