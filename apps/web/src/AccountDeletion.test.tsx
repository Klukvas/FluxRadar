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

async function deleteWith(language: Language, response: Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response),
  );
  const onError = vi.fn();
  const onDeleted = vi.fn();
  render(
    <DeletionPanel account={account} language={language} onDeleted={onDeleted} onError={onError} />,
  );
  const t = accountCopy[language].deletion;
  fireEvent.change(screen.getByLabelText(t.confirmLabel(account.email)), {
    target: { value: account.email },
  });
  fireEvent.click(screen.getByRole('button', { name: t.submit }));
  await waitFor(() => expect(onError.mock.calls.length + onDeleted.mock.calls.length).toBe(1));
  return { onError, onDeleted };
}

it.each(['en', 'uk', 'ru'] as const)(
  'explains in %s that the subscription must be cancelled first',
  async (language) => {
    const { onError, onDeleted } = await deleteWith(
      language,
      refusal(409, 'ACCOUNT_HAS_ACTIVE_SUBSCRIPTION'),
    );
    expect(onError).toHaveBeenCalledWith(accountCopy[language].deletion.hasSubscription);
    expect(onDeleted).not.toHaveBeenCalled();
  },
);

it.each(['en', 'uk', 'ru'] as const)(
  'explains in %s that an unfinished checkout must be finished or expire first',
  async (language) => {
    const { onError, onDeleted } = await deleteWith(
      language,
      refusal(409, 'ACCOUNT_HAS_OPEN_CHECKOUT'),
    );
    expect(onError).toHaveBeenCalledWith(accountCopy[language].deletion.hasOpenCheckout);
    expect(accountCopy[language].deletion.hasOpenCheckout.length).toBeGreaterThan(20);
    expect(onDeleted).not.toHaveBeenCalled();
  },
);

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
