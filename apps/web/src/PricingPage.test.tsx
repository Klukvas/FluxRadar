import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { GeoAuditPage } from './GeoAuditPage';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { copy } from './i18n';
import { PricingPage } from './PricingPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

it('opens registration on the localized home and restores pricing on Back', async () => {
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
  expect(await screen.findByRole('heading', { name: 'Ціни на аудит сайту' })).toBeInTheDocument();
  expect(window.location.pathname).toBe('/uk/pricing');
});

it.each([PricingPage, GeoAuditPage])(
  'hydrates the public plan buttons before the session is known',
  (Page) => {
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
