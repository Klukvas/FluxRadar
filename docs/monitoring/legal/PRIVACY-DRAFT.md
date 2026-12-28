DRAFT. Not published. Publishing is the owner's step (OWNER-QUEUE 14).

# DRAFT — not published, needs owner review: Privacy Policy changes for monitoring

A change list against `apps/web/src/legal/PrivacyPolicy.tsx` (Ukrainian and English) and `PrivacyPolicy.ru.tsx`. Nothing here is live. The Ukrainian text controls. The new effective date (`PRIVACY_EFFECTIVE`) is set when the owner publishes. Read "Before publishing" at the end first: the policy must not go out while the items there are open.

<!--
Code references: paths are relative to apps/api/src/ unless they start with apps/, packages/ or docs/.
The uk and ru blocks state the same facts as the en block above them, so references are given once.
"PLANNED" marks a fact that comes from docs/monitoring/PLAN-9.md and is not in the code yet.
-->

| # | Section (id) | Change |
|---|---|---|
| P1 | `privacy-data` | add data items |
| P2 | `privacy-use` | add purposes and legal bases |
| P3 | `privacy-providers` | add the monitoring providers |
| P4 | `privacy-providers`, `privacy-use`, scan notices | correct the statement on web search (Gemini) |
| P5 | `privacy-retention` | add retention terms and what survives account deletion |
| P6 | `privacy-rights` | add how deletion works with a subscription |

---

## P1. `privacy-data` — add a group "Monitoring subscription and free visibility snapshot"

### en

**Monitoring subscription and free visibility snapshot.** If you subscribe to monitoring or request a free snapshot, we also handle:

- the sites you monitor, your tracked questions and the competitor names you enter; <!-- apps/api/prisma/schema.prisma:1433 MonitoredSite, :1489 MonitoredQuestion, :174 SiteProfile.competitorsJson -->
- answers of AI assistants to your questions, the addresses they cite, the names of businesses they mention, and the counts we derive from them (mentions, positions, shares, trends); <!-- apps/api/prisma/schema.prisma:1582-1645 VisibilityAnswer, VisibilityResult -->
- results of the weekly health check of your public pages; the list of things to fix and the drafts you ask for; <!-- monitoring/health/summary.ts:32-37; monitoring/data-deletion.ts:25-30 -->
- alerts, records of emails and Telegram messages we send about monitoring, your notification settings (time zone, language, switches) and an unsubscribe token; <!-- apps/api/prisma/schema.prisma:1418 MonitoringSettings; monitoring/alerts/settings.ts:34, :76-97 -->
- if you link Telegram: your Telegram chat id and username; <!-- monitoring/telegram/link.ts:111-122 -->
- subscription and payment records (plan, billing period, status, payment provider identifiers, amounts, refunds), a hash of the payer's email, and your consent records (providers, notice version, time, and your request to start at once); <!-- subscriptions/subscription-sync.ts:216-244; apps/api/prisma/schema.prisma:1292 SubscriptionCheckout -->
- for a free snapshot: the domain, the questions, the aggregated results, a record of your consent and a keyed hash of your IP address (for IPv6, of its /56 prefix). We do not keep the answer text of a snapshot. <!-- PLANNED: docs/monitoring/PLAN-9.md D-C91 (line 70), D-C92 (line 71), D-C94 (line 85). Table exists: apps/api/prisma/schema.prisma:1862-1878 -->

### uk

**Підписка на моніторинг і безкоштовний знімок видимості.** Якщо ви оформлюєте моніторинг або замовляєте безкоштовний знімок, ми також обробляємо:

- сайти, які ви відстежуєте, ваші запитання та назви конкурентів, які ви вводите;
- відповіді AI-асистентів на ваші запитання, адреси, на які вони посилаються, назви бізнесів, які вони згадують, і підраховані з них показники (згадки, позиції, частки, тренди);
- результати щотижневої перевірки стану ваших публічних сторінок; список того, що варто виправити, і чернетки, які ви замовляєте;
- сповіщення, записи про листи й повідомлення Telegram щодо моніторингу, налаштування сповіщень (часовий пояс, мова, перемикачі) і токен відписки;
- якщо ви підключили Telegram: ідентифікатор чату та імʼя користувача Telegram;
- записи про підписку й платежі (план, період оплати, статус, ідентифікатори платіжного провайдера, суми, повернення), хеш email платника та записи про ваші згоди (провайдери, версія повідомлення, час і прохання почати одразу);
- для безкоштовного знімка: домен, запитання, зведені результати, запис про вашу згоду та хеш IP-адреси з ключем (для IPv6 — префікса /56). Тексту відповідей знімка ми не зберігаємо.

