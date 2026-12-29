DRAFT. Not published. Publishing is the owner's step (OWNER-QUEUE 14).

# DRAFT — not published, needs owner review: Terms of Service changes for monitoring

A change list against `apps/web/src/legal/TermsOfService.tsx` (Russian from line 53, Ukrainian from line 245, English from line 432). Nothing here is live. The Ukrainian text controls. The new effective date (`TERMS_EFFECTIVE`) is set when the owner publishes. Read "Before publishing" at the end first.

<!--
Code references: paths are relative to apps/api/src/ unless they start with apps/, packages/ or docs/.
The uk and ru blocks state the same facts as the en block above them, so references are given once.
Line numbers are those of commit 7dc7bc83 (the monitoring branch with the snapshot API, prices and web
pages merged).
-->

| # | Section (id) | Change |
|---|---|---|
| T1 | `terms-operator`, `terms-service` | mention monitoring |
| T2 | `terms-paid` | limit the current refund text to one-time audits |
| T3 | new `terms-subscription`, after `terms-paid` | the subscription |
| T4 | new `terms-snapshot` | the free visibility snapshot |
| T5 | `terms-results` | what monitoring measures and does not promise |
| T6 | `terms-use` | rules for tracked questions and free snapshots |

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

`terms-service`, добавить: «Мониторинг — это подписка: по расписанию мы задаём ИИ-ассистентам ваши вопросы, показываем, как часто и на каком месте упоминают ваш бизнес, и каждую неделю проверяем состояние ваших публичных страниц. Ваш сайт мы не изменяем».

---

## T2. `terms-paid` — the existing text covers one-time audits only

Two changes. The published sentence "Basic and Complete are one-time audits with no subscription or automatic renewal." and the current paragraph "FluxRadar offers no voluntary refunds except..." would both contradict the subscription. <!-- apps/web/src/legal/TermsOfService.tsx:101, :107 (ru), :292, :298 (uk), :478, :484 (en) -->

| | Replace the one-time sentence with | New opening of the refund paragraph |
|---|---|---|
| en | Basic and Complete bought on their own are one-time audits with no subscription or automatic renewal. Monthly scans included in a subscription follow "Monitoring subscription". | For one-time audits, FluxRadar offers no voluntary refunds except... (rest unchanged). Subscriptions follow "Monitoring subscription". |
| uk | Basic і Complete, придбані окремо, — разові аудити без підписки й автоматичного продовження. Щомісячні сканування, що входять у підписку, регулюються розділом «Підписка на моніторинг». | Щодо разових аудитів FluxRadar не надає добровільних повернень, крім... (далі без змін). Для підписки діє розділ «Підписка на моніторинг». |
| ru | Basic и Complete, купленные отдельно, — разовые аудиты без подписки и автоматического продления. Ежемесячные сканирования, входящие в подписку, регулируются разделом «Подписка на мониторинг». | По разовым аудитам FluxRadar не предоставляет добровольных возвратов, кроме... (далее без изменений). Для подписки действует раздел «Подписка на мониторинг». |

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

On Agency you can add sites for $15 per month or $150 per year each, with the same billing period as your plan. Each monthly full scan makes up to 100 assistant requests within a cost limit; a scan that reaches the limit ends as Partial and says so. <!-- apps/api/config/monitoring/tiers.json:81-86, :9-11; subscriptions/checkout.ts:112-118; monitoring/scheduler/monthly-work.ts:175-182; monitoring/monthly/grant-capabilities.ts:135-147, :287, :374-393; orchestrator/run-attempt.ts:709-717 -->

Extra sites are a separate charge with their own renewal date. While your Agency plan is active (not overdue, paused or cancelled) you can reduce or remove them; removed sites run to the end of their own paid period. If you move from Agency to a smaller plan, they end too; the screen shows the date. <!-- subscriptions/addon.ts:49-56, :96, :114-133; subscriptions/plan-change.ts:206-227; apps/web/src/monitoring/SubscriptionChangePlan.tsx:86 -->

**Price and currency.** Prices are set in US dollars. Your bank or the payment page may show the amount in your currency. Hryvnia and złoty amounts shown next to a price are approximate and for information only. Paying yearly costs ten monthly prices: two months free. Creem is the merchant of record and calculates taxes. <!-- apps/api/config/monitoring/tiers.json:3, :21-22, :41-42, :61-62, :82-83; subscriptions/checkout.ts:169-170; apps/web/src/monitoring-price-format.ts:1-2, :62-76; apps/web/src/monitoring/subscription-money.ts:34-39; docs/monitoring/FACTS.md:102-105 -->

**Renewal.** The subscription renews automatically for the same period until you cancel. For yearly plans we email a reminder 15 to 45 days before renewal. <!-- subscriptions/renewal-reminder.ts:17-18, :58-69 -->

