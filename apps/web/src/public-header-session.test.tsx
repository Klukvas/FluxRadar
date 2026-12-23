// The site header for a reader who is signed in.
//
// /terms, /privacy, /cookies, /checks and /faq never asked who the reader was,
// so a signed-in owner opening one saw the workspace tabs greyed out and, on the
// legal pages and /checks, Home marked as the open page — a different header
// from the one on the home page a click earlier. The page still renders without
// waiting on the API; the session is read alongside and the header follows it.
// The home page header, for its part, enabled Scan and Reports and did nothing
// when they were clicked.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { checkedPlan } from './new-scan-test-support';
import { newScanCopy } from './new-scan-copy';
import { expressBasicCopy } from './express-basic-copy';
import { copy } from './i18n';
import { ownerPlanHandlers } from './plan-actions';

const ACCOUNT = {
  accountId: 'account-1',
  email: 'owner@example.com',
  emailVerified: true,
  onboarding: { status: 'completed' },
};

const WORKSPACE_TABS = [
  ['My sites', '/profiles'],
  ['Scan', '/scan'],
  ['Reports', '/reports'],
  ['Integrations', '/integrations'],
] as const;

const PUBLIC_PAGES = [
  '/terms',
  '/privacy',
  '/cookies',
  '/checks',
  '/faq',
  '/about',
  '/pricing',
  '/geo-audit',
  '/example-report',
] as const;

function respond(data: unknown, status = 200): Response {
  return new Response(
    JSON.stringify(
      status < 400
        ? { success: true, data, error: null }
        : { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'no session' } },
    ),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

function openAs(url: string, isSignedIn: boolean, profilesStatus = 200): ReturnType<typeof vi.fn> {
  window.history.replaceState(null, '', url);
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const requested = new URL(String(input)).pathname;
    if (requested === '/auth/me') {
      return Promise.resolve(isSignedIn ? respond(ACCOUNT) : respond(null, 401));
    }
    if (requested === '/profiles') {
      if (profilesStatus !== 200) return Promise.resolve(respond(null, profilesStatus));
      return Promise.resolve(
        respond([{ id: 'profile-1', name: 'Shop', domain: 'https://shop.example.com' }]),
      );
    }
    if (requested === '/billing/checkout-config') {
      return Promise.resolve(
        respond({
          provider: 'creem',
          available: true,
          mode: 'test',
          unavailableReason: null,
          plans: [
            { plan: 'Basic', priceUsd: 39, currency: 'USD', available: true },
            { plan: 'Complete', priceUsd: 87, currency: 'USD', available: true },
          ],
        }),
      );
    }
    return Promise.resolve(respond(null));
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<App />);
  return fetchMock;
}

// The menu is named in the page's language, so a Ukrainian page is found by its
// Ukrainian name.
const SITE_MENU = /^(Site menu|Меню сайту|Меню сайта)$/;

function siteMenu(): HTMLElement {
  return screen.getByRole('navigation', { name: SITE_MENU });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the header of a public document', () => {
  it.each(PUBLIC_PAGES)('offers the workspace to a signed-in reader on %s', async (path) => {
    openAs(path, true);

    for (const [label, workspacePath] of WORKSPACE_TABS) {
      expect(await within(siteMenu()).findByRole('link', { name: label })).toHaveAttribute(
        'href',
        `${workspacePath}?lang=en`,
      );
    }
  });

  // Without the language in the link, a reader on /uk/terms who had not
  // allowed preference storage landed in an English workspace.
  it('keeps the reader’s language in the links into the workspace', async () => {
    openAs('/uk/terms', true);

    expect(
      await within(siteMenu()).findByRole('link', { name: copy.uk.nav.profiles }),
    ).toHaveAttribute('href', '/profiles?lang=uk');
  });

  it.each(PUBLIC_PAGES)('omits the workspace tabs for a visitor on %s', async (path) => {
    const fetchMock = openAs(path, false);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    // Let the 401 reach the app first: asserting on the first paint would pass
    // even if a refused session turned the tabs into links.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    for (const [label] of WORKSPACE_TABS) {
      expect(within(siteMenu()).queryByText(label)).toBeNull();
    }
  });

  it.each(['/terms', '/privacy', '/cookies', '/checks'])(
    'does not mark Home as the open page on %s',
    (path) => {
      openAs(path, false);

      const home = within(siteMenu()).getByRole('link', { name: 'Home' });
      expect(home).not.toHaveClass('is-active');
      expect(home).not.toHaveAttribute('aria-current');
    },
  );
});

