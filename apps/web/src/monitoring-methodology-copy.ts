// How monitoring measures, in each interface language. Every sentence here states what the
// product does; change it only together with the behaviour it describes. Counts that differ
// by plan are passed in from the offer, never written here.

import type { Language } from './i18n';

export interface MethodPoint {
  readonly term: string;
  readonly body: string;
}

export interface MethodGroup {
  readonly title: string;
  readonly points: readonly MethodPoint[];
}

export interface MonitoringMethodologyCopy {
  readonly heading: string;
  readonly evidence: string;
  /** The plan-dependent Claude point and then `unmeasured` close this group. */
  readonly asking: MethodGroup;
  readonly unmeasured: MethodPoint;
  readonly reading: MethodGroup;
  readonly acting: MethodGroup;
  readonly data: MethodGroup;
  readonly claudeTerm: string;
  readonly claudeCount: (count: number, tier: string) => string;
  readonly claudeBody: (tiers: string, counts: string) => string;
  readonly privacyLink: string;
}

export const monitoringMethodologyCopy: Readonly<Record<Language, MonitoringMethodologyCopy>> = {
  en: {
    heading: 'How AI visibility monitoring measures',
    evidence: 'Every figure carries its assistant and its dates.',
    asking: {
      title: 'Which assistants we ask, and how',
      points: [
        {
          term: 'How we ask.',
          body: 'Your questions go to the official APIs of the assistants, never to their consumer apps. ChatGPT, Perplexity and Claude answer with web search. Each question is one request to each assistant (one more if a weekly answer flips, see Stability). We ask ChatGPT and Claude for a single web search per answer. Perplexity uses its fast search mode.',
        },
        {
          term: 'Without personalisation.',
          body: 'No account, chat history or location is attached beyond what the question itself says. Requests are sent from our servers in the EU.',
        },
        {
          term: 'Gemini without search.',
          body: 'Gemini answers from model knowledge without web search, because Google’s terms do not allow storing or analysing search-grounded results. It has its own panel and is not part of the headline figure.',
        },
      ],
    },
    unmeasured: {
      term: 'Not measured.',
      body: 'Google AI Overviews and AI Mode: there is no official API.',
    },
    reading: {
      title: 'How the answers are counted',
      points: [
        {
          term: 'Trend and share, not one person’s screen.',
          body: 'Answers differ between runs and between people. We show the share of answers that name you over the last 4 ISO weeks (UTC), share of voice against competitors, position and trend.',
        },
        {
          term: 'Stability.',
          body: 'If a weekly answer flips compared with the week before, we ask once more and the majority counts. A flip that could not be asked again is marked “not re-checked”. Monthly results and the free snapshot are single observations and are labelled so. A change of an assistant’s model is marked on the chart.',
        },
        { term: 'Headline figure.', body: '“AI visibility” is ChatGPT and Perplexity together.' },
        {
          term: 'Directories.',
          body: 'A directory is marked “Not found in answers” when the answers cited no page on it with your business name or domain in the page’s address or title (for Google Business Profile and Bing Places, only a business profile or place page counts). If our weekly check found a link to it on your site, it is marked “Linked from your site” instead. Neither mark means you are not listed.',
        },
      ],
    },
    acting: {
      title: 'What you get from it',
      points: [
        {
          term: 'Weekly site health check.',
          body: 'Public pages only: the home page and up to 10 key pages, at most 25 requests, and no AI assistants. Response time is measured weekly from our check location. If our check is blocked, we say that our check was blocked; visitors may be fine.',
        },
        {
          term: 'Notifications.',
          body: 'Site health problems are sent as alerts by email while “Alert emails” is on, and also in Telegram when a chat is linked and the “Telegram messages” switch is on. A weekly digest is sent on Monday at 12:00 UTC by email while “Weekly digest” is on, and also in Telegram when the chat is linked and both the “Telegram messages” switch and the weekly digest are on. Unsubscribing from the digest stops both. Emails carry your site, numbers, dates, your own question texts and links into the app; Telegram messages carry less. Neither includes answer text, names of other businesses or pages found in answers; a directory from our own list, such as Doc.ua or Prom.ua, may be named in the email digest. The details are in the app and, on plans with a report, in the PDF.',
        },
        {
          term: 'What to fix and drafts.',
          body: 'Drafts are suggestions: check every fact before publishing. llms.txt is a proposed convention that no assistant has confirmed using. FAQ markup comes with no rich-result promise. Before-and-after figures are dated, show how many answers they rest on and never claim a cause.',
        },
        {
          term: 'Monthly scan.',
          body: 'The subscription’s monthly scan has its own limit of assistant requests, and we ask for a single search in each. The reports screen shows that limit.',
        },
      ],
    },
    data: {
      title: 'Your data',
      points: [
        {
          term: 'How long it is kept.',
          body: 'Answer text is kept 12 months, numbers longer. Deleting your account deletes your monitoring data; what is kept after deletion is listed in the privacy policy.',
        },
      ],
    },
    claudeTerm: 'Claude monthly.',
    claudeCount: (count, tier) => `${count} on ${tier}`,
    claudeBody: (tiers, counts) =>
      `On ${tiers}, Claude with web search answers your priority questions once a month (${counts}). The remaining questions are asked monthly on the weekly assistants.`,
    privacyLink: 'Privacy policy',
  },
  uk: {
    heading: 'Як вимірює моніторинг видимості в ШІ',
    evidence: 'Біля кожної цифри вказано асистента й дати.',
    asking: {
      title: 'Яких асистентів і як ми запитуємо',
      points: [
        {
          term: 'Як ми запитуємо.',
          body: 'Ваші запитання йдуть в офіційні API асистентів, а не в їхні застосунки для людей. ChatGPT, Perplexity і Claude відповідають із пошуком в інтернеті. Кожне запитання — це один запит до кожного асистента (ще один, якщо щотижнева відповідь змінилася, див. «Стабільність»). ChatGPT і Claude ми просимо робити один пошук на відповідь. Perplexity працює у своєму швидкому режимі пошуку.',
        },
        {
          term: 'Без персоналізації.',
          body: 'Жодного облікового запису, історії чи місця розташування понад те, що сказано в самому запитанні. Запити надсилаються з наших серверів у ЄС.',
        },
        {
          term: 'Gemini без пошуку.',
          body: 'Gemini відповідає зі знань моделі без пошуку в інтернеті, бо умови Google не дозволяють зберігати чи аналізувати результати з пошуком. Він має окрему панель і не входить у головний показник.',
        },
      ],
    },
    unmeasured: {
      term: 'Не вимірюємо.',
      body: 'Google AI Overviews і AI Mode: офіційного API немає.',
    },
    reading: {
      title: 'Як рахуємо відповіді',
      points: [
        {
          term: 'Тренд і частка, а не екран однієї людини.',
          body: 'Відповіді відрізняються між запусками й між людьми. Ми показуємо частку відповідей, що називають вас, за останні 4 ISO-тижні (UTC), частку голосу відносно конкурентів, позицію й тренд.',
        },
        {
          term: 'Стабільність.',
          body: 'Якщо щотижнева відповідь змінилася порівняно з минулим тижнем, ми запитуємо ще раз і рахуємо більшість. Зміну, яку не вдалося перепитати, позначено «без повторної перевірки». Щомісячні результати й безкоштовний зріз — це одноразові спостереження, і вони так позначені. Зміну моделі асистента позначено на графіку.',
        },
        { term: 'Головний показник.', body: '«Видимість у ШІ» — це ChatGPT і Perplexity разом.' },
        {
          term: 'Каталоги.',
          body: 'Якщо відповіді не посилалися на жодну сторінку каталогу, в адресі або заголовку якої є назва вашого бізнесу чи домен (для Google Business Profile та Bing Places враховується лише сторінка профілю бізнесу або місця), каталог позначається «Не знайдено у відповідях», а якщо наша щотижнева перевірка знайшла на вашому сайті посилання на нього — «Є посилання з вашого сайту»; жодна з цих позначок не означає, що вас там немає.',
        },
      ],
    },
    acting: {
      title: 'Що ви з цього отримуєте',
      points: [
        {
          term: 'Щотижнева перевірка стану сайту.',
          body: 'Лише публічні сторінки: головна й до 10 ключових сторінок, не більше 25 запитів і без асистентів ШІ. Час відповіді вимірюється щотижня з нашої точки перевірки. Якщо нашу перевірку заблоковано, ми так і кажемо: заблоковано нашу перевірку; у відвідувачів може все працювати.',
        },
        {
          term: 'Сповіщення.',
          body: 'Про проблеми зі станом сайту попереджаємо листом, коли ввімкнено «Листи-попередження», а в Telegram — коли чат підключено і ввімкнено перемикач «Повідомлення в Telegram». Щотижневий дайджест надходить у понеділок о 12:00 UTC на пошту, коли ввімкнено «Щотижневий дайджест», а також у Telegram, коли чат підключено й увімкнено і перемикач «Повідомлення в Telegram», і щотижневий дайджест. Відписка від дайджесту зупиняє обидва. Листи містять ваш сайт, цифри, дати, тексти ваших власних запитань і посилання в застосунок; повідомлення в Telegram містять менше. Ні там, ні там немає тексту відповідей, назв інших компаній чи сторінок, знайдених у відповідях; каталог із нашого власного списку, як-от Doc.ua чи Prom.ua, може бути названий у листі з дайджестом. Деталі — у застосунку, а на тарифах зі звітом і в PDF.',
        },
        {
          term: 'Що виправити і чернетки.',
          body: 'Чернетки — це пропозиції: перевірте кожен факт перед публікацією. llms.txt — запропонований формат, використання якого не підтвердив жоден асистент. Розмітка FAQ не обіцяє розширеного результату в пошуку. Цифри «до і після» мають дати, показують, на скількох відповідях вони ґрунтуються, і ніколи не стверджують причину.',
        },
        {
          term: 'Щомісячна перевірка.',
          body: 'Щомісячна перевірка за підпискою має власний ліміт запитів до асистентів, і в кожному ми просимо один пошук. Цей ліміт показано на екрані звітів.',
        },
      ],
    },
    data: {
      title: 'Ваші дані',
      points: [
        {
          term: 'Скільки зберігаємо.',
          body: 'Текст відповідей зберігаємо 12 місяців, цифри — довше. Видалення облікового запису видаляє ваші дані моніторингу; що зберігається після видалення, перелічено в політиці конфіденційності.',
        },
      ],
    },
    claudeTerm: 'Claude щомісяця.',
    claudeCount: (count, tier) => `${count} на ${tier}`,
    claudeBody: (tiers, counts) =>
      `На тарифах ${tiers} Claude з пошуком в інтернеті раз на місяць відповідає на ваші пріоритетні запитання (${counts}). Решту запитань щомісяця ставимо тим самим асистентам, що й щотижня.`,
    privacyLink: 'Політика конфіденційності',
  },
  ru: {
    heading: 'Как измеряет мониторинг видимости в ИИ',
    evidence: 'У каждой цифры указаны ассистент и даты.',
    asking: {
      title: 'Каких ассистентов и как мы спрашиваем',
      points: [
        {
          term: 'Как мы спрашиваем.',
          body: 'Ваши вопросы идут в официальные API ассистентов, а не в их приложения для людей. ChatGPT, Perplexity и Claude отвечают с поиском в интернете. Каждый вопрос — это один запрос к каждому ассистенту (ещё один, если еженедельный ответ изменился, см. «Стабильность»). У ChatGPT и Claude мы запрашиваем один поиск на ответ. Perplexity работает в своём быстром режиме поиска.',
        },
        {
          term: 'Без персонализации.',
          body: 'Никакого аккаунта, истории или местоположения сверх того, что сказано в самом вопросе. Запросы отправляются с наших серверов в ЕС.',
        },
        {
          term: 'Gemini без поиска.',
          body: 'Gemini отвечает из знаний модели без поиска в интернете, потому что условия Google не разрешают хранить и анализировать результаты с поиском. У него отдельная панель, и он не входит в главный показатель.',
        },
      ],
    },
    unmeasured: {
      term: 'Что не измеряем.',
      body: 'Google AI Overviews и AI Mode: официального API нет.',
    },
    reading: {
      title: 'Как считаем ответы',
      points: [
        {
          term: 'Тренд и доля, а не экран одного человека.',
          body: 'Ответы различаются между запусками и между людьми. Мы показываем долю ответов, называющих вас, за последние 4 ISO-недели (UTC), долю голоса относительно конкурентов, позицию и тренд.',
        },
        {
          term: 'Стабильность.',
          body: 'Если еженедельный ответ изменился по сравнению с прошлой неделей, мы спрашиваем ещё раз и считаем большинство. Изменение, которое не удалось переспросить, помечено «без повторной проверки». Ежемесячные результаты и бесплатный срез — это однократные наблюдения, и они так помечены. Смена модели ассистента отмечена на графике.',
        },
        {
          term: 'Главный показатель.',
          body: '«Видимость в ИИ» — это ChatGPT и Perplexity вместе.',
        },
        {
          term: 'Каталоги.',
          body: 'Если ответы не ссылались ни на одну страницу каталога, в адресе или заголовке которой есть название вашего бизнеса или домен (для Google Business Profile и Bing Places учитывается только страница профиля бизнеса или места), каталог помечается «Не найдено в ответах», а если наша еженедельная проверка нашла на вашем сайте ссылку на него — «Есть ссылка с вашего сайта»; ни одна из этих пометок не означает, что вас там нет.',
        },
      ],
    },
    acting: {
      title: 'Что вы из этого получаете',
      points: [
        {
          term: 'Еженедельная проверка состояния сайта.',
          body: 'Только публичные страницы: главная и до 10 ключевых страниц, не больше 25 запросов и без ИИ-ассистентов. Время ответа измеряется еженедельно из нашей точки проверки. Если нашу проверку заблокировали, мы так и говорим: заблокирована наша проверка; у посетителей всё может работать.',
        },
        {
          term: 'Уведомления.',
          body: 'О проблемах с состоянием сайта предупреждаем письмом, когда включены «Письма-предупреждения», а в Telegram — когда чат подключён и включён переключатель «Сообщения в Telegram». Еженедельный дайджест приходит в понедельник в 12:00 UTC на почту, когда включён «Еженедельный дайджест», а также в Telegram, когда чат подключён и включены и переключатель «Сообщения в Telegram», и еженедельный дайджест. Отписка от дайджеста останавливает оба. Письма содержат ваш сайт, цифры, даты, тексты ваших собственных вопросов и ссылки в приложение; сообщения в Telegram содержат меньше. Ни там, ни там нет текста ответов, названий других компаний или страниц, найденных в ответах; каталог из нашего собственного списка, например Doc.ua или Prom.ua, может быть назван в письме с дайджестом. Подробности — в приложении, а на тарифах с отчётом и в PDF.',
        },
        {
          term: 'Что исправить и черновики.',
          body: 'Черновики — это предложения: проверьте каждый факт перед публикацией. llms.txt — предложенный формат, использование которого не подтвердил ни один ассистент. Разметка FAQ не обещает расширенного результата в поиске. Цифры «до и после» датированы, показывают, на скольких ответах они основаны, и никогда не утверждают причину.',
        },
        {
          term: 'Ежемесячная проверка.',
          body: 'У ежемесячной проверки по подписке свой лимит запросов к ассистентам, и в каждом мы запрашиваем один поиск. Этот лимит показан на экране отчётов.',
        },
      ],
    },
    data: {
      title: 'Ваши данные',
      points: [
        {
          term: 'Сколько храним.',
          body: 'Текст ответов храним 12 месяцев, цифры — дольше. Удаление аккаунта удаляет ваши данные мониторинга; что сохраняется после удаления, перечислено в политике конфиденциальности.',
        },
      ],
    },
    claudeTerm: 'Claude ежемесячно.',
    claudeCount: (count, tier) => `${count} на ${tier}`,
    claudeBody: (tiers, counts) =>
      `На тарифах ${tiers} Claude с поиском в интернете раз в месяц отвечает на ваши приоритетные вопросы (${counts}). Остальные вопросы каждый месяц задаём тем же ассистентам, что и еженедельно.`,
    privacyLink: 'Политика конфиденциальности',
  },
};