**Cancellation.** You can cancel in your account while your subscription is active or a payment is overdue, including during the 7-day grace period. You keep access until the end of the period you paid for, and until then you can resume. If a payment is already overdue and the paid period has ended, cancellation takes effect at once. A paused subscription (billing is stopped at the payment provider and monitoring does not run) cannot be cancelled from your account: write to us and we will cancel it. Deleting your account also cancels it. <!-- subscriptions/cancel.ts:46-52, :95-98, :116-123, :136-155; subscriptions/access.ts:61-102; subscriptions/account-deletion-guard.ts:62-75; docs/monitoring/OWNER-QUEUE.md item 21 -->

**Refunds.**
- Monthly plans: a full refund within 14 days of the first payment of your first FluxRadar subscription, covering all payments of that period, including charges for a plan upgrade or extra sites. It is not available on later subscriptions. <!-- subscriptions/subscription-state.ts:40; subscriptions/refunds.ts:46-111 -->
- Yearly plans: on request, a refund for the unused part of the year, estimated by days. We confirm the amount and refund it by hand. When the refund is issued, the subscription ends at once; until then monitoring keeps working. <!-- subscriptions/refunds.ts:103-111, :161-179, :185-191; subscriptions/payment-refund.ts:138-181 -->
- The price of an earlier one-time scan is not credited towards a subscription. <!-- docs/monitoring/PLAN.md D-C11; no discount code is sent: subscriptions/checkout.ts:162-171 -->
- A full refund of a period's payment ends access at once and cancels that period's monthly scans. A partial refund of the plan payment also ends access. A payment dispute ends access, cancels the subscription and voids that period's monthly scans. <!-- subscriptions/payment-refund.ts:23-34, :138-190; subscriptions/refunds.ts:370-395 -->

Rights that cannot be waived under applicable law continue to apply.

**Changing plan.** An upgrade takes effect at once and you are charged the prorated difference; the monthly items of the new plan start with the next service month. A downgrade takes effect from the next billing period. Sites and questions above the new limits are paused, not deleted. <!-- subscriptions/plan-change.ts:1-11, :177, :199; subscriptions/enforce-limits.ts:82-157 -->

**Failed payment.** You have 7 days of grace. After that monitoring pauses; your data is kept, and monitoring resumes when the payment succeeds. Monthly work waits until the overdue payment succeeds; a monthly scan whose service month ends first is not made. <!-- monitoring/monthly/monthly-scan-job.ts:155-159; subscriptions/creem-subscription-config.ts:47, :111; subscriptions/access.ts:61-102; subscriptions/enforce-limits.ts:187-209 -->

**Starting right away.** Before payment you ask us to start monitoring at once. If you are a consumer in the EU, you give this express consent and acknowledge its effect on your right of withdrawal as far as the law provides. This does not remove any right that cannot be waived. <!-- apps/web/src/monitoring/subscription-copy-en.ts:83-84; packages/contracts/src/subscription.ts:111-124; subscriptions/checkout.ts:146 -->

**AI services.** The payment screen names the AI services your questions and business details are sent to; by continuing to payment you instruct us to send them. See the Privacy Policy. <!-- apps/web/src/monitoring/SubscriptionPlanPicker.tsx:61-79, :186; apps/web/src/monitoring/subscription-copy-en.ts:85-88 -->

**Maintenance pauses.** We may pause paid monitoring work for maintenance. While monthly scans are paused, no new monthly scan is made. A monthly scan that is already queued or running is kept: the month's scan is not used up, and it runs after the pause, even if its service month or your subscription has ended meanwhile (unless the payment was refunded or disputed). Retrying a partly completed monthly scan may be refused during the pause; the refusal does not use up the retry, and a retry is possible only while the service month is running. A scan not yet queued when the pause began is made afterwards only while its service month is still running. <!-- monitoring/monthly/grant-scan-wiring.ts grantScanHoldReason, grantScanWorkerDeps; orchestrator/claim.ts:23-34; scans/routes.ts:89-101, :356, :376; subscriptions/payment-refund.ts:22-35; monitoring/monthly/monthly-scan-job.ts:142-152; monitoring/grants/grant-access.ts:99-119; docs/monitoring/OWNER-QUEUE.md item 27 (monitoring branch) -->

**No trial.** There is no free trial of the subscription. The free visibility snapshot is a separate, one-time check. <!-- apps/web/src/monitoring-pricing-copy.ts:77-78 -->

**Deleting your account** cancels the subscription at once. The paid time that remains is forfeited. Ask for any refund you are entitled to before you delete the account. <!-- subscriptions/account-deletion-guard.ts:49-77 -->

### uk

**Плани (значення, налаштовані на момент запуску).**

| | Monitor | Pro | Agency |
|---|---|---|---|
| Ціна за місяць | $29 | $79 | $249 |
| Ціна за рік | $290 | $790 | $2 490 |
| Сайтів | 1 | 3 | 10 |
| Запитань під наглядом | 25 | 100 | 300 |
| Запитань щотижня | 25 | 50 | 100 |
| Інші запитання — щомісяця, до | 0 | 50 | 200 |
| Пріоритетних запитань до Claude щомісяця | 0 | 25 | 100 |
| Конкурентів під наглядом | 3 | 5 | 5 |
| Щомісячне повне сканування кожного сайту | Basic | Complete | Complete |
| Щомісячний звіт | немає | PDF | PDF з вашим брендом |

