import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SiteProfile } from '../api';
import { MonitoredSitesScreen } from './MonitoredSitesScreen';
import type { MonitoredSiteView, MonitoringSitesResponse } from './monitoring-api';
import { sitesCopy } from './sites-copy';

const shop = { id: 'p-shop', name: 'Shop', domain: 'https://shop.example' } as SiteProfile;
const blog = { id: 'p-blog', name: 'Blog', domain: 'https://blog.example' } as SiteProfile;
const polish = { id: 'p-pl', name: 'Sklep', domain: 'https://sklep.example.pl' } as SiteProfile;

function monitored(overrides: Partial<MonitoredSiteView> = {}): MonitoredSiteView {
  return {
    id: 'ms-1',
    siteProfileId: shop.id,
    name: 'Shop',
    domain: shop.domain,
    status: 'active',
    pausedReason: null,
    marketLanguage: 'en',
    activatedAt: '2027-01-02T10:00:00.000Z',
    pausedAt: null,
    ...overrides,
  };
}

function response(overrides: Partial<MonitoringSitesResponse> = {}): MonitoringSitesResponse {
  return {
    access: { state: 'active', reason: null, accessEndsAt: '2027-02-01T00:00:00.000Z' },
    limits: {
      tier: 'Pro',
      siteLimit: 3,
      activeSites: 1,
      activationsUsed: 1,
      activationsAllowed: 2,
      questionLimit: 20,
      competitorLimit: 5,
    },
    sites: [monitored()],
    ...overrides,
  };
}

function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

