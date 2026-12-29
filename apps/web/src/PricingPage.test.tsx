import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { GeoAuditPage } from './GeoAuditPage';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { App } from './App';
import { freeCheckLinkCopy } from './free-check-link';
import { copy } from './i18n';
import { PricingPage } from './PricingPage';
import { resetPublicPrices } from './public-prices';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetPublicPrices();
  window.history.replaceState(null, '', '/');
});

it('keeps the guest Basic dialog open when the session becomes signed in', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 503 })),
  );
  const props = {
    language: 'en' as const,
    signedIn: false,
    onLanguageChange: vi.fn(),
    planActions: { onChoosePlan: vi.fn(), onGuestAccount: vi.fn() },
  };
  const page = render(<PricingPage {...props} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: copy.en.pricing.chooseBasic }));
  const dialog = screen.getByRole('dialog');
  page.rerender(<PricingPage {...props} signedIn planActions={{ onChoosePlan: vi.fn() }} />);
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(props.planActions.onChoosePlan).not.toHaveBeenCalled();
});

it('keeps localized pricing under registration and dismisses it on Back', async () => {
  window.history.replaceState(null, '', '/uk/pricing');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            success: false,
            error: { code: 'UNAUTHORIZED', message: 'Session required' },
          }),
          { status: 401 },
        ),
    ),
  );
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: copy.uk.pricing.chooseComplete }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  expect(window.location.pathname).toBe('/uk');
  window.history.back();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByRole('heading', { name: 'Ціни на аудит сайту' })).toBeInTheDocument();
  expect(window.location.pathname).toBe('/uk/pricing');
});

it.each([
  ['/pricing', freeCheckLinkCopy.en.pricing, 'en'],
  ['/uk/pricing', freeCheckLinkCopy.uk.pricing, 'uk'],
  ['/ru/pricing', freeCheckLinkCopy.ru.pricing, 'ru'],
  ['/geo-audit', 'Check my site for free', 'en'],
  ['/example-report', 'Check my site for free', 'en'],
] as const)('restores %s and focus after double activation and Escape', async (path, name, lang) => {
  window.history.replaceState(null, '', path);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
  render(<App />);
  const opener = screen.getByRole('button', { name });
  opener.focus();
  act(() => {
    opener.click();
    opener.click();
  });
  (await screen.findByLabelText('Email')).focus();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  // Closing pops the dialog's history entry, and Back is asynchronous.
  await waitFor(() => expect(window.location.pathname).toBe(path));
  expect(opener).toHaveFocus();
  fireEvent.click(opener);
  expect(screen.getByRole('dialog', { name: freeCheckLinkCopy[lang].send })).toBeVisible();
});

it.each([PricingPage, GeoAuditPage])(
  'hydrates the public plan buttons before the session is known',
  (Page) => {
    // The pricing page also asks for the prices, to know whether monitoring is sold.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ success: true, data: null, error: null })),
    );
    const component = (
      <Page
        language="ru"
        signedIn={false}
        onLanguageChange={vi.fn()}
        planActions={{ onChoosePlan: vi.fn(), onGuestAccount: vi.fn() }}
      />
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(component);
    document.body.append(container);
    const onRecoverableError = vi.fn();
    render(component, { container, hydrate: true, onRecoverableError });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  },
);

it.each(['/pricing', '/geo-audit', '/example-report', '/about'])(
  'hydrates %s with guest links until a delayed owner session resolves',
  async (path) => {
    window.history.replaceState(null, '', path);
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>((done) => { resolve = done; });
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) =>
      new URL(String(input)).pathname === '/auth/me'
        ? pending
        : Promise.resolve(new Response(JSON.stringify({ success: true, data: null }))),
    ));
    const container = document.createElement('div');
    container.innerHTML = renderToString(<App />);
    document.body.append(container);
    const heading = container.querySelector('h1');
    const onRecoverableError = vi.fn();
    render(<App />, { container, hydrate: true, onRecoverableError });
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?lang=en');
    expect(container.querySelector('.menubar')).not.toHaveTextContent('My sites');
    await act(async () => {
      resolve(new Response(JSON.stringify({
        success: true, data: { accountId: 'owner', email: 'owner@example.test' }, error: null,
      })));
    });
    expect(await screen.findByRole('link', { name: 'My sites' })).toHaveAttribute('href', '/profiles?lang=en');
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    expect(container.querySelector('h1')).toBe(heading);
    expect(onRecoverableError).not.toHaveBeenCalled();
  },
);

it('clears the previous normalized site on Back followed by a fresh free check', async () => {
  window.history.replaceState(null, '', '/geo-audit');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    success: false, error: { code: 'UNAUTHORIZED', message: 'Session required' },
  }), { status: 401 })));
  render(<App />);
  const hero = copy.en.home.hero;
  fireEvent.change(screen.getByLabelText(hero.formLabel), { target: { value: 'shop.example.com/path' } });
  fireEvent.click(screen.getByRole('button', { name: hero.submit }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('https://shop.example.com');
  window.history.back();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await screen.findByRole('heading', { name: 'Who do ChatGPT and Claude recommend in your market?' });
  const field = screen.getByLabelText(hero.formLabel);
  expect(window.location.pathname).toBe('/geo-audit');
  fireEvent.change(field, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: hero.submit }));
  expect(await screen.findByLabelText('Website address')).toHaveValue('');
});

const SAMPLE_PATH = '../api/src/billing-http/fixtures/prices-monitoring.sample.json';

it.each([
  ['on', true],
  ['off', false],
])('adds the monitoring block after the prices resolve when monitoring is %s', async (_, isOn) => {
  const sample = JSON.parse(readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8')) as object;
  const data = isOn ? sample : { ...sample, monitoringEnabled: false, subscriptions: null };
  const fetchMock = vi.fn(async () => Response.json({ success: true, data, error: null }));
  vi.stubGlobal('fetch', fetchMock);
  render(
    <PricingPage
      language="en"
      signedIn={false}
      onLanguageChange={vi.fn()}
      planActions={{ onChoosePlan: vi.fn() }}
    />,
  );
  const name = 'AI visibility monitoring';
  expect(screen.queryByRole('heading', { name })).toBeNull();
  await act(() => new Promise((done) => setTimeout(done, 0)));
  expect(screen.queryByRole('heading', { name }) !== null).toBe(isOn);
  expect(screen.getByRole('button', { name: copy.en.pricing.chooseBasic })).toBeInTheDocument();
});
