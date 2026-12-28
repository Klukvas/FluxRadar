DRAFT. Not published. Publishing is the owner's step (OWNER-QUEUE 14).

# DRAFT — not published, needs owner review: Terms of Service changes for monitoring

A change list against `apps/web/src/legal/TermsOfService.tsx` (Russian from line 53, Ukrainian from line 245, English from line 432). Nothing here is live. The Ukrainian text controls. The new effective date (`TERMS_EFFECTIVE`) is set when the owner publishes. Read "Before publishing" at the end first.

<!--
Code references: paths are relative to apps/api/src/ unless they start with apps/, packages/ or docs/.
The uk and ru blocks state the same facts as the en block above them, so references are given once.
"PLANNED" marks a fact that comes from docs/monitoring/PLAN-9.md and is not in the code yet.
-->

| # | Section (id) | Change |
|---|---|---|
| T1 | `terms-operator`, `terms-service` | mention monitoring |
| T2 | `terms-paid` | limit the current refund text to one-time audits |
| T3 | new `terms-subscription`, after `terms-paid` | the subscription |
| T4 | new `terms-snapshot` | the free visibility snapshot |
| T5 | `terms-results` | what monitoring measures and does not promise |

---

## T1. `terms-operator`, `terms-service`

### en

`terms-operator`: replace "the party to these Terms for delivery of the audit" with "the party to these Terms for delivery of the audit and of the monitoring service".

`terms-service`, add: "Monitoring is a subscription that asks AI assistants your questions on a schedule, shows how often and where your business is mentioned, and checks the health of your public pages every week. It does not change your site." <!-- monitoring/runs/run-plan.ts:8-18; monitoring/health/summary.ts:32-37 -->

### uk

`terms-operator`: додати, що ФОП є стороною Умов також щодо послуги моніторингу.

`terms-service`, додати: «Моніторинг — це підписка: за розкладом ми ставимо AI-асистентам ваші запитання, показуємо, як часто і на якому місці згадують ваш бізнес, і щотижня перевіряємо стан ваших публічних сторінок. Ваш сайт ми не змінюємо».

### ru

`terms-operator`: добавить, что ФЛП является стороной Условий также по услуге мониторинга.

`terms-service`, добавить: «Мониторинг — это подписка: по расписанию мы задаём AI-ассистентам ваши вопросы, показываем, как часто и на каком месте упоминают ваш бизнес, и каждую неделю проверяем состояние ваших публичных страниц. Ваш сайт мы не изменяем».

---

## T2. `terms-paid` — the existing text covers one-time audits only

The current paragraph "FluxRadar offers no voluntary refunds except..." would contradict the subscription refunds.

| | New opening of that paragraph |
|---|---|
| en | For one-time audits, FluxRadar offers no voluntary refunds except... (rest unchanged). Subscriptions follow "Monitoring subscription". |
| uk | Щодо разових аудитів FluxRadar не пропонує добровільного повернення коштів, крім... (далі без змін). Для підписки діє розділ «Підписка на моніторинг». |
| ru | По разовым аудитам FluxRadar не предлагает добровольного возврата денег, кроме... (далее без изменений). Для подписки действует раздел «Подписка на мониторинг». |

---

## T3. New section `terms-subscription` — "Monitoring subscription"

### en

**Plans (values as configured at launch).** <!-- apps/api/config/monitoring/tiers.json:19-86 -->

| | Monitor | Pro | Agency |
|---|---|---|---|
| Price per month | $29 | $79 | $249 |
| Price per year | $290 | $790 | $2,490 |
| Sites | 1 | 3 | 10 |
| Tracked questions | 25 | 100 | 300 |
| Questions asked every week | 25 | 50 | 100 |
| Further questions asked monthly, up to | 0 | 50 | 200 |
| Priority questions asked of Claude monthly | 0 | 25 | 100 |
| Tracked competitors | 3 | 5 | 5 |
| Monthly full scan of each site | Basic | Complete | Complete |
| Monthly report | none | PDF | PDF with your branding |