### ru

**Подписка на мониторинг и бесплатный снимок видимости.** Если вы оформляете мониторинг или заказываете бесплатный снимок, мы также обрабатываем:

- сайты, которые вы отслеживаете, ваши вопросы и названия конкурентов, которые вы вводите;
- ответы AI-ассистентов на ваши вопросы, адреса, на которые они ссылаются, названия бизнесов, которые они упоминают, и посчитанные по ним показатели (упоминания, позиции, доли, тренды);
- результаты еженедельной проверки состояния ваших публичных страниц; список того, что стоит исправить, и черновики, которые вы заказываете;
- оповещения, записи о письмах и сообщениях Telegram о мониторинге, настройки уведомлений (часовой пояс, язык, переключатели) и токен отписки;
- если вы подключили Telegram: идентификатор чата и имя пользователя Telegram;
- записи о подписке и платежах (план, период оплаты, статус, идентификаторы платёжного провайдера, суммы, возвраты), хеш email плательщика и записи о ваших согласиях (провайдеры, версия уведомления, время и просьба начать сразу);
- для бесплатного снимка: домен, вопросы, сводные результаты, запись о вашем согласии и хеш IP-адреса с ключом (для IPv6 — префикса /56). Текст ответов снимка мы не храним.

---

## P2. `privacy-use` — add purposes and legal bases

### en

**Monitoring.** We use the data above to run your subscription: ask the assistants your questions on a schedule, show results and trends, check your public pages, send alerts, the weekly digest and renewal reminders, and take payment. The basis is performance of the contract. <!-- monitoring/runs/run-plan.ts:8-18, monitoring/scheduler/weekly-work.ts:151-175, subscriptions/renewal-reminder.ts:17-19 -->

**Sending your questions to AI providers** is based on your consent, which we record when you pay for a subscription and when you request a free snapshot. <!-- subscriptions/checkout.ts:143; subscriptions/subscription-sync.ts:236-244; snapshot: PLANNED, PLAN-9.md D-C91. See "Before publishing" item 1 -->

**Names that appear in answers.** Assistant answers and competitor lists can contain names of businesses, sole proprietors and doctors. We process these names on the basis of our legitimate interest, only to show our customer who is recommended for the customer's questions. You can object by contacting us. <!-- monitoring/runs/engine-requests.ts:258-282 extraction; apps/api/prisma/schema.prisma:1601 competitorsJson; docs/monitoring/PLAN-9.md §6.1 -->

**Abuse prevention.** The limits of the free snapshot (one per account and per domain, limits by IP address and registrable domain) are based on our legitimate interest in protecting a free service from abuse. <!-- PLANNED: PLAN-9.md D-C92, D-C93 -->

Emails and Telegram messages about monitoring contain your site, numbers, dates and links into the app. The weekly email digest also contains your own question texts. They never contain answer text, names of other businesses, cited addresses or directory sites. <!-- monitoring/alerts/digest-content.ts:5-8 (D-C63, D-C84); monitoring/telegram/messages.ts header; monitoring/telegram/digest-message.ts header -->

### uk

**Моніторинг.** Ці дані ми використовуємо, щоб виконувати вашу підписку: за розкладом ставити асистентам ваші запитання, показувати результати й тренди, перевіряти ваші публічні сторінки, надсилати сповіщення, щотижневий дайджест і нагадування про продовження та приймати оплату. Підстава — виконання договору.

**Передавання ваших запитань AI-провайдерам** ґрунтується на вашій згоді, яку ми фіксуємо під час оплати підписки та замовлення безкоштовного знімка.

**Назви та імена у відповідях.** Відповіді асистентів і списки конкурентів можуть містити назви бізнесів, імена фізичних осіб — підприємців і лікарів. Ми обробляємо їх на підставі нашого законного інтересу і лише для того, щоб показати клієнтові, кого рекомендують на його запитання. Ви можете заперечити, звернувшись до нас.