На Agency можна додавати сайти по $15 на місяць або $150 на рік кожен, з тим самим періодом оплати, що й план. Кожне щомісячне повне сканування робить до 100 запитів до асистентів у межах ліміту вартості; сканування, яке його досягло, завершується як часткове й так і позначається.

Додаткові сайти — окремий платіж із власною датою продовження. Поки план Agency активний (платіж не прострочений, план не призупинений і не скасований), їх кількість можна зменшити або прибрати їх зовсім; прибрані сайти діють до кінця свого оплаченого періоду. Якщо ви переходите з Agency на менший план, вони теж закінчуються; дату показано на екрані.

**Ціна та валюта.** Ціни встановлено в доларах США. Ваш банк або платіжна сторінка можуть показувати суму у вашій валюті. Суми в гривнях і злотих поруч із ціною орієнтовні й наведені лише для довідки. Річна оплата дорівнює десяти місячним: два місяці безкоштовно. Creem є merchant of record і нараховує податки.

**Продовження.** Підписка автоматично продовжується на такий самий період, доки ви її не скасуєте. Для річних планів ми надсилаємо лист-нагадування за 15–45 днів до продовження.

**Скасування.** Ви можете скасувати підписку в акаунті, поки вона активна або платіж прострочений, зокрема під час 7-денного пільгового періоду. Доступ зберігається до кінця оплаченого періоду, і до того часу підписку можна відновити. Якщо платіж уже прострочено, а оплачений період закінчився, скасування діє одразу. Призупинену підписку (платіжний провайдер зупинив списання, моніторинг не працює) в акаунті скасувати не можна: напишіть нам, і ми її скасуємо. Видалення акаунта також скасовує її.

**Повернення коштів.**
- Місячні плани: повне повернення протягом 14 днів від першого платежу за вашу першу підписку FluxRadar — усі платежі цього періоду, включно з доплатами за вищий план чи додаткові сайти. Для наступних підписок недоступне.
- Річні плани: на ваш запит — повернення за невикористану частину року, яку ми попередньо рахуємо за днями. Суму ми підтверджуємо й повертаємо вручну. Коли повернення здійснено, підписка одразу припиняється; доти моніторинг працює.
- Вартість раніше купленого разового сканування не зараховується в підписку.
- Повне повернення платежу за період одразу припиняє доступ і скасовує щомісячні сканування цього періоду. Часткове повернення платежу за план також припиняє доступ. Оскарження платежу припиняє доступ, скасовує підписку та щомісячні сканування цього періоду.

Права, від яких не можна відмовитися за законом, зберігаються.

**Зміна плану.** Підвищення плану діє одразу, з вас стягується пропорційна доплата; щомісячні складові нового плану починаються з наступного місяця послуги. Пониження діє з наступного періоду оплати. Сайти й запитання понад нові ліміти призупиняються, а не видаляються.

**Неуспішна оплата.** У вас є 7 днів пільгового періоду. Після цього моніторинг призупиняється; дані зберігаються, і моніторинг відновлюється після успішної оплати. Щомісячні роботи чекають на успішну оплату; щомісячне сканування, місяць послуги якого закінчився раніше, не створюється.

**Початок одразу.** Перед оплатою ви просите почати моніторинг негайно. Якщо ви споживач у ЄС, ви надаєте на це пряму згоду й визнаєте її вплив на право відмови від договору тією мірою, якою це передбачає закон. Це не скасовує прав, від яких не можна відмовитися.

**AI-сервіси.** Екран оплати називає AI-сервіси, яким надсилаються ваші запитання й дані про бізнес; переходячи до оплати, ви доручаєте нам їх надсилати. Див. Політику приватності.

**Паузи на обслуговування.** Ми можемо призупинити платну роботу моніторингу на обслуговування. Поки щомісячні сканування призупинено, нові щомісячні сканування не створюються. Щомісячне сканування, яке вже в черзі чи виконується, зберігається: сканування місяця не вважається використаним і виконується після паузи, навіть якщо місяць послуги чи ваша підписка на той час закінчилися (крім випадків, коли платіж повернуто чи оскаржено). Повторний запуск частково виконаного щомісячного сканування під час паузи може бути відхилений; відмова не витрачає спробу, а повторний запуск можливий лише поки триває місяць послуги. Сканування, яке на початку паузи ще не стояло в черзі, створюється після неї лише тоді, коли його місяць послуги ще триває.

**Без пробного періоду.** Безкоштовного пробного періоду підписки немає. Безкоштовний зріз видимості — окрема разова перевірка.

**Видалення акаунта** одразу скасовує підписку. Оплачений залишок часу втрачається. Попросіть повернення, на яке маєте право, до видалення акаунта.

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