On Agency you can add sites for $15 per month or $150 per year each, with the same billing period as your plan. Each monthly full scan uses up to 100 assistant requests. <!-- apps/api/config/monitoring/tiers.json:81-86, :9-11; subscriptions/checkout.ts (extra sites only with an active Agency plan); subscriptions/addon.ts:66-68; monitoring/scheduler/monthly-work.ts:175-182 -->

**Price and currency.** Prices are set in US dollars. Your bank or the payment page may show the amount in your currency. Paying yearly costs ten monthly prices: two months free. Creem is the merchant of record and calculates taxes. <!-- apps/api/config/monitoring/tiers.json:21-22, :41-42, :61-62, :82-83; docs/monitoring/FACTS.md:102-106 -->

**Renewal.** The subscription renews automatically for the same period until you cancel. For yearly plans we email a reminder 15 to 45 days before renewal. <!-- subscriptions/renewal-reminder.ts:17-18, :58-69 -->

**Cancellation.** You can cancel at any time in your account. You keep access until the end of the period you paid for, and until then you can resume. If a payment is already overdue and the paid period has ended, cancellation takes effect at once. <!-- subscriptions/cancel.ts:46-52, :116-123; subscriptions/access.ts:61-102 -->

**Refunds.**
- Monthly plans: a full refund within 14 days of the first payment of your first FluxRadar subscription, covering all payments of that period, including charges for a plan upgrade or extra sites. It is not available on later subscriptions. <!-- subscriptions/subscription-state.ts:40; subscriptions/refunds.ts:46-111 -->
- Yearly plans: on request, a refund for the unused part of the year. We confirm the amount and make this refund by hand. <!-- subscriptions/refunds.ts:100-111, :155-183, :185-191 -->
- The price of an earlier one-time scan is not credited towards a subscription. <!-- docs/monitoring/PLAN.md D-C11; no discount code is sent: subscriptions/checkout.ts:162-171 -->
- A full refund of a period's payment ends access at once and cancels that period's monthly scans. A partial refund of the plan payment also ends access. A payment dispute ends access, cancels the subscription and voids that period's monthly scans. <!-- subscriptions/payment-refund.ts:23-34, :138-190; subscriptions/refunds.ts:370-395 -->

Rights that cannot be waived under applicable law continue to apply.

**Changing plan.** An upgrade takes effect at once and you are charged the prorated difference; the monthly items of the new plan start with the next service month. A downgrade takes effect from the next billing period. Sites and questions above the new limits are paused, not deleted. <!-- subscriptions/plan-change.ts:1-11, :177, :199; subscriptions/enforce-limits.ts:82-157 -->

**Failed payment.** You have 7 days of grace. After that monitoring pauses; your data is kept, and monitoring resumes when the payment succeeds. Monthly work waits until the overdue payment succeeds. <!-- subscriptions/creem-subscription-config.ts:47, :111; subscriptions/access.ts:61-102; subscriptions/enforce-limits.ts:187-209 -->

**Starting right away.** Before payment you ask us to start monitoring at once. If you are a consumer in the EU, you give this express consent and acknowledge its effect on your right of withdrawal as far as the law provides. This does not remove any right that cannot be waived. <!-- apps/web/src/monitoring/subscription-copy-en.ts:83-84; packages/contracts/src/subscription.ts:111-124; subscriptions/checkout.ts records the time -->

**No trial.** There is no free trial of the subscription. The free visibility snapshot is a separate, one-time check.

**Deleting your account** cancels the subscription at once. The paid time that remains is forfeited. <!-- subscriptions/account-deletion-guard.ts:49-77 -->

### uk

**Плани (значення, налаштовані на момент запуску).**

| | Monitor | Pro | Agency |
|---|---|---|---|
| Ціна за місяць | $29 | $79 | $249 |
| Ціна за рік | $290 | $790 | $2 490 |
| Сайтів | 1 | 3 | 10 |
| Запитань під наглядом | 25 | 100 | 300 |
| Запитань щотижня | 25 | 50 | 100 |
| Решта запитань щомісяця, до | 0 | 50 | 200 |
| Пріоритетних запитань до Claude щомісяця | 0 | 25 | 100 |
| Конкурентів під наглядом | 3 | 5 | 5 |
| Щомісячне повне сканування кожного сайту | Basic | Complete | Complete |
| Щомісячний звіт | немає | PDF | PDF з вашим брендом |

