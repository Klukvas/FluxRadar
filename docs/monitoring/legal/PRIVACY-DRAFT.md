DRAFT. Not published. Publishing is the owner's step (OWNER-QUEUE 14).

# DRAFT — not published, needs owner review: Privacy Policy changes for monitoring

A change list against `apps/web/src/legal/PrivacyPolicy.tsx` (Ukrainian and English) and `PrivacyPolicy.ru.tsx`. Nothing here is live. The Ukrainian text controls. The new effective date (`PRIVACY_EFFECTIVE`) is set when the owner publishes. Read "Before publishing" at the end first: the policy must not go out while the items there are open.

<!--
Code references: paths are relative to apps/api/src/ unless they start with apps/, packages/ or docs/.
The uk and ru blocks state the same facts as the en block above them, so references are given once.
Line numbers are those of commit 7dc7bc83 (the monitoring branch with the snapshot API, prices and web
pages merged).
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
- results of the weekly health check of your public pages; the list of things to fix and the drafts you ask for; <!-- apps/api/prisma/schema.prisma:1724-1760 HealthRun, HealthFinding; monitoring/data-deletion.ts:22-23, :29-30 -->
- alerts, records of emails and Telegram messages we send about monitoring, your notification settings (time zone, language, switches) and an unsubscribe token; <!-- apps/api/prisma/schema.prisma:1418 MonitoringSettings; monitoring/alerts/settings.ts:34, :76-97 -->
- if you link Telegram: your Telegram chat id and username; <!-- monitoring/telegram/link.ts:111-122 -->
- subscription and payment records (plan, billing period, status, payment provider identifiers, amounts, refunds), a hash of the payer's email, and your consent records (providers, notice version, time, and your request to start at once); <!-- subscriptions/subscription-sync.ts:216-244; apps/api/prisma/schema.prisma:1292 SubscriptionCheckout -->
- for a free snapshot: your domain and brand name; the competitor names and business details from your site profile (industry, region, services, audience, business description) as they were when you asked; the questions (up to ten); for each answer, whether you were mentioned and at which position, the names of other businesses, the domains of cited sites and the assistant's model; what the requests cost us; a record of your consent (services and notice version); and a keyed hash of your IP address (for IPv6, of its /56 prefix). The snapshot record never holds the address itself; our ordinary security logs and rate limits still apply. We keep no answer text and no cited page addresses. We also record that your account and your domain have used their free snapshot. <!-- monitoring/snapshot/service.ts:64-89; monitoring/snapshot/snapshot-record.ts:3-5, :16-58; monitoring/snapshot/snapshot-ask.ts:237-245; monitoring/snapshot/claim.ts:128-169; monitoring/snapshot/ip-key.ts:1-3, :44-53; monitoring/snapshot/routes.ts:32-33 rate limits; docs/monitoring/OWNER-QUEUE.md item 34 access log; apps/api/prisma/schema.prisma:1862-1894 -->

### uk

**Підписка на моніторинг і безкоштовний зріз видимості.** Якщо ви оформлюєте моніторинг або замовляєте безкоштовний зріз, ми також обробляємо:

- сайти, які ви відстежуєте, ваші запитання та назви конкурентів, які ви вводите;
- відповіді AI-асистентів на ваші запитання, адреси, на які вони посилаються, назви бізнесів, які вони згадують, і підраховані з них показники (згадки, позиції, частки, тренди);
- результати щотижневої перевірки стану ваших публічних сторінок; список того, що варто виправити, і чернетки, які ви замовляєте;
- сповіщення, записи про листи й повідомлення Telegram щодо моніторингу, налаштування сповіщень (часовий пояс, мова, перемикачі) і токен відписки;
- якщо ви підключили Telegram: ідентифікатор чату та імʼя користувача Telegram;
- записи про підписку й платежі (план, період оплати, статус, ідентифікатори платіжного провайдера, суми, повернення), хеш email платника та записи про ваші згоди (провайдери, версія повідомлення, час і прохання почати одразу);
- для безкоштовного зрізу: ваш домен і назву бренду; назви конкурентів і дані про бізнес із профілю сайту (галузь, регіон, послуги, аудиторію, опис бізнесу) такими, якими вони були в момент замовлення; запитання (до десяти); для кожної відповіді — чи вас згадано і на якій позиції, назви інших бізнесів, домени сайтів, на які є посилання, і модель асистента; скільки коштували нам запити; запис про вашу згоду (сервіси та версія повідомлення) і хеш IP-адреси з ключем (для IPv6 — префікса /56). Сам запис зрізу ніколи не містить адреси; звичайні журнали безпеки та обмеження частоти запитів діють і далі. Тексту відповідей і адрес процитованих сторінок ми не зберігаємо. Також ми фіксуємо, що ваш акаунт і ваш домен уже використали безкоштовний зріз.

### ru

**Подписка на мониторинг и бесплатный срез видимости.** Если вы оформляете мониторинг или заказываете бесплатный срез, мы также обрабатываем:

