import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Language } from './i18n';
import { settingsCopy } from './monitoring/alerts-copy';
import { dashboardCopy } from './monitoring/dashboard-copy';
import { MonitoringMethodology, MonitoringMethodologyBlock } from './MonitoringMethodology';
import { monitoringMethodologyCopy } from './monitoring-methodology-copy';
import { resetPublicPrices } from './public-prices';
import type { MonitoringOffers } from './use-monitoring-offers';

const SAMPLE_PATH = '../api/src/billing-http/fixtures/prices-monitoring.sample.json';
const sample = JSON.parse(readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8')) as {
  readonly subscriptions: MonitoringOffers;
};

// PLAN-9 §5, one entry per point and in its order, each with words only that point says.
const REQUIRED: Readonly<Record<Language, readonly (readonly string[])[]>> = {
  en: [
    [
      'official APIs of the assistants, never to their consumer apps',
      'We ask ChatGPT and Claude for a single web search per answer',
      'Perplexity uses its fast search mode',
      'one more if a weekly answer flips',
    ],
    ['No account, chat history or location is attached', 'servers in the EU'],
    ['share of answers that name you over the last 4 ISO weeks (UTC)', 'position and trend'],
    ['we ask once more and the majority counts', 'single observations'],
    ['Gemini answers from model knowledge without web search', 'not part of the headline'],
    ['Claude with web search answers your priority questions once a month'],
    ['“AI visibility” is ChatGPT and Perplexity together'],
    ['the home page and up to 10 key pages, at most 25 requests', 'our check was blocked'],
    [
      'on Monday at 12:00 UTC',
      'when a chat is linked and the “Telegram messages” switch is on',
      'Telegram messages carry less',
      'Neither includes answer text, names of other businesses',
    ],
    ['check every fact before publishing', 'no rich-result promise', 'never claim a cause'],
    [
      'A directory is marked “Not found in answers” when the answers cited no page on it with your business name or domain in the page’s address or title',
      '(for Google Business Profile and Bing Places, only a business profile or place page counts)',
      'If our weekly check found a link to it on your site, it is marked “Linked from your site” instead.',
      'Neither mark means you are not listed.',
    ],
    [
      'The subscription’s monthly scan has its own limit of assistant requests. The reports screen shows that limit.',
    ],
    ['Google AI Overviews and AI Mode: there is no official API'],
    ['Answer text is kept 12 months', 'Deleting your account deletes your monitoring data'],
  ],
  uk: [
    [
      'офіційні API асистентів, а не в їхні застосунки',
      'ChatGPT і Claude ми просимо робити один пошук на відповідь',
      'Perplexity працює у своєму швидкому режимі пошуку',
      'ще один, якщо щотижнева відповідь змінилася',
    ],
    ['Жодного облікового запису, історії чи місця розташування', 'з наших серверів у ЄС'],
    ['частку відповідей, що називають вас, за останні 4 ISO-тижні (UTC)', 'позицію й тренд'],
    ['ми запитуємо ще раз і рахуємо більшість', 'одноразові спостереження'],
    ['Gemini відповідає зі знань моделі без пошуку', 'не входить у головний показник'],
    ['Claude з пошуком в інтернеті раз на місяць відповідає'],
    ['«Видимість у ШІ» — це ChatGPT і Perplexity разом'],
    ['головна й до 10 ключових сторінок, не більше 25 запитів', 'заблоковано нашу перевірку'],
    [
      'у понеділок о 12:00 UTC',
      'коли чат підключено і ввімкнено перемикач «Повідомлення в Telegram»',
      'повідомлення в Telegram містять менше',
      'немає тексту відповідей, назв інших компаній',
    ],
    ['перевірте кожен факт', 'не обіцяє розширеного результату', 'не стверджують причину'],
    [
      'не посилалися на жодну сторінку каталогу, в адресі або заголовку якої є назва вашого бізнесу чи домен',
      '(для Google Business Profile та Bing Places враховується лише сторінка профілю бізнесу або місця)',
      'позначається «Не знайдено у відповідях»',
      'а якщо наша щотижнева перевірка знайшла на вашому сайті посилання на нього — «Є посилання з вашого сайту».',
      'Жодна з цих позначок не означає, що вас там немає.',
    ],
    [
      'Щомісячна перевірка за підпискою має власний ліміт запитів до асистентів. Цей ліміт показано на екрані звітів.',
    ],
    ['Google AI Overviews і AI Mode: офіційного API немає'],
    ['Текст відповідей зберігаємо 12 місяців', 'Видалення облікового запису видаляє ваші дані'],
  ],
  ru: [
    [
      'официальные API ассистентов, а не в их приложения',
      'У ChatGPT и Claude мы запрашиваем один поиск на ответ',
      'Perplexity работает в своём быстром режиме поиска',
      'ещё один, если еженедельный ответ изменился',
    ],
    ['Никакого аккаунта, истории или местоположения', 'с наших серверов в ЕС'],
    ['долю ответов, называющих вас, за последние 4 ISO-недели (UTC)', 'позицию и тренд'],
    ['мы спрашиваем ещё раз и считаем большинство', 'однократные наблюдения'],
    ['Gemini отвечает из знаний модели без поиска', 'не входит в главный показатель'],
    ['Claude с поиском в интернете раз в месяц отвечает'],
    ['«Видимость в ИИ» — это ChatGPT и Perplexity вместе'],
    ['главная и до 10 ключевых страниц, не больше 25 запросов', 'заблокирована наша проверка'],
    [
      'в понедельник в 12:00 UTC',
      'когда чат подключён и включён переключатель «Сообщения в Telegram»',
      'сообщения в Telegram содержат меньше',
      'нет текста ответов, названий других компаний',
    ],
    ['проверьте каждый факт', 'не обещает расширенного результата', 'не утверждают причину'],
    [
      'не ссылались ни на одну страницу каталога, в адресе или заголовке которой есть название вашего бизнеса или домен',
      '(для Google Business Profile и Bing Places учитывается только страница профиля бизнеса или места)',
      'помечается «Не найдено в ответах»',
      'а если наша еженедельная проверка нашла на вашем сайте ссылку на него — «Есть ссылка с вашего сайта».',
      'Ни одна из этих пометок не означает, что вас там нет.',
    ],
    [
      'У ежемесячной проверки по подписке свой лимит запросов к ассистентам. Этот лимит показан на экране отчётов.',
    ],
    ['Google AI Overviews и AI Mode: официального API нет'],
    ['Текст ответов храним 12 месяцев', 'Удаление аккаунта удаляет ваши данные'],
  ],
};

