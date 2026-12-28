import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Account } from './api';
import { envelope, failure, stubSignedOut } from './example-report-test-support';
import { expressBasicCopy } from './express-basic-copy';
import { freeCheckLinkCopy } from './free-check-link';
import { copy } from './i18n';
import { AUTH_DIALOG_ENTRY_KEY } from './plan-actions';
import { resetPublicPrices } from './public-prices';

// The entry the visitor came from. Back from the page after closing the
// dialog must land here: one Back, not two.
const SENTINEL = '/about?from=sentinel';
const FREE_CHECK = 'Check my site for free';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // The pricing page reads the prices on load; one test's read must not serve the next.
  resetPublicPrices();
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

it.each(Object.entries(CASES))(
  'closing the sign-in dialog opened from %s leaves no extra entry',
  async (_name, { path, open, pushesOnOpen, afterClose }) => {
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

// happy-dom pops a pushed entry inside back() itself; a browser does it one task
// later, after the handler that closed the dialog has carried on.
function deferBackLikeABrowser() {
  const realBack = window.history.back.bind(window.history);
  return vi.spyOn(window.history, 'back').mockImplementation(() => {
    setTimeout(realBack, 0);
  });
}

const SITE = 'https://customer-site.example';
const FREE_CHECK_DIALOG = { name: 'Email me the free check' };

function stubClaimedSite(session: () => Promise<Response>): void {
  const domainUsed = () =>
    new Response(
      JSON.stringify({
        success: false,
        data: null,
        error: { code: 'FREE_CHECK_DOMAIN_USED', message: 'Already checked' },
      }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    );
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/auth/me') return session();
      if (pathname === '/auth/free-check-link') return Promise.resolve(domainUsed());
      if (pathname === '/billing/prices') {
        return Promise.resolve(
          envelope({ plans: [{ plan: 'Basic', priceUsd: 39, available: true }] }),
        );
      }
      return Promise.resolve(envelope(null));
    }),
  );
}

async function openGeoFreeCheck(): Promise<void> {
  fireEvent.change(await screen.findByLabelText('Your website address'), {
    target: { value: SITE },
  });
  fireEvent.click(screen.getByRole('button', { name: FREE_CHECK }));
  await screen.findByRole('dialog', FREE_CHECK_DIALOG);
}

async function startWithBasicForClaimedSite(): Promise<void> {
  const dialog = within(screen.getByRole('dialog', FREE_CHECK_DIALOG));
  fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'buyer@example.com' } });
  fireEvent.click(dialog.getByRole('button', FREE_CHECK_DIALOG));
  fireEvent.click(await dialog.findByRole('button', { name: 'Start with Basic' }));
}

it('keeps the Basic dialog open on /geo-audit after the delayed Back of the hand-off', async () => {
  const back = deferBackLikeABrowser();
  window.history.replaceState(null, '', SENTINEL);
  window.history.pushState(null, '', '/geo-audit');
  stubClaimedSite(() => Promise.resolve(failure(401)));
  render(<App />);
  const lengthBefore = window.history.length;
  await openGeoFreeCheck();
  expect(here()).toBe('/');

  await startWithBasicForClaimedSite();
  expect(back).toHaveBeenCalledOnce();
  const checkout = await screen.findByRole('dialog', { name: expressBasicCopy.en.title });
  await waitFor(() => expect(here()).toBe('/geo-audit'));
  // The pop has landed: the page and its Basic dialog are still the ones on screen.
  expect(await within(checkout).findByText(expressBasicCopy.en.lead('$39'))).toBeVisible();
  expect(screen.getAllByRole('dialog')).toEqual([checkout]);
  // The popped dialog entry stays only as a Forward entry; Back proves it.
  expect(window.history.length).toBe(lengthBefore + 1);
  await expectBackLeavesPage();
});

it('returns focus to the /pricing opener after the delayed Back of an Escape close', async () => {
  const back = deferBackLikeABrowser();
  arriveAt('/pricing');
  const opener = await screen.findByRole('button', { name: freeCheckLinkCopy.en.pricing });
  opener.focus();
  fireEvent.click(opener);
  await screen.findByRole('dialog');
  expect(here()).toBe('/');

  pressEscape();
  expect(back).toHaveBeenCalledOnce();
  await waitFor(() => expect(here()).toBe('/pricing'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(opener).toHaveFocus();
  await expectBackLeavesPage();
});

it('replaces the dialog entry instead of going Back when a signed-in owner leaves for Basic', async () => {
  const back = deferBackLikeABrowser();
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
  let signIn: (account: Account) => void = () => undefined;
  const session = new Promise<Response>((resolve) => {
    signIn = (account) => resolve(envelope(account));
  });
  window.history.replaceState(null, '', SENTINEL);
  window.history.pushState(null, '', '/geo-audit');
  stubClaimedSite(() => session);
  render(<App />);
  await openGeoFreeCheck();
  // The session read answers only once the visitor dialog is already open.
  signIn({ accountId: 'owner', email: 'owner@example.test' } as Account);
  await screen.findByRole('link', { name: 'My sites' });

  await startWithBasicForClaimedSite();
  expect(assign).toHaveBeenCalledExactlyOnceWith('/scan?plan=Basic&lang=en');
  expect(back).not.toHaveBeenCalled();
  expect(here()).toBe('/geo-audit');
  const state: unknown = window.history.state;
  expect(typeof state === 'object' && state !== null && AUTH_DIALOG_ENTRY_KEY in state).toBe(false);
});