- сайты, которые вы отслеживаете, ваши вопросы и названия конкурентов, которые вы вводите;
- ответы ИИ-ассистентов на ваши вопросы, адреса, на которые они ссылаются, названия бизнесов, которые они упоминают, и посчитанные по ним показатели (упоминания, позиции, доли, тренды);
- результаты еженедельной проверки состояния ваших публичных страниц; список того, что стоит исправить, и черновики, которые вы заказываете;
- оповещения, записи о письмах и сообщениях Telegram о мониторинге, настройки уведомлений (часовой пояс, язык, переключатели) и токен отписки;
- если вы подключили Telegram: идентификатор чата и имя пользователя Telegram;
- записи о подписке и платежах (план, период оплаты, статус, идентификаторы платёжного провайдера, суммы, возвраты), хеш email плательщика и записи о ваших согласиях (провайдеры, версия уведомления, время и просьба начать сразу);
- для бесплатного среза: ваш домен и название бренда; названия конкурентов и данные о бизнесе из профиля сайта (отрасль, регион, услуги, аудиторию, описание бизнеса) такими, какими они были в момент заказа; вопросы (до десяти); для каждого ответа — упомянули ли вас и на какой позиции, названия других бизнесов, домены сайтов, на которые есть ссылки, и модель ассистента; сколько стоили нам запросы; запись о вашем согласии (сервисы и версия уведомления) и хеш IP-адреса с ключом (для IPv6 — префикса /56). Сама запись среза никогда не содержит адреса; обычные журналы безопасности и ограничения частоты запросов продолжают действовать. Текст ответов и адреса цитируемых страниц мы не храним. Также мы фиксируем, что ваш аккаунт и ваш домен уже использовали бесплатный срез.

---

## P2. `privacy-use` — add purposes and legal bases

### en

**Monitoring.** We use the data above to run your subscription: ask the assistants your questions on a schedule, show results and trends, check your public pages, send alerts, the weekly digest and renewal reminders, and take payment. The basis is performance of the contract. <!-- monitoring/runs/run-plan.ts:8-18, monitoring/scheduler/weekly-work.ts:151-175, subscriptions/renewal-reminder.ts:17-19 -->

**Sending your questions and business details to AI providers.** Asking the assistants is the service itself, so for a subscription the basis is performance of the contract. The payment screen names the AI services and what each receives, and we record the notice version and the time when you continue to payment. For a free snapshot the basis is your consent: you tick a box naming OpenAI and Perplexity. Withdrawing consent does not recall requests already sent. <!-- apps/web/src/monitoring/SubscriptionPlanPicker.tsx:61-79, :186; apps/web/src/monitoring/subscription-copy-en.ts:85-88; subscriptions/checkout.ts:143; subscriptions/subscription-sync.ts:236-244; apps/web/src/monitoring/visibility-snapshot-copy.ts:83-84; packages/contracts/src/monitoring-snapshot.ts:23-33; monitoring/snapshot/routes.ts:78-80 -->

**Names that appear in answers.** Names of businesses, sole proprietors and doctors reach us from the assistants’ answers and from competitor lists that customers enter. We process these names on the basis of our legitimate interest, only to show our customer who is recommended for the customer's questions. You can object by contacting us. <!-- monitoring/runs/engine-requests.ts:258-282 extraction; apps/api/prisma/schema.prisma:1601 competitorsJson; monitoring/snapshot/snapshot-ask.ts:243 -->

**Abuse prevention.** The limits of the free snapshot (one per account and one per domain; in any 30 days, three per network address and three per registrable domain; a daily limit for the whole service) are based on our legitimate interest in protecting a free service from abuse. To count by network we keep, with the snapshot, a keyed hash of the IP address (for IPv6, of its /56 prefix); the key is derived from a server secret. The record that a domain has used its snapshot names no account. <!-- monitoring/snapshot/claim.ts:20-23, :109-126; monitoring/snapshot/ip-key.ts:29-64; monitoring/config.ts:480-485; apps/api/prisma/schema.prisma:1889-1894 -->

Emails and Telegram messages about monitoring contain your site, numbers, dates and links into the app. The weekly email digest also contains your own question texts. Neither carries answer text, names of other businesses or pages found in answers. A directory from our own list (for example Doc.ua or Prom.ua) may be named; at present only the email digest does this. Directories found in answers are counted, not named. <!-- monitoring/alerts/digest-content.ts:5-8, :247-250; docs/monitoring/PLAN-678.md D-C84; monitoring/telegram/messages.ts:4-7; monitoring/telegram/digest-message.ts:1-6 -->

### uk

**Моніторинг.** Ці дані ми використовуємо, щоб виконувати вашу підписку: за розкладом ставити асистентам ваші запитання, показувати результати й тренди, перевіряти ваші публічні сторінки, надсилати сповіщення, щотижневий дайджест і нагадування про продовження та приймати оплату. Підстава — виконання договору.

**Передавання ваших запитань і даних про бізнес AI-провайдерам.** Запитувати асистентів — це і є послуга, тому для підписки підставою є виконання договору. Екран оплати називає AI-сервіси та що отримує кожен із них, а коли ви переходите до оплати, ми фіксуємо версію повідомлення і час. Для безкоштовного зрізу підставою є ваша згода: ви ставите позначку в полі, де названо OpenAI та Perplexity. Відкликання згоди не скасовує запитів, які вже надіслано.

**Назви та імена у відповідях.** Назви бізнесів, імена фізичних осіб — підприємців і лікарів ми отримуємо з відповідей асистентів і зі списків конкурентів, які вводять клієнти. Ми обробляємо їх на підставі нашого законного інтересу і лише для того, щоб показати клієнтові, кого рекомендують на його запитання. Ви можете заперечити, звернувшись до нас.

