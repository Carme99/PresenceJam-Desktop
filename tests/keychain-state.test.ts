/**
 * #560 — the OS keychain's *tri-state* as the UI renders it.
 *
 * The bug this defends: `has_spotify_client_secret()` is a `Present`-only
 * projection, so a locked/missing Secret Service answered `false` — the same
 * answer as "the user never configured a secret". Every gate that read it
 * (Settings' credential row, the Reconnect card) then told a fully
 * credentialed user that nothing was configured and offered to set Spotify up
 * again, while their secret was still stored and merely unreadable.
 *
 * The fix surfaces Rust's `ClientSecretState` (`present`/`absent`/
 * `unavailable`) through the config the frontend already loads, and both views
 * branch on it. These tests render the two states that matter — `unavailable`
 * (the keychain could not answer) and `absent` (it positively has nothing) —
 * through the real components and assert they produce opposite advice.
 *
 * Fails pre-fix: both states render the identical "not configured / missing
 * credentials" copy.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({
  // Mirror the real signature: listen(eventName, handler) → unlisten.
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

import Reconnect from '#lib/components/Reconnect.svelte';
import Settings from '#lib/components/Settings.svelte';
import {
  clientSecretStateOf,
  configStore,
  defaultConfig,
  mergeWizardConfig
} from '#lib/stores/config';
import { resetAuthFlow } from '#lib/stores/authFlow.svelte';
import { currentView } from '#lib/stores/app';
import type { AppConfig } from '#lib/types';

const CLIENT_ID = 'a'.repeat(32);
const SYNC_CONNECTED = {
  is_syncing: false,
  current_track: null,
  spotify_connected: true,
  teams_connected: true
};

/**
 * The keychain answer the mock backend reports, as Rust serializes it. The
 * field is written as a loose value so a checkout whose generated bindings do
 * not carry it yet still type-checks — the component reads it through
 * `clientSecretStateOf`, which is what makes that safe.
 */
type SecretStateWire = 'present' | 'absent' | 'unavailable';

function configWith(state: SecretStateWire): AppConfig {
  const cfg = structuredClone(defaultConfig) as AppConfig & {
    spotify: { client_secret_state?: string };
  };
  cfg.spotify.client_id = CLIENT_ID;
  cfg.spotify.client_secret_set = state === 'present';
  cfg.spotify.client_secret_state = state;
  return cfg;
}

function mockBackend(
  state: SecretStateWire,
  options: {
    requiresClientSecret?: boolean;
    authStatus?: 'ok' | 'reject' | 'null';
  } = {}
) {
  const requiresClientSecret = options.requiresClientSecret ?? false;
  const authStatus = options.authStatus ?? 'ok';
  invoke.mockImplementation(async (cmd: string) => {
    switch (cmd) {
      case 'load_config':
        return configWith(state);
      case 'get_sync_status':
        return { ...SYNC_CONNECTED };
      case 'get_spotify_auth_status':
        if (authStatus === 'reject') throw new Error('keychain unavailable');
        if (authStatus === 'null') return null;
        return {
          connected: true,
          auth_method: requiresClientSecret ? 'legacy_secret' : 'pkce',
          authorized_at: null,
          refresh_expires_at: null,
          warning_at: null,
          refresh_expiring_soon: false,
          refresh_expired: false,
          warning_code: null,
          guidance: null,
          requires_client_secret: requiresClientSecret
        };
      case 'get_spotify_granted_scopes':
        return ['user-modify-playback-state'];
      case 'get_teams_granted_scopes':
        return ['Presence.Read', 'profile'];
      // `is_spotify_client_secret_set` is deliberately NOT mocked: neither view
      // may fall back to the bool-only probe for this decision (#560).
      default:
        return undefined;
    }
  });
}

beforeEach(() => {
  invoke.mockReset();
  resetAuthFlow();
  currentView.set('dashboard');
});

afterEach(() => {
  cleanup();
});

