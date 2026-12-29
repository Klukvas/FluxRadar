# Owner queue

Items that need the owner; each has a recommendation; work continues with the default meanwhile.

## 1. Ship the Gemini fix ahead of the subscription (recommended: yes)

One-time scans that opted in to Gemini asked its discovery questions with Google Search grounding. The Gemini API Additional Terms forbid caching, analysing or learning from Grounded Results and showing them to anyone but the requester (FACTS.md, section B; Vertex AI has the same clause). Commit `1a9d7b40` on this branch turns search off for Gemini only and makes the report method text say so. It is self-contained: `git cherry-pick 1a9d7b40` onto `main` releases it before the subscription.

Follow-up copy (DRAFT, package 9): the privacy policy (`apps/web/src/legal/PrivacyPolicy.tsx` ~755, ~833), the consent notice (`apps/web/src/i18n.ts` ~876 en, ~1958 uk), `faq-copy.ts` ~208 and `checks-copy.*.ts` ~158 say discovery questions run with each provider's web search. True for the default Claude + ChatGPT scan, not for the opt-in Gemini.

## 2. Merging to `main` is a production deploy and migration (recommended: merge once CI is green and the PR is reviewed)

The PR adds one additive migration (`20261224120000_monitoring_subscription`, new tables only; possibly one more additive billing migration). With no new environment variables the release behaves as today: monitoring routes 404, no timers, pricing unchanged. Rollback leftovers are listed in the migration header (the old release treats monthly grant scans as free scans and purges Basic ones after 30 days). Apply the migration checklist before merging.

## 3. Creem products, webhook and store settings after the deploy (recommended: after merge, test mode first)

Create 8 subscription products (Monitor/Pro/Agency and the Agency extra site, each monthly at $29/$79/$249/$15 and yearly at $290/$790/$2,490/$150), then put their ids into `MONITORING_CREEM_PRODUCT_*`. Create them only after the deploy so no subscription event reaches a release that cannot store it. Keep bundle self-service off in the customer portal and the default cancellation at end of period.

## 4. Creem test-mode checks before going live (recommended: yes, 30 minutes)

In test mode confirm: a scheduled cancel can be resumed; an upgrade with `proration-charge-immediately` charges and emits `subscription.paid`; a downgrade with `proration-none` creates no refund; a full refund of a subscription payment emits `refund.created`; `GET /v1/subscriptions` returns `updated_at` and `current_period_end_date`. Each result goes into `FACTS.md`. A different result blocks enabling `MONITORING_ENABLED` until the code is adjusted.

## 5. Accept the monthly-scan USD budget instead of "costed at its AI-request limit" (recommended: accept)

The brief costs each monthly full scan at its AI-request limit. Counted literally (100 requests at the costliest bound, $9.80) that alone is above Monitor's whole 30% allowance ($7.25). The plan enforces a USD budget per scan ($1.20 Basic, $1.30 Complete) with 1 search per request. A scan reaching the budget is marked Partial with the reason. See `COSTS.md` section 3.

## 6. Scan credit for buyers of a one-time scan (recommended: build later, after the checks below)

Not built in this delivery. Design: a one-time scan bought in the last 30 days gives a single-use Creem discount code (`once`) equal to its price, for the first month of a subscription. Before building, check in test mode: (a) whether a `once` discount applies to the first subscription invoice only; (b) whether a discount can be limited to one product and one redemption. Abuse rules: a refund of the one-time scan after redemption voids the credit and is deducted from any subscription refund; one credit per account and per Creem customer; the code expires after 30 days.

## 7. Annual pro-rata refunds (recommended: handle manually)

The Creem refund API is full-only. Monthly 14-day refunds are automated. A pro-rata refund of an annual plan creates an `owner-action` refund request and an owner alert; the owner refunds it by hand in Creem.

## 8. Provider access and limits (recommended: yes, before enabling)

