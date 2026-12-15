import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { tick } from 'svelte';
import AppShell from '#lib/components/AppShell.svelte';
import { presence, INITIAL_PRESENCE } from '#lib/stores/presence';
import { i18n, t } from '#lib/i18n';

function body() {
  return createRawSnippet(() => ({
    render: () => '<p class="shell-body">view content</p>'
  }));
}

afterEach(() => {
  cleanup();
  presence.set({ ...INITIAL_PRESENCE });
});

describe('V6 Studio app shell', () => {
  it('renders the rail with labelled primary and footer navigation', () => {
    void i18n.set('en');
    const onnavigate = vi.fn();
    const { container } = render(AppShell, {
      props: { view: 'history', onnavigate, children: body() }
    });

    expect(container.querySelector('nav')?.getAttribute('aria-label')).toBe(
      t('shell.navLabel')
    );
    const buttons = [...container.querySelectorAll('nav button')].map((button) =>
      button.getAttribute('aria-label')
    );
    expect(buttons).toEqual([
      t('shell.now'),
      t('shell.history'),
      t('shell.settings'),
      t('shell.logs'),
      t('shell.diagnostics'),
      t('shell.about')
    ]);
    expect(container.querySelector('.shell-body')?.textContent).toBe('view content');
    expect(container.querySelector('.shell__wordmark')?.textContent).toBe('PresenceJam');
  });

  it('marks the active view and emits navigation targets on click', async () => {
    void i18n.set('en');
    const onnavigate = vi.fn();
    const { container } = render(AppShell, {
      props: { view: 'history', onnavigate, children: body() }
    });

    const current = container.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('aria-label')).toBe(t('shell.history'));

    const settings = [...container.querySelectorAll('nav button')].find(
      (button) => button.getAttribute('aria-label') === t('shell.settings')
    ) as HTMLButtonElement;
    await fireEvent.click(settings);
    expect(onnavigate).toHaveBeenCalledWith('settings');

    const logs = [...container.querySelectorAll('nav button')].find(
      (button) => button.getAttribute('aria-label') === t('shell.logs')
    ) as HTMLButtonElement;
    await fireEvent.click(logs);
    expect(onnavigate).toHaveBeenCalledWith('logs');
  });

  it('reflects the presence store in the top-strip status chip', async () => {
    void i18n.set('en');
    const { container } = render(AppShell, {
      props: { view: 'settings', onnavigate: vi.fn(), children: body() }
    });
    const chip = () => container.querySelector('.shell__status') as HTMLElement;
    const label = () => container.querySelector('.shell__status .ui-badge__label')?.textContent?.trim();

    expect(chip().getAttribute('data-status')).toBe('idle');
    expect(label()).toBe(t('shell.topStatusIdle'));

    presence.set({ ...INITIAL_PRESENCE, syncing: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('syncing');
    expect(label()).toBe(t('shell.topStatusSyncing'));

    presence.set({ ...INITIAL_PRESENCE, gated: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('gated');
    expect(label()).toBe(t('shell.topStatusGated'));

    presence.set({ ...INITIAL_PRESENCE, paused: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('paused');
    expect(label()).toBe(t('shell.topStatusPaused'));

    // Syncing outranks a gate or pause while both are set.
    presence.set({ ...INITIAL_PRESENCE, syncing: true, gated: true, paused: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('syncing');
  });
});