describe('config tri-state accessor (#560)', () => {
  it('passes the wire spelling through unchanged', () => {
    expect(clientSecretStateOf(configWith('unavailable'))).toBe('unavailable');
    expect(clientSecretStateOf(configWith('absent'))).toBe('absent');
    expect(clientSecretStateOf(configWith('present'))).toBe('present');
  });

  it('falls back to the legacy flag when the field is missing entirely', () => {
    // The payload a build without the field produces — which is exactly the
    // shape under test, so it is asserted in from a loose literal rather than
    // built by deleting a field the declared type requires.
    const missingFieldWire = {
      spotify: {
        client_id: CLIENT_ID,
        client_secret_set: true,
        redirect_uri: 'presencejam://callback'
      }
    } as unknown as AppConfig;

    // `client_secret_set` is the only evidence left. It must not be read as
    // "unavailable" (that would accuse a healthy keychain) and must not be
    // read as "absent" (that would offer setup for a stored secret).
    expect(clientSecretStateOf(missingFieldWire)).toBe('present');
  });

  it('is "not absent" for every state that still holds a credential', () => {
    // The predicate every routing gate uses (`clientSecretStateOf(cfg) !==
    // 'absent'`; see +page.svelte's boot probe, +layout.svelte's
    // `spotify-reconnect-required` handler and Dashboard's `goToSetup`): an
    // unavailable keychain still *has* the secret, so it must not be treated
    // as a missing credential. Only a positively absent entry justifies the
    // setup wizard.

    expect(clientSecretStateOf(configWith('present')) !== 'absent').toBe(true);
    expect(clientSecretStateOf(configWith('unavailable')) !== 'absent').toBe(true);
    expect(clientSecretStateOf(configWith('absent')) !== 'absent').toBe(false);
  });
});

describe('Reconnect view (#560)', () => {
  it('renders the keychain state, not "missing credentials", when the keychain cannot answer', async () => {
    mockBackend('unavailable');
    const { container } = render(Reconnect);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('get_sync_status'));
    await Promise.resolve();

    // V6-13: a fresh PKCE reconnect needs only the client id; a locked
    // keychain is not a missing credential and does not block the flow.
    expect(container.textContent).not.toContain('Missing credentials');
    expect(container.textContent).not.toContain('Go to full setup');
    expect(container.textContent).toContain('Reconnect Spotify');
  });

  it('still offers reconnect when the legacy credential is genuinely absent', async () => {
    mockBackend('absent');
    const { container } = render(Reconnect);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('get_sync_status'));
    await Promise.resolve();

    expect(container.textContent).not.toContain('Missing credentials');
    expect(container.textContent).toContain('Reconnect Spotify');
  });

  it('offers the reconnect button when the keychain reports the secret present', async () => {
    mockBackend('present');
    const { container } = render(Reconnect);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('get_sync_status'));
    await Promise.resolve();

    expect(container.textContent).toContain('Reconnect Spotify');
    expect(container.textContent).not.toContain('Missing credentials');
    expect(container.textContent).not.toContain('Keychain unavailable');
  });
});

