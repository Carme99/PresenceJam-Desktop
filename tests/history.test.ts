import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';

const { invoke, listeners } = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>()
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(event, handler);
    return () => listeners.delete(event);
  })
}));

import History from '#lib/components/History.svelte';
import { i18n, t, type TKey } from '#lib/i18n';
import type { PresenceHistoryEntry } from '#lib/types';

function entry(overrides: Partial<PresenceHistoryEntry> = {}): PresenceHistoryEntry {
  return {
    at: '2026-01-01T10:00:00Z',
    kind: 'presence-updated',
    note: 'posted',
    track_fingerprint: null,
    posted_status: null,
    gate_reason: null,
    ...overrides
  };
}

beforeEach(() => {
  invoke.mockReset();
  listeners.clear();
  void i18n.set('en');
});

afterEach(() => cleanup());

describe('History view', () => {
  it('shows the loading state, then the empty state with one action', async () => {
    let resolve!: (value: PresenceHistoryEntry[]) => void;
    invoke.mockImplementation(
      () =>
        new Promise<PresenceHistoryEntry[]>((r) => {
          resolve = r;
        })
    );
    const onnavigate = vi.fn();
    const { container } = render(History, { props: { onnavigate } });

    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      t('history.loading')
    );
    expect(container.querySelector('h1[data-view-heading]')?.getAttribute('tabindex')).toBe('-1');
    const root = container.querySelector('.history') as HTMLElement;
    expect(root.id).toBe('main-content');
    expect(root.getAttribute('tabindex')).toBe('-1');

    resolve([]);
    await waitFor(() => expect(container.textContent).toContain(t('history.emptyTitle')));
    expect(container.textContent).toContain(t('history.emptyBody'));
    const action = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(t('history.goNow'))
    ) as HTMLButtonElement;
    expect(action).toBeTruthy();
    await fireEvent.click(action);
    expect(onnavigate).toHaveBeenCalledWith('dashboard');
  });

  it('renders entries newest first and suppresses raw notes and non-gated reasons', async () => {
    invoke.mockResolvedValue([
      entry({
        at: '2026-01-01T10:00:00Z',
        kind: 'presence-updated',
        note: 'posted first',
        posted_status: '🎵 Track One'
      }),
      entry({
        at: '2026-01-03T09:30:00Z',
        kind: 'presence-gated',
        note: 'gated (busy busy/-)',
        gate_reason: 'busy',
        track_fingerprint: { title: 'Track Two', artist: 'Artist Two' }
      }),
      entry({
        at: '2026-01-02T12:00:00Z',
        kind: 'snooze-start',
        note: 'snoozed for 3600s',
        gate_reason: 'snooze'
      })
    ]);

    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.history__item')).toHaveLength(3));

    const items = [...container.querySelectorAll('.history__item')];
    expect(items[0].textContent).toContain(t('history.kind.presenceGated'));
    expect(items[0].textContent).toContain(t('history.gateReason.busyOrCall'));
    expect(items[0].textContent).toContain('Track Two — Artist Two');
    expect(items[0].textContent).toContain(t('history.gateReason'));
    expect(items[0].textContent).toContain(t('history.track'));
    expect(items[0].textContent).not.toContain('gated (');
    expect(items[0].textContent).not.toContain('busy busy');

    expect(items[1].textContent).toContain(t('history.kind.snoozeStart'));
    expect(items[1].textContent).not.toContain(t('history.gateReason'));
    expect(items[1].textContent).not.toContain(t('history.gateReason.snooze'));
    expect(items[1].textContent).not.toContain('snoozed for 3600s');

    expect(items[2].textContent).toContain(t('history.kind.presenceUpdated'));
    expect(items[2].textContent).toContain('🎵 Track One');
    expect(items[2].textContent).toContain(t('history.postedStatus'));
    expect(items[2].textContent).not.toContain('posted first');
    expect(container.querySelectorAll('.history__note')).toHaveLength(0);
  });

  it('maps every documented kind and falls back for unknown kinds', async () => {
    const kinds: Array<[string, TKey]> = [
      ['presence-updated', 'history.kind.presenceUpdated'],
      ['presence-gated', 'history.kind.presenceGated'],
      ['snooze-start', 'history.kind.snoozeStart'],
      ['snooze-end', 'history.kind.snoozeEnd'],
      ['preferred-presence-armed', 'history.kind.preferredPresenceArmed'],
      ['preferred-presence-cleared', 'history.kind.preferredPresenceCleared'],
      ['unknown-kind', 'history.kind.other']
    ];
    invoke.mockResolvedValue(
      kinds.map(([kind], index) =>
        entry({
          at: new Date(Date.UTC(2026, 0, 1, 10, index)).toISOString(),
          kind,
          note: `note ${kind}`
        })
      )
    );

    const { container } = render(History);
    await waitFor(() =>
      expect(container.querySelectorAll('.history__item')).toHaveLength(kinds.length)
    );

    for (const [kind, key] of kinds) {
      const badge = container.querySelector(`[data-kind="${kind}"]`);
      expect(badge?.textContent?.trim(), kind).toBe(t(key));
    }
    // Known kinds render no raw note; an unknown kind keeps its note as the
    // only detail available.
    const notes = [...container.querySelectorAll('.history__note')].map((n) => n.textContent?.trim());
    expect(notes).toEqual(['note unknown-kind']);
  });

  it('maps raw gate-reason tokens to localized labels, never raw tokens', async () => {
    const tokens: Array<[string, TKey]> = [
      ['quiet-hours', 'history.gateReason.quietHours'],
      ['track-rule', 'history.gateReason.trackRule'],
      ['manual-status', 'history.gateReason.manualStatus'],
      ['out-of-office', 'history.gateReason.outOfOffice'],
      ['out of office', 'history.gateReason.outOfOffice'],
      ['presenting', 'history.gateReason.presenting'],
      ['quiet-time', 'history.gateReason.quietTime'],
      ['idle', 'history.gateReason.idle'],
      ['busy', 'history.gateReason.busyOrCall'],
      ['in a call', 'history.gateReason.busyOrCall'],
      ['calendar', 'history.gateReason.calendar'],
      ['in a meeting', 'history.gateReason.inAMeeting'],
      ['Do Not Disturb', 'history.gateReason.doNotDisturb'],
      ['focusing', 'history.gateReason.focusing'],
      ['snooze', 'history.gateReason.snooze'],
      ['mystery-token', 'history.gateReason.other']
    ];
    invoke.mockResolvedValue(
      tokens.map(([token], index) =>
        entry({
          at: new Date(Date.UTC(2026, 0, 2, 10, index)).toISOString(),
          kind: 'presence-gated',
          note: 'gate event',
          gate_reason: token
        })
      )
    );

    const { container } = render(History);
    await waitFor(() =>
      expect(container.querySelectorAll('.history__item')).toHaveLength(tokens.length)
    );

    const items = [...container.querySelectorAll('.history__item')];
    // Newest first: highest index first, so reverse the token list.
    tokens
      .slice()
      .reverse()
      .forEach(([token, key], index) => {
        const values = [...items[index].querySelectorAll('.history__meta-value')].map((node) =>
          node.textContent?.trim()
        );
        expect(values, token).toContain(t(key));
        if (key !== 'history.gateReason.other') {
          expect(t(key), token).not.toBe(t('history.gateReason.other'));
        }
        if (token !== t(key)) {
          expect(values, token).not.toContain(token);
        }
        if (!t(key).includes(token)) {
          expect(items[index].textContent, token).not.toContain(token);
        }
      });
  });

  it('sorts invalid timestamps stably after valid ones and skips blank track parts', async () => {
    invoke.mockResolvedValue([
      entry({
        at: 'not-a-date',
        kind: 'snooze-end',
        posted_status: 'invalid one',
        track_fingerprint: { title: '   ', artist: '' }
      }),
      entry({
        at: '2026-01-01T10:00:00Z',
        kind: 'snooze-start',
        posted_status: 'older valid',
        track_fingerprint: { title: 'Only Title', artist: '  ' }
      }),
      entry({
        at: '2026-01-02T10:00:00Z',
        kind: 'presence-updated',
        posted_status: 'newer valid'
      }),
      entry({
        at: 'also-invalid',
        kind: 'preferred-presence-armed',
        posted_status: 'invalid two'
      })
    ]);

    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.history__item')).toHaveLength(4));

    const items = [...container.querySelectorAll('.history__item')];
    expect(items[0].textContent).toContain('newer valid');
    expect(items[1].textContent).toContain('older valid');
    expect(items[2].textContent).toContain('invalid one');
    expect(items[3].textContent).toContain('invalid two');

    expect(items[1].textContent).toContain('Only Title');
    expect(items[1].textContent).not.toContain(' — ');
    expect(items[2].textContent).not.toContain(t('history.track'));
    expect(items[2].textContent).not.toContain(' — ');
  });

  it('shows an error with detail behind a disclosure and a working retry', async () => {
    invoke.mockRejectedValueOnce(new Error('backend down'));
    const historyCalls = () =>
      invoke.mock.calls.filter(([command]) => command === 'get_presence_history').length;
    const { container } = render(History);

    await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.textContent).toContain(t('history.error'));
    expect(container.textContent).toContain(t('history.errorDetails'));
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector('.history__error-detail')?.textContent).toContain('backend down');
    expect(historyCalls()).toBe(1);

    invoke.mockResolvedValue([
      entry({ at: '2026-01-01T10:00:00Z', kind: 'presence-updated', posted_status: 'recovered' })
    ]);
    const retry = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(t('history.retry'))
    ) as HTMLButtonElement;
    expect(retry).toBeTruthy();
    await fireEvent.click(retry);

    await waitFor(() => expect(container.textContent).toContain('recovered'));
    expect(historyCalls()).toBe(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('subscribes to presence and preferred-presence signals and refreshes after the append lands', async () => {
    let backend = [
      entry({ at: '2026-01-01T10:00:00Z', kind: 'presence-updated', posted_status: 'first load' })
    ];
    invoke.mockImplementation(async (command: string) =>
      command === 'get_presence_history' ? backend : undefined
    );

    const { container } = render(History);
    await waitFor(() => expect(container.textContent).toContain('first load'));
    await waitFor(() => {
      expect(listeners.has('presence-updated')).toBe(true);
      expect(listeners.has('presence-gated')).toBe(true);
      expect(listeners.has('preferred-presence-updated')).toBe(true);
      expect(listeners.has('config-changed')).toBe(true);
    });

    backend = [
      entry({ at: '2026-01-02T10:00:00Z', kind: 'presence-updated', posted_status: 'after updated' })
    ];
    listeners.get('presence-updated')?.({ payload: { status: '🎵' } });
    await waitFor(() => expect(container.textContent).toContain('after updated'));

    // The backend emits preferred-presence-updated BEFORE appending the history
    // entry: the refresh must read after that append lands, not race it.
    listeners.get('preferred-presence-updated')?.({ payload: { available: true } });
    setTimeout(() => {
      backend = [
        entry({
          at: '2026-01-03T10:00:00Z',
          kind: 'preferred-presence-armed',
          posted_status: 'after preferred append'
        })
      ];
    }, 40);
    await waitFor(() => expect(container.textContent).toContain('after preferred append'));

    backend = [
      entry({ at: '2026-01-04T10:00:00Z', kind: 'snooze-start', posted_status: 'after snooze' })
    ];
    listeners.get('config-changed')?.({ payload: {} });
    await waitFor(() => expect(container.textContent).toContain('after snooze'));
  });

  it('keeps prior entries visible when a refresh fails and offers a retry', async () => {
    let backend = [
      entry({ at: '2026-01-01T10:00:00Z', kind: 'presence-updated', posted_status: 'kept entry' })
    ];
    let failNext = false;
    invoke.mockImplementation(async (command: string) => {
      if (command !== 'get_presence_history') return undefined;
      if (failNext) {
        failNext = false;
        throw new Error('refresh failed');
      }
      return backend;
    });

    const { container } = render(History);
    await waitFor(() => expect(container.textContent).toContain('kept entry'));
    await waitFor(() => expect(listeners.has('presence-updated')).toBe(true));

    failNext = true;
    listeners.get('presence-updated')?.({ payload: { status: '🎵' } });
    await waitFor(() => expect(container.querySelector('.history__refresh-error')).not.toBeNull());

    expect(container.querySelectorAll('.history__item')).toHaveLength(1);
    expect(container.textContent).toContain('kept entry');
    expect(container.querySelector('.history__refresh-error')?.textContent).toContain(
      t('history.refreshError')
    );
    const details = container.querySelector('.history__refresh-error details') as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector('.history__error-detail')?.textContent).toContain('refresh failed');

    backend = [
      entry({ at: '2026-01-02T10:00:00Z', kind: 'presence-updated', posted_status: 'updated entry' })
    ];
    const retry = [...container.querySelectorAll('.history__refresh-error button')].find((button) =>
      button.textContent?.includes(t('history.retry'))
    ) as HTMLButtonElement;
    expect(retry).toBeTruthy();
    await fireEvent.click(retry);

    await waitFor(() => expect(container.textContent).toContain('updated entry'));
    expect(container.querySelector('.history__refresh-error')).toBeNull();
  });
});
