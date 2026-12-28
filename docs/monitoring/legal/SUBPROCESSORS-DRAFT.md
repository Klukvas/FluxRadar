DRAFT. Not published. Publishing is the owner's step (OWNER-QUEUE 14).

# DRAFT — not published, needs owner review: subprocessors for monitoring

A change list against section `privacy-providers` of `apps/web/src/legal/PrivacyPolicy.tsx` (and `PrivacyPolicy.ru.tsx`). Nothing here is live. "Since" is the day monitoring is switched on in production; the owner fills in the date. The AI providers and Telegram in the table receive nothing for monitoring while `MONITORING_ENABLED` is off.

<!--
Code references: paths are relative to apps/api/src/ unless they start with apps/, packages/ or docs/.
The uk and ru tables state the same facts as the en table, so references are given once.
Line numbers are those of commit 7dc7bc83 (the monitoring branch with the snapshot API, prices and web
pages merged).
Processing locations of the AI providers and of Telegram are not recorded in the code or in docs/monitoring/FACTS.md,
so no country is claimed for them; the current policy's international-processing wording applies.
-->

## en

| Name | Purpose | Data sent | Location and terms | Since |
|---|---|---|---|---|
| OpenAI | ChatGPT answers with web search (monitoring and free snapshot); extraction of names and sources from the answers of every assistant asked, Perplexity included; question suggestions; writing the snapshot questions; FAQ drafts; monthly full scans, as one-time audits <!-- packages/ai/src/monitoring-consent.ts:80-93; packages/ai/src/types.ts:21; monitoring/runs/engine-requests.ts:221-282; monitoring/questions/generate.ts:81-115; monitoring/snapshot/snapshot-ask.ts:59-108, :156-178; monitoring/drafts/prompts.ts:48-58, :127-142; apps/web/src/monitoring/subscription-copy-en.ts:88 --> | your question texts; answer texts of the assistants; for suggestions and snapshot questions: industry, region, services, audience, business description; for FAQ drafts: brand name, site address, niche, city, services, question texts, home page address and title; for scans, discovery and direct questions (direct ones name your brand or domain) | outside Ukraine; [API data controls](https://developers.openai.com/api/docs/guides/your-data) (abuse logs up to 30 days) <!-- docs/monitoring/FACTS.md:234 --> | [launch date] |
| Perplexity | answers with web search (monitoring and free snapshot; no part in monthly full scans) <!-- packages/ai/src/monitoring-consent.ts:74-93; monitoring/runs/engine-requests.ts:27-32, :45-47, :221-238; packages/contracts/src/monitoring-snapshot.ts:10 --> | question texts only | outside Ukraine; [API terms](https://www.perplexity.ai/hub/legal/perplexity-api-terms-of-service) (no training on API data by default; zero data retention not default) <!-- docs/monitoring/FACTS.md:245-250 --> | [launch date] |
| Google (Gemini API) | answers from model knowledge, without Google Search (no part in monthly full scans) <!-- monitoring/runs/engines.ts:142-184; monitoring/runs/engine-requests.ts:45-47 --> | your question texts | outside Ukraine; [Gemini API terms](https://ai.google.dev/gemini-api/terms) | [launch date] |
| Anthropic | Claude answers priority questions monthly with web search (Pro and Agency); monthly audit and monthly full scans, including a check of the Claude and ChatGPT answers against your profile, tone included; one-time audits as today <!-- monitoring/runs/run-plan.ts:145-161; apps/web/src/monitoring/subscription-copy-en.ts:88; packages/ai/src/monitoring-consent.ts:80-93 --> | your question texts; your business profile and text from your public pages; answers it is asked to check; for scans, the data described for one-time audits | outside Ukraine; [commercial terms](https://www.anthropic.com/legal/commercial-terms) (no training) <!-- docs/monitoring/FACTS.md:237-238 --> | [launch date for monitoring; already used for audits] |
| Telegram | alerts and weekly digest, only if you link it; when you link it, Telegram sends us your chat id and username <!-- monitoring/telegram/link.ts:111-122; monitoring/telegram/sender.ts --> | chat id, message text (site, numbers, dates, app links) <!-- monitoring/telegram/messages.ts, monitoring/telegram/digest-message.ts --> | outside Ukraine; [Privacy Policy](https://telegram.org/privacy) | [launch date] |

### Existing processors, unchanged

Listed as in the current policy, section `privacy-providers`; monitoring adds these uses:

- **Creem** (Armitage Labs OÜ): recurring payments, plan changes, cancellations and refunds. It receives your account email, the plan or extra sites you chose and a random checkout reference. <!-- subscriptions/checkout.ts:162-172; subscriptions/creem-subscription-client.ts:479-486 -->
- **Resend**: monitoring alerts, the weekly digest (with your question texts and, at times, the name of a directory from our own list) and renewal reminders. <!-- email/mailer.ts:138; monitoring/alerts/digest-content.ts:5-8, :247-250; subscriptions/renewal-reminder.ts:19 -->
- **Hetzner** (Germany): hosting of monitoring data.
- Analytics and error reporting: as the current policy says.

### Public data sources, no personal data sent

National Bank of Ukraine and Narodowy Bank Polski: exchange rates, read by our server at fixed addresses and only while monitoring is switched on. <!-- billing-http/fx-cache.ts:18-20, :81-92; billing-http/creem-routes.ts:196-204 -->

## uk

| Назва | Мета | Які дані передаються | Розташування та умови | З якої дати |
|---|---|---|---|---|
| OpenAI | відповіді ChatGPT з вебпошуком (моніторинг і безкоштовний зріз); виділення назв і джерел з відповідей усіх асистентів, яких запитували, зокрема Perplexity; пропозиції запитань; складання запитань зрізу; чернетки FAQ; щомісячні повні сканування, як разові аудити | тексти запитань; тексти відповідей асистентів; для пропозицій і запитань зрізу: галузь, регіон, послуги, аудиторія, опис бізнесу; для FAQ: назва бренду, адреса сайту, ніша, місто, послуги, тексти запитань, адреса й заголовок головної сторінки; для сканувань — discovery-запитання та прямі запитання (прямі називають ваш бренд або домен) | поза Україною; API data controls (журнали зловживань до 30 днів) | [дата запуску] |
| Perplexity | відповіді з вебпошуком (моніторинг і безкоштовний зріз; у щомісячних повних скануваннях участі не бере) | лише тексти запитань | поза Україною; умови API (за замовчуванням не навчається на даних API; zero data retention, тобто режим без зберігання запитів і відповідей, не стандартний) | [дата запуску] |
| Google (Gemini API) | відповіді зі знань моделі, без Google Search (у щомісячних повних скануваннях участі не бере) | тексти запитань | поза Україною; Gemini API Terms | [дата запуску] |
| Anthropic | щомісячні відповіді Claude на пріоритетні запитання з вебпошуком (Pro та Agency); щомісячний аудит і щомісячні повні сканування, зокрема перевірка відповідей Claude і ChatGPT за вашим профілем, включно з тоном; разові аудити, як зараз | тексти запитань; профіль вашого бізнесу й текст ваших публічних сторінок; відповіді, які він перевіряє; для сканувань — дані, описані для разових аудитів | поза Україною; комерційні умови (без навчання) | [дата запуску моніторингу; для аудитів уже використовується] |
| Telegram | сповіщення та щотижневий дайджест, лише якщо ви його підключили; під час підключення Telegram передає нам ідентифікатор чату та імʼя користувача | ідентифікатор чату, текст повідомлення (сайт, цифри, дати, посилання) | поза Україною; Privacy Policy | [дата запуску] |

Наявні обробники без змін; для моніторингу: Creem — регулярні платежі, зміни плану, скасування й повернення (email акаунта, обраний план чи додаткові сайти й випадковий номер оплати); Resend — сповіщення, дайджест із вашими запитаннями (інколи з назвою каталогу з нашого власного списку) та нагадування про продовження; Hetzner (Німеччина) — хостинг. Аналітика та звіти про помилки — як у чинній Політиці. Публічні джерела даних без передавання персональних даних: Національний банк України та Narodowy Bank Polski (курси валют; наш сервер читає їх за фіксованими адресами й лише поки моніторинг увімкнено).

## ru

| Название | Цель | Какие данные передаются | Расположение и условия | С какой даты |
|---|---|---|---|---|
| OpenAI | ответы ChatGPT с веб-поиском (мониторинг и бесплатный срез); выделение названий и источников из ответов всех опрошенных ассистентов, включая Perplexity; предложения вопросов; составление вопросов среза; черновики FAQ; ежемесячные полные сканирования, как разовые аудиты | тексты вопросов; тексты ответов ассистентов; для предложений и вопросов среза: отрасль, регион, услуги, аудитория, описание бизнеса; для FAQ: название бренда, адрес сайта, ниша, город, услуги, тексты вопросов, адрес и заголовок главной страницы; для сканирований — discovery-вопросы и прямые вопросы (прямые называют ваш бренд или домен) | вне Украины; API data controls (журналы злоупотреблений до 30 дней) | [дата запуска] |
| Perplexity | ответы с веб-поиском (мониторинг и бесплатный срез; в ежемесячных полных сканированиях не участвует) | только тексты вопросов | вне Украины; условия API (по умолчанию не обучается на данных API; zero data retention, то есть режим без хранения запросов и ответов, не стандартный) | [дата запуска] |
| Google (Gemini API) | ответы из знаний модели, без Google Search (в ежемесячных полных сканированиях не участвует) | тексты вопросов | вне Украины; Gemini API Terms | [дата запуска] |
| Anthropic | ежемесячные ответы Claude на приоритетные вопросы с веб-поиском (Pro и Agency); ежемесячный аудит и ежемесячные полные сканирования, в том числе проверка ответов Claude и ChatGPT по вашему профилю, включая тон; разовые аудиты, как сейчас | тексты вопросов; профиль вашего бизнеса и текст ваших публичных страниц; ответы, которые он проверяет; для сканирований — данные, описанные для разовых аудитов | вне Украины; коммерческие условия (без обучения) | [дата запуска мониторинга; для аудитов уже используется] |
| Telegram | оповещения и еженедельный дайджест, только если вы его подключили; при подключении Telegram передаёт нам идентификатор чата и имя пользователя | идентификатор чата, текст сообщения (сайт, цифры, даты, ссылки) | вне Украины; Privacy Policy | [дата запуска] |

Существующие обработчики без изменений; для мониторинга: Creem — регулярные платежи, смена плана, отмены и возвраты (email аккаунта, выбранный план или дополнительные сайты и случайный номер оплаты); Resend — оповещения, дайджест с вашими вопросами (иногда с названием каталога из нашего собственного списка) и напоминания о продлении; Hetzner (Германия) — хостинг. Аналитика и отчёты об ошибках — как в действующей Политике. Публичные источники данных без передачи персональных данных: Национальный банк Украины и Narodowy Bank Polski (курсы валют; наш сервер читает их по фиксированным адресам и только пока мониторинг включён).

## Before publishing (notes for the owner)

Ordered by risk.

1. **OPEN.** Support form messages are delivered to us through Telegram today and the current policy does not say so. Add it while editing this section. <!-- support/support-channel.ts:19-56; no "Telegram" in apps/web/src/legal/PrivacyPolicy.tsx -->
2. **OPEN (lawyer). International transfers.** Add the processing location of each AI provider and of Telegram from their current terms; "outside Ukraine" is a placeholder. The current policy wording names only the United States, and Telegram is not a US company. Data processing agreements and the transfer mechanism are unknown for Perplexity and Telegram. <!-- apps/web/src/legal/PrivacyPolicy.tsx:921-923 -->
3. Closed: the payment screen now names OpenAI, Perplexity, Google and Anthropic before payment. <!-- apps/web/src/monitoring/SubscriptionPlanPicker.tsx:61-79, :186; apps/web/src/monitoring/subscription-copy-providers.ts:1-7 -->