**Запобігання зловживанням.** Обмеження безкоштовного знімка (один на акаунт і на домен, ліміти за IP-адресою та реєстрованим доменом) ґрунтуються на нашому законному інтересі захистити безкоштовну послугу від зловживань.

Листи й повідомлення Telegram про моніторинг містять ваш сайт, цифри, дати та посилання в застосунок. Щотижневий дайджест листом містить також тексти ваших запитань. Вони ніколи не містять тексту відповідей, назв інших бізнесів, процитованих адрес чи сайтів-каталогів.

### ru

**Мониторинг.** Эти данные мы используем, чтобы выполнять вашу подписку: по расписанию задавать ассистентам ваши вопросы, показывать результаты и тренды, проверять ваши публичные страницы, присылать оповещения, еженедельный дайджест и напоминания о продлении и принимать оплату. Основание — исполнение договора.

**Передача ваших вопросов AI-провайдерам** основана на вашем согласии, которое мы фиксируем при оплате подписки и при заказе бесплатного снимка.

**Названия и имена в ответах.** Ответы ассистентов и списки конкурентов могут содержать названия бизнесов, имена индивидуальных предпринимателей и врачей. Мы обрабатываем их на основании нашего законного интереса и только для того, чтобы показать клиенту, кого рекомендуют на его вопросы. Вы можете возразить, написав нам.

**Предотвращение злоупотреблений.** Ограничения бесплатного снимка (один на аккаунт и на домен, лимиты по IP-адресу и регистрируемому домену) основаны на нашем законном интересе защитить бесплатную услугу от злоупотреблений.

Письма и сообщения Telegram о мониторинге содержат ваш сайт, цифры, даты и ссылки в приложение. Еженедельный дайджест письмом содержит также тексты ваших вопросов. Они никогда не содержат текст ответов, названия других бизнесов, цитируемые адреса или сайты-каталоги.

---

## P3. `privacy-providers` — add the monitoring providers

The full table is in `SUBPROCESSORS-DRAFT.md`.

### en

**AI providers in monitoring and the free snapshot.** Each time we check, each of your tracked questions is sent to the assistants' official APIs as one request per assistant, from our servers; a failed or changed answer may be asked again. We add fixed instructions, but not your account, history or location beyond what the question says. <!-- monitoring/runs/engine-requests.ts:221-238 -->

- **OpenAI** (ChatGPT): answers your questions with web search. It also receives: the text of answers, to extract names and cited sources; your site's industry, region, services, audience and business description, to suggest questions; and, when you ask for an FAQ draft, your brand name, site address, niche, city, services, your question texts and your home page address and title. Requests are sent with `store: false`; by default API data is not used for training, and an abuse-monitoring log may be kept for up to 30 days. <!-- monitoring/runs/engine-requests.ts:221-282; monitoring/questions/generate.ts:81-115; monitoring/drafts/prompts.ts:48-58, :127-137; packages/ai/src/openai-provider.ts:173; docs/monitoring/FACTS.md:234 -->
- **Perplexity**: answers your questions with web search. It does not train on API data by default; zero data retention is not its default. Its answers are shown only inside our app. <!-- monitoring/runs/engine-requests.ts:45-47; docs/monitoring/FACTS.md:245-250; answer text is read only by monitoring/dashboard/service.ts:689 -->
- **Google** (Gemini): answers your questions **without** Google Search, from model knowledge. <!-- monitoring/runs/engine-requests.ts:45-47; monitoring/runs/engines.ts:144 -->
- **Anthropic** (Claude): on the Pro and Agency plans, answers your priority questions once a month with web search. Under its commercial terms it does not train on this data. <!-- monitoring/runs/run-plan.ts:145-161; config/monitoring/tiers.json claudeQuestions; docs/monitoring/FACTS.md:237-238 -->
- **Telegram**: only if you link it. It receives your chat id and the text of our alerts and digest. <!-- monitoring/telegram/sender.ts; monitoring/telegram/link.ts:111-122 -->

The monthly full scan included in a subscription uses Anthropic and OpenAI as described above for one-time audits. <!-- packages/ai/src/monitoring-consent.ts:75-88; packages/ai/src/types.ts:21 -->

Exchange rates for price estimates are fetched from the National Bank of Ukraine and Narodowy Bank Polski. No personal data is sent to them. <!-- PLANNED: PLAN-9.md D-C96 (line 99); fx-cache.ts is not in the code yet -->

