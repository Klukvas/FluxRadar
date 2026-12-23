import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest, ApiRequestError } from './api';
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
  vi.resetAllMocks();
  vi.useRealTimers();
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
  const opener = screen.getByRole('button', { name: 'Email me a free check link' });
  act(() => {
    opener.click();
    opener.click();
  });
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith(null);
  page.unmount();
  render(
    <FreeCheckLinkForm
      site={null}
      language="en"
      error={null}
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
  expect(vi.mocked(plausibleGoal).mock.calls).toEqual([['free_check_requested']]);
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
  expect(vi.mocked(plausibleGoal).mock.calls).toEqual([
    ['free_check_requested'],
    ['free_check_link_sent'],
  ]);
  expect(screen.getByRole('button', { name: /Resend link/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'first@example.com' } });
  const form = screen.getByLabelText('Email').closest('form')!;
  expect(within(form).getByRole('button', { name: 'Email me the free check' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'second@example.com' } });
  const send = within(form).getByRole('button', { name: 'Email me the free check' });
  expect(send).toBeEnabled();
  vi.mocked(apiRequest).mockResolvedValueOnce({ status: 'accepted' });
  fireEvent.click(send);
  await screen.findByRole('heading', { name: 'Check your inbox' });
  expect(vi.mocked(plausibleGoal).mock.calls).toEqual([
    ['free_check_requested'],
    ['free_check_link_sent'],
    ['free_check_link_sent'],
  ]);
});

it('sends one email and records one delivery for two synchronous submissions', async () => {
  vi.mocked(apiRequest).mockResolvedValue({ status: 'accepted' });
  render(
    <FreeCheckLinkForm
      site="https://shop.example.com"
      language="en"
      error={null}
      onBasic={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  const email = screen.getByLabelText('Email');
  fireEvent.change(email, { target: { value: 'owner@example.com' } });
  const form = email.closest('form')!;
  await act(async () => {
    form.requestSubmit();
    form.requestSubmit();
  });
  expect(apiRequest).toHaveBeenCalledTimes(1);
  expect(vi.mocked(plausibleGoal).mock.calls).toEqual([['free_check_link_sent']]);
});

it.each([null, 'https://shop.example.com'])(
  'keeps one site request across retry and resend (prefilled site %s)',
  async (site) => {
    vi.useFakeTimers();
    vi.mocked(apiRequest)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ status: 'accepted' });
    render(
      <FreeCheckLinkForm
        site={site}
        language="en"
        error={null}
        onBasic={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const requested = site === null ? [['free_check_requested']] : [];
    if (site === null) {
      fireEvent.change(screen.getByLabelText('Website address'), {
        target: { value: 'Shop.Example.com/pricing' },
      });
    }
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner@example.com' } });
    const send = screen.getByRole('button', { name: 'Email me the free check' });
    await act(async () => {
      fireEvent.click(send);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not request the link');
    expect(vi.mocked(plausibleGoal).mock.calls).toEqual(requested);
    if (site === null) {
      fireEvent.change(screen.getByLabelText('Website address'), {
        target: { value: 'https://shop.example.com' },
      });
    }
    await act(async () => {
      fireEvent.click(send);
    });
    expect(vi.mocked(plausibleGoal).mock.calls).toEqual([...requested, ['free_check_link_sent']]);
    const resend = screen.getByRole('button', { name: /Resend link/ });
    expect(resend).toBeDisabled();
    for (let second = 0; second < 60; second++) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }
    expect(resend).toBeEnabled();
    await act(async () => {
      fireEvent.click(resend);
    });
    expect(apiRequest).toHaveBeenCalledTimes(3);
    expect(vi.mocked(plausibleGoal).mock.calls).toEqual([
      ...requested,
      ['free_check_link_sent'],
      ['free_check_link_sent'],
    ]);
    for (const [, init] of vi.mocked(apiRequest).mock.calls) {
      expect(JSON.parse(String(init?.body))).toEqual({
        email: 'owner@example.com',
        site: 'https://shop.example.com',
        language: 'en',
      });
    }
  },
);

it('ignores invalid input and counts a different site after a failed attempt', async () => {
  vi.mocked(apiRequest)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ status: 'accepted' });
  render(
    <FreeCheckLinkForm
      site={null}
      language="en"
      error={null}
      onBasic={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  const site = screen.getByLabelText('Website address');
  const email = screen.getByLabelText('Email');
  const send = screen.getByRole('button', { name: 'Email me the free check' });
  fireEvent.change(site, { target: { value: 'first.example.com' } });
  fireEvent.change(email, { target: { value: 'invalid' } });
  fireEvent.click(send);
  expect(apiRequest).not.toHaveBeenCalled();
  expect(plausibleGoal).not.toHaveBeenCalled();

  fireEvent.change(email, { target: { value: 'owner@example.com' } });
  fireEvent.click(send);
  await screen.findByText(/Could not request the link/);
  fireEvent.change(site, { target: { value: 'second.example.com' } });
  fireEvent.click(send);
  await screen.findByRole('heading', { name: 'Check your inbox' });
  expect(apiRequest).toHaveBeenCalledTimes(2);
  expect(vi.mocked(plausibleGoal).mock.calls).toEqual([
    ['free_check_requested'],
    ['free_check_requested'],
    ['free_check_link_sent'],
  ]);
});

it('explains the paid limit and offers Basic when the site already used Free', async () => {
  const onBasic = vi.fn();
  vi.mocked(apiRequest).mockRejectedValueOnce(
    new ApiRequestError('used', { status: 409, code: 'FREE_CHECK_DOMAIN_USED' }),
  );
  render(
    <FreeCheckLinkForm
      site="https://shop.example.com"
      language="en"
      error={null}
      onBasic={onBasic}
      onClose={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'buyer@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Email me the free check' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('up to 5,000 public pages');
  expect(alert).toHaveTextContent('No separate registration or password required');
  expect(plausibleGoal).not.toHaveBeenCalled();
  const basic = screen.getByRole('button', { name: /Basic/ });
  act(() => {
    basic.click();
    basic.click();
  });
  expect(onBasic).toHaveBeenCalledTimes(1);
  expect(vi.mocked(plausibleGoal).mock.calls).toEqual([['upgrade_clicked']]);
});
