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

  it('renders entries newest first and shows all entry details', async () => {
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
        note: 'busy gate',
        gate_reason: 'busy',
        track_fingerprint: { title: 'Track Two', artist: 'Artist Two' }
      }),
      entry({
        at: '2026-01-02T12:00:00Z',
        kind: 'snooze-start',
        note: 'snoozed'
      })
    ]);

    const { container } = render(History);
    await waitFor(() => expect(container.querySelectorAll('.history__item')).toHaveLength(3));

    const items = [...container.querySelectorAll('.history__item')];
    expect(items[0].textContent).toContain(t('history.kind.presenceGated'));
    expect(items[0].textContent).toContain('busy gate');
    expect(items[0].textContent).toContain(t('history.gateReason.busyOrCall'));
    expect(items[0].textContent).toContain('Track Two — Artist Two');
    expect(items[0].textContent).toContain(t('history.gateReason'));
    expect(items[0].textContent).toContain(t('history.track'));

    expect(items[1].textContent).toContain(t('history.kind.snoozeStart'));
    expect(items[2].textContent).toContain(t('history.kind.presenceUpdated'));
    expect(items[2].textContent).toContain('posted first');
    expect(items[2].textContent).toContain('🎵 Track One');
    expect(items[2].textContent).toContain(t('history.postedStatus'));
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
        expect(values).toContain(t(key));
        expect(values).not.toContain(token);
        if (!t(key).includes(token)) {
          expect(items[index].textContent).not.toContain(token);
        }
      });
  });

  it('sorts invalid timestamps stably after valid ones and skips blank track parts', async () => {
    invoke.mockResolvedValue([
      entry({
        at: 'not-a-date',
        kind: 'snooze-end',
        note: 'invalid one',
        track_fingerprint: { title: '   ', artist: '' }
      }),
      entry({
        at: '2026-01-01T10:00:00Z',
        kind: 'snooze-start',
        note: 'older valid',
        track_fingerprint: { title: 'Only Title', artist: '  ' }
      }),
      entry({
        at: '2026-01-02T10:00:00Z',
        kind: 'presence-updated',
        note: 'newer valid'
      }),
      entry({
        at: 'also-invalid',
        kind: 'preferred-presence-armed',
        note: 'invalid two'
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
      entry({ at: '2026-01-01T10:00:00Z', kind: 'presence-updated', note: 'recovered' })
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

  it('reloads when presence-updated or presence-gated arrives while open', async () => {
    invoke.mockResolvedValueOnce([
      entry({ at: '2026-01-01T10:00:00Z', kind: 'presence-updated', note: 'first load' })
    ]);
    const { container } = render(History);
    await waitFor(() => expect(container.textContent).toContain('first load'));
    await waitFor(() => {
      expect(listeners.has('presence-updated')).toBe(true);
      expect(listeners.has('presence-gated')).toBe(true);
    });

    invoke.mockResolvedValue([
      entry({ at: '2026-01-02T10:00:00Z', kind: 'presence-updated', note: 'after updated' })
    ]);
    listeners.get('presence-updated')?.({ payload: { status: '🎵' } });
    await waitFor(() => expect(container.textContent).toContain('after updated'));

    invoke.mockResolvedValue([
      entry({ at: '2026-01-03T10:00:00Z', kind: 'presence-gated', note: 'after gated' })
    ]);
    listeners.get('presence-gated')?.({ payload: { reason: 'quiet-hours' } });
    await waitFor(() => expect(container.textContent).toContain('after gated'));
  });
});