**Запобігання зловживанням.** Обмеження безкоштовного зрізу (один на акаунт і один на домен; за будь-які 30 днів — три з однієї мережевої адреси та три на реєстрований домен; добовий ліміт на весь сервіс) ґрунтуються на нашому законному інтересі захистити безкоштовну послугу від зловживань. Щоб рахувати за мережею, ми зберігаємо разом зі зрізом хеш IP-адреси з ключем (для IPv6 — префікса /56); ключ виводиться із серверного секрету. Запис про те, що домен використав свій зріз, не містить акаунта.

Листи й повідомлення Telegram про моніторинг містять ваш сайт, цифри, дати та посилання в застосунок. Щотижневий дайджест листом містить також тексти ваших запитань. Ні там, ні там немає тексту відповідей, назв інших бізнесів чи сторінок, знайдених у відповідях. Каталог із нашого власного списку (наприклад, Doc.ua чи Prom.ua) може бути названий; нині це робить лише дайджест листом. Каталоги, знайдені у відповідях, ми рахуємо, але не називаємо.

### ru

**Мониторинг.** Эти данные мы используем, чтобы выполнять вашу подписку: по расписанию задавать ассистентам ваши вопросы, показывать результаты и тренды, проверять ваши публичные страницы, присылать оповещения, еженедельный дайджест и напоминания о продлении и принимать оплату. Основание — исполнение договора.

**Передача ваших вопросов и данных о бизнесе ИИ-провайдерам.** Спрашивать ассистентов — это и есть услуга, поэтому для подписки основанием является исполнение договора. Экран оплаты называет ИИ-сервисы и что получает каждый из них, а когда вы переходите к оплате, мы фиксируем версию уведомления и время. Для бесплатного среза основанием является ваше согласие: вы отмечаете поле, где названы OpenAI и Perplexity. Отзыв согласия не отменяет уже отправленных запросов.

**Названия и имена в ответах.** Названия бизнесов, имена индивидуальных предпринимателей и врачей мы получаем из ответов ассистентов и из списков конкурентов, которые вводят клиенты. Мы обрабатываем их на основании нашего законного интереса и только для того, чтобы показать клиенту, кого рекомендуют на его вопросы. Вы можете возразить, написав нам.

**Предотвращение злоупотреблений.** Ограничения бесплатного среза (один на аккаунт и один на домен; за любые 30 дней — три с одного сетевого адреса и три на регистрируемый домен; суточный лимит на весь сервис) основаны на нашем законном интересе защитить бесплатную услугу от злоупотреблений. Чтобы считать по сети, мы храним вместе со срезом хеш IP-адреса с ключом (для IPv6 — префикса /56); ключ выводится из серверного секрета. Запись о том, что домен использовал свой срез, не содержит аккаунта.

Письма и сообщения Telegram о мониторинге содержат ваш сайт, цифры, даты и ссылки в приложение. Еженедельный дайджест письмом содержит также тексты ваших вопросов. Ни там, ни там нет текста ответов, названий других бизнесов или страниц, найденных в ответах. Каталог из нашего собственного списка (например, Doc.ua или Prom.ua) может быть назван; сейчас это делает только дайджест письмом. Каталоги, найденные в ответах, мы считаем, но не называем.

---

## P3. `privacy-providers` — add the monitoring providers

The full table is in `SUBPROCESSORS-DRAFT.md`.

### en

**AI providers in monitoring.** Each time we check, each tracked question due in that check is sent to the assistants' official APIs as one request per assistant, from our servers; a failed or changed answer may be asked again. We add fixed instructions, but not your account, history or location beyond what the question says. <!-- monitoring/runs/run-plan.ts:8-18; monitoring/runs/engine-requests.ts:221-238 -->

- **OpenAI** (ChatGPT): answers your questions with web search. It also receives: every assistant's answer, to extract the businesses and sites it names; details from your business profile (industry, region, services, audience, business description), to suggest questions; and, when you ask for an FAQ draft, your brand name, site address, niche, city, services, your question texts and the address and title of your home page. Requests are sent with `store: false`; by default API data is not used for training, and an abuse-monitoring log may be kept for up to 30 days. <!-- monitoring/runs/engine-requests.ts:221-282; monitoring/questions/generate.ts:81-115; monitoring/drafts/prompts.ts:48-58, :127-142; apps/web/src/monitoring/subscription-copy-en.ts:88; packages/ai/src/openai-provider.ts:173; docs/monitoring/FACTS.md:234 -->
- **Perplexity**: receives your questions only and answers them with web search. It does not train on API data by default; zero data retention is not its default. Business names and cited sites taken from its answers can appear in the app and in the monthly PDF report (Pro and Agency); the report can also show the addresses of some cited pages (directory pages whose address or title contains your business name or domain); its answers are also sent to OpenAI to extract the names. <!-- monitoring/runs/engine-requests.ts:45-47, :221-238; docs/monitoring/FACTS.md:245-250; monitoring/reports/monthly-report.ts:190-202; monitoring/reports/monthly-pdf.ts:235-238; monitoring/reports/report-access.ts:29-39; apps/api/config/monitoring/tiers.json:30, :50, :70; monitoring/runs/engine-requests.ts:263-282; monitoring/sources/local-directories.ts:194-204, :261-265, :297; monitoring/dashboard/service.ts:468-478 -->
- **Google** (Gemini): receives your questions and answers them **without** Google Search, from model knowledge. <!-- monitoring/runs/engine-requests.ts:45-47; monitoring/runs/engines.ts:142-184 -->
- **Anthropic** (Claude): on the Pro and Agency plans, answers your priority questions once a month with web search. For the monthly audit it also receives your business profile and text from your public pages, and checks the Claude and ChatGPT answers against them, including the tone in which they describe your business. Under its commercial terms it does not train on this data. <!-- monitoring/runs/run-plan.ts:145-161; apps/api/config/monitoring/tiers.json:27, :47, :67; apps/web/src/monitoring/subscription-copy-en.ts:88; docs/monitoring/FACTS.md:237-238 -->
- **Telegram**: only if you link it. It receives your chat id and the text of our alerts and digest. <!-- monitoring/telegram/sender.ts; monitoring/telegram/link.ts:111-122 -->

