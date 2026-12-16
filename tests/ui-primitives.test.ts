/**
 * Studio UI primitives (DESIGN.md §Components).
 *
 * Each primitive is mounted with @testing-library/svelte and checked for the
 * contract the design system promises: semantic role/name, bindable state,
 * disabled/loading handling, and callback wiring. The stylesheet-level checks
 * (no hex literals, no filters) live in tests/hygiene.test.ts.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { readFileSync, readdirSync } from 'node:fs';
import TooltipFixture from './fixtures/TooltipFixture.svelte';
import FieldFixture from './fixtures/FieldFixture.svelte';
import FieldSelectFixture from './fixtures/FieldSelectFixture.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Button from '#lib/ui/Button.svelte';
import IconButton from '#lib/ui/IconButton.svelte';
import Switch from '#lib/ui/Switch.svelte';
import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
import Field from '#lib/ui/Field.svelte';
import Select from '#lib/ui/Select.svelte';
import Card from '#lib/ui/Card.svelte';
import Badge from '#lib/ui/Badge.svelte';
import Banner from '#lib/ui/Banner.svelte';
import EmptyState from '#lib/ui/EmptyState.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Stepper from '#lib/ui/Stepper.svelte';
import NavRail from '#lib/ui/NavRail.svelte';
import SettingRow from '#lib/ui/SettingRow.svelte';
import RuleCard from '#lib/ui/RuleCard.svelte';
import Timeline from '#lib/ui/Timeline.svelte';
import Stat from '#lib/ui/Stat.svelte';
import Toast from '#lib/ui/Toast.svelte';
import Tooltip from '#lib/ui/Tooltip.svelte';
import StatusPreview from '#lib/ui/StatusPreview.svelte';
import { ICON_PATHS } from '#lib/ui/icon-paths';

function raw(html: string) {
  return createRawSnippet(() => ({ render: () => html }));
}

afterEach(() => cleanup());

describe('Icon', () => {
  it('renders a decorative inline SVG by default', () => {
    const { container } = render(Icon, { props: { name: 'play' } });
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('width')).toBe('16');
    expect(svg?.getAttribute('height')).toBe('16');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('stroke')).toBe('currentColor');
    expect(svg?.querySelectorAll('path').length).toBe(ICON_PATHS.play.length);
  });

  it('exposes an accessible image when labelled', () => {
    const { container } = render(Icon, { props: { name: 'warning', label: 'Warning', size: 24 } });
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-label')).toBe('Warning');
    expect(svg?.getAttribute('width')).toBe('24');
  });

  it('has a path family for every declared icon name', () => {
    for (const paths of Object.values(ICON_PATHS)) {
      expect(paths.length).toBeGreaterThan(0);
    }
  });
});

describe('Button', () => {
  it('renders each variant and size and fires its click handler', async () => {
    const onclick = vi.fn();
    const { container } = render(Button, {
      props: { variant: 'outline', size: 'sm', onclick, children: raw('Save') }
    });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.className).toContain('ui-btn--outline');
    expect(button.className).toContain('ui-btn--sm');
    expect(button.textContent?.trim()).toBe('Save');

    await fireEvent.click(button);
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it('is disabled while loading and exposes aria-busy', async () => {
    const onclick = vi.fn();
    const { container } = render(Button, {
      props: { loading: true, onclick, children: raw('Working') }
    });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    button.click();
    expect(onclick).not.toHaveBeenCalled();
  });

  it('passes id and rest attributes through to the button', () => {
    const { container } = render(Button, {
      props: {
        id: 'save-btn',
        'data-testid': 'save',
        'aria-describedby': 'save-hint',
        children: raw('Save')
      }
    });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.id).toBe('save-btn');
    expect(button.getAttribute('data-testid')).toBe('save');
    expect(button.getAttribute('aria-describedby')).toBe('save-hint');
  });

  it('keeps a kebab-case aria-label passed through rest props and lets ariaLabel win', () => {
    const restOnly = render(Button, {
      props: { 'aria-label': 'Close dialog', children: raw('Close') }
    });
    expect(restOnly.container.querySelector('button')?.getAttribute('aria-label')).toBe(
      'Close dialog'
    );

    const both = render(Button, {
      props: { 'aria-label': 'From rest', ariaLabel: 'From prop', children: raw('Save') }
    });
    expect(both.container.querySelector('button')?.getAttribute('aria-label')).toBe('From prop');
  });

  it('supports an icon and aria-label for icon-led buttons', () => {
    const { container } = render(Button, {
      props: { icon: 'plus', ariaLabel: 'Add rule', fullWidth: true, children: raw('Add') }
    });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Add rule');
    expect(button.className).toContain('ui-btn--full');
    expect(button.querySelector('svg')).not.toBeNull();
  });
});

describe('IconButton', () => {
  it('carries an accessible name, title and pressed state', async () => {
    const onclick = vi.fn();
    const { container } = render(IconButton, {
      props: { icon: 'refresh', label: 'Refresh status', pressed: true, onclick }
    });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Refresh status');
    expect(button.getAttribute('title')).toBe('Refresh status');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(button);
    expect(onclick).toHaveBeenCalled();
  });

  it('renders a spinner instead of the icon when loading', () => {
    const { container } = render(IconButton, {
      props: { icon: 'refresh', label: 'Refresh', loading: true }
    });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.querySelector('svg')).toBeNull();
    expect(button.querySelector('.ui-icon-btn__spinner')).not.toBeNull();
  });
});

describe('Switch', () => {
  it('is a labelled switch that reports changes', async () => {
    const onchange = vi.fn();
    const { container } = render(Switch, {
      props: { checked: false, label: 'Launch at login', description: 'Starts with the app', onchange }
    });
    const input = container.querySelector('input[role="switch"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.getAttribute('aria-checked')).toBe('false');
    expect(container.querySelector('label')?.textContent).toContain('Launch at login');
    expect(container.querySelector('.ui-switch__description')?.textContent).toBe('Starts with the app');

    await fireEvent.click(input);
    expect(input.checked).toBe(true);
    expect(onchange).toHaveBeenLastCalledWith(true);
  });

  it('supports an aria-label fallback and disabled state', () => {
    const { container } = render(Switch, {
      props: { checked: true, ariaLabel: 'Sound', disabled: true }
    });
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBe('Sound');
    expect(input.disabled).toBe(true);
    expect(container.querySelector('.ui-switch--disabled')).not.toBeNull();
  });
});

describe('SegmentedControl', () => {
  it('renders a labelled radiogroup and notifies on selection', async () => {
    const onchange = vi.fn();
    const { container } = render(SegmentedControl, {
      props: {
        label: 'Range',
        value: 'day',
        options: [
          { value: 'day', label: 'Day', icon: 'sun' },
          { value: 'week', label: 'Week' },
          { value: 'month', label: 'Month', disabled: true }
        ],
        onchange
      }
    });
    expect(container.querySelector('[role="radiogroup"]')?.getAttribute('aria-labelledby')).toBeTruthy();
    const radios = [...container.querySelectorAll('input[type="radio"]')] as HTMLInputElement[];
    expect(radios).toHaveLength(3);
    expect(radios[0].checked).toBe(true);
    expect(radios[2].disabled).toBe(true);

    await fireEvent.change(radios[1]);
    expect(radios[1].checked).toBe(true);
    expect(onchange).toHaveBeenCalledWith('week');
  });

  it('renders small and hidden-label variants', () => {
    const { container } = render(SegmentedControl, {
      props: {
        label: 'Mode',
        hideLabel: true,
        size: 'sm',
        value: 'a',
        options: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' }
        ]
      }
    });
    expect(container.querySelector('.ui-segmented--sm')).not.toBeNull();
    expect(container.querySelector('.ui-segmented__label--hidden')).not.toBeNull();
  });
});

describe('Field', () => {
  it('wires label, hint, error and invalid state through context', () => {
    const { container } = render(FieldFixture);
    const label = container.querySelector('label') as HTMLLabelElement;
    expect(label.getAttribute('for')).toBe('ctx-poll');
    expect(label.textContent).toContain('Poll interval');
    expect(container.querySelector('.ui-field__hint')?.id).toBe('ctx-poll-hint');
    const error = container.querySelector('.ui-field__error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.id).toBe('ctx-poll-error');

    const input = container.querySelector('#ctx-poll') as HTMLInputElement;
    expect(input.getAttribute('aria-describedby')).toBe('ctx-poll-hint ctx-poll-error');
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('renders required and optional markers separately, with required winning', () => {
    const required = render(Field, {
      props: { label: 'Poll', required: true, children: raw('<input />') }
    });
    expect(required.container.querySelector('.ui-field__required')).not.toBeNull();
    expect(required.container.querySelector('.ui-field__optional')).toBeNull();
    cleanup();

    const optional = render(Field, {
      props: {
        label: 'Poll',
        optional: true,
        optionalLabel: 'facultatif',
        children: raw('<input />')
      }
    });
    expect(optional.container.querySelector('.ui-field__optional')?.textContent).toBe('facultatif');
    expect(optional.container.querySelector('.ui-field__required')).toBeNull();
    cleanup();

    const both = render(Field, {
      props: {
        label: 'Poll',
        required: true,
        optional: true,
        optionalLabel: 'facultatif',
        children: raw('<input />')
      }
    });
    expect(both.container.querySelector('.ui-field__required')).not.toBeNull();
    expect(both.container.querySelector('.ui-field__optional')).toBeNull();
  });

  it('omits the optional marker when no optionalLabel is supplied', () => {
    const { container } = render(Field, {
      props: { label: 'Poll', optional: true, children: raw('<input />') }
    });
    expect(container.querySelector('.ui-field__optional')).toBeNull();
  });

  it('renders without a label when none is supplied', () => {
    const { container } = render(Field, { props: { children: raw('<input />') } });
    expect(container.querySelector('label')).toBeNull();
  });
});

describe('Select', () => {
  it('renders labelled options and reports changes', async () => {
    const onchange = vi.fn();
    const { container } = render(Select, {
      props: {
        label: 'Theme',
        id: 'theme',
        value: 'dark',
        placeholder: 'Pick one',
        hint: 'Used on next launch',
        options: [
          { value: 'dark', label: 'Dark' },
          { value: 'light', label: 'Light' },
          { value: 'system', label: 'System', disabled: true }
        ],
        onchange
      }
    });
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(container.querySelector('label')?.getAttribute('for')).toBe('theme');
    expect(select.value).toBe('dark');
    expect(select.options).toHaveLength(4);
    expect(select.options[3].disabled).toBe(true);
    expect(container.querySelector('.ui-select__hint')?.textContent).toBe('Used on next launch');

    await fireEvent.change(select, { target: { value: 'light' } });
    expect(onchange).toHaveBeenCalledWith('light');
  });

  it('supports aria-label, error and disabled', () => {
    const { container } = render(Select, {
      props: {
        ariaLabel: 'Source',
        error: 'Pick a source',
        disabled: true,
        value: 'a',
        options: [{ value: 'a', label: 'A' }]
      }
    });
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(select.getAttribute('aria-label')).toBe('Source');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(select.disabled).toBe(true);
    expect(container.querySelector('.ui-select__error')?.getAttribute('role')).toBe('alert');
  });

  it('consumes Field context for aria-describedby and invalid state', () => {
    const { container } = render(FieldSelectFixture);
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(select.getAttribute('aria-describedby')).toBe('ctx-presence-hint ctx-presence-error');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(container.querySelector('.ui-field__hint')?.id).toBe('ctx-presence-hint');
  });
});

describe('Card', () => {
  it('renders a titled card with description, actions and body', () => {
    const { container } = render(Card, {
      props: {
        title: 'Now playing',
        description: 'Song context',
        padding: 'sm',
        tone: 'inset',
        actions: raw('<button>Open</button>'),
        children: raw('<p class="body">Body copy</p>')
      }
    });
    expect(container.querySelector('.ui-card__title')?.textContent).toBe('Now playing');
    expect(container.querySelector('.ui-card__description')?.textContent).toBe('Song context');
    expect(container.querySelector('.ui-card--sm')).not.toBeNull();
    expect(container.querySelector('.ui-card--inset')).not.toBeNull();
    expect(container.querySelector('.body')?.textContent).toBe('Body copy');
    expect(container.querySelector('.ui-card__actions button')).not.toBeNull();
  });
});

describe('Badge', () => {
  it('renders tones and an optional pulsing dot', () => {
    const { container } = render(Badge, {
      props: { tone: 'success', dot: true, pulse: true, children: raw('Live') }
    });
    expect(container.querySelector('.ui-badge--success')).not.toBeNull();
    expect(container.querySelector('.ui-badge__dot--pulse')).not.toBeNull();
    expect(container.textContent?.trim()).toBe('Live');
  });

  it('drives the pulse ring from the badge tone, not always success', () => {
    const source = readFileSync('src/lib/ui/Badge.svelte', 'utf8');
    expect(source).toMatch(/@keyframes ui-badge-pulse\s*\{[\s\S]*?var\(--ui-badge-pulse\)/);
    expect(source).not.toMatch(/@keyframes ui-badge-pulse\s*\{[\s\S]*?success-soft/);
    for (const [tone, token] of [
      ['success', '--success-soft'],
      ['warning', '--warning-soft'],
      ['danger', '--danger-soft'],
      ['info', '--info-soft'],
      ['accent', '--accent-soft']
    ] as const) {
      expect(source).toMatch(
        new RegExp(`\\.ui-badge--${tone}\\s*\\{[\\s\\S]*?--ui-badge-pulse:\\s*var\\(${token}\\)`)
      );
    }
    const { container } = render(Badge, {
      props: { tone: 'warning', dot: true, pulse: true, children: raw('Gated') }
    });
    expect(container.querySelector('.ui-badge--warning .ui-badge__dot--pulse')).not.toBeNull();
  });
});

describe('Banner', () => {
  it('uses alert semantics for danger and status for info', () => {
    const danger = render(Banner, {
      props: { tone: 'danger', title: 'Sync failed', dismissLabel: 'Dismiss', children: raw('Try again') }
    });
    expect(danger.container.querySelector('.ui-banner')?.getAttribute('role')).toBe('alert');
    expect(danger.container.querySelector('.ui-banner__title')?.textContent).toBe('Sync failed');
    cleanup();

    const info = render(Banner, { props: { tone: 'info', dismissLabel: 'Dismiss', children: raw('FYI') } });
    expect(info.container.querySelector('.ui-banner')?.getAttribute('role')).toBe('status');
  });

  it('invokes onDismiss from the labelled dismiss button', async () => {
    const onDismiss = vi.fn();
    const { container } = render(Banner, {
      props: { tone: 'warning', title: 'Heads up', dismissible: true, dismissLabel: 'Dismiss', onDismiss }
    });
    const button = container.querySelector('.ui-banner__dismiss') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Dismiss');
    await fireEvent.click(button);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('EmptyState', () => {
  it('renders title, description, icon and action', () => {
    const { container } = render(EmptyState, {
      props: {
        title: 'Nothing yet',
        description: 'Playback will appear here.',
        icon: 'music',
        children: raw('<button>Connect Spotify</button>')
      }
    });
    expect(container.querySelector('.ui-empty__title')?.textContent).toBe('Nothing yet');
    expect(container.querySelector('.ui-empty__description')?.textContent).toBe(
      'Playback will appear here.'
    );
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('.ui-empty__action button')).not.toBeNull();
  });

  it('renders the small variant', () => {
    const { container } = render(EmptyState, { props: { title: 'Empty', small: true } });
    expect(container.querySelector('.ui-empty--small')).not.toBeNull();
  });
});

describe('Sheet', () => {
  it('renders nothing while closed', () => {
    const { container } = render(Sheet, { props: { open: false, title: 'Edit rule', closeLabel: 'Close' } });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('renders a labelled modal dialog that closes on Escape, backdrop and close button', async () => {
    const mount = (onclose: () => void) =>
      render(Sheet, {
        props: {
          open: true,
          title: 'Edit rule',
          side: 'bottom',
          closeLabel: 'Close',
          onclose,
          children: raw('<p>Body</p>'),
          footer: raw('<button>Save</button>')
        }
      });

    const first = mount(vi.fn());
    const dialog = first.container.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const titleId = dialog.getAttribute('aria-labelledby') as string;
    expect(first.container.querySelector(`#${titleId}`)?.textContent).toBe('Edit rule');
    expect(first.container.querySelector('.ui-sheet__footer button')).not.toBeNull();
    cleanup();

    const onEscape = vi.fn();
    const second = mount(onEscape);
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(second.container.querySelector('[role="dialog"]')).toBeNull();
    cleanup();

    const onBackdrop = vi.fn();
    const third = mount(onBackdrop);
    await fireEvent.click(third.container.querySelector('.ui-sheet__backdrop') as HTMLElement);
    expect(onBackdrop).toHaveBeenCalledTimes(1);
    cleanup();

    const onButton = vi.fn();
    const fourth = mount(onButton);
    await fireEvent.click(fourth.container.querySelector('button[aria-label="Close"]') as HTMLElement);
    expect(onButton).toHaveBeenCalledTimes(1);
  });

  it('focuses the panel when opened', async () => {
    const { container } = render(Sheet, {
      props: { open: true, title: 'Panel', closeLabel: 'Close' }
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(container.querySelector('[role="dialog"]'));
    });
  });

  it('traps Tab and Shift+Tab inside the panel', async () => {
    const { container } = render(Sheet, {
      props: {
        open: true,
        title: 'Rule',
        closeLabel: 'Fermer',
        children: raw('<button id="body-btn">Body</button>'),
        footer: raw('<button id="save-btn">Save</button>')
      }
    });
    const dialog = container.querySelector('[role="dialog"]');
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    const closeBtn = container.querySelector('button[aria-label="Fermer"]') as HTMLButtonElement;
    const bodyBtn = container.querySelector('#body-btn') as HTMLButtonElement;
    const saveBtn = container.querySelector('#save-btn') as HTMLButtonElement;

    // From the panel itself, Tab moves to the first focusable control.
    await fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);

    // Forward wrap from the last control returns to the first.
    saveBtn.focus();
    await fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);

    // Backward wrap from the first control goes to the last.
    closeBtn.focus();
    await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(saveBtn);

    // A middle control keeps its natural Tab order.
    bodyBtn.focus();
    await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(bodyBtn);
  });

  it('skips hidden, disabled, inert and tabindex=-1 controls in the trap', async () => {
    const { container } = render(Sheet, {
      props: {
        open: true,
        title: 'Rule',
        closeLabel: 'Close',
        children: raw(
          '<div>' +
            '<button id="live-btn">Live</button>' +
            '<button id="hidden-btn" hidden>Hidden</button>' +
            '<button id="neg-btn" tabindex="-1">Negative</button>' +
            '<div inert><button id="inert-btn">Inert</button></div>' +
            '</div>'
        )
      }
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(container.querySelector('[role="dialog"]'));
    });
    const closeBtn = container.querySelector('button[aria-label="Close"]') as HTMLButtonElement;
    const liveBtn = container.querySelector('#live-btn') as HTMLButtonElement;
    liveBtn.focus();
    await fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);

    liveBtn.focus();
    await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(liveBtn);
  });

  it('locks body scroll and restores focus and overflow on close', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Open sheet';
    document.body.appendChild(trigger);
    trigger.focus();
    document.body.style.overflow = 'auto';

    const { container } = render(Sheet, {
      props: { open: true, title: 'Panel', closeLabel: 'Close' }
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(container.querySelector('[role="dialog"]'));
    });
    expect(document.body.style.overflow).toBe('hidden');

    await fireEvent.click(container.querySelector('button[aria-label="Close"]') as HTMLElement);
    await waitFor(() => {
      expect(document.body.style.overflow).toBe('auto');
      expect(document.activeElement).toBe(trigger);
    });

    trigger.remove();
    document.body.style.overflow = '';
  });
});

describe('Stepper', () => {
  it('derives done/active/todo statuses from current and marks aria-current', () => {
    const { container } = render(Stepper, {
      props: {
        current: 1,
        orientation: 'horizontal',
        label: 'Setup steps',
        steps: [
          { label: 'Source', description: 'Pick a source' },
          { label: 'Connect Teams' },
          { label: 'Test' }
        ]
      }
    });
    const items = [...container.querySelectorAll('li')];
    expect(items[0].className).toContain('ui-stepper__step--done');
    expect(items[1].className).toContain('ui-stepper__step--active');
    expect(items[1].getAttribute('aria-current')).toBe('step');
    expect(items[2].className).toContain('ui-stepper__step--todo');
  });

  it('honours explicit error status', () => {
    const { container } = render(Stepper, {
      props: { label: 'Steps', steps: [{ label: 'Connect', status: 'error' }] }
    });
    expect(container.querySelector('.ui-stepper__step--error')).not.toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });
});

describe('NavRail', () => {
  it('renders primary and footer items with current-page semantics', async () => {
    const onselect = vi.fn();
    const { container } = render(NavRail, {
      props: {
        active: 'now',
        label: 'Main',
        items: [
          { id: 'now', label: 'Now', icon: 'now' },
          { id: 'history', label: 'History', icon: 'history', badge: '3' },
          { id: 'settings', label: 'Settings', icon: 'settings', disabled: true }
        ],
        footerItems: [{ id: 'logs', label: 'Logs', icon: 'logs' }],
        footer: raw('<span class="rail-foot">v1</span>'),
        onselect
      }
    });
    expect(container.querySelector('nav')?.getAttribute('aria-label')).toBe('Main');
    const buttons = [...container.querySelectorAll('button')] as HTMLButtonElement[];
    expect(buttons).toHaveLength(4);
    expect(buttons[0].getAttribute('aria-current')).toBe('page');
    expect(buttons[0].getAttribute('aria-label')).toBe('Now');
    expect(buttons[1].querySelector('.ui-navrail__badge')?.textContent).toBe('3');
    expect(buttons[1].getAttribute('aria-label')).toBe('History (3)');
    expect(buttons[3].getAttribute('aria-label')).toBe('Logs');
    expect(buttons[2].disabled).toBe(true);
    expect(container.querySelector('.rail-foot')?.textContent).toBe('v1');

    await fireEvent.click(buttons[1]);
    expect(onselect).toHaveBeenCalledWith('history');
  });
});

describe('SettingRow', () => {
  it('renders a labelled row with description and control', () => {
    const { container } = render(SettingRow, {
      props: {
        label: 'Poll interval',
        description: 'How often to check Spotify',
        for: 'interval',
        children: raw('<input id="interval" />')
      }
    });
    expect(container.querySelector('label')?.getAttribute('for')).toBe('interval');
    expect(container.querySelector('.ui-setting-row__description')?.textContent).toBe(
      'How often to check Spotify'
    );
    expect(container.querySelector('#interval')).not.toBeNull();
  });

  it('supports a stacked layout and span label', () => {
    const { container } = render(SettingRow, {
      props: { label: 'Behind a disclosure', stacked: true, children: raw('<span>control</span>') }
    });
    expect(container.querySelector('.ui-setting-row--stacked')).not.toBeNull();
    expect(container.querySelector('label')).toBeNull();
  });
});

describe('RuleCard', () => {
  it('toggles the enabled state and exposes edit/delete actions', async () => {
    const onToggle = vi.fn();
    const onedit = vi.fn();
    const ondelete = vi.fn();
    const { container } = render(RuleCard, {
      props: {
        title: 'DND exception',
        description: 'Keep status while presenting',
        enabled: true,
        editable: true,
        deletable: true,
        editLabel: 'Edit',
        deleteLabel: 'Delete',
        onToggle,
        onedit,
        ondelete,
        children: raw('<p class="rule-body">Detail</p>')
      }
    });
    expect(container.querySelector('.ui-rulecard__title')?.textContent).toBe('DND exception');
    expect(container.querySelector('.rule-body')?.textContent).toBe('Detail');

    const switchInput = container.querySelector('input[role="switch"]') as HTMLInputElement;
    expect(switchInput.getAttribute('aria-checked')).toBe('true');
    await fireEvent.click(switchInput);
    expect(onToggle).toHaveBeenCalledWith(false);

    await fireEvent.click(container.querySelector('button[aria-label="Edit"]') as HTMLElement);
    await fireEvent.click(container.querySelector('button[aria-label="Delete"]') as HTMLElement);
    expect(onedit).toHaveBeenCalledTimes(1);
    expect(ondelete).toHaveBeenCalledTimes(1);
  });

  it('disables the toggle and explains a platform no-op', async () => {
    const onToggle = vi.fn();
    const { container } = render(RuleCard, {
      props: {
        title: 'Focus detection',
        disabledReason: 'Not available on macOS',
        toggleLabel: 'Focus detection',
        editLabel: 'Edit',
        deleteLabel: 'Delete',
        onToggle
      }
    });
    const switchInput = container.querySelector('input[role="switch"]') as HTMLInputElement;
    expect(switchInput.disabled).toBe(true);
    expect(container.querySelector('.ui-rulecard__reason')?.textContent).toBe(
      'Not available on macOS'
    );
    await fireEvent.click(switchInput);
    expect(onToggle).not.toHaveBeenCalled();
  });
});

describe('Timeline', () => {
  it('renders time, title, detail, tone and icon markers', () => {
    const { container } = render(Timeline, {
      props: {
        label: 'Today',
        events: [
          { id: '1', time: '09:12', title: 'In a meeting', detail: 'DND', tone: 'warning', icon: 'now' },
          { id: '2', title: 'Available', tone: 'success' }
        ]
      }
    });
    expect(container.querySelector('ol')?.getAttribute('aria-label')).toBe('Today');
    const items = [...container.querySelectorAll('li')];
    expect(items).toHaveLength(2);
    expect(items[0].className).toContain('ui-timeline__item--warning');
    expect(container.querySelector('.ui-timeline__time')?.textContent).toBe('09:12');
    expect(container.querySelector('.ui-timeline__detail')?.textContent).toBe('DND');
    expect(container.querySelector('svg')).not.toBeNull();
  });
});

describe('Stat', () => {
  it('renders label, value, trend and detail', () => {
    const { container } = render(Stat, {
      props: { label: 'Synced', value: '98%', detail: 'last 7 days', trend: 'up', tone: 'good' }
    });
    expect(container.querySelector('.ui-stat__label')?.textContent).toBe('Synced');
    expect(container.querySelector('.ui-stat__value')?.textContent).toBe('98%');
    expect(container.querySelector('.ui-stat--good')).not.toBeNull();
    expect(container.querySelector('.ui-stat__trend--up')?.textContent).toBe('↑');
    expect(container.querySelector('.ui-stat__detail')?.textContent).toContain('last 7 days');
  });

  it('renders a flat trend and neutral tone', () => {
    const { container } = render(Stat, { props: { label: 'Hits', value: 12, trend: 'flat' } });
    expect(container.querySelector('.ui-stat__value')?.textContent).toBe('12');
    expect(container.querySelector('.ui-stat__trend--flat')?.textContent).toBe('→');
  });
});

describe('Toast', () => {
  it('renders a status toast with action and dismiss', async () => {
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    const { container } = render(Toast, {
      props: {
        message: 'Rule saved',
        tone: 'success',
        actionLabel: 'Undo',
        onAction,
        dismissible: true,
        dismissLabel: 'Dismiss',
        onDismiss
      }
    });
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.querySelector('.ui-toast__message')?.textContent).toBe('Rule saved');
    await fireEvent.click(container.querySelector('.ui-toast__action') as HTMLElement);
    await fireEvent.click(container.querySelector('.ui-toast__dismiss') as HTMLElement);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('uses alert for danger and can be hidden', () => {
    const danger = render(Toast, {
      props: { message: 'Sync failed', tone: 'danger', dismissLabel: 'Dismiss', children: raw('Details') }
    });
    expect(danger.container.querySelector('[role="alert"]')).not.toBeNull();
    cleanup();

    const hidden = render(Toast, { props: { open: false, message: 'Hidden', dismissLabel: 'Dismiss' } });
    expect(hidden.container.querySelector('.ui-toast')).toBeNull();
  });

  it('gives the dismiss button at least a 32px compact / 36px comfortable target', () => {
    const source = readFileSync('src/lib/ui/Toast.svelte', 'utf8');
    const rule = /\.ui-toast__dismiss\s*\{([^}]*)\}/.exec(source)?.[1] ?? '';
    expect(rule).toContain('width: var(--ctl-h);');
    expect(rule).toContain('height: var(--ctl-h);');
    expect(rule).toContain('min-width: var(--ctl-h-sm);');
    expect(rule).toContain('min-height: var(--ctl-h-sm);');
  });
});

describe('Tooltip', () => {
  it('passes describedBy to the trigger snippet so the focused button is described', () => {
    const { container } = render(TooltipFixture, {
      props: { content: 'Refresh now', placement: 'bottom', open: true }
    });
    const tooltip = container.querySelector('[role="tooltip"]') as HTMLElement;
    expect(tooltip.textContent).toBe('Refresh now');
    expect(tooltip.id).toBeTruthy();

    const button = container.querySelector('button') as HTMLButtonElement;
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect(container.querySelector('.ui-tooltip__trigger')?.hasAttribute('aria-describedby')).toBe(
      false
    );
    expect(container.querySelector('.ui-tooltip--open')).not.toBeNull();
    expect(container.querySelector('.ui-tooltip')?.getAttribute('data-placement')).toBe('bottom');
  });
});

describe('StatusPreview', () => {
  it('shows the exact status, state badge and metadata', () => {
    const { container } = render(StatusPreview, {
      props: {
        status: 'Playing: A very long track title that must wrap instead of truncating',
        state: 'Live',
        tone: 'accent',
        label: 'Teams status',
        meta: 'Updated 09:12 · expires 09:42'
      }
    });
    expect(container.querySelector('.ui-status-preview')?.getAttribute('aria-label')).toBe('Teams status');
    expect(container.querySelector('.ui-status-preview__status')?.textContent).toContain(
      'A very long track title'
    );
    expect(container.querySelector('.ui-badge--accent')?.textContent?.trim()).toBe('Live');
    expect(container.querySelector('.ui-status-preview__meta')?.textContent).toBe(
      'Updated 09:12 · expires 09:42'
    );
  });

  it('sizes the status hero at 24–25px on wide layouts', () => {
    const source = readFileSync('src/lib/ui/StatusPreview.svelte', 'utf8');
    const media =
      /@media\s*\(min-width:\s*900px\)\s*\{[\s\S]*?\.ui-status-preview__status\s*\{([^}]*)\}/.exec(
        source
      );
    expect(media).not.toBeNull();
    const size = /font-size:\s*(\d+(?:\.\d+)?)px/.exec(media?.[1] ?? '');
    expect(Number(size?.[1])).toBeGreaterThanOrEqual(24);
    expect(Number(size?.[1])).toBeLessThanOrEqual(25);
  });
});


describe('i18n contract: no hard-coded English label defaults', () => {
  const files = readdirSync('src/lib/ui').filter((entry) => /\.(svelte|ts)$/.test(entry));

  it('scans the whole UI kit', () => {
    expect(files).toContain('Banner.svelte');
    expect(files).toContain('Sheet.svelte');
  });

  it('has no label-prop string defaults or hard-coded English UI words', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(`src/lib/ui/${file}`, 'utf8');
      const defaultMatch =
        /\b(dismissLabel|closeLabel|editLabel|deleteLabel|label|ariaLabel|optionalLabel)\s*=\s*['"`]/.exec(
          source
        );
      if (defaultMatch) offenders.push(`${file}: ${defaultMatch[0]}`);
      for (const phrase of [
        "'Dismiss'",
        '"Dismiss"',
        "'Close'",
        '"Close"',
        "'(optional)'",
        "'Primary'",
        '"Primary"',
        "'Steps'",
        "'Timeline'",
        "'Teams status'",
        "'Edit'",
        "'Delete'"
      ]) {
        if (source.includes(phrase)) offenders.push(`${file}: ${phrase}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
