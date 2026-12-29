// Basic bought from the pricing cards by a visitor with no account: the dialog
// makes a guest account, saves the site, asks the business line and hands the
// tab to Creem with the same checkout request the scan form sends.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { authCopy } from './auth-copy';
import * as funnel from './funnel-analytics';
import { ExpressBasicDialog } from './ExpressBasicDialog';
import { HomeScreen } from './HomeScreen';
import { canOneTapBasic } from './OneTapBasic';
import { storePendingCheckout } from './checkout-storage';
import { expressBasicCopy } from './express-basic-copy';
import { freeAiLanguageCopy } from './free-ai-language-copy';
import { copy } from './i18n';
import { resetPublicPrices } from './public-prices';
import { DEFAULT_SCOPE_FORM, profileScanConfigFromForm } from './scan-scope';

const t = expressBasicCopy.en;
const PROFILE = { id: 'profile-1', name: 'shop.example.com', domain: 'https://shop.example.com' };
const ACCOUNT = {
  accountId: 'guest-1',
  email: 'owner@shop.example.com',
  internalFreeAccess: false,
  emailVerified: false,
};
const SESSION = {
  reference: 'frcs_1',
  sessionId: 'ch_1',
  checkoutUrl: 'https://checkout.creem.example/ch_1',
  plan: 'Basic',
  amount: 3900,
  currency: 'USD',
  mode: 'test' as const,
  expiresAt: null,
};

function envelope<T>(data: T, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function errorEnvelope(code: string, status: number): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: code } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

type Handler = (pathname: string, init: RequestInit | undefined) => Response | null;

interface Recorded {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

const working: Handler = (pathname, init) => {
  if (pathname === '/billing/prices')
    return envelope({
      plans: [
        { plan: 'Basic', priceUsd: 39, currency: 'USD', available: true },
        { plan: 'Complete', priceUsd: 87, currency: 'USD', available: true },
      ],
    });
  if (pathname === '/auth/guest') return envelope(ACCOUNT, 201);
  if (pathname === '/profiles/resolve') return envelope({ profile: PROFILE, created: true }, 201);
  if (pathname.endsWith('/reachability'))
    return envelope({
      state: 'reachable',
      checkedAt: '2026-12-10T00:00:00.000Z',
      canPurchase: true,
    });
  if (pathname === '/profiles/suggestions')
    return envelope({ offerings: 'Handmade ceramic mugs for cafes' });
  if (pathname === `/profiles/${PROFILE.id}` && init?.method === 'PATCH')
    return envelope({ ...PROFILE, scanConfigVersion: 1 });
  if (pathname === '/billing/checkout-session') return envelope(SESSION, 201);
  return null;
};

function stubApi(...handlers: Handler[]): Recorded[] {
  const recorded: Recorded[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      recorded.push({
        method: init?.method ?? 'GET',
        path,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      for (const handler of [...handlers, working]) {
        const answer = handler(path, init);
        if (answer !== null) return answer;
      }
      throw new Error(`Unexpected request ${path}`);
    }),
  );
  return recorded;
}

function openDialog() {
  const props = {
    language: 'en' as const,
    onClose: vi.fn(),
    onAccount: vi.fn(),
    onSignIn: vi.fn(),
    onCreateAccount: vi.fn(),
  };
  render(<ExpressBasicDialog {...props} />);
  return props;
}

async function fillDetails(site = 'Shop.Example.com', email = 'Owner@Shop.Example.com') {
  fireEvent.change(await screen.findByLabelText(t.siteLabel), { target: { value: site } });
  fireEvent.change(screen.getByLabelText(t.emailLabel), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: t.continue }));
}

