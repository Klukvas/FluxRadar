# AI visibility monitoring subscription — implementation plan

Status: plan v3 (council changes and cost recheck applied), 2026-12-23. Branch `feat/monitoring-subscription`, merged to `main` only by the owner.
Inputs: `docs/monitoring/BRIEF.md` (scope), `docs/monitoring/FACTS.md` (verified provider facts and prices, 2026-12-23), the code audit of `74c2271a` (file:line references below), `docs/monitoring/COSTS.md` (cost model; tariff config values come from it), `docs/monitoring/OWNER-QUEUE.md`.

---

## 1. Goal and success criterion

Sell a subscription that tells a business, every week, whether AI assistants recommend it, who they recommend instead, which sources they lean on, and what to fix — with numbers that are honestly labelled (engine, period, method) and stable against single-answer randomness.

Done means all three hold:

1. **Understandable.** A site dashboard answers "Am I recommended?" (visibility share per engine), "Who instead?" (share of voice + named competitors), "What do I fix?" (action list tied to findings).
2. **Trustworthy.** Every number carries its engine, period and method; a weekly result that flips is re-asked once and settled by majority; monthly numbers are labelled single observations; model changes are marked; Gemini is labelled "model knowledge, no search".
3. **Never at a loss.** Worst-case API cost of every tier ≤ 30% of (annual price / 12) — worst single billing month 27.6% / 28.2% / 24.0% (Monitor / Pro / Agency) — proven in `COSTS.md` and enforced at runtime by reserve-before-call USD budgets per billing period and per service day. Overshoot is bounded by one request.

---

## 2. Key decisions

| # | Decision | Why |
|---|---|---|
| D1 | `Plan` stays closed (`Free/Basic/Complete`). New vocabulary `SubscriptionTier = Monitor | Pro | Agency` in `packages/contracts/src/subscription.ts`. | `Plan` has ~60 exhaustive consumers incl. web duplicates (audit 1.2, R15). |
| D2 | All tables land in **one additive migration in package 2a** (`20261224120000_monitoring_subscription`). Package 2b may add one additive migration of its own if it needs a column; packages 3–9 never edit `schema.prisma`. A schema checkpoint follows wave 2b‖3‖4. | Parallel waves never touch the schema; one production migration for the owner to review. |
| D3 | Own queue table `MonitoringJob`, own loop and concurrency. `Job` untouched. | Polymorphic `Job` is unsafe on rollback (R5); the scan drain is single-flight (`index.ts:548`). |
| D4 | Own answer tables (`VisibilityAnswer`, `VisibilityResult`). `AiResponseRecord` untouched; monitoring builds `AiConsent { scanId: 'mon:<runId>' }` from `MonitoringConsent`. | `AiResponseRecord.scanId` is a required FK in the CSV export contract (R6). |
| D5 | Tier limits, budgets, RPM limits and model prices live in JSON files under `apps/api/config/monitoring/`, read and zod-validated by `apps/api/src/monitoring/config.ts`, pinned by a loader test. Chosen over typed constants because the brief asks for "config, not constants in code", a data-only diff is easy to review in the PR, and `Dockerfile.api:27,47` already ships all of `apps/api`. Paths resolve relative to the module (`new URL('../../config/monitoring/…', import.meta.url)` works from `src/` and `dist/`); the loader test proves it. | |
| D6 | Money in integer micro-USD. Per-row costs `Int` with a zod max; budget aggregates (`capMicroUsd`, `committedMicroUsd`) are `BigInt`. | Exact sums; no overflow on annual Agency budgets. |
| D7 | Runtime cost control = **reserve the request's worst case before the call** (from `request.caps` and the price table), settle to actual after. Reservations are atomic conditional `UPDATE … WHERE committed + x <= cap`. **Overshoot is bounded by one request**: an actual above its bound is still settled, blocks further reservations on that budget, logs `bound-violation` and alerts the owner. | Search counts are known only after the call (R13). |
| D8 | Monitoring requests run under **monitoring caps** (section 10). They change no tariff value the customer sees. | Without caps every tier is far above 30% (`COSTS.md` §4). |
| D9 | Subscription webhooks are processed even when `MONITORING_ENABLED=false`. The flag gates customer routes, scheduler, pricing and nav. | Payment state is money truth; ignored events burn their ids (R7). |
| D10 | Access is decided by the pure `monitoringAccess(subscription, now)`, never by `Entitlement`. One-time Entitlements are unchanged. | Brief. |
| D11 | Monthly subscription scans are created by `createGrantScan` (mirrors `billing/internal-checkout.ts:32`) with `purchaseId = null` + `MonthlyScanGrant`. Access, retry, white-label and Action Plan for these scans are decided by the grant (D-C6). | R1, R2; the Free path spends `freeCheckUsedAt`/`FreeCheckClaim`. |
| D12 | Monitoring uses Perplexity's **Agent API** (`perplexity/sonar` + `web_search`, Fast Search) through a new adapter. One-time scans keep the current adapter (owner queue). | Sonar Chat Completions is retired (FACTS C.5). |
| D13 | Engines: weekly = ChatGPT (search), Perplexity (search), Gemini (no search, always). Monthly = the same three on rotation questions + Claude (search) on priority questions. Gemini never gets a search tool in monitoring (test). | Brief + Google terms (FACTS B.1, B.2). |
| D14 | Headline "AI visibility" = ChatGPT + Perplexity. Gemini and Claude have their own panels. | D-C1 (Q5). |
| D15 | Cancel = `mode: scheduled` sent explicitly; resume until period end. Upgrade = `proration-charge-immediately`. Downgrade = stored by us, sent with `proration-none` 24 h before `current_period_end`; local limits change at period end. | FACTS A.5, A.6. |
| D16 | Monthly↔annual switching is not offered in v1. | Proration across intervals undocumented (FACTS UNVERIFIED 3). |
| D17 | Privacy/terms changes are DRAFT documents under `docs/monitoring/legal/`, never edits to `apps/web/src/legal/*`. | Merging is deploying. |
| D18 | Competitors per site reuse `SiteProfile.competitorsJson`; the tier limit (3 for Monitor) is applied at read and shown. | One editor, one source of truth. |
| D19 | Budgets are keyed to the **billing period** (`currentPeriodStart..currentPeriodEnd`) and split into **service months** (monthly slices from `currentPeriodStart`; a monthly subscription has one). Monthly runs and grant scans are keyed to service months. | D-C4, D-C6. |
| D20 | Every time-dependent module takes `now: () => Date`; no `Date.now()`/`new Date()` in access, scheduler, worker, settle, metrics, budget, sweeps, digest. | D-C10. |

---

## 3. Council decisions

- **D-C1** Q1–Q8 all take option (a): per-answer search caps; "unconfirmed" flips counted and flagged; synchronous v1, batch later; Agency extra sites as a coupled add-on subscription; headline = ChatGPT + Perplexity; re-ask only on mention flips; account deletion cancels immediately at Creem first; no Action Plan on grant scans. Q4 coupling: add-on access never exceeds base; base cancel/downgrade/refund auto-cancels the add-on; unit decreases apply at period end with `proration-none`; reconciliation flags orphan add-ons. Q7: Creem cancel (`mode: immediate`) outside the DB transaction, deletion aborted if Creem fails, customer told remaining paid time is forfeited. — *Reason: preserves the promised tariff, keeps Creem upgrades single-item, never charges after deletion.*
- **D-C2** Package 2 is split: **2a** (runs alone: migration with all tables, config/flags, scaffolding, access, sites, consent policy, SpendGuard decorator, stubs for later parallel packages, QA harness base) and **2b** (Creem lifecycle, parallel with 3 and 4 on disjoint paths). Schema checkpoint after 2b‖3‖4; package 9 stays last. — *Reason: shortens the critical path without shared-file conflicts.*
- **D-C3** Every `subscription.*` webhook is only a trigger: fetch `GET /v1/subscriptions?subscription_id=` and apply the snapshot ordered by `object.updated_at`; payments keyed on transaction id; `WebhookEvent.accountId` written once resolved. — *Reason: out-of-order and resent events can never regress state.*
- **D-C4** Spend rules: release a reservation only for errors proven pre-billing (4xx validation, 429, provider-errored search); timeouts, aborts and 5xx settle at the reserved bound; lease recovery never releases as 0; actual > bound settles and blocks. Budgets = per-run request cap + per-billing-period account USD with per-kind sub-budgets (weekly runs, monthly runs with a 10% retry pool, grant scans, generation/drafts) + service daily cap; no separate weekly USD scope. Weekly runs per paid period ≤ ceil(days/7) incl. baseline. Snapshots have their own daily USD sub-cap that stops first. Service cap hit → defer the job to the next day, same period. — *Reason: cost bounded even under failures and retries.*
- **D-C5** Costs recomputed with multi-step input for search engines (the v1 Perplexity bound was low; Monitor and Pro were ≈ 31% under the billing-period model). Brought under 30% (final figures in D-C18/D-C19) with invisible levers: Gemini minimal thinking with `maxOutputTokens` as the bound, Perplexity Fast Search with 4k context, ChatGPT on `gpt-6-luna`. Grant scans 1 search per request (test). The USD budget replaces the brief's "monthly scan at its AI-request limit" — owner item for explicit acceptance. — *Reason: honest bounds with margin, no visible tariff change.*
- **D-C6** Grant-scan `/scans/:id/retry`, `/process` and `worker.ts:592` require `monitoringAccess(now)` active, `grant.periodKey` = current service month, and remaining grant budget (`committedMicroUsd` on the grant, also drawn from the account period budget). Site activations ≤ `siteLimit + 1` per billing period (per service month for annual periods). Full refund or dispute voids the period's grants and denies report reads. — *Reason: closes R1 completely; blocks grant farming.*
- **D-C7** Billing gaps closed (section 14): one live subscription/open checkout per account; duplicate subscription auto-cancel + refund; downgrade sweep state guards and change lock; refund coverage incl. proration; lost-renewal on-demand fetch + hourly sweep near period end; master-flag-off warning; annual renewal reminder; renewal terms and EU express-consent record at checkout. — *Reason: money and consumer-law correctness.*
- **D-C8** `MONITORING_PROVIDERS` defaults to `real` (missing key → `UnconfiguredProvider`); `fake` is refused in production (boot fails when enabled). In production every monitoring call, grant scans included, spends real money. — *Reason: no silent fake data in production.*
- **D-C9** A live-QA harness is part of 2a (extended by 3 and 5): seed, injected clock backfill, fake Creem server, fake engines for every monitoring call incl. grant-scan GEO, dev-only origin map + fixture site, mock email, fixture capture script. Until real fixtures are captured, fixtures are "synthetic, shape from docs" and QA marks real-answer parsing "not measured". — *Reason: QA must run end to end without keys or real money.*
- **D-C10** Clock injection everywhere time matters, scripted/seeded fake engines, pure `settle`, Creem client with a required `FetchLike`, `monitoringRuntimePlan(env)`, prerender golden test, budget concurrency test on Postgres, injected health probes, e2e stubs typed against contracts. — *Reason: deterministic tests for dates, money and flags.*
- **D-C11** The one-time-scan credit is **not built** in this delivery; design and checks go to the owner queue and the PR "Not finished". — *Reason: two unverified Creem behaviours plus abuse rules.*
- **D-C12** Package 6 owns an `EmailNotification` retry sweep, mailer headers, RFC 8058 one-click POST unsubscribe, strong Telegram link codes; email alerts and digest are built before Telegram. Package 8 builds the plain PDF before branding. — *Reason: matches the cut order.*
- **D-C13** Notifications carry metrics and links into the app only; PDFs show aggregates and cited URLs, no raw Perplexity text. 12-month purge covers raw text and derived JSON; retention rules for jobs, health, notifications, drafts; snapshot claims survive the 30-day purge; verified email for snapshots. — *Reason: terms (display within our app) and data minimisation.*
- **D-C14** Every UI package carries the design check in its acceptance; a closing "QA + PR" step; the portal link is in 2b with a test. — *Reason: the brief's design and Done criteria.*
- **D-C15** Simplify: FX as an in-memory 24 h cache on `/billing/prices` (no table, no flag); RPM limits in `tiers.json`; cut-line flags only when a cut actually happens; one price row per model at the 2027 price; no admin stats; no `TelegramUpdate` table; config stays JSON + loader test (D5). — *Reason: less surface for the same behaviour.*
- **D-C16** Migration/rollback tests in billing-007 style (old release deletes account/profile/scan/purchase while new rows exist); rollback leftovers noted in the migration header; re-adding a disabled question text re-enables the old row; `router.ts` applies no global `requireAuth`. — *Reason: safe rollback and public routes that must stay public.*
- **D-C17** On a mid-period upgrade or added add-on units, weekly answers and question/site limits switch at once (ceil(days/7) already bounds runs), but the new tier's per-service-month items — monthly-run budget delta, grant scans for added sites/units, question-generation delta — start at the next service month. — *Reason: simplest rule that makes a prorated payment never buy a full month of extra spend; no price change.*
- **D-C18** The cost headline is the worst single billing month (31 days, 5 weekly runs incl. baseline), shown next to the averaged month: Monitor 27.6% (avg 25.0%), Pro 28.2% (26.3%), Agency 24.0% (22.8%), extra site 11.0%. — *Reason: the 30% rule must hold in every month, not on average.*
- **D-C19** Per-kind USD budgets are the guarantee; request-count pools may end a run `budget-stopped` before the pool is used. Pools are per engine (weekly ceil(20%), monthly ceil(10%)) and USD budgets equal the count-cap worst case: weekly-run $1.08 / $2.15 / $4.29, monthly-run — / $3.72 / $14.75. Chosen over 25% pools (29.0% / 29.0% worst month) to leave headroom for grant budgets. — *Reason: counts and dollars agree, so a pool never silently exceeds money and the rule holds with margin.*
- **D-C20** During the 7-day grace, weekly runs draw only from the last paid period's remaining weekly-runs budget; no new period budget opens until payment; after grace monitoring pauses. — *Reason: unpaid time can never create spend.*
- **D-C21** Reserve bounds add 1,000 tokens per model step (provider tool/system tokens and the step-1 re-read); OpenAI requests set `search_context_size: 'low'` when `gpt-6-luna` accepts it (unverified; bounds do not rely on it); Gemini `maxOutputTokens`-bounds-thinking stays an unverified assumption checked on first-week actuals; grant budgets $1.20/$1.30 may leave scans Partial — first-month actuals decide raising them within the 30% headroom (owner items 10, 18). — *Reason: honest bounds; unverified inputs get a runtime check instead of trust.*
- **D-C22** Question generation for a newly activated site runs at once, even right after an upgrade (at most 2 per site per service month, inside the account budget, about $0.07 per site); an exception to D-C17. — *Reason: a new site with no questions is useless, and the spend is small and capped.*
- **D-C23** Each service month's terms are frozen by a `month-open` MonitoringJob marker; a site swapped in mid-month gets no monthly grant until the next month. — *Reason: site swaps can never multiply monthly spend.*
- **D-C24** On an upgrade the weekly-runs cap is raised and never lowered within the period. — *Reason: committed spend stays valid; a downgrade waits for the next period anyway.*
- **D-C25** The weekly digest goes out on Monday at 12:00 UTC, after the weekly runs. — *Reason: the digest reports a finished week.*
- **D-C26** Package 2a design check stayed FAIL after the third and last fix round: focus falls to the page body after the error dialog closes or after a successful retry; sites of a cancelled subscription still show "Monitored"; plus three low items (row buttons without the domain in their name, nav underline offset on touch, chip placement from 480 px). 2a is merged as the foundation because verify, both reviews and live QA passed and the screen is behind `MONITORING_ENABLED` (off by default). The open items become owned scope of package 5, which reworks the sites screen into the dashboard, and must pass its design check. — *Reason: blocking the foundation would block every later package; the defects are UI-only, flag-gated and recorded.*
- **D-C27** The 14-day refund stays "first subscription of this customer" without a separate refund-used ledger that would outlive account deletion; the loop subscribe → refund → delete → re-register is an accepted risk (it costs one partial month of capped spend per cycle and needs a new account each time). Revisit if refunds per month exceed 3. — *Reason: a ledger of hashed emails kept after deletion needs its own privacy basis and retention text; the abuse is bounded by the per-period budgets.*
- **D-C28** A subscription's `currentPeriodStart/End` move only when a payment covering the new period is recorded; a past-due snapshot keeps the last paid period (grace runs from its end). Budgets (package 3) and site-activation counters therefore never open for unpaid time even if Creem moves the period dates on a failed renewal. — *Reason: D-C20 must hold whatever Creem does with the dates; verified later in the owner's test-mode checks.*
- **D-C29** Every money-moving side effect towards Creem (cancel after refund, dispute or duplicate; refund of a duplicate or refused add-on) is recorded durably and retried by a sweep until Creem confirms; access ends locally in the same transaction, never only after the remote call succeeds; owner alerts say "requested", not "done". — *Reason: a single failed call must never leave a customer charged or entitled after a refund.*
- **D-C30** Account deletion is refused while an unexpired checkout exists for the account (the customer is told to finish or wait for it to expire). At deletion every checkout reference of the account is kept as a tombstone (SHA-256 of the reference only, no personal data, kept 30 days). A paid subscription whose reference matches a tombstone is cancelled at once, refunded in full and reported to the owner; an unknown reference without a tombstone (another deployment sharing the store, a restored backup) is never cancelled or refunded automatically — the owner gets an alert only. At deletion a subscription Creem reports as missing or in the other mode is still sent a cancel first, and the account is deleted only if that cancel also ends in a final 4xx; otherwise deletion waits and a durable cancel request is queued. — *Reason: no payment may ever land on a deleted account, and no paying customer may ever be refunded because our own records are incomplete.*
- **D-C31** Package 2b is merged with its money logic approved (final money review approve-with-changes, security approve-with-changes, re-verify PASS, live QA PASS on about 230 checks) and its subscription UI design FAIL (2 HIGH, 6 MEDIUM). The UI items form package 2c, a web-only package with its own three fix rounds, run in parallel with the API-only integration step. The PR does not leave draft while any 2c HIGH or MEDIUM item is open. — *Reason: the same rule as D-C26; the three fix rounds were spent on money defects, the UI defects were found only by the first design check, and splitting web from API keeps the two steps on disjoint files.*
- **D-C32** The downgrade is sent to Creem from 72 h before the period end (code), not 24 h (D15, F2 and section 14 said 24 h). The customer-facing date is always the period end. — *Reason: three days leave room for a failed send and its retries before the renewal; the customer only cares when the smaller plan starts.*
- **D-C33** (package 2d) A cancel of a `past_due` subscription whose paid period has already ended goes to Creem as `mode: immediate`; a `past_due` subscription still inside its paid period keeps `mode: scheduled` (access to the period end). An add-on in `scheduled_cancel` or with a pending decrease to 0 refuses unit changes with `ADDON_ENDING`; an increase while a sent decrease waits for the add-on period end is refused with `ADDON_CHANGE_PENDING`, so the amount the customer confirms always equals the charge. The add-on decrease uses the same 72 h send floor as the base. — *Reason: once access is gone, a scheduled cancel lets Creem's retries collect an overdue invoice that D-C28 would turn back into a paid period after the customer said stop; refusing the rare add-on edge cases is simpler and safer than resuming or recomputing against Creem's units, and the web already hides those controls.*
- **D-C34** Package 5 is split into six work packages:
  - 5a: engines, adapter, parsing, extraction, fake engines;
  - 5b: visibility runs on, run plan, settle, run cap and counters;
  - 5c: metrics, sources, dashboard API, results contract;
  - 5d: dashboard UI;
  - 5e: a dashboard test on real runs;
  - 5f: the carried UI fixes from 2a and 4.

  At most three run at once. 5a, 5c and 5f start together; 5d takes the first free slot; 5b starts after 5a is merged; 5e starts after 5b and 5c. 5a's first commit (stored answer JSON) goes to 5c before 5c writes metrics. 5c's first commit (contract + samples) goes to 5d. Package 5 needs no schema change. No package 5 work package touches `schema.prisma`, migrations, `package.json`, the lockfile, `monitoring/config.ts`, `.env.example`, `tiers.json`, `ai-prices.json`, the contracts index, `job-store.ts`, `worker-loop.ts`, `test-utils/monitoring-seed.ts` or `openai-provider.ts`. — *Reason: disjoint files let the parts be built in parallel without conflicts, and every column package 5 needs already exists in the 2a migration.*
