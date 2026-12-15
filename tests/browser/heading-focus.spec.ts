import { expect, test, type Page } from '@playwright/test';

/**
 * V6 Studio — a programmatically focused view heading must stay focusable for
 * screen readers (tabindex="-1") without painting a focus ring.
 *
 * The global :focus-visible outline is right for interactive controls, but
 * +page.svelte focuses [data-view-heading] on navigation. This browser test
 * reproduces the painted state after a keyboard interaction and asserts the
 * heading is the activeElement with no outline.
 */
async function openDashboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('presencejam:locale', 'en');
    let callbackId = 0;
    const callbacks = new Map<number, (...args: unknown[]) => void>();
    const internals = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback(callback: (...args: unknown[]) => void): number {
        const id = ++callbackId;
        callbacks.set(id, callback);
        return id;
      },
      async invoke(command: string): Promise<unknown> {
        if (command === 'plugin:event|listen') return callbackId;
        if (command === 'plugin:event|unlisten') return null;
        if (command === 'is_onboarding_complete') return true;
        if (command === 'get_sync_status') {
          return {
            is_syncing: false,
            current_track: null,
            spotify_connected: true,
            teams_connected: true
          };
        }
        if (command === 'get_presence_history') return [];
        if (command === 'load_manual_status_command') return null;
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
  });

  await page.goto('/');
  await expect(page.locator('[data-view-heading]')).toBeVisible();
}

test('programmatic focus on the view heading paints no outline', async ({ page }) => {
  await openDashboard(page);

  // A keyboard interaction first, so the browser's focus-visible heuristic
  // would be willing to paint a ring for the next focus move.
  await page.keyboard.press('Tab');
  const result = await page.evaluate(() => {
    const heading = document.querySelector('[data-view-heading]') as HTMLElement;
    heading.focus();
    const styles = getComputedStyle(heading);
    return {
      active: document.activeElement === heading,
      outlineStyle: styles.outlineStyle,
      outlineWidth: styles.outlineWidth,
      tabindex: heading.getAttribute('tabindex')
    };
  });

  expect(result.active).toBe(true);
  expect(result.tabindex).toBe('-1');
  expect(result.outlineStyle).toBe('none');
});

test('interactive controls still paint the shared focus ring', async ({ page }) => {
  await openDashboard(page);
  await page.keyboard.press('Tab');
  const result = await page.evaluate(() => {
    const button = document.querySelector('button:not([disabled])') as HTMLButtonElement;
    button.focus();
    const styles = getComputedStyle(button);
    return { outlineStyle: styles.outlineStyle, outlineWidth: styles.outlineWidth };
  });
  expect(result.outlineStyle).not.toBe('none');
  expect(result.outlineWidth).not.toBe('0px');
});