### uk

**AI-провайдери в моніторингу та безкоштовному знімку.** Під час кожної перевірки ми надсилаємо кожне ваше запитання в офіційні API асистентів: один запит на асистента, з наших серверів; невдалу чи змінену відповідь можемо запитати повторно. Ми додаємо сталі інструкції, але не ваш акаунт, історію чи місцезнаходження понад те, що сказано в запитанні.

- **OpenAI** (ChatGPT): відповідає на ваші запитання з вебпошуком. Також отримує: тексти відповідей, щоб виділити назви та процитовані джерела; галузь, регіон, послуги, аудиторію й опис бізнесу вашого сайту, щоб запропонувати запитання; а коли ви замовляєте чернетку FAQ — назву бренду, адресу сайту, нішу, місто, послуги, тексти ваших запитань, адресу й заголовок головної сторінки. Запити надсилаються з `store: false`; за замовчуванням дані API не використовуються для навчання, а журнал для моніторингу зловживань може зберігатися до 30 днів.
- **Perplexity**: відповідає на ваші запитання з вебпошуком. За замовчуванням не навчається на даних API; zero data retention не є його стандартним режимом. Його відповіді показуються лише в нашому застосунку.
- **Google** (Gemini): відповідає на ваші запитання **без** Google Search, зі знань моделі.
- **Anthropic** (Claude): на планах Pro та Agency раз на місяць відповідає на ваші пріоритетні запитання з вебпошуком. За його комерційними умовами не навчається на цих даних.
- **Telegram**: лише якщо ви його підключили. Отримує ідентифікатор чату й тексти наших сповіщень і дайджесту.

Щомісячне повне сканування, що входить у підписку, використовує Anthropic і OpenAI так, як описано вище для разових аудитів.

Курси валют для орієнтовних цін ми отримуємо з Національного банку України та Narodowy Bank Polski. Персональні дані їм не передаються.

### ru

**AI-провайдеры в мониторинге и бесплатном снимке.** При каждой проверке мы отправляем каждый ваш вопрос в официальные API ассистентов: один запрос на ассистента, с наших серверов; неудачный или изменившийся ответ можем запросить повторно. Мы добавляем постоянные инструкции, но не ваш аккаунт, историю или местоположение сверх того, что сказано в вопросе.

- **OpenAI** (ChatGPT): отвечает на ваши вопросы с веб-поиском. Также получает: тексты ответов, чтобы выделить названия и цитируемые источники; отрасль, регион, услуги, аудиторию и описание бизнеса вашего сайта, чтобы предложить вопросы; а когда вы заказываете черновик FAQ — название бренда, адрес сайта, нишу, город, услуги, тексты ваших вопросов, адрес и заголовок главной страницы. Запросы отправляются с `store: false`; по умолчанию данные API не используются для обучения, а журнал для мониторинга злоупотреблений может храниться до 30 дней.
- **Perplexity**: отвечает на ваши вопросы с веб-поиском. По умолчанию не обучается на данных API; zero data retention не является его стандартным режимом. Его ответы показываются только в нашем приложении.
- **Google** (Gemini): отвечает на ваши вопросы **без** Google Search, из знаний модели.
- **Anthropic** (Claude): на планах Pro и Agency раз в месяц отвечает на ваши приоритетные вопросы с веб-поиском. По его коммерческим условиям не обучается на этих данных.
- **Telegram**: только если вы его подключили. Получает идентификатор чата и тексты наших оповещений и дайджеста.

Ежемесячное полное сканирование, входящее в подписку, использует Anthropic и OpenAI так, как описано выше для разовых аудитов.

Курсы валют для ориентировочных цен мы получаем из Национального банка Украины и Narodowy Bank Polski. Персональные данные им не передаются.

---

## P4. Correction: web search and the opt-in Gemini (OWNER-QUEUE 1)

Current texts say discovery questions of one-time scans run with each provider's web search. That is true for Claude, ChatGPT and the opt-in Perplexity, but not for the opt-in Gemini. Publish together with commit `1a9d7b40`, which switches Gemini's search off (it is on this branch, not on `main`). <!-- apps/api/src/orchestrator/geo.ts:503; packages/ai/src/perplexity-provider.ts:196-198 -->

Add this sentence at each place below.