Monitoring uses: Perplexity Agent API (`perplexity/sonar` + `web_search`, Fast Search); OpenAI `gpt-6-luna` as the ChatGPT engine and for extraction and drafts; Gemini `gemini-3.8-flash` (doubles in price on 2027-01-01, already counted); Claude `claude-sonnet-5` for the monthly Claude questions. Check that the existing keys can use these models and that rate limits cover Agency peaks, and whether `gpt-6-luna` accepts `search_context_size: 'low'` on `web_search` (set when accepted; costs do not rely on it); raise paid limits only if needed (new spend).

## 9. Capture real answer fixtures once (recommended: yes, about $1)

Run `apps/api/scripts/monitoring-capture-fixtures.ts` once with real keys. It asks about 10 questions per engine and stores the answers as test fixtures. Until then parser tests run on synthetic fixtures and the QA report marks real-answer parsing as "not measured".

## 10. Enabling sequence (recommended: as listed)

1) Deploy with nothing set. 2) Creem products and webhook (item 3), checks (item 4). 3) Set `MONITORING_ENABLED=true`, `MONITORING_DAILY_USD_CAP=10` for the first week, `MONITORING_OWNER_ALERT_EMAIL`. `MONITORING_PROVIDERS` defaults to `real`; `fake` cannot be set in production. 4) Buy one Monitor subscription yourself and watch the first weekly run and monthly scan. 5) After the first week compare settled actuals with the reserved bounds per engine — especially Gemini: if billed thinking + output exceeds `maxOutputTokens` (bound-violation alerts), lower `maxOutputTokens` or the Gemini share in `tiers.json` before raising caps. 6) Then raise the daily cap. Every monitoring call in production, monthly scans included, spends real money.

## 11. Daily service cap (recommended: $10 the first week, then Σ live accounts' monthly worst case / 28 × 1.5)

`MONITORING_DAILY_USD_CAP` stops all monitoring spend for the UTC day; jobs move to the next day. Review it weekly in the first month. The free snapshot has its own `MONITORING_SNAPSHOT_DAILY_USD_CAP` ($5).

## 12. Emergency stop (recommended: keep this line in the runbook)

`MONITORING_SCHEDULER_ENABLED=false` and a restart stops all paid monitoring work while subscriptions, webhooks and the cabinet keep working. Queued monthly scans wait and run after the stop is lifted (item 27). Turning `MONITORING_ENABLED` off with live subscriptions is not a stop: it hides paid features and raises a warning and an owner alert.

## 13. Telegram alert bot (recommended: register when email alerts are live)

Register a separate bot with BotFather (not the support bot), set `MONITORING_TELEGRAM_BOT_TOKEN`, `MONITORING_TELEGRAM_BOT_USERNAME`, `MONITORING_TELEGRAM_WEBHOOK_SECRET` and the webhook URL. Without them Telegram is hidden and alerts go by email.

## 14. Legal DRAFTs (recommended: review before enabling)

