import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import History from '#lib/components/History.svelte';
import { i18n, t } from '#lib/i18n';

interface Entry {
  at: string;
  kind: string;
  note: string;
  track_fingerprint?: { title: string; artist: string } | null;
  posted_status?: string | null;
  gate_reason?: string | null;
}

function entry(overrides: Partial<Entry> = {}): Entry {
  return {
    at: '2026-01-01T10:00:00Z',
    kind: 'presence-updated',
    note: 'posted',
    ...overrides
  };
}

beforeEach(() => {
  invoke.mockReset();
  void i18n.set('en');
});

afterEach(() => cleanup());

describe('History view', () => {
  it('shows the loading state, then the empty state', async () => {
    let resolve!: (value: Entry[]) => void;
    invoke.mockImplementation(
      () =>
        new Promise<Entry[]>((r) => {
          resolve = r;
        })
    );
    const { container } = render(History);

    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      t('history.loading')
    );
    expect(container.querySelector('h1[data-view-heading]')?.getAttribute('tabindex')).toBe('-1');

    resolve([]);
    await waitFor(() =>
      expect(container.textContent).toContain(t('history.emptyTitle'))
    );
    expect(container.textContent).toContain(t('history.emptyBody'));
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
    expect(items[0].textContent).toContain('busy');
    expect(items[0].textContent).toContain('Track Two');
    expect(items[0].textContent).toContain('Artist Two');
    expect(items[0].textContent).toContain(t('history.gateReason'));
    expect(items[0].textContent).toContain(t('history.track'));

    expect(items[1].textContent).toContain(t('history.kind.snoozeStart'));
    expect(items[2].textContent).toContain(t('history.kind.presenceUpdated'));
    expect(items[2].textContent).toContain('posted first');
    expect(items[2].textContent).toContain('🎵 Track One');
    expect(items[2].textContent).toContain(t('history.postedStatus'));
  });

  it('maps every documented kind and falls back for unknown kinds', async () => {
    const kinds: Array<[string, string]> = [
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
      expect(badge?.textContent?.trim(), kind).toBe(t(key as never));
    }
  });

  it('shows an error with a working retry', async () => {
    invoke.mockRejectedValueOnce(new Error('backend down'));
    const historyCalls = () =>
      invoke.mock.calls.filter(([command]) => command === 'get_presence_history').length;
    const { container } = render(History);

    await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.textContent).toContain(t('history.error'));
    expect(container.textContent).toContain('backend down');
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
});
