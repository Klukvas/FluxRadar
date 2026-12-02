import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ScanModule } from './api';
import { businessSignalsOf } from './business-signals';
import { ModuleChecksPanel } from './ModuleChecks';

afterEach(cleanup);

const SIGNALS = {
  version: 1,
  pagesRead: 12,
  socialProfiles: {
    status: 'found',
    items: [
      {
        network: 'instagram',
        url: 'https://www.instagram.com/shop/',
        pageUrl: 'https://shop.example/contacts',
      },
    ],
  },
  socialHubs: [{ url: 'https://linktr.ee/shop', pageUrl: 'https://shop.example/' }],
  messengers: { status: 'not-checked', reason: 'not-rendered' },
  contactChannels: {
    status: 'found',
    items: [
      { channel: 'phone', pageUrl: 'https://shop.example/' },
      { channel: 'chat-widget', detail: 'JivoChat', pageUrl: 'https://shop.example/' },
    ],
  },
  hours: { status: 'not-found' },
  blog: {
    status: 'on-site',
    listingUrl: 'https://shop.example/blog',
    articleCount: 4,
    newestDate: '2025-02-05',
  },
};

function seo(metadata: Record<string, unknown> | undefined): ScanModule {
  return {
    module: 'SEO',
    status: 'Completed',
    statusReason: null,
    coverage: 1,
    score: 90,
    applicableChecks: 10,
    completedApplicableChecks: 10,
    usableOutput: true,
    ...(metadata === undefined ? {} : { metadata }),
  };
}

function panel(module: ScanModule, language: 'en' | 'uk' | 'ru' = 'en') {
  return render(<ModuleChecksPanel module={module} observations={[]} language={language} />);
}

describe('businessSignalsOf (web parser)', () => {
  it('reads nothing from a scan recorded before the block existed', () => {
    expect(businessSignalsOf(undefined)).toBeNull();
    expect(businessSignalsOf({ ruleChecks: [] })).toBeNull();
  });

  it.each([
    ['a string', 'facts'],
    ['a missing page count', { ...SIGNALS, pagesRead: 'twelve' }],
    ['an unknown fact status', { ...SIGNALS, hours: { status: 'maybe' } }],
    ['a found fact with no readable items', { ...SIGNALS, hours: { status: 'found', items: [7] } }],
    ['a blog without a count', { ...SIGNALS, blog: { status: 'on-site', articleCount: -1 } }],
  ])('rejects %s without throwing', (_label, value) => {
    expect(businessSignalsOf({ businessSignals: value })).toBeNull();
  });

  it('never keeps a non-web address as a link', () => {
    const view = businessSignalsOf({
      businessSignals: {
        ...SIGNALS,
        socialProfiles: {
          status: 'found',
          items: [{ network: 'facebook', url: 'javascript:alert(1)', pageUrl: 'not a url' }],
        },
      },
    });
    const fact = view?.facts.socialProfiles;
    expect(fact?.status === 'found' ? fact.items[0] : null).toMatchObject({
      kind: 'facebook',
      url: null,
      pageUrl: null,
    });
  });
});