The monthly full scan included in a subscription uses Anthropic and OpenAI as described for one-time audits: Anthropic first writes discovery questions from your industry, offering, region, audience and language settings without your brand or domain; both answer them; separate direct questions name your brand or domain. Google and Perplexity take no part in these scans. <!-- packages/ai/src/monitoring-consent.ts:80-93; packages/ai/src/types.ts:21; apps/web/src/i18n.ts:871-872 (aiConsentBody) -->

**Free snapshot.** OpenAI receives the industry, region, services, audience and business description from your site profile (your brand name and domain fields are not added) and writes the questions. ChatGPT (OpenAI) and Perplexity each answer them with web search. OpenAI then receives both assistants' answers, to extract the businesses and sites they name. Google and Anthropic receive nothing for a snapshot. <!-- monitoring/questions/generate.ts:81-115; monitoring/snapshot/snapshot-ask.ts:59-108, :156-178, :204-249; monitoring/runs/engine-requests.ts:263-282; packages/contracts/src/monitoring-snapshot.ts:10 -->

To show approximate prices in hryvnia and złoty, our server reads the US dollar rate from the National Bank of Ukraine and Narodowy Bank Polski at fixed addresses, only while monitoring is switched on. Nothing about you is sent to them. <!-- billing-http/fx-cache.ts:18-20, :81-92; billing-http/creem-routes.ts:196-204 -->

### uk

**AI-провайдери в моніторингу.** Під час кожної перевірки ми надсилаємо кожне запитання, яке припадає на цю перевірку, в офіційні API асистентів: один запит на асистента, з наших серверів; невдалу чи змінену відповідь можемо запитати повторно. Ми додаємо сталі інструкції, але не ваш акаунт, історію чи місцезнаходження понад те, що сказано в запитанні.

- **OpenAI** (ChatGPT): відповідає на ваші запитання з вебпошуком. Також отримує: відповіді всіх асистентів, щоб виділити названі в них бізнеси та сайти; дані з профілю вашого бізнесу (галузь, регіон, послуги, аудиторію, опис бізнесу), щоб запропонувати запитання; а коли ви замовляєте чернетку FAQ — назву бренду, адресу сайту, нішу, місто, послуги, тексти ваших запитань, адресу й заголовок головної сторінки. Запити надсилаються з `store: false`; за замовчуванням дані API не використовуються для навчання, а журнал для моніторингу зловживань може зберігатися до 30 днів.
- **Perplexity**: отримує лише ваші запитання і відповідає на них з вебпошуком. За замовчуванням не навчається на даних API; zero data retention (режим без зберігання запитів і відповідей) не є його стандартним режимом. Назви бізнесів і сайти, на які посилаються його відповіді, можуть з’являтися в застосунку та в щомісячному PDF-звіті (Pro та Agency); у звіті також можуть бути адреси деяких процитованих сторінок (сторінок каталогів, в адресі або заголовку яких є назва вашого бізнесу чи домен); його відповіді також надсилаються в OpenAI, щоб виділити назви.
- **Google** (Gemini): отримує ваші запитання і відповідає на них **без** Google Search, зі знань моделі.
- **Anthropic** (Claude): на планах Pro та Agency раз на місяць відповідає на ваші пріоритетні запитання з вебпошуком. Для щомісячного аудиту також отримує профіль вашого бізнесу й текст ваших публічних сторінок і перевіряє за ними відповіді Claude і ChatGPT, зокрема тон, яким вони описують ваш бізнес. За його комерційними умовами не навчається на цих даних.
- **Telegram**: лише якщо ви його підключили. Отримує ідентифікатор чату й тексти наших сповіщень і дайджесту.

Щомісячне повне сканування, що входить у підписку, використовує Anthropic і OpenAI так, як описано для разових аудитів: спершу Anthropic складає discovery-запитання з налаштувань галузі, пропозиції, регіону, аудиторії та мови без вашого бренду чи домену; на них відповідають обидва; окремі прямі запитання називають ваш бренд або домен. Google і Perplexity участі в цих скануваннях не беруть.

**Безкоштовний зріз.** OpenAI отримує галузь, регіон, послуги, аудиторію та опис бізнесу з профілю вашого сайту (поля з назвою бренду й доменом не додаються) і складає запитання. ChatGPT (OpenAI) і Perplexity відповідають на них з вебпошуком. Потім OpenAI отримує відповіді обох асистентів, щоб виділити названі в них бізнеси та сайти. Google і Anthropic для зрізу нічого не отримують.