const FORBIDDEN = [
  /guarantee/i,
  /гарант/i,
  /you are not listed on/i,
  /вас немає в каталозі|вас нет в каталоге/i,
  /one search per question/i,
  /trial|пробн/i,
  // Gemini is asked without search; no sentence may say otherwise.
  /Gemini[^.]*(?<!without )web search/i,
  /Gemini[^.]*(?<!без )пошук(ом|у) в інтернеті/i,
  /Gemini[^.]*(?<!без )поиск(ом|а) в интернете/i,
  // Perplexity's fast mode may search more than once, so no sentence limits it to one.
  /Perplexity[^.]*\b(one|1|a single)( web)? search/i,
  /Perplexity[^.]*(один|одного|1) пошук/i,
  /Perplexity[^.]*(один|одного|1) поиск/i,
  // The monthly scan's limit also pays for work that runs no search, so no sentence claims one.
  /monthly (scan|check)[^.]*search/i,
  /місячн[^.]*(перевірк|скануванн)[^.]*пошук/i,
  /месячн[^.]*(проверк|сканировани)[^.]*поиск/i,
  /a single search in each|в кожному ми просимо|в каждом мы запрашиваем/i,
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetPublicPrices();
});

describe.each(['en', 'uk', 'ru'] as const)('the methodology block in %s', (language) => {
  const show = () => {
    const page = render(
      <MonitoringMethodologyBlock language={language} offers={sample.subscriptions} id="method" />,
    );
    return page.container.textContent ?? '';
  };

  it('states every point of how it measures', () => {
    const text = show();
    expect(REQUIRED[language]).toHaveLength(14);
    for (const phrase of REQUIRED[language].flat()) expect(text).toContain(phrase);
  });

  it('names the two directory marks as the dashboard does', () => {
    const { directoryMissing, directoryLinked } = dashboardCopy[language];
    const text = show();
    for (const label of [directoryMissing, directoryLinked]) {
      expect(text).toContain(language === 'en' ? `“${label}”` : `«${label}»`);
    }
  });

  it('names the Telegram switch as the notification settings do, both times', () => {
    const label = settingsCopy[language].telegramLabel;
    const quoted = language === 'en' ? `“${label}”` : `«${label}»`;
    expect(show().split(quoted)).toHaveLength(3);
  });

  it('closes the asking group with what is not measured, after Claude', () => {
    show();
    const { asking, claudeTerm, unmeasured } = monitoringMethodologyCopy[language];
    const group = screen.getByRole('heading', { name: asking.title }).parentElement!;
    const terms = [...group.querySelectorAll('li > strong')].map((term) => term.textContent);
    expect(terms.slice(-2)).toEqual([claudeTerm, unmeasured.term]);
  });

  it('calls the monthly scan monthly, not full', () => {
    const terms = { en: 'Monthly scan.', uk: 'Щомісячна перевірка.', ru: 'Ежемесячная проверка.' };
    show();
    expect(screen.getByText(terms[language], { selector: 'strong' })).toBeInTheDocument();
  });

  it('says which assistants are asked in the heading of that group', () => {
    const titles = {
      en: 'Which assistants we ask, and how',
      uk: 'Яких асистентів і як ми запитуємо',
      ru: 'Каких ассистентов и как мы спрашиваем',
    };
    show();
    expect(screen.getByRole('heading', { level: 3, name: titles[language] })).toBeInTheDocument();
  });

  // Written with the labels of the notification settings: nothing is sent with its switch off.
  it('says which setting each email and digest depends on', () => {
    const said = {
      en: [
        'sent as alerts by email while “Alert emails” is on',
        'at 12:00 UTC by email while “Weekly digest” is on',
        'both the “Telegram messages” switch and the weekly digest are on',
      ],
      uk: [
        'листом, коли ввімкнено «Листи-попередження»',
        'на пошту, коли ввімкнено «Щотижневий дайджест»',
        'увімкнено і перемикач «Повідомлення в Telegram», і щотижневий дайджест.',
      ],
      ru: [
        'письмом, когда включены «Письма-предупреждения»',
        'на почту, когда включён «Еженедельный дайджест»',
        'и переключатель «Сообщения в Telegram», и еженедельный дайджест.',
      ],
    };
    const text = show();
    for (const phrase of said[language]) expect(text).toContain(phrase);
    const { alertsLabel, digestLabel } = settingsCopy[language];
    expect(text).toContain(alertsLabel);
    expect(text).toContain(digestLabel);
  });

  // A provider may search more often than it is asked to, so no sentence limits what it does.
  it('says what we ask of the search, not what the assistant does', () => {
    expect(show()).not.toMatch(/at most one|не більше одного|не больше одного/);
  });

  // Telegram messages name no directory; only the email digest does.
  it('says a directory of ours may be named in the email digest only', () => {
    const said = {
      en: 'a directory from our own list, such as Doc.ua or Prom.ua, may be named in the email digest.',
      uk: 'каталог із нашого власного списку, як-от Doc.ua чи Prom.ua, може бути названий у листі з дайджестом.',
      ru: 'каталог из нашего собственного списка, например Doc.ua или Prom.ua, может быть назван в письме с дайджестом.',
    };
    expect(show()).toContain(said[language]);
  });

  it('calls the monthly check of the subscription what the plans call it', () => {
    const said = {
      en: 'The subscription’s monthly scan has its own limit of assistant requests. The reports screen shows that limit.',
      uk: 'Щомісячна перевірка за підпискою має власний ліміт запитів до асистентів. Цей ліміт показано на екрані звітів.',
      ru: 'У ежемесячной проверки по подписке свой лимит запросов к ассистентам. Этот лимит показан на экране отчётов.',
    };
    expect(show()).toContain(said[language]);
    // The whole body of the point, so that no claim can be added to it.
    const bodies = monitoringMethodologyCopy[language].acting.points.map((point) => point.body);
    expect(bodies).toContain(said[language]);
  });

  it('groups the points under headings of their own', () => {
    show();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    const { asking, reading, acting, data } = monitoringMethodologyCopy[language];
    expect(headings).toEqual([asking.title, reading.title, acting.title, data.title]);
    for (const item of screen.getAllByRole('listitem')) {
      expect(item.firstElementChild?.tagName).toBe('STRONG');
      expect(item.lastElementChild?.tagName).toBe('SPAN');
    }
  });

  it('promises nothing it cannot show', () => {
    const text = show();
    for (const pattern of FORBIDDEN) {
      expect(text).not.toMatch(pattern);
    }
  });

  it('takes the Claude question counts from the offer', () => {
    const copy = monitoringMethodologyCopy[language];
    expect(show()).toContain(copy.claudeCount(25, 'Pro'));
    expect(document.body.textContent).toContain(copy.claudeCount(100, 'Agency'));
    expect(document.body.textContent).not.toContain(copy.claudeCount(0, 'Monitor'));
  });
});

it.each([
  ['en', 'On Pro and Agency, Claude with web search'],
  ['uk', 'На тарифах Pro і Agency Claude з пошуком'],
  ['ru', 'На тарифах Pro и Agency Claude с поиском'],
] as const)('joins the plans that ask Claude as a sentence reads, in %s', (language, sentence) => {
  render(
    <MonitoringMethodologyBlock language={language} offers={sample.subscriptions} id="method" />,
  );
  expect(document.body.textContent).toContain(sentence);
});

it('keeps llms.txt and FAQ markup as suggestions without a promise', () => {
  render(<MonitoringMethodologyBlock language="en" offers={sample.subscriptions} id="method" />);
  const text = document.body.textContent ?? '';
  expect(text).toContain('llms.txt is a proposed convention that no assistant has confirmed using');
  expect(text).toContain('FAQ markup comes with no rich-result promise');
});

it('draws the /checks block only once the offer says monitoring exists', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ success: true, data: sample, error: null })),
  );
  render(<MonitoringMethodology language="en" />);
  expect(screen.queryByRole('heading')).toBeNull();
  expect(
    await screen.findByRole('heading', { name: monitoringMethodologyCopy.en.heading }),
  ).toBeInTheDocument();
});
