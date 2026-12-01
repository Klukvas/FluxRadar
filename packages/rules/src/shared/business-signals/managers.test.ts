// Review 12: plural and oblique people headings. A managers block on the
// contact page is people, not the business's chat; a contact verb's object
// («з нашими майстрами») names people too.

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import { isPersonHeading } from './person-words.js';

const UNATTRIBUTED = { status: 'not-checked', reason: 'unattributed-links' } as const;

const MANAGERS = (heading: string) =>
  `<section><h2>${heading}</h2><div class="row"><div class="col"><h3>Олена</h3><a href="https://t.me/olena_sales">Telegram</a></div><div class="col"><h3>Ігор</h3><a href="viber://chat?number=%2B380501112233">Viber</a></div></div></section>`;

function contactsSite(body: string) {
  return siteContext({
    pages: [
      { path: '/', html: shopPage({}) },
      { path: '/contacts', html: shopPage({ body: `<h1>Контакти</h1>${body}` }), depth: 1 },
    ],
  });
}

describe('a managers block on the contact page', () => {
  it.each([
    'Наші менеджери',
    'Менеджери',
    'Менеджери з продажу',
    'Менеджеры',
    'Наши менеджеры',
    'Директори',
    'Our managers',
    'Sales managers',
  ])('lists neither manager under «%s»', (heading) => {
    const signals = businessSignalsOf(contactsSite(MANAGERS(heading)));
    expect(signals.socialProfiles).toEqual(UNATTRIBUTED);
    expect(signals.messengers).toEqual(UNATTRIBUTED);
  });

  it('does not find a single manager card with an Instagram icon', () => {
    const body =
      '<h2>Наші менеджери</h2><div class="card"><h3>Олена</h3><a href="https://instagram.com/olena.sales"><svg></svg></a></div>';
    expect(businessSignalsOf(homeContext(shopPage({ body }))).socialProfiles.status).not.toBe(
      'found',
    );
  });
});

describe('people headings in plural and oblique forms', () => {
  it.each([
    'Адміністратори',
    'Администраторы',
    'Наші фахівці',
    'Експерти',
    'Staff',
    'Stylists',
    'Barbers',
    'Doctors',
    'Стоматологи',
    'Лікар',
    'Наш лікар',
    'Тренер',
    'Про автора',
    "Зв'яжіться з нашими майстрами",
    'Напишіть нашим лікарям',
    'Слідкуйте за нашими барберами',
    'Пишіть нашим стилістам',
    'Напишіть менеджерам',
    'Запишіться до наших тренерів',
  ])('«%s» is a people heading', (heading) => {
    expect(isPersonHeading(heading)).toBe(true);
  });

  it.each(['Барбершоп', 'Стилістика', 'Для клієнтів', 'Майстер-класи', 'Our Offers'])(
    '«%s» is still not a people heading',
    (heading) => {
      expect(isPersonHeading(heading)).toBe(false);
    },
  );
});