Щоб показувати орієнтовні ціни в гривнях і злотих, наш сервер бере курс долара США з Національного банку України та Narodowy Bank Polski за фіксованими адресами, лише поки моніторинг увімкнено. Даних про вас їм не передають.

### ru

**ИИ-провайдеры в мониторинге.** При каждой проверке мы отправляем каждый вопрос, который приходится на эту проверку, в официальные API ассистентов: один запрос на ассистента, с наших серверов; неудачный или изменившийся ответ можем запросить повторно. Мы добавляем постоянные инструкции, но не ваш аккаунт, историю или местоположение сверх того, что сказано в вопросе.

- **OpenAI** (ChatGPT): отвечает на ваши вопросы с веб-поиском. Также получает: ответы всех ассистентов, чтобы выделить названные в них бизнесы и сайты; данные из профиля вашего бизнеса (отрасль, регион, услуги, аудиторию, описание бизнеса), чтобы предложить вопросы; а когда вы заказываете черновик FAQ — название бренда, адрес сайта, нишу, город, услуги, тексты ваших вопросов, адрес и заголовок главной страницы. Запросы отправляются с `store: false`; по умолчанию данные API не используются для обучения, а журнал для мониторинга злоупотреблений может храниться до 30 дней.
- **Perplexity**: получает только ваши вопросы и отвечает на них с веб-поиском. По умолчанию не обучается на данных API; zero data retention (режим без хранения запросов и ответов) не является его стандартным режимом. Названия бизнесов и сайты, на которые ссылаются его ответы, могут появляться в приложении и в ежемесячном PDF-отчёте (Pro и Agency); в отчёте также могут быть адреса некоторых цитируемых страниц (страниц каталогов, в адресе или заголовке которых есть название вашего бизнеса или домен); его ответы также отправляются в OpenAI, чтобы выделить названия.
- **Google** (Gemini): получает ваши вопросы и отвечает на них **без** Google Search, из знаний модели.
- **Anthropic** (Claude): на планах Pro и Agency раз в месяц отвечает на ваши приоритетные вопросы с веб-поиском. Для ежемесячного аудита также получает профиль вашего бизнеса и текст ваших публичных страниц и проверяет по ним ответы Claude и ChatGPT, в том числе тон, которым они описывают ваш бизнес. По его коммерческим условиям не обучается на этих данных.
- **Telegram**: только если вы его подключили. Получает идентификатор чата и тексты наших оповещений и дайджеста.

Ежемесячное полное сканирование, входящее в подписку, использует Anthropic и OpenAI так, как описано для разовых аудитов: сначала Anthropic составляет discovery-вопросы из настроек отрасли, предложения, региона, аудитории и языка без вашего бренда или домена; на них отвечают оба; отдельные прямые вопросы называют ваш бренд или домен. Google и Perplexity участия в этих сканированиях не принимают.

**Бесплатный срез.** OpenAI получает отрасль, регион, услуги, аудиторию и описание бизнеса из профиля вашего сайта (поля с названием бренда и доменом не добавляются) и составляет вопросы. ChatGPT (OpenAI) и Perplexity отвечают на них с веб-поиском. Затем OpenAI получает ответы обоих ассистентов, чтобы выделить названные в них бизнесы и сайты. Google и Anthropic для среза ничего не получают.

Чтобы показывать ориентировочные цены в гривнах и злотых, наш сервер берёт курс доллара США из Национального банка Украины и Narodowy Bank Polski по фиксированным адресам, только пока мониторинг включён. Данные о вас им не передаются.

---

## P4. Correction: web search and the opt-in Gemini (OWNER-QUEUE 1)

Current texts say discovery questions of one-time scans run with each provider's web search. That is true for Claude, ChatGPT and the opt-in Perplexity, but not for the opt-in Gemini. Publish together with commit `1a9d7b40`, which switches Gemini's search off (it is on the monitoring branch, not on `main`: checked against `origin/main` at 8f62c9e8). <!-- apps/api/src/orchestrator/geo.ts:503; packages/ai/src/perplexity-provider.ts:196-198 -->

Add this sentence at each place below.

| Place | en | uk | ru |
|---|---|---|---|
| `PrivacyPolicy.tsx` `privacy-use` (en ~752-760, uk ~304-315) and `privacy-providers`, the Gemini and Perplexity bullet (en ~854, uk ~408); `PrivacyPolicy.ru.tsx` ~208-218, ~290-322 | Perplexity answers these questions with its own web search; Gemini answers them without Google Search, from model knowledge. | Perplexity відповідає на ці запитання з власним вебпошуком; Gemini — без Google Search, зі знань моделі. | Perplexity отвечает на эти вопросы со своим веб-поиском; Gemini — без Google Search, из знаний модели. |
| Scan form notice `aiConsentOptInBody`: `apps/web/src/i18n.ts` en ~876, uk ~1958; `i18n.ru.scan.ts` ~97 | Gemini answers them without Google Search. | Gemini відповідає на них без Google Search. | Gemini отвечает на них без Google Search. |
| `apps/web/src/faq-copy.ts` en ~208, uk ~534; `faq-copy.ru.ts` ~135 | If you add Gemini, it answers without Google Search. | Якщо ви додаєте Gemini, він відповідає без Google Search. | Если вы добавляете Gemini, он отвечает без Google Search. |
| `apps/web/src/checks-copy.en.ts` ~158, `checks-copy.uk.ts` ~161, `checks-copy.ru.ts` ~164 | Gemini answers without Google Search. | Gemini відповідає без Google Search. | Gemini отвечает без Google Search. |