На Agency можно добавлять сайты по $15 в месяц или $150 в год каждый, с тем же периодом оплаты, что и план. Каждое ежемесячное полное сканирование делает до 100 запросов к ассистентам в пределах лимита стоимости; сканирование, достигшее его, завершается как частичное и так и помечается.

Дополнительные сайты — отдельный платёж со своей датой продления. Пока план Agency активен (платёж не просрочен, план не приостановлен и не отменён), их число можно уменьшить или убрать их совсем; убранные сайты действуют до конца своего оплаченного периода. Если вы переходите с Agency на меньший план, они тоже заканчиваются; дата показана на экране.

**Цена и валюта.** Цены установлены в долларах США. Ваш банк или платёжная страница могут показывать сумму в вашей валюте. Суммы в гривнах и злотых рядом с ценой ориентировочные и приведены только для справки. Годовая оплата равна десяти месячным: два месяца бесплатно. Creem является merchant of record и начисляет налоги.

**Продление.** Подписка автоматически продлевается на такой же период, пока вы её не отмените. Для годовых планов мы присылаем письмо-напоминание за 15–45 дней до продления.

**Отмена.** Вы можете отменить подписку в аккаунте, пока она активна или платёж просрочен, в том числе во время 7-дневного льготного периода. Доступ сохраняется до конца оплаченного периода, и до этого времени подписку можно возобновить. Если платёж уже просрочен, а оплаченный период закончился, отмена действует сразу. Приостановленную подписку (платёжный провайдер остановил списания, мониторинг не работает) в аккаунте отменить нельзя: напишите нам, и мы её отменим. Удаление аккаунта тоже отменяет её.

**Возврат денег.**
- Месячные планы: полный возврат в течение 14 дней с первого платежа за вашу первую подписку FluxRadar — все платежи этого периода, включая доплаты за более высокий план или дополнительные сайты. Для следующих подписок недоступен.
- Годовые планы: по вашему запросу — возврат за неиспользованную часть года, которую мы предварительно считаем по дням. Сумму мы подтверждаем и возвращаем вручную. Когда возврат оформлен, подписка сразу прекращается; до этого мониторинг работает.
- Стоимость ранее купленного разового сканирования не засчитывается в подписку.
- Полный возврат платежа за период сразу прекращает доступ и отменяет ежемесячные сканирования этого периода. Частичный возврат платежа за план также прекращает доступ. Оспаривание платежа прекращает доступ, отменяет подписку и ежемесячные сканирования этого периода.

Права, от которых нельзя отказаться по закону, сохраняются.

**Смена плана.** Повышение плана действует сразу, с вас списывается пропорциональная доплата; ежемесячные составляющие нового плана начинаются со следующего месяца услуги. Понижение действует со следующего периода оплаты. Сайты и вопросы сверх новых лимитов приостанавливаются, а не удаляются.

**Неуспешная оплата.** У вас есть 7 дней льготного периода. После этого мониторинг приостанавливается; данные сохраняются, и мониторинг возобновляется после успешной оплаты. Ежемесячные работы ждут успешной оплаты; ежемесячное сканирование, месяц услуги которого закончился раньше, не создаётся.

**Начало сразу.** Перед оплатой вы просите начать мониторинг немедленно. Если вы потребитель в ЕС, вы даёте на это прямое согласие и признаёте его влияние на право отказа от договора в той мере, в какой это предусмотрено законом. Это не отменяет прав, от которых нельзя отказаться.

**ИИ-сервисы.** Экран оплаты называет ИИ-сервисы, которым отправляются ваши вопросы и данные о бизнесе; переходя к оплате, вы поручаете нам их отправлять. См. Политику конфиденциальности.

**Паузы на обслуживание.** Мы можем приостановить платную работу мониторинга на обслуживание. Пока ежемесячные сканирования приостановлены, новые ежемесячные сканирования не создаются. Ежемесячное сканирование, которое уже в очереди или выполняется, сохраняется: сканирование месяца не считается использованным и выполняется после паузы, даже если месяц услуги или ваша подписка к тому времени закончились (кроме случаев, когда платёж возвращён или оспорен). Повторный запуск частично выполненного ежемесячного сканирования во время паузы может быть отклонён; отказ не расходует попытку, а повторный запуск возможен только пока идёт месяц услуги. Сканирование, которое к началу паузы ещё не стояло в очереди, создаётся после неё только тогда, когда его месяц услуги ещё идёт.

**Без пробного периода.** Бесплатного пробного периода подписки нет. Бесплатный срез видимости — отдельная разовая проверка.

**Удаление аккаунта** сразу отменяет подписку. Оставшееся оплаченное время не возвращается. Попросите возврат, на который имеете право, до удаления аккаунта.

---

## T4. New section `terms-snapshot` — "Free visibility snapshot"

