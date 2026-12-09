// Basic bought from the pricing cards by a visitor with no account: the dialog
// makes a guest account, saves the site, asks the business line and hands the
// tab to Creem with the same checkout request the scan form sends.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { expressBasicCopy } from './express-basic-copy';
import { ExpressBasicDialog } from './ExpressBasicDialog';
import { HomeScreen } from './HomeScreen';
import { copy } from './i18n';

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

function openDialog(overrides: Partial<Parameters<typeof ExpressBasicDialog>[0]> = {}) {
  const props = {
    language: 'en' as const,
    onClose: vi.fn(),
    onAccount: vi.fn(),
    onSignIn: vi.fn(),
    onCreateAccount: vi.fn(),
    ...overrides,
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
  window.localStorage.clear();
});

describe('the Basic dialog for a visitor with no account', () => {
  it('makes a guest account, saves the site, prefills the business line and opens Creem', async () => {
    const recorded = stubApi();
    const props = openDialog();
    expect(await screen.findByText(t.lead('$39'))).toBeInTheDocument();

    await fillDetails();
    const offerings = await screen.findByLabelText(t.businessLabel, { exact: false });
    await waitFor(() => expect(offerings).toHaveValue('Handmade ceramic mugs for cafes'));
    expect(props.onAccount).toHaveBeenCalledWith(ACCOUNT);

    const pay = screen.getByRole('button', { name: t.pay('$39') });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    await waitFor(() => expect(assign).toHaveBeenCalledWith(SESSION.checkoutUrl));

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

    fireEvent.click(screen.getByRole('button', { name: t.signIn }));
    expect(props.onSignIn).toHaveBeenCalledWith('https://shop.example.com');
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
    fireEvent.click(await screen.findByRole('button', { name: t.createAccount }));
    expect(props.onCreateAccount).toHaveBeenCalled();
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

describe('the Basic card on the home page', () => {
  function renderHome(signedIn: boolean) {
    const onChoosePlan = vi.fn();
    render(
      <HomeScreen
        signedIn={signedIn}
        onStart={vi.fn()}
        onStartSite={vi.fn()}
        onChoosePlan={onChoosePlan}
        onLogin={vi.fn()}
        onRegister={vi.fn()}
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
    stubApi();
    const onChoosePlan = renderHome(false);
    fireEvent.click(screen.getByRole('button', { name: copy.en.pricing.chooseBasic }));
    expect(await screen.findByRole('dialog', { name: t.title })).toBeInTheDocument();
    expect(onChoosePlan).not.toHaveBeenCalled();
  });

  // The account the dialog makes turns the page into the signed-in one, whose
  // props carry no visitor handlers; the dialog must not vanish mid-purchase.
  it('keeps the dialog open when the page turns signed-in under it', async () => {
    stubApi();
    const props = {
      onStart: vi.fn(),
      onStartSite: vi.fn(),
      onChoosePlan: vi.fn(),
      onLogin: vi.fn(),
      onRegister: vi.fn(),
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
