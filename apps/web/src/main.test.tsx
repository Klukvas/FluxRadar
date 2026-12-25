// The entry file starts the trackers before the first render, except on the unsubscribe page:
// its address carries a token, and a tracker's script request would send that address as its
// Referer. Each test imports a fresh copy of main.tsx at an address and reads what ran, in order.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const events = vi.hoisted(() => [] as string[]);

vi.mock('./analytics', () => ({ startAnalytics: () => events.push('analytics') }));
vi.mock('./plausible', () => ({ startPlausible: () => events.push('plausible') }));
vi.mock('./chatgpt-ad-click', () => ({
  startChatGptAdClickCapture: () => events.push('ad-click'),
}));
vi.mock('./error-monitoring', () => ({
  startErrorMonitoring: () => events.push('errors'),
  rootErrorHandlers: () => ({}),
}));
vi.mock('./App', () => ({
  App: () => {
    const meta = document.querySelector('meta[name="referrer"]');
    events.push(`render:referrer=${meta?.getAttribute('content') ?? 'none'}`);
    return null;
  },
}));

const TOKEN = 'k'.repeat(43);

async function openAt(address: string): Promise<void> {
  window.history.replaceState(null, '', address);
  vi.resetModules();
  await import('./main');
  await vi.waitFor(() => expect(events.some((entry) => entry.startsWith('render:'))).toBe(true));
}

beforeEach(() => {
  events.length = 0;
  document.body.innerHTML = '<div id="root"></div>';
  document.head.querySelectorAll('meta[name="referrer"]').forEach((meta) => meta.remove());
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe.each(['/unsubscribe', '/unsubscribe/'])('the entry at %s', (path) => {
  it('sets the no-referrer policy before the first render and starts no analytics', async () => {
    await openAt(`${path}?token=${TOKEN}&kind=digest`);
    expect(events).not.toContain('analytics');
    expect(events).not.toContain('plausible');
    expect(events.at(-1)).toBe('render:referrer=no-referrer');
    expect(document.querySelectorAll('meta[name="referrer"]')).toHaveLength(1);
  });
});

describe('the entry at any other address', () => {
  it.each(['/', '/pricing', '/unsubscribed', '/unsubscribe/extra'])(
    'starts both analytics before the first render at %s, with no referrer policy',
    async (path) => {
      await openAt(path);
      expect(events.indexOf('analytics')).toBeGreaterThanOrEqual(0);
      expect(events.indexOf('plausible')).toBeGreaterThanOrEqual(0);
      expect(events.indexOf('plausible')).toBeLessThan(events.indexOf('render:referrer=none'));
      expect(events.indexOf('analytics')).toBeLessThan(events.indexOf('render:referrer=none'));
      expect(document.querySelector('meta[name="referrer"]')).toBeNull();
    },
  );
});