let assign: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // The pricing page reads the prices on load; one test's read must not serve the next.
  resetPublicPrices();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('the Basic dialog for a visitor with no account', () => {
  it('makes a guest account, saves the site, prefills the business line and opens Creem', async () => {
    const recorded = stubApi();
    const props = openDialog();
    expect(await screen.findByText(t.lead('$39'))).toBeInTheDocument();
    expect(screen.getByText(t.accountNote)).toHaveTextContent('We create an account');
    expect(screen.getByText(t.accountNote)).toHaveTextContent('No separate registration or password required');

    fireEvent.change(screen.getByLabelText(t.siteLabel), { target: { value: 'Shop.Example.com' } });
    fireEvent.change(screen.getByLabelText(t.emailLabel), {
      target: { value: 'Owner@Shop.Example.com' },
    });
    const next = screen.getByRole('button', { name: t.continue });
    act(() => {
      next.click();
      next.click();
    });
    const offerings = await screen.findByLabelText(t.businessLabel, { exact: false });
    await waitFor(() => expect(offerings).toHaveValue('Handmade ceramic mugs for cafes'));
    expect(props.onAccount).toHaveBeenCalledWith(ACCOUNT);
    expect(screen.getByText(copy.en.newScan.actionPlanInfoEyebrow)).toBeVisible();

    const pay = screen.getByRole('button', { name: t.pay('$39') });
    await waitFor(() => expect(pay).toBeEnabled());
    act(() => {
      pay.click();
      pay.click();
    });
    await waitFor(() => expect(assign).toHaveBeenCalledWith(SESSION.checkoutUrl));
    expect(recorded.filter((entry) => entry.path === '/auth/guest')).toHaveLength(1);
    expect(recorded.filter((entry) => entry.path === '/billing/checkout-session')).toHaveLength(1);

    const find = (method: string, path: string) =>
      recorded.find((entry) => entry.method === method && entry.path === path);
    expect(find('POST', '/auth/guest')?.body).toEqual({ email: 'owner@shop.example.com' });
    expect(find('POST', '/profiles/resolve')?.body).toEqual({
      domain: 'https://shop.example.com',
    });
    expect(find('PATCH', `/profiles/${PROFILE.id}`)?.body).toEqual({
      offerings: 'Handmade ceramic mugs for cafes',
    });
    const checkout = find('POST', '/billing/checkout-session');
    expect(checkout?.body).not.toHaveProperty('expectedProfileConfigVersion');
    expect(checkout?.headers['Idempotency-Key']).toMatch(/\S{16,}/);
    expect(checkout?.body).toMatchObject({
      siteProfileId: PROFILE.id,
      plan: 'Basic',
      aiLanguage: 'en',
      aiConsent: { providers: ['anthropic', 'openai'] },
    });
    // No egress location of its own: the API suggests the one it probed from.
    expect((checkout?.body as { scope: Record<string, unknown> }).scope).not.toHaveProperty(
      'egressLocation',
    );
    // The return page finds the checkout this tab opened.
    expect(window.localStorage.getItem('fluxradar.pendingCheckout')).toContain('frcs_1');
    // The account and the site came before the money, in that order.
    const order = recorded.map((entry) => `${entry.method} ${entry.path}`);
    expect(order.indexOf('POST /auth/guest')).toBeLessThan(order.indexOf('POST /profiles/resolve'));
    expect(order.indexOf(`PATCH /profiles/${PROFILE.id}`)).toBeLessThan(
      order.indexOf('POST /billing/checkout-session'),
    );
  });

  it('keeps what the visitor wrote when the suggestion arrives after them', async () => {
    let answerSuggestion: (response: Response) => void = () => undefined;
    stubApi();
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input, init) => {
      if (new URL(String(input)).pathname === '/profiles/suggestions')
        return new Promise<Response>((resolve) => {
          answerSuggestion = resolve;
        });
      return original!(input, init);
    });
    openDialog();
    await fillDetails();
    const offerings = await screen.findByLabelText(t.businessLabel, { exact: false });
    fireEvent.change(offerings, { target: { value: 'Dental clinic in Lviv' } });
    answerSuggestion(envelope({ offerings: 'Something the AI guessed' }));
    await waitFor(() => expect(screen.getByText(t.businessHint)).toBeInTheDocument());
    expect(offerings).toHaveValue('Dental clinic in Lviv');
  });

  it('never signs into an account that already has the email, and offers a sign-in link', async () => {
    const recorded = stubApi((path) =>
      path === '/auth/guest' ? errorEnvelope('EMAIL_TAKEN', 409) : null,
    );
    stubLinkRequest(recorded);
    const props = openDialog();
    await fillDetails();

    expect(await screen.findByText(t.emailTaken)).toBeInTheDocument();
    expect(recorded.some((entry) => entry.path === '/profiles/resolve')).toBe(false);
    expect(props.onAccount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: t.sendLink }));
    expect(await screen.findByText(t.linkSent)).toBeInTheDocument();
    expect(recorded.find((entry) => entry.path === '/auth/sign-in-link/request')?.body).toEqual({
      email: 'owner@shop.example.com',
    });

    const signIn = screen.getByRole('button', { name: t.signIn });
    act(() => {
      signIn.click();
      signIn.click();
    });
    expect(props.onSignIn).toHaveBeenCalledExactlyOnceWith('https://shop.example.com');
  });

  it('does not take payment for a site the crawler cannot read', async () => {
    const recorded = stubApi((path) =>
      path.endsWith('/reachability')
        ? envelope({ state: 'blocked', checkedAt: '2026-12-10T00:00:00.000Z', canPurchase: false })
        : null,
    );
    openDialog();
    await fillDetails();

    const pay = await screen.findByRole('button', { name: t.pay('$39') });
    await waitFor(() => expect(screen.getByRole('button', { name: t.checkAgain })).toBeVisible());
    expect(pay).toBeDisabled();
    expect(recorded.some((entry) => entry.path === '/billing/checkout-session')).toBe(false);
  });

  it('asks for the business line before paying when the site gave nothing to go on', async () => {
    const recorded = stubApi((path) =>
      path === '/profiles/suggestions' ? errorEnvelope('SITE_UNREACHABLE', 422) : null,
    );
    openDialog();
    await fillDetails();
    const pay = await screen.findByRole('button', { name: t.pay('$39') });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    expect(await screen.findByText(t.businessRequired)).toBeInTheDocument();
    expect(recorded.some((entry) => entry.path === '/billing/checkout-session')).toBe(false);
  });

  it('sends the visitor to registration when Basic cannot be bought here', async () => {
    const recorded = stubApi((path) =>
      path === '/billing/prices'
        ? envelope({ plans: [{ plan: 'Basic', priceUsd: 39, currency: 'USD', available: false }] })
        : null,
    );
    const props = openDialog();
    const register = await screen.findByRole('button', { name: t.createAccount });
    act(() => {
      register.click();
      register.click();
    });
    expect(props.onCreateAccount).toHaveBeenCalledTimes(1);
    expect(recorded.map((entry) => entry.path)).toEqual(['/billing/prices']);
  });

  it('checks the address and the email before anything is created', async () => {
    const recorded = stubApi();
    openDialog();
    await fillDetails('not a site', 'nope');
    expect(await screen.findByText(t.invalidSite)).toBeInTheDocument();
    expect(screen.getByText(t.invalidEmail)).toBeInTheDocument();
    expect(recorded.map((entry) => entry.path)).toEqual(['/billing/prices']);
  });
});