| Place | en | uk | ru |
|---|---|---|---|
| `PrivacyPolicy.tsx` `privacy-use` (en ~752-760, uk ~304-315) and `privacy-providers`, the Gemini and Perplexity bullet (en ~854, uk ~408); `PrivacyPolicy.ru.tsx` ~208-218, ~290-322 | Perplexity answers these questions with its own web search; Gemini answers them without Google Search, from model knowledge. | Perplexity відповідає на ці запитання з власним вебпошуком; Gemini — без Google Search, зі знань моделі. | Perplexity отвечает на эти вопросы со своим веб-поиском; Gemini — без Google Search, из знаний модели. |
| Scan form notice `aiConsentOptInBody`: `apps/web/src/i18n.ts` en ~876, uk ~1959; `i18n.ru.scan.ts` ~97 | Gemini answers them without Google Search. | Gemini відповідає на них без Google Search. | Gemini отвечает на них без Google Search. |
| `apps/web/src/faq-copy.ts` en ~208, uk ~534; `faq-copy.ru.ts` ~135 | If you add Gemini, it answers without Google Search. | Якщо ви додаєте Gemini, він відповідає без Google Search. | Если вы добавляете Gemini, он отвечает без Google Search. |
| `apps/web/src/checks-copy.en.ts` ~158, `checks-copy.uk.ts` ~161, `checks-copy.ru.ts` ~164 | Gemini answers without Google Search. | Gemini відповідає без Google Search. | Gemini отвечает без Google Search. |

---

## P5. `privacy-retention` — add monitoring terms

### en

**Monitoring and free snapshot.**

| Data | Kept for |
|---|---|
| Answer text, cited addresses, extracted names | 12 months from the answer, then emptied; the counts stay <!-- monitoring/retention.ts:28, :52-71; monitoring/retention-windows.ts:8 (365 days) --> |
| Aggregates (results, mentions, positions, shares, trends), sites, questions, the list of things to fix, in-app alerts | while the subscription exists (also while paused or unpaid), and 12 months after it has been cancelled and ended, or after you remove the site; deleted at once with the account <!-- monitoring/retention.ts:33, :105-123; monitoring/data-deletion.ts:25-30; packages/contracts/src/subscription.ts:31-33 --> |
| Health-check data from public pages | 12 months <!-- monitoring/retention.ts:29, :136-138 --> |
| Drafts | 12 months <!-- monitoring/retention.ts:32, :140-142 --> |
| Records of monitoring emails and Telegram messages | 90 days after sending; failed or skipped ones, 90 days from creation <!-- monitoring/retention.ts:31, :89-99 --> |
| Finished queue records | 30 days <!-- monitoring/retention.ts:27, :129-134 --> |
| Telegram chat id and username | until you unlink Telegram or delete the account <!-- monitoring/telegram/link.ts:137-178; monitoring/data-deletion.ts:21 --> |
| Unsubscribe token | until account deletion <!-- monitoring/data-deletion.ts:34 --> |
| Scans and reports included monthly in a subscription | 365 days <!-- monitoring/retention.ts:35; data-retention.ts:157-161 --> |
| Free snapshot | 30 days <!-- monitoring/retention.ts:143-145; expiry value PLANNED, PLAN-9.md D-C94 --> |
| Hashed IP address of a snapshot request (IPv6 /56 prefix) | 30 days, with the snapshot <!-- PLANNED: PLAN-9.md D-C92, D-C94; column apps/api/prisma/schema.prisma:1870 --> |
| Record that your account has used its free snapshot | until account deletion <!-- apps/api/prisma/schema.prisma:1882-1887; monitoring/data-deletion.ts:38 --> |

**Kept after account deletion.**

| Data | Kept for |
|---|---|
| The fact that a domain had a free snapshot: domain and date, with no link to the account | 24 months <!-- PLANNED: PLAN-9.md §3.7 (730-day purge is not in monitoring/retention.ts yet); table apps/api/prisma/schema.prisma:1890-1894 has no account relation --> |
| Requests to the payment provider to cancel or refund a subscription | 90 days after the request is settled; a request that never settles is removed after 180 days <!-- subscriptions/cancel-requests.ts:19, :157-164; subscriptions/retention.ts:15, :37-59 --> |
| One-way hashes (SHA-256) of unfinished checkout references, so that a late payment notice is recognised | 30 days <!-- subscriptions/deletion-tombstones.ts:28-31; subscriptions/retention.ts:28-30 --> |
| Record of the deletion itself: a one-way hash of the account identifier and identifiers of the deleted scans | no fixed term <!-- data-retention.ts:697, :718-722, :546-560; no purge of AccountDeletionAudit or DeletedScan in the code --> |