function stubApi(handler: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = {
        method: init?.method ?? 'GET',
        path: new URL(url).pathname,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      };
      calls.push(call);
      return handler(call);
    }),
  );
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the monitored sites screen', () => {
  it('lists the monitored sites with the plan limits', async () => {
    stubApi(() => envelope(response()));
    render(
      <MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[shop, blog]} />,
    );
    expect(await screen.findByText('shop.example')).toBeTruthy();
    expect(screen.getByText(/Pro plan: 1 of 3 sites in use/)).toBeTruthy();
    expect(screen.getByText('Monitored')).toBeTruthy();
    // Only the site that is not yet monitored is offered for adding.
    const select = screen.getByRole('combobox', { name: /^Site/ });
    expect(within(select).queryByText(/Shop/)).toBeNull();
    expect(within(select).getByText(/Blog/)).toBeTruthy();
  });

  it('explains a missing subscription instead of offering to add a site', async () => {
    stubApi(() =>
      envelope(
        response({
          access: { state: 'none', reason: 'no-subscription', accessEndsAt: null },
          limits: null,
          sites: [],
        }),
      ),
    );
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[shop]} />);
    expect(await screen.findByText(sitesCopy.en.noAccess['no-subscription'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: sitesCopy.en.activate })).toBeNull();
  });

  it('says the weekly checks continue through the grace period', async () => {
    stubApi(() =>
      envelope(
        response({
          access: { state: 'grace', reason: null, accessEndsAt: '2027-02-04T00:00:00.000Z' },
        }),
      ),
    );
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[shop]} />);
    expect(await screen.findByText(/did not go through/)).toBeTruthy();
  });

  it('activates a site with the chosen language and reloads the list', async () => {
    let listed = response({ sites: [] });
    const calls = stubApi((call) => {
      if (call.method === 'POST') {
        listed = response({
          sites: [monitored({ siteProfileId: blog.id, name: 'Blog', domain: blog.domain })],
        });
        return envelope(monitored());
      }
      return envelope(listed);
    });
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[blog]} />);
    fireEvent.change(await screen.findByRole('combobox', { name: /Language of the questions/ }), {
      target: { value: 'uk' },
    });
    fireEvent.click(screen.getByRole('button', { name: sitesCopy.en.activate }));
    await waitFor(() => expect(screen.getByText('blog.example')).toBeTruthy());
    const post = calls.find((call) => call.method === 'POST');
    expect(post?.path).toBe('/monitoring/sites');
    expect(post?.body).toEqual({ siteProfileId: blog.id, marketLanguage: 'uk' });
  });

  it('offers Polish only for a .pl address', async () => {
    stubApi(() => envelope(response({ sites: [] })));
    const { rerender } = render(
      <MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[blog]} />,
    );
    const language = await screen.findByRole('combobox', { name: /Language of the questions/ });
    expect(within(language).queryByText('Polish')).toBeNull();
    rerender(
      <MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[polish]} />,
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('combobox', { name: /Language of the questions/ })).getByText(
          'Polish',
        ),
      ).toBeTruthy(),
    );
  });

  it('turns a refused activation into a sentence, not the raw server text', async () => {
    stubApi((call) =>
      call.method === 'POST'
        ? refusal(409, 'SITE_SWAP_LIMIT_REACHED')
        : envelope(response({ sites: [] })),
    );
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[blog]} />);
    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.activate }));
    expect(await screen.findByText(sitesCopy.en.errors.SITE_SWAP_LIMIT_REACHED!)).toBeTruthy();
    expect(screen.queryByText('server text')).toBeNull();
  });

  it('pauses a site, and asks before stopping one', async () => {
    const calls = stubApi(() => envelope(response()));
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[shop]} />);
    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.pause }));
    await waitFor(() =>
      expect(calls.some((call) => call.path === '/monitoring/sites/ms-1/pause')).toBe(true),
    );

    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.remove }));
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(
      within(screen.getByRole('group')).getByRole('button', { name: sitesCopy.en.remove }),
    );
    await waitFor(() =>
      expect(
        calls.some((call) => call.method === 'DELETE' && call.path === '/monitoring/sites/ms-1'),
      ).toBe(true),
    );
  });

  it('resumes a paused site with one click, with no language to choose again', async () => {
    const calls = stubApi(() =>
      envelope(response({ sites: [monitored({ status: 'paused', pausedReason: 'user' })] })),
    );
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[shop]} />);
    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.resume }));
    await waitFor(() =>
      expect(
        calls.some(
          (call) => call.method === 'POST' && call.path === '/monitoring/sites/ms-1/resume',
        ),
      ).toBe(true),
    );
    expect(calls.find((call) => call.path.endsWith('/resume'))?.body).toBeNull();
  });

  it('does not offer Resume on a site that is already monitored', async () => {
    stubApi(() => envelope(response()));
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[shop]} />);
    await screen.findByRole('button', { name: sitesCopy.en.pause });
    expect(screen.queryByRole('button', { name: sitesCopy.en.resume })).toBeNull();
  });

  it('holds back activation and Resume during the grace period, and says why', async () => {
    stubApi(() =>
      envelope(
        response({
          access: { state: 'grace', reason: null, accessEndsAt: '2027-02-01T00:00:00.000Z' },
          sites: [monitored({ status: 'paused', pausedReason: 'user' })],
        }),
      ),
    );
    render(
      <MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[shop, blog]} />,
    );
    const resume = await screen.findByRole('button', { name: sitesCopy.en.resume });
    expect((resume as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: sitesCopy.en.activate }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(sitesCopy.en.graceSwitchingHint)).toBeTruthy();
  });

  it.each([
    ['uk', 'uk'],
    ['en', 'en'],
    ['ru', 'en'],
    [null, 'en'],
    ['de', 'en'],
  ] as const)(
    'starts the question language from the site language (%s -> %s); Russian is never a default',
    async (profileLanguage, expected) => {
      const calls = stubApi((call) =>
        call.method === 'POST' ? envelope(monitored()) : envelope(response({ sites: [] })),
      );
      render(
        <MonitoredSitesScreen
          onOpenSubscription={() => {}}
          language="en"
          profiles={[{ ...blog, language: profileLanguage } as SiteProfile]}
        />,
      );
      fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.activate }));
      await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
      expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
        siteProfileId: blog.id,
        marketLanguage: expected,
      });
    },
  );

  it('never defaults a site to Polish, even on a .pl address', async () => {
    const calls = stubApi((call) =>
      call.method === 'POST' ? envelope(monitored()) : envelope(response({ sites: [] })),
    );
    render(
      <MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[polish]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.activate }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(
      (calls.find((call) => call.method === 'POST')?.body as { marketLanguage: string })
        .marketLanguage,
    ).toBe('en');
  });

  it('lets the customer choose Russian explicitly', async () => {
    const calls = stubApi((call) =>
      call.method === 'POST' ? envelope(monitored()) : envelope(response({ sites: [] })),
    );
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[blog]} />);
    fireEvent.change(await screen.findByRole('combobox', { name: /Language of the questions/ }), {
      target: { value: 'ru' },
    });
    fireEvent.click(screen.getByRole('button', { name: sitesCopy.en.activate }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      siteProfileId: blog.id,
      marketLanguage: 'ru',
    });
  });

  it('offers a way forward when there is no subscription', async () => {
    stubApi(() =>
      envelope(
        response({
          access: { state: 'none', reason: 'no-subscription', accessEndsAt: null },
          limits: null,
          sites: [],
        }),
      ),
    );
    const onOpenSubscription = vi.fn();
    render(
      <MonitoredSitesScreen
        onOpenSubscription={onOpenSubscription}
        language="uk"
        profiles={[shop]}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.uk.openSubscription }));
    expect(onOpenSubscription).toHaveBeenCalledTimes(1);
  });

  it.each(['en', 'uk', 'ru'] as const)(
    'says "too many changes" in %s on a 429',
    async (language) => {
      stubApi((call) =>
        call.method === 'POST'
          ? refusal(429, 'RATE_LIMITED')
          : envelope(response({ sites: [monitored()] })),
      );
      render(
        <MonitoredSitesScreen
          onOpenSubscription={() => {}}
          language={language}
          profiles={[shop]}
        />,
      );
      fireEvent.click(await screen.findByRole('button', { name: sitesCopy[language].pause }));
      expect(await screen.findByText(sitesCopy[language].tooManyChanges)).toBeTruthy();
      expect(screen.queryByText(sitesCopy[language].genericError)).toBeNull();
    },
  );

  it('keeps the option short and shows the whole domain under the Site field', async () => {
    const long = {
      id: 'p-long',
      name: 'Long brand',
      domain: 'https://a-very-long-subdomain.of-a-long-company-name.example.com',
    } as SiteProfile;
    stubApi(() => envelope(response({ sites: [] })));
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[long]} />);
    const select = await screen.findByRole('combobox', { name: /^Site/ });
    expect(within(select).getByRole('option').textContent).toBe('Long brand');
    expect(
      screen.getByText('a-very-long-subdomain.of-a-long-company-name.example.com'),
    ).toBeTruthy();
  });

  it('tells apart two sites that share a name by their domain', async () => {
    const one = { id: 'p-1', name: 'Shop', domain: 'https://one.example' } as SiteProfile;
    const two = { id: 'p-2', name: 'Shop', domain: 'https://two.example' } as SiteProfile;
    stubApi(() => envelope(response({ sites: [] })));
    render(
      <MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[one, two]} />,
    );
    const select = await screen.findByRole('combobox', { name: /^Site/ });
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Shop (one.example)', 'Shop (two.example)']);
  });

  it('shows why a paused site is paused, in Ukrainian', async () => {
    stubApi(() =>
      envelope(response({ sites: [monitored({ status: 'paused', pausedReason: 'downgrade' })] })),
    );
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="uk" profiles={[shop]} />);
    expect(await screen.findByText(/Призупинено після зміни тарифу/)).toBeTruthy();
  });

  it('offers a retry when the list cannot be read', async () => {
    let attempts = 0;
    stubApi(() => {
      attempts += 1;
      return attempts === 1 ? refusal(500, 'INTERNAL') : envelope(response());
    });
    render(<MonitoredSitesScreen onOpenSubscription={() => {}} language="en" profiles={[shop]} />);
    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.retry }));
    expect(await screen.findByText('shop.example')).toBeTruthy();
  });
});