function stubLinkRequest(recorded: Recorded[]): void {
  const fetchMock = vi.mocked(fetch);
  const original = fetchMock.getMockImplementation();
  fetchMock.mockImplementation(async (input, init) => {
    if (new URL(String(input)).pathname === '/auth/sign-in-link/request') {
      recorded.push({
        method: 'POST',
        path: '/auth/sign-in-link/request',
        body: JSON.parse(String(init?.body)),
        headers: {},
      });
      return envelope({ status: 'accepted', message: 'ok' }, 202);
    }
    return original!(input, init);
  });
}

it.each([
  ['/', 'login'],
  ['/', 'register'],
  ['/geo-audit', 'login'],
  ['/geo-audit', 'register'],
] as const)('hands Basic on %s to %s and lets the visitor reopen Basic', async (path, mode) => {
  window.history.replaceState(null, '', path);
  const calls = stubApi((endpoint) => {
    if (endpoint === '/auth/me') return errorEnvelope('UNAUTHORIZED', 401);
    if (endpoint === '/auth/google/status') return envelope({ enabled: false });
    if (endpoint === '/auth/guest') return errorEnvelope('EMAIL_TAKEN', 409);
    if (endpoint === '/billing/prices' && mode === 'register') return envelope({ plans: [] });
    return null;
  });
  await act(async () => {
    render(<App />);
  });
  const opener = screen.getByRole('button', { name: /^Start with Basic/ });
  opener.focus();
  fireEvent.click(opener);
  if (mode === 'login') await fillDetails();
  const next = await screen.findByRole('button', {
    name: mode === 'login' ? t.signIn : t.createAccount,
  });
  fireEvent.click(next);
  expect(await screen.findByRole('dialog', { name: authCopy.en.headings[mode] })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: t.title })).toBeNull();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(window.location.pathname).toBe(path);
  expect(opener).toHaveFocus();
  fireEvent.click(opener);
  expect(await screen.findByRole('dialog', { name: t.title })).toBeVisible();
  expect(calls.filter((call) => call.path === '/billing/prices')).toHaveLength(2);
});