<!--
en bullets, in order:
 intro: packages/contracts/src/monitoring-snapshot.ts:10-16; monitoring/snapshot/snapshot-ask.ts:59-108, :258-276; monitoring/snapshot/snapshot-view.ts:90-156; apps/web/src/monitoring/visibility-snapshot-copy.ts:70-71
 who: monitoring/snapshot/service.ts:58-62, :125-152
 one per account and domain: monitoring/snapshot/claim.ts:128-143; monitoring/snapshot/domain-key.ts:12-24; monitoring/retention.ts:35, :150-154; apps/api/prisma/schema.prisma:1882-1894
 limits: monitoring/snapshot/claim.ts:20-23, :68-126; monitoring/config.ts:480-485
 used or not: monitoring/snapshot/snapshot-finish.ts:87-89; monitoring/snapshot/claim.ts:109-126, :185-196; unfinished after 30 days: monitoring/retention.ts:147-149 (deletes the row, releases no claim)
 who sees it: monitoring/snapshot/service.ts:138-141, :179-195; monitoring/snapshot/claim.ts:25-34, :167-168
 pause: monitoring/snapshot/service.ts:153; monitoring/snapshot/snapshot-view.ts:132; monitoring/snapshot/snapshot-job.ts handle; monitoring/snapshot/routes.ts:38; monitoring/runtime-plan.ts:54
-->

### en

The free snapshot writes up to ten questions about your market from your site profile, asks each of them once of ChatGPT and Perplexity with web search, and shows aggregated results: whether and where you were mentioned, which other businesses were named and which sites were cited. It does not show the answer texts. It is a single observation, not a trend.

- You need an account with a confirmed email address and a site profile with the industry, services or a business description filled in.
- One free snapshot per account and one per domain (the address in your profile, without a leading "www." or "m."). After a domain has used its snapshot, it cannot have another for 24 months.
- In any 30 days there are at most three snapshots from one network address and three for one registrable domain with its subdomains. There is also a daily limit for the whole service; when it is reached, try again the next day. A snapshot may end with only part of the answers.
- If a snapshot ends with no answer, nothing was spent on answers and no request was left with an unknown result, it does not count as used. Otherwise it counts, also when it is incomplete or fails. While your account exists, it counts towards the network, domain and daily limits either way.
- The result is shown only to the account that made it, for 30 days from the request. Another account learns only that the domain already had a snapshot, and its date.
- We may pause or switch off free snapshots. While they are paused, new ones are not accepted and one already requested continues after the pause. If it is still unfinished 30 days after the request, it is deleted and still counts as used. If they are switched off, an unfinished snapshot may end without all its answers and earlier results may not be available.

### uk

Безкоштовний зріз складає з профілю вашого сайту до десяти запитань про ваш ринок, один раз ставить кожне з них ChatGPT і Perplexity з вебпошуком і показує зведені результати: чи й на якій позиції вас згадано, які інші бізнеси названо та на які сайти є посилання. Тексти відповідей не показуються. Це одне спостереження, а не тренд.

- Потрібні акаунт із підтвердженим email і профіль сайту, у якому заповнено галузь, послуги або опис бізнесу.
- Один безкоштовний зріз на акаунт і один на домен (адреса з вашого профілю без «www.» чи «m.» на початку). Якщо домен уже використав зріз, інший можливий не раніше ніж через 24 місяці.
- За будь-які 30 днів — не більше трьох зрізів з однієї мережевої адреси і трьох на реєстрований домен разом із піддоменами. Є також добовий ліміт на весь сервіс; коли його вичерпано, спробуйте наступного дня. Зріз може завершитися лише з частиною відповідей.
- Якщо зріз завершився без жодної відповіді, на відповіді нічого не витрачено і жоден запит не залишився з невідомим результатом, він не вважається використаним. Інакше він вважається використаним, навіть якщо неповний чи невдалий. Поки існує ваш акаунт, зріз у будь-якому разі враховується в лімітах за мережею, доменом і добою.
- Результат бачить лише акаунт, який зробив зріз, протягом 30 днів від замовлення. Інший акаунт дізнається тільки, що для домену вже був зріз, і його дату.
- Ми можемо призупинити або вимкнути безкоштовні зрізи. Під час паузи нові не приймаються, а вже замовлений продовжиться після неї. Якщо через 30 днів після замовлення його не завершено, він видаляється і все одно вважається використаним. Якщо зрізи вимкнено, незавершений може закінчитися не з усіма відповідями, а попередні результати можуть бути недоступні.

### ru

Бесплатный срез составляет по профилю вашего сайта до десяти вопросов о вашем рынке, один раз задаёт каждый из них ChatGPT и Perplexity с веб-поиском и показывает сводные результаты: упомянули ли вас и на какой позиции, какие другие бизнесы названы и на какие сайты есть ссылки. Тексты ответов не показываются. Это одно наблюдение, а не тренд.