`docs/monitoring/legal/PRIVACY-DRAFT.md`, `TERMS-DRAFT.md`, `SUBPROCESSORS-DRAFT.md`: legitimate interest for names appearing in AI answers, sub-processors (OpenAI, Anthropic, Google, Perplexity, Telegram), retention (raw answers 12 months, aggregates for the subscription's life + 12 months), subscription renewal and cancellation terms, EU consent to start the service immediately. Publishing them is the owner's step.


Update (package 9): The three DRAFT files exist. They include the OWNER-QUEUE 1 copy corrections, the "kept after deletion" list and the snapshot rules.

## 15. Checkout wording: renewal terms, EU consent, currency, renewal reminder (recommended: approve the texts in the PR)

Checkout shows the period, price, automatic renewal and how to cancel, and records the customer's consent to start the service at once (EU withdrawal right). Pricing says prices are in USD and the bank or payment page may show local currency, with an indicative ₴/zł amount at the NBU/NBP rate. Annual subscribers get a reminder email 15–45 days before renewal.

Update (INT-12, 2026-12-29): the extra-sites purchase now shows the AI provider notice. It shows its own renewal line ("renew on their own date … until you remove them") but not the plan's refund line, because add-on refunds are not separate: within the plan's 14-day window they are refunded together with the plan and both end, and a yearly estimate uses the plan's dates. If you want refund wording on extra sites, it needs its own text for you to approve.

## 16. Perplexity for one-time scans (recommended: separate follow-up)

The current Perplexity adapter for one-time scans targets the retired Sonar Chat Completions surface; its billing is unpublished. Monitoring uses the new Agent API adapter. Moving one-time scans onto it is a separate change after this delivery.

## 17. Google AI Overviews / AI Mode (recommended: later, not in this delivery)

There is no official API. The product says plainly that they are not measured. Revisit after launch.

## 18. Monthly scan budgets after the first month (recommended: review first-month actuals, raise only within the 30% rule)

Grant-scan budgets are $1.20 (Basic) and $1.30 (Complete) per site per month. With the honest bounds some scans may end Partial ("monthly cost limit reached"). After the first month, look at the share of Partial grant scans and their settled cost. Headroom to 30% in the worst billing month: Monitor $0.58, Pro $1.17 (≈ $0.39 per site), Agency $12.35 (`COSTS.md` section 6). Raising beyond that needs a further invisible lever first (a verified single Perplexity invocation frees ≈ 2.5 pp).

## 19. Workspace header link contrast (recommended: darken the page background token slightly, separate small change)

The design review measured the workspace header links (the existing account link, footer links and the new Monitoring entry, which reuses the same class) on the slate page background `rgb(102,121,155)`: white 13 px text is 4.4:1 (AA needs 4.5:1), the active green `#33ff66` 3.28:1, the dotted focus ring 2.3:1. This is the existing design token, not something the subscription introduced, so it is not changed here. A slightly darker page background fixes all three; it touches every page, so it belongs in its own reviewed change.

## 20. Creem test-mode checks before enabling (recommended: yes, in test mode, about 30 minutes)

The billing code follows Creem's documentation, but a few behaviours are only visible in a real store. In Creem test mode, buy Pro monthly, upgrade to Agency, schedule a downgrade, add extra sites, cancel and resume, and refund once. Check that: transactions carry `period_start` / `period_end`; a failed proration charge on upgrade leaves the subscription on the old plan; test and live mode map to the right product ids; changing add-on units updates the quantity; `checkout.completed` carries the subscription id; when a renewal payment fails, whether `current_period_end_date` stays at the last paid end or moves forward (the add-on's lapse check relies on it); whether a scheduled cancel of a `past_due` subscription stops the payment retries. Anything that differs goes back as a small fix before `MONITORING_ENABLED=true`.

## 21. Pausing subscriptions by hand in Creem (recommended: do not pause; cancel instead)

A customer whose subscription is `paused` can resume it from the subscription screen (Creem allows resume for paused subscriptions; without this a paused customer had no way back). If you ever pause a subscription or an extra-sites add-on by hand in the Creem dashboard to stop someone, they can undo it. To stop a customer, cancel the subscription instead. If you need a "paused by the owner" state, it is a small follow-up (record the reason and refuse resume for it).

## 22. Malformed JSON answers 500 (recommended: separate small fix)

Found by QA, not introduced here: a request with a malformed JSON body gets a generic 500 instead of 400 on every route, including `/auth/login` (`apps/api/src/http/error-handler.ts:93`). No internals leak. A one-line mapping of the body-parser error to 400 belongs in its own change.

## 23. One paid capture run before real AI providers in production (recommended: yes, about 10 minutes, at most $1)

Several per-answer cost bounds rest on provider behaviour that cannot be measured with fake engines (Gemini thinking tokens with `thinkingBudget: 0`, Perplexity search steps, Claude multi-step search). Before setting `MONITORING_PROVIDERS=real` in production (D-C41), run `apps/api/scripts/monitoring-capture-fixtures.ts --confirm-paid` once with the real keys. It refuses to start if its total could exceed $1, stops at $1 while running, and prints bound vs actual cost per engine. If any engine's actual is above its bound, keep `MONITORING_PROVIDERS=fake` and send the printout back for a bound fix. Until then keep `MONITORING_ENABLED=false`: `MONITORING_PROVIDERS=fake` is refused in production, so there is no fake-provider mode on the live site.

