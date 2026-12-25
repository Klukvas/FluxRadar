import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { DeletionPanel } from './AccountScreen';
import { accountCopy } from './account-copy';
import type { Account } from './api';
import type { Language } from './i18n';

// A live monitoring subscription blocks the deletion on the server. The screen
// says why, in the page language, instead of a bare server sentence.

const account = { accountId: 'a1', email: 'owner@example.com' } as Account;

function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function deleteWith(language: Language, response: Response, onOpenSubscription?: () => void) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response),
  );
  const onError = vi.fn();
  const onDeleted = vi.fn();
  render(
    <DeletionPanel
      account={account}
      language={language}
      onDeleted={onDeleted}
      onError={onError}
      onOpenSubscription={onOpenSubscription}
    />,
  );
  const t = accountCopy[language].deletion;
  fireEvent.change(screen.getByLabelText(t.confirmLabel(account.email)), {
    target: { value: account.email },
  });
  fireEvent.click(screen.getByRole('button', { name: t.submit }));
  await waitFor(() =>
    expect(
      onError.mock.calls.length +
        onDeleted.mock.calls.length +
        screen.queryAllByRole('alert').length,
    ).toBeGreaterThan(0),
  );
  return { onError, onDeleted };
}

it.each(['en', 'uk', 'ru'] as const)(
  'explains in %s, beside the button, that the subscription must be cancelled first',
  async (language) => {
    const { onError, onDeleted } = await deleteWith(
      language,
      refusal(409, 'ACCOUNT_HAS_ACTIVE_SUBSCRIPTION'),
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(accountCopy[language].deletion.hasSubscription);
    // Not a floating message: it stays in the panel, and focus moves to it.
    expect(onError).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(alert);
  },
);

it.each(['en', 'uk', 'ru'] as const)(
  'explains in %s that an unfinished checkout must be finished or expire first',
  async (language) => {
    const { onError, onDeleted } = await deleteWith(
      language,
      refusal(409, 'ACCOUNT_HAS_OPEN_CHECKOUT'),
    );
    expect(screen.getByRole('alert').textContent).toContain(
      accountCopy[language].deletion.hasOpenCheckout,
    );
    expect(accountCopy[language].deletion.hasOpenCheckout.length).toBeGreaterThan(20);
    expect(onError).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  },
);

it('links the refusal to the subscription screen, and focus returns to the delete button when it is closed', async () => {
  const openSubscription = vi.fn();
  await deleteWith('en', refusal(409, 'ACCOUNT_HAS_ACTIVE_SUBSCRIPTION'), openSubscription);
  const t = accountCopy.en.deletion;
  const link = screen.getByRole('link', { name: t.openSubscription });
  expect(link.getAttribute('href')).toBe('/monitoring/subscription');
  fireEvent.click(link);
  expect(openSubscription).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: t.submit }));
});

it('offers no link where there is no subscription screen', async () => {
  await deleteWith('en', refusal(409, 'ACCOUNT_HAS_ACTIVE_SUBSCRIPTION'));
  expect(screen.queryByRole('link')).toBeNull();
});

it('keeps the generic path for any other refusal', async () => {
  const { onError } = await deleteWith('en', refusal(500, 'INTERNAL'));
  expect(onError).toHaveBeenCalledWith('server text');
});

it.each(['en', 'uk', 'ru'] as const)(
  'warns in %s that deleting ends a subscription at once, only where monitoring is offered',
  (language) => {
    const t = accountCopy[language].deletion;
    const { rerender } = render(
      <DeletionPanel account={account} language={language} onDeleted={vi.fn()} onError={vi.fn()} />,
    );
    expect(screen.queryByText(t.subscriptionNotice)).toBeNull();
    rerender(
      <DeletionPanel
        account={account}
        language={language}
        onDeleted={vi.fn()}
        onError={vi.fn()}
        showSubscriptionNotice
      />,
    );
    expect(screen.getByText(t.subscriptionNotice)).toBeTruthy();
  },
);