- Нужны аккаунт с подтверждённым email и профиль сайта, в котором заполнены отрасль, услуги или описание бизнеса.
- Один бесплатный срез на аккаунт и один на домен (адрес из вашего профиля без «www.» или «m.» в начале). Если домен уже использовал срез, следующий возможен не раньше чем через 24 месяца.
- За любые 30 дней — не более трёх срезов с одного сетевого адреса и трёх на регистрируемый домен вместе с поддоменами. Есть также суточный лимит на весь сервис; когда он исчерпан, попробуйте на следующий день. Срез может завершиться лишь с частью ответов.
- Если срез завершился без единого ответа, на ответы ничего не потрачено и ни один запрос не остался с неизвестным результатом, он не считается использованным. Иначе он считается использованным, даже если неполный или неудачный. Пока существует ваш аккаунт, срез в любом случае учитывается в лимитах по сети, домену и суткам.
- Результат видит только аккаунт, сделавший срез, в течение 30 дней с заказа. Другой аккаунт узнаёт только, что у домена уже был срез, и его дату.
- Мы можем приостановить или выключить бесплатные срезы. Во время паузы новые не принимаются, а уже заказанный продолжится после неё. Если через 30 дней после заказа он не завершён, он удаляется и всё равно считается использованным. Если срезы выключены, незавершённый может закончиться не со всеми ответами, а прежние результаты могут быть недоступны.

---

## T5. `terms-results` — add "What monitoring measures"

### en

- We ask the assistants' official APIs, never their consumer apps, with web search for ChatGPT, Perplexity and Claude. Each question is one request per assistant (a failed or changed answer may be asked again); each request to ChatGPT or Claude is limited to one web search; Perplexity uses its fast search mode. <!-- monitoring/runs/engine-requests.ts:68-101, :221-238; packages/ai/src/perplexity-agent-provider.ts:209-210; apps/web/src/monitoring-methodology-copy.ts:39-41 -->
- No account, history or location is attached beyond what your question says. Requests are sent from our servers in the EU. <!-- monitoring/runs/engine-requests.ts:221-238; apps/web/src/monitoring-methodology-copy.ts:43-45; apps/web/src/legal/PrivacyPolicy.tsx:378, :823 (Hetzner, Germany) -->
- Answers vary between runs and between people. We show shares and trends over the last four ISO weeks (UTC), each with the assistant and dates, not a copy of one person's screen. <!-- apps/web/src/monitoring-methodology-copy.ts:35, :60-63 -->
- A weekly result that changes against the previous one is asked once more. The earlier or the new result counts, whichever the second answer supports; a change that could not be rechecked is marked "not re-checked". Monthly results and the free snapshot are single observations. A change of the assistant's model is marked. <!-- monitoring/runs/settle.ts:62-95; apps/web/src/monitoring-methodology-copy.ts:64-67; apps/web/src/monitoring/dashboard-copy.ts:369 -->
- Gemini answers from model knowledge without web search, has its own panel and is not in the headline figure. "AI visibility" means ChatGPT and Perplexity. <!-- monitoring/runs/engine-requests.ts:45-47; apps/web/src/monitoring-methodology-copy.ts:47-49, :68 -->
- The weekly health check reads public pages only: the home page and up to 10 key pages, at most 25 requests. Response time is measured from our location. If our check is blocked we say so; that does not mean your site is down. <!-- monitoring/health/summary.ts:32-37; apps/web/src/monitoring-methodology-copy.ts:78-81 -->
- Drafts are suggestions to check before publishing. llms.txt is a proposed convention that no assistant has confirmed using. FAQ markup promises no rich result. Before and after numbers are dated, show the number of answers and claim no cause. If the answers cited no page on a directory whose address or title contains your business name or domain (for Google Business Profile and Bing Places, only a business profile or place page counts), the directory is marked "not found in answers", or "linked from your site" if our weekly check found a link to it on your site; neither mark means you are not listed. <!-- apps/web/src/monitoring-methodology-copy.ts:87-89; apps/web/src/monitoring/dashboard-copy.ts:313; monitoring/sources/local-directories.ts:129-153, :162-170, :194-204, :261-265; monitoring/sources/directory-presence.ts:26-38 -->
- Google AI Overviews and AI Mode are not measured. <!-- apps/web/src/monitoring-methodology-copy.ts:53-56; monitoring/runs/engine-requests.ts:27-32 lists the only engines -->
- We do not guarantee a ranking, a recommendation or a mention by any assistant.
- Answers and the names in them come from the assistants; we do not verify them or endorse the businesses named. <!-- monitoring/runs/engine-requests.ts:258-282; monitoring/reports/content-limits.ts:3 -->

### uk

