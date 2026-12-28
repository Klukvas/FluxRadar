import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { unsubscribeCopy } from './alerts-copy';
import { UnsubscribeScreen } from './UnsubscribeScreen';

const en = unsubscribeCopy.en;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function openAt(search: string): void {
  window.history.replaceState(null, '', `/unsubscribe${search}`);
}

describe('a bare /unsubscribe, as after a reload once the token has left the address', () => {
  it('says there is nothing to unsubscribe, not that a link is not valid', () => {
    openAt('');
    render(<UnsubscribeScreen language="en" />);
    expect(screen.getByRole('heading', { name: en.bareTitle })).toBeTruthy();
    expect(screen.queryByText(en.invalidTitle)).toBeNull();
    expect(screen.getByRole('link', { name: en.settingsLink })).toBeTruthy();
  });

  it('does not say "you are done" for an address that has a kind but lost its token', () => {
    openAt('?kind=digest');
    render(<UnsubscribeScreen language="en" />);
    expect(screen.getByRole('heading', { name: en.incompleteTitle })).toBeTruthy();
    expect(screen.queryByText(en.bareTitle)).toBeNull();
    expect(screen.getByText(en.incompleteBody)).toBeTruthy();
    expect(screen.queryByText(en.bareBody)).toBeNull();
    expect(en.incompleteBody).not.toMatch(/you are done/i);
    expect(screen.getByRole('link', { name: en.settingsLink })).toBeTruthy();
  });

  it('keeps "you are done" for the address with nothing in it, in every language', () => {
    openAt('');
    render(<UnsubscribeScreen language="en" />);
    expect(screen.getByText(en.bareBody)).toBeTruthy();
    for (const language of ['uk', 'ru'] as const) {
      expect(unsubscribeCopy[language].incompleteBody).not.toBe(unsubscribeCopy[language].bareBody);
      expect(unsubscribeCopy[language].incompleteBody).not.toMatch(/усе готово|всё готово/);
    }
  });

  it('still calls a link with a broken token not valid', () => {
    openAt('?token=abc&kind=digest');
    render(<UnsubscribeScreen language="en" />);
    expect(screen.getByRole('heading', { name: en.invalidTitle })).toBeTruthy();
    expect(screen.queryByText(en.bareTitle)).toBeNull();
  });

  it('has the softer line in every language', () => {
    for (const language of ['uk', 'ru'] as const) {
      expect(unsubscribeCopy[language].bareTitle).not.toBe('');
      expect(unsubscribeCopy[language].bareTitle).not.toBe(unsubscribeCopy[language].invalidTitle);
      expect(unsubscribeCopy[language].incompleteTitle).not.toBe(
        unsubscribeCopy[language].bareTitle,
      );
    }
  });
});