- **D-C35** A visibility run's USD cap is computed in the reserve transaction, after the account lock: `min((plannedAnswers + extraRequestsCap) × the costliest per-answer bound of its cadence incl. extraction, cadence run bound − spend of the account's other runs with the same cadence and period)`. The costliest bound is 13,750 micro-USD weekly and 62,650 monthly. A run whose plan is not yet written has a cap of 0. The account's per-period budget rows stay the guarantee. — *Reason: runs are per site, but run budgets are per account. Under the account lock, a week's site runs together can never exceed one run bound, and one site can never take another site's share.*
- **D-C36** Re-ask and retry pools are computed per site and per engine as `floor(fraction × the site's questions on that engine)` (weekly 20%, monthly 10%). This deviates from §10.2, where the account-level pool is `ceil`. — *Reason: the per-site floors add up to at most the account pool, so the run counts can never outgrow the USD budget. Cost: a site with fewer than 5 weekly questions gets no re-ask, and its flips show as "unconfirmed".*
- **D-C37** Monthly rotation asks each site's active non-priority questions, but the account total is capped at the tier's `monthlyRotationQuestions`. Never-asked questions go first, then those asked longest ago. Claude asks the site's questions that are among the account's first `claudeQuestions` priority questions, ordered by priority rank, then creation time, then id. — *Reason: the monthly budget is sized for exactly the tier's rotation and Claude counts, and least-recently-asked order covers the whole set over the months.*
- **D-C38** A run's plan is written once, by compare-and-set (`WHERE plannedAnswers = 0`), and never raised; a resumed run reads it. Every first call first claims a slot with a conditional increment of `completedAnswers` up to `plannedAnswers`. Every retry or re-ask claims a slot with a conditional increment of `extraRequestsUsed` up to `extraRequestsCap`. No provider call is made without a claimed slot. `VisibilityAnswer.attempt` is the call number per question and engine (at most 3); the result's `chosenAnswerId` names the answer that counts. — *Reason: two workers on one run after a lost lease can never ask more than the plan, and the counts live in existing columns.*
- **D-C39** Settling a weekly result:
  - "Last week's value" is the latest earlier weekly result for the same question and engine that has an answer.
  - A failed or refused re-ask, or an empty pool, gives `unconfirmed` (the first answer counts).
  - Every item a run reached gets exactly one result, including budget-skipped and failed items (`no-answer`, which names its answer).
  - Metrics read only runs that finished (`completed`, `partial`, `budget-stopped`, `failed`).

  — *Reason: one definition for the writer and the reader, so metrics never count half-finished runs or count skipped questions as "not mentioned".*
- **D-C40** The shared response-contract check gets an optional per-request input allowance. Monitoring engines pass their billed multi-step input bound (ChatGPT 21,000, Perplexity 19,500, Gemini 2,500, Claude 21,000 tokens). One-time scans pass nothing and keep today's allowance. A monitoring answer that fails the contract counts as maybe-billed, and its settled actual cost is recorded. — *Reason: the shared allowance counts one model step, so valid monitoring answers would be thrown away after they were paid for; one-time scans must not change.*
- **D-C41** `MONITORING_PROVIDERS=real` is not used in production until the owner has run the fixture capture once and the capture has recorded actual usage against the bound for every engine. The capture has a hard total cap of $1, checked before the first call and enforced while it runs, and prints bound vs actual per engine. — *Reason: several bounds rest on unverified provider behaviour (Gemini thinking, Perplexity invocations, multi-step input). One cheap measured run confirms them before customer money depends on them. Owner queue item to add.*
- **D-C42** Extraction is brand-independent. It lists every named business and every cited source, and brand and competitor matching happen afterwards in code. Its cache key is the account and the answer hash, and a hit counts only for the same extractor version. Invalid output or a refusal keeps the answer, with the deterministic fallback. — *Reason: a cached extraction stays correct when the brand name or the competitor list changes, and a failed extraction never wastes a paid answer.*
- **D-C43** A question's engines are asked in parallel with `allSettled`. Paid answers are written before any spend error leaves the handler. — *Reason: a budget or service-cap stop on one engine must never drop answers that were already paid for.*
- **D-C44** Monitoring requests to OpenAI do not send `search_context_size`, and a test asserts it is absent. The OpenAI adapter shared with one-time scans is not changed. — *Reason: whether `gpt-6-luna` accepts the parameter is unverified, the cost bounds do not rely on it, and an unknown parameter can make the request fail. Owner queue item stays open.*
- **D-C45** Sources and local directories come only from the site's own answers in the last 4 ISO weeks. A directory counts as "found in answers" when a cited URL on it names the brand or domain in its URL or title; otherwise it shows as "not found in answers" with a "where to appear" checklist. The check "the client's site links to a profile there" moves to package 6, whose health crawl reads the home and key pages. — *Reason: package 5 has no crawl of the client's site, and another account's answers must never feed a customer's view.*
- **D-C46** The dashboard and question-detail reads are open to the owner for active and paused sites in any access state. Removed sites return 404 (their history returns on re-activation). A question must belong to that site and account; paused and disabled questions are readable. Limits: 600 per account and 1,200 per IP per 10 minutes through the shared limiter. Without a session the routes return 401. — *Reason: the brief keeps the data of paused sites until retention, and ownership has one rule for all monitoring routes.*
- **D-C47** Dates in the dashboard are shown in `MonitoringSettings.timezone`, which the API returns as `displayTimeZone` ('UTC' when the account has no settings row). Weeks stay ISO weeks in UTC. — *Reason: section 11 names the account's time zone, and returning it from the server keeps every screen and the later digest consistent.*
- **D-C48** After a budget stop, "N of M questions were asked" counts questions: M = the run's planned questions, N = planned questions none of whose engine items was budget-skipped. — *Reason: section 10.8 speaks in questions, and customers think in questions, not in engine answers.*
- **D-C49** The sites screen says "Paused" (with its reason) whenever a site is not active or the subscription's access is `none`, and "Monitored" only while access is `active` or `grace`. — *Reason: `monitoringAccess` has no read-only state; this closes the D-C26 item "sites of a cancelled subscription still show Monitored".*
- **D-C50** The results contract aligns its job kinds with the queue (`visibility-run`, `health-check`, `weekly-digest`, `monthly-scan`), and a test pins the match. 5c commits dashboard and question-detail samples (the `data` payload of the envelope) validated by the contract. The web tests render them, and the e2e journey imports the contract types and uses the samples as its stub. — *Reason: the web does not import contracts, so a shared validated sample is what keeps the screen, the stub and the API in step.*
- **D-C51** Fake engines are driven by named pure scripts (`steady`, `flip`, `model-switch`, `failures`, `over-bound`) with seeded mentions, a flip week, a model switch, failure shares per class and usage as a fraction of the bound. The QA clock picks one with `--fake-script`. Fixtures load only in fake mode, and a test proves real mode reads none. — *Reason: QA must reproduce flips, model changes, failures and budget stops deterministically, and test fixtures must never be reachable from production.*
- **D-C52** A retry after a failure the provider did not bill for (released, $0) gives its first slot back and claims a first slot again, so every call holds a slot, and it draws nothing from the pool (refined in 5b: a retry holding no slot let a second worker pay for the same plan twice). A request the provider rejected as invalid (a deterministic 4xx) is never retried, and the item is recorded `failed`. Only failures that may have been billed, and re-asks on a flip, draw on the pool. Every item still gets at most 3 calls. Accepted consequence of D-C36: when Pro's 25 Claude questions are spread over 3 sites, a site can have a Claude pool of 0. Its possibly-billed Claude failures then stay `no-answer`, while unbilled ones can still be retried. — *Reason: an unbilled retry costs nothing and must not shrink the pool for real re-asks, and repeating a rejected request only repeats the rejection.*
- **D-C53** The short lock timeout for HTTP callers applies to reserving only. Settling and releasing keep the long ledger wait. A settle or release that still fails leaves the money at its reserved bound, which over-counts by at most one request and is reported. A settle repeated after a P2028 rollback could in theory apply its delta twice. That delta is almost always negative (actual below bound), so the error would under-count by at most one request's slack. This is accepted and written in the code comment. — *Reason: failing toward the bound keeps every cap safe. A shorter wait on settle would turn ordinary lock queues into over-counted customer budgets, and a per-reservation marker would need a new table for an error smaller than one request.*
- **D-C54** The Gemini no-search rule is a provider wrapper that the monitoring engine factory puts outermost, in fake and real mode alike, ahead of the rate limiter and the spend guard. A `google` request with web search is refused before anything is reserved or sent. — *Reason: Google's terms are absolute, and putting the check in the one wrapper both modes share means fake-provider QA exercises the very path production uses.*
- **D-C55** When the monitoring engines are built, each engine's per-answer bound for the configured model is checked against `tiers.json`. For each tier, the sum over engines of (planned + pool answers) × (answer bound + extraction bound) must fit the weekly and monthly run budgets, within one answer of the cadence's costliest bound. A breach, or a model without a price, stops the scheduler and worker from starting and alerts the owner, while the API keeps serving. `monitoring/config.ts` is unchanged. The one-answer tolerance exists because COSTS §6 rounded the per-question cost before multiplying: the exact monthly worst case is Pro 3,720,450 and Agency 14,756,500 micro-USD against budgets of 3,720,000 and 14,750,000. Inside the tolerance, a monthly pool can end one answer early. Worst billing months are unchanged (27.6% / 28.2% / 24.0%). — *Reason: a `MONITORING_*_MODEL` override to a pricier model would silently make runs stop early or the counts disagree with the dollars. The USD budgets still bound spend, so refusing to start is the honest failure. A strict check would refuse today's defaults over cents.*
- **D-C56** Monitoring system instructions are at most 300 tokens (counted at 1 token per 3 characters), checked by a test for every question language. — *Reason: the OpenAI adapter sends the instructions twice (as `instructions` and inside the input), and both copies must fit the 1,000-token per-step overhead the bounds reserve (D-C21).*
- **D-C57** A visibility run stores its plan's question count (`VisibilityRun.plannedQuestions`, nullable) in the same compare-and-set write as `plannedAnswers`. The dashboard's "N of M" reads M from it for every run, weekly and monthly, open, failed or finished; runs written before the column keep the derived count. One additive migration in package 5 (`20261224140000_monitoring_run_planned_questions`, adds a nullable column, no backfill, reversible by dropping the column). A budget-stopped run is shown as a cost-protection pause only when the ledger refused for a bound violation. — *Reason: the plan's question count cannot be rebuilt honestly after a consent change or for a monthly run (rotation and Claude questions mix engines), and model ids written at plan time would create false model-change marks; the integration re-review proved "3 of 4" for a run that planned 6 and "5 of 5" for a monthly run that planned 10.*
- **D-C58…D-C69** (packages 6, 7 and 8: scaffold, action derivation, alert sources, unsubscribe while off, Telegram QA, names outside the app, report months and numbers, grant-scan caps and limit, `AgencyExtraSites`, draft slots) were ruled by the plan council on 2026-12-24, together with the orchestrator's ruling on grant retry after a budget stop. The rulings and their conditions are recorded in PLAN-678.md §7.

---

## 4. Code audit vs brief

| # | Finding | Plan handling | Pkg |
|---|---|---|---|
| A1 | `Plan` widening breaks ~60 files | Separate `SubscriptionTier`; grant scans keep `plan: 'Basic' | 'Complete'`. | 2a |
| A2 | `Job.scanId` required/unique | `MonitoringJob` with own lease (5 min), heartbeat (lease/3), recovery, concurrency. | 3 |
| A3 | `AiRequest.scanId`, `AiResponseRecord` FK | Own tables; `AiConsent { scanId: 'mon:<runId>' }` built in memory from `MonitoringConsent`. | 2a, 5 |
| A4 | `AiQuotaTracker` counts requests, not money | `SpendGuard` **AiProvider decorator** (`packages/ai/src/spend-guard-provider.ts`): `send()` reserves the bound from `request.caps`, settles from `response.usage`, throws `SpendLimitReachedError` (a `ProviderUnavailable` subclass) when spent. Wrapped at `run-attempt.ts` `deps.createAiProvider` (grant scans) and in the monitoring AI factory. `run-request.ts` untouched. | 2a |
| A5 | R1: `paidAccessDenial` allows `purchaseId === null` (`billing/report-access.ts:74`, `worker.ts:592`) | Grant-aware rule (D-C6). Internal free scans keep today's behaviour (noted, out of scope). | 2a |
| A6 | R2: white-label via `planSupports` (`export/pdf-routes.ts:167`) | Grant scans: `grant.whiteLabel` (Agency only). One-time Complete unchanged. | 8 |
| A7 | R3: guest purge deletes guests without a `Purchase` | `unpaidGuestWhere` also requires no `Subscription` and no open `SubscriptionCheckout`. | 2a |
| A8 | R4: old release's deletion code doesn't know new tables | FKs cascade (SetNull where the row must outlive the parent); current release deletes explicitly; billing-007-style raw-SQL tests (D-C16). | 2a |
| A9 | R11: Basic scans purged after 30 days | Grant scans keep 365 days; full retention list in section 15. | 2a |
| A10 | R12: consent per scan | `ensureConsent` gains a consent-policy argument (accepted notice list + required disclosures); monitoring passes `MONITORING_PROCESSING_NOTICE_VERSIONS`; scans keep the default policy, so neither list can claim the other. Grant scans get a stored `AiConsent` derived from `MonitoringConsent`, default providers only. | 2a |
| A11 | Telegram support bot owns `TELEGRAM_BOT_TOKEN` | `MONITORING_TELEGRAM_BOT_TOKEN`, `_BOT_USERNAME`, `_WEBHOOK_SECRET`; token redaction as `support/support-channel.ts:64-66`. | 6 |
| A12 | Pricing prerendered | Static HTML unchanged (golden test); monitoring block hydrates from `/billing/prices` (`subscriptions: null` when off). | 2a, 9 |
| A13 | nginx route parity | 2a registers all cabinet paths; 9 adds `/ai-visibility-monitoring` and `/visibility-snapshot` (client-rendered, not prerendered). | 2a, 9 |
| A14 | R9: `readCreemConfig` all-or-nothing | `readCreemSubscriptionConfig` with optional `MONITORING_CREEM_PRODUCT_*` names outside `CREEM_ENV_VARS`. | 2b |
| A15 | DEPLOY-019 wiring | Workflows untouched; new vars travel in `PRODUCTION_ENV_FILE` (owner). `CREEM_API_BASE_URL` already exists and is reused by the QA fake server. | 2b |
| A16 | Manual resend gets a new event id | D-C3: webhook = trigger + fetched snapshot; payments unique on `(provider, providerTransactionId)`. | 2b |
| A17 | R8: subscription `checkout.completed` would run `createPaidScan` | Route by `metadata.fluxradarSubscriptionRef` → `SubscriptionCheckout` before the existing path; refunds/disputes resolve via `SubscriptionPayment` before `unlinked`. | 2b |
| A18 | R7: events before deploy are burned | Owner creates products/webhooks after deploy; reconciliation rebuilds from the Creem API. | 2b |
| A19 | R10: admin stats purchase-only | Not changed in this delivery (D-C15); PR "Not finished". | – |
| A20 | R14: profile domain can change | Domain frozen while monitored; profile deletion requires removing it from monitoring first. | 2a |
| A21 | R16/R17: in-memory limiter; global `FreeCheckClaim` | Own snapshot claims (per domain, per account), DB daily caps, account/IP limiter. | 9 |
| A22 | Rules live in `packages/rules` | Health = `crawl({ maxPages: 11, seedUrls })` + page-level rule subset (pattern `orchestrator/free-check.ts:14`). | 6 |
| A23 | `EmailNotification` outbox exists, no retry sweep for these kinds | Package 6 adds the retry sweep (claim by status + `nextAttemptAt` with lease). | 6 |
| A24 | Gemini searched in one-time discovery | Package 0, commit `1a9d7b40` (owner queue 1). | 0 |
| A25 | Crawl egress allowance | Health ≤ 11 pages/site/week through the existing egress accounting. | 6 |
| A26 | Account deletion runs in `auth/routes.ts:418` | Deletion guard cancels the subscription at Creem before `deleteAccountData`. | 2b |

---

## 5. Facts vs brief

| # | Fact (FACTS.md) | Decision |
|---|---|---|
| F1 | Sonar Chat Completions retired (C.5) | Agent API adapter, Fast Search ($0.001/invocation), context `max_tokens` 4,000; invocations per request not documented as cappable → 2 reserved, 3 model steps budgeted. One-time scan migration → owner queue. |
| F2 | Creem plan changes apply immediately; default downgrade refunds (A.5) | Downgrade stored and sent with `proration-none` 24 h before period end; plan changes locked from `pendingChangeSentAt` to period end. Upgrades `proration-charge-immediately`, clearing any pending downgrade. |
| F3 | Discounts can't be bound to a customer; unit ambiguous (A.11) | Scan credit not built (D-C11). |
| F4 | Refund API full-only (A.12) | 14-day monthly refund automated (all transactions of the period, incl. upgrade proration); annual pro-rata → owner task. |
| F5 | Buyer may be charged in local currency (A.10) | Pricing note: "Prices are set in USD. Your bank or the payment page may show the amount in your currency. ≈ ₴/zł at the NBU/NBP rate of <date>." |
| F6 | Gemini 3.8 Flash doubles on 2027-01-01 (C.4) | One price row per model at the 2027 price. |
| F7 | Vertex = Gemini API terms (B.2) | No owner proposal. |
| F8 | `created_at` epoch ms; `expired` up to a day late; `paid` has `customer` null (A.1–A.3) | D-C3 fetch-and-apply; access end from `current_period_end_date`; customer from `object.customer`. |
| F9 | Citations must be displayed (C.2, C.3) | Answers shown in the app always with clickable citations (test); PDF lists cited URLs. |
| F10 | Perplexity output displayable "within the Customer Applications" (D) | Raw Perplexity text only inside the app; notifications and PDFs carry aggregates and links (D-C13). |
| F11 | Batch (C) | Synchronous v1 (D-C1); `COSTS.md` does not rely on batch. |
| F12 | OpenAI search content billed at model rates; reasoning default `medium` (C.2) | `reasoning.effort: 'low'`, `max_output_tokens: 2000`; two model steps budgeted. |
| F13 | Past-due retry length unknown (A.14) | Our grace = 7 days from the first `past_due`/`unpaid`. |
| F14 | Scheduled cancel resumable; portal plan changes need bundle self-service (A.6, A.8) | Resume button; owner keeps bundle self-service off and default cancel = end of period. |

---

## 6. Architecture and conflict-free parallelism

```
apps/api/src/subscriptions/     access (2a); Creem lifecycle, plan changes, refunds, reconciliation, sweeps (2b)
apps/api/src/monitoring/
  config.ts runtime-plan.ts clock.ts router.ts timers.ts access-port.ts spend-ledger.ts consent.ts   (2a)
  ai-factory.ts costs/pricing.ts costs/request-bound.ts sites/ grants/                              (2a)
  queue/ scheduler/ costs/budget.ts costs/owner-alert.ts                                            (3)
  questions/ (4)   runs/ metrics/ sources/ dashboard/ (5)   health/ alerts/ telegram/ (6)
  actions/ drafts/ (7)   monthly/ reports/ (8)   snapshot/ (9)
apps/api/config/monitoring/     tiers.json ai-prices.json (2a), niche-templates.json (4), local-directories.json (5)
apps/api/scripts/               QA harness (2a; extended by 3 and 5)
apps/web/src/monitoring/        cabinet (2a skeleton; each package owns its screen files)
```

Shared files are created once by a package that runs alone, with stubs that later packages replace:

- **2a** creates `monitoring/router.ts` mounting one router factory per area from `monitoring/<area>/routes.ts` (real `sites`; stubs for `questions`, `dashboard`, `alerts`, `telegram`, `actions`, `reports`, `snapshot`, plus the `subscriptions/routes.ts` stub for 2b). No global `requireAuth`: each area applies auth itself (Telegram webhook, unsubscribe and snapshot are public).
- **2a** creates `monitoring/timers.ts`, wired once into `apps/api/src/index.ts`, composing `subscriptions/sweeps.ts` (stub → 2b; starts whenever the Creem subscription config is present, independent of the flag) and `monitoring/scheduler/timers.ts` (stub → 3; starts only when `MONITORING_ENABLED && MONITORING_SCHEDULER_ENABLED`).
- **2a** creates every contract file with its export line in `packages/contracts/src/index.ts`: `subscription.ts`, `monitoring-sites.ts`, `monitoring-questions.ts`, `monitoring-results.ts`, `monitoring-alerts.ts`, `monitoring-actions.ts`, `monitoring-reports.ts` (stubs for later packages). Later packages edit only their own contract file.
- **2a** creates `monitoring/access-port.ts` (`AccessRefresher`, no-op default → 2b) and `monitoring/spend-ledger.ts` (`SpendLedger`, fail-closed default → 3).
- **2a** creates web `MonitoringRoutes.tsx`, all cabinet routes in `app-routes.ts`/`deploy/nginx.conf`/`workspace-paths.ts`, the nav entry (shown only when `/billing/prices` reports `monitoringEnabled`), and placeholder files mounted in their final place: `SubscriptionScreen.tsx`, `QuestionsScreen.tsx`, `SiteDashboard.tsx`, `QuestionDetailScreen.tsx`, `NotificationSettingsScreen.tsx`, `UnsubscribeScreen.tsx`, `AlertsPanel.tsx`, `ActionsPanel.tsx`, `ReportsScreen.tsx`, `AgencyExtraSites.tsx`, and API stubs `alerts-api.ts`, `actions-api.ts`, `reports-api.ts`.
- **3** creates `monitoring/queue/handlers.ts` with one handler module per job kind (`runs/visibility-job.ts`, `health/health-job.ts`, `alerts/digest-job.ts`, `monthly/monthly-scan-job.ts`) as stubs exporting `scheduled = false`; the scheduler only creates kinds whose module exports `scheduled = true`.
- Copy lives in per-feature `apps/web/src/monitoring/*-copy.ts` (`Record<Language, …>`, en/uk/ru); CSS in per-feature `apps/web/src/styles/monitoring-*.css`.

---

## 7. Data model (package 2a, one migration)

`apps/api/prisma/migrations/20261224120000_monitoring_subscription/migration.sql`. Header: expand-only (new tables and indexes only, no change to existing columns); rollback = previous release ignores the tables; every FK to existing tables cascades. **Rollback leftovers (stated in the header):** the old release treats grant scans as free scans (readable and retryable — R1 reopens until redeploy) and purges Basic grant scans after 30 days; subscription webhooks received while rolled back are stored `ignored` and recovered by reconciliation after redeploy.

Back-relation fields are added to `Account`, `SiteProfile`, `Scan` (no DB columns there). All new tables go into `apps/api/src/test-utils/truncated-tables.ts`. Ids `cuid()`, string status literals, `///` comments on indexes.

| Model | Fields (beyond id/createdAt/updatedAt) | Keys / indexes | onDelete |
|---|---|---|---|
| `Subscription` | accountId, provider, providerSubscriptionId, providerCustomerId, customerEmailHash, tier, billingPeriod ('month'/'year'), status ('incomplete','active','past_due','scheduled_cancel','canceled','paused'), currentPeriodStart, currentPeriodEnd, cancelAtPeriodEnd, canceledAt?, pastDueSince?, pendingTier?, pendingKeepJson?, pendingChangeAt?, pendingChangeSentAt?, extraSiteUnits=0, pendingExtraSiteUnits?, addonProviderSubscriptionId?, addonStatus?, siteLimit, questionLimit, snapshotUpdatedAt? (Creem `updated_at` last applied), liveMode, firstPaidAt?, accountActiveKey? | `providerSubscriptionId @unique`; `addonProviderSubscriptionId @unique`; `accountActiveKey @unique` (= accountId while non-terminal → one live subscription per account); `@@index([status, currentPeriodEnd])`; `@@index([pendingChangeAt])`; `@@index([providerCustomerId])` | Account Cascade |
| `SubscriptionCheckout` | reference, accountId, tier, billingPeriod, kind ('base','extra-sites'), units=1, productId, liveMode, status ('created','completed','rejected','expired'), statusReason?, clientKey?, requestHash?, checkoutUrl?, providerSessionId?, consentProvidersJson, consentNoticeVersion, renewalTermsVersion, expressStartConsentAt, subscriptionId?, expiresAt | `reference @unique`; `@@unique([accountId, clientKey])`; `@@index([accountId, status])` | Account Cascade; Subscription SetNull |
| `SubscriptionPayment` | subscriptionId, provider, providerTransactionId, providerOrderId?, kind ('initial','renewal','proration','addon'), amountCents, currency, fxCurrency?, fxAmountPaid?, periodStart, periodEnd, paidAt, refundedCents=0 | `@@unique([provider, providerTransactionId])`; `@@index([subscriptionId, paidAt])`; `@@index([providerOrderId])` | Subscription Cascade |
| `SubscriptionRefundRequest` | subscriptionId, kind ('full-14-day','annual-prorata'), paymentIdsJson, amountCents, status ('requested','sent','succeeded','failed','owner-action'), providerRefundIdsJson?, resolvedAt? | `@@unique([subscriptionId, kind])`; `@@index([status])` | Subscription Cascade |
| `MonitoringConsent` | accountId, subscriptionId?, providersJson, noticeVersion, acceptedAt | `@@index([accountId, acceptedAt])` | Account Cascade; Subscription SetNull |
| `MonitoringSettings` | accountId, timezone ('UTC'), notificationLanguage, digestEnabled, emailAlertsEnabled, telegramAlertsEnabled, unsubscribeToken | `accountId @unique`; `unsubscribeToken @unique` | Account Cascade |
| `MonitoredSite` | accountId, subscriptionId?, siteProfileId, domain (frozen), status ('active','paused','removed'), pausedReason? ('user','downgrade','unpaid','ended','refunded'), marketLanguage, activatedAt, pausedAt?, removedAt? | `@@unique([accountId, siteProfileId])`; `@@index([accountId, status])`; `@@index([status])` | Account Cascade; SiteProfile Cascade; Subscription SetNull |
| `SiteActivation` | accountId, subscriptionId, monitoredSiteId, billingPeriodStart, serviceMonth, activatedAt | `@@index([subscriptionId, billingPeriodStart, serviceMonth])` (swap limit) | Account Cascade; Site Cascade; Subscription Cascade |
| `MonitoredQuestion` | monitoredSiteId, accountId, text, normalizedHash, language, source ('generated','template','custom'), templateKey?, status ('active','disabled','paused'), isPriority, priorityRank, disabledAt? | `@@unique([monitoredSiteId, normalizedHash])` (re-adding a disabled text re-enables that row); `@@index([accountId, status])`; `@@index([monitoredSiteId, status, priorityRank])` | Site Cascade; Account Cascade |
| `MonitoringJob` | kind, dedupKey, accountId?, monitoredSiteId?, refId?, payloadJson, status ('pending','claimed','done','failed','skipped'), statusReason?, attempts, notBefore, claimedAt?, leaseUntil?, lastError?, finishedAt? | `dedupKey @unique`; `@@index([status, notBefore, createdAt])`; `@@index([status, leaseUntil])`; `@@index([status, finishedAt])` (retention) | Account Cascade; Site Cascade |
| `VisibilityRun` | monitoredSiteId, accountId, subscriptionId?, cadence ('weekly','monthly'), periodKey (`2026-W52` / service-month key), billingPeriodStart, scheduledFor, status ('pending','running','completed','partial','budget-stopped','deferred','failed','skipped'), statusReason?, plannedAnswers, completedAnswers, extraRequestsUsed, extraRequestsCap, costMicroUsd, modelIdsJson, startedAt?, finishedAt? | `@@unique([monitoredSiteId, cadence, periodKey])`; `@@index([accountId, billingPeriodStart, cadence])`; `@@index([status, scheduledFor])` | Site Cascade; Account Cascade |
| `VisibilityAnswer` | runId, questionId, accountId, engine, provider, modelId, attempt (1, 2 = re-ask), webSearch, status ('ok','failed','refused','budget-skipped'), rawText?, answerHash, citationsJson?, citationCount, brandMentioned?, position?, positionKind?, competitorsJson?, competitorCount, sourceDomainsJson?, inputTokens, outputTokens, reasoningTokens, searchUnits, costMicroUsd, askedAt | `@@unique([runId, questionId, engine, attempt])`; `@@index([questionId, engine, askedAt])`; `@@index([accountId, askedAt])`; `@@index([askedAt])` (purge) | Run Cascade; Question Cascade; Account Cascade |
| `VisibilityResult` | runId, questionId, monitoredSiteId, engine, cadence, periodKey, mentioned?, position?, confirmation ('single','confirmed','reverted','unconfirmed','no-answer'), chosenAnswerId?, modelId | `@@unique([runId, questionId, engine])`; `@@index([monitoredSiteId, engine, periodKey])`; `@@index([questionId, engine, periodKey])` | Run Cascade; Question Cascade; Site Cascade |
| `ExtractionCache` | accountId, answerHash, extractorVersion, resultJson?, modelId, costMicroUsd | `@@unique([accountId, answerHash])`; `@@index([createdAt])` | Account Cascade |
| `MonitoringBudget` | accountId, subscriptionId, billingPeriodStart, kind ('weekly-runs','monthly-runs','grant-scans','generation'), capMicroUsd BigInt, committedMicroUsd BigInt, boundViolationAt? | `@@unique([subscriptionId, billingPeriodStart, kind])` | Account Cascade; Subscription Cascade |
| `ServiceBudgetDay` | day, kind ('all','snapshot'), capMicroUsd BigInt, committedMicroUsd BigInt, ownerAlertedAt? | `@@id([day, kind])` | — |
| `MonthlyScanGrant` | accountId, subscriptionId?, monitoredSiteId, periodKey (service month), billingPeriodStart, plan, status ('granted','scan-created','completed','void'), scanId?, budgetMicroUsd BigInt, committedMicroUsd BigInt, aiRequestLimit, whiteLabel, voidReason?, voidedAt? | `@@unique([monitoredSiteId, periodKey])`; `scanId @unique` | Account Cascade; Site Cascade; Subscription SetNull; Scan SetNull |
| `HealthRun` | monitoredSiteId, periodKey, status, pagesChecked, summaryJson, startedAt?, finishedAt? | `@@unique([monitoredSiteId, periodKey])`; `@@index([createdAt])` | Site Cascade |
| `HealthFinding` | healthRunId, monitoredSiteId, kind, ruleId?, url, severity, fingerprint, detailJson | `@@index([monitoredSiteId, fingerprint])`; `@@index([healthRunId])` | Run Cascade; Site Cascade |
| `Alert` | accountId, monitoredSiteId?, kind, dedupKey, severity, payloadJson (metrics + app links only), resolvedAt? | `dedupKey @unique`; `@@index([accountId, createdAt])`; `@@index([monitoredSiteId, kind, resolvedAt])` | Account Cascade; Site Cascade |
| `TelegramLink` | accountId, status ('pending','linked','unlinked'), linkCodeHash?, codeExpiresAt?, chatId?, telegramUsername?, linkedAt?, unlinkedAt?, unlinkedReason? | `accountId @unique`; `linkCodeHash @unique`; `@@index([chatId])` | Account Cascade |
| `TelegramNotification` | accountId, telegramLinkId, eventKey, kind, payloadJson, status, attemptCount, nextAttemptAt, leaseUntil?, sentAt?, lastError? | `eventKey @unique`; `@@index([status, nextAttemptAt])` | Account Cascade; Link Cascade |
| `ActionItem` | monitoredSiteId, accountId, kind, sourceRef, titleKey, paramsJson, status ('open','done','dismissed'), doneAt?, baselineJson? | `@@unique([monitoredSiteId, kind, sourceRef])`; `@@index([accountId, status])` | Site Cascade; Account Cascade |
| `ActionDraft` | actionItemId, accountId, kind ('faq','schema','llms-txt'), contentText, modelId, costMicroUsd | `@@index([actionItemId, createdAt])` | Item Cascade; Account Cascade |
| `VisibilitySnapshot` | accountId, domain, status, questionsJson?, resultsJson?, costMicroUsd, ipHash, expiresAt | `@@index([expiresAt])`; `@@index([domain])` | Account Cascade |
| `VisibilitySnapshotAccountClaim` | accountId (PK), claimedAt | survives the 30-day purge | Account Cascade |
| `VisibilitySnapshotClaim` | domain (PK), snapshotId?, claimedAt | global, no account FK (like `FreeCheckClaim`); serves the cached result while it exists | — |

`WebhookEvent.accountId` (existing column) is written once a subscription event resolves its account.

---

## 8. Packages

Order: **0 → 2a → {2b ‖ 3 ‖ 4} → schema checkpoint → 5 → {6 ‖ 7 ‖ 8} → 9 → QA + PR.**

| Pkg | Size | Deps | Runs with |
|---|---|---|---|
| 0 Gemini without search (done, `1a9d7b40`) | S | – | – |
| 2a Foundation: schema, config, access, sites, consent, SpendGuard, scaffolding, QA harness | M/L | 0 | alone |
| 2b Creem lifecycle | L | 2a | 3, 4 |
| 3 Queue, scheduler, budgets | M | 2a | 2b, 4 |
| 4 Question set | M | 2a | 2b, 3 |
| Schema checkpoint | – | 2b, 3, 4 | alone |
| 5 Runs, metrics, sources, dashboard | L | checkpoint | alone |
| 6 Health, alerts, digest, Telegram | M | 5 | 7, 8 |
| 7 What to fix, drafts | M | 5 | 6, 8 |
| 8 Grant scans, PDF, Agency | M | 5 | 6, 7 |
| 9 Pricing, snapshot, methodology, legal DRAFT | M | 6, 7, 8 | alone |
| QA + PR | – | 9 | alone |

**Design check (every UI package: 2a, 2b, 4, 5, 6, 7, 8, 9).** An independent reviewer checks rendered PNGs at 360 / 768 / 1440: no horizontal scroll or clipped text, touch targets ≥ 44 px, AA contrast, long brand names and long Ukrainian questions intact, clear empty states (first week without data). Verdict per section SYSTEM / INTERACTION / ACCESSIBILITY / SLOP / VISUAL = PASS or FAIL with evidence; PNGs in `docs/monitoring/evidence/<pkg>/`. Existing components and tokens only.

### Package 0 — Gemini without search in one-time scans (S, done)

Commit `1a9d7b40`: `apps/api/src/orchestrator/geo.ts`, `geo-provider.test.ts`, `geo-module-row.ts`, `geo-module-row.test.ts`. Owner queue item 1.

### Package 2a — Foundation (M/L, alone)

- **New (API):** `apps/api/prisma/migrations/20261224120000_monitoring_subscription/migration.sql`; `apps/api/config/monitoring/tiers.json`, `apps/api/config/monitoring/ai-prices.json`; `packages/contracts/src/subscription.ts`, `monitoring-sites.ts`, `monitoring-questions.ts`, `monitoring-results.ts`, `monitoring-alerts.ts`, `monitoring-actions.ts`, `monitoring-reports.ts`; `packages/ai/src/spend-guard-provider.ts`, `packages/ai/src/monitoring-consent.ts`; `apps/api/src/monitoring/config.ts`, `runtime-plan.ts`, `clock.ts`, `router.ts`, `timers.ts`, `access-port.ts`, `spend-ledger.ts`, `consent.ts`, `ai-factory.ts`; `apps/api/src/monitoring/costs/pricing.ts`, `costs/request-bound.ts`; `apps/api/src/monitoring/sites/service.ts`, `sites/limits.ts`, `sites/routes.ts`; `apps/api/src/monitoring/grants/grant-access.ts`; `apps/api/src/subscriptions/access.ts`; stubs `apps/api/src/subscriptions/routes.ts`, `apps/api/src/subscriptions/sweeps.ts`, `apps/api/src/monitoring/scheduler/timers.ts`, `apps/api/src/monitoring/{questions,dashboard,alerts,telegram,actions,reports,snapshot}/routes.ts`.
- **New (QA harness):** `apps/api/scripts/monitoring-qa-seed.ts`, `apps/api/scripts/monitoring-qa-clock.ts` (base: `--now`), `apps/api/scripts/fake-creem-server.ts`, `apps/api/scripts/send-creem-event.ts`, `apps/api/scripts/monitoring-fixture-site.ts`, `apps/api/scripts/monitoring-capture-fixtures.ts`; `apps/api/src/test-utils/fake-creem-subscriptions.ts`.
- **Modified (API):** `apps/api/prisma/schema.prisma`, `packages/contracts/src/index.ts`, `packages/ai/src/consent.ts`, `packages/ai/src/index.ts`, `apps/api/src/billing/report-access.ts`, `apps/api/src/orchestrator/worker.ts`, `apps/api/src/orchestrator/run-attempt.ts` (wrap `deps.createAiProvider` with SpendGuard for grant scans; monitoring AI factory for grant-scan GEO), `apps/api/src/billing-http/creem-routes.ts` (`subscriptions` block + `monitoringEnabled` nav signal), `apps/api/src/data-retention.ts`, `apps/api/src/profiles/profile-deletion.ts`, `apps/api/src/profiles/routes.ts`, `apps/api/src/index.ts`, `apps/api/src/integrations/diagnostics.ts`, `apps/api/src/test-utils/truncated-tables.ts`, `.env.example`.
- **Tests (API):** `apps/api/src/monitoring/config.test.ts` (loader paths, zod limits incl. micro-USD maxima, `fake` refused in production, defaults; pins `tiers.json` budgets to COSTS §7 — weekly-run 1,080,000 / 2,150,000 / 4,290,000 micro-USD, monthly-run 0 / 3,720,000 / 14,750,000, grant 1,200,000 / 1,300,000 / 1,300,000, generation 70,000, weekly pool 20% and monthly pool 10% per engine — and asserts each tier's worst billing month ≤ 30% of annual/12), `runtime-plan.test.ts`, `monitoring-disabled.integration.test.ts`; `costs/pricing.test.ts` (pinned dates), `costs/request-bound.test.ts` (bounds include 1,000 tokens per model step; ChatGPT $0.0131, Perplexity $0.0094, Gemini $0.0113, Claude $0.0620, extraction $0.00065 from `ai-prices.json`); `sites/sites-ownership.db.test.ts`, `sites/limits.db.test.ts` (swap limit, pause surplus, paused sites' questions not counted); `grants/grant-access.test.ts`; `apps/api/src/subscriptions/access.test.ts` (clock table incl. grace edges); `packages/ai/src/spend-guard-provider.test.ts` (release only on pre-billing errors, settle at bound on timeout/abort/5xx, bound-violation blocks), `packages/ai/src/monitoring-consent.test.ts`, `packages/ai/src/consent.test.ts` (policy argument; lists cannot cross); `apps/api/src/billing/report-access-grant.db.test.ts`; `apps/api/src/billing/billing-009-monitoring-rollback.test.ts` (raw SQL: old-release deletion of account/profile/scan/purchase with new rows present); modified `apps/api/src/guest-retention.test.ts`, `apps/api/src/data-retention.test.ts`.
- **New (web):** `apps/web/src/monitoring/MonitoringRoutes.tsx`, `MonitoredSitesScreen.tsx`, `monitoring-api.ts`, `sites-copy.ts`, placeholders `SubscriptionScreen.tsx`, `QuestionsScreen.tsx`, `SiteDashboard.tsx`, `QuestionDetailScreen.tsx`, `NotificationSettingsScreen.tsx`, `UnsubscribeScreen.tsx`, `AlertsPanel.tsx`, `ActionsPanel.tsx`, `ReportsScreen.tsx`, `AgencyExtraSites.tsx`, stubs `alerts-api.ts`, `actions-api.ts`, `reports-api.ts` (all in `apps/web/src/monitoring/`); `apps/web/src/styles/monitoring-base.css`.
- **Modified (web):** `apps/web/src/app-routes.ts`, `apps/web/src/App.tsx`, `apps/web/src/workspace-paths.ts`, `apps/web/src/WorkspaceChrome.tsx`, `apps/web/src/nginx-spa-routes.test.ts`, `deploy/nginx.conf`.
- **Tests (web):** `apps/web/src/monitoring/MonitoredSitesScreen.test.tsx`, `apps/web/src/monitoring/monitoring-nav.test.tsx` (nav hidden when `monitoringEnabled` is false), `apps/web/src/monitoring-prerender-golden.test.ts` (prerendered `/` and `/pricing` byte-identical to `main` with the flag off).
- **Acceptance:** migration additive and rollback-tested; config loader pinned; `monitoringRuntimePlan(env)` with no new env = everything off; app boots, monitoring and subscription routes 404, `/billing/prices.subscriptions = null`, no timers; access, sites, consent policy, SpendGuard and grant-access rules unit-tested with an injected clock; seed script refuses a non-local `DATABASE_URL`; design check on the sites screen.

### Package 2b — Creem subscription lifecycle (L, parallel with 3 and 4)

- **New:** `apps/api/src/subscriptions/creem-subscription-config.ts`, `creem-subscription-client.ts` (required `FetchLike`), `subscription-events.ts`, `subscription-sync.ts` (fetch snapshot, apply ordered by `updated_at`), `subscription-webhook.ts`, `checkout.ts`, `plan-change.ts`, `downgrade-sweep.ts`, `renewal-sweep.ts`, `access-refresh.ts`, `cancel.ts`, `refunds.ts`, `addon.ts`, `reconciliation.ts`, `account-deletion-guard.ts`, `renewal-reminder.ts`, `portal.ts`, replace stubs `routes.ts`, `sweeps.ts` (all in `apps/api/src/subscriptions/`); `apps/api/src/email/subscription-renewal-reminder-email.ts`; web `apps/web/src/monitoring/SubscriptionScreen.tsx` (replace placeholder), `DowngradeKeepDialog.tsx`, `subscription-api.ts`, `subscription-copy.ts`, `apps/web/src/styles/monitoring-subscription.css`; `e2e/monitoring-subscription.spec.ts`.
- **Modified:** `apps/api/src/billing/creem/events.ts`, `webhook-handler.ts`, `refund-events.ts`, `test-payloads.ts`; `apps/api/src/auth/routes.ts` (deletion guard before the deletion transaction); `apps/api/src/test-utils/fake-creem-subscriptions.ts`; only if a column is missing: one additive migration `apps/api/prisma/migrations/20261224130000_monitoring_subscription_billing/migration.sql` + `apps/api/prisma/schema.prisma`.
- **Tests:** `apps/api/src/subscriptions/subscription-lifecycle.db.test.ts`, `subscription-ordering.db.test.ts` (resend an old `past_due` after `paid` → no change), `subscription-replay.db.test.ts`, `checkout.db.test.ts`, `plan-change.db.test.ts` (upgrade on day 30 of 31 → no new grant scan or monthly run until the next service month; weekly answers switch at once), `refunds.db.test.ts`, `addon.db.test.ts` (units added on the last day → no grant scan until the next service month), `reconciliation.db.test.ts`, `renewal-sweep.db.test.ts`, `account-deletion-guard.db.test.ts` (incl. `WebhookEvent.accountId` rows removed with the account), `renewal-reminder.db.test.ts`, `portal.test.ts`, `creem-subscription-client.test.ts`, `creem-subscription-config.test.ts`; web `apps/web/src/monitoring/SubscriptionScreen.test.tsx`.
- **Acceptance:** section 14 rules, each with a test; portal link (card, invoices) opens a fresh Creem billing link for the account's own customer id only (test); design check on the subscription screen and dialogs; e2e subscribe → change tier → cancel → resume on the API stub.

### Package 3 — Queue, scheduler, budgets (M, parallel with 2b and 4)

- **New:** `apps/api/src/monitoring/queue/job-store.ts`, `queue/worker-loop.ts`, `queue/handlers.ts`, `queue/provider-limiter.ts` (RPM from `tiers.json`); `apps/api/src/monitoring/scheduler/periods.ts`, `scheduler/billing-periods.ts`, `scheduler/scheduler.ts`, replace stub `scheduler/timers.ts`; `apps/api/src/monitoring/costs/budget.ts` (DB `SpendLedger`), `costs/owner-alert.ts`; handler stubs `apps/api/src/monitoring/runs/visibility-job.ts`, `apps/api/src/monitoring/health/health-job.ts`, `apps/api/src/monitoring/alerts/digest-job.ts`, `apps/api/src/monitoring/monthly/monthly-scan-job.ts`.
- **Modified:** `apps/api/scripts/monitoring-qa-clock.ts` (`--weeks`: tick + drain with injected clock).
- **Tests:** `apps/api/src/monitoring/queue/job-store.db.test.ts` (lease recovery; never releases spend as 0), `queue/provider-limiter.test.ts`; `scheduler/periods.test.ts` (2026-W53 → 2027-W01, 2027-01-01, February monthly slot, fixed site ids for offsets), `scheduler/billing-periods.test.ts` (service months of an annual period, leap year), `scheduler/scheduler.db.test.ts` (week idempotency, catch-up = last missed only, slot not yet reached, ≤ ceil(days/7) weekly runs per period incl. baseline, grace defers monthly runs and grants, grace weekly runs draw only from the last paid period's budget and stop `budget-stopped` when it is spent, no budget row for an unpaid period, upgrade mid-month creates no new monthly run or grant until the next service month, paused/unpaid skipped); `costs/budget.db.test.ts` (`Promise.all` concurrent reservations against Postgres never exceed a cap, per-kind sub-budgets, service cap → defer to next day same period, snapshot sub-cap stops first, bound-violation blocks and alerts once, USD budget stops a run before its count pool is used when actual costs exceed bounds, per-engine pool exhaustion → `unconfirmed`).
- **Acceptance:** sections 10–11; no `Date.now` in these modules; monitoring jobs never block scan jobs.

### Package 4 — Question set (M, parallel with 2b and 3)

- **New:** `apps/api/config/monitoring/niche-templates.json`; `apps/api/src/monitoring/questions/generate.ts`, `questions/language.ts`, `questions/templates.ts`, `questions/normalize.ts`, `questions/service.ts`, replace stub `questions/routes.ts`; web `apps/web/src/monitoring/QuestionsScreen.tsx` (replace placeholder), `QuestionEditor.tsx`, `questions-api.ts`, `questions-copy.ts`, `apps/web/src/styles/monitoring-questions.css`.
- **Modified:** `packages/contracts/src/monitoring-questions.ts` (fill stub).
- **Tests:** `apps/api/src/monitoring/questions/generate.test.ts`, `language.test.ts`, `templates.test.ts`, `normalize.test.ts`, `service.db.test.ts` (limits; priority caps; re-adding a disabled text re-enables the old row and its history), `questions-ownership.db.test.ts`; web `apps/web/src/monitoring/QuestionsScreen.test.tsx`.
- **Acceptance:** generation in market language (uk/en default; ru only if chosen; pl only for `.pl` domains), ≤ 2 generations per site per service month + account/IP rate limit, spend through the `SpendLedger` interface (fail-closed until 3 lands); edit = new question; templates for 6 niches; zod on inputs; design check with long Ukrainian questions at 360 px.

### Schema checkpoint (after 2b ‖ 3 ‖ 4)

Integrated branch: `prisma migrate diff` from migrations to schema is empty; only 2a's (and possibly 2b's) migrations exist; truncate coverage, billing-007, billing-009 and deploy guards green. Any further schema need becomes a serialized additive migration before package 5.

### Integration of 2b, 3 and 4 (after their merge, before package 5)

API and test-utils only (web items are in package 2c). One developer step on the working branch, then verify and review. Items handed over by the package reviews:
- Wire the DB spend ledger (package 3) into question generation (package 4); generation scopes carry `monitoredSiteId` as `MonitoringSpendScope`, so a site above the month's frozen limit gets its one-time allowance (D-C22).
- The ledger takes a row-less generation scope's period from `subscription.currentPeriodStart`, never from the caller, and takes `accountId` from the subscription row (refuse a mismatch).
- Downgrade and refund paths (2b) run in one transaction under the account lock: write the new limits, pause surplus sites, then `fitAccountQuestionsToLimits` (package 4); DB test for that sequence.
- Wire the provider rate limiter (package 3) into the monitoring AI factory.
- Pass the shared request rate limiter from monitoring/router.ts into the subscriptions router (2b review S7).
- monitoring/timers.ts no longer starts the subscription sweeps; index.ts does (2b fix round 1) — remove the redundant call.
- Bind supertest apps to 127.0.0.1 in `test-utils/monitoring-app.ts`, so stub servers of other local processes on the same port number cannot answer test requests.
- A generated answer for a site removed during the call returns `site-changed`, not 404 (package 4 QA reproduced it: questions/service.ts:374 → store.ts:85 throws not-found for a removed site; the billed answer is dropped).
- Deletion tombstones (2b final money review, proof P11): `writeDeletionTombstones` (deletion-tombstones.ts:40-52) writes reference tombstones only for checkouts that are not `completed`; a completed checkout was linked, and the subscriptions the account still holds get their own `account-deleted` requests. Otherwise a late event about an earlier, already-used add-on (its provider id overwritten by a later add-on) is refunded in full. DB test from P11.
- `scripts/fake-creem-server.ts:111-113` returns an http checkout URL that the client refuses (creem-subscription-client.ts:506); keep https in the fake (or allow loopback http outside production in the client) so local checkout works end to end (2b QA).
- Add-on view after past-due units are dropped: clear `pendingExtraSiteUnits` and pause the extra sites with reason `unpaid`, not `downgrade` (2b QA).
- Pass the `generation` dependency in monitoring/router.ts:44 (today generate always falls back to templates), with the DB ledger and the provider rate limiter; live QA of generation through the real API.

### Package 2c — Subscription UI fixes (M, web only, parallel with the integration step)

From the 2b design check (evidence/2b/design). Owned: apps/web/src/monitoring/Subscription*, DowngradeKeepDialog, MonitoringRoutes, monitoring-api.ts, MonitoredSitesScreen.tsx (subscription link only), subscription-copy.ts, apps/web/src/AccountScreen.tsx, AccountDeletion, account-copy.ts, styles/monitoring-subscription.css. Server change only if a field is missing (none expected; extra-sites checkout kind exists).
- HIGH: canceled, paused or no-access subscription shows the plan picker under the notice (resubscribe); a persistent "Subscription" link in the monitoring shell for every state.
- MEDIUM: errors as an inline `role="alert"` next to the failed control (QuestionError pattern), never the green timed toast; focus after every action (confirm groups, success, failure, Retry); keep dialog returns focus to its trigger; scheduled downgrade shows the period end (D-C32); upgrade needs a confirm step with the target price and "you pay the difference now", prices in the plan options; extra sites: a real first-purchase checkout (kind `extra-sites`) or the panel hidden when there is no add-on, `ADDON_MISSING` mapped in copy.
- LOW: approximate UAH/PLN next to USD (from `/billing/prices`, labelled approximate, charged in USD); keep-dialog rows overlap; deletion refusal links to the subscription screen and returns focus; chosen plan `aria-pressed`; panel headings and a `main` landmark; uk "р.." double period, "1 сайтів" plural, double space before USD; duplicate portal button in past_due; 429 load-failure text; intro per state; plan card button alignment; focus on arrival.
- Direct loads of /monitoring/* (email links): a failed `/billing/prices` read must not bounce a signed-in subscriber to /profiles (MonitoringRoutes.tsx:43-47 with monitoring-api.ts:60-62 caching `false`). Treat a failed read as unknown: show a retry state, never cache the failure; redirect only on an explicit `monitoringEnabled: false`. A signed-out direct load goes to sign-in and returns to the URL after it (package 4 design recheck).
- Server follow-up from the 2c money review (API, done after 2c and the integration step are merged, before package 5): a unit change on an add-on in `scheduled_cancel` (or with a pending decrease to 0) is refused with its own code, or a raise resumes the add-on first — today a raise is charged for sites that still end, and a set-back to the current number is silently lost (addon.ts:60-64, downgrade-sweep.ts:208-211). The web hides the control in that state (2c). Also return `addonCurrentPeriodEnd` in the subscription view (subscription-view.ts) so the web can say "Extra sites end on <date>" and date a decrease; the web then uses it instead of "at the end of the extra-sites billing period" (also in the move-down-from-Agency confirm, which today says nothing changes until the plan date). Refuse an add-on increase between a sent decrease and the add-on period end, or compute it from the units Creem holds (addon-sync.ts:203 `holdsDecrease`, addon.ts), so the confirm amount equals the charge. Decide whether a past_due cancel goes to Creem as `mode: immediate` (cancel.ts:44) so an overdue invoice is not collected after the customer cancelled; until then the web promises nothing about payment attempts. From the merged live QA (LOW): the add-on decrease is sent only `downgradeLeadHours` (24 h) before the add-on period end, while the base uses max(lead, 72 h) — apply the same 72 h floor in downgrade-sweep.ts:206-212 so one missed sweep day cannot renew the add-on at the larger count; align the MONITORING_DOWNGRADE_LEAD_HOURS default and PLAN §9 (creem-subscription-config.ts:48, monitoring/config.ts:364) with D-C32. Web leftover from the 2c final money review (LOW): drop "Nothing was charged." from `offersFailed` (subscription-copy-en/uk/ru), since it can show while a just-made payment is still unconfirmed.
Checks: verify, design recheck against evidence/2b/design, live QA of the purchase, upgrade, downgrade, cancel/resume and resubscribe flows on the fake Creem.

### Package 5 — Runs, metrics, sources, dashboard (L)

From package 4 design (LOW, carried here): row note after Add may be far below the focused add field (scroll to it or link); window title "Questions" repeats the h2; "Back to sites" focuses #monitoring-intro — give the sites screen a tabIndex=-1 heading; disabled shared-button contrast. Pre-existing, outside the task: malformed JSON bodies give a generic 500 instead of 400 (http/error-handler.ts:93) — OWNER-QUEUE note only.

From the integration review (LOW, carried here): the ledger's settle/release retry is safe only because Prisma P2028 means the transaction rolled back — pin it to P2028 in a comment, or add a per-reservation settled marker so a settle can never apply twice; HTTP callers of reserve can hold a pool connection up to ~35 s behind a long account lock — give HTTP reserves a shorter wait (`SET LOCAL lock_timeout`) before handlers run at volume. Handlers never call the ledger inside a transaction that holds the account lock.

Accepted residual from package 2d (money review): the add-on decrease sweep claims the row before its single Creem `updateUnits` call, but a customer change landing during that one HTTP call can still race it; `alertIfDecreaseRaced` alerts the owner, who reconciles inside the 72 h window. A "sending" marker would close it but needs a schema column. Also accepted: an overdue add-on with no dated payment on record (no payment row and no `last_transaction` from Creem) is cancelled with `scheduled`, never `immediate`, so paid days are never cut on missing data; if Creem keeps retrying after a scheduled cancel it could still collect that one invoice (OWNER-QUEUE 20 checks the retry behaviour). The view's `addonLapsed` reads our rows only; a renewal collected but not yet applied can make the screen say "end now" while the removal schedules the cancel — the customer keeps more than the text says.

Flaky test seen three times under load (2c, 2d verify runs): `apps/web/src/monitoring/QuestionsScreen.focus.test.tsx` ("focuses the outcome text after a generation", "moves focus to the next row…", "puts focus on the turn-off button…") fails only when the machine is busy and passes alone; package 5 makes its focus waits deterministic (await the focus change instead of a timer) before CI starts tripping on it.

Package 5 accepted residuals (review and verify of 5a, 5c, 5d): the dashboard calls a site `ready` once its history since the first finished week spans four ISO weeks, even if weeks inside the window are gaps (the gaps are shown as gaps and listed in `missingWeeks`); the dashboard read limit stays at 600 per account and 1,200 per IP per 10 minutes (D-C46), about one heavy read a second at the limit; the account filters in the question-detail query and in `findOwnQuestion` are defence in depth behind the site ownership check, so no test fails when one alone is removed; the guard that real mode never loads fake fixtures is tested only in the DB suite; `scheduler-budgets.db.test.ts` failed twice once under a full-suite load and passed alone and in three monitoring runs.

More package 5 residuals: the fake model-switch reports a dated alias of the default OpenAI model, not of an overridden one (5a re-review N1); if the ledger settle itself fails for an above-bound answer, the answer reads ok at its reservation and only the guard's settle-failed event records it (N2); the real-providers-refused warning repeats per engine build (N3); the paid capture script is outside `apps/api` typecheck because tsconfig includes only `src` (checked by hand); a failed monthly run shows "N of M" from its rows, since rotation and Claude questions cannot be told apart from the plan count; weeks a site was paused show as missing weeks after it resumes; the dashboard disclosure chevron is small (13 px) beside a 44 px row; `SubscriptionScreen.focus.test.tsx` ("clears the alert when the next change starts") failed once under load and passed on rerun.

Package 5c final residuals (third re-review, LOW): an empty `osid=` or `lid=` (or `ss=ypid.` with no id) still counts as a Bing listing; older Bing forms (`/local/details.aspx`, `/maps/default.aspx`), regional hosts such as cn.bing.com and upper-case variants read as not found; a few rare Google hosts (news.google.<cc>, goo.gl, share.google, g.co, trailing-dot hosts) can still be suggested as extra directories when two answers cite them; `dashboard/service.db.test.ts` is 853 lines (a test file, split at integration).

Package 5 integration residual: no test pins the extraction cache's "delete only the version I read" guard (a version-ignoring delete passes `extraction.db.test.ts`); the code reads correct. Between that delete and the re-insert the key briefly has no row, so a concurrent reader can miss the cache and pay one extraction again, and a crash there loses the cached row (it is rebuilt on the next read).

Package 5b accepted residuals (third re-review, all within the planned + extraCap money bound): a pause of a question or site takes effect from the next run — a run that keeps its lease still finishes its fixed plan, and only a resumed run closes paused items to retries and re-asks; on a resume after a pause, the next-ranked rotation or Claude question can join the rebuilt plan and take a first slot, leaving the last planned item without an answer (needs a pause and a lost lease in one run); a provider rejection that races a lost lease writes no row, so the resume sends the same unbilled request once more; the QA clock period check looks at every active subscription in the local database; under a lease race the 3-calls-per-item limit holds per worker, spend stays bounded by the counters and the ledger. — *Reason: none of these can raise spend; storing the plan items would close the second one and needs a schema column, which package 5 does not add.* Also from 5b live QA (LOW, cosmetic): a job that finished after a service-cap deferral keeps `statusReason` `service-cap` with status `done`. (fixed in the package 5 integration fix.)

Package 5 integration residuals (re-reviews of the integration fix, all NON-BLOCKING): after a resume that rebuilt a different plan (a question paused and another added between the defer and the resume), "N of M" counts the questions the run really carried, so a stored question that was never asked can read as part of a full "3 of 3"; a monthly budget stop leaves the top notice once the next weekly run is scheduled (the runs table keeps it); competitor names are matched on the ICANN suffix list, so a competitor hosted on a builder subdomain (wixsite, github.io, business.site, tilda.ws) is not recognised by name; a run skipped or failed before its plan was written shows "0 of 0" in the runs table; a provider rejection racing a lease loss and the other 5b residuals stand. CI showed `document is not defined` from the monitoring focus timer after the frontend tests ended; fixed in the integration fix (the timer is cancelled when the monitoring screens unmount).

Carried from the package 5 design spot check (fix rounds used up): MEDIUM — the "Paused early (cost protection)" status chip is clipped in the Recent checks card at 360 px (en, uk, ru; up to 84 px past the edge; the full wording is in the notice and the latest-check line). Fix in the next package that edits the monitoring web styles: let `.status-chip` wrap in the card layout (`white-space: normal; max-width: 100%; overflow-wrap: anywhere`) in `apps/web/src/styles/monitoring-dashboard.css`. LOW — at 360 px "Where to appear" is about five screens down (a 44 px jump link sits in the first screen); the 1440 headline card leaves an empty column.

From package 3 QA: weekly-run budgets are per account (all tracked questions), runs are per site; each site run reserves only its own share (its questions × engines × per-answer bound), so the sum of a week's site runs fits the account bound. Package 3 handlers are still stubs (`scheduled = false`); package 5 turns them on, and its QA must exercise the daily service cap and `budget-stopped` with real (fake-provider) spend.

Carried from 2a design (D-C26), must pass the package 5 design check: return focus after the error dialog closes (last acted row, else the list heading, else the intro) and after a successful retry; show the paused state, not "Monitored", when access is read-only or none; give row buttons an accessible name that includes the domain; keep the touch nav underline next to the text; stable chip placement from 480 px; error treatment for the load-failure state.

- **New:** `packages/ai/src/perplexity-agent-provider.ts` (+ `.test.ts`); `apps/api/config/monitoring/local-directories.json`; `apps/api/src/monitoring/runs/engines.ts`, `runs/engine-requests.ts`, replace stub `runs/visibility-job.ts`, `runs/answer-parse.ts`, `runs/extraction.ts`, `runs/settle.ts` (pure), `runs/fake-engines.ts` (scripted and seeded modes), `runs/fixtures/` (section 16); `apps/api/src/monitoring/metrics/visibility-metrics.ts`, `metrics/share-of-voice.ts`, `metrics/trend.ts`, `metrics/model-changes.ts`; `apps/api/src/monitoring/sources/sources.ts`, `sources/local-directories.ts`; `apps/api/src/monitoring/dashboard/service.ts`, replace stub `dashboard/routes.ts`; web `apps/web/src/monitoring/SiteDashboard.tsx`, `QuestionDetailScreen.tsx` (replace placeholders), `VisibilityTrendChart.tsx`, `CompetitorsPanel.tsx`, `SourcesPanel.tsx`, `LocalDirectoriesPanel.tsx`, `UsagePanel.tsx`, `dashboard-api.ts`, `dashboard-copy.ts`, `apps/web/src/styles/monitoring-dashboard.css`; `e2e/monitoring-journey.spec.ts`.
- **Modified:** `packages/ai/src/index.ts`, `packages/contracts/src/monitoring-results.ts`, `apps/api/src/monitoring/ai-factory.ts` (register engines), `apps/api/scripts/monitoring-qa-clock.ts` (backfill 6–8 ISO weeks of runs), `apps/api/scripts/monitoring-qa-seed.ts` (questions and run data).
- **Tests:** `apps/api/src/monitoring/runs/engine-requests.test.ts` (Gemini never `webSearch`; per-engine caps), `answer-parse.test.ts`, `extraction.test.ts` (invalid JSON → deterministic fallback), `settle.test.ts` (table test), `visibility-job.db.test.ts`; `metrics/visibility-metrics.test.ts` (rolling window across W53, monthly single point, exclusions), `metrics/trend.test.ts`, `metrics/model-changes.test.ts`; `sources/sources.test.ts`, `sources/local-directories.test.ts`; `dashboard/dashboard-ownership.db.test.ts`; web `SiteDashboard.test.tsx`, `QuestionDetailScreen.test.tsx` (citations rendered as links).
- **Acceptance:** sections 12–13 on fake engines; every number with engine and period; empty first-week state; model-change marks; Gemini label; usage/limits panel; e2e on the API stub (payloads typed against `packages/contracts`): subscribe → add site → questions → dashboard with data → change tier → cancel; design check.

### Package 6 — Health, alerts, digest, Telegram (M, parallel with 7 and 8)

Build order inside the package: health → email alerts → digest → Telegram (cut order).

- **New:** replace stub `apps/api/src/monitoring/health/health-job.ts`; `health/checks.ts` (probes injected: TLS, HTTP timing, robots), `health/key-pages.ts`, `health/diff.ts`; `apps/api/src/monitoring/alerts/alerts.ts`, `alerts/delivery.ts` (incl. `EmailNotification` retry sweep: claim by status + `nextAttemptAt` with lease), replace stub `alerts/digest-job.ts`, `alerts/digest-content.ts`, replace stub `alerts/routes.ts` (alerts list, settings, RFC 8058 one-click unsubscribe as POST with a urlencoded parser on that route only); `apps/api/src/monitoring/telegram/telegram-config.ts`, `telegram/telegram-client.ts`, `telegram/link.ts`, `telegram/messages.ts`, replace stub `telegram/routes.ts`; `apps/api/src/email/monitoring-alert-email.ts`, `apps/api/src/email/monitoring-digest-email.ts`; web `apps/web/src/monitoring/NotificationSettingsScreen.tsx`, `UnsubscribeScreen.tsx`, `AlertsPanel.tsx` (replace placeholders), fill `alerts-api.ts`, `alerts-copy.ts`, `apps/web/src/styles/monitoring-alerts.css`.
- **Modified:** `apps/api/src/email/mailer.ts` (custom headers on Resend and Mock mailers), `packages/contracts/src/monitoring-alerts.ts`.
- **Tests:** `apps/api/src/monitoring/health/checks.test.ts`, `diff.test.ts`, `health-job.db.test.ts`; `alerts/alerts.db.test.ts` (one alert per episode, reopen = new episode), `alerts/delivery.db.test.ts` (retry sweep), `alerts/digest.db.test.ts` (once per ISO week per account, across DST in the account timezone, unsubscribe honoured), `alerts/unsubscribe.test.ts` (RFC 8058 POST), `alerts/alerts-ownership.db.test.ts`; `telegram/link.db.test.ts` (≥ 128-bit code, 15-min expiry, single use, `/start` rate limit per chat, 403 from Telegram → unlinked), `telegram/telegram-client.test.ts` (token never logged); `apps/api/src/email/mailer.test.ts` (modified), `apps/api/src/email/monitoring-digest-email.test.ts`; web `NotificationSettingsScreen.test.tsx`.
- **Acceptance:** weekly health (home + ≤ 10 key pages; robots blocking AI crawlers, certificate < 14 days, unavailable, TTFB > 50% above the 4-week median, structured data gone, fixed finding back); alerts by email and Telegram in the account language carrying metrics + app links only; digest with changes, best/worst questions, 3 actions; Telegram "not measured" in QA unless a test bot is configured; design check.

### Package 7 — What to fix and drafts (M, parallel with 6 and 8)

- **New:** `apps/api/src/monitoring/actions/derive.ts`, `actions/service.ts`, `actions/impact.ts`, replace stub `actions/routes.ts`; `apps/api/src/monitoring/drafts/generate.ts`, `drafts/prompts.ts`, `drafts/validate.ts`; web `apps/web/src/monitoring/ActionsPanel.tsx` (replace placeholder), `DraftDialog.tsx`, fill `actions-api.ts`, `actions-copy.ts`, `apps/web/src/styles/monitoring-actions.css`.
- **Modified:** `packages/contracts/src/monitoring-actions.ts`.
- **Tests:** `apps/api/src/monitoring/actions/derive.test.ts`, `impact.test.ts`, `actions-ownership.db.test.ts`; `drafts/generate.test.ts`, `drafts/validate.test.ts`; web `ActionsPanel.test.tsx`.
- **Acceptance:** actions from health findings, latest grant-scan issues, cited directories without the client, questions without a matching page; done/dismiss; before/after visibility after ≥ 2 runs, dated; drafts ≤ 10 per site per service month through `SpendLedger`, schema validated; design check.

### Package 8 — Grant scans, PDF, Agency (M, parallel with 6 and 7)

Build order: grant scans → plain monthly PDF → Agency branding → extra-sites UI.

- **New:** replace stub `apps/api/src/monitoring/monthly/monthly-scan-job.ts`; `monthly/grant-scan.ts`, `monthly/grant-capabilities.ts`; `apps/api/src/monitoring/reports/monthly-report.ts`, `reports/monthly-pdf.ts`, replace stub `reports/routes.ts`; web `apps/web/src/monitoring/ReportsScreen.tsx`, `AgencyExtraSites.tsx` (replace placeholders), fill `reports-api.ts`, `reports-copy.ts`, `apps/web/src/styles/monitoring-reports.css`; `e2e/monitoring-agency.spec.ts`.
- **Modified:** `apps/api/src/orchestrator/run-attempt.ts` (grant scans: 1 search per request, grant budget), `apps/api/src/export/pdf-routes.ts` (grant white-label gate), `apps/api/src/action-plan/routes.ts` (deny on grant scans), `packages/contracts/src/monitoring-reports.ts`.
- **Tests:** `apps/api/src/monitoring/monthly/grant-scan.db.test.ts` (one per site per service month; Basic for Monitor, Complete for Pro/Agency; never the Free path; `freeCheckUsedAt`/`FreeCheckClaim` untouched), `monthly/grant-retry.db.test.ts` (retry after budget stop → 409, no spend; retry in a later service month → 409), `monthly/grant-capabilities.test.ts`, `reports/monthly-pdf.test.ts` (aggregates + cited URLs, no raw Perplexity text; branded only for Agency), `reports/reports-ownership.db.test.ts`; `apps/api/src/export/pdf-routes.grant.test.ts`; `apps/api/src/orchestrator/run-attempt.grant-budget.test.ts` (1 search per request; budget stop → Partial with reason).
- **Acceptance:** D-C6; live QA scenario with 10 Agency sites and a branded PDF; design check.

### Package 9 — Pricing, snapshot, methodology, legal DRAFT (M, last)

- **New:** `apps/api/src/monitoring/snapshot/service.ts`, `snapshot/claim.ts`, replace stub `snapshot/routes.ts`; `apps/api/src/billing-http/fx-cache.ts` (NBU/NBP, in-memory 24 h, only when `MONITORING_ENABLED`); web `apps/web/src/MonitoringPricing.tsx`, `monitoring-pricing-copy.ts`, `VisibilitySnapshotPage.tsx`, `visibility-snapshot-copy.ts`, `MonitoringLanding.tsx`, `monitoring-landing-copy.ts`, `apps/web/src/styles/monitoring-public.css`; `docs/monitoring/legal/PRIVACY-DRAFT.md`, `TERMS-DRAFT.md`, `SUBPROCESSORS-DRAFT.md`.
- **Modified:** `apps/api/src/billing-http/creem-routes.ts` (FX in the `subscriptions` block), `apps/web/src/PricingPage.tsx`, `Pricing.tsx`, `pricing-page-copy.ts`, `AuditMethodology.tsx`, `audit-methodology-copy.ts`, `app-routes.ts`, `App.tsx`, `deploy/nginx.conf`, `apps/web/src/nginx-spa-routes.test.ts`.
- **Tests:** `apps/api/src/monitoring/snapshot/snapshot.db.test.ts` (verified email required; one per account incl. after purge; one per domain globally with the cached result served; IP limit; daily count and USD sub-cap; not saved into monitoring), `apps/api/src/billing-http/fx-cache.test.ts`; web `MonitoringPricing.test.tsx` (one-time only when `subscriptions` is null; currency wording), `VisibilitySnapshotPage.test.tsx`, modified `PricingPage.test.tsx`; the 2a golden test stays green.
- **Acceptance:** monitoring pricing, landing and methodology additions render only after hydration when enabled; methodology states web search with 1 search per question, no personalisation, EU, trend and share rather than an exact copy, Gemini without search; legal changes only as DRAFT documents (privacy DRAFT names a concrete aggregate retention term); design check.

### QA + PR (closing step)

- Owned: `docs/monitoring/QA-REPORT.md`, `docs/monitoring/evidence/`, `docs/monitoring/PR-BODY.md`.
- Live QA on the harness (section 16): the e2e scenario and the Agency scenario (10 sites, branded PDF) with screenshots. `QA-REPORT.md` marks every "Done" item of the brief pass / fail / not measured with evidence; real-answer parsing is "not measured" until fixtures are captured.
- PR body: summary; migration(s) and their production effect incl. rollback leftovers; environment variables; owner steps; OWNER-QUEUE; runbook line (emergency stop = `MONITORING_SCHEDULER_ENABLED=false`); "Not finished" (scan credit, admin stats, batch, Perplexity for one-time scans, any cut item); "Not verified".

---

## 9. Flags and environment

All optional. Absent → monitoring off, app as today. Read only in `apps/api/src/monitoring/config.ts`; `monitoringRuntimePlan(env)` decides routes, timers and providers.

| Variable | Default | Purpose |
|---|---|---|
| `MONITORING_ENABLED` | `false` | Routes (404 when off), scheduler, pricing block, nav |
| `MONITORING_SCHEDULER_ENABLED` | = `MONITORING_ENABLED` | **Emergency stop** for all paid monitoring work (runbook line in the PR) |
| `MONITORING_PROVIDERS` | `real` | `fake` only outside production; `fake` with `NODE_ENV=production` fails boot when enabled; missing key → `UnconfiguredProvider` |
| `MONITORING_TICK_MS` | `900000` | Scheduler tick |
| `MONITORING_WORKER_CONCURRENCY` | `2` | Parallel monitoring jobs |
| `MONITORING_DAILY_USD_CAP` | `30` | Service-wide daily ceiling |
| `MONITORING_SNAPSHOT_DAILY_USD_CAP` | `5` | Snapshot sub-cap (stops before the service cap) |
| `MONITORING_SNAPSHOT_DAILY_LIMIT` | `20` | Snapshots per UTC day |
| `MONITORING_SNAPSHOT_ENABLED` | `false` | Free snapshot |
| `MONITORING_OWNER_ALERT_EMAIL` | unset | Owner alerts (also the existing support Telegram channel when configured) |
| `MONITORING_GRACE_DAYS` | `7` | Non-payment grace |
| `MONITORING_DOWNGRADE_LEAD_HOURS` | `24` | When a pending downgrade is sent to Creem |
| `MONITORING_OPENAI_MODEL` / `_PERPLEXITY_MODEL` / `_GEMINI_MODEL` / `_ANTHROPIC_MODEL` | `gpt-6-luna` / `perplexity/sonar` / `gemini-3.8-flash` / `claude-sonnet-5` | Engines |
| `MONITORING_EXTRACTION_MODEL` / `MONITORING_DRAFT_MODEL` | `gpt-6-luna` | Cheap models |
| `MONITORING_SCAN_AI_REQUEST_LIMIT` | `100` | Grant-scan request ceiling (USD budget binds first) |
| `MONITORING_CREEM_PRODUCT_{MONITOR,PRO,AGENCY}_{MONTHLY,YEARLY}`, `MONITORING_CREEM_PRODUCT_EXTRA_SITE_{MONTHLY,YEARLY}` | unset | Creem product ids; missing → that offer is hidden |
| `MONITORING_TELEGRAM_BOT_TOKEN`, `_BOT_USERNAME`, `_WEBHOOK_SECRET` | unset | Alert bot (all three or none) |
| `MONITORING_QA_ORIGIN_MAP` | unset | Dev only: maps monitored domains to the local fixture site via `deps.crawl.originOverride`; refused in production |

RPM limits, tier limits, budgets and prices are in `apps/api/config/monitoring/*.json`, not env. Cut-line flags are added only if a cut actually happens. Master flag off while live subscriptions exist → boot warning in diagnostics + owner alert (2b sweep). In production every monitoring call, grant scans included, spends real money.

---

## 10. Cost controls

Numbers from `COSTS.md`; config values marked there go into `tiers.json`.

1. **Monitoring caps per answer.** Prompt ≤ 1,500 tokens; reserve bounds add 1,000 tokens per model step (D-C21). ChatGPT (`gpt-6-luna`): `max_tool_calls: 1`, `reasoning.effort: 'low'`, `max_output_tokens: 2000`, `search_context_size: 'low'` if accepted by the model (checked in `engine-requests.test.ts` against the documented parameter list; omitted otherwise). Perplexity (Agent API): Fast Search, `max_tokens` 4,000 per invocation, output ≤ 1,000; 2 invocations / 3 model steps reserved. Gemini: no tools, minimal thinking, `maxOutputTokens` 1,000 assumed to bound thinking + output (unverified; first-week actuals compared per answer, bound-violation alert otherwise). Claude: `max_uses: 1`, thinking disabled, output ≤ 1,000. Grant scans: 1 search per request (test).
2. **Per-run request cap, per engine (D-C19).** Weekly run: planned = weekly questions per engine; pool = ceil(20% × weekly questions) per engine for re-asks and retries; pool exhausted → `unconfirmed`. Monthly run: planned = rotation questions per engine + Claude questions; pool = ceil(10%) per engine. Count pools are sized so their worst case equals the USD run budget; the **USD budget is the guarantee** and may stop a run before the pool is used (`budget-stopped`).
3. **Per-billing-period account budgets** (`MonitoringBudget`, keyed to `subscriptionId + currentPeriodStart`), sub-budgets per kind: weekly runs = ceil(days/7) × weekly-run bound; monthly runs = service months × monthly-run bound (incl. 10% retry); grant scans = service months × sites × scan budget; generation/drafts = service months × sites × $0.07. Values (COSTS §7): weekly-run $1.08 / $2.15 / $4.29; monthly-run — / $3.72 / $14.75; grant $1.20 / $1.30 / $1.30 per site. Weekly runs per period ≤ ceil(days/7) incl. the baseline. **Mid-period upgrade or added add-on units (D-C17):** the weekly-runs cap switches to the new tier for the remaining runs; monthly-runs, grant-scans and generation caps (and the matching grants and monthly runs) change only at the next service month; committed spend kept. **Grace (D-C20):** runs draw from the last paid period's remaining budget; no new period budget opens until a payment.
4. **Service daily cap** (`ServiceBudgetDay` kind `all`) and **snapshot sub-cap** (kind `snapshot`, stops first). Service cap hit → job deferred (`notBefore` = next UTC day, same period, status `deferred`).
5. **Release/settle rules (D-C4).** Release only on errors proven pre-billing (4xx validation, 429, provider-errored search). Timeouts, aborts, 5xx settle at the reserved bound. Lease recovery never releases as 0. Actual > bound → settle, block the budget, `bound-violation` log + owner alert.
6. **Per-provider limiter** (token bucket per process, RPM from `tiers.json`) + `429` backoff honouring `retry-after`.
7. **Actual cost stored** on every answer, extraction, draft, snapshot and grant (`committedMicroUsd`).
8. **On a ceiling:** run status `budget-stopped`, items `budget-skipped` (excluded from metrics, never "not mentioned"), customer notice with counts ("N of M questions were asked"), owner alert once per account per period (service: once per day).

---

## 11. Scheduler

- Weekly periods = ISO weeks in UTC (`2026-W52`); service months = monthly slices of the billing period from `currentPeriodStart`. Display in `MonitoringSettings.timezone`. All functions take `now`.
- Deterministic offset: `h = sha256(monitoredSiteId)`; weekly slot = week start + (h mod 7) days + (h >> 8 mod 24) hours; monthly slot = service-month start + (h mod min(28, slice length)) days.
- Tick (single-flight, `.unref()`, cleared on close): per active site with access, per scheduled kind, compute the **latest period whose slot ≤ now**; insert run + `MonitoringJob` with `INSERT … ON CONFLICT DO NOTHING`. Older missed periods are never created (gap shown in the UI). A new site gets a baseline on the next tick (counted toward ceil(days/7)).
- Grace (past due) defers monthly runs and grant scans; weekly runs continue until grace ends, drawing only from the last paid period's remaining weekly-runs budget (no new period budget until payment); after grace sites pause `unpaid` (D-C20).
- New tier items after an upgrade or added add-on units (monthly runs, grants for added sites/units) are created from the next service-month slot, never inside the current one (D-C17).
- Worker: CAS claim of the oldest due `pending` job (pattern `orchestrator/claim.ts:23-53`), lease 5 min, heartbeat lease/3, recovery every 30 s, ≤ 3 attempts.
- Before denying access near `currentPeriodEnd` the scheduler calls `AccessRefresher` (2b: on-demand Creem fetch).

---

## 12. Engines and answer processing

- Request per (question, engine): monitoring instructions (search before answering, cite pages, ≤ 200 words, no personalisation), question language, caps from section 10, `AiConsent { scanId: 'mon:<runId>' }`.
- Deterministic parse: brand mentioned (name variants + domain, Unicode-folded word boundary via `competitor-matcher.ts`), position via `geoAnswerPosition` (`geo-position.ts:139`), tracked competitors via `shareOfVoiceMentions` (`competitor-matcher.ts:167`), citations → registrable domains.
- Extraction: cheap model, strict JSON schema, cache by answer hash; invalid JSON → deterministic fallback (tracked competitors only, flagged).
- Local directories: `local-directories.json` + domains cited in ≥ 2 niche answers in 4 weeks that are not competitor sites. Presence = a cited URL on the directory naming the brand/domain, or the client's site linking to a profile there; otherwise "not found in answers or on your site" → "where to appear" checklist.

---

## 13. Metrics

- **Settle** (pure function, table-tested): if this week's first answer's `mentioned` differs from last week's settled value → one re-ask from the pool; settled = majority of {last settled, first, re-ask} → `confirmed` / `reverted`; no previous value → `single`; pool exhausted → `unconfirmed` (first answer counted, flagged). Position from an answer agreeing with the settled value.
- **Visibility share (rolling 4 ISO weeks)** per engine = settled mentions / settled results with an answer; headline = ChatGPT + Perplexity pooled; shown with n and the week range.
- **Share of voice** = brand mentions / (brand + every tracked and extracted competitor mention) over the same answers; "recommended instead" = top competitors by answers naming them.
- **Position** = median list rank where mentioned + top-3 share.
- **Trend** = weekly series of the rolling share; "up/down" only when |Δ| vs 4 weeks earlier ≥ 10 pp and both windows have ≥ 20 answers; else "stable" / "not enough data yet".
- **Monthly** (rotation, Claude): one observation per service month, no re-ask, labelled, not in the headline.
- **Model changes**: marker when an engine's `modelId` changes; spanning windows labelled.
- **Exclusions**: `failed`, `refused`, `budget-skipped` excluded from denominators and counted.

---

## 14. Billing lifecycle rules (2b)

- **Trigger + snapshot (D-C3).** Webhook → verify signature → dedup by event id → fetch the subscription from Creem (≤ 8 s timeout; failure → 5xx so Creem retries) → apply only if `object.updated_at` > `snapshotUpdatedAt` → record payments from `subscription.paid` / the transactions list by transaction id → write `WebhookEvent.accountId`.
- **Checkout.** Refused while the account has a live subscription or an open checkout. Shows renewal terms (period, price, auto-renewal, cancellation) and records `renewalTermsVersion` + `expressStartConsentAt` (EU consent to start the service immediately). A second completed base subscription for the same account → cancel immediately, full refund, owner alert.
- **Activation** on `paid`; `active` only syncs. **Grace**: `past_due`/`unpaid` → `pastDueSince`; access 7 days with spend limited to the last paid period's remaining budget (D-C20), then sites paused `unpaid` (data kept); `paid` opens the new period budget and resumes.
- **Lost renewal.** Before access is denied within ±24 h of `currentPeriodEnd`, fetch on demand; an hourly sweep refreshes subscriptions within ±24 h of period end.
- **Cancel** (`mode: scheduled`) keeps access to period end; resume until then; cancel clears `pendingTier`.
- **Upgrade** immediate (`proration-charge-immediately`), clears a pending downgrade; weekly answers and question/site limits switch at once, per-service-month items (monthly-run delta, grants for added sites, generation delta) start at the next service month (D-C17). **Downgrade** stored with the keep-choice; the sweep sends `proration-none` from 72 h before period end (D-C32), skipping `scheduled_cancel`, `past_due`, `canceled`; plan changes locked between `pendingChangeSentAt` and period end; surplus paused at period end.
- **Add-on (Agency extra sites).** Separate subscription, units = extra sites; its access never exceeds the base; base cancel/downgrade/refund cancels it; unit increases add sites at once but their grant scans and generation start at the next service month (D-C17); unit decreases at period end with `proration-none`; add-on paid before base → held until the base is active; reconciliation flags orphan add-ons.
- **Refunds.** Monthly 14-day: every transaction of the current period incl. upgrade proration, first subscription only (by Creem customer id and email hash), immediate cancel. Annual pro-rata → owner task. Unmatched `refund.created` on a subscription payment → cancel + owner alert. A refund or immediate cancel may shorten `currentPeriodEnd`. Full refund or dispute voids the period's grants and denies grant-report reads.
- **Account deletion (D-C1 Q7).** Cancel `mode: immediate` at Creem outside the DB transaction; on failure abort deletion with a retry message; the customer is told remaining paid time is forfeited.
- **Renewal reminder** email 15–45 days before an annual renewal.
- **Portal** link created on click for the account's own customer id.
- **Reconciliation** daily from the Creem API alone (subscriptions search + transactions); repairs missed events; flags orphan add-ons.
- **Master flag off with live subscriptions** → boot warning + owner alert.

---

## 15. Security, privacy, retention

- Per-area auth (no global `requireAuth` in `router.ts`); account scoping; 404 for foreign ids; zod everywhere; rate limits (account + IP) on generation, snapshot, link codes, refund requests, Telegram `/start` per chat.
- Telegram: secret header (timing-safe), private chats only, link code ≥ 128-bit random (hashed at rest), token redacted.
- Notifications (email, Telegram, digest) carry metrics and links into the app only; PDFs show aggregates and cited URLs, no raw Perplexity text.
- Retention (2a, `data-retention.ts`): `VisibilityAnswer.rawText`, `citationsJson`, `competitorsJson`, `sourceDomainsJson` and `ExtractionCache.resultJson` nulled after 12 months (counts kept); `VisibilityResult` and aggregates kept for the subscription's life + 12 months (concrete term in the privacy DRAFT); `MonitoringJob` done/failed 30 days; `HealthRun`/`HealthFinding` 12 months; sent `TelegramNotification` and monitoring `EmailNotification` 90 days; `ActionDraft` 12 months; snapshots 30 days (claims kept); grant scans 365 days; everything deleted with the account.
- Privacy DRAFT: legitimate interest for names in answers, sub-processors OpenAI, Anthropic, Google, Perplexity, Telegram, retention terms.

- Payment-provider cancel and refund requests (`SubscriptionCancelRequest`): provider subscription and transaction ids, reason, attempt count and the provider error text only; kept until settled plus 90 days, also after account deletion; a request still unsettled after 180 days alerts the owner and is purged. Deletion tombstones: SHA-256 of checkout references, 30 days. Both are listed in the privacy DRAFT.
---

## 16. QA harness and fixtures

- `apps/api/scripts/monitoring-qa-seed.ts` — refuses a non-local `DATABASE_URL`; accounts: Monitor, Pro, Agency (10 sites + `ReportBranding`), empty-state; long brand names and long Ukrainian questions; subscriptions created through the signed-webhook path (`send-creem-event.ts` + `fake-creem-server.ts` via `CREEM_API_BASE_URL`).
- `apps/api/scripts/monitoring-qa-clock.ts` — `--now`, `--weeks`: tick + drain with an injected clock to backfill 6–8 ISO weeks.
- Fake engines for every monitoring call incl. grant-scan GEO (`MONITORING_PROVIDERS=fake`, refused in production); `MONITORING_QA_ORIGIN_MAP` + `monitoring-fixture-site.ts` for health and grant-scan crawls; mock email via `FLUXRADAR_ENABLE_MOCK_EMAIL`; Telegram via a fake or "not measured".
- `apps/api/scripts/monitoring-capture-fixtures.ts` — the owner runs it once with keys; until then fixtures are labelled "synthetic, shape from docs".
- Fixture content: uk and en answers per engine; Cyrillic case/apostrophe folding; brand as a false-positive substring of another word; numbered lists, bullet lists and tables; refusals and "I don't know"; Gemini answers without citations; extraction returning invalid JSON (→ deterministic fallback); duplicated citations; competitor named only by domain.

---

## 17. Test matrix

| Required test | Pkg | File(s) |
|---|---|---|
| Lifecycle: create, renew, non-payment + grace (spend from last paid budget only), cancel at period end, upgrade (per-service-month items from next service month), downgrade with pausing surplus, refund | 2b, 3 | `apps/api/src/subscriptions/subscription-lifecycle.db.test.ts`, `plan-change.db.test.ts`, `refunds.db.test.ts` |
| Out-of-order events (old `past_due` after `paid`), replay (same id, new id) | 2b | `subscription-ordering.db.test.ts`, `subscription-replay.db.test.ts` |
| One live subscription; duplicate auto-cancel + refund | 2b | `checkout.db.test.ts` |
| Add-on coupling (paid before base; base canceled while add-on live; units added on the last day → no grant until next service month) | 2b | `addon.db.test.ts` |
| Upgrade/add-on farming: upgrade on day 30 of 31 → no new grant scan or monthly run until the next service month | 2b, 3 | `plan-change.db.test.ts`, `scheduler/scheduler.db.test.ts` |
| Reconciliation with Creem; lost renewal | 2b | `reconciliation.db.test.ts`, `renewal-sweep.db.test.ts` |
| Account deletion with a live subscription | 2b | `account-deletion-guard.db.test.ts` |
| Portal link | 2b | `portal.test.ts` |
| Grant access (R1) and retry after budget stop → 409 | 2a, 8 | `apps/api/src/billing/report-access-grant.db.test.ts`, `apps/api/src/monitoring/monthly/grant-retry.db.test.ts` |
| Scheduler: week idempotency, catch-up, day offset, W53, February, ceil(days/7) | 3 | `scheduler/periods.test.ts`, `scheduler/billing-periods.test.ts`, `scheduler/scheduler.db.test.ts` |
| Cost ceilings incl. concurrency, release rules, bound violation, defer, snapshot sub-cap, USD stop before count pool, per-step overhead in bounds | 2a, 3 | `packages/ai/src/spend-guard-provider.test.ts`, `costs/budget.db.test.ts`, `costs/pricing.test.ts` |
| Grant scan 1 search + USD budget | 8 | `apps/api/src/orchestrator/run-attempt.grant-budget.test.ts` |
| Parsing of positions, competitors, sources on fixtures | 5 | `runs/answer-parse.test.ts`, `runs/extraction.test.ts`, `sources/*.test.ts` |
| Gemini never searches in monitoring | 5 | `runs/engine-requests.test.ts` |
| Metrics: rolling 4 weeks, re-ask on flip | 5 | `metrics/visibility-metrics.test.ts`, `runs/settle.test.ts`, `runs/visibility-job.db.test.ts` |
| Alerts without duplicates; digest once per week | 6 | `alerts/alerts.db.test.ts`, `alerts/digest.db.test.ts` |
| Access rights to other accounts' sites | 2a, 4, 5, 6, 7, 8 | `sites/sites-ownership.db.test.ts`, `questions/questions-ownership.db.test.ts`, `dashboard/dashboard-ownership.db.test.ts`, `alerts/alerts-ownership.db.test.ts`, `actions/actions-ownership.db.test.ts`, `reports/reports-ownership.db.test.ts` |
| Telegram linking | 6 | `telegram/link.db.test.ts`, `telegram/telegram-client.test.ts` |
| Question re-enable on re-add | 4 | `questions/service.db.test.ts` |
| Screen e2e on API stub | 2b, 5, 8 | `e2e/monitoring-subscription.spec.ts`, `e2e/monitoring-journey.spec.ts`, `e2e/monitoring-agency.spec.ts` |
| Flag off, no new env → boots, routes 404, no timers; nav hidden; prerender unchanged | 2a | `monitoring/runtime-plan.test.ts`, `monitoring/monitoring-disabled.integration.test.ts`, `apps/web/src/monitoring/monitoring-nav.test.tsx`, `apps/web/src/monitoring-prerender-golden.test.ts` |
| `fake` refused in production | 2a | `monitoring/config.test.ts` |
| Rollback safety of new rows | 2a | `apps/api/src/billing/billing-009-monitoring-rollback.test.ts` |
| Snapshot anti-abuse | 9 | `snapshot/snapshot.db.test.ts` |
| Repo guards | all | nginx parity, ru/i18n parity, truncate coverage, billing-007, deploy-019, `.env.example` readers |
| End-to-end with backend and fake providers | QA | `docs/monitoring/QA-REPORT.md` |

(Paths without a prefix are under `apps/api/src/monitoring/` or `apps/api/src/subscriptions/` as listed in section 8.)

---

## 18. Cut line and deferred

Cut bottom-up; a flag is added only for what is actually cut, and the cut goes to the PR "Not finished": (1) drafts; (2) niche templates; (3) Telegram; (4) Agency-branded PDF. Core (2a, 2b, 3, 4, 5 and email alerts) is never cut.

Not built in this delivery: one-time-scan credit (D-C11, owner queue), admin subscription stats, Batch APIs, Perplexity Agent API for one-time scans, monthly↔annual switching, sentiment, daily checks, Polish interface, Slack, public API, team workspaces, collecting answers from consumer interfaces (never).

**Next step after launch: Google AI Overviews / AI Mode** — no official API; the product says plainly they are not measured.

---

## 19. Owner queue

All owner items live in `docs/monitoring/OWNER-QUEUE.md` (item 1: the Gemini fix; items 2+ from this plan).

## 20. Residual interpretations

Nothing is open for the council. Unverified inputs with runtime checks (D-C21): Gemini thinking within `maxOutputTokens`, `search_context_size` on `gpt-6-luna`, adequacy of grant budgets (owner items 10, 18). Two interpretations are recorded and can be changed in config: the site-swap limit for annual periods counts per service month (a per-year limit would block agencies); Gemini's `maxOutputTokens` is assumed to bound thinking tokens too — if real usage shows otherwise, the bound-violation alert fires and the caps in `tiers.json` are adjusted.