- Ми звертаємося до офіційних API асистентів, а не до їхніх споживчих застосунків, з вебпошуком для ChatGPT, Perplexity і Claude. Кожне запитання — один запит на асистента (невдалу чи змінену відповідь можемо запитати повторно); кожен запит до ChatGPT чи Claude обмежено одним вебпошуком; Perplexity використовує швидкий режим пошуку.
- До запиту не додаються акаунт, історія чи місцезнаходження понад те, що сказано в запитанні. Запити йдуть з наших серверів у ЄС.
- Відповіді різняться між запусками та між людьми. Ми показуємо частки й тренди за останні чотири ISO-тижні (UTC) з назвою асистента та датами, а не копію чийогось екрана.
- Якщо щотижневий результат змінився проти попереднього, ми питаємо ще раз. Зараховується той результат, який підтверджує друга відповідь; зміна, яку не вдалося перевірити, позначається «без повторної перевірки». Щомісячні результати та безкоштовний зріз — одиничні спостереження. Зміну моделі асистента позначаємо.
- Gemini відповідає зі знань моделі без вебпошуку, має окрему панель і не входить у головний показник. «AI-видимість» — це ChatGPT і Perplexity.
- Щотижнева перевірка стану читає лише публічні сторінки: головну й до 10 ключових, не більше 25 запитів. Час відповіді вимірюється з нашої локації. Якщо нашу перевірку заблоковано, ми так і пишемо; це не означає, що сайт не працює.
- Чернетки — це пропозиції, які треба перевірити перед публікацією. llms.txt — запропонована домовленість, використання якої не підтвердив жоден асистент. Розмітка FAQ не гарантує розширеного результату. Цифри «до і після» мають дати й кількість відповідей і не стверджують причину. Якщо відповіді не посилалися на жодну сторінку каталогу, в адресі або заголовку якої є назва вашого бізнесу чи домен (для Google Business Profile та Bing Places враховується лише сторінка профілю бізнесу або місця), каталог позначається «не знайдено у відповідях», а якщо наша щотижнева перевірка знайшла на вашому сайті посилання на нього — «є посилання з вашого сайту»; жодна з цих позначок не означає, що вас там немає.
- Google AI Overviews та AI Mode не вимірюються.
- Ми не гарантуємо позицію, рекомендацію чи згадку жодним асистентом.
- Відповіді та назви в них надають асистенти; ми їх не перевіряємо й не рекомендуємо названих бізнесів.

### ru

- Мы обращаемся к официальным API ассистентов, а не к их потребительским приложениям, с веб-поиском для ChatGPT, Perplexity и Claude. Каждый вопрос — один запрос на ассистента (неудачный или изменившийся ответ можем запросить повторно); каждый запрос к ChatGPT или Claude ограничен одним веб-поиском; Perplexity использует быстрый режим поиска.
- К запросу не добавляются аккаунт, история или местоположение сверх того, что сказано в вопросе. Запросы идут с наших серверов в ЕС.
- Ответы различаются между запусками и между людьми. Мы показываем доли и тренды за последние четыре ISO-недели (UTC) с названием ассистента и датами, а не копию чьего-то экрана.
- Если еженедельный результат изменился по сравнению с предыдущим, мы спрашиваем ещё раз. Засчитывается тот результат, который подтверждает второй ответ; изменение, которое не удалось проверить, помечается «без повторной проверки». Ежемесячные результаты и бесплатный срез — единичные наблюдения. Смену модели ассистента отмечаем.
- Gemini отвечает из знаний модели без веб-поиска, имеет отдельную панель и не входит в главный показатель. «ИИ-видимость» — это ChatGPT и Perplexity.
- Еженедельная проверка состояния читает только публичные страницы: главную и до 10 ключевых, не более 25 запросов. Время ответа измеряется из нашей локации. Если нашу проверку заблокировали, мы так и пишем; это не значит, что сайт не работает.
- Черновики — это предложения, которые нужно проверить перед публикацией. llms.txt — предложенная договорённость, использование которой не подтвердил ни один ассистент. Разметка FAQ не гарантирует расширенного результата. Цифры «до и после» имеют даты и число ответов и не утверждают причину. Если ответы не ссылались ни на одну страницу каталога, в адресе или заголовке которой есть название вашего бизнеса или домен (для Google Business Profile и Bing Places учитывается только страница профиля бизнеса или места), каталог помечается «не найдено в ответах», а если наша еженедельная проверка нашла на вашем сайте ссылку на него — «есть ссылка с вашего сайта»; ни одна из этих пометок не означает, что вас там нет.
- Google AI Overviews и AI Mode не измеряются.
- Мы не гарантируем позицию, рекомендацию или упоминание ни одним ассистентом.
- Ответы и названия в них принадлежат ассистентам; мы их не проверяем и не рекомендуем названные бизнесы.

---

## T6. `terms-use` — add a rule

One more bullet in "Acceptable use". <!-- monitoring/snapshot/claim.ts:185-196 has no admin path; a claim is cancelled by hand, docs/monitoring/OWNER-QUEUE.md item 41 -->

### en

- Track questions and competitors about businesses, not private individuals. Request a free snapshot only for a site you run or may represent; we may cancel a claim made for someone else's domain.

### uk

- Відстежуйте запитання й конкурентів щодо бізнесів, а не приватних осіб. Замовляйте безкоштовний зріз лише для сайту, яким ви керуєте або який маєте право представляти; заявку, зроблену на чужий домен, ми можемо скасувати.

### ru