describe('Settings credential row (#560)', () => {
  function mountSettings() {
    const result = render(Settings);
    return waitFor(() => {
      expect(result.container.querySelector('.ui-badge--success')).not.toBeNull();
    }).then(() => result);
  }

  it('explains a locked keychain instead of claiming nothing is configured', async () => {
    mockBackend('unavailable');
    const { container } = await mountSettings();

    expect(container.textContent).toContain('System keychain unavailable');
    expect(container.textContent).not.toContain('Not configured.');
    expect(container.textContent).not.toContain('Run Onboarding');
  });

  it('still offers onboarding when a legacy secret install really is missing its secret', async () => {
    mockBackend('absent', { requiresClientSecret: true });
    const { container } = await mountSettings();

    await waitFor(() => expect(container.textContent).toContain('Not configured.'));
    expect(container.textContent).toContain('Run Onboarding');
    expect(container.textContent).not.toContain('System keychain unavailable');
  });

  it('describes a connected PKCE install truthfully without a stored secret', async () => {
    mockBackend('absent', { requiresClientSecret: false });
    const { container } = await mountSettings();

    await waitFor(() =>
      expect(container.textContent).toContain(
        'this Spotify sign-in uses PKCE, so no client secret is needed'
      )
    );
    expect(container.textContent).not.toContain('Not configured.');
    expect(container.textContent).not.toContain('Run Onboarding');
    expect(container.textContent).not.toContain('System keychain unavailable');
  });

  it('reports a stored secret as stored', async () => {
    mockBackend('present');
    const { container } = await mountSettings();

    expect(container.textContent).toContain("Stored securely in your operating system's keychain");
    expect(container.textContent).not.toContain('Not configured.');
    expect(container.textContent).not.toContain('System keychain unavailable');
  });

  it('keeps the legacy fallback copy when get_spotify_auth_status rejects', async () => {
    // A rejected/unknown auth-status probe must not optimistically default
    // requiresClientSecret to false: a legacy confidential session whose
    // secret is absent would then show the PKCE hint instead of the legacy
    // onboarding fallback.
    mockBackend('absent', { authStatus: 'reject' });
    const { container } = await mountSettings();

    await waitFor(() => expect(container.textContent).toContain('Not configured.'));
    expect(container.textContent).toContain('Run Onboarding');
    expect(container.textContent).not.toContain(
      'this Spotify sign-in uses PKCE, so no client secret is needed'
    );
  });

  it('keeps the legacy fallback copy when get_spotify_auth_status returns null', async () => {
    mockBackend('absent', { authStatus: 'null' });
    const { container } = await mountSettings();

    await waitFor(() => expect(container.textContent).toContain('Not configured.'));
    expect(container.textContent).not.toContain(
      'this Spotify sign-in uses PKCE, so no client secret is needed'
    );
  });

  it('shows the stored-secret copy (not the PKCE hint) for a connected legacy install', async () => {
    mockBackend('present', { requiresClientSecret: true });
    const { container } = await mountSettings();

    expect(container.textContent).toContain("Stored securely in your operating system's keychain");
    expect(container.textContent).not.toContain(
      'this Spotify sign-in uses PKCE, so no client secret is needed'
    );
    expect(container.textContent).not.toContain('Not configured.');
  });

  it('refreshes the auth status when the window regains focus', async () => {
    let requiresClientSecret = true;
    invoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case 'load_config':
          return configWith('absent');
        case 'get_sync_status':
          return { ...SYNC_CONNECTED };
        case 'get_spotify_auth_status':
          return {
            connected: true,
            auth_method: requiresClientSecret ? 'legacy_secret' : 'pkce',
            authorized_at: null,
            refresh_expires_at: null,
            warning_at: null,
            refresh_expiring_soon: false,
            refresh_expired: false,
            warning_code: null,
            guidance: null,
            requires_client_secret: requiresClientSecret
          };
        case 'get_spotify_granted_scopes':
          return ['user-modify-playback-state'];
        case 'get_teams_granted_scopes':
          return ['Presence.Read', 'profile'];
        default:
          return undefined;
      }
    });
    const { container } = await mountSettings();
    await waitFor(() => expect(container.textContent).toContain('Not configured.'));

    // An external keychain/auth change makes the session report PKCE; the
    // focus refresh must pick it up without a remount.
    requiresClientSecret = false;
    window.dispatchEvent(new Event('focus'));
    await waitFor(() =>
      expect(container.textContent).toContain(
        'this Spotify sign-in uses PKCE, so no client secret is needed'
      )
    );
  });
});

describe('wizard merge keeps the derived keychain pair consistent (V6-13, #560)', () => {
  it('does not claim a secret is present after a fresh PKCE onboarding', () => {
    // Public-client PKCE onboarding stores no client secret. The merged
    // config must keep the keychain-derived pair as the stored config
    // reported it, or Settings' credential row would disagree with
    // `is_spotify_client_secret_set` / the OS keychain.
    const merged = mergeWizardConfig(configWith('absent'), {
      playback_source: 'spotify',
      spotify_client_id: CLIENT_ID
    });

    expect(merged.spotify.client_secret_set).toBe(false);
    expect(merged.spotify.client_secret_state).toBe('absent');
    expect(clientSecretStateOf(merged)).toBe('absent');
  });

  it('preserves a legacy stored secret pair on the Spotify branch', () => {
    const merged = mergeWizardConfig(configWith('present'), {
      playback_source: 'spotify',
      spotify_client_id: CLIENT_ID
    });

    expect(merged.spotify.client_secret_set).toBe(true);
    expect(merged.spotify.client_secret_state).toBe('present');
    expect(clientSecretStateOf(merged)).toBe('present');
  });
});

// `configStore` is a module-level store shared across the file; reset it so a
// later test cannot inherit an earlier test's config through a component that
// renders before its `loadConfig` resolves.
afterEach(() => {
  configStore.set(structuredClone(defaultConfig));
});