На Agency можна додавати сайти по $15 на місяць або $150 на рік кожен, з тим самим періодом оплати, що й план. Кожне щомісячне повне сканування використовує до 100 запитів до асистентів.

**Ціна та валюта.** Ціни встановлено в доларах США. Ваш банк або платіжна сторінка можуть показувати суму у вашій валюті. Річна оплата дорівнює десяти місячним: два місяці безкоштовно. Creem є merchant of record і нараховує податки.

**Продовження.** Підписка автоматично продовжується на такий самий період, доки ви її не скасуєте. Для річних планів ми надсилаємо лист-нагадування за 15–45 днів до продовження.

**Скасування.** Ви можете скасувати підписку будь-коли в акаунті. Доступ зберігається до кінця оплаченого періоду, і до того часу підписку можна відновити. Якщо платіж уже прострочено, а оплачений період закінчився, скасування діє одразу.

**Повернення коштів.**
- Місячні плани: повне повернення протягом 14 днів від першого платежу за вашу першу підписку FluxRadar — усі платежі цього періоду, включно з доплатами за вищий план чи додаткові сайти. Для наступних підписок недоступне.
- Річні плани: на ваш запит — повернення за невикористану частину року. Суму ми підтверджуємо й повертаємо вручну.
- Вартість раніше купленого разового сканування не зараховується в підписку.
- Повне повернення платежу за період одразу припиняє доступ і скасовує щомісячні сканування цього періоду. Часткове повернення платежу за план також припиняє доступ. Оскарження платежу припиняє доступ, скасовує підписку та щомісячні сканування цього періоду.

Права, від яких не можна відмовитися за законом, зберігаються.

**Зміна плану.** Підвищення плану діє одразу, з вас стягується пропорційна доплата; щомісячні складові нового плану починаються з наступного місяця послуги. Пониження діє з наступного періоду оплати. Сайти й запитання понад нові ліміти призупиняються, а не видаляються.

**Неуспішна оплата.** У вас є 7 днів пільгового періоду. Після цього моніторинг призупиняється; дані зберігаються, і моніторинг відновлюється після успішної оплати. Щомісячні роботи чекають на успішну оплату.

**Початок одразу.** Перед оплатою ви просите почати моніторинг негайно. Якщо ви споживач у ЄС, ви надаєте на це пряму згоду й визнаєте її вплив на право відмови від договору тією мірою, якою це передбачає закон. Це не скасовує прав, від яких не можна відмовитися.

**Без пробного періоду.** Безкоштовного пробного періоду підписки немає. Безкоштовний знімок видимості — окрема разова перевірка.

**Видалення акаунта** одразу скасовує підписку. Оплачений залишок часу втрачається.

### ru

**Планы (значения, настроенные на момент запуска).**

| | Monitor | Pro | Agency |
|---|---|---|---|
| Цена в месяц | $29 | $79 | $249 |
| Цена в год | $290 | $790 | $2 490 |
| Сайтов | 1 | 3 | 10 |
| Отслеживаемых вопросов | 25 | 100 | 300 |
| Вопросов каждую неделю | 25 | 50 | 100 |
| Остальных вопросов ежемесячно, до | 0 | 50 | 200 |
| Приоритетных вопросов к Claude ежемесячно | 0 | 25 | 100 |
| Отслеживаемых конкурентов | 3 | 5 | 5 |
| Ежемесячное полное сканирование каждого сайта | Basic | Complete | Complete |
| Ежемесячный отчёт | нет | PDF | PDF с вашим брендом |

На Agency можно добавлять сайты по $15 в месяц или $150 в год каждый, с тем же периодом оплаты, что и план. Каждое ежемесячное полное сканирование использует до 100 запросов к ассистентам.

**Цена и валюта.** Цены установлены в долларах США. Ваш банк или платёжная страница могут показывать сумму в вашей валюте. Годовая оплата равна десяти месячным: два месяца бесплатно. Creem является merchant of record и начисляет налоги.

