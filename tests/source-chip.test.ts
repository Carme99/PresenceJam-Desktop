/**
 * V6-15 — the Now page's source chip.
 *
 * The chip is the only place the UI states *which* playback source is
 * answering, so every state it can render is pinned here against a real
 * `SourceHealthReport` shape (the ts-rs type from `commands/sources.rs`).
 * A state that is not covered here is a state the user could see unverified.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import type { Mock } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import SourceChip from '#lib/components/SourceChip.svelte';
import { i18n, t, tCount } from '#lib/i18n';
import {
  chipTooltip,
  deriveSourceChip,
  systemLabelKey,
  type SourceChipView
} from '#lib/utils/sourceChip';
import type { SourceHealthReport } from '#lib/types';

const invokeMock = invoke as unknown as Mock;

type ReportOverrides = {
  platform?: string;
  system_source_supported?: boolean;
  system_state?: SourceHealthReport['system']['state'];
  system_source_id?: string | null;
  system_detail?: string | null;
  player_count?: number | null;
  selected?: string | null;
  spotify_state?: SourceHealthReport['spotify']['state'];
  spotify_detail?: string | null;
  client_id_present?: boolean;
  tokens_present?: boolean;
  configured_source?: 'auto' | 'spotify' | 'system';
  auto_consults_first?: string;
};

function report(overrides: ReportOverrides = {}): SourceHealthReport {
  const platform = overrides.platform ?? 'linux';
  const supported = overrides.system_source_supported ?? platform !== 'macos';
  const systemState = overrides.system_state ?? 'ready';
  const spotifyState = overrides.spotify_state ?? 'ready';
  return {
    platform,
    system_source_supported: supported,
    system: {
      state: systemState,
      source_id:
        overrides.system_source_id !== undefined
          ? overrides.system_source_id
          : supported
            ? platform === 'windows'
              ? 'smtc'
              : 'mpris'
            : null,
      detail: overrides.system_detail ?? null,
      player_count: overrides.player_count === undefined ? null : overrides.player_count,
      selected: overrides.selected === undefined ? null : overrides.selected
    },
    spotify: {
      state: spotifyState,
      configured: spotifyState === 'ready',
      client_id_present: overrides.client_id_present ?? spotifyState === 'ready',
      tokens_present: overrides.tokens_present ?? spotifyState === 'ready',
      detail: overrides.spotify_detail ?? null
    },
    configured_source: overrides.configured_source ?? 'auto',
    auto_consults_first: overrides.auto_consults_first ?? (supported ? 'mpris' : 'spotify')
  };
}

function chip(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[data-source-chip]');
}

async function renderWith(result: SourceHealthReport | Error | Promise<SourceHealthReport>) {
  if (result instanceof Error) {
    invokeMock.mockRejectedValue(result);
  } else {
    invokeMock.mockResolvedValue(result);
  }
  const rendered = render(SourceChip);
  await tick();
  return rendered;
}

beforeEach(() => {
  void i18n.set('en');
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('source chip states', () => {
  it('shows a truthful checking state while the probe is in flight', async () => {
    // A promise that never settles: the chip must not claim a source yet.
    invokeMock.mockReturnValue(new Promise(() => {}));
    const { container } = render(SourceChip);
    await tick();
    const el = chip(container);
    expect(el?.dataset.sourceState).toBe('checking');
    expect(el?.textContent).toContain(t('sources.label'));
    expect(el?.textContent).toContain(t('sources.stateChecking'));
    expect(invokeMock).toHaveBeenCalledWith('get_source_health');
  });

  it('names the platform OS source and its health on Linux', async () => {
    const { container } = await renderWith(
      report({ system_state: 'ready', player_count: 2, selected: 'org.mpris.MediaPlayer2.spotify' })
    );
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('ready'));
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toContain(t('sources.systemMpris'));
    // Ready is carried by tone/dot, not by repeating the word in the chip.
    expect(el.textContent).not.toContain(t('sources.stateReady'));
    expect(el.getAttribute('aria-label')).toContain(t('sources.stateReady'));
    expect(el.getAttribute('aria-label')).toContain('2 media sessions');
    expect(el.getAttribute('title')).toContain('2 media sessions');
  });

  it('names the Windows media session on Windows', async () => {
    const { container } = await renderWith(
      report({ platform: 'windows', system_state: 'ready', player_count: 1 })
    );
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('ready'));
    expect(chip(container)?.textContent).toContain(t('sources.systemWindows'));
    // Singular count via tCount.
    expect(chip(container)?.getAttribute('aria-label')).toContain('1 media session');
  });

  it('reports no session and never invents a player', async () => {
    const { container } = await renderWith(
      report({ system_state: 'no_session', player_count: 0, configured_source: 'system' })
    );
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('noSession'));
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toContain(t('sources.systemMpris'));
    expect(el.textContent).toContain(t('sources.stateNoSession'));
    expect(el.textContent).not.toContain(t('sources.stateNoActiveSession'));
    expect(el.getAttribute('aria-label')).toContain('0 media sessions');
    expect(el.getAttribute('aria-label')).not.toContain(t('sources.stateReady'));
  });

  it('distinguishes registered players with no answerable session from no players', async () => {
    const { container } = await renderWith(
      report({
        system_state: 'no_session',
        player_count: 2,
        configured_source: 'system',
        system_detail: 'no active media session'
      })
    );
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('noSession'));
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toContain(t('sources.systemMpris'));
    expect(el.textContent).toContain(t('sources.stateNoActiveSession'));
    expect(el.textContent).not.toContain(t('sources.stateNoSession'));
    // The count copy must not contradict the "no active session" label.
    expect(el.getAttribute('title')).toContain('2 registered sessions, none active');
    expect(el.getAttribute('title')).not.toContain('2 media sessions');
    expect(el.getAttribute('aria-label')).toContain('2 registered sessions, none active');
  });

  it('uses singular registered-session copy for one inactive player', () => {
    const view = deriveSourceChip(
      report({ system_state: 'no_session', player_count: 1, configured_source: 'system' }),
      'ok'
    );
    expect(view.state).toBe('noSession');
    expect(view.stateKey).toBe('sources.stateNoActiveSession');
    expect(view.playerCountKey).toBe('sources.playerCountInactive');
    expect(tCount(view.playerCountKey, 1)).toBe('1 registered session, none active');
  });

  it('covers the no-active-session copy and count in all eight locales', () => {
    const locales = ['en', 'de', 'fr', 'es', 'it', 'pl', 'pt', 'nl'] as const;
    try {
      for (const locale of locales) {
        void i18n.set(locale);
        const view = deriveSourceChip(
          report({ system_state: 'no_session', player_count: 2, configured_source: 'system' }),
          'ok'
        );
        expect(view.stateKey).toBe('sources.stateNoActiveSession');
        expect(view.playerCountKey).toBe('sources.playerCountInactive');
        const stateText = t(view.stateKey);
        const countText = tCount(view.playerCountKey, 2);
        expect(stateText).not.toBe('sources.stateNoActiveSession');
        expect(countText).not.toContain('sources.');
        expect(countText).toContain('2');
      }
    } finally {
      void i18n.set('en');
    }
  });

  it('reports the OS source as unsupported on macOS without a fake platform suffix', async () => {
    const { container } = await renderWith(
      report({ platform: 'macos', configured_source: 'system', system_state: 'unsupported' })
    );
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('unsupported'));
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toContain(t('sources.system'));
    expect(el.textContent).toContain(t('sources.stateUnsupported'));
    expect(el.textContent).not.toContain('MPRIS');
    expect(el.textContent).not.toContain('Windows');
  });

  it('shows Spotify and its local configuration state', async () => {
    const { container } = await renderWith(
      report({
        configured_source: 'spotify',
        spotify_state: 'not_configured',
        spotify_detail: 'Spotify account is not connected'
      })
    );
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('notConfigured'));
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toContain(t('sources.spotify'));
    expect(el.textContent).toContain(t('sources.stateNotConfigured'));
    expect(el.getAttribute('title')).toContain('Spotify account is not connected');
  });

  it('falls through to Spotify in auto mode when the OS source has no session', async () => {
    const { container } = await renderWith(
      report({
        configured_source: 'auto',
        system_state: 'no_session',
        system_detail: 'no active media session',
        player_count: 0
      })
    );
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('ready'));
    const el = chip(container) as HTMLElement;
    // The fallback is the answering source, and it is named as such.
    expect(el.textContent).toContain(t('sources.spotify'));
    expect(el.textContent).not.toContain(t('sources.systemMpris'));
    // No player count on a Spotify answer: the probe did not enumerate for it,
    // but the system detail that caused the fallback is kept visible.
    expect(el.getAttribute('aria-label')).not.toContain('0 media sessions');
    expect(el.getAttribute('title')).toContain('no active media session');
    expect(el.getAttribute('aria-label')).toContain('no active media session');
  });

  it('surfaces a probe error with the danger tone', async () => {
    const { container } = await renderWith(
      report({
        configured_source: 'system',
        system_state: 'error',
        system_detail: 'D-Bus session bus unavailable'
      })
    );
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('error'));
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toContain(t('sources.stateError'));
    expect(el.getAttribute('title')).toContain('D-Bus session bus unavailable');
  });

  it('says "not checked" when the command failed, never "ready"', async () => {
    const { container } = await renderWith(new Error('no window'));
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('unknown'));
    const el = chip(container) as HTMLElement;
    expect(el.textContent).toContain(t('sources.stateUnknown'));
    expect(el.getAttribute('aria-label')).not.toContain(t('sources.stateReady'));
  });

  it('treats a null answer as "not checked" rather than a health claim', async () => {
    invokeMock.mockResolvedValue(null);
    const { container } = render(SourceChip);
    await tick();
    await waitFor(() => expect(chip(container)?.dataset.sourceState).toBe('unknown'));
  });
});

describe('source chip derivation is pure and total', () => {
  it('maps every backend state onto a chip state', () => {
    const cases: Array<[SourceHealthReport['system']['state'], string]> = [
      ['ready', 'ready'],
      ['no_session', 'noSession'],
      ['unsupported', 'unsupported'],
      ['error', 'error']
    ];
    for (const [state, expected] of cases) {
      const view = deriveSourceChip(report({ configured_source: 'system', system_state: state }), 'ok');
      expect(view.state).toBe(expected);
    }
    // The Spotify-side states come through in Spotify and Auto mode too.
    for (const configured of ['spotify', 'auto'] as const) {
      const view = deriveSourceChip(
        report({ configured_source: configured, spotify_state: 'not_configured', system_state: 'no_session' }),
        'ok'
      );
      expect(view.state).toBe('notConfigured');
    }
  });

  it('picks the platform label from the reported source id, never the host', () => {
    expect(systemLabelKey(report({ platform: 'linux' }))).toBe('sources.systemMpris');
    expect(systemLabelKey(report({ platform: 'windows' }))).toBe('sources.systemWindows');
    expect(systemLabelKey(report({ platform: 'macos', system_source_id: null }))).toBe(
      'sources.system'
    );
  });

  it('joins only the non-empty tooltip parts', () => {
    const view: SourceChipView = {
      state: 'ready',
      labelKey: 'sources.spotify',
      stateKey: 'sources.stateReady',
      tone: 'success',
      detail: '',
      playerCount: null,
      playerCountKey: 'sources.playerCount'
    };
    expect(chipTooltip(view, { state: 'Ready', players: null })).toBe('Ready');
    expect(chipTooltip(view, { state: 'Ready', players: '2 media sessions' })).toBe(
      'Ready · 2 media sessions'
    );
    expect(chipTooltip({ ...view, detail: 'detail' }, { state: 'Ready', players: null })).toBe(
      'Ready · detail'
    );
  });
});