describe('errors, focus and read-only states', () => {
  const screenFor = (language: 'en' | 'uk' | 'ru' = 'en', profiles = [shop]) =>
    render(
      <MonitoredSitesScreen
        onOpenSubscription={() => {}}
        language={language}
        profiles={profiles}
      />,
    );

  it.each(['en', 'uk', 'ru'] as const)(
    'shows a refusal as an alert in %s, not as a self-dismissing confirmation',
    async (language) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        stubApi((call) =>
          call.method === 'POST'
            ? refusal(409, 'SITE_LIMIT_REACHED')
            : envelope(response({ sites: [monitored()] })),
        );
        screenFor(language);
        fireEvent.click(await screen.findByRole('button', { name: sitesCopy[language].pause }));
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain(sitesCopy[language].errors.SITE_LIMIT_REACHED);
        // The alert's close button is localised, and it takes focus.
        const close = within(alert).getByRole('button');
        expect(close.textContent).not.toBe('');
        await waitFor(() => expect(document.activeElement).toBe(close));
        // Nothing dismisses it on a timer.
        await vi.advanceTimersByTimeAsync(10_000);
        expect(screen.getByRole('alert')).toBeTruthy();
        fireEvent.click(close);
        expect(screen.queryByRole('alert')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('moves focus into the stop question and back to its trigger when it is dismissed', async () => {
    stubApi(() => envelope(response()));
    screenFor();
    const trigger = await screen.findByRole('button', { name: sitesCopy.en.remove });
    fireEvent.click(trigger);
    const group = screen.getByRole('group');
    const keep = within(group).getByRole('button', { name: sitesCopy.en.keepIt });
    await waitFor(() => expect(document.activeElement).toBe(keep));

    fireEvent.click(keep);
    const restored = await screen.findByRole('button', { name: sitesCopy.en.remove });
    await waitFor(() => expect(document.activeElement).toBe(restored));
  });

  it('focuses the affected row after pausing and resuming it', async () => {
    let paused = false;
    stubApi((call) => {
      if (call.method === 'POST') paused = call.path.endsWith('/pause');
      return envelope(
        response({
          sites: [paused ? monitored({ status: 'paused', pausedReason: 'user' }) : monitored()],
        }),
      );
    });
    screenFor();
    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.pause }));
    const row = (await screen.findByRole('button', { name: sitesCopy.en.resume })).closest('li');
    await waitFor(() => expect(document.activeElement).toBe(row));

    fireEvent.click(screen.getByRole('button', { name: sitesCopy.en.resume }));
    await screen.findByRole('button', { name: sitesCopy.en.pause });
    await waitFor(() => expect(document.activeElement?.tagName).toBe('LI'));
  });

  it('focuses the list heading after a site is removed', async () => {
    let removed = false;
    stubApi((call) => {
      if (call.method === 'DELETE') removed = true;
      return envelope(
        response({
          sites: removed
            ? [monitored({ id: 'ms-2', name: 'Other' })]
            : [monitored(), monitored({ id: 'ms-2', name: 'Other' })],
        }),
      );
    });
    screenFor();
    const [first] = await screen.findAllByRole('button', { name: sitesCopy.en.remove });
    fireEvent.click(first!);
    fireEvent.click(
      within(screen.getByRole('group')).getByRole('button', { name: sitesCopy.en.remove }),
    );
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: sitesCopy.en.listTitle }),
      ),
    );
  });

  it('offers the subscription from the grace panel too', async () => {
    stubApi(() =>
      envelope(
        response({
          access: { state: 'grace', reason: null, accessEndsAt: '2027-02-04T00:00:00.000Z' },
        }),
      ),
    );
    const onOpenSubscription = vi.fn();
    render(
      <MonitoredSitesScreen
        onOpenSubscription={onOpenSubscription}
        language="en"
        profiles={[shop]}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: sitesCopy.en.openSubscription }));
    expect(onOpenSubscription).toHaveBeenCalledTimes(1);
  });

  it('announces a failed load as an alert with a retry', async () => {
    stubApi(() => refusal(500, 'INTERNAL'));
    screenFor();
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(sitesCopy.en.loadFailed)).toBeTruthy();
    expect(within(alert).getByRole('button', { name: sitesCopy.en.retry })).toBeTruthy();
  });

  it('lists the sites read-only when there is no access to act under', async () => {
    stubApi(() =>
      envelope(
        response({
          access: { state: 'none', reason: 'unpaid', accessEndsAt: null },
          limits: null,
          sites: [monitored(), monitored({ id: 'ms-2', status: 'paused', pausedReason: 'unpaid' })],
        }),
      ),
    );
    screenFor();
    expect(await screen.findAllByRole('listitem')).toHaveLength(2);
    for (const name of [sitesCopy.en.pause, sitesCopy.en.resume, sitesCopy.en.remove]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByRole('button', { name: sitesCopy.en.openSubscription })).toBeTruthy();
  });
});

describe('the monitoring copy', () => {
  it('has the same keys in every interface language', () => {
    const shape = (value: unknown): unknown =>
      typeof value === 'function'
        ? 'fn'
        : value !== null && typeof value === 'object'
          ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]))
          : typeof value;
    expect(shape(sitesCopy.uk)).toEqual(shape(sitesCopy.en));
    expect(shape(sitesCopy.ru)).toEqual(shape(sitesCopy.en));
  });
});