## 24. Review the local-directories list before launch (recommended: yes, about 15 minutes)

`apps/api/config/monitoring/local-directories.json` lists the directories the dashboard suggests under "Where to appear" for Ukrainian and Polish sites. It was compiled without your review. 2GIS has been removed. Please check the remaining domains (for example doc.ua, helsi.me, panoramafirm.pl), and consider adding Rozetka, DOU, Booksy, Ceneo and Opineo, and dropping Yelp and Bing Places for UA and PL, where they matter little. Directories that the dashboard finds in answers can also be news, wiki or video sites; the screen labels them as found in answers.

## 25. Watch per-request bound violations in the first month of grant scans (recommended: yes, read the owner alerts weekly)

A grant-scan request is clamped to one web search, but a real provider can exceed it: OpenAI reports `max_tool_calls` as ignored on some models, and a Claude request that hits `max_uses` can take a third step that the 98,000 micro-USD bound does not price. Money stays safe — the overspend is recorded against the grant and account rows, and the account's grant-scan budget is blocked for the rest of the period after the first violation, so at most one in-flight request per scan overshoots — but a blocked account gets no further monthly scans that period (the scan reads "paused, retry later"). Watch the bound-violation owner alerts in the first month; if they appear, raise the per-request bound in `grant-capabilities.ts` within the 30% rule. Also confirm with OpenAI billing whether `open_page` / `find` actions of web search are billed as searches (the adapter counts every `web_search_call`, which may overstate searches and cause false violations).

## 26. Resend DKIM and the List-Unsubscribe headers (recommended: check once after the first real send, 5 minutes)

One-click unsubscribe (RFC 8058) needs `List-Unsubscribe` and `List-Unsubscribe-Post` covered by the DKIM signature. Whether Resend signs these headers is not measurable locally. After the first real alert or digest, open the raw message in Gmail ("Show original") and check that both headers appear in the `h=` list of the DKIM signature.

## 27. Scheduler emergency stop and monthly scans (recommended: accept; nothing to retry by hand)

`MONITORING_SCHEDULER_ENABLED=false` holds monthly grant scans without spending. Monitoring being off, or scan models that do not fit the grant budgets, have the same effect. While held:

- no new monthly scan is made; a month whose scan was not yet queued when the stop began can pass without one if the stop outlasts it (monthly/monthly-scan-job.ts:142-152), so keep stops short;
- a queued one stays queued, with no crawl, no AI call and no spend, and the month's scan is not used up;
- one that was running when the server restarted waits at its checkpoint and keeps showing as running (it also blocks deleting that site profile until it runs or is cancelled);
- one-time scans run as usual;
- a customer's retry of a Partial monthly scan is refused ("Monthly scans are paused for now…"); the retry stays unused and the report is kept;
- a monthly scan whose grant is voided by a refund or dispute is closed at once (Cancelled, reason `grant-void`) with no crawl or spend.

Each boot logs the reason scans wait. After you lift the stop and restart, waiting scans run on their own, together with that day's normal work: keep headroom on the daily cap (item 11), since a scan that meets it ends Partial "paused, retry later" and can be retried in the same service month. One whose service month or subscription ended in the meantime still runs, spending at most its own grant's budget.

## 28. Clearing a cost-safeguard hold (recommended: keep the runbook below; clear only after reading the alert)

After a per-request bound violation the account's grant-scan budget row is held (`MonitoringBudget.boundViolationAt` set) and you get one owner alert. While held, that account's monthly scans wait (re-checked daily) and its customer sees "paused by our cost safeguard while we review it". Nothing clears the hold automatically: clearing is a manual production DB write (it needs your go-ahead like any prod write). Steps: read the alert (account, request, actual vs bound), decide whether the bound is too low (OWNER-QUEUE 25), then set `boundViolationAt = NULL` on that one row; scans of that service month resume within a day. A hold never cleared forfeits that month's scans silently (the dashboard shows no monthly scan for that month) — recommended later: a reminder a few days before month end, and a dashboard reason for a forfeited month.