- Отслеживайте вопросы и конкурентов о бизнесах, а не о частных лицах. Заказывайте бесплатный срез только для сайта, которым вы управляете или который вправе представлять; заявку, сделанную на чужой домен, мы можем отменить.

---

## Before publishing (notes for the owner, not Terms text)

Ordered by risk.

1. **OPEN. Right of withdrawal.** The checkout box says the right "no longer applies" once monitoring has started, while `terms-paid` says the Terms do not claim it is automatically lost when an audit starts, and the refund rules above are narrower than a statutory withdrawal. A lawyer should align the box, `terms-paid` and T3. <!-- apps/web/src/monitoring/subscription-copy-en.ts:83-84; apps/web/src/monitoring/subscription-copy-uk.ts:84-85; apps/web/src/monitoring/subscription-copy-ru.ts:89-90 -->
2. **OPEN. The FAQ says there is no renewal.** `/faq` is prerendered with "Is this a subscription? No. ... Nothing renews" in all three languages and stays so while monitoring is on. That is a false public statement about renewal; change it before monitoring is switched on. <!-- apps/web/src/faq-copy.ts:378-380, :704; apps/web/src/faq-copy.ru.ts:305; apps/web/vite.config.ts:110-135 -->
3. **OPEN. Liability (`terms-liability`) does not cover a subscription.** It limits liability to "the amount paid for the specific affected audit". A limit for subscriptions is a legal choice. A starting point for the lawyer:
   - en: For a subscription, the limit is what you paid for it in the 12 months before the event giving rise to the claim.
   - uk: Для підписки межею є сума, яку ви сплатили за неї за 12 місяців до події, що стала підставою вимоги.
   - ru: Для подписки предел — сумма, которую вы заплатили за неё за 12 месяцев до события, ставшего основанием требования.
4. **OPEN. Pauses.** T3 promises no extension or compensation for a pause; decide whether it should. Weekly checks and assistant runs missed during a pause are not described. A long pause can leave a month without a monthly scan when that scan was not yet queued. A cost-safeguard hold that is never cleared forfeits that month's scans (OWNER-QUEUE 28). We also refund no unused prepaid time when we end the service ourselves (monitoring switched off, discontinued, long pause). <!-- monitoring/scheduler/monthly-work.ts:56-70; monitoring/monthly/monthly-scan-job.ts:142-152; docs/monitoring/OWNER-QUEUE.md item 28 -->
5. **OPEN. Price changes and ending the service.** No clause covers a price change for existing subscribers (notice before renewal, right to cancel), or what a subscriber gets back if we switch monitoring off or discontinue it (see item 4).
6. **OPEN. Refund method for yearly plans.** T3 now says pro rata for the unused part of the year, estimated by days, confirmed and refunded by hand (ruling D-C107). The pricing page says "unused months" and the payment screen "unused time": align the copy, or change the method and T3. <!-- apps/web/src/monitoring-pricing-copy.ts:72, :114, :157; apps/web/src/monitoring/subscription-copy-en.ts:79; subscriptions/refunds.ts:185-191; docs/monitoring/OWNER-QUEUE.md item 7 -->
7. **OPEN. A pending yearly refund request is deleted with the account.** Only the owner alert remains, so note the account and subscription from that alert and pay the refund in Creem. <!-- apps/api/prisma/schema.prisma:1350-1364; monitoring/data-deletion.ts:36; subscriptions/refunds.ts:174-179 -->
8. **Cancelling a paused subscription is a manual commitment.** T3 says "write to us and we will cancel it": the owner does that in Creem. The payment screen and `/pricing` say "Cancel any time", which holds for every state a customer can reach on their own, since only the owner can pause. <!-- apps/web/src/monitoring/subscription-copy-en.ts:76-77; apps/web/src/monitoring/subscription-copy-uk.ts:77-78; apps/web/src/monitoring/subscription-copy-ru.ts:81-82; apps/web/src/monitoring-pricing-copy.ts:76, :118, :161; docs/monitoring/OWNER-QUEUE.md item 21 -->
9. A partial refund of a plan payment ends access, including one issued by hand in Creem. Take this into account before making a goodwill partial refund. <!-- subscriptions/payment-refund.ts:138-190 -->
10. The grace period is configurable (`MONITORING_GRACE_DAYS`, 0 to 60). The text says 7; keep them equal. <!-- subscriptions/creem-subscription-config.ts:111 -->
11. Prices and limits must match `tiers.json` on the day of publishing.
12. Publish the snapshot section (T4) only if the snapshot is enabled (OWNER-QUEUE 36). Anyone with a verified account can use up a domain's free snapshot by adding it to a profile (OWNER-QUEUE 41); cancelling such a claim (T6) is a manual production database delete.
13. **OPEN. Provider search limit.** "Limited to one web search" is what we ask for. A provider can exceed it (OWNER-QUEUE 25), while the methodology page says ChatGPT and Claude run "at most one". <!-- apps/web/src/monitoring-methodology-copy.ts:41; docs/monitoring/OWNER-QUEUE.md item 25 -->