describe('the home page header for a signed-in reader', () => {
  it.each([
    ['Scan', '/scan'],
    ['Reports', '/reports'],
  ])('opens %s from the header', async (label, pathname) => {
    openAs('/', true);

    // Looked up afresh each time: the header shown while the app boots is
    // replaced by the home page's own once the session answers.
    const tab = (): HTMLElement =>
      within(screen.getByRole('navigation', { name: 'Application menu' })).getByRole('button', {
        name: label,
      });
    await waitFor(() => expect(tab()).toBeEnabled());
    fireEvent.click(tab());

    expect(window.location.pathname).toBe(pathname);
  });
});

describe('public offers', () => {
  it.each([
    ['/geo-audit', 'en'],
    ['/uk/geo-audit', 'uk'],
    ['/ru/geo-audit', 'ru'],
  ] as const)(
    'opens the add-site form by full navigation for an owner on %s',
    async (path, lang) => {
      const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
      const fetchMock = openAs(path, true);
      await within(siteMenu()).findByRole('link', { name: copy[lang].nav.profiles });
      fetchMock.mockClear();
      const hero = copy[lang].home.hero;
      fireEvent.change(screen.getByLabelText(hero.formLabel), {
        target: { value: 'Shop.Example.com/pricing?from=hero' },
      });
      const submit = screen.getByRole('button', { name: hero.submit });
      fireEvent.click(submit);
      expect(submit).toBeDisabled();
      expect(screen.getByText(copy[lang].home.openingWorkspace)).toHaveAttribute('role', 'status');
      for (const label of [copy[lang].pricing.chooseBasic, copy[lang].pricing.chooseComplete]) {
        const paid = screen.getByRole('button', { name: new RegExp(label) });
        expect(paid).toBeDisabled();
        fireEvent.click(paid);
      }

      expect(assign).toHaveBeenCalledExactlyOnceWith(
        `/profiles?add=https%3A%2F%2Fshop.example.com&lang=${lang}`,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['/pricing', 'Basic', 'en'],
    ['/pricing', 'Complete', 'en'],
    ['/uk/pricing', 'Complete', 'uk'],
    ['/ru/pricing', 'Basic', 'ru'],
    ['/geo-audit', 'Basic', 'en'],
    ['/geo-audit', 'Complete', 'en'],
    ['/example-report', 'Basic', 'en'],
    ['/', 'Basic', 'en'],
    ['/', 'Complete', 'en'],
  ] as const)('navigates from %s to a fresh %s scan in %s only once', async (path, plan, lang) => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const fetchMock = openAs(path, true);
    if (path === '/') await screen.findByText(ACCOUNT.email);
    else await within(siteMenu()).findByRole('link', { name: copy[lang].nav.profiles });
    const { chooseBasic, chooseComplete } = copy[lang].pricing;
    const label =
      path === '/example-report'
        ? 'Get my Basic report'
        : plan === 'Basic'
          ? chooseBasic
          : chooseComplete;
    const choice = screen.getByRole('button', { name: new RegExp(label) });
    act(() => {
      choice.click();
      choice.click();
    });
    expect(choice).toBeDisabled();
    fireEvent.click(choice);
    expect(screen.getByText(copy[lang].home.openingWorkspace)).toHaveAttribute('role', 'status');
    if (path !== '/example-report') {
      const other = plan === 'Basic' ? chooseComplete : chooseBasic;
      const button = screen.getByRole('button', { name: new RegExp(other) });
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    if (path === '/geo-audit' || path === '/') {
      const field = screen.getByLabelText(copy[lang].home.hero.formLabel);
      const form = field.closest('form')!;
      expect(within(form).getByRole('button')).toBeDisabled();
      fireEvent.submit(form);
    }

    expect(assign).toHaveBeenCalledExactlyOnceWith(`/scan?plan=${plan}&lang=${lang}`);
    expect(window.location.pathname).toBe(path);
    if (path !== '/') {
      expect(
        fetchMock.mock.calls.some(([url]) => new URL(String(url)).pathname === '/profiles'),
      ).toBe(false);
    }
  });

  it.each(['Basic', 'Complete'])(
    'applies %s once with the sites loaded by workspace boot',
    async (plan) => {
      const suffix = plan === 'Basic' ? '&profile=profile-1#setup' : '';
      const fetchMock = openAs(`/scan?plan=${plan}&lang=uk${suffix}`, true);
      const picker = await screen.findByRole('combobox', {
        name: new RegExp(`^${newScanCopy.uk.site.label}`),
      });
      expect(picker).toBeEnabled();
      expect(picker).toHaveValue('profile-1');
      expect(within(picker).getByRole('option', { name: 'Shop · shop.example.com' })).toBeEnabled();
      await waitFor(() => expect(checkedPlan()).toBe(plan));
      const loads = fetchMock.mock.calls.filter(
        ([url]) => new URL(String(url)).pathname === '/profiles',
      );
      expect(loads).toHaveLength(1);
      expect(window.location.search).toBe('?lang=uk&profile=profile-1');
      expect(window.location.hash).toBe(plan === 'Basic' ? '#setup' : '');

      cleanup();
      openAs(window.location.href, true);
      await screen.findByRole('radio', { name: /^Complete/ });
      expect(checkedPlan()).toBe('Free');
    },
  );

  it('keeps Complete selected when saved sites fail to load during boot', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    openAs('/scan?plan=Complete&lang=en', true, 503);
    expect(window.location.search).toBe('?lang=en');
    await screen.findByRole('radio', { name: /^Complete/ });
    expect(error).toHaveBeenCalledWith('FluxRadar sites could not be loaded', expect.any(Error));
    await waitFor(() => expect(checkedPlan()).toBe('Complete'));
  });

  it('unlocks the offers when Back restores the public document', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    openAs('/geo-audit', true);
    await within(siteMenu()).findByRole('link', { name: 'My sites' });
    const basic = screen.getByRole('button', { name: /Start with Basic/ });
    fireEvent.click(basic);
    expect(basic).toBeDisabled();
    const restored = new Event('pageshow');
    Object.defineProperty(restored, 'persisted', { value: true });
    fireEvent(window, restored);
    expect(basic).toBeEnabled();
    expect(screen.queryByText(copy.en.home.openingWorkspace)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Start with Complete/ }));
    expect(assign).toHaveBeenLastCalledWith('/scan?plan=Complete&lang=en');
  });

  it('ignores an unknown plan on the new-scan address', async () => {
    openAs('/scan?plan=Enterprise&lang=en', true);
    await screen.findByRole('radio', { name: /^Complete/ });
    expect(checkedPlan()).toBe('Free');
  });

  it('keeps plan selection inside an already loaded workspace', () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const setNewScanPlan = vi.fn();
    const navigate = vi.fn();
    const actions = ownerPlanHandlers({
      screen: 'desktop',
      language: 'en',
      setNewScanPlan,
      navigate,
    });
    actions.onChoosePlan('Complete');
    expect(setNewScanPlan).toHaveBeenCalledExactlyOnceWith('Complete');
    expect(navigate).toHaveBeenCalledExactlyOnceWith('new-scan');
    expect(assign).not.toHaveBeenCalled();
  });

  it('opens the Basic purchase dialog for a visitor on /pricing', async () => {
    await act(async () => {
      openAs('/pricing', false);
    });
    fireEvent.click(screen.getByRole('button', { name: copy.en.pricing.chooseBasic }));
    expect(await screen.findByRole('dialog', { name: expressBasicCopy.en.title })).toBeVisible();
    expect(window.location.pathname).toBe('/pricing');
  });
});