---

## P5. `privacy-retention` — add monitoring terms

### en

**Monitoring and free snapshot.**

| Data | Kept for |
|---|---|
| Answer text, cited addresses, extracted names | 12 months from the answer, then emptied; the counts stay <!-- monitoring/retention.ts:30, :56-75; monitoring/retention-windows.ts:8 (365 days) --> |
| Aggregates (results, mentions, positions, shares, trends), sites, questions, the list of things to fix, in-app alerts | while the subscription exists (also while paused or unpaid), and 12 months after it has been cancelled and ended, or after you remove the site; deleted at once with the account <!-- monitoring/retention.ts:34, :105-127; monitoring/data-deletion.ts:23-30; packages/contracts/src/subscription.ts:31-33 --> |
| Health-check data from public pages | 12 months <!-- monitoring/retention.ts:31, :140-142 --> |
| Drafts | 12 months <!-- monitoring/retention.ts:33, :144-146 --> |
| Records of monitoring emails and Telegram messages | 90 days after sending; failed or skipped ones, 90 days from creation <!-- monitoring/retention.ts:32, :93-103 --> |
| Finished queue records | 30 days <!-- monitoring/retention.ts:29, :133-138 --> |
| Telegram chat id and username | until you unlink Telegram or delete the account <!-- monitoring/telegram/link.ts:137-178; monitoring/data-deletion.ts:21 --> |
| Unsubscribe token | until account deletion <!-- monitoring/data-deletion.ts:34 --> |
| Subscription and payment records, the payer's email hash, subscription consent records, notification settings | while the account exists; deleted with it. Creem keeps its own records as merchant of record. <!-- monitoring/data-deletion.ts:33-36; apps/api/prisma/schema.prisma:1218-1430; no other delete of these tables in apps/api/src --> |
| Scans and reports included monthly in a subscription | 365 days <!-- monitoring/retention.ts:37; data-retention.ts:156-161 --> |
| Free snapshot (questions, profile details, aggregated results, consent record) | 30 days from the request; deleted earlier with the account <!-- monitoring/snapshot/claim.ts:20, :168; monitoring/retention.ts:147-149; monitoring/data-deletion.ts:37 --> |
| Hashed IP address of a snapshot request (IPv6 /56 prefix) | 30 days, with the snapshot; deleted earlier with the account <!-- monitoring/snapshot/claim.ts:166; monitoring/retention.ts:147-149; monitoring/data-deletion.ts:37 --> |
| Record that your account has used its free snapshot | until account deletion <!-- apps/api/prisma/schema.prisma:1882-1887; monitoring/data-deletion.ts:38 --> |
| Record that a domain has used its free snapshot (domain, date, internal number of the snapshot) | 24 months, also after account deletion <!-- monitoring/retention.ts:35, :150-154; apps/api/prisma/schema.prisma:1889-1894 --> |

**Kept after account deletion.**

| Data | Kept for |
|---|---|
| That a domain has used its free snapshot: domain, date and the internal number of the deleted snapshot, with no link to the account | 24 months from the request <!-- monitoring/retention.ts:35, :150-154; apps/api/prisma/schema.prisma:1889-1894 has no account relation --> |
| Requests to the payment provider to cancel or refund a subscription | 90 days after the request is settled; a request that never settles is removed after 180 days <!-- subscriptions/cancel-requests.ts:19, :157-164; subscriptions/retention.ts:15, :37-59 --> |
| One-way hashes (SHA-256) of unfinished checkout references, so that a late payment notice is recognised | 30 days <!-- subscriptions/deletion-tombstones.ts:28-31; subscriptions/retention.ts:28-30 --> |
| Record of the deletion itself: a one-way hash of the account identifier and identifiers of the deleted scans | no fixed term <!-- data-retention.ts:697, :718-722, :546-560; no purge of AccountDeletionAudit or DeletedScan in the code --> |

Backups, logs and records held by the payment, email and AI providers follow the terms already stated in this section.

### uk

**Моніторинг і безкоштовний зріз.**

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
| Записи про підписку й платежі, хеш email платника, записи про згоди за підпискою, налаштування сповіщень | доки існує акаунт; видаляються разом із ним. Creem як merchant of record зберігає власні записи. |
| Сканування та звіти, що щомісяця входять у підписку | 365 днів |
| Безкоштовний зріз (запитання, дані профілю, зведені результати, запис про згоду) | 30 днів від замовлення; раніше — разом з акаунтом |
| Хеш IP-адреси запиту зрізу (префікс /56 для IPv6) | 30 днів, разом зі зрізом; раніше — разом з акаунтом |
| Запис про те, що акаунт використав безкоштовний зріз | до видалення акаунта |
| Запис про те, що домен використав безкоштовний зріз (домен, дата, внутрішній номер зрізу) | 24 місяці, також після видалення акаунта |

**Зберігається після видалення акаунта.**