Backups, logs and records held by the payment, email and AI providers follow the terms already stated in this section.

### uk

**Моніторинг і безкоштовний знімок.**

| Дані | Строк зберігання |
|---|---|
| Тексти відповідей, процитовані адреси, виділені назви | 12 місяців від дати відповіді, потім очищуються; підраховані показники залишаються |
| Зведені дані (результати, згадки, позиції, частки, тренди), сайти, запитання, список того, що виправити, сповіщення в застосунку | доки існує підписка (зокрема призупинена чи неоплачена) і 12 місяців після її скасування та завершення або після видалення вами сайту; разом з акаунтом видаляються одразу |
| Дані перевірки стану публічних сторінок | 12 місяців |
| Чернетки | 12 місяців |
| Записи про листи та повідомлення Telegram щодо моніторингу | 90 днів після надсилання; невдалі чи пропущені — 90 днів від створення |
| Завершені записи черги | 30 днів |
| Ідентифікатор чату та імʼя користувача Telegram | доки ви не відключите Telegram або не видалите акаунт |
| Токен відписки | до видалення акаунта |
| Сканування та звіти, що щомісяця входять у підписку | 365 днів |
| Безкоштовний знімок | 30 днів |
| Хеш IP-адреси запиту знімка (префікс /56 для IPv6) | 30 днів, разом зі знімком |
| Запис про те, що акаунт використав безкоштовний знімок | до видалення акаунта |

**Зберігається після видалення акаунта.**

| Дані | Строк зберігання |
|---|---|
| Те, що домен уже мав безкоштовний знімок: домен і дата, без звʼязку з акаунтом | 24 місяці |
| Запити до платіжного провайдера на скасування чи повернення коштів за підписку | 90 днів після виконання запиту; запит, який так і не виконано, видаляється через 180 днів |
| Односторонні хеші (SHA-256) номерів незавершених оплат, щоб розпізнати запізніле повідомлення про платіж | 30 днів |
| Запис про саме видалення: односторонній хеш ідентифікатора акаунта та ідентифікатори видалених сканувань | без визначеного строку |

Резервні копії, журнали та записи платіжного, поштового й AI-провайдерів — за строками, вже вказаними в цьому розділі.

### ru

**Мониторинг и бесплатный снимок.**

| Данные | Срок хранения |
|---|---|
| Тексты ответов, цитируемые адреса, выделенные названия | 12 месяцев с даты ответа, затем очищаются; посчитанные показатели остаются |
| Сводные данные (результаты, упоминания, позиции, доли, тренды), сайты, вопросы, список того, что исправить, оповещения в приложении | пока существует подписка (в том числе приостановленная или неоплаченная) и 12 месяцев после её отмены и окончания или после удаления вами сайта; вместе с аккаунтом удаляются сразу |
| Данные проверки состояния публичных страниц | 12 месяцев |
| Черновики | 12 месяцев |
| Записи о письмах и сообщениях Telegram о мониторинге | 90 дней после отправки; неудачные или пропущенные — 90 дней с создания |
| Завершённые записи очереди | 30 дней |
| Идентификатор чата и имя пользователя Telegram | пока вы не отключите Telegram или не удалите аккаунт |
| Токен отписки | до удаления аккаунта |
| Сканирования и отчёты, ежемесячно входящие в подписку | 365 дней |
| Бесплатный снимок | 30 дней |
| Хеш IP-адреса запроса снимка (префикс /56 для IPv6) | 30 дней, вместе со снимком |
| Запись о том, что аккаунт использовал бесплатный снимок | до удаления аккаунта |

**Хранится после удаления аккаунта.**

| Данные | Срок хранения |
|---|---|
| То, что у домена уже был бесплатный снимок: домен и дата, без связи с аккаунтом | 24 месяца |
| Запросы к платёжному провайдеру на отмену или возврат денег за подписку | 90 дней после выполнения запроса; запрос, который так и не выполнен, удаляется через 180 дней |
| Односторонние хеши (SHA-256) номеров незавершённых оплат, чтобы распознать запоздавшее уведомление о платеже | 30 дней |
| Запись о самом удалении: односторонний хеш идентификатора аккаунта и идентификаторы удалённых сканирований | без определённого срока |