## 29. Stored "paused, retry later" after the month ends (recommended: accept; optional later display-time fix)

A scan row stores its stop wording when written. If the service month ends (or the subscription lapses) before the customer retries, the row still says "retry later" while retry answers 409 with its own clear reason ("service month is over" / "subscription is not active"). Reports never promise a retry (8b reads such stops as no reason). Optional later fix: hide "retry later" at display time when the grant is no longer current.

## 30. Ukrainian scan-issue titles in Russian digests and monthly PDFs (recommended: keep as is)

Update 2026-12-29: the on-screen "What to fix" list now shows these titles in Russian (`apps/web/src/rule-titles.ts`). Russian email digests and Russian monthly PDF reports still show them in Ukrainian. Original note: on a Russian page, an action that points at a monthly scan issue showed the issue title in Ukrainian ("Пошуковики заблоковані в robots.txt"). This follows the existing rule in `report-language.ts`: Russian chrome, Ukrainian content, and `rule-titles.ts` has only en and uk. Default: keep it, consistent with the scan report itself. Alternative: add ru rule titles and send ru content to ru, which changes the scan report as well (a product decision, not part of this delivery).

## 31. Monthly report after a site-profile edit (recommended: accept for launch)

A final month's PDF reads names and competitors from the current site profile. If the brand name or competitor list is edited after the month ends, the "named instead of you" and directory sections of that old month can shift. Snapshotting the profile per month needs a new column; not in this delivery. The PDF says its names are matched against the current profile when the profile changed after the month.

## 32. Unsubscribe links and the Plausible proxy (recommended: add `header_up -Referer` before the first digest email)

Digest and alert emails link to `/unsubscribe?token=…&kind=…`. Update 2026-12-29: the Caddyfile access-log filter already deletes `token` (`deploy/Caddyfile`, also on `main`), so that part is done. The page itself sends no referrer and is marked noindex.
Also for the Caddyfile (same go-ahead): add `header_up -Referer` to the `@plausible` reverse_proxy, so no page's query string (unsubscribe, and the existing reset, verify and sign-in links) is forwarded to plausible.io; and, if wanted, a per-path `Referrer-Policy: no-referrer` for `/unsubscribe` placed after the global header block (Caddy sets that header and replaces nginx's). The web side already starts no analytics on `/unsubscribe` and sets the referrer policy before any request.

## 33. Telegram bot registration and webhook (owner step; recommended: do it only when enabling Telegram)

Telegram alerts stay off until the three variables are set: `MONITORING_TELEGRAM_BOT_TOKEN`, `MONITORING_TELEGRAM_BOT_USERNAME`, `MONITORING_TELEGRAM_WEBHOOK_SECRET` (at least 32 random characters). Steps: create the bot with @BotFather, put the three values in the production env (never in the repo), deploy, then run the owner script `apps/api/scripts/telegram-set-webhook.ts` once from the server so the bot posts updates to `https://fluxradar.net/api/monitoring/telegram/webhook` with the secret header. Without the webhook the bot cannot link chats. `MONITORING_TELEGRAM_API_BASE_URL` is for local QA only and is refused in production.

## 34. Caddy access log keeps the Telegram webhook secret (owner step; recommended: do it before registering the webhook)

Caddy logs request headers and its filters delete Cookie and Authorization but not `X-Telegram-Bot-Api-Secret-Token`. Once the webhook is registered, every Telegram update would write the secret to the access log (kept 14 days). Add `request>headers>X-Telegram-Bot-Api-Secret-Token delete` to both log filters in `deploy/Caddyfile` (the `log default` block and the site block), and pin it in the deploy checks. Until then, do not run `apps/api/scripts/telegram-set-webhook.ts` against production. Also before the deploy that carries 6d: the production env must have no Telegram variables, or a webhook secret of 32+ characters, otherwise the API refuses to boot and the deploy rolls back.

## 35. Changing the assistant request limit for grant scans (recommended: change it only when no grant scan is running)

