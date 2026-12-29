import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { LocalDirectoryView, SiteDashboardResponse } from './dashboard-api';
import { dashboardCopy } from './dashboard-copy';
import { LocalDirectoriesPanel } from './LocalDirectoriesPanel';

// 5c's sample is the payload the real API sends; the panel is tested against it.
const sample = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../api/src/monitoring/dashboard/fixtures/site-dashboard.sample.json'),
    'utf8',
  ),
) as SiteDashboardResponse;

const en = dashboardCopy.en;
const SITE_LINK = 'https://facebook.com/smile-clinic-example';

function directory(overrides: Partial<LocalDirectoryView>): LocalDirectoryView {
  return {
    key: 'facebook',
    name: 'Facebook',
    domain: 'facebook.com',
    origin: 'catalog',
    presence: 'linked-from-site',
    evidenceUrl: null,
    siteLinkUrl: SITE_LINK,
    ...overrides,
  };
}

function renderPanel(
  directories: readonly LocalDirectoryView[],
  language: 'en' | 'uk' | 'ru' = 'en',
) {
  return render(
    <LocalDirectoriesPanel
      language={language}
      copy={dashboardCopy[language]}
      directories={directories}
      window={null}
    />,
  );
}

function row(presence: LocalDirectoryView['presence']): HTMLElement {
  return document.querySelector(`[data-presence="${presence}"]`) as HTMLElement;
}

afterEach(cleanup);

describe('a directory the site links to', () => {
  it('says "Linked from your site", not "found" and not "not found in answers"', () => {
    renderPanel([directory({})]);
    const linked = row('linked-from-site');
    expect(within(linked).getByText('Linked from your site')).toBeTruthy();
    expect(within(linked).queryByText(en.directoryFound)).toBeNull();
    expect(within(linked).queryByText(en.directoryMissing)).toBeNull();
    // It was not seen in answers, and the row says so in the §3 I words.
    expect(within(linked).getByText('Not seen in answers yet.')).toBeTruthy();
  });

  it('offers the link of the site as an https link that opens safely', () => {
    renderPanel([directory({})]);
    const link = within(row('linked-from-site')).getByRole('link', {
      name: /See the page your site links to on Facebook/,
    });
    expect(link.getAttribute('href')).toBe(SITE_LINK);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it.each([
    ['an http address', 'http://facebook.com/smile-clinic-example'],
    ['a javascript address', 'javascript:alert(document.cookie)'],
    ['a data address', 'data:text/html,<script>alert(1)</script>'],
    ['a protocol-relative address', '//facebook.com/smile'],
    ['text that is no address', 'not a url'],
    ['an empty text', ''],
  ])('never makes %s a link', (_label, siteLinkUrl) => {
    renderPanel([directory({ siteLinkUrl })]);
    const linked = row('linked-from-site');
    expect(within(linked).queryByRole('link', { name: /your site links to/ })).toBeNull();
    expect(linked.querySelector(`a[href="${siteLinkUrl}"]`)).toBeNull();
    // The row still says what it knows.
    expect(within(linked).getByText('Linked from your site')).toBeTruthy();
  });

  it('shows no link when the site link is absent or null', () => {
    renderPanel([
      directory({ siteLinkUrl: null }),
      directory({ key: 'yelp', siteLinkUrl: undefined }),
    ]);
    expect(screen.queryByRole('link', { name: /your site links to/ })).toBeNull();
  });

  it('does not offer the site link on a row that is not linked', () => {
    renderPanel([directory({ presence: 'not-found-in-answers', siteLinkUrl: SITE_LINK })]);
    expect(screen.queryByRole('link', { name: /your site links to/ })).toBeNull();
    expect(screen.queryByText('Linked from your site')).toBeNull();
  });

  it('is not the "how to appear" case: the how-to is for places not seen anywhere', () => {
    renderPanel([directory({})]);
    expect(screen.queryByText(en.directoryHowTo)).toBeNull();
  });

  it('is written in the interface language', () => {
    for (const language of ['uk', 'ru'] as const) {
      cleanup();
      renderPanel([directory({})], language);
      const copy = dashboardCopy[language];
      const linked = row('linked-from-site');
      expect(within(linked).getByText(copy.directoryLinked)).toBeTruthy();
      expect(within(linked).getByText(copy.directoryLinkedNote)).toBeTruthy();
      expect(within(linked).queryByText('Linked from your site')).toBeNull();
    }
  });
});

describe('the other rows keep their words', () => {
  it('shows a found directory as found, with its evidence link only over https', () => {
    renderPanel([
      directory({
        presence: 'found-in-answers',
        evidenceUrl: 'https://facebook.com/page',
        siteLinkUrl: null,
      }),
    ]);
    const found = row('found-in-answers');
    expect(within(found).getByText(en.directoryFound)).toBeTruthy();
    expect(
      within(found).getByRole('link', { name: /See the page cited on Facebook/ }),
    ).toBeTruthy();
  });

  it('shows a place not seen in answers as "Not found in answers", with the how-to', () => {
    renderPanel([directory({ presence: 'not-found-in-answers', siteLinkUrl: null })]);
    expect(within(row('not-found-in-answers')).getByText(en.directoryMissing)).toBeTruthy();
    expect(screen.getByText(en.directoryHowTo)).toBeTruthy();
  });

  it('renders every directory of the dashboard sample, the linked one included', () => {
    renderPanel(sample.localDirectories);
    expect(screen.getAllByRole('listitem')).toHaveLength(sample.localDirectories.length);
    const linked = row('linked-from-site');
    expect(within(linked).getByText('Linked from your site')).toBeTruthy();
    expect(
      within(linked)
        .getByRole('link', { name: /your site links to/ })
        .getAttribute('href'),
    ).toBe(SITE_LINK);
  });

  it('says there is nothing to show for an empty list', () => {
    renderPanel([]);
    expect(screen.getByText(en.noDirectories)).toBeTruthy();
  });
});

describe('text from outside', () => {
  it('is shown as text, never as markup', () => {
    renderPanel([
      directory({
        name: '<img src=x onerror=alert(1)>Facebook',
        domain: 'facebook.com',
        siteLinkUrl: SITE_LINK,
      }),
    ]);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>Facebook')).toBeTruthy();
  });
});

// A directory counts as found by the address or title of a cited page, never by the answer's text.
describe('what "found in answers" is said to mean', () => {
  it.each([
    [
      'en',
      '"Found in answers" means an assistant cited a page there with your business name or domain in its address or title (for Google Business Profile and Bing Places, only a business profile or place page counts).',
    ],
    [
      'uk',
      '«Знайдено у відповідях» означає, що асистент послався на сторінку каталогу, в адресі або заголовку якої є назва вашого бізнесу чи домен (для Google Business Profile та Bing Places враховується лише сторінка профілю бізнесу або місця).',
    ],
    [
      'ru',
      '«Найдено в ответах» значит, что ассистент сослался на страницу каталога, в адресе или заголовке которой есть название вашего бизнеса или домен (для Google Business Profile и Bing Places учитывается только страница профиля бизнеса или места).',
    ],
  ] as const)('names the cited page, in %s', (language, sentence) => {
    renderPanel([directory({})], language);
    expect(screen.getByText(sentence)).toBeTruthy();
  });
});
