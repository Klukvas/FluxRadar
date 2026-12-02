import { parseHtml } from '@fluxradar/crawler';
import { describe, expect, it } from 'vitest';

import { FILLER, HOME_URL, homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { isContactForm } from './contact-form.js';
import { isEmailText, isPhoneText } from './contacts.js';
import { statesHours } from './hours.js';
import { businessSignalsOf } from './index.js';
import type { ContactChannelItem, Fact } from './types.js';

function channels(fact: Fact<ContactChannelItem>): readonly string[] {
  return fact.status === 'found' ? fact.items.map((item) => item.channel) : [];
}

/** Tilda: no header or footer element, every block a `div.t-rec`. */
const TILDA_PAGE = `<!doctype html><html lang="uk"><head><title>Квіти</title></head><body>
  <div class="t-rec">${FILLER}</div>
  <div class="t-rec"><div class="t-text">+38 (067) 123-45-67</div></div>
  <div class="t-rec"><a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="1c7f73726875">[email&#160;protected]</a></div>
  <div class="t-rec"><table><tr><td>Понеділок–П'ятниця</td><td>з 9 до 18</td></tr></table></div>
</body></html>`;

describe('contact channels and hours on a Tilda-style page', () => {
  it('finds a plain-text phone, a Cloudflare email and table hours', () => {
    const signals = businessSignalsOf(homeContext(TILDA_PAGE));

    expect(channels(signals.contactChannels)).toEqual(['phone', 'email']);
    expect(signals.hours).toEqual({
      status: 'found',
      items: [{ source: 'text', pageUrl: HOME_URL }],
    });
  });

  it('counts JSON-LD openingHours as stated hours', () => {
    const page = `<!doctype html><html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Florist","name":"Квіти","openingHours":"Mo-Fr 09:00-18:00"}</script></head><body>${FILLER}</body></html>`;
    expect(businessSignalsOf(homeContext(page)).hours).toEqual({
      status: 'found',
      items: [{ source: 'structured-data', pageUrl: HOME_URL }],
    });
  });
});

describe('statesHours', () => {
  it.each([
    'Працюємо 24/7',
    'Працюємо цілодобово',
    'Open 24 hours',
    'Open 24/7',
    'Графік роботи: цілодобово',
    'Режим работы: круглосуточно, без выходных',
    'Пн-Нд: цілодобово',
    'Пн–Нд 24/7',
    'Mon–Sun: 24/7',
    'Hours: 24/7',
    'Часы работы: 24/7',
    'Відчинено цілодобово',
    'Працюємо без вихідних',
    // Review 2: full day names and a dash before the word.
    'Понеділок-неділя: цілодобово',
    'Понеділок – Неділя цілодобово',
    'Понедельник-воскресенье: круглосуточно',
    'Пн-Нд — цілодобово',
    'Графік роботи - цілодобово',
    'Режим работы – круглосуточно',
    'Open 24 hours a day, 7 days a week',
    'Працюємо щодня з 9 до 20',
    'Mon–Fri 9am–6pm',
    'Графік роботи: пн-пт 10:00–19:00',
    'График работы: ежедневно с 9 до 21',
    'Пн – Пт: 09.00 - 18.00',
    'Понеділок–П’ятниця з 9 до 18',
    'Opening hours: 10 to 18',
    'Open Mon-Fri 9-5, Sat 10-4',
    // Review 3: punctuation after a range ends the sentence, not the number.
    'Пн–Пт: 9–18, Сб: 10–15, Нд: вихідний',
    'Пн-Пт 9-18.',
    'Графік роботи: з 9 до 18.',
    'Графік роботи: з 9 до 18, субота з 10 до 15.',
    'Працюємо щодня з 9 до 21.',
    'Open Mon-Fri 9-5, Sat 10-4.',
    'Сб-Нд 10-16',
    'Daily 9:00–21:00',
  ])('reads "%s" as stated hours', (text) => {
    expect(statesHours(text)).toBe(true);
  });

  it.each([
    'Доставка займає 1-3 дні',
    'Серед 5-7 тисяч клієнтів',
    'Четвертий сезон поспіль, 10-12 нових букетів',
    'Delivery within 24 hours, 1-3 days',
    // Review: shop copy next to a day word or "daily" is not a schedule.
    'Доставка в суботу 1-2 дні',
    'Daily deals 10-20% off',
    'Нд 10-12 товарів',
    'Ср. чек 10-15 грн',
    'Sun 5-7 years',
    'Sunday roast 12.50',
    'Доставка щодня. Термін доставки 1-3 дні.',
    'Пн 20-10',
    // Review 2: date spans and classes next to a day word.
    'Розпродаж щодня з 1 по 15 березня',
    'Ср 12-15 березня знижки',
    'Sat 11-14 March',
    'Вс 10-20 января',
    'Пн 1-12 клас',
    // Review 3: a decimal after a range is still a number, not a sentence end.
    'Пн 10-15,5',
    'Пн 9-18.50',
    // Review 3: a weekday with a date stamp or an event time in body copy.
    'Mon, 03 Mar 2025 14:22:10 GMT',
    'Опубліковано: Вт, 12 березня 2024, 14:30',
    'Вебінар у четвер о 19:00',
    'Матч у суботу 15:00',
    // Prod scan of a SaaS site: "24/7" in body copy describes the product, not opening hours.
    "Customers book 24/7 from a phone. Every slot checks availability the moment it's reserved.",
    'We strive to keep the Service available 24/7 but do not guarantee uninterrupted access.',
    'Доступність Робочі години 24/7',
    'Дайте клієнтам можливість записатись самостійно — 24/7.',
    'Підтримка цілодобово',
    'Доставка без вихідних',
    'Онлайн-запис працює 24/7',
    // Review: "open 24" and a schedule phrase elsewhere in the block are marketing copy.
    'Keep your business open 24/7 with online booking.',
    'Your booking page is open 24 hours a day, even when you sleep.',
    'Open 24/7 support for every plan',
    'We open 24 new locations this year. Launch webinar on Thursday at 19:00',
    'Customers can book outside business hours, 24/7 from a phone.',
    'Ми працюємо над сервісом цілодобово',
    'Открытость и поддержка 24/7',
    // Review 2: a schedule phrase right before the word on a support line.
    'Support hours: 24/7',
    'Customer support business hours: 24/7',
    'Підтримка: працюємо 24/7',
  ])('does not read "%s" as hours', (text) => {
    expect(statesHours(text)).toBe(false);
  });

  it.each(['24/7', 'Цілодобово', 'Без вихідних'])(
    'reads a bare "%s" as hours in the header, footer or contacts only',
    (text) => {
      expect(statesHours(text, true)).toBe(true);
      expect(statesHours(text)).toBe(false);
    },
  );

  it.each([
    'Підтримка 24/7',
    'Support is available 24/7 by chat.',
    'Доставка цілодобово',
    'Приймаємо замовлення цілодобово',
    'Гаряча лінія 24/7',
    'Our service is available 24/7',
    'Call center 24/7',
    'Консультації 24/7',
  ])('does not read the support line "%s" in the header, footer or contacts as hours', (text) => {
    expect(statesHours(text, true)).toBe(false);
  });
});

describe('round-the-clock words end to end', () => {
  it('does not take "24/7" in an article as opening hours', () => {
    const page = shopPage({ body: '<p>Customers book 24/7 from a phone.</p>' });
    expect(businessSignalsOf(homeContext(page)).hours).toEqual({ status: 'not-found' });
  });

  it('does not take a "24/7" table cell in body copy as opening hours', () => {
    const page = shopPage({
      body: '<table><tr><td>Доступність</td><td>Робочі години</td><td>24/7</td></tr></table>',
    });
    expect(businessSignalsOf(homeContext(page)).hours).toEqual({ status: 'not-found' });
  });

  it('takes a bare "24/7" in the footer', () => {
    const page = shopPage({ footer: '<p>24/7</p>' });
    expect(businessSignalsOf(homeContext(page)).hours).toEqual({
      status: 'found',
      items: [{ source: 'text', pageUrl: HOME_URL }],
    });
  });

  it('takes "Працюємо цілодобово" in body copy', () => {
    const page = shopPage({ body: '<p>Працюємо цілодобово</p>' });
    expect(businessSignalsOf(homeContext(page)).hours).toEqual({
      status: 'found',
      items: [{ source: 'text', pageUrl: HOME_URL }],
    });
  });
});

describe('isPhoneText', () => {
  it.each([
    '+38 (067) 123-45-67',
    '067 123 45 67',
    '+380 67 123 45 67',
    '+380 (67) 123-45-67',
    '+7 (495) 123-45-67',
    '8 (800) 555-35-35',
    '+44 20 7946 0958',
    '0 800 123 456',
    '(555) 123-4567',
  ])('reads "%s" as a phone', (text) => {
    expect(isPhoneText(`Телефон: ${text}`)).toBe(true);
  });

  it.each([
    'Ціна 1 250 000 грн',
    'Оновлено 12.03.2024',
    'Дата: 2024-03-12',
    'Артикул 4820012345',
    'Знижка 15% до 31.12',
  ])('does not read "%s" as a phone', (text) => {
    expect(isPhoneText(text)).toBe(false);
  });
});

describe('isEmailText', () => {
  it('finds an address but not a retina image name', () => {
    expect(isEmailText('Пишіть: hello@lileya.ua')).toBe(true);
    expect(isEmailText('logo@2x.png')).toBe(false);
  });
});

describe('isContactForm', () => {
  const form = (inner: string, attributes = ''): boolean => {
    const element = parseHtml(`<form ${attributes}>${inner}</form>`).querySelector('form');
    if (element === null) throw new Error('fixture form did not parse');
    return isContactForm(element);
  };

  it('accepts a message box, or a phone field beside another field', () => {
    expect(
      form('<input name="name"><textarea name="message"></textarea><button>Send</button>'),
    ).toBe(true);
    expect(
      form('<input type="tel" name="phone"><input type="email" name="email"><button>Send</button>'),
    ).toBe(true);
    // Review 2: a callback form is name + phone.
    expect(
      form('<input name="name"><input type="tel" name="phone"><button>Передзвоніть мені</button>'),
    ).toBe(true);
  });

  it('rejects newsletter, login, search and lone-field forms', () => {
    expect(form('<input type="email" name="email"><button>Send</button>')).toBe(false);
    expect(
      form(
        '<input type="email" name="email"><input type="password" name="pw"><button>Log in</button>',
      ),
    ).toBe(false);
    expect(form('<input type="search" name="q">')).toBe(false);
    expect(form('<textarea name="comment"></textarea>')).toBe(false);
    expect(form('<input type="hidden" name="t"><input type="email" name="email">')).toBe(false);
  });

  it('rejects the standard Mailchimp embed and its honeypot', () => {
    // Review 2: the exact embed shape.
    const mailchimp =
      '<input type="email" name="EMAIL" class="required email" id="mce-EMAIL">' +
      '<div style="position: absolute; left: -5000px;" aria-hidden="true"><input type="text" name="b_abc_123" tabindex="-1" value=""></div>' +
      '<input type="submit" value="Subscribe" name="subscribe">';
    expect(form(mailchimp, 'action="https://shop.us1.list-manage.com/subscribe/post?u=abc"')).toBe(
      false,
    );
    expect(form(mailchimp.replace(/Subscribe/g, 'Go'), 'action="/x"')).toBe(false);
  });

  it('rejects a name-and-email subscription form', () => {
    expect(
      form(
        '<input type="text" name="FNAME"><input type="email" name="EMAIL"><button>Підписатися</button>',
      ),
    ).toBe(false);
  });
});

const US_PAGE = `<!doctype html><html lang="en"><head><title>Acme Plumbing</title></head><body>
  <header><a href="/">Acme</a></header>
  <main><h1>Acme Plumbing</h1><p>We fix leaks, install water heaters and clear drains for homes and small businesses across the county.</p>
  <form action="/send"><input name="name"><input type="email" name="email"><textarea name="message"></textarea><button>Send</button></form></main>
  <footer><p>Call (555) 123-4567</p></footer>
</body></html>`;

describe('a US page with a contact form and no hours', () => {
  it('finds the channels and reports hours as not found', () => {
    const signals = businessSignalsOf(homeContext(US_PAGE));

    expect(channels(signals.contactChannels)).toEqual(['phone', 'contact-form']);
    expect(signals.hours).toEqual({ status: 'not-found' });
  });

  it('names the chat widget it found', () => {
    const page = US_PAGE.replace(
      '</body>',
      '<script src="//code.jivosite.com/widget/abc" async></script></body>',
    );
    const fact = businessSignalsOf(homeContext(page)).contactChannels;
    expect(fact.status === 'found' ? fact.items : []).toContainEqual({
      channel: 'chat-widget',
      detail: 'JivoChat',
      pageUrl: HOME_URL,
    });
  });

  it('does not count a newsletter box as a contact form', () => {
    const page = US_PAGE.replace(
      /<form[\s\S]*<\/form>/,
      '<form><input type="email" name="email"><button>Subscribe</button></form>',
    );
    expect(channels(businessSignalsOf(homeContext(page)).contactChannels)).toEqual(['phone']);
  });
});

describe('review 3: hours end to end', () => {
  it('finds a footer schedule with commas between the days', () => {
    const page = shopPage({ footer: '<p>Пн–Пт: 9–18, Сб: 10–15, Нд: вихідний</p>' });
    expect(businessSignalsOf(homeContext(page)).hours.status).toBe('found');
  });

  it('takes a single time after a weekday in the footer, not in body copy', () => {
    const footer = shopPage({ footer: '<p>Сб 10:00</p>' });
    const body = shopPage({ body: '<p>Сб 10:00</p>' });
    expect(businessSignalsOf(homeContext(footer)).hours.status).toBe('found');
    expect(businessSignalsOf(homeContext(body)).hours).toEqual({ status: 'not-found' });
  });

  it('takes a single time in body copy that a schedule phrase introduces', () => {
    expect(statesHours('Графік роботи: Пн 10:00')).toBe(true);
  });
});

describe('review 2: a bare round-the-clock word split from its sentence', () => {
  it.each([
    '<p>Підтримка <span>24/7</span></p>',
    '<ul><li><b>Support</b> <span>24/7</span></li></ul>',
    '<div><div>Підтримка</div><div>24/7</div></div>',
    // Review 3: wrappers between the word and its sentence.
    '<p>Підтримка <b><span>24/7</span></b></p>',
    '<div class="item"><div class="label">Підтримка</div><div class="value"><span>24/7</span></div></div>',
    '<ul><li>Support <a href="/help"><span>24/7</span></a></li></ul>',
    '<p>Замовлення приймаємо <strong><span>цілодобово</span></strong></p>',
  ])('does not take the footer support line %s as hours', (footer) => {
    const page = shopPage({ footer });
    expect(businessSignalsOf(homeContext(page)).hours).toEqual({ status: 'not-found' });
  });

  it.each(['<p>Щодня, цілодобово</p>', '<p>Daily 24/7</p>', '<p><b><span>24/7</span></b></p>'])(
    'takes the footer schedule %s',
    (footer) => {
      const page = shopPage({ footer });
      expect(businessSignalsOf(homeContext(page)).hours.status).toBe('found');
    },
  );

  it('takes a footer schedule label and value in sibling elements', () => {
    const page = shopPage({ footer: '<div><div>Графік роботи</div><div>24/7</div></div>' });
    expect(businessSignalsOf(homeContext(page)).hours).toEqual({
      status: 'found',
      items: [{ source: 'text', pageUrl: HOME_URL }],
    });
  });
});
