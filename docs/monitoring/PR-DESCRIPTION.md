# AI visibility monitoring subscription

Branch `feat/monitoring-subscription` into `main`. PR #169.

Merging to `main` is a production deploy with three database migrations. Read sections 3 and 5 first.

## 1. Summary

A monthly or yearly subscription. It tells a business:

- whether AI assistants recommend it;
- who they recommend instead, and which sites they cite;
- what to fix.

### Tiers and prices

| | Monitor | Pro | Agency |
|---|---|---|---|
| Per month | $29 | $79 | $249 |
| Per year | $290 | $790 | $2,490 |
| Sites | 1 | 3 | 10, extra site $15 / month or $150 / year |
| Tracked questions | 25 | 100 | 300 |
| Weekly run | 25 questions | 50 priority questions | 100 priority questions |
| Monthly run | none | the other 50; Claude on 25 | the other 200; Claude on 100 |
| Competitors per site | 3 | 5 | 5 |
| Monthly site scan | Basic | Complete | Complete |
| Monthly PDF report | none | unbranded | agency branding |

- Weekly engines: ChatGPT and Perplexity with search, Gemini without search.
- A weekly answer that flips against last week is asked again. The majority counts.
- Also included: question editor and niche templates, weekly site health check, email alerts, weekly digest, optional Telegram alerts, "What to fix" list, FAQ / schema / llms.txt drafts.
- Charged in USD. With monitoring on, `/pricing` also shows an approximate amount in UAH and PLN (NBU and NBP daily rates).
- No trial.
- Refunds: monthly plans, 14 days from the first payment of the first subscription (automatic). Yearly plans, the unused part on request (the owner refunds it by hand).
- Upgrade is immediate and prorated. Downgrade applies at period end. Cancel keeps access to period end. Unpaid subscriptions get 7 days of grace.
- Deleting an account first cancels its subscriptions at Creem, at once, and the rest of the paid period is forfeited. If Creem cannot cancel, nothing is deleted. An unfinished checkout also blocks deletion.

### Free snapshot

10 questions, ChatGPT and Perplexity, once. It needs a verified email. One per account and one per domain. The domain stays claimed for 24 months, even after the account is deleted. Also limited to 3 per network address and 3 per registrable domain in 30 days. The result is kept 30 days and is not saved into monitoring.

### Off by default

`MONITORING_ENABLED=false` and `MONITORING_SNAPSHOT_ENABLED=false` are the defaults. With no new variables set there are no monitoring screens, no monitoring API routes (only the unsubscribe route is mounted), no monitoring scheduler or worker and no monitoring block on pricing. Subscription billing sweeps do start when Creem is configured; with no subscriptions they have nothing to process. Customers do not get the subscription until the owner enables it. With the flag off, `/monitoring/...` addresses still answer 200: the landing shows the not-found screen, and the cabinet addresses show the home screen (OWNER-QUEUE 37).

The merge still changes a few things for everyone:

- Gemini in one-time scans (opt-in) now answers discovery questions without Google Search, because Google's terms forbid storing grounded results. The privacy, consent, FAQ and checks copy still says each provider uses web search (OWNER-QUEUE 1).
- A request with an unreadable JSON body now answers 400, not 500.
- Two Ukrainian rule titles are reworded, with the matching knowledge-base page.
- The crawler now queues seed URLs on the `www` / bare-host twin once the site adopts it, instead of rejecting them.
- `deploy/nginx.conf` changes: `/monitoring/...` and `/unsubscribe` serve the app shell; `/unsubscribe` is `noindex`.
- The scan report download is fixed for iOS Safari.

### Not built

One-time-scan credit (OWNER-QUEUE 6), admin subscription stats, batch APIs, the Perplexity Agent API for one-time scans (OWNER-QUEUE 16), switching between monthly and yearly, sentiment, daily checks, Polish interface, Slack, public API, team workspaces, Google AI Overviews / AI Mode (no official API).

### Terms