Резервные копии, журналы и записи платёжного, почтового и AI-провайдеров — по срокам, уже указанным в этом разделе.

---

## P6. `privacy-rights` — add

### en

You can delete your account at any time. If you have a subscription, it is first cancelled at once at the payment provider, and the paid time that remains is forfeited; if the provider cannot confirm the cancellation, the account is not deleted and you can try again. An unfinished checkout has to be completed or dropped first. Your monitoring data is then deleted; what is kept afterwards is listed under "Storage and deletion". <!-- subscriptions/account-deletion-guard.ts:49-77; monitoring/data-deletion.ts:12-39 -->

A free snapshot is shown only to the account that made it. If someone else adds the same domain, they learn only that the domain already had a free snapshot, and its date. <!-- PLANNED: PLAN-9.md D-C93 (line 79) -->

### uk

Ви можете видалити акаунт будь-коли. Якщо у вас є підписка, спочатку вона одразу скасовується в платіжного провайдера, а оплачений залишок часу втрачається; якщо провайдер не може підтвердити скасування, акаунт не видаляється і ви можете спробувати ще раз. Незавершену оплату треба спершу завершити або відмовитися від неї. Після цього ваші дані моніторингу видаляються; що зберігається далі, перелічено в розділі про зберігання та видалення.

Безкоштовний знімок бачить лише той акаунт, який його зробив. Якщо хтось інший додасть той самий домен, він дізнається тільки, що для домену вже був безкоштовний знімок, і його дату.

### ru

Вы можете удалить аккаунт в любой момент. Если у вас есть подписка, сначала она сразу отменяется у платёжного провайдера, а оставшееся оплаченное время сгорает; если провайдер не может подтвердить отмену, аккаунт не удаляется и вы можете попробовать ещё раз. Незавершённую оплату нужно сначала завершить или отказаться от неё. После этого ваши данные мониторинга удаляются; что хранится дальше, перечислено в разделе о хранении и удалении.

Бесплатный снимок видит только тот аккаунт, который его сделал. Если кто-то другой добавит тот же домен, он узнает только, что для домена уже был бесплатный снимок, и его дату.

---

## Before publishing (notes for the owner, not policy text)

1. **The subscription checkout records consent to four AI providers but shows no notice that names them.** It sends the current notice version and stores all providers; the screen shows price, renewal, cancellation, refund and currency terms and the "start right away" box. Add a notice naming OpenAI, Perplexity, Google and Anthropic before relying on consent. <!-- apps/web/src/monitoring/SubscriptionPlanPicker.tsx:151-175; apps/web/src/monitoring/SubscriptionScreen.tsx:348; subscriptions/checkout.ts:143 -->
2. The free snapshot is not built yet. Every line marked PLANNED must be checked against the code once it is. <!-- docs/monitoring/PLAN-9.md §3 -->
3. Records of subscription renewal reminder emails are not covered by the 90-day purge; they stay until account deletion. Decide whether to purge them or to say so. <!-- subscriptions/renewal-reminder.ts:19; monitoring/retention.ts:95-97; monitoring/alerts/email-outbox.ts:15 -->
4. In-app alerts have no 90-day purge; they are listed with the site data above. PLAN-9 §6.1 says "alert and notification records, 90 days". <!-- monitoring/retention.ts:89-99 -->
5. A subscription that stays unpaid and is never cancelled keeps its data with no end date. <!-- monitoring/retention.ts:113-118 -->
6. The record of an account deletion has no retention term in the code. The current policy covers it only as "minimal records".
7. The current sentence in `privacy-retention` "Free and Basic reports: 30 days" needs the exception for scans included in a subscription (365 days), and the "removed within 30 days" sentence stays true for monitoring, which is deleted immediately.
8. Changing the scan notice text (P4) may need a new notice version for one-time scans.
9. Perplexity's terms allow output only "within the Customer Applications". Answer text is shown only in the app; whether names and cited addresses in the PDF report count is an open question for a lawyer. <!-- docs/monitoring/FACTS.md:245-250 -->
10. The web server access log may contain unsubscribe tokens (OWNER-QUEUE 32 and 34). The text above promises nothing about logs; consider filtering them before launch.