**Продление.** Подписка автоматически продлевается на такой же период, пока вы её не отмените. Для годовых планов мы присылаем письмо-напоминание за 15–45 дней до продления.

**Отмена.** Вы можете отменить подписку в любой момент в аккаунте. Доступ сохраняется до конца оплаченного периода, и до этого времени подписку можно возобновить. Если платёж уже просрочен, а оплаченный период закончился, отмена действует сразу.

**Возврат денег.**
- Месячные планы: полный возврат в течение 14 дней с первого платежа за вашу первую подписку FluxRadar — все платежи этого периода, включая доплаты за более высокий план или дополнительные сайты. Для следующих подписок недоступен.
- Годовые планы: по вашему запросу — возврат за неиспользованную часть года. Сумму мы подтверждаем и возвращаем вручную.
- Стоимость ранее купленного разового сканирования не засчитывается в подписку.
- Полный возврат платежа за период сразу прекращает доступ и отменяет ежемесячные сканирования этого периода. Частичный возврат платежа за план также прекращает доступ. Оспаривание платежа прекращает доступ, отменяет подписку и ежемесячные сканирования этого периода.

Права, от которых нельзя отказаться по закону, сохраняются.

**Смена плана.** Повышение плана действует сразу, с вас списывается пропорциональная доплата; ежемесячные составляющие нового плана начинаются со следующего месяца услуги. Понижение действует со следующего периода оплаты. Сайты и вопросы сверх новых лимитов приостанавливаются, а не удаляются.

**Неуспешная оплата.** У вас есть 7 дней льготного периода. После этого мониторинг приостанавливается; данные сохраняются, и мониторинг возобновляется после успешной оплаты. Ежемесячные работы ждут успешной оплаты.

**Начало сразу.** Перед оплатой вы просите начать мониторинг немедленно. Если вы потребитель в ЕС, вы даёте на это прямое согласие и признаёте его влияние на право отказа от договора в той мере, в какой это предусмотрено законом. Это не отменяет прав, от которых нельзя отказаться.

**Без пробного периода.** Бесплатного пробного периода подписки нет. Бесплатный снимок видимости — отдельная разовая проверка.

**Удаление аккаунта** сразу отменяет подписку. Оставшееся оплаченное время сгорает.

---

## T4. New section `terms-snapshot` — "Free visibility snapshot"

All facts in this section are PLANNED: the snapshot is not built yet.

<!-- docs/monitoring/PLAN-9.md D-C91 (line 70), D-C92 (line 71), D-C93 (line 79), D-C94 (line 85), §3.2 (lines 248-285), D-C102 (line 127); limits in code already: monitoring/config.ts:480-485 -->

### en

The free snapshot asks ten questions about your market to ChatGPT and Perplexity, once, and shows aggregated results. It is a single observation, not a trend.

- You need an account with a confirmed email address and a site profile.
- One free snapshot per account and one per domain. After a domain has had its snapshot, it cannot have another for 24 months.
- There are also limits per IP address and per registrable domain, and a daily limit for the whole service. When the daily limit is reached, try again later.
- The result is shown only to the account that made it, for 30 days. Another account learns only that the domain already had a snapshot, and its date.

### uk

Безкоштовний знімок один раз ставить ChatGPT і Perplexity десять запитань про ваш ринок і показує зведені результати. Це одне спостереження, а не тренд.

- Потрібні акаунт із підтвердженим email і профіль сайту.
- Один безкоштовний знімок на акаунт і один на домен. Якщо домен уже мав знімок, інший можливий не раніше ніж через 24 місяці.
- Є також ліміти за IP-адресою та реєстрованим доменом і добовий ліміт на весь сервіс. Коли добовий ліміт вичерпано, спробуйте пізніше.
- Результат бачить лише акаунт, який зробив знімок, протягом 30 днів. Інший акаунт дізнається тільки, що для домену вже був знімок, і його дату.

### ru

Бесплатный снимок один раз задаёт ChatGPT и Perplexity десять вопросов о вашем рынке и показывает сводные результаты. Это одно наблюдение, а не тренд.

