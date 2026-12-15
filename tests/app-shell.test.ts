import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { get } from 'svelte/store';
import { tick } from 'svelte';
import AppShell from '#lib/components/AppShell.svelte';
import { presence, INITIAL_PRESENCE } from '#lib/stores/presence';
import { configStore, defaultConfig } from '#lib/stores/config';
import { theme } from '#lib/stores/theme';
import { i18n, t } from '#lib/i18n';

function body() {
  return createRawSnippet(() => ({
    render: () => '<p class="shell-body">view content</p>'
  }));
}

afterEach(() => {
  cleanup();
  presence.set({ ...INITIAL_PRESENCE });
  configStore.set(structuredClone(defaultConfig));
  theme.set('dark');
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
      // V6-12 adds Stats as its own primary destination, between History and
      // Settings.
      t('shell.stats'),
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

    expect(chip().getAttribute('role')).toBe('status');
    expect(chip().getAttribute('aria-live')).toBe('polite');
    expect(chip().getAttribute('data-status')).toBe('idle');
    expect(label()).toBe(t('shell.topStatusIdle'));

    presence.set({ ...INITIAL_PRESENCE, syncing: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('syncing');
    expect(label()).toBe(t('shell.topStatusSyncing'));

    presence.set({ ...INITIAL_PRESENCE, gated: true, gatedReason: 'quiet-hours' });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('gated');
    expect(label()).toBe(t('shell.topStatusGated'));
    expect(chip().getAttribute('title')).toBe(t('history.gateReason.quietHours'));

    presence.set({ ...INITIAL_PRESENCE, paused: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('paused');
    expect(label()).toBe(t('shell.topStatusPaused'));

    // Gated outranks paused, snoozed and syncing; paused outranks snoozed and
    // syncing; syncing never masks an explicit not-advertising state.
    presence.set({ ...INITIAL_PRESENCE, syncing: true, gated: true, paused: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('gated');

    presence.set({ ...INITIAL_PRESENCE, syncing: true, paused: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('paused');
  });

  it('shows Snoozed from an active configStore snooze_until, ahead of Syncing', async () => {
    void i18n.set('en');
    configStore.update((cfg) => ({
      ...cfg,
      snooze_until: new Date(Date.now() + 60_000).toISOString()
    }));
    const { container } = render(AppShell, {
      props: { view: 'history', onnavigate: vi.fn(), children: body() }
    });
    const chip = () => container.querySelector('.shell__status') as HTMLElement;
    const label = () => container.querySelector('.shell__status .ui-badge__label')?.textContent?.trim();

    presence.set({ ...INITIAL_PRESENCE, syncing: true });
    await tick();
    expect(chip().getAttribute('data-status')).toBe('snoozed');
    expect(label()).toBe(t('shell.topStatusSnoozed'));

    // A past deadline is not an active snooze.
    configStore.update((cfg) => ({
      ...cfg,
      snooze_until: new Date(Date.now() - 60_000).toISOString()
    }));
    await tick();
    expect(chip().getAttribute('data-status')).toBe('syncing');
  });

  it('offers one theme toggle in the top strip', async () => {
    void i18n.set('en');
    theme.set('dark');
    const { container } = render(AppShell, {
      props: { view: 'settings', onnavigate: vi.fn(), children: body() }
    });
    const toggle = container.querySelector(
      `button[aria-label="${t('common.themeToggle')}"]`
    ) as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    await fireEvent.click(toggle);
    expect(get(theme)).toBe('light');
  });
});