- **Monthly scan** (grant scan in code): the monthly site scan. A grant pays for it, not a purchase.
- **Service month:** a monthly slice of a billing period. A monthly plan has one; a yearly plan has twelve.
- **Bound:** the worst-case API cost of a call or item, worked out from token caps and list prices.
- **Partial:** a scan that finished with a part missing, for example because its budget ran out.
- **Packages and INT-n:** the build steps of this branch, listed in `PROGRESS.md`. INT-n is an integration step.

## 2. How it is built

### Map

| Area | Where |
|---|---|
| Billing: checkout, webhooks, plan changes, add-on, refunds, reconciliation | `apps/api/src/subscriptions/`, `apps/api/src/billing/creem/` |
| Monitoring API | `apps/api/src/monitoring/`: `sites`, `questions`, `queue`, `scheduler`, `runs`, `metrics`, `sources`, `dashboard`, `health`, `alerts`, `telegram`, `actions`, `drafts`, `grants`, `monthly`, `reports`, `snapshot`, `costs` |
| Config data (tiers, prices, templates, directories) | `apps/api/config/monitoring/*.json` |
| FX rates | `apps/api/src/billing-http/fx-cache.ts` |
| AI adapters and spend guard | `packages/ai` (`spend-guard-provider.ts`, `perplexity-agent-provider.ts`) |
| Contracts | `packages/contracts/src/subscription.ts`, `monitoring-*.ts` |
| Cabinet screens | `apps/web/src/monitoring/` |
| Public pages | pricing block, `/monitoring/ai-visibility`, methodology on `/checks`, `/unsubscribe` |

Monitoring has its own job queue and a weekly scheduler. A monthly site scan is an ordinary scan paid by a grant, never by a purchase and never through the Free path.

### Switches

- `MONITORING_ENABLED` turns the customer surface on. Turning it off with live subscriptions is not a safe stop: it hides paid features and alerts the owner. Billing webhooks and sweeps keep running whenever Creem is configured.
- `MONITORING_SCHEDULER_ENABLED=false` (and a restart) stops the scheduler and the worker: weekly and monthly runs, health checks, weekly digests, email and Telegram retries, monthly scans, queued snapshots. Subscriptions, webhooks and the cabinet keep working.
- The same stop refuses question generation and all drafts (FAQ, structured data, llms.txt) with 409 `MONITORING_GENERATION_HELD`, before any slot, reservation or call; the customer is told nothing was charged and the month's allowance was not reduced. The free snapshot answers 503 `SNAPSHOT_PAUSED`.
- The flag is read at boot, so a change needs a restart. The API has no graceful shutdown: work running at the restart can be cut off, and a call already sent may still be billed. Cut-off jobs and monthly scans wait until the stop is lifted.

### Held grant scans

While the process may not spend for monthly scans (stop on, monitoring off, or models that do not fit the budgets), a queued scan stays queued. Nothing is crawled or spent and the month's scan is not used up. Retry and process answer 409 `MONITORING_GRANT_HELD`. A scan voided by a refund or dispute is closed at once. Keep stops short: a month whose scan was not queued yet can pass without one (OWNER-QUEUE 27).

### Cost safety

Rule: the worst-case API cost of a tier stays at or below 30% of its monthly revenue, counted on the yearly price / 12. The figures are bounds from `docs/monitoring/COSTS.md`, not measured provider bills.

| Tier | Worst billing month (5 weekly runs) | Share of yearly / 12 | 30% limit |
|---|---|---|---|
| Monitor | $6.67 | 27.6% | $7.25 |
| Pro | $18.58 | 28.2% | $19.75 |
| Agency | $49.90 | 24.0% | $62.25 |
| Extra Agency site | $1.37 | 11.0% | $3.75 |

- Money is reserved before every call, against USD budgets per account, billing period and kind.
- A call over its bound is still recorded, then blocks that budget and alerts the owner. Overshoot is one request.
- Timeouts and 5xx errors are counted at the full bound.
- Service day cap: `MONITORING_DAILY_USD_CAP`, default $30.
- Free snapshot (outside the 30% rule): bound $0.239 each in code (`COSTS.md` estimated $0.25); at most 20 a day and $5 a day. A worker takeover during a question can re-ask it, so one snapshot can cost more (measured $0.26). The day caps still hold.
- If an answer or extraction model has no price or does not fit the budgets, the scheduler does not start and the owner is alerted.