- Нужны аккаунт с подтверждённым email и профиль сайта.
- Один бесплатный снимок на аккаунт и один на домен. Если у домена уже был снимок, следующий возможен не раньше чем через 24 месяца.
- Есть также лимиты по IP-адресу и регистрируемому домену и суточный лимит на весь сервис. Когда суточный лимит исчерпан, попробуйте позже.
- Результат видит только аккаунт, сделавший снимок, в течение 30 дней. Другой аккаунт узнаёт только, что у домена уже был снимок, и его дату.

---

## T5. `terms-results` — add "What monitoring measures"

### en

- We ask the assistants' official APIs, never their consumer apps, with web search for ChatGPT, Perplexity and Claude. Each question is one request per assistant; ChatGPT and Claude run at most one web search per answer; Perplexity uses its fast search mode. <!-- monitoring/runs/engine-requests.ts:68-101, :221-238; packages/ai/src/perplexity-agent-provider.ts:209-210 -->
- No account, history or location is attached beyond what your question says. Requests are sent from our servers in the EU. <!-- monitoring/runs/engine-requests.ts:221-238; location: PLAN-9.md §5.2, Hetzner Germany in PrivacyPolicy.tsx privacy-providers -->
- Answers vary between runs and between people. We show shares and trends over the last four ISO weeks (UTC), each with the assistant and dates, not a copy of one person's screen. <!-- PLAN-9.md §5.3 -->
- A weekly result that changes against the previous one is asked once more. The earlier or the new result counts, whichever the second answer supports; a change that could not be rechecked is marked "unconfirmed". Monthly results and the free snapshot are single observations. A change of the assistant's model is marked. <!-- monitoring/runs/settle.ts:64-95 -->
- Gemini answers from model knowledge without web search, has its own panel and is not in the headline figure. "AI visibility" means ChatGPT and Perplexity. <!-- monitoring/runs/engine-requests.ts:45-47; PLAN-9.md §5.5, §5.7 (D-C14) -->
- The weekly health check reads public pages only: the home page and up to 10 key pages, at most 25 requests. Response time is measured from our location. If our check is blocked we say so; that does not mean your site is down. <!-- monitoring/health/summary.ts:32-37 -->
- Drafts are suggestions to check before publishing. llms.txt is a proposed convention that no assistant has confirmed using. FAQ markup promises no rich result. Before and after numbers are dated, show the number of answers and claim no cause. A directory is "not seen in answers", which does not mean you are not listed. <!-- PLAN-9.md §5.10, §5.11 -->
- Google AI Overviews and AI Mode are not measured. <!-- PLAN-9.md §5.13; monitoring/runs/engine-requests.ts:27-32 lists the only engines -->
- We do not guarantee a ranking, a recommendation or a mention by any assistant.

### uk

- Ми звертаємося до офіційних API асистентів, а не до їхніх споживчих застосунків, з вебпошуком для ChatGPT, Perplexity і Claude. Кожне запитання — один запит на асистента; ChatGPT і Claude роблять не більше одного вебпошуку на відповідь; Perplexity використовує швидкий режим пошуку.
- До запиту не додаються акаунт, історія чи місцезнаходження понад те, що сказано в запитанні. Запити йдуть з наших серверів у ЄС.
- Відповіді різняться між запусками та між людьми. Ми показуємо частки й тренди за останні чотири ISO-тижні (UTC) з назвою асистента та датами, а не копію чийогось екрана.
- Якщо щотижневий результат змінився проти попереднього, ми питаємо ще раз. Зараховується той результат, який підтверджує друга відповідь; зміна, яку не вдалося перевірити, позначається як непідтверджена. Щомісячні результати та безкоштовний знімок — одиничні спостереження. Зміну моделі асистента позначаємо.
- Gemini відповідає зі знань моделі без вебпошуку, має окрему панель і не входить у головний показник. «AI-видимість» — це ChatGPT і Perplexity.
- Щотижнева перевірка стану читає лише публічні сторінки: головну й до 10 ключових, не більше 25 запитів. Час відповіді вимірюється з нашої локації. Якщо нашу перевірку заблоковано, ми так і пишемо; це не означає, що сайт не працює.
- Чернетки — це пропозиції, які треба перевірити перед публікацією. llms.txt — запропонована домовленість, використання якої не підтвердив жоден асистент. Розмітка FAQ не гарантує розширеного результату. Цифри «до і після» мають дати й кількість відповідей і не стверджують причину. Каталог «не помічено у відповідях» — це не означає, що вас там немає.
- Google AI Overviews та AI Mode не вимірюються.
- Ми не гарантуємо позицію, рекомендацію чи згадку жодним асистентом.