| Дані | Строк зберігання |
|---|---|
| Те, що домен використав безкоштовний зріз: домен, дата й внутрішній номер видаленого зрізу, без звʼязку з акаунтом | 24 місяці від замовлення |
| Запити до платіжного провайдера на скасування чи повернення коштів за підписку | 90 днів після виконання запиту; запит, який так і не виконано, видаляється через 180 днів |
| Односторонні хеші (SHA-256) номерів незавершених оплат, щоб розпізнати запізніле повідомлення про платіж | 30 днів |
| Запис про саме видалення: односторонній хеш ідентифікатора акаунта та ідентифікатори видалених сканувань | без визначеного строку |

Резервні копії, журнали та записи платіжного, поштового й AI-провайдерів — за строками, вже вказаними в цьому розділі.

### ru

**Мониторинг и бесплатный срез.**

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
| Записи о подписке и платежах, хеш email плательщика, записи о согласиях по подписке, настройки уведомлений | пока существует аккаунт; удаляются вместе с ним. Creem как merchant of record хранит собственные записи. |
| Сканирования и отчёты, ежемесячно входящие в подписку | 365 дней |
| Бесплатный срез (вопросы, данные профиля, сводные результаты, запись о согласии) | 30 дней с заказа; раньше — вместе с аккаунтом |
| Хеш IP-адреса запроса среза (префикс /56 для IPv6) | 30 дней, вместе со срезом; раньше — вместе с аккаунтом |
| Запись о том, что аккаунт использовал бесплатный срез | до удаления аккаунта |
| Запись о том, что домен использовал бесплатный срез (домен, дата, внутренний номер среза) | 24 месяца, также после удаления аккаунта |

**Хранится после удаления аккаунта.**

| Данные | Срок хранения |
|---|---|
| То, что домен использовал бесплатный срез: домен, дата и внутренний номер удалённого среза, без связи с аккаунтом | 24 месяца с заказа |
| Запросы к платёжному провайдеру на отмену или возврат денег за подписку | 90 дней после выполнения запроса; запрос, который так и не выполнен, удаляется через 180 дней |
| Односторонние хеши (SHA-256) номеров незавершённых оплат, чтобы распознать запоздавшее уведомление о платеже | 30 дней |
| Запись о самом удалении: односторонний хеш идентификатора аккаунта и идентификаторы удалённых сканирований | без определённого срока |

Резервные копии, журналы и записи платёжного, почтового и ИИ-провайдеров — по срокам, уже указанным в этом разделе.

---

## P6. `privacy-rights` — add

### en

You can delete your account at any time. If you have a subscription, it is first cancelled at once at the payment provider, and the paid time that remains is forfeited; if the provider cannot confirm the cancellation, the account is not deleted and you can try again. Ask for any refund you are entitled to before you delete the account. An unfinished checkout has to be completed or dropped first. Your monitoring data is then deleted; what is kept afterwards is listed under "Storage and deletion". <!-- subscriptions/account-deletion-guard.ts:49-77; monitoring/data-deletion.ts:12-39 -->

A free snapshot is shown only to the account that made it. If someone else adds the same domain, they learn only that the domain already had a free snapshot, and its date. <!-- monitoring/snapshot/service.ts:138-141, :179-186; monitoring/snapshot/claim.ts:25-34; monitoring/snapshot/routes.ts:86-92 -->

### uk

Ви можете видалити акаунт будь-коли. Якщо у вас є підписка, спочатку вона одразу скасовується в платіжного провайдера, а оплачений залишок часу втрачається; якщо провайдер не може підтвердити скасування, акаунт не видаляється і ви можете спробувати ще раз. Попросіть повернення, на яке маєте право, до видалення акаунта. Незавершену оплату треба спершу завершити або відмовитися від неї. Після цього ваші дані моніторингу видаляються; що зберігається далі, перелічено в розділі про зберігання та видалення.

Безкоштовний зріз бачить лише той акаунт, який його зробив. Якщо хтось інший додасть той самий домен, він дізнається тільки, що для домену вже був безкоштовний зріз, і його дату.

### ru

Вы можете удалить аккаунт в любой момент. Если у вас есть подписка, сначала она сразу отменяется у платёжного провайдера, а оставшееся оплаченное время не возвращается; если провайдер не может подтвердить отмену, аккаунт не удаляется и вы можете попробовать ещё раз. Попросите возврат, на который имеете право, до удаления аккаунта. Незавершённую оплату нужно сначала завершить или отказаться от неё. После этого ваши данные мониторинга удаляются; что хранится дальше, перечислено в разделе о хранении и удалении.

Бесплатный срез видит только тот аккаунт, который его сделал. Если кто-то другой добавит тот же домен, он узнает только, что для домена уже был бесплатный срез, и его дату.

---

## Before publishing (notes for the owner, not policy text)

Closed since the first draft: the payment screen now names OpenAI, Perplexity, Google and Anthropic and says what each receives (notice version `monitoring-processing-notice-v1`), and the free snapshot is built and matches the text above. <!-- apps/web/src/monitoring/SubscriptionPlanPicker.tsx:61-79, :186; apps/web/src/monitoring/subscription-copy-en.ts:85-88; packages/ai/src/monitoring-consent.ts:20-25; monitoring/snapshot/ -->

Ordered by risk.

