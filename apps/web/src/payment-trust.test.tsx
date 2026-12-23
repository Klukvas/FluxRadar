import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PaymentTrust } from './PaymentTrust';
import { approximateUah, UAH_REFERENCE } from './payment-trust';
import { PricingCards, PricingNotes } from './Pricing';
import { BASIC_PRICE } from './tariff-prices';

afterEach(cleanup);

it('rounds the dated display rate to the nearest ten hryvnias', () => {
  expect(UAH_REFERENCE).toMatchObject({ date: '2026-12-23', perUsd: 45.1318 });
  expect(UAH_REFERENCE.source).toContain('bank.gov.ua');
  expect(approximateUah('uk', 'Basic')).toBe('орієнтовно ≈1\u00a0760 грн');
  expect(approximateUah('ru', 'Complete')).toBe('ориентировочно ≈3\u00a0930 грн');
  expect(approximateUah('en', 'Basic')).toBeNull();
});

it.each(['en', 'uk', 'ru'] as const)('separates USD and estimates and qualifies payment methods in %s', (language) => {
  const { container } = render(
    <>
      <PricingCards language={language} onChoose={vi.fn()} />
      <PricingNotes language={language} />
    </>,
  );
  expect([...container.querySelectorAll('.home__price')].map((node) => node.textContent)).toEqual([
    '$39 USD', '$87 USD',
  ]);
  const estimates = {
    en: [],
    uk: ['орієнтовно ≈1\u00a0760 грн', 'орієнтовно ≈3\u00a0930 грн'],
    ru: ['ориентировочно ≈1\u00a0760 грн', 'ориентировочно ≈3\u00a0930 грн'],
  };
  expect([...container.querySelectorAll('.price-estimate')].map((node) => node.textContent)).toEqual(estimates[language]);
  const trust = screen.getByText(/Creem/);
  expect(trust).toHaveTextContent(/Apple Pay.*Google Pay.*(where available|за наявності|при наличии)/);
  expect(trust).not.toHaveTextContent(/Visa|Mastercard|guarantee|гарант|україн|украин/i);
  expect(trust).toHaveTextContent(/usually|зазвичай|обычно/);
});

it('hides the checkout conversion for a different live price', () => {
  const view = render(<PaymentTrust language="uk" basicPrice={BASIC_PRICE} />);
  expect(screen.getByText('орієнтовно ≈1 760 грн')).toBeVisible();
  view.rerender(<PaymentTrust language="uk" basicPrice="$41" />);
  expect(screen.queryByText(/грн/)).toBeNull();
});