describe('the facts block in the SEO section', () => {
  it('renders nothing for an old scan without the field', () => {
    panel(seo({ ruleChecks: [] }));
    expect(screen.queryByText('What a customer can find on your site')).not.toBeInTheDocument();
  });

  it('renders nothing for malformed data instead of crashing', () => {
    panel(seo({ ruleChecks: [], businessSignals: { pagesRead: 3, blog: null } }));
    expect(screen.queryByText('What a customer can find on your site')).not.toBeInTheDocument();
  });

  it('shows one row per fact, with links to where each thing was found', () => {
    panel(seo({ ruleChecks: [], businessSignals: SIGNALS }));
    const block = screen.getByRole('region', { name: 'What a customer can find on your site' });

    expect(within(block).getByRole('link', { name: 'Instagram' })).toHaveAttribute(
      'href',
      'https://www.instagram.com/shop/',
    );
    expect(within(block).getByRole('link', { name: '/contacts' })).toHaveAttribute(
      'href',
      'https://shop.example/contacts',
    );
    expect(within(block).getByText(/A link page we did not open/)).toBeInTheDocument();
    expect(within(block).getByText(/built by scripts this scan did not run/)).toBeInTheDocument();
    expect(within(block).getByText(/Chat on the site · JivoChat found on/)).toBeInTheDocument();
    expect(
      within(block).getByText('We did not find opening hours among the 12 pages we read.'),
    ).toBeInTheDocument();
    expect(within(block).getByText(/4 articles found from the listing page/)).toBeInTheDocument();
    expect(within(block).getByText(/5 February 2025/)).toBeInTheDocument();
    expect(within(block).queryByText(/you have no/i)).not.toBeInTheDocument();
  });

  it('speaks Ukrainian and Russian', () => {
    panel(seo({ ruleChecks: [], businessSignals: SIGNALS }), 'uk');
    expect(screen.getByText('Що клієнт знайде на вашому сайті')).toBeInTheDocument();
    expect(
      screen.getByText('Серед 12 сторінок, які ми прочитали, ми не знайшли годин роботи.'),
    ).toBeInTheDocument();
    cleanup();
    panel(seo({ ruleChecks: [], businessSignals: SIGNALS }), 'ru');
    expect(screen.getByText('Что клиент найдёт на вашем сайте')).toBeInTheDocument();
  });

  it('hides an article count of zero from an older row', () => {
    const blog = {
      status: 'on-site',
      listingUrl: 'https://shop.example/blog',
      articleCount: 0,
      newestDate: null,
    };
    panel(seo({ ruleChecks: [], businessSignals: { ...SIGNALS, blog } }));
    expect(screen.queryByText(/0 articles/)).not.toBeInTheDocument();
    expect(screen.getByText(/We could not read a publication date/)).toBeInTheDocument();
  });

  it('reads stored keys as data, never as properties of Object', () => {
    const odd = {
      ...SIGNALS,
      messengers: { status: 'not-checked', reason: 'constructor' },
      contactChannels: {
        status: 'found',
        items: [{ channel: 'toString', pageUrl: 'https://shop.example/' }],
      },
      socialProfiles: {
        status: 'found',
        items: [
          {
            network: 'constructor',
            url: 'https://example.org/x',
            pageUrl: 'https://shop.example/',
          },
        ],
      },
    };
    panel(seo({ ruleChecks: [], businessSignals: odd }));
    expect(screen.getByText('This scan could not check it.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'constructor' })).toBeInTheDocument();
    expect(screen.getByText(/toString found on/)).toBeInTheDocument();
  });

  it('explains a profile link it could not attribute', () => {
    const unattributed = {
      ...SIGNALS,
      socialProfiles: { status: 'not-checked', reason: 'unattributed-links' },
    };
    panel(seo({ ruleChecks: [], businessSignals: unattributed }));
    expect(
      screen.getByText(/nothing on the pages we read shows they belong to the business/),
    ).toBeInTheDocument();
  });

  it('explains chats it could not check behind an unopened link page', () => {
    const hub = { ...SIGNALS, messengers: { status: 'not-checked', reason: 'hub-not-opened' } };
    panel(seo({ ruleChecks: [], businessSignals: hub }));
    expect(
      screen.getByText(/link page \(such as Linktree\) that we did not open/),
    ).toBeInTheDocument();
  });

  it('counts articles in Russian without a verb to agree', () => {
    panel(seo({ ruleChecks: [], businessSignals: SIGNALS }), 'ru');
    expect(screen.getByText(/Статей на странице со списком: 4\./)).toBeInTheDocument();
  });

  it('stays out of other sections', () => {
    panel({ ...seo({ ruleChecks: [], businessSignals: SIGNALS }), module: 'Security' });
    expect(screen.queryByText('What a customer can find on your site')).not.toBeInTheDocument();
  });
});
