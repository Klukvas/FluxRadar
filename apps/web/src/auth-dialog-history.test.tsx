import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { stubSignedOut } from './example-report-test-support';
import { copy } from './i18n';

// The entry the visitor came from. Back from the page after closing the
// dialog must land here: one Back, not two.
const SENTINEL = '/about?from=sentinel';
const FREE_CHECK = 'Check my site for free';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function here(): string {
  return window.location.pathname + window.location.search;
}

function arriveAt(path: string): void {
  window.history.replaceState(null, '', SENTINEL);
  window.history.pushState(null, '', path);
  stubSignedOut();
  render(<App />);
}

function pressEscape(): void {
  fireEvent.keyDown(window, { key: 'Escape' });
}

async function expectBackLeavesPage(): Promise<void> {
  window.history.back();
  await waitFor(() => expect(here()).toBe(SENTINEL));
}

interface Case {
  readonly path: string;
  readonly open: () => Promise<void>;
  /** The app pushed an entry for the dialog, so closing pops it. */
  readonly pushesOnOpen: boolean;
  readonly afterClose: string;
}

async function clickToOpen(name: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name }));
  await screen.findByRole('dialog');
}

const CASES: Record<string, Case> = {
  'home plan card': {
    path: '/',
    open: () => clickToOpen(copy.en.pricing.chooseComplete),
    pushesOnOpen: false,
    afterClose: '/',
  },
  '/example-report': {
    path: '/example-report',
    open: () => clickToOpen(FREE_CHECK),
    pushesOnOpen: true,
    afterClose: '/example-report',
  },
  '/geo-audit': {
    path: '/geo-audit',
    open: () => clickToOpen(FREE_CHECK),
    pushesOnOpen: true,
    afterClose: '/geo-audit',
  },
  '/uk/pricing': {
    path: '/uk/pricing',
    open: () => clickToOpen(copy.uk.pricing.chooseComplete),
    pushesOnOpen: true,
    afterClose: '/uk/pricing',
  },
  '/login?lang=uk': {
    path: '/login?lang=uk',
    open: async () => void (await screen.findByRole('dialog')),
    pushesOnOpen: false,
    afterClose: '/uk',
  },
  'signed-out /scan?plan=Basic&lang=en': {
    path: '/scan?plan=Basic&lang=en',
    open: async () => void (await screen.findByRole('dialog')),
    pushesOnOpen: false,
    afterClose: '/',
  },
};

it.each(Object.keys(CASES))(
  'closing the sign-in dialog opened from %s leaves no extra entry',
  async (name) => {
    const { path, open, pushesOnOpen, afterClose } = CASES[name];
    arriveAt(path);
    const lengthBefore = window.history.length;
    await open();
    expect(window.history.length).toBe(lengthBefore + (pushesOnOpen ? 1 : 0));

    pressEscape();
    await waitFor(() => expect(here()).toBe(afterClose));
    expect(screen.queryByRole('dialog')).toBeNull();
    // A popped entry stays as a Forward entry, so the length cannot shrink;
    // the Back check below is what proves no entry was left behind.
    expect(window.history.length).toBe(lengthBefore + (pushesOnOpen ? 1 : 0));
    await expectBackLeavesPage();
  },
);

it.each([
  ['Escape', pressEscape],
  [
    'the close button',
    () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    },
  ],
  [
    'the backdrop',
    () => {
      const backdrop = screen.getByRole('dialog').parentElement;
      if (backdrop === null) throw new Error('The dialog has no backdrop');
      fireEvent.mouseDown(backdrop);
    },
  ],
] as const)('closing with %s returns to the public page in one Back', async (_name, close) => {
  arriveAt('/example-report');
  await clickToOpen(FREE_CHECK);
  expect(window.location.pathname).toBe('/');

  close();
  await waitFor(() => expect(here()).toBe('/example-report'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await expectBackLeavesPage();
});