### ru

- Мы обращаемся к официальным API ассистентов, а не к их потребительским приложениям, с веб-поиском для ChatGPT, Perplexity и Claude. Каждый вопрос — один запрос на ассистента; ChatGPT и Claude делают не более одного веб-поиска на ответ; Perplexity использует быстрый режим поиска.
- К запросу не добавляются аккаунт, история или местоположение сверх того, что сказано в вопросе. Запросы идут с наших серверов в ЕС.
- Ответы различаются между запусками и между людьми. Мы показываем доли и тренды за последние четыре ISO-недели (UTC) с названием ассистента и датами, а не копию чьего-то экрана.
- Если еженедельный результат изменился по сравнению с предыдущим, мы спрашиваем ещё раз. Засчитывается тот результат, который подтверждает второй ответ; изменение, которое не удалось проверить, помечается как неподтверждённое. Ежемесячные результаты и бесплатный снимок — единичные наблюдения. Смену модели ассистента отмечаем.
- Gemini отвечает из знаний модели без веб-поиска, имеет отдельную панель и не входит в главный показатель. «AI-видимость» — это ChatGPT и Perplexity.
- Еженедельная проверка состояния читает только публичные страницы: главную и до 10 ключевых, не более 25 запросов. Время ответа измеряется из нашей локации. Если нашу проверку заблокировали, мы так и пишем; это не значит, что сайт не работает.
- Черновики — это предложения, которые нужно проверить перед публикацией. llms.txt — предложенная договорённость, использование которой не подтвердил ни один ассистент. Разметка FAQ не гарантирует расширенного результата. Цифры «до и после» имеют даты и число ответов и не утверждают причину. Каталог «не замечен в ответах» — это не значит, что вас там нет.
- Google AI Overviews и AI Mode не измеряются.
- Мы не гарантируем позицию, рекомендацию или упоминание ни одним ассистентом.

---

## Before publishing (notes for the owner, not Terms text)

1. **Liability (`terms-liability`) does not cover a subscription.** It limits liability to "the amount paid for the specific affected audit". A limit for subscriptions is a legal choice; no wording is proposed here.
2. **Right of withdrawal.** The checkout box says the right "no longer applies" once monitoring has started, while `terms-paid` says the Terms do not claim it is automatically lost when an audit starts, and the refund rules above are narrower than a statutory withdrawal. A lawyer should align the box, `terms-paid` and T3. <!-- apps/web/src/monitoring/subscription-copy-en.ts:83-84 -->
3. **AI notice at checkout.** The checkout records consent to the AI providers without showing a notice that names them (see PRIVACY-DRAFT, "Before publishing", item 1).
4. The checkout refund text ("Yearly plans: a refund for the unused time on request") matches T3. The code estimates the yearly refund by days; PLAN-9 §6.2 speaks of unused months. T3 says "unused part of the year". <!-- subscriptions/refunds.ts:185-191 -->
5. A partial refund of a plan payment ends access, including one issued by hand in Creem. Take this into account before making a goodwill partial refund. <!-- subscriptions/payment-refund.ts:138-190 -->
6. The grace period is configurable (`MONITORING_GRACE_DAYS`, 0 to 60). The text says 7; keep them equal. <!-- subscriptions/creem-subscription-config.ts:111 -->
7. Prices and limits must match `tiers.json` on the day of publishing.
8. The snapshot (T4) must be checked against the code once built, and published only if it is enabled (OWNER-QUEUE 36). Anyone with a verified account can use up a domain's free snapshot by adding it to a profile (OWNER-QUEUE 41).
