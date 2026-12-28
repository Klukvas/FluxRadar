DRAFT. Not published. Publishing is the owner's step (OWNER-QUEUE 14).

# DRAFT — not published, needs owner review: subprocessors for monitoring

A change list against section `privacy-providers` of `apps/web/src/legal/PrivacyPolicy.tsx` (and `PrivacyPolicy.ru.tsx`). Nothing here is live. "Since" is the day monitoring is switched on in production; the owner fills in the date. The services below receive nothing for monitoring while `MONITORING_ENABLED` is off.

<!--
Code references: paths are relative to apps/api/src/ unless they start with apps/, packages/ or docs/.
The uk and ru tables state the same facts as the en table, so references are given once.
Processing locations of the AI providers and of Telegram are not recorded in the code or in docs/monitoring/FACTS.md,
so no country is claimed for them; the current policy's international-processing wording applies.
-->

## en

| Name | Purpose | Data sent | Location and terms | Since |
|---|---|---|---|---|
| OpenAI | ChatGPT answers with web search; extraction of names and sources from answers; question suggestions; FAQ drafts <!-- monitoring/runs/engine-requests.ts:221-282; monitoring/questions/generate.ts:81-115; monitoring/drafts/prompts.ts:48-58, :127-137 --> | your question texts; answer texts; for suggestions: industry, region, services, audience, business description; for FAQ drafts: brand name, site address, niche, city, services, question texts, home page address and title | outside Ukraine; [API data controls](https://developers.openai.com/api/docs/guides/your-data) (abuse logs up to 30 days) <!-- docs/monitoring/FACTS.md:234 --> | [launch date] |
| Perplexity | answers with web search <!-- monitoring/runs/engine-requests.ts:27-32, :45-47 --> | your question texts | outside Ukraine; [API terms](https://www.perplexity.ai/hub/legal/perplexity-api-terms-of-service) (no training on API data by default; zero data retention not default) <!-- docs/monitoring/FACTS.md:245-250 --> | [launch date] |
| Google (Gemini API) | answers from model knowledge, without Google Search <!-- monitoring/runs/engines.ts:144; monitoring/runs/engine-requests.ts:45-47 --> | your question texts | outside Ukraine; [Gemini API terms](https://ai.google.dev/gemini-api/terms) | [launch date] |
| Anthropic | Claude answers priority questions monthly with web search (Pro and Agency); one-time audits and monthly full scans as today <!-- monitoring/runs/run-plan.ts:145-161; packages/ai/src/monitoring-consent.ts:75-88 --> | your question texts; for scans, the data described for one-time audits | outside Ukraine; [commercial terms](https://www.anthropic.com/legal/commercial-terms) (no training) <!-- docs/monitoring/FACTS.md:237-238 --> | [launch date for monitoring; already used for audits] |
| Telegram | alerts and weekly digest, only if you link it <!-- monitoring/telegram/link.ts:111-122; monitoring/telegram/sender.ts --> | chat id, username, message text (site, numbers, dates, app links) <!-- monitoring/telegram/messages.ts, monitoring/telegram/digest-message.ts --> | outside Ukraine; [Privacy Policy](https://telegram.org/privacy) | [launch date] |

### Existing processors, unchanged

Listed as in the current policy, section `privacy-providers`; monitoring adds these uses:

- **Creem** (Armitage Labs OÜ): recurring payments, plan changes, cancellations and refunds. It receives your account email and a random checkout reference. <!-- subscriptions/checkout.ts:162-171 -->
- **Resend**: monitoring alerts, the weekly digest (with your question texts) and renewal reminders. <!-- email/mailer.ts:138; monitoring/alerts/digest-content.ts:5-8; subscriptions/renewal-reminder.ts:19 -->
- **Hetzner** (Germany): hosting of monitoring data.
- Analytics and error reporting: as the current policy says.

### Public data sources, no personal data sent

National Bank of Ukraine and Narodowy Bank Polski: exchange rates. <!-- PLANNED: docs/monitoring/PLAN-9.md D-C96 (line 99); the fetch is not in the code yet. Endpoints: docs/monitoring/FACTS.md section E -->

## uk

| Назва | Мета | Які дані передаються | Розташування та умови | З якої дати |
|---|---|---|---|---|
| OpenAI | відповіді ChatGPT з вебпошуком; виділення назв і джерел з відповідей; пропозиції запитань; чернетки FAQ | тексти запитань і відповідей; для пропозицій: галузь, регіон, послуги, аудиторія, опис бізнесу; для FAQ: назва бренду, адреса сайту, ніша, місто, послуги, тексти запитань, адреса й заголовок головної сторінки | поза Україною; API data controls (журнали зловживань до 30 днів) | [дата запуску] |
| Perplexity | відповіді з вебпошуком | тексти запитань | поза Україною; умови API (за замовчуванням не навчається на даних API; zero data retention не стандартний) | [дата запуску] |
| Google (Gemini API) | відповіді зі знань моделі, без Google Search | тексти запитань | поза Україною; Gemini API Terms | [дата запуску] |
| Anthropic | щомісячні відповіді Claude на пріоритетні запитання з вебпошуком (Pro та Agency); разові аудити й щомісячні повні сканування, як зараз | тексти запитань; для сканувань — дані, описані для разових аудитів | поза Україною; комерційні умови (без навчання) | [дата запуску моніторингу; для аудитів уже використовується] |
| Telegram | сповіщення та щотижневий дайджест, лише якщо ви його підключили | ідентифікатор чату, імʼя користувача, текст повідомлення (сайт, цифри, дати, посилання) | поза Україною; Privacy Policy | [дата запуску] |

Наявні обробники без змін; для моніторингу: Creem — регулярні платежі, зміни плану, скасування й повернення (email акаунта й випадковий номер оплати); Resend — сповіщення, дайджест із вашими запитаннями та нагадування про продовження; Hetzner (Німеччина) — хостинг. Аналітика — як у чинній Політиці. Публічні джерела даних без передавання персональних даних: Національний банк України та Narodowy Bank Polski (курси валют).

## ru

| Название | Цель | Какие данные передаются | Расположение и условия | С какой даты |
|---|---|---|---|---|
| OpenAI | ответы ChatGPT с веб-поиском; выделение названий и источников из ответов; предложения вопросов; черновики FAQ | тексты вопросов и ответов; для предложений: отрасль, регион, услуги, аудитория, описание бизнеса; для FAQ: название бренда, адрес сайта, ниша, город, услуги, тексты вопросов, адрес и заголовок главной страницы | вне Украины; API data controls (журналы злоупотреблений до 30 дней) | [дата запуска] |
| Perplexity | ответы с веб-поиском | тексты вопросов | вне Украины; условия API (по умолчанию не обучается на данных API; zero data retention не стандартный) | [дата запуска] |
| Google (Gemini API) | ответы из знаний модели, без Google Search | тексты вопросов | вне Украины; Gemini API Terms | [дата запуска] |
| Anthropic | ежемесячные ответы Claude на приоритетные вопросы с веб-поиском (Pro и Agency); разовые аудиты и ежемесячные полные сканирования, как сейчас | тексты вопросов; для сканирований — данные, описанные для разовых аудитов | вне Украины; коммерческие условия (без обучения) | [дата запуска мониторинга; для аудитов уже используется] |
| Telegram | оповещения и еженедельный дайджест, только если вы его подключили | идентификатор чата, имя пользователя, текст сообщения (сайт, цифры, даты, ссылки) | вне Украины; Privacy Policy | [дата запуска] |

Существующие обработчики без изменений; для мониторинга: Creem — регулярные платежи, смена плана, отмены и возвраты (email аккаунта и случайный номер оплаты); Resend — оповещения, дайджест с вашими вопросами и напоминания о продлении; Hetzner (Германия) — хостинг. Аналитика — как в действующей Политике. Публичные источники данных без передачи персональных данных: Национальный банк Украины и Narodowy Bank Polski (курсы валют).

## Before publishing (notes for the owner)

1. Add the processing location of each AI provider and of Telegram from their current terms; "outside Ukraine" is a placeholder.
2. The checkout must name the four AI providers before consent is recorded (PRIVACY-DRAFT, "Before publishing", item 1).
3. Support form messages are delivered to us through Telegram today. The current policy text was not found to say so; check it while editing this section. <!-- support/support-channel.ts:19-56; no "Telegram" in apps/web/src/legal/PrivacyPolicy.tsx -->
