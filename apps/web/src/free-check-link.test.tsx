import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from './api';
import { FreeCheckLinkForm } from './FreeCheckLinkForm';
import { plausibleGoal } from './plausible';
import { PricingPage } from './PricingPage';

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  apiRequest: vi.fn(),
}));
vi.mock('./plausible', async (original) => ({
  ...(await original<typeof import('./plausible')>()),
  plausibleGoal: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('collects a site from pricing, confirms the address and lets the visitor change it', async () => {
  const open = vi.fn();
  const page = render(
    <PricingPage
      language="en"
      signedIn={false}
      onLanguageChange={vi.fn()}
      planActions={{ onChoosePlan: vi.fn(), onStartSite: open }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Email me a free check link' }));
  expect(open).toHaveBeenCalledWith(null);
  page.unmount();
  render(
    <FreeCheckLinkForm
      site={null}
      language="en"
      error={null}
      onRegister={vi.fn()}
      onBasic={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText('Website address'), {
    target: { value: 'Shop.Example.com/pricing' },
  });
  let accept!: () => void;
  vi.mocked(apiRequest).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        accept = () => resolve({ status: 'accepted' });
      }),
  );
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'first@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Email me the free check' }));
  expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'edited@example.com' } });
  accept();
  expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent('We sent a link to first@example.com.');
  expect(apiRequest).toHaveBeenCalledWith('/auth/free-check-link', {
    method: 'POST',
    body: JSON.stringify({
      email: 'first@example.com',
      site: 'https://shop.example.com',
      language: 'en',
    }),
  });
  expect(plausibleGoal).toHaveBeenCalledWith('free_check_link_sent');
  expect(screen.getByRole('button', { name: /Resend link/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'first@example.com' } });
  const form = screen.getByLabelText('Email').closest('form')!;
  expect(within(form).getByRole('button', { name: 'Email me the free check' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'second@example.com' } });
  expect(within(form).getByRole('button', { name: 'Email me the free check' })).toBeEnabled();
});