1. **OPEN. Publish order.** The payment screen and the snapshot checkbox link to the current Privacy Policy, which says nothing about monitoring or the snapshot. Publish P1 to P6 before `MONITORING_ENABLED` and `MONITORING_SNAPSHOT_ENABLED` are switched on. <!-- apps/web/src/monitoring/SubscriptionPlanPicker.tsx:73; apps/web/src/monitoring/VisibilitySnapshotPage.tsx:526-533 -->
2. **OPEN (lawyer). Legal basis.** P2 gives performance of the contract for the subscription and consent for the free snapshot (ruling D-C107). A lawyer should confirm it, including for data about sole proprietors and doctors in the business details. <!-- apps/web/src/monitoring/subscription-copy-en.ts:85-88; apps/web/src/monitoring/visibility-snapshot-copy.ts:83-84 -->
3. **OPEN. Support messages** reach us through Telegram, and the current policy does not say so (see SUBPROCESSORS-DRAFT, "Before publishing"). <!-- support/support-channel.ts:19-56; no "Telegram" in apps/web/src/legal/PrivacyPolicy.tsx -->
4. **OPEN (lawyer). International transfers.** The current wording names only the United States; Telegram is not a US company. The transfer mechanism and any data processing agreement are unknown for Perplexity and Telegram. Offering złoty prices may bring Polish customers under GDPR Art. 3(2), which needs an EU representative (Art. 27). <!-- apps/web/src/legal/PrivacyPolicy.tsx:921-923; apps/web/src/monitoring-price-format.ts:62-76 -->
5. **OPEN (lawyer). Perplexity output terms.** They allow output only "within the Customer Applications". Answer text is shown only in the app, but it is also sent to OpenAI to extract names, and names, cited sites and some cited page addresses appear in the PDF report. <!-- docs/monitoring/FACTS.md:245-250; monitoring/runs/engine-requests.ts:263-282; monitoring/reports/monthly-report.ts:190-202 -->
6. **OPEN. A published sentence becomes untrue.** "Linked purchase records remain as needed for contract, accounting, tax, fraud and dispute obligations" does not hold for subscriptions: their records are deleted with the account. Change the sentence or keep the records. <!-- apps/web/src/legal/PrivacyPolicy.tsx:965-966; monitoring/data-deletion.ts:35-36 -->
7. **OPEN. The 14-day refund comes back after account deletion.** The first-subscription test looks at stored subscriptions, so after deletion the same email is a first customer again. Keep a hash and say so, or accept it. <!-- subscriptions/refunds.ts:51-71, :107-110; monitoring/data-deletion.ts:36 -->
8. **OPEN (lawyer). Names from third parties.** People named in answers or competitor lists are not told (GDPR Art. 14). <!-- apps/api/prisma/schema.prisma:1601 competitorsJson -->
9. **OPEN. Snapshot checkbox wording.** It says the business details and the questions go to OpenAI and Perplexity. It does not say that OpenAI also reads Perplexity's answers. Decide whether to change the box (a changed notice needs a new notice version). <!-- apps/web/src/monitoring/visibility-snapshot-copy.ts:83-84; monitoring/snapshot/snapshot-ask.ts:156-178, :227 -->
10. **OPEN. Proof of notice and consent.** The snapshot consent is stored only inside the snapshot, so it is deleted after 30 days while the domain record stays 24 months. The subscription record is deleted with the account. Decide whether either must be kept longer. <!-- monitoring/snapshot/service.ts:86; monitoring/retention.ts:147-154; monitoring/data-deletion.ts:33, :37 -->
11. **OPEN. Renewal reminder records.** They are not covered by the 90-day purge and stay until account deletion. Decide whether to purge them or to say so. <!-- subscriptions/renewal-reminder.ts:19; monitoring/retention.ts:99-101; data-retention.ts:751 -->
12. **OPEN. In-app alerts have no 90-day purge.** They go with their site or with the account, as listed with the site data above. PLAN-9 §6.1 says "alert and notification records, 90 days". <!-- monitoring/retention.ts:93-103, :129-165; monitoring/data-deletion.ts:24; apps/api/prisma/schema.prisma:1761-1790 -->
13. **OPEN. A subscription that stays unpaid and is never cancelled** keeps its sites, questions and counts with no end date (answer text, health data and drafts still go after 12 months). <!-- monitoring/retention.ts:109-127; packages/contracts/src/subscription.ts:31-33 -->
14. **OPEN. Queued cancellation requests** (they can carry refunds) are kept 90 days after they are done and pending ones 180 days from creation. A request done late can therefore be kept longer than 180 days in all, which PLAN-9 §6.1 gives as the maximum. <!-- subscriptions/cancel-requests.ts:19, :157-164; subscriptions/retention.ts:15, :37-59 -->
15. **OPEN. The account deletion record** (hashed account id, identifiers of deleted scans) has no retention term in the code. The current policy covers it only as "minimal records". <!-- data-retention.ts:697-709, :718-722; no purge of AccountDeletionAudit or DeletedScan -->
16. The web server access log may contain unsubscribe tokens (OWNER-QUEUE 32). The text above promises nothing about logs; consider filtering them before launch.
17. The current sentence in `privacy-retention` "Free and Basic reports: 30 days" needs the exception for scans included in a subscription (365 days), and the "removed within 30 days" sentence stays true for monitoring, which is deleted immediately.
18. Changing the scan notice text (P4) may need a new notice version for one-time scans.