it('focuses the pricing heading if session discovery removes the free check button', async () => {
  window.history.replaceState(null, '', '/pricing');
  stubApi((path) => (path === '/auth/me' ? envelope(ACCOUNT) : null));
  render(<App />);
  const opener = screen.getByRole('button', { name: 'Email me a free check link' });
  opener.focus();
  fireEvent.click(opener);
  await screen.findByRole('link', { name: 'My sites' });
  expect(opener).not.toBeInTheDocument();
  screen.getByLabelText('Email').focus();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(window.location.pathname).toBe('/pricing');
  expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
});

it('keeps Basic navigation locked if GEO discovers an owner while Free is open', async () => {
  window.history.replaceState(null, '', '/geo-audit');
  const calls = stubApi((path) => {
    if (path === '/auth/me') return envelope(ACCOUNT);
    if (path === '/auth/free-check-link') return errorEnvelope('FREE_CHECK_DOMAIN_USED', 409);
    return null;
  });
  render(<App />);
  // Submit before the asynchronous session read settles.
  const hero = copy.en.home.hero;
  fireEvent.change(screen.getByLabelText(hero.formLabel), { target: { value: PROFILE.domain } });
  fireEvent.click(screen.getByRole('button', { name: hero.submit }));
  await screen.findByRole('link', { name: 'My sites' });
  const free = within(screen.getByRole('dialog', { name: 'Email me the free check' }));
  fireEvent.change(free.getByLabelText('Email'), { target: { value: ACCOUNT.email } });
  fireEvent.click(free.getByRole('button', { name: 'Email me the free check' }));
  fireEvent.click(await free.findByRole('button', { name: copy.en.pricing.chooseBasic }));

  expect(screen.queryByRole('dialog')).toBeNull();
  const card = screen.getByRole('button', { name: /^Start with Basic/ });
  expect(card).toBeDisabled();
  fireEvent.click(card);
  expect(assign).toHaveBeenCalledExactlyOnceWith('/scan?plan=Basic&lang=en');
  expect(calls.some((call) => call.path === '/billing/prices')).toBe(false);
});