### Time zones

Raw SQL now converts every date it binds to UTC (`apps/api/src/monitoring/db-time.ts`). Database tests pass on a UTC and on a Europe/Kyiv database.

## 3. Migrations

All three only add. No drop, no rename, no change to an existing column. No backfill and no data write runs.

| Migration | Adds |
|---|---|
| `20261224120000_monitoring_subscription` | 27 new tables with indexes and foreign keys; one nullable column `Scan.monitoringGrantKey`; checks that budget amounts are not negative |
| `20261224130000_monitoring_subscription_billing` | 10 columns on `Subscription` (nullable, one `NOT NULL` with a default); tables `SubscriptionCancelRequest`, `DeletedCheckoutReference` |
| `20261224140000_monitoring_run_planned_questions` | one nullable column `VisibilityRun.plannedQuestions` |

**Production effect.** The only existing table that gets a column is `Scan`. A nullable column without a default does not rewrite the table. The statement needs a short exclusive lock on `Scan`. Adding foreign keys to `Account`, `SiteProfile` and `Scan` briefly blocks writes on them; the new tables are empty, so nothing is validated. No `lock_timeout` is set, so a long open transaction would make the migration wait.

**Run time.** Expected to be seconds. Not measured on production data. A local run applies all migrations to an empty database.

**Backup.** The deploy takes a database snapshot before a release that adds a migration (`deploy/backup/pre-migration-snapshot.sh`).

**Reversibility.** There are no down migrations. Rolling back the release leaves the new schema in place, and the old code ignores it. Manual removal means dropping the new tables and columns. That loses their data and is a production database change of its own.