Grant scan reports print "up to N assistant requests", where N is `MONITORING_SCAN_AI_REQUEST_LIMIT` as it was when AI SEO / GEO ran. If a deploy that lowers this variable interrupts a running grant scan, the resumed run records the new, lower value although the kept answers ran under the old one. Default: change the variable only in a deploy made while the admin scan queue shows no running grant scan, or raise it rather than lower it.

## 36. Enabling the free snapshot

Keep `MONITORING_SNAPSHOT_ENABLED=false` until item 23 (paid capture) passed and monitoring runs on real providers. Then enable it with the default caps ($5/day, 20/day) and read the owner alerts in the first week. Do it after items 14 (legal DRAFTs published), 42 and 43. Switching it off again stops queued snapshots before any paid call; customers whose snapshot was stopped that way are told so and, if nothing was answered, can ask again the next day.

## 37. Landing address and indexing

- The landing is `/monitoring/ai-visibility` (client-rendered, no nginx change, D-C87).
- `/monitoring/*` has no `X-Robots-Tag`, so the cabinet and the landing answer 200 even with the flag off (soft 404, as the cabinet does today).
- The landing cannot rank until it is prerendered. Keep it out of the sitemap.
- Later changes:
  - a top-level address, a robots header for `/monitoring` (nginx);
  - a prerendered landing (changes the prerender pins);
  - a home-page teaser or a public nav link (also changes the pins).

## 38. Sharing snapshot results across accounts (opt-in, D-C93)

Today another account adding a claimed domain sees only "already had a free snapshot on <date>". Serving the first result to others, as PLAN.md §7 first proposed, would show the first customer's questions, brand and the businesses named instead. Turn it on only if you accept that; it is a code change plus privacy and terms text.

## 39. Outbound rate requests

Production calls `bank.gov.ua` and `api.nbp.pl` (no key, only with monitoring on): about once a day per API process, again after a restart, and every 15 minutes while a fetch keeps failing (billing-http/fx-cache.ts:23-25). If an egress rule blocks them, pricing shows USD only. Nothing else breaks.

## 40. Two UAH figures on /pricing

The one-time cards keep the static NBU reference of 2026-12-23 (`payment-trust.ts`); with monitoring on it now shows its date. The monitoring block uses the daily rate with its own date. Aligning them changes the prerender and is a separate change.

## 41. Domain claims can be taken by anyone (D-C92)

A verified account can add any business's domain as a profile and use that domain's free snapshot, blocking it for 24 months. The owner of the domain then gets no free snapshot. Accepted for launch. If it happens, the manual fix is a production DB delete of that one `VisibilitySnapshotClaim` row (asks first, like any prod write). A domain-ownership check is a later option.

## 42. Database time zone must stay UTC (recommended: one read-only check, then leave it)

The timestamp columns hold UTC without a zone. Since INT-8 every raw SQL comparison converts its bound to UTC (`monitoring/db-time.ts`), and the monitoring, subscription and billing DB tests pass on a Europe/Kyiv session too, so a non-UTC session no longer breaks the code. Prisma and reports still assume UTC. Production runs `postgres:17-alpine` with no time zone set, so it should be UTC today. To confirm, run one read-only `SHOW timezone;` on the prod database (expected `UTC` or `Etc/UTC`). Leave the Postgres, role and connection time zone as they are; the code no longer depends on them, but nothing outside monitoring was tested on another zone.

Update (2026-12-29): checked read-only on production: `SHOW timezone` is `UTC`, `log_timezone` is `UTC`. Nothing to do.

## 43. `SESSION_SECRET` and the free-snapshot address limit (recommended: set it before enabling the snapshot, then leave it)

The free snapshot stores only a keyed hash of the visitor's address prefix. The key is derived from `SESSION_SECRET`, or from `INTEGRATION_ENCRYPTION_KEY` when it is unset; with neither, the snapshot answers "paused". Setting or rotating `SESSION_SECRET` later changes the key, so address counts restart for up to 30 days. Set it once before item 36.