describe('the Basic card on the home page', () => {
  function renderHome(signedIn: boolean) {
    const onChoosePlan = vi.fn();
    render(
      <HomeScreen
        signedIn={signedIn}
        onStartSite={vi.fn()}
        onChoosePlan={onChoosePlan}
        onOpenWorkspace={vi.fn()}
        language="en"
        onLanguageChange={vi.fn()}
        authOpen={false}
        authAction={null}
        authMode="register"
        authError={null}
        onAuthError={vi.fn()}
        onAuthed={vi.fn(async () => undefined)}
        onCloseAuth={vi.fn()}
        {...(signedIn ? {} : { onGuestAccount: vi.fn(), onSignInForPlan: vi.fn() })}
      />,
    );
    return onChoosePlan;
  }

  it('opens the Basic dialog for a visitor instead of registration', async () => {
    const calls = stubApi();
    const onChoosePlan = renderHome(false);
    const basic = screen.getByRole('button', { name: copy.en.pricing.chooseBasic });
    act(() => {
      basic.click();
      basic.click();
    });
    expect(await screen.findByRole('dialog', { name: t.title })).toBeInTheDocument();
    expect(calls.filter((call) => call.path === '/billing/prices')).toHaveLength(1);
    expect(onChoosePlan).not.toHaveBeenCalled();
  });

  // The account the dialog makes turns the page into the signed-in one, whose
  // props carry no visitor handlers; the dialog must not vanish mid-purchase.
  it('keeps the dialog open when the page turns signed-in under it', async () => {
    stubApi();
    const props = {
      onStartSite: vi.fn(),
      onChoosePlan: vi.fn(),
      onOpenWorkspace: vi.fn(),
      language: 'en' as const,
      onLanguageChange: vi.fn(),
      authOpen: false,
      authAction: null,
      authMode: 'register' as const,
      authError: null,
      onAuthError: vi.fn(),
      onAuthed: vi.fn(async () => undefined),
      onCloseAuth: vi.fn(),
    };
    const view = render(
      <HomeScreen {...props} signedIn={false} onGuestAccount={vi.fn()} onSignInForPlan={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: copy.en.pricing.chooseBasic }));
    await screen.findByRole('dialog', { name: t.title });
    view.rerender(<HomeScreen {...props} signedIn accountEmail={ACCOUNT.email} />);
    expect(screen.getByRole('dialog', { name: t.title })).toBeInTheDocument();
  });

  it('keeps Complete, and every card for a signed-in owner, on the old path', () => {
    stubApi();
    const visitorChoose = renderHome(false);
    fireEvent.click(screen.getByRole('button', { name: copy.en.pricing.chooseComplete }));
    expect(visitorChoose).toHaveBeenCalledWith('Complete');
    cleanup();
    const ownerChoose = renderHome(true);
    fireEvent.click(screen.getByRole('button', { name: copy.en.pricing.chooseBasic }));
    expect(ownerChoose).toHaveBeenCalledWith('Basic');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Basic from a signed-in Free report', () => {
  const eligible = {
    plan: 'Basic',
    scan: { plan: 'Free', profileId: PROFILE.id },
    account: ACCOUNT,
    profile: PROFILE,
    pendingCheckout: null,
  } as const;

  it('allows Basic for an eligible Free report', () => {
    expect(canOneTapBasic(eligible)).toBe(true);
  });

  it.each([
    ['Complete upgrade', { plan: 'Complete' }],
    ['paid report', { scan: { ...eligible.scan, plan: 'Basic' } }],
    ['missing account', { account: null }],
    ['internal account', { account: { ...ACCOUNT, internalFreeAccess: true } }],
    ['missing profile', { profile: undefined }],
    ['different profile', { profile: { ...PROFILE, id: 'other' } }],
    [
      'saved configuration',
      {
        profile: { ...PROFILE, scanConfig: profileScanConfigFromForm(DEFAULT_SCOPE_FORM, 'Free') },
      },
    ],
    [
      'pending checkout',
      {
        pendingCheckout: {
          accountId: ACCOUNT.accountId,
          reference: 'pending',
          checkoutUrl: null,
          restored: true,
        },
      },
    ],
  ] as const)('uses the scan form for %s', (_, change) => {
    expect(canOneTapBasic({ ...eligible, ...change })).toBe(false);
  });

  function openReport(fallback?: 'internal' | 'scanConfig' | 'pending' | 'missing profile') {
    const scan = {
      id: 'scan-free',
      profileId: PROFILE.id,
      plan: 'Free',
      domain: PROFILE.domain,
      status: 'Completed',
      createdAt: '2026-12-10T00:00:00Z',
      scope: { includeSubdomains: false },
      progress: { completedModules: 1, totalModules: 1 },
      modules: [],
    };
    if (fallback === 'pending')
      storePendingCheckout({
        accountId: ACCOUNT.accountId,
        reference: 'frcs_old',
        checkoutUrl: null,
        restored: true,
      });
    const recorded = stubApi((path, init) => {
      if (path === '/auth/me')
        return envelope({ ...ACCOUNT, internalFreeAccess: fallback === 'internal' });
      if (path === '/profiles')
        return envelope(
          fallback === 'missing profile'
            ? []
            : [
                {
                  ...PROFILE,
                  offerings: 'Handmade mugs',
                  scanConfig:
                    fallback === 'scanConfig'
                      ? profileScanConfigFromForm(DEFAULT_SCOPE_FORM, 'Free')
                      : null,
                },
              ],
        );
      if (path === '/scans/scan-free') return envelope(scan);
      if (path.endsWith('/dashboard'))
        return envelope({
          scan,
          overall: {
            score: 40,
            scoreMax: 40,
            verdict: 'normal',
            weightedCoverage: 1,
            moduleWeights: [],
          },
          modules: [],
          geoObservations: [],
        });
      if (path.endsWith('/issues/summary')) return envelope({ totalOpen: 0, groups: [] });
      if (path.endsWith('/issues') || path.endsWith('/scans')) return envelope([]);
      if (path === '/billing/checkout-config') return envelope({ available: true, plans: [] });
      if (path.startsWith('/billing/checkout-session/')) return envelope({
          reference: 'frcs_old',
          plan: 'Basic',
          status: 'pending',
          reasonCode: null,
          // The API holds the scan back until the signed webhook lands. A fixture
          // that leaves it undefined sends the poll to /scans/undefined.
          scanId: null,
          purchaseId: null,
          expiresAt: null,
        });
      return working(path, init) ?? envelope(null);
    });
    window.history.replaceState(null, '', '/scans/scan-free');
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    return recorded;
  }

  it('counts one upgrade and opens one Basic dialog per synchronous pair of clicks', async () => {
    const track = vi.spyOn(funnel, 'trackUpgradeClicked');
    const calls = openReport();
    const basic = await screen.findByRole('button', { name: 'Basic · $39 one-time' });
    act(() => {
      basic.click();
      basic.click();
    });
    expect(await screen.findByRole('dialog', { name: t.title })).toBeVisible();
    expect(track).toHaveBeenCalledExactlyOnceWith('Basic', 'free_score');
    expect(calls.filter((call) => call.path === '/billing/prices')).toHaveLength(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: t.title })).toBeNull();
    fireEvent.click(basic);
    expect(track).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('dialog', { name: t.title })).toBeVisible();
  });

  it('uses the saved site and chosen language, then closes and shows the pending checkout', async () => {
    const calls = openReport();
    fireEvent.click(await screen.findByRole('button', { name: 'Basic · $39 one-time' }));
    expect(await screen.findByLabelText(t.businessLabel, { exact: false })).toHaveValue(
      'Handmade mugs',
    );
    expect(screen.getByText(`shop.example.com · ${ACCOUNT.email}`)).toBeVisible();
    expect(screen.queryByLabelText(t.siteLabel)).toBeNull();
    expect(screen.queryByLabelText(t.emailLabel)).toBeNull();
    expect(screen.getByText(copy.en.newScan.actionPlanInfoEyebrow)).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: freeAiLanguageCopy.en.label }), {
      target: { value: 'uk' },
    });
    const pay = screen.getByRole('button', { name: t.pay('$39') });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    expect(await screen.findByText(copy.en.checkout.redirectOpening)).toBeVisible();
    expect(screen.queryByRole('dialog', { name: t.title })).toBeNull();
    expect(calls.filter((call) => call.path.endsWith('/reachability'))).toHaveLength(1);
    expect(calls.map((call) => call.path)).not.toContain('/profiles/suggestions');
    expect(calls.map((call) => call.path)).not.toContain('/auth/guest');
    expect(calls.find((call) => call.path === '/billing/checkout-session')?.body).toMatchObject({
      siteProfileId: PROFILE.id,
      plan: 'Basic',
      aiLanguage: 'uk',
      expectedProfileConfigVersion: 1,
    });
  });

  it.each(['internal', 'scanConfig', 'pending', 'missing profile'] as const)(
    'takes the ordinary scan route for %s',
    async (fallback) => {
      const calls = openReport(fallback);
      fireEvent.click(await screen.findByRole('button', { name: 'Basic · $39 one-time' }));
      await waitFor(() => expect(window.location.pathname).toBe('/scan'));
      expect(screen.queryByRole('dialog', { name: t.title })).toBeNull();
      expect(calls.some((call) => call.path.endsWith('/reachability'))).toBe(false);
    },
  );

  it('suggests a business line once when the saved offerings are blank', async () => {
    const calls = stubApi();
    render(
      <StrictMode>
        <ExpressBasicDialog
          language="en"
          onClose={vi.fn()}
          onOpenScanForm={vi.fn()}
          known={{
            account: ACCOUNT,
            profile: { ...PROFILE, offerings: ' ' },
            onCheckoutStarted: vi.fn(),
          }}
        />
      </StrictMode>,
    );
    const field = await screen.findByLabelText(t.businessLabel, { exact: false });
    await waitFor(() => expect(field).toHaveValue('Handmade ceramic mugs for cafes'));
    expect(calls.filter((call) => call.path === '/profiles/suggestions')).toHaveLength(1);
  });

  it('keeps the dialog open during payment and renews the retry key after a language change', async () => {
    const calls = stubApi((path) =>
      path === '/billing/checkout-session' ? errorEnvelope('UNAVAILABLE', 503) : null,
    );
    const close = vi.fn();
    render(
      <ExpressBasicDialog
        language="en"
        onClose={close}
        onOpenScanForm={vi.fn()}
        known={{
          account: ACCOUNT,
          profile: { ...PROFILE, offerings: 'Handmade mugs' },
          onCheckoutStarted: vi.fn(),
        }}
      />,
    );
    const pay = await screen.findByRole('button', { name: t.pay('$39') });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    fireEvent.click(screen.getByRole('button', { name: t.close }));
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(close).not.toHaveBeenCalled();
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.change(screen.getByRole('combobox', { name: freeAiLanguageCopy.en.label }), {
      target: { value: 'uk' },
    });
    fireEvent.click(pay);
    await waitFor(() => expect(pay).toBeEnabled());
    const keys = calls
      .filter((entry) => entry.path === '/billing/checkout-session')
      .map((entry) => entry.headers['Idempotency-Key']);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('renews the retry key after the business line changes on a known site', async () => {
    const calls = stubApi((path) =>
      path === '/billing/checkout-session' ? errorEnvelope('UNAVAILABLE', 503) : null,
    );
    render(
      <ExpressBasicDialog
        language="en"
        onClose={vi.fn()}
        onOpenScanForm={vi.fn()}
        known={{
          account: ACCOUNT,
          profile: { ...PROFILE, offerings: 'Handmade mugs' },
          onCheckoutStarted: vi.fn(),
        }}
      />,
    );
    const pay = await screen.findByRole('button', { name: t.pay('$39') });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Handmade mugs and plates' },
    });
    fireEvent.click(pay);
    await waitFor(() => expect(pay).toBeEnabled());
    const keys = calls
      .filter((entry) => entry.path === '/billing/checkout-session')
      .map((entry) => entry.headers['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('offers retry and the scan form when the known site cannot be read', async () => {
    stubApi((path) =>
      path.endsWith('/reachability')
        ? envelope({ state: 'blocked', checkedAt: new Date().toISOString(), canPurchase: false })
        : null,
    );
    const open = vi.fn();
    render(
      <ExpressBasicDialog
        language="en"
        onClose={vi.fn()}
        onOpenScanForm={open}
        known={{ account: ACCOUNT, profile: PROFILE, onCheckoutStarted: vi.fn() }}
      />,
    );
    expect(await screen.findByRole('button', { name: t.checkAgain })).toBeVisible();
    expect(screen.getByRole('button', { name: t.pay('$39') })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: t.openScanForm }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('offers the scan form when the known site cannot buy Basic here', async () => {
    stubApi((path) => (path === '/billing/prices' ? envelope({ plans: [] }) : null));
    const open = vi.fn();
    render(
      <ExpressBasicDialog
        language="en"
        onClose={vi.fn()}
        onOpenScanForm={open}
        known={{ account: ACCOUNT, profile: PROFILE, onCheckoutStarted: vi.fn() }}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: t.openScanForm }));
    expect(open).toHaveBeenCalledOnce();
  });
});

it('uses the live Basic offer and omits the catalog conversion when it differs', async () => {
  stubApi((path) => path === '/billing/prices'
    ? envelope({ plans: [{ plan: 'Basic', priceUsd: 41, currency: 'USD', available: true }] })
    : null);
  render(
    <ExpressBasicDialog
      language="uk"
      onClose={vi.fn()}
      onSignIn={vi.fn()}
      onAccount={vi.fn()}
      onCreateAccount={vi.fn()}
    />,
  );
  expect(await screen.findByText(expressBasicCopy.uk.lead('$41'))).toBeVisible();
  expect(screen.getByRole('dialog')).not.toHaveTextContent(/грн|\$39/);
});
