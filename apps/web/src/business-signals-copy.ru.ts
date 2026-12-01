// The Russian half of "What a customer can find on your site".
//
// Chrome, so it is written rather than taken from Ukrainian (report-language.ts):
// headings, status words and the sentences around the links. The links
// themselves come from the scan. The same rule as the other halves: it reports
// what the pages we read showed, never that the business lacks something.

import type { BusinessSignalsCopy } from './business-signals-copy';
import { takesRuSingular } from './i18n.ru.grammar';

/** Genitive after «среди», with the relative pronoun agreeing: «1 страницы, которую», «5 страниц, которые». */
const ruAmongRead = (count: number): string =>
  takesRuSingular(count)
    ? `Среди ${count} страницы, которую мы прочитали`
    : `Среди ${count} страниц, которые мы прочитали`;

/** Prepositional after «на»: «на 1 странице, которую», «на 5 страницах, которые». */
const ruOnRead = (count: number): string =>
  takesRuSingular(count)
    ? `На ${count} странице, которую мы прочитали`
    : `На ${count} страницах, которые мы прочитали`;

export const russianBusinessSignalsCopy: BusinessSignalsCopy = {
  heading: 'Что клиент найдёт на вашем сайте',
  lead: (pagesRead) =>
    `${ruOnRead(pagesRead)}, клиент видит, где следить за бизнесом, как с ним связаться, когда он работает и публикует ли он статьи. Это наблюдения, а не проверки с оценкой.`,
  statusFound: 'Найдено',
  statusNotFound: 'Не найдено',
  statusNotChecked: 'Не проверено',
  titles: {
    socialProfiles: 'Профили в соцсетях',
    messengers: 'Чаты в мессенджерах',
    contactChannels: 'Способы связаться',
    hours: 'Часы работы',
    blog: 'Блог или статьи',
  },
  notFound: {
    socialProfiles: (pages) =>
      `${ruAmongRead(pages)}, мы не нашли ссылок на собственные профили бизнеса в соцсетях.`,
    messengers: (pages) =>
      `${ruAmongRead(pages)}, мы не нашли ссылок на чат в Telegram, Viber, WhatsApp или Messenger.`,
    contactChannels: (pages) =>
      `${ruAmongRead(pages)}, мы не нашли телефона, электронной почты, формы связи или чата.`,
    hours: (pages) => `${ruAmongRead(pages)}, мы не нашли часов работы.`,
    blog: (pages) => `${ruAmongRead(pages)}, мы не нашли блога или раздела со статьями.`,
  },
  notCheckedReasons: {
    'homepage-unreadable':
      'Нам не удалось прочитать главную страницу, поэтому мы не можем сказать, есть ли это на сайте.',
    'single-page':
      'Эта проверка прочитала только одну страницу, а этого мало, чтобы сказать, есть ли это на сайте.',
    'unread-candidates': 'Часть страниц, где это может быть, в этой проверке не прочитана.',
    'not-rendered':
      'Часть сайта строят скрипты, которые эта проверка не запускала, поэтому это может быть там, где мы не видели.',
    'hub-not-opened':
      'Сайт ссылается на страницу со ссылками (например, Linktree), которую мы не открывали; чаты могут быть указаны там.',
    'unattributed-links':
      'Мы нашли такие ссылки, но ничто на прочитанных страницах не показывает, что они принадлежат бизнесу. Проверьте их самостоятельно.',
  },
  notCheckedUnknown: 'Эта проверка не смогла это проверить.',
  foundOn: 'найдено на',
  channels: {
    phone: 'Телефон',
    email: 'Электронная почта',
    'contact-form': 'Форма связи',
    'chat-widget': 'Чат на сайте',
    messenger: 'Чат в мессенджере',
  },
  hoursSources: {
    text: 'указано на странице',
    'structured-data': 'указано в данных страницы для поисковых систем',
  },
  hubNote: 'Страница со ссылками, которую мы не открывали, поэтому не знаем, какие профили на ней:',
  // «Статей … : N» sidesteps the verb's agreement with 1, 2–4 and 5+.
  blogOnSite: (articles) => `Статей на странице со списком: ${articles}.`,
  blogNewestDate: (date) => `Самая новая дата, которую мы нашли: ${date}.`,
  blogNoDate: 'Нам не удалось прочитать дату публикации.',
  blogExternal: 'Сайт ссылается на блог, размещённый в другом месте:',
};