**If a release is rolled back after monitoring was used** (listed in the first migration's header):

- monthly scans look like free scans to the old release: readable and retryable;
- the old Action Plan treats monthly scans as free scans, so it can be generated for them, limited only by the old release's per-plan caps and not by the grant budget;
- old retention deletes Basic monthly scans after 30 days;
- old guest purge and profile deletion can remove subscription-related rows;
- old account deletion removes the subscription row without cancelling at Creem, so the card keeps being charged;
- subscription webhooks are stored as ignored; reconciliation recovers them after the next deploy.

With monitoring never enabled, none of these rows exist.

## 4. Environment variables

All are new and optional. No existing variable is renamed or removed.

In production, values come from the `PRODUCTION_ENV_FILE` secret. `deploy.yml` has no separate entry for any `MONITORING_*` variable. A change takes effect with a new deploy. Do not rerun the deploy run of the live commit.

A set but invalid value stops the production API from booting, so the deploy fails.

| Variable | Default | When unset / notes |
|---|---|---|
| `MONITORING_ENABLED` | `false` | Feature hidden and routes return 404 |
| `MONITORING_SCHEDULER_ENABLED` | same as `MONITORING_ENABLED` | `false` stops scheduler and worker (see section 2) |
| `MONITORING_PROVIDERS` | `real` | `fake` is refused in production |
| `MONITORING_TICK_MS` | `900000` | Scheduler tick, 1,000 to 86,400,000 |
| `MONITORING_WORKER_CONCURRENCY` | `2` | 1 to 16 |
| `MONITORING_DAILY_USD_CAP` | `30` | Service spend cap per UTC day |
| `MONITORING_SNAPSHOT_DAILY_USD_CAP` | `5` | Snapshot spend cap per UTC day |
| `MONITORING_SNAPSHOT_DAILY_LIMIT` | `20` | Snapshots per UTC day, 1 to 10,000 |
| `MONITORING_SNAPSHOT_ENABLED` | `false` | No free snapshot. It also needs `MONITORING_ENABLED=true` |
| `MONITORING_OWNER_ALERT_EMAIL` | empty | Billing and cost alerts are only logged. Set it |
| `MONITORING_GRACE_DAYS` | `7` | 0 to 60 |
| `MONITORING_DOWNGRADE_LEAD_HOURS` | `72` | 1 to 168 |
| `MONITORING_OPENAI_MODEL` | `gpt-6-luna` | |
| `MONITORING_PERPLEXITY_MODEL` | `perplexity/sonar` | |
| `MONITORING_GEMINI_MODEL` | `gemini-3.8-flash` | |
| `MONITORING_ANTHROPIC_MODEL` | `claude-sonnet-5` | |
| `MONITORING_EXTRACTION_MODEL` | `gpt-6-luna` | |
| `MONITORING_DRAFT_MODEL` | `gpt-6-luna` | |
| `MONITORING_SCAN_AI_REQUEST_LIMIT` | from `tiers.json` (100) | 1 to 1,000. Change only when no monthly scan is running (OWNER-QUEUE 35) |
| `MONITORING_CREEM_PRODUCT_MONITOR_MONTHLY` / `_YEARLY` | empty | That period is not offered |
| `MONITORING_CREEM_PRODUCT_PRO_MONTHLY` / `_YEARLY` | empty | Same |
| `MONITORING_CREEM_PRODUCT_AGENCY_MONTHLY` / `_YEARLY` | empty | Same |
| `MONITORING_CREEM_PRODUCT_EXTRA_SITE_MONTHLY` / `_YEARLY` | empty | Extra sites not offered for that period |
| `MONITORING_TELEGRAM_BOT_TOKEN` | empty | Telegram hidden, alerts by email. All three or none |
| `MONITORING_TELEGRAM_BOT_USERNAME` | empty | Same |
| `MONITORING_TELEGRAM_WEBHOOK_SECRET` | empty | Same. 32 to 256 of `A-Z a-z 0-9 _ -` |
| `MONITORING_TELEGRAM_API_BASE_URL` | Telegram | Local development only; refused in production |
| `MONITORING_QA_ORIGIN_MAP` | empty | Local development only; refused in production |

Every `MONITORING_*_MODEL` override needs a row in `apps/api/config/monitoring/ai-prices.json`. Without one, an answer or extraction model stops the scheduler and worker; the draft model (also used for question generation) cannot be priced, so FAQ drafts and snapshots do not work.

Monthly scans use the existing `ANTHROPIC_MODEL` and `OPENAI_MODEL` (defaults `claude-sonnet-5` and `gpt-5.6-luna`). Each needs a price row too and must fit the scan budgets. Otherwise no new monthly scan is made, queued ones wait, and the owner is alerted.

Existing variables it uses: the Creem settings, `OPENAI_API_KEY`, `PERPLEXITY_API_KEY`, `GOOGLE_AI_API_KEY`, `ANTHROPIC_API_KEY`, the mail settings, `FRONTEND_ORIGIN`, and `SESSION_SECRET` or `INTEGRATION_ENCRYPTION_KEY`. A missing AI key makes that engine refuse every call.

## 5. Owner steps

Item numbers refer to `docs/monitoring/OWNER-QUEUE.md`.

### Before merging

- [ ] The production env has no Telegram variables, or a webhook secret of 32 or more characters (item 34).
- [ ] No other `MONITORING_*` value is set by mistake.
- [ ] Migrations reviewed (item 2).

### Before `MONITORING_ENABLED=true`, in this order

- [ ] **14.** Review and publish the legal texts. `docs/monitoring/legal/*` are DRAFTs and are not served. The payment screen and the snapshot checkbox link to the current Privacy Policy, which says nothing about monitoring. Each draft ends with open points, several for a lawyer (legal basis, right of withdrawal, international transfers).
- [x] **FAQ conflict.** Done in INT-11: while monitoring cannot be bought `/faq` keeps the one-time answer (prerendered pages unchanged); once offers load it shows the monitoring answer and points to "Payment terms" on the Pricing page. Crawlers that do not run JavaScript still read the one-time answer (section 9).
- [ ] **15.** Approve the checkout wording (renewal terms, EU consent, currency, renewal reminder).
- [x] **Extra-sites checkout.** Done in INT-12: the extra-sites purchase shows the same AI provider notice as the plan checkout. It shows its own renewal line but not the plan's cancel and refund lines, on purpose: add-on refunds follow the plan (OWNER-QUEUE 15).
- [ ] **3.** After the deploy, create 8 Creem subscription products (test mode first): Monitor, Pro, Agency and the Agency extra site, monthly at $29 / $79 / $249 / $15 and yearly at $290 / $790 / $2,490 / $150. Set their ids in `MONITORING_CREEM_PRODUCT_*`. Subscribe the existing Creem webhook to the `subscription.*` events. Keep refunds and disputes subscribed. Keep bundle self-service off in the customer portal and cancellation at period end.
- [ ] **4 and 20.** Creem test-mode checks: buy, upgrade, downgrade, extra sites, cancel, resume, failed renewal, refund. A different result blocks enabling.
- [ ] **23** (covers 9). One paid capture run, at most $1: `apps/api/scripts/monitoring-capture-fixtures.ts --confirm-paid`. If an actual cost is above its bound, do not enable. `fake` providers are refused in production, so enabling there means real calls.
- [ ] **8.** Check that the API keys can use the models above, and that rate limits and paid limits are enough. Raising a paid limit is new spend.
- [ ] **Monthly scan models.** Check `ANTHROPIC_MODEL` and `OPENAI_MODEL` in the production env. Each needs a row in `ai-prices.json` and must fit the scan budgets, or no monthly scan runs (section 4).
- [ ] **32.** Before the first digest or alert email, add `header_up -Referer` to the `@plausible` reverse_proxy in `deploy/Caddyfile`, so page query strings are not forwarded to plausible.io. Optional: `Referrer-Policy: no-referrer` for `/unsubscribe`. The other half of item 32 is out of date: the access-log filter already deletes `token`.
- [ ] **5.** Accept the USD budget per monthly scan ($1.20 Basic, $1.30 Complete). A scan that reaches it is marked Partial.
- [ ] **24.** Review `apps/api/config/monitoring/local-directories.json`.
- [x] **42.** Checked on 2026-12-29 with one read-only `SHOW timezone;`: `UTC` (log time zone `UTC` too). Leave it as it is. The raw SQL time-zone fix is done in this PR; Prisma and reports still assume UTC.
- [ ] **10, 11.** Then set `MONITORING_ENABLED=true`, `MONITORING_DAILY_USD_CAP=10` for the first week and `MONITORING_OWNER_ALERT_EMAIL`. Buy one Monitor subscription and watch the first weekly run and monthly scan.

### Before Telegram

- [ ] **34.** Delete the `X-Telegram-Bot-Api-Secret-Token` header from both Caddy log filters. Do this before registering the webhook.
- [ ] **13 and 33.** Create a separate bot with BotFather, set the three variables, deploy, then run `apps/api/scripts/telegram-set-webhook.ts` once from the server.

### Before the free snapshot

- [ ] **43.** Set `SESSION_SECRET` first and leave it. Setting or rotating it later restarts the per-address counts for up to 30 days.
- [ ] **36.** Items 23, 14 and 43 done and item 42 checked. Then set `MONITORING_SNAPSHOT_ENABLED=true` with the default caps.

### After enabling

- **25.** Read cost-bound alerts weekly. **28.** Clearing a cost-safeguard hold is a manual production database write.
- **18.** Review monthly-scan budgets after the first month.
- **26.** Check that Resend signs the unsubscribe headers.
- **21.** Cancel, do not pause, a subscription in Creem.
- **7.** Yearly pro-rata refunds are manual.
- **12.** Emergency stop: see section 2.

### Open product choices that do not block

1 (ship the Gemini fix first; merging ships it anyway), 6 (scan credit), 16 (Perplexity for one-time scans), 17 (AI Overviews), 19 (header contrast), 29 ("retry later" text after the month ends), 30 (Ukrainian scan-issue titles for Russian readers, see section 9), 31 (old reports use the current site profile), 37 (landing indexing), 38 (sharing snapshot results), 39 (outbound rate requests), 40 (two UAH figures on `/pricing`), 41 (anyone verified can use a domain's free snapshot).

Item 22 (malformed JSON answered 500) and the raw SQL time-zone fix (item 42) are done in this PR. The read-only check of item 42 was done on 2026-12-29: `UTC`.

## 6. Decisions

Decisions that change what customers see or what is spent. Full texts are in `docs/monitoring/PLAN*.md`.

| ID | Decision | Reason |
|---|---|---|
| D-C17 | After a mid-period upgrade, per-month items start next service month | A prorated payment must never buy a full month of spend |
| D-C19 | USD budgets per account and kind are the guarantee | A request count alone cannot keep the 30% rule |
| D-C20 | Grace weeks spend only what is left of the last paid budget | Unpaid time must not create spend |
| D-C22 | Exception to D-C17: a newly activated site gets questions at once, even right after an upgrade (at most 2 generations per site per service month, inside the account budget, about $0.07 per site) | A site with no questions is useless; the spend is small and capped |
| D-C32 | A downgrade is sent to Creem from 72 h before period end | Leaves room for retries before renewal |
| D-C41 | No real providers in production before one measured capture run | Some bounds rest on unverified provider behaviour |
| D-C71 | A scan held by the cost safeguard promises no retry | The hold needs a manual review |
| D-C80 | Telegram settings have one source; the owner registers the webhook by script. Someone who links within 24 h may get a day-old alert | Avoid conflicting states; unlinked accounts get no message record |
| D-C83 | The Telegram digest follows the email digest switch. Unsubscribing stops both | One digest, one setting |
| D-C84 | Email and Telegram never name directory hosts taken from answers | A missed competitor name would leak a competitor |
| D-C85 | A crawler and health-check package was merged with a test gap and one edge case, both fixed in a later package | Holding it back would have left the bugs it fixed |
| D-C86 | A generic competitor name ("Dental Kyiv") does not hide a directory | A hidden directory costs a lead; an extra line is harmless |
| D-C87 | Public monitoring pages live under `/monitoring/...` | That address already serves the app. The landing is client-rendered and will not rank yet |
| D-C93 | A snapshot is never shown to another account, only its date | It would expose the first customer's questions and competitors |
| D-C98 | Method text claims "one search" only for ChatGPT and Claude; Perplexity is "fast search mode" | Its search count cannot be capped. This departs from the plan's wording |
| D-C101 | Queued snapshots count against the day cap when requested | Otherwise customers use their one snapshot on a cut-short result |
| D-C102 | A failed snapshot frees the claim only if no answer was billed | Otherwise a failing path buys repeated paid runs |
| D-C105 | The public pages were merged with two small items open (closed in a later package) | Neither affected money, access or customer statements |
| D-C106 | A dead or switched-off snapshot ends as completed, partial or failed by stored answers | Customers must see what they got |
| D-C107 | Legal basis: contract for subscribers, consent for the snapshot (lawyer to confirm) | Consent withdrawn while billing continues would not work |
| D-C108 | The legal drafts were merged after one sentence was corrected with the checker's text | The drafts stay unpublished until the owner reviews them |
| D-C110 | The emergency stop also refuses the free drafts (structured data, llms.txt) | One rule and one message; no paid kind can slip through; a refusal uses no allowance |

## 7. Verification

- Each package had an independent verify (diff and tests), and an independent review for money, access and spend. UI packages had a design check at 375 and 1280 px in en, uk and ru. Flows had live QA on a local harness with synthetic accounts and fake providers, Creem and Telegram. Details: `docs/monitoring/QA-REPORT.md` and `docs/monitoring/evidence/`.
- INT-9's last one-line round was merged without a separate re-verify (D-C109). The cross-package QA of packages 6-8 failed first on D1-D5 and passed the recheck.
- Mutation testing: each claimed guard was broken on purpose to prove that a test fails.
- Where a package was merged with open items, the decision is recorded and the items carried forward.
- All monitoring, subscription and billing database tests (1,413 at INT-8, `QA-REPORT.md`) pass on UTC and on Europe/Kyiv.
- CI was green (13/13) on `cbed4fac` (snapshot routing fix and QA report). The last package, INT-10 (the stop covers generation and drafts), passed an independent verify and a live check with fake providers and the network blocked (`QA-REPORT.md`). **Confirm CI is green on the latest commit before merging.**

### Package 9 live QA

Local harness, synthetic accounts, fake assistants. Screenshots and queries: `docs/monitoring/evidence/p9/`.

| # | Scenario | Result | Evidence |
|---|---|---|---|
| 1 | Kill switch: flags unset | PASS | s1-*.jpg. `monitoring-prerender-golden.test.ts` 2/2; all 6 pinned files equal; `/billing/prices` has `monitoringEnabled:false, subscriptions:null`; snapshot routes 404 with and without session; no outbound call |
| 2 | Pricing with offers, FX line | PASS | s2-*.jpg. First read after boot `fx:null`, second UAH 44.969 (NBU 2026-12-29) and PLN 4.1433 (NBP 2026-12-28), equal to a direct call of both endpoints; $29/$79/$249, yearly $290/$790/$2,490, extra site $15/$150; rounding checked; no overflow at 375 |
| 3 | Snapshot happy path | PASS | s3-*.jpg; queries in "3" below. Mentions, named instead and domains shown; no monitoring rows; ledger only on snapshot and service days |
| 4 | Abuse and limits | PASS | s4-*.jpg; "4" below |
| 5 | Failures | PASS | s5-*.jpg; "5" below |
| 6 | Methodology on /checks, landing, cabinet line | PASS | s6-*.jpg. en/uk/ru on `/checks`, `/uk/checks`, `/ru/checks`, `/monitoring/ai-visibility#method`; cabinet line links to `#method`; no overflow at 375 |
| 7 | Retention | PASS | "7" below |
| 8 | Legal drafts not served | PASS | s8-*.jpg; "8" below |
| b | `MONITORING_SNAPSHOT_ENABLED=false` mid-run | PASS | s8b-*.jpg; `paused` stored; released / partial / kept each shown on the page |
| c | Dead job | PASS | "c" below |
| d | Monthly-scan limit line, no search claim | PASS | s9d-*.jpg; web en/uk/ru, scan PDF en/uk |
| e | Held grant scan on retry | PASS | s9e-held-retry-en-1280.jpg; 409 `MONITORING_GRANT_HELD` for retry and process, page explains |

## 8. Not verified

- Parsing of real assistant answers. Test answers are synthetic (OWNER-QUEUE 23).
- Actual provider costs against the bounds, including Gemini thinking tokens.
- Provider search caps. A provider can run more than the one search we ask for (OWNER-QUEUE 25).
- Real Creem checkout and webhooks.
- Real Telegram delivery.
- NBU and NBP calls from production network egress. They were called only from a development machine.
- The production database time zone.
- Migration run time and locks on production data.
- A monthly report PDF for a finished service month on the live harness.
- nginx language redirects such as `/checks?lang=uk` on the local harness.
- DKIM coverage of the unsubscribe headers (OWNER-QUEUE 26).
- Real bot-protection challenge pages in the health check. The markers come from vendor documentation.
- Page weights for crawl traffic. The monthly traffic figures in `COSTS.md` are ceilings from the code.
- Two web tests failed once each under heavy load (`Report.free-checks`, `free-check-link`) and pass alone. This PR does not touch them.

## 9. Known limits and follow-ups

### Before go-live

- A notice text change after release needs a new notice version.
- `apps/api/src/index.ts` is 885 lines. Move the timers and sweeps out.

### Product limits

- A held monthly scan still shows as active, so the app opens its progress screen during a stop. One that was running when the server restarted keeps showing as running and blocks deleting its site profile until it runs or is cancelled (OWNER-QUEUE 27).
- A stored "retry later" text can outlive the month it applies to.
- With every request answered 429, provider back-off keeps a snapshot "running" for minutes.
- A home page that redirects to a key page, or a maintenance week, can retire key pages in the health check.
- A monthly report uses the current site profile for names and competitors.
- A cost-safeguard hold that is never cleared loses that month's scans.
- A mail outage longer than about 4 hours drops those notification emails.
- Saved FAQ drafts cannot be reopened after the 10 monthly slots are used.
- Russian email digests and Russian monthly PDF reports show scan-issue titles in Ukrainian. The "What to fix" list on screen shows them in Russian (OWNER-QUEUE 30).
- After a failed Google sign-in, a retry forgets the deep link (already on `main`).
- A Partial scan shows the score chip "Completed" above "A section could not be read": the chip is the score verdict, not the scan status (already on `main`).
- While the stop is on, the actions panel still offers draft buttons; pressing one explains the pause.

### Code follow-ups

- Files over 800 lines: `run-attempt.ts` 1007, `crawler.ts` 917, web `api.ts` 1267. `monitoring/costs/budget.ts` is 780, near the limit.
- `packages/contracts/src/monitoring-reports.ts:90`: a comment still says "1 search each".
- The header comment of migration `20261224120000_monitoring_subscription` says this release refuses to delete an account with a live subscription. In fact deletion cancels the subscription at Creem first and refuses only while a checkout is open or the cancel fails (`apps/api/src/subscriptions/account-deletion-guard.ts`). The migration file is left as committed.
- Focus-ring and contrast issues already on `main`: public menu and language buttons, the "Start with Complete" button on the dark card, older links in light `/checks` panels, header buttons, landing lede and footer (also OWNER-QUEUE 19).
- The `/pricing` structured-data name keeps the one-time title after load.
- `/faq` prerenders the one-time answer to "Is this a subscription?" in text and FAQPage data; the monitoring answer replaces it after offers load, so crawlers that do not run JavaScript read only the one-time answer. Changing that needs a build-time flag. `/faq` also reads `/billing/prices` once per load, with monitoring off too.
- Other FAQ answers about one-time scans (for example "Nothing runs until you press it") do not mention a subscriber's monthly scans.
- The extra-sites purchase form keeps default paragraph gaps (25px against 12px in the plan form). Cosmetic; fix with a `subscription-extra-buy` class next to `.subscription-terms p` in `monitoring-subscription.css`.

## 10. How to verify after deploy

### Flags off (right after the merge)

- [ ] "Verify the deployment" job is green and `https://fluxradar.net/` returns 200.
- [ ] The release log shows `postgres-1 Running`, not `Recreate`.
- [ ] The migration step applied three migrations.
- [ ] https://fluxradar.net/api/billing/prices shows `monitoringEnabled: false` and `subscriptions: null`.
- [ ] `/pricing` shows only the one-time plans. No Monitoring entry in the navigation.
- [ ] https://fluxradar.net/api/monitoring/snapshot (a monitoring API route) answers 404.
- [ ] One-time scan checkout and a free check still work.
- [ ] API logs show no monitoring configuration error.

### Flags on, in a staging-like run (never with fake providers on production)

Use a local or staging copy with `MONITORING_ENABLED=true`, `MONITORING_SNAPSHOT_ENABLED=true`, `MONITORING_PROVIDERS=fake`, test Creem product ids and synthetic accounts. The harness scripts are in `apps/api/scripts/` (`monitoring-qa-seed.ts`, `monitoring-qa-clock.ts`, `monitoring-fixture-site.ts`, `fake-creem-server.ts`, `fake-telegram-server.ts`). `NODE_ENV` must not be `production`.

- [ ] `/pricing` shows three tiers, monthly and yearly; UAH and PLN appear on the second read.
- [ ] Buy a plan, add a site, generate questions.
- [ ] Advance the clock: a weekly run and a monthly scan finish; the dashboard shows results and actions.
- [ ] Run a snapshot. A second one on the same account or domain is refused.
- [ ] Upgrade, schedule a downgrade, cancel, resume, refund.
- [ ] Set `MONITORING_SCHEDULER_ENABLED=false`, restart: no new runs; a retry of a monthly scan answers 409; generating questions or a draft answers 409 and shows the paused message.
- [ ] Unsubscribe from a digest.

Item 23 (the paid capture run) comes before enabling, not after.

On production, after enabling:

- [ ] **10, steps 4 to 6.** Buy one Monitor subscription and watch the first weekly run and monthly scan. After the first week, compare settled costs with the reserved bounds per engine, especially Gemini. Then raise the daily cap.
- [ ] **26.** After the first real alert or digest, check that the unsubscribe headers are DKIM-signed.
- [ ] **25.** Read the owner alerts weekly in the first month.
