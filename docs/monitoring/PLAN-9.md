# Package 9: pricing, free snapshot, methodology, legal DRAFT. Split into work packages

Status: plan v2, 2026-12-28. Council review returned approve-with-changes. All 15 changes are applied: decisions are amended in place, and D-C101 to D-C104 are new. Base: `feat/monitoring-subscription` at `43d15b66`.
Inputs: BRIEF.md (product rules), PLAN.md §8 "Package 9", §9, §15, §16, §17, PLAN-678.md §3 H and §3 I, §7 (D-C63, D-C80…D-C86), FACTS.md (§A.10, §D, §E), COSTS.md §9, OWNER-QUEUE.md, the original task statement (tiers, money rules, snapshot, kill switch).
Stage: **prod** (folder `Прод +`). CI runs only on GitHub. A developer runs only the test files it adds or changes, and the verifier checks the diff.

---

## 0. Summary

| WP | Scope | Owner kind | Migration | Runs with |
|---|---|---|---|---|
| **9a** | API: free snapshot (claims, limits, job, view), FX cache, `/billing/prices` additions, contracts | API worker (money and spend review) | **none** | 9b, 9c |
| **9b** | Web: monitoring pricing block, landing, snapshot page, methodology block, cabinet method line, routes, e2e | web worker | none | 9a, 9c |
| **9c** | DRAFT legal documents under `docs/monitoring/legal/` | docs worker | none | 9a, 9b |

- No package touches `apps/api/prisma/schema.prisma` or adds a migration. All snapshot tables already exist (2a migration `20261224120000`).
- No new environment variables. The snapshot variables already exist in `.env.example:384-386`. FX has no variable (D-C15).
- **Handover:** the first commit of 9a contains only the contracts and the two sample JSON files (§3.1, §3.6). 9b merges that commit before it writes tests against the samples. Until then 9b builds against the shapes pinned in §3.1 and §3.6, which are literal.

---

## 1. What exists vs what is missing (PLAN.md package 9 items)

| Item | Exists (file:line) | Missing |
|---|---|---|
| Snapshot route | stub `apps/api/src/monitoring/snapshot/routes.ts:1-16` (empty router); mounted with `{prisma, now}` only at `monitoring/router.ts:78` | everything: claims, limits, generation, asks, view, job |
| Snapshot gating | `runtime-plan.ts:54` `snapshot = enabled && snapshotEnabled`; env readers `config.ts:480-485`; `.env.example:384-386` | the route does not read the gate yet |
| Snapshot tables | `schema.prisma:1862-1894`: `VisibilitySnapshot` (domain, status, questionsJson, resultsJson, costMicroUsd, ipHash, expiresAt), `VisibilitySnapshotAccountClaim` (PK accountId, Account Cascade), `VisibilitySnapshotClaim` (PK domain, snapshotId, no FK) | nothing (no migration needed, D-C88) |
| Snapshot spend scope | `costs/budget.ts:10,366-380,541-567,683-730`: scope `{kind:'snapshot'}` draws the snapshot day (stops first) and the service day; pinned by `costs/budget.snapshots.db.test.ts` | a send path that uses it: `runs/engines.ts:350-353` hard-codes the run scope |
| Snapshot retention | `retention.ts:13,143` deletes snapshots at `expiresAt`; `data-deletion.ts:37-38` deletes the account's snapshots and account claim | domain-claim purge (D-C94) |
| Queue | kinds `queue/job-store.ts:15-21` and contract `packages/contracts/src/monitoring-results.ts:46-52` (parity test `queue/job-kinds-contract.test.ts`); handlers `queue/handlers.ts:19-24`; entitlement `queue/entitlement.ts:19-86` (a job with an `accountId` needs subscription access, `:84-86`); a handler that lets a service-cap `SpendLimitReachedError` escape is deferred a day (`queue/worker-loop.ts:102-106`) | the `visibility-snapshot` kind, its handler, and its entitlement rule |
| Engines | `runs/engine-requests.ts:221` `buildEngineRequest`, `runs/engines.ts:317` `sendThroughRoad`, `:489` `ask`, `:510` `extract` (ExtractionCache by account), `runs/answer-parse.ts:254` `parseAnswer`, `:75` `registrableDomain` (`tldts`); `ai-factory.ts:312-336`: the fake source reads its brand from `VisibilityRun` | an optional scope, no-cache and subject on asks (§3.4) |
| Question generation | `questions/generate.ts:72-121` `GenerationSite`, `buildGenerationRequest`, `:133` `parseGeneratedQuestions`; `ai-factory.ts:175` `createMonitoringProvider`; `sites/service.ts:104` `resolveMarketLanguage` (not exported) | a snapshot-scoped generation call |
| Consent | `monitoring/consent.ts:30-40` reads the account's latest `MonitoringConsent` | snapshot consent (D-C91: not a `MonitoringConsent` row) |
| Prices endpoint | `billing-http/creem-routes.ts:225-233` returns `plans`, `monitoringEnabled`, `subscriptions` (from `monitoring/offers.ts:11-43`, reading `tiers.json`) | `fx`, `snapshotAvailable` |
| Offers contract | `packages/contracts/src/subscription.ts:63-93` | `fx`, `snapshotAvailable` (optional, D-C103) |
| FX | static one-time UAH estimate `apps/web/src/payment-trust.ts:5-17` (NBU 2026-12-23, prerendered, no date shown) | `billing-http/fx-cache.ts` (NBU + NBP, 24 h, in memory) |
| Pricing page | `PricingPage.tsx:9-42`, `Pricing.tsx:67-131`: one-time Basic/Complete only; `pricing-page-copy.ts:1-5`; `public-prices.ts:11-18` (`PublicPrices` has no `subscriptions` type); web offer types `monitoring/subscription-api.ts:14-35` | the monitoring block (hydrated) |
| Prerender pins | `monitoring/monitoring-prerender-golden.test.ts:27-46` pins home and pricing and forbids `/monitoring` on every public page | stays green **without** regenerating pins (D-C95) |
| Methodology | `AuditMethodology.tsx:5-35`, `audit-methodology-copy.ts:27-79`: one-time audit only. The cabinet has no method statement (`monitoring/dashboard-copy*.ts` only labels Gemini "model knowledge") | monitoring methodology on `/checks` (hydrated), on the landing and in the cabinet |
| Landing | none | `MonitoringLanding` |
| Routes | `app-routes.ts:43-44` screens; `:335-337` `/monitoring/*` → workspace screen `monitoring`; `MonitoringRoutes.tsx:46-62` views; `App.tsx:349` | the landing screen, the snapshot view |
| nginx | `deploy/nginx.conf:62` already serves `^/monitoring(/.*)?$` as SPA. `/monitoring` is not in the `$private_page_robots` map (`:1-7`) | nothing (D-C87) |
| Legal | `apps/web/src/legal/PrivacyPolicy.tsx` (1,013 lines), `TermsOfService.tsx` (601 lines): nothing about monitoring; `docs/monitoring/legal/` absent | three DRAFT documents (9c) |
| e2e | `e2e/monitoring-{subscription,journey,agency,notifications}.spec.ts` | `e2e/monitoring-public.spec.ts` |

---

## 2. Decisions (council = this planner; amended after council review where marked)

- **D-C87: no edit to `deploy/nginx.conf`. The public monitoring pages live under the existing SPA prefix.**
  - The landing is `/monitoring/ai-visibility` (public, no session). The snapshot page is `/monitoring/snapshot` (a cabinet view, sign-in required).
  - `nginx.conf` is not a deploy script (it holds no release, migrate or restart logic). It is server configuration baked into the web image, though, and the workspace rule puts hosting/server config in "ask first".
  - `nginx.conf:62` already answers every `/monitoring/...` address with the SPA shell, and `nginx-spa-routes.test.ts` stays green, so no edit is needed.
  - Known consequences, recorded for OWNER-QUEUE 37 (*amended after council review*):
    - `/monitoring/*` carries no `X-Robots-Tag`, so the cabinet and the landing answer 200 while the flag is off (a soft 404, as the cabinet does today);
    - the landing cannot rank until it is prerendered;
    - it stays out of the sitemap.
  - A top-level address or a prerendered landing is an owner item (§8).

  *Reason:* this satisfies the constraint without losing a feature. PLAN.md §8 and A13 named the nginx edit; this decision replaces it.
- **D-C88: no migration.** The snapshot fits the 2a tables.
  - `questionsJson` holds a versioned envelope: subject, generation inputs captured at POST, market language, consent record, questions.
  - `resultsJson` holds per-question aggregates.

  *Reason:* package 9 runs in parallel, and only the owner reviews production migrations (OWNER-QUEUE 2).
- **D-C89: the snapshot runs as a monitoring queue job (`visibility-snapshot`), not inside the HTTP request.** POST only claims and enqueues (202). Generation and 20 asks run in the worker. *Amended after council review:* the handler catches **every** `SpendLimitReachedError` (generation and asks) and never lets one escape. An escaping service-cap error would be deferred a day by `worker-loop.ts:102-106`, and a snapshot must not wait a day. *Reason:* about 40 paid calls do not fit in a request. The queue already gives lease, heartbeat, recovery, `MONITORING_WORKER_CONCURRENCY`, the provider limiter and the emergency stop (`MONITORING_SCHEDULER_ENABLED=false` stops snapshots too).
- **D-C90: snapshot spend uses only the `snapshot` ledger scope.** That is the snapshot day plus the service day, never a subscription budget. Generation, answers and extraction all reserve before the call. Bound per snapshot = `computeEngineBounds` for 10 × (ChatGPT + Perplexity + 2 extractions) + 1 generation (COSTS §9: $0.25). The POST pre-check is D-C101. *Reason:* the snapshot is acquisition cost outside the 30% rule (COSTS §1, §9). It must stop before the service cap and never touch customer money.
- **D-C91: snapshot consent is recorded inside the snapshot (`questionsJson.consent`), not as a `MonitoringConsent` row.** Providers: exactly `['openai','perplexity']`, with the current notice version from `MONITORING_PROCESSING_NOTICE_VERSIONS`. The in-memory `AiConsent` uses `scanId = monitoringConsentScanId('snapshot:<id>')`. *Reason:* `latestMonitoringConsent` (`consent.ts:30-40`) reads the latest row per account. A snapshot row would silently become a later subscription's consent.
- **D-C92: domain key and abuse keys** (*amended after council review*).
  - **Claim key:** the profile host. Lowercase, punycode. Port, trailing dot and one leading `www.` or `m.` are removed (`https://M.Example.com.:443/` → `example.com`). It is not the registrable domain, so shops on shared hosts do not block each other's claim.
  - **Registrable-domain cap:** at most 3 snapshots per registrable domain per 30 days. The registrable domain is `tldts` `getDomain` with `allowPrivateDomains: true` (public suffix list including the private section). The count runs under the day lock. Rows match when `domain = rd` or `domain LIKE '%.' || rd`, with LIKE wildcards escaped.
  - **IP key:** IPv4 address or IPv6 /56.
  - **Residuals (recorded, accepted):**
    - Account deletion removes that account's snapshot rows, so the IP and registrable-domain counts lose them. The snapshot USD caps stay the hard bound.
    - Anyone with a verified account can add a business's domain as a profile and use its domain claim for 24 months. Owner item 41.
    - A suffix that is not on the private list (for example `prom.ua` shops, if not listed) shares the cap of 3 per 30 days among its shops.
- **D-C93: one snapshot per domain globally. A claimed domain is never served to another account** (*amended after council review, the most cautious ruling*).
  - A second account whose profile has a claimed domain gets 409 `SNAPSHOT_DOMAIN_USED` with `{ claimedAt }` only: no content, no spend, no write.
  - The first user's questions, brand name and mentions are never shown to another account.
  - `GET /monitoring/snapshot/:id` is own-only.
  - Deviation from PLAN.md §7 ("serves the cached result while it exists"). *Reason:* the cached view would carry the first account's question texts (built from its own profile facts), its brand name and the businesses named instead. That is the first customer's work, shown to whoever adds the same domain, possibly a competitor.
  - Sharing becomes an owner opt-in (OWNER-QUEUE 38). Because nothing is shared, generation uses the same five profile facts as subscription generation, captured at POST.
- **D-C94: snapshot retention.**
  - Snapshot row and its `ipHash`: 30 days (`expiresAt`, existing purge).
  - Account claim: until account deletion (survives the snapshot purge).
  - Domain claim: 24 months, then purged by 9a in `retention.ts`. It has no account link and survives account deletion.
  - No answer text is stored, only aggregates (§3.5).

  *Reason:* the abuse rules need the claims to outlive the snapshot. A concrete term is required for the privacy DRAFT. Not storing raw text removes the Perplexity display question (FACTS §D).
- **D-C95: what renders only after hydration, and only when `/billing/prices` returns `subscriptions !== null`:**
  - the monitoring block on `/pricing`;
  - the monitoring methodology block on `/checks`;
  - the CTA to the landing;
  - the rate date next to the one-time UAH estimates on `/pricing` (D-C96).

  The landing and the snapshot page are client-only routes. With monitoring off they render the app's existing not-found screen (landing) or redirect to `/` (snapshot, through `MonitoringRoutes`' existing availability rule). Prerender output stays byte-identical, and the first client render matches it (D-C104). `prerender-golden.json` is **not** regenerated, and a diff that changes it fails review. *Reason:* the kill-switch promise of the brief ("pricing page shows only one-time scans") and the 2a golden test.
- **D-C96: FX** (*amended after council review*).
  - **Sources:** fixed https URLs, NBU `https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=USD&json` (UAH) and NBP `https://api.nbp.pl/api/exchangerates/rates/A/USD/?format=json` (PLN).
  - **Fetch rules:** `redirect: 'error'`, response body capped at 64 KiB, 3 s timeout each, zod-validated, sanity range (UAH 20–200, PLN 2–10 per USD). Each currency is independent.
  - **No warm-up.** `current()` returns the value or `null` and, when stale, starts a single-flight refresh without awaiting it. The first read after boot is `null` (USD only).
  - **Freshness** is measured by **fetch time**, never `rateDate`, because NBP publishes no table at weekends. Refresh ahead at 23 h; never served older than 24 h; a failed fetch retried no sooner than 15 min.
  - **Created only when `MONITORING_ENABLED`.** It never blocks `/billing/prices`.
  - **What the API sends:** `perUsd`, `rateDate`, `source`. The web computes `≈` amounts: UAH rounded to 10, PLN rounded to 1. Both are shown in every language.
  - **Wording** follows FACTS A.10 / PLAN F5: "Prices are set in USD. Your bank or the payment page may show the amount in your currency." It never says "charged in USD".
  - **Each UAH figure on `/pricing` shows its own rate date:**
    - the monitoring figures show the NBU date of the live rate;
    - the static one-time estimates (`payment-trust.ts`, 2026-12-23) get their reference date appended after hydration, and only while the monitoring block is shown, so the flag-off prerender stays identical.
    - Aligning the two rates stays OWNER-QUEUE 40.

  *Reason:* D-C15, the brief's daily refresh, and Creem's possible local-currency charge. A warm-up at router construction would make outbound calls at boot and in every test that builds the app.
- **D-C97: prices live in one place: `apps/api/config/monitoring/tiers.json`.** The web shows only numbers from `/billing/prices` (`subscriptions.tiers[*].price*Cents`, limits, `extraSite`). "2 months free" is shown only when `priceAnnualCents === 10 × priceMonthlyCents`. Otherwise the block shows the plain annual price. The copy test is in §4.6. *Reason:* task rule "prices in one place"; a tier change in config can never leave stale copy.
- **D-C98: methodology wording keeps every number true** (§5).
  - "One search" is claimed only where we cap it (ChatGPT `max_tool_calls: 1`, Claude `max_uses: 1`). Perplexity is described as "its fast search mode", because its invocation count is not documented as cappable (PLAN F1 reserves 2).
  - *Amended after council review:* this is an **explicit deviation** from PLAN.md §8 package 9 acceptance, which says "web search with 1 search per question".
  - Snapshots and monthly results are called single observations.

  *Reason:* PLAN-678 §3 I ("copy that must stay true"). A methodology page that overstates would break the main success criterion.
- **D-C99: no snapshot email.** The page polls. *Reason:* D-C63/D-C84 would strip names and sources from an email, leaving it nearly empty. The result is ready in minutes. No new email kind and no retention row.
- **D-C100: nothing in package 9 is cut, and nothing of it sits on the brief's cut line.** The brief's cut items (drafts, niche templates, Telegram bot, branded PDF) are already shipped (PLAN-678 §8, PROGRESS). If 9a fails its third fix round, it is merged with the snapshot left off by its existing default (`MONITORING_SNAPSHOT_ENABLED=false`). 9b then hides every snapshot CTA (`snapshotAvailable` absent or false), and the PR lists the snapshot under "Not finished". No new flag. *Reason:* the snapshot replaces the trial and is not on the cut line, but the existing default already makes it safely dark.
- **D-C101 (council review): queued snapshots count against the cap at POST.**
  - A queued snapshot reserves nothing until it runs. The POST pre-check, under the day lock: `remaining snapshot-day cap − (today's unfinished snapshots × bound) ≥ bound`, and the same against the service day.
  - Unfinished = status `queued` or `running`, created this UTC day.

  *Reason:* without it, 20 queued snapshots pass the check together and later stop `partial` on budget. Customers would spend their one claim on a cut-short result.
- **D-C102 (council review): claims are released only when no answer money was spent.**
  - A snapshot that ends with zero answered items releases both claims only if the summed settled cost of its **answer and extraction** reservations is 0. Generation spend may be non-zero.
  - A provider call that timed out and was settled at its bound keeps the claims; the snapshot ends `failed` / `providers`.
  - A spend-limit stop before any answer was billed (for example the service cap during generation) ends `failed` / `budget` and releases the claims.

  *Reason:* a release after billed answers would let a failing path buy repeated paid asks for one claim. Generation alone is tiny ($0.008) and bounded by the day caps.
- **D-C103 (council review): new offer fields are optional; 9a owns type-only fallout.**
  - `fx` and `snapshotAvailable` are `.optional()` in `subscriptionOffersSchema`, so existing API tests and the e2e stubs that build offers without them stay valid.
  - 9a owns type-only edits in any file the compiler names for the new `MonitoringJobKind` member or the new `MonitoringRetentionResult` field (§3.0).

  *Reason:* a required field would break e2e stubs and tests in files owned by no package of this step.
- **D-C104 (council review): the first client render equals the prerender.** Hydrated components keep their data in state set inside an effect, so the first client render returns `null` even when the page-load prices read has already resolved. A `hydrateRoot` test over the prerendered `/pricing` and `/checks` HTML fails on any hydration mismatch. *Reason:* `readPageLoadPrices` is shared and can resolve before hydration, and a synchronous read would render the block during hydration.
- **D-C105 (orchestrator, 2026-12-28): 9b merged after its third and last fix round.** The final check passed every claimed change (6647 web tests, prerender byte-identical, browser measurements). Two items had no further round: the en /pricing description is not pinned literally, and on landing Retry focus briefly lands on the stale failure alert before the new read. *Reason:* neither affects money, access or what a customer is told; both go to INT-8 (precedent D-C82, D-C85).
- **D-C106 (orchestrator, 2026-12-28): how a snapshot ends when its job dies or snapshots are switched off.** A snapshot whose job died ends `completed` if every answer is stored, `partial` if any answer is stored, otherwise `failed`. Claims are released only with zero answers, zero answer and extraction cost and nothing in flight (D-C102). `MONITORING_SNAPSHOT_ENABLED=false` stops queued snapshot jobs before any paid call; they end with `statusReason: 'paused'` stored (status `failed` or `partial`), which amends §3.2. Every worker write and finish holds the current job claim (`snapshot/job-fence.ts`), so a worker whose lease was handed over writes nothing. *Reason:* the independent verify and review of 9a showed a released claim after a billed ask was possible through a dead or stale worker; failed must mean no answers so customers see what they got.
- **D-C107 (orchestrator, 2026-12-28): legal basis in the privacy draft.** Sending questions and business details to AI providers is performance of the contract for a subscription and consent for the free snapshot (the snapshot checkbox names OpenAI and Perplexity). Amends §6.1, which said consent for both. A lawyer confirms it before publishing (PRIVACY "Before publishing" 2). *Reason:* asking the assistants is the service itself, so consent withdrawn while the subscription keeps billing would not work; the review and the terms draft ("you instruct us") agree.
- **D-C108 (orchestrator, 2026-12-28): 9c merged after its third and last fix round.** The final check failed one sentence (the directory marks in TERMS T5). The orchestrator applied that check's own exact en/uk/ru text verbatim (f5c45905) and merged. *Reason:* the correction was written by the independent checker against the code and changes nothing else; the drafts stay DRAFT and the owner reviews them before publishing (precedent D-C82, D-C85).

---

## 3. WP 9a: API (snapshot, FX, prices, contracts)

### 3.0 Owned paths (literal)

New:
- `apps/api/src/monitoring/snapshot/service.ts` (POST/GET logic, order of checks)
- `apps/api/src/monitoring/snapshot/claim.ts` (account claim, domain claim, day lock, abuse counts, release)
- `apps/api/src/monitoring/snapshot/domain-key.ts` (claim key and registrable domain)
- `apps/api/src/monitoring/snapshot/ip-key.ts` (HMAC of the IP prefix)
- `apps/api/src/monitoring/snapshot/snapshot-job.ts` (queue handler, `scheduled = false`)
- `apps/api/src/monitoring/snapshot/snapshot-ask.ts` (generation and asks on the snapshot scope)
- `apps/api/src/monitoring/snapshot/snapshot-view.ts` (aggregation and view)
- `apps/api/src/monitoring/snapshot/snapshot-bound.ts` (per-snapshot USD bound from engine bounds)
- replace `apps/api/src/monitoring/snapshot/routes.ts`
- `apps/api/src/monitoring/snapshot/fixtures/snapshot.sample.json`
- the tests listed in §3.8
- `apps/api/src/billing-http/fx-cache.ts`, `fx-cache.test.ts`
- `apps/api/src/billing-http/fixtures/prices-monitoring.sample.json`
- `packages/contracts/src/monitoring-snapshot.ts`

Modified:
- `packages/contracts/src/index.ts` (one export line)
- `packages/contracts/src/subscription.ts` (optional `fx`, `snapshotAvailable`)
- `packages/contracts/src/monitoring-results.ts` (job kind)
- `apps/api/src/monitoring/offers.ts`
- `apps/api/src/billing-http/creem-routes.ts` (prices route and FX cache wiring)
- `apps/api/src/monitoring/router.ts` (snapshot deps)
- `apps/api/src/monitoring/queue/job-store.ts`, `queue/handlers.ts`, `queue/entitlement.ts`, `queue/handler-types.ts`
- `apps/api/src/monitoring/scheduler/timers.ts` (builds the snapshot generation provider into the job context)
- `apps/api/src/monitoring/runs/engines.ts` (optional fields, §3.4)
- `apps/api/src/monitoring/ai-factory.ts` (fake brand from the ask's subject)
- `apps/api/src/monitoring/sites/service.ts` (export `resolveMarketLanguage`, nothing else)
- `apps/api/src/monitoring/retention.ts` (domain-claim purge)
- `apps/api/src/monitoring/monitoring-disabled.integration.test.ts` (add the snapshot routes to the 404 list)

**Type-only edits (D-C103):** only what the compiler names for the new job kind or the new retention result field, nothing behavioural. Found so far:
- `apps/api/src/monitoring/queue/worker-loop.ts` (`kinds`; `markRunDeferred` at `:254-255` already ignores other kinds and stays unchanged)
- `apps/api/src/monitoring/scheduler/scheduler.ts`, `scheduler/weekly-work.ts`, `scheduler/monthly-work.ts` (`ReadonlySet<MonitoringJobKind>`)
- `apps/api/scripts/monitoring-qa-clock.ts`
- `apps/api/src/data-retention.ts` (`:434`, `:458` carry the `purgeMonitoringData` result)
- `apps/api/src/monitoring/retention.db.test.ts`, `monitoring/health/health-actions.db.test.ts`, `monitoring/drafts/draft-slots.db.test.ts` (they call `purgeMonitoringData`)

Must not touch:
- `apps/api/src/index.ts` (the API entry, 893 lines; the snapshot is wired through `router.ts`, `creem-routes.ts` and `scheduler/timers.ts` only)
- `schema.prisma`, migrations, `tiers.json`, `ai-prices.json`, `.env.example`
- `packages/contracts/dist/**`
- `apps/web/**`, `docs/**`, `.github/**`, `deploy/**`, the prod compose file

### 3.1 Contracts (first commit; pinned)

`packages/contracts/src/subscription.ts`: `subscriptionOffersSchema` adds (D-C103: optional):

```ts
fx: z.object({
  uah: z.object({ perUsd: z.number().positive(), rateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), source: z.literal('NBU') }).nullable(),
  pln: z.object({ perUsd: z.number().positive(), rateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), source: z.literal('NBP') }).nullable(),
}).nullable().optional(),
snapshotAvailable: z.boolean().optional(),   // = runtime plan `snapshot`; the API always sends it
```

`packages/contracts/src/monitoring-snapshot.ts` (new):

```ts
export const SNAPSHOT_ENGINES = ['chatgpt', 'perplexity'] as const;
export const SNAPSHOT_STATUSES = ['queued', 'running', 'completed', 'partial', 'failed'] as const;
export const SNAPSHOT_QUESTION_COUNT = 10;
export const snapshotRequestSchema = z.object({
  siteProfileId: z.string().min(1).max(64),
  marketLanguage: z.enum(MONITORING_MARKET_LANGUAGES).optional(),   // 'pl' only for .pl, else 400
  consent: z.object({
    providers: z.array(z.enum(['openai', 'perplexity'])).length(2),  // both, any order, no duplicates (refine)
    noticeVersion: z.string().min(1).max(64),                        // must be in MONITORING_PROCESSING_NOTICE_VERSIONS
  }),
}).strict();
export const snapshotViewSchema = z.object({
  id: z.string(), domain: z.string(), brandName: z.string(),
  status: z.enum(SNAPSHOT_STATUSES),
  // budget | providers | generation are stored at the end; paused is computed on read only (§3.2)
  statusReason: z.enum(['budget', 'providers', 'generation', 'paused']).nullable(),
  createdAt: z.string(), finishedAt: z.string().nullable(), expiresAt: z.string(),
  marketLanguage: z.enum(MONITORING_MARKET_LANGUAGES),
  engines: z.array(z.object({ engine: z.enum(SNAPSHOT_ENGINES), modelId: z.string().nullable(), webSearch: z.literal(true) })),
  questions: z.array(z.object({
    text: z.string(),
    results: z.array(z.object({
      engine: z.enum(SNAPSHOT_ENGINES),
      outcome: z.enum(['mentioned', 'not-mentioned', 'no-answer', 'pending']),
      position: z.number().int().positive().nullable(),
    })),
  })).max(SNAPSHOT_QUESTION_COUNT),
  summary: z.object({
    perEngine: z.array(z.object({ engine: z.enum(SNAPSHOT_ENGINES), answered: z.number().int(), mentioned: z.number().int() })),
    namedInstead: z.array(z.object({ name: z.string().max(80), answers: z.number().int() })).max(5),
    citedDomains: z.array(z.object({ domain: z.string(), answers: z.number().int() })).max(10),
  }),
});
export const snapshotStateSchema = z.object({          // GET /monitoring/snapshot
  emailVerified: z.boolean(),
  accountClaimed: z.boolean(),
  snapshot: snapshotViewSchema.nullable(),             // the account's own, while kept
});
export const snapshotPostResponseSchema = z.object({ snapshot: snapshotViewSchema });   // 202 only
```

Envelope: `{ ok, data, error }` as every monitoring route. The sample is validated by the contract in `snapshot-contract.test.ts`. There is no cached-result kind or sample (D-C93).

### 3.2 Routes (mounted only when `plan.snapshot`; otherwise the router mounts nothing → 404)

| Route | Auth | Limits | Behaviour |
|---|---|---|---|
| `GET /monitoring/snapshot` | session | 600 per account, 1,200 per IP per 10 min (D-C46) | `snapshotStateSchema` for the caller's account |
| `GET /monitoring/snapshot/:id` | session | same read limiter | own snapshot view (poll). Foreign or unknown id → 404 `NOT_FOUND` |
| `POST /monitoring/snapshot` | session | below | body `snapshotRequestSchema`; answers in the order below |

`statusReason: 'paused'` is stored only when snapshots were switched off while the job was queued or running (D-C106). A read also returns it when the snapshot is `queued` or `running` and the runtime plan's scheduler is off (the emergency stop holds the job). Otherwise reads return the stored reason, which is set only at the end: `budget`, `providers` or `generation`.

POST, in this order (the first refusal wins; nothing is written or spent before step 10):

1. no session → 401
2. body invalid (zod, `.strict()`, unknown notice version, providers not exactly openai+perplexity) → 400 `VALIDATION`
3. limiter (`accountAndIpRules('monitoring-snapshot', …)`: 3 per account and 10 per IP per hour) → 429 `RATE_LIMITED`
4. `emailVerifiedAt === null` → 403 `EMAIL_NOT_VERIFIED`
5. profile not owned by the account → 404 `NOT_FOUND`
6. `marketLanguage: 'pl'` on a domain that is not `.pl` → 400 `VALIDATION` (`resolveMarketLanguage`)
7. domain claim exists for the profile's claim key → 409 `SNAPSHOT_DOMAIN_USED` with `{ claimedAt }` only (D-C93)
8. account claim exists → 409 `SNAPSHOT_USED`
9. profile has none of `industry`, `offerings`, `businessDescription` → 422 `PROFILE_INCOMPLETE`
10. `!plan.scheduler` (emergency stop) → 503 `SNAPSHOT_PAUSED`
11. one transaction under `pg_advisory_xact_lock(hashtext('visibility-snapshot-day'))`:
    - snapshots with the same `ipHash` created in the last 30 days ≥ 3 → 429 `SNAPSHOT_IP_LIMIT`;
    - snapshots for the same registrable domain in the last 30 days ≥ 3 → 429 `SNAPSHOT_DOMAIN_LIMIT` (D-C92);
    - snapshots created this UTC day ≥ `MONITORING_SNAPSHOT_DAILY_LIMIT` → 503 `SNAPSHOT_DAILY_LIMIT` with `retryAfter` (next UTC midnight);
    - D-C101 pre-check fails on either day row → same 503;
    - otherwise insert, in one transaction:
      - the account claim;
      - the domain claim (`snapshotId`);
      - the snapshot (`status 'queued'`, `expiresAt = now + 30 d`, envelope: subject `{name, domain, competitors}` from the profile, generation facts `{industry, region, offerings, targetAudience, businessDescription}` and the resolved market language, all captured now, plus the consent record);
      - the `MonitoringJob` (`kind 'visibility-snapshot'`, `dedupKey 'snapshot:<id>'`, `accountId`, `refId = id`).

      Response: 202 `{ snapshot }`. A unique violation on either claim (a competing POST between steps 7–8 and this transaction) maps to the 409 of steps 7/8, never to 500.

The job reads only the captured envelope, never the live profile, so an edit after POST changes nothing. Error bodies carry only the code and a friendly message. The IP and its hash are never returned or logged.

`ip-key.ts`: `HMAC-SHA256(SESSION_SECRET, 'snapshot-ip:' + prefix)`. The prefix is the IPv4 address or the IPv6 /56. `SESSION_SECRET` is already required, so there is no new env.

### 3.3 Job (`snapshot/snapshot-job.ts`)

- **Entitlement** (`queue/entitlement.ts`): the kind `visibility-snapshot` is judged by its snapshot row only.
  - Missing → `snapshot-missing`. Terminal → `snapshot-finished`.
  - Otherwise run, with no subscription check. Must return before `entitlement.ts:84`.
- **Steps** (each persisted, so a recovered lease resumes and never re-pays a finished step):
  1. `running`.
  2. If `questionsJson.questions` is empty: one generation call.
     - Model `models.draft`; `buildGenerationRequest` with the captured `GenerationSite`, count 12; keep the first 10 of `parseGeneratedQuestions`.
     - Spend scope `{kind:'snapshot'}`. The provider is `context.snapshotGeneration`. If that is absent, the snapshot fails with `generation` before any call (claims released, D-C102).
  3. For each question not yet in `resultsJson`: ask ChatGPT and Perplexity in parallel (`allSettled`).
     - Use `engines.ask` with `scope:{kind:'snapshot'}`, `cache:false`, `subject` from the envelope (§3.4).
     - `parseAnswer` uses the brand = captured name + domain, no aliases, tracked competitors from the captured list.
     - Extraction (`engines.extract` with the snapshot scope, `cache:false`) for business names and source domains.
     - Store only the aggregate per question (outcome, position, names ≤ 10 per answer, cited registrable domains), plus its answer and extraction cost (`answerCostMicroUsd`), and add it to the row's `costMicroUsd`. Raw text is dropped.
  4. Retries: at most one retry per item, and only after a failure the guard proved unbilled (D-C52). No re-ask on any result (single observation).
  5. **Every `SpendLimitReachedError` is caught inside the handler, whatever its limit (D-C89):**
     - in generation → `failed` / `budget`;
     - in asks → the remaining items become `no-answer` and the snapshot ends `partial` / `budget`, or `failed` / `budget` when nothing was answered.
     - Never deferred. Any other provider failure → the item is `no-answer`.
  6. Finish:
     - ≥ 1 answered item → `completed` (all 20 answered) or `partial` (`budget` or `providers`).
     - **0 answered** → `failed`. In the same transaction both claims are deleted **only when the summed answer and extraction cost is 0** (D-C102). A call settled at its bound (timeout, 5xx) keeps the claims and ends `failed` / `providers`. The row stays and counts toward the day, IP and registrable-domain limits.
  7. On the last allowed attempt (`job.attempts >= 3`), a thrown error first terminalizes the snapshot by rule 6, then rethrows. A read also treats a snapshot whose job is `failed`/`skipped` as `failed`.
- **Never saved into monitoring:** the handler writes only `VisibilitySnapshot` (and deletes claims). No `MonitoredSite`, `MonitoredQuestion`, `VisibilityRun`/`Answer`/`Result`, `ExtractionCache` or `MonitoringBudget` rows.
- **Engines:** Gemini and Claude are never asked. In QA the fake engines use the captured brand, so mention detection shows in live QA.

### 3.4 Engine seam (`runs/engines.ts`, additive only)

- `EngineAskInput` and `ExtractionInput` gain three optional fields. Absent means today's behaviour, byte for byte (existing run tests unchanged):
  - `scope?: MonitoringSpendScope`
  - `cache?: false`
  - `subject?: { name: string; domain: string }`
- `sendThroughRoad`'s `call` gains `scope?`. When it is set, that scope replaces the cadence-derived one at `:350-353`. Everything else on the road stays, in this order: consent check, redaction, input cap, `GeminiNoSearchProvider` outermost, limiter, guard.
- `extract` with `cache:false` neither reads nor writes `ExtractionCache`.
- `ai-factory.ts` fake source: `brandOf` uses `input.subject` when given, before the `VisibilityRun` lookup.
- `handler-types.ts`: `JobContext.snapshotGeneration?: AiProvider`. `scheduler/timers.ts` builds it with `createMonitoringProvider({ mode, models, limiter })`. The guard is applied inside `snapshot-ask.ts`, never in the factory.

### 3.5 View (`snapshot-view.ts`)

- `summary.perEngine`: `answered` = items with an answer; `mentioned` = items where the brand is mentioned.
- `namedInstead`: up to 5 businesses by number of answers naming them, excluding the brand. Names are trimmed to 80 characters with control and bidi characters stripped (PLAN-678 §5).
- `citedDomains`: up to 10 registrable domains by answers.
- The view never contains answer text, citation URLs (domains only), the requester's IP or consent. A canary test seeds a unique token in the fake answer text and asserts it is absent from the view JSON.
- Engine labels and model ids come from the stored answers.

### 3.6 Prices and FX

- `offers.ts`: `subscriptionOffers(plan, fx)` adds `fx` and `snapshotAvailable: plan.snapshot`.
- `creem-routes.ts`:
  - When `deps.monitoring?.enabled`, the router creates one `createFxCache({ fetch: deps.fxFetch ?? globalThis.fetch, now: deps.now, logger })`. It makes no request at construction.
  - `/billing/prices` passes `fx.current()`, which is synchronous and never awaits.
  - With monitoring off, no cache is created and **no outbound request is ever made**.
  - A failure inside the FX code can never take `plans` down (the same try/catch as `safeSubscriptionOffers`).
- `fx-cache.ts` (D-C96):
  - `current(): FxRates | null` returns `{uah, pln}`, each fresh (fetched ≤ 24 h ago) or null.
  - It starts a single-flight refresh when either currency is missing or fetched more than 23 h ago, and the last failure was ≥ 15 min ago.
  - Fixed https URLs, `redirect:'error'`, a body read capped at 64 KiB (read aborted beyond it), 3 s timeout.
  - NBU `exchangedate` (`dd.mm.yyyy`) is converted to ISO; NBP uses `rates[0].effectiveDate`. These dates are display only.
- `prices-monitoring.sample.json`: the `/billing/prices` `data` with `subscriptions` incl. `fx` (both rates) and `snapshotAvailable:true`, validated by the contract.

### 3.7 Retention (`retention.ts`)

Add the purge of `VisibilitySnapshotClaim` with `claimedAt < now − 730 days`, counted as `deletedSnapshotDomainClaimCount` (the new `MonitoringRetentionResult` field). The comment list at `retention.ts:5-15` gains both claim lines.

### 3.8 Tests (named files, key cases)

- `snapshot/snapshot.db.test.ts` (the PLAN.md list, through the service):
  - verified email required (403, nothing written);
  - one per account, also after the snapshot row is purged (create → clock +31 d → retention → POST another domain → 409 `SNAPSHOT_USED`);
  - one per domain globally: a second account with the same claim key (www, `m.`, port and trailing-dot variants) gets 409 `SNAPSHOT_DOMAIN_USED` with `claimedAt` and no other field, no row, no spend, its own account claim untouched;
  - IP limit (fourth snapshot from the same IPv6 /56 in 30 days → 429, as §3.2 says: three pass; another /56 passes);
  - registrable-domain cap (`a.`, `b.`, `c.example.com` pass, `d.example.com` → 429 `SNAPSHOT_DOMAIN_LIMIT`);
  - daily count (`MONITORING_SNAPSHOT_DAILY_LIMIT` reached → 503 with `retryAfter`);
  - USD sub-cap (snapshot day committed so that remaining < bound → 503, no claim);
  - **D-C101:** 20 snapshots queued and none run; POST 21 with a raised bound (pricier model) → 503 `SNAPSHOT_DAILY_LIMIT`, no claim; the same with the service day as the short row;
  - never saved into monitoring (counts of the eight monitoring tables unchanged after a completed job);
  - the job uses the envelope captured at POST: a profile edit after POST changes neither the questions' inputs nor the brand.
- `snapshot/snapshot-claims.db.test.ts`:
  - 6 concurrent POSTs from one account → exactly one 202;
  - 4 concurrent POSTs from four accounts on one domain → one 202 and three 409 `SNAPSHOT_DOMAIN_USED`;
  - **competing-claim seam:** a test hook inserts a domain claim (then, separately, an account claim) between the pre-checks and the transaction → 409, never 500, nothing else written;
  - **day-lock barrier:** a test hook holds transaction A after its count until B has started, limit 1 → exactly one created (the mutation "remove the lock" fails it deterministically);
  - 25 concurrent accounts with limit 20 → 20 created;
  - `a.example.com` and `b.example.com` both get claims (the mutation "registrable domain as claim key" fails it);
  - `shop1.prom.ua` and `shop2.prom.ua` do not share a claim.
- `snapshot/snapshot-job.db.test.ts` (fake engines, injected clock):
  - 10 questions × 2 engines asked; Gemini and Claude providers never built or called;
  - every reservation's scope is `{kind:'snapshot'}`, and the snapshot and service day rows grow while no `MonitoringBudget` row is created;
  - no `ExtractionCache` row;
  - a lost lease resumes without a second generation or a second ask of a finished question;
  - the snapshot cap is reached after 4 questions → `partial` / `budget`, the rest `no-answer`;
  - all providers fail pre-billing → `failed`, both claims deleted, a new POST succeeds at once (INT-8) (D-C102);
  - every ask times out and is settled at its bound → `failed` / `providers`, claims kept (D-C102);
  - **service cap reached during generation** → `failed` / `budget`, job `done` (not `deferred`, `notBefore` unchanged), claims released (D-C89, D-C102);
  - service cap reached during asks → `partial` / `budget`, job `done`, not deferred;
  - third-attempt throw → terminalized;
  - the job of a deleted account is `skipped`.
- `snapshot/snapshot-routes.db.test.ts` (HTTP on `createApp`):
  - 404 for all three routes with `MONITORING_ENABLED=false`, and with `MONITORING_SNAPSHOT_ENABLED=false`;
  - 401 without a session;
  - 400 on an unknown field, a wrong notice version, `['openai']` only;
  - **400 for `marketLanguage:'pl'` on a `.com` profile; 202 for `pl` on a `.pl` profile**;
  - 404 for a foreign profile and a foreign snapshot id;
  - 429 limiter on POST and the read limiter on `GET /:id`;
  - 503 `SNAPSHOT_PAUSED` with `MONITORING_SCHEDULER_ENABLED=false` (no claim written);
  - a snapshot queued before the stop reads `statusReason:'paused'` while the stop holds, and the stored row has none;
  - 422 `PROFILE_INCOMPLETE`;
  - the response never contains `ipHash`.
- `snapshot/snapshot-view.test.ts`: aggregation (`mentioned` counts, top 5 names without the brand, top 10 domains), the 80-character name trim, bidi stripping, the canary (no answer text, no URLs).
- `snapshot/snapshot-contract.test.ts`: the sample parses with `snapshotViewSchema` / `snapshotPostResponseSchema`; `prices-monitoring.sample.json` parses with the offers schema; an offers object without `fx`/`snapshotAvailable` still parses (D-C103).
- `snapshot/domain-key.test.ts`:
  - `www.`, `m.`, port, trailing dot, uppercase, IDN;
  - registrable domain with the private suffix section (`x.github.io` ≠ `y.github.io`).
- `snapshot/ip-key.test.ts`: IPv6 /56 groups, IPv4 exact, never the raw IP.
- `snapshot/snapshot-bound.test.ts`: the bound equals COSTS §9 within one answer for the default models, and a pricier `MONITORING_OPENAI_MODEL` raises it.
- `snapshot/snapshot-retention.db.test.ts`: snapshot purged at `expiresAt`, account claim kept, domain claim purged after 730 days, account deletion keeps the domain claim and removes the account claim.
- `queue/entitlement.snapshot.db.test.ts`: a snapshot job of an account with no subscription runs; a terminal snapshot → `snapshot-finished`.
- `queue/job-kinds-contract.test.ts` stays green (kind added on both sides).
- `runs/engines.snapshot-scope.test.ts`:
  - with `scope` the reservation scope is the snapshot one, and without it it is unchanged;
  - `cache:false` makes no cache read or write;
  - a Gemini request is still refused with the override present (the wrapper stays outermost).
- `billing-http/fx-cache.test.ts`:
  - no fetch when not created (monitoring off);
  - no fetch at construction; the first `current()` returns null and starts exactly one fetch; the next read gets the values;
  - one fetch for 50 reads within 23 h (single flight);
  - refresh after 23 h; a value fetched more than 24 h ago is null;
  - an NBP `effectiveDate` three days old (weekend), fetched an hour ago, is served;
  - NBU fails while NBP succeeds → `uah:null`, `pln` set;
  - malformed JSON and out-of-range rate → null;
  - a 3xx answer is refused (`redirect:'error'`);
  - a body over 64 KiB → null;
  - a 15-minute backoff after a failure;
  - 3 s timeout honoured;
  - NBU date conversion.
- `billing-http/creem-routes.prices.test.ts`:
  - monitoring off → `subscriptions:null` and the injected fetch never called, also when the app is built;
  - on with rates → `fx` present;
  - fetch throws → `fx:{uah:null,pln:null}` and `plans` unchanged;
  - `snapshotAvailable` follows `MONITORING_SNAPSHOT_ENABLED`.
- `monitoring/monitoring-disabled.integration.test.ts`: add the three snapshot routes.

### 3.9 Checks

- **verify** (diff and mutations). Each probe must fail a test:
  - drop the email check;
  - drop the account-claim insert;
  - use the registrable domain as the claim key (the `a.`/`b.example.com` case);
  - drop the registrable-domain cap;
  - remove the day lock (the barrier case);
  - drop the queued-snapshot term of D-C101;
  - swap the scope to `weekly-runs`;
  - let Gemini join the snapshot engines;
  - write `ExtractionCache`;
  - release claims after a billed answer;
  - keep claims after a zero-spend failure;
  - let a service-cap error escape the handler;
  - serve any content on a domain hit;
  - accept `pl` on a `.com` profile;
  - warm FX at construction;
  - fetch FX with monitoring off;
  - serve a value fetched 25 h ago;
  - follow a redirect.
- **review, money and API spend:**
  - no provider call without a reservation on the snapshot scope;
  - bound vs caps incl. queued snapshots;
  - claim release cannot be farmed;
  - the emergency stop covers snapshots;
  - no spend-limit error leaves the handler.
- **review, access:** profile ownership, foreign ids, a domain hit carries nothing but `claimedAt`, no IP or consent leak, limiter keys, the read limiter on polling.
- **Live QA:** §7.

---

## 4. WP 9b: web

### 4.0 Owned paths (literal)

New:
- `apps/web/src/MonitoringPricing.tsx`, `monitoring-pricing-copy.ts`, `monitoring-price-format.ts`, `use-monitoring-offers.ts`
- `apps/web/src/MonitoringLanding.tsx`, `monitoring-landing-copy.ts`
- `apps/web/src/MonitoringMethodology.tsx`, `monitoring-methodology-copy.ts`
- `apps/web/src/monitoring/VisibilitySnapshotPage.tsx`, `visibility-snapshot-copy.ts`, `snapshot-api.ts`, `MethodNote.tsx`, `method-note-copy.ts`
- `apps/web/src/styles/monitoring-public.css`
- the tests in §4.6
- `e2e/monitoring-public.spec.ts`

Modified:
- `apps/web/src/PricingPage.tsx` (mount the block after `PricingNotes`)
- `apps/web/src/Pricing.tsx` and `apps/web/src/PaymentTrust.tsx` (append the static reference date to the one-time UAH estimate after hydration, only while monitoring offers are present, D-C96)
- `apps/web/src/AuditMethodology.tsx` (mount the hydrated block after the existing list)
- `apps/web/src/app-routes.ts` (screen `monitoring-landing`, path constant, `readInitialRoute` before the `/monitoring` prefix check at `:335`)
- `apps/web/src/App.tsx` (render the landing)
- `apps/web/src/monitoring/MonitoringRoutes.tsx` (view `snapshot` in `monitoringViewFor`, render the page)
- `apps/web/src/monitoring/SiteDashboard.tsx` (one line: `<MethodNote>`)
- `apps/web/src/PricingPage.test.tsx`

Must not touch: `deploy/**`, `prerender-golden.json`, `public-prices.ts` (read through it), `payment-trust.ts` (the reference stays), `monitoring/subscription-api.ts` (extend its type locally), `apps/api/**`, `packages/**`, `docs/**`.

### 4.1 Hydration rule (D-C95, D-C104)

- `use-monitoring-offers.ts` keeps the offers in state set **inside an effect** from `readPageLoadPrices()`. The first client render therefore returns `null` even if the shared read has already resolved.
- It stays `null` while `subscriptions` is null or no tier has `availableMonthly || availableAnnual`.
- `MonitoringPricing`, `MonitoringMethodology` (on `/checks`) and the one-time rate-date suffix render `null` (no element) in that state, so the prerender and the hydration pass are unchanged.
- Local type `MonitoringOffers = SubscriptionOffers & { fx?: FxView | null; snapshotAvailable?: boolean }`, mirroring §3.1 by hand. A test parses `prices-monitoring.sample.json`. An absent `snapshotAvailable` means false.

### 4.2 Pricing block (`/pricing`)

- **Heading:** "AI visibility monitoring". Lead: the brief's positioning line ("Why ChatGPT does not recommend your business, and what to fix").
- **Monthly / annual switch:**
  - `role="radiogroup"`, keyboard operable;
  - annual shows "2 months free" only by D-C97;
  - a period whose product is unavailable is hidden, and a tier with neither period is hidden.
- **Three cards (Monitor, Pro, Agency)**, all numbers from the offer:
  - price per month, or per year with its monthly equivalent;
  - sites; tracked questions;
  - weekly: ChatGPT and Perplexity with web search, Gemini "model knowledge, no search", over N questions;
  - monthly: the remaining questions; Claude with search on N priority questions (only when `claudeQuestions > 0`);
  - competitors per site;
  - monthly full scan Basic/Complete per site;
  - report: none / PDF / PDF with your branding;
  - Agency: "+ extra site" price from `extraSite`.
- **FX:**
  - under each price, `≈ ₴… (NBU, <date>) · ≈ zł… (NBP, <date>)` from `monitoring-price-format.ts`;
  - the shared note "Prices are set in USD. Your bank or the payment page may show the amount in your currency.";
  - a currency with a null rate is omitted;
  - the one-time card and payment-trust estimates get "(NBU, 23.12.2026)" from `UAH_REFERENCE.date` after hydration (D-C96).
- **Terms lines:**
  - no trial: free snapshot instead (CTA only when `snapshotAvailable`);
  - monthly refund within 14 days of the first payment;
  - annual refund for unused months;
  - upgrade at once with a prorated charge;
  - downgrade from the next period;
  - cancel any time, access to the end of the paid period;
  - link to the terms anchor.
- **CTAs:**
  - each card goes to `/monitoring/subscription` (sign-in first, existing return flow, no preselect);
  - "How it works" goes to the landing;
  - "Free snapshot" goes to `/monitoring/snapshot`.

### 4.3 Landing (`/monitoring/ai-visibility`, public)

Sections, using existing components and tokens only:
1. Positioning and the chain monitoring → diagnosis → actions → visible change.
2. What you get (dashboard, competitors, sources and local directories, weekly health check, what to fix, digest and alerts by email or Telegram, monthly report).
3. Who it is for (agencies first, owners second).
4. The pricing block (the same component).
5. How we measure (`MonitoringMethodology`, anchor `#method`).
6. Free snapshot CTA.

With `subscriptions === null` the page renders the app's existing not-found screen. `document.title` is set per language. No analytics events are added.

### 4.4 Snapshot page (`/monitoring/snapshot`, cabinet view)

States, each with copy in en/uk/ru:
- loading;
- email not verified (existing resend-verification action);
- available: pick an own site profile (existing profile list API; "Add a site" goes to the profiles screen), market language (uk/en, ru as an option, pl only for `.pl`), the consent checkbox naming OpenAI and Perplexity with the notice link, submit with a double-submit guard;
- queued/running: poll `GET /monitoring/snapshot/:id` every 5 s, stop after 15 min with a "still working, come back later" line; `role="status"`; `paused` shows "paused for maintenance, it will continue";
- completed and partial (reason line: budget → "our daily limit for free snapshots was reached; N of 10 questions were asked", providers → "some assistants did not answer");
- failed:
  - claims released (the state read shows `accountClaimed:false`) → "nothing was asked; you can ask for a new one at once (the daily, address and registrable-domain limits still apply; INT-8)";
  - claims kept → "the assistants did not answer; this snapshot is used";
- used (`SNAPSHOT_USED`): shows the own snapshot if kept;
- domain used (`SNAPSHOT_DOMAIN_USED`): "this domain already had a free snapshot on <date>", with no content and a subscribe CTA;
- IP or domain limit, daily limit, paused ("try again after <time>");
- incomplete profile (link to edit the profile).

The result shows:
- summary per engine ("mentioned in X of N ChatGPT answers");
- the question × engine table (mentioned, position, no answer), with long Ukrainian questions wrapping;
- named instead (≤ 5);
- cited domains (≤ 10, as text);
- the single-observation note ("one answer per question and assistant on <date>; answers vary; a subscription asks every week and shows the trend");
- subscribe CTA.

When `snapshotAvailable` is false, or GET answers 404, the page says the free snapshot is not available now and links to pricing.

### 4.5 Methodology block and cabinet line

- `MonitoringMethodology` holds the copy points of §5. It is mounted on `/checks` (hydrated) and on the landing.
- `MethodNote` (cabinet, one line under the dashboard heading): "We ask your questions through the official APIs of AI assistants with web search, without personalisation, from the EU. We show the trend and the share of mentions, not an exact copy of what a particular person sees." It links to `/monitoring/ai-visibility#method`.

### 4.6 Tests (named files, key cases)

- `apps/web/src/MonitoringPricing.test.tsx`:
  - `subscriptions:null` → renders nothing (container empty) and the one-time cards unchanged;
  - three tiers from the sample;
  - annual switch and "2 months free" only when annual = 10 × monthly (a sample variant without it shows no claim);
  - unavailable periods and tiers hidden;
  - FX: both rates → `≈ ₴` (rounded to 10) and `≈ zł` (rounded to 1), each with its own source and date; `uah:null` → only zł; `fx` absent or null → USD-only note;
  - one-time estimates show the reference date only while offers are present;
  - the wording never contains "charged in USD";
  - no trial wording present;
  - snapshot CTA only with `snapshotAvailable: true` (absent → none);
  - Agency extra-site price from the offer.
- `apps/web/src/monitoring-pricing-copy.test.ts`:
  - en/uk/ru key parity across `monitoring-*-copy.ts`;
  - no money in copy: a number directly next to a currency sign or code (`$`, `USD`, `₴`, `грн`, `zł`, `PLN`, either side, optional space) fails;
  - so does any tier price (29, 79, 249, 15, 290, 790, 2490, 150) in a price context ("per month", "/mo", "на місяць", "в месяц", "per year");
  - other numbers (25 questions, 14 days, 12:00 UTC, 12 months) are allowed.
- `apps/web/src/monitoring-price-format.test.ts`: rounding, grouping with a non-breaking space, the uk/ru suffixes, date formatting per language.
- `apps/web/src/PricingPage.test.tsx` (modified): the block appears after the stubbed prices resolve; absent with `subscriptions:null`.
- `apps/web/src/monitoring-hydration.test.tsx` (D-C104):
  - `hydrateRoot` over the prerendered `/pricing` and `/checks` HTML from `staticPublicFiles` (en, uk, ru) with `onRecoverableError` failing the test;
  - prices stubbed as already resolved with offers before hydration;
  - after the effect the block appears;
  - with `subscriptions:null` nothing changes.
- `apps/web/src/checks-prerender-monitoring.test.ts`: the `/checks` prerender in en/uk/ru contains none of the monitoring methodology copy strings (read from `monitoring-methodology-copy.ts`).
- `apps/web/src/MonitoringLanding.test.tsx`: renders sections and `#method` with offers; not-found with `subscriptions:null`; CTA paths.
- `apps/web/src/MonitoringMethodology.test.tsx`, the copy-truth test, for every language:
  - mentions web search, "without personalisation", the EU, trend and share, Gemini without search, Claude monthly, the Telegram digest;
  - contains no "guarantee", no promise for llms.txt or FAQ markup, no "you are not listed on", and no "one search per question" for Perplexity.
- `apps/web/src/monitoring/VisibilitySnapshotPage.test.tsx`:
  - every state of §4.4, from the sample and its variants;
  - consent unchecked → submit disabled;
  - pl offered only for `.pl`;
  - polling stops on a terminal status and after 15 min (fake timers awaited, never raw timer races);
  - the domain-used state shows the date and nothing else of a snapshot;
  - 404 → unavailable copy;
  - no raw text rendered.
- `apps/web/src/monitoring-landing-route.test.ts`:
  - `/monitoring/ai-visibility` → screen `monitoring-landing` (no sign-in);
  - `/monitoring/snapshot` → screen `monitoring`, view `snapshot`;
  - other `/monitoring/*` unchanged;
  - `nginx-spa-routes.test.ts` stays green unchanged.
- `apps/web/src/monitoring/MethodNote.test.tsx`: the copy and the link.
- Unchanged and green: `monitoring/monitoring-prerender-golden.test.ts` (pins **not** regenerated), `monitoring/monitoring-nav.test.tsx`.
- `e2e/monitoring-public.spec.ts` (API stub, typed against the samples):
  - pricing with `subscriptions:null` shows only one-time cards;
  - with offers shows the block → landing → sign-in → snapshot → created → completed result;
  - a second account on the same domain sees "already had a free snapshot";
  - viewports 360 and 1440.

### 4.7 Checks

- **verify:**
  - render the block without the null guard, or read offers synchronously in render → golden, hydration and "never mentions monitoring" fail;
  - hardcode a price next to `$` → the copy test fails;
  - show "2 months free" unconditionally → the test fails;
  - drop the consent check → the snapshot test fails.
- **review (access and copy):**
  - no snapshot CTA when unavailable;
  - the landing is not reachable with monitoring off;
  - every methodology sentence checked against §5 and PLAN-678 §3 I.
- **design** (independent reviewer, rendered PNGs at **360, 768, 1440**, en/uk/ru):
  - surfaces: pricing block (monthly and annual), landing, snapshot page (available, running, completed with long brand and long uk questions, partial, failed, domain used), `/checks` methodology block, the cabinet method line;
  - criteria: no horizontal scroll or clipped text, targets ≥ 44 px, AA contrast, focus visible, empty and error states clear, existing tokens only, no new visual language (SLOP lens);
  - verdict per SYSTEM / INTERACTION / ACCESSIBILITY / SLOP / VISUAL;
  - PNGs in `docs/monitoring/evidence/p9/`.
- **Live QA:** §7.

---

## 5. Methodology copy points (9b writes them in en/uk/ru; 9c's DRAFTs say the same)

Each point is true of the code at `43d15b66`. A sentence that cannot be checked against code or FACTS is not written.

1. **How we ask.** Your questions go to the assistants' official APIs, never their consumer apps, with web search for ChatGPT, Perplexity and Claude. Each question is one request per assistant. ChatGPT and Claude run we ask for a single web search (a provider can run more; OWNER-QUEUE 25) per answer. Perplexity uses its fast search mode (D-C98, an explicit deviation from PLAN.md §8 "1 search per question").
2. **No personalisation.** No account, history or location is attached beyond what your question says. Requests are sent from our servers in the EU.
3. **Trend and share, not a copy of one person's screen.** Answers vary between runs and between people. We show the share of answers that mention you over the last 4 ISO weeks (UTC), share of voice against competitors, position and trend, each with its assistant and dates.
4. **Stability.** A weekly answer that flips compared with last week is asked once more and the majority counts; a flip that could not be rechecked is marked "unconfirmed". Monthly results and the free snapshot are single observations and are labelled so. A change of the assistant's model is marked on the chart.
5. **Gemini without search.** Gemini answers from model knowledge without web search, because Google's terms forbid storing or analysing search-grounded results. It has its own panel and is not in the headline.
6. **Claude monthly.** On Pro and Agency, Claude with search answers your priority questions once a month (25 on Pro, 100 on Agency, read from the offer, never literal). The remaining questions run monthly on the weekly assistants.
7. **Headline.** "AI visibility" = ChatGPT + Perplexity (D-C14).
8. **Weekly site health check** (PLAN-678 §3 H): public pages only, home plus up to 10 key pages, at most 25 requests, no assistant engines. Response time is measured weekly from our check location. A check that was blocked says our check was blocked, not that the site is down (§3 I.8).
9. **Notifications.**
   - Alerts by email and Telegram for site-health problems.
   - A weekly digest on Monday at 12:00 UTC by email, and also in Telegram when the chat is linked and both the Telegram switch and the digest are on. Unsubscribing from the digest stops both (D-C83).
   - Email and Telegram carry your site, numbers, dates, your own question texts and links into the app. They never include answer text, names of other businesses or cited addresses. Only the email digest may name directories from our own catalogue list; Telegram never does (D-C63, D-C84; telegram/digest-message.ts:1-6). Those are shown in the app and the PDF.
10. **What to fix and drafts** (§3 I 1, 2, 5, 7):
    - drafts are suggestions to check before publishing;
    - llms.txt is a proposed convention no assistant has confirmed using;
    - FAQ markup comes with no rich-result promise;
    - before/after numbers are dated, show n, and never claim cause.
11. **Directories** (§3 I.3): "not seen in answers", never "you are not listed".
12. **Monthly full scan** (§3 I.6): "Subscription monthly scan: up to N assistant requests, 1 search each".
13. **Not measured:** Google AI Overviews / AI Mode (no official API).
14. **Data** (*amended after council review*): "Answer text is kept 12 months, numbers longer. Deleting your account deletes your monitoring data; what is kept after deletion is listed in the privacy policy." (Kept after deletion: snapshot domain claims, payment-provider requests, deletion tombstones.)

---

## 6. WP 9c: legal DRAFT documents

### 6.0 Owned paths (literal)

New only: `docs/monitoring/legal/PRIVACY-DRAFT.md`, `docs/monitoring/legal/TERMS-DRAFT.md`, `docs/monitoring/legal/SUBPROCESSORS-DRAFT.md`.
Must not touch: `apps/web/src/legal/**` (D-C17), any code, other docs (the orchestrator edits OWNER-QUEUE and PROGRESS).

Each file opens with `DRAFT. Not published. Publishing is the owner's step (OWNER-QUEUE 14).` It is written as a change list against the current pages: section of `PrivacyPolicy.tsx` / `TermsOfService.tsx` → proposed text (en, with uk and ru), so the owner can apply it.

### 6.1 PRIVACY-DRAFT.md: required content

- **Purposes and bases.**
  - Contract: running the subscription.
  - Consent: sending questions to the chosen AI providers, recorded at checkout and for the snapshot.
  - **Legitimate interest:** names of businesses, sole proprietors (FOP) and doctors that appear in assistant answers and in competitor lists, used only to show the customer who is recommended.
- **Retention, concrete terms**, matching `MONITORING_RETENTION_DAYS` (`apps/api/src/monitoring/retention.ts:25-33`) and D-C94:

  | Data | Kept for |
  |---|---|
  | answer text, citations, extracted names | 12 months from the answer, then emptied while counts stay |
  | **aggregates** (results, mentions, positions, shares, trends) | while the subscription is active, and **12 months after it ends or the site is removed**; deleted at once with the account |
  | health-check data from public pages | 12 months |
  | drafts | 12 months |
  | alert and notification records | 90 days after sending (failed or skipped: 90 days from creation) |
  | finished queue records | 30 days |
  | Telegram chat id and username | until unlink or account deletion |
  | unsubscribe tokens | until account deletion |
  | monthly grant scans | 365 days |
  | free snapshot | 30 days |
  | snapshot IP hash (IPv6 /56 prefix) | 30 days with the snapshot |
  | snapshot account claim | until account deletion |

  **Kept after account deletion** (a separate list, matching §5 point 14):

  | Data | Kept for |
  |---|---|
  | snapshot domain claim | domain and date only, no account link; 24 months |
  | payment-provider cancel/refund requests | settled + 90 days, at most 180 days (PLAN §15) |
  | deletion tombstones | SHA-256 of checkout references, 30 days |

- **Snapshot sharing:** a snapshot's result is shown only to the account that made it. Another account learns only that the domain already had a snapshot, and its date (D-C93).
- **Providers:**
  - OpenAI: abuse logs up to 30 days.
  - Anthropic: commercial terms, no training.
  - Google Gemini: without search in monitoring.
  - Perplexity: output shown only inside our app; does not train on API data; zero retention not default.
  - Telegram: when linked.
- **Correction carried from OWNER-QUEUE 1:** discovery questions of one-time scans use web search for Claude and ChatGPT, not for opt-in Gemini (`PrivacyPolicy.tsx` ~755, ~833; `i18n.ts` ~912; `faq-copy.ts` ~208; `checks-copy.*.ts` ~158), listed as text changes.
- **Rights:** deletion through account deletion (immediate cancel at the payment provider first, D-C1 Q7).
- **FX:** rates are fetched from NBU and NBP. No personal data is sent.

### 6.2 TERMS-DRAFT.md: required content

- Tiers and limits as in `tiers.json` (quoted with "values as configured at launch").
- Prices in USD; local-currency display by the bank or payment page possible (FACTS A.10).
- Annual billing = 2 months free.
- Automatic renewal; renewal reminder for annual plans 15–45 days before.
- Cancellation at the end of the period; resume until then.
- Refunds:
  - monthly within 14 days of the first payment of the customer's first subscription, all payments of that period incl. proration;
  - annual pro rata for unused months, handled manually;
  - the one-time-scan credit is not offered (D-C11);
  - a full refund ends access at once and voids that period's monthly scans.
- Upgrade at once with a prorated charge; downgrade from the next period, surplus sites and questions paused, never deleted.
- Non-payment: 7 days of grace, then monitoring pauses and data is kept.
- EU express consent to start the service immediately (withdrawal right).
- No trial; the free snapshot rules:
  - one per account and per domain, the domain blocked for 24 months;
  - IP, registrable-domain and daily limits;
  - a single observation;
  - the result is shown only to the account that made it.
- No ranking or recommendation guarantee; methodology limits as in §5.
- Account deletion forfeits remaining paid time.

### 6.3 SUBPROCESSORS-DRAFT.md: required content

A table with name, purpose, data sent, location/terms link, and since when:

| Subprocessor | Use |
|---|---|
| OpenAI | ChatGPT answers with search; extraction; question generation; FAQ drafts |
| Perplexity | answers with search |
| Google | Gemini without search |
| Anthropic | Claude monthly with search; one-time scans as today |
| Telegram | alerts and digest; chat id, username, message text |

- Existing processors are listed unchanged with a pointer (Creem, Resend, Hetzner, analytics as the current policy says).
- NBU and NBP are listed under "public data sources, no personal data sent".

### 6.4 Checks

- **review (legal/facts):** every term and number is compared with the code and with PLAN §15, PLAN-678 §3 H and §5 here. A mismatch is a finding with file:line.
- **verify:** the three files exist, start with the DRAFT line, and nothing outside `docs/monitoring/legal/` changed.

No design or live QA.

---

## 7. Live QA (after 9a, 9b and 9c merge; local harness, synthetic data, fake providers)

Environment:
- `MONITORING_ENABLED=true`, `MONITORING_SNAPSHOT_ENABLED=true`, `MONITORING_PROVIDERS=fake`;
- `MONITORING_SNAPSHOT_DAILY_LIMIT=3` and a low `MONITORING_SNAPSHOT_DAILY_USD_CAP` for the limit cases;
- seeded verified and unverified accounts with profiles (long brand, long uk facts, a `.pl` profile, www/`m.` twins, three subdomains of one registrable domain).

Scenarios, with screenshots in `docs/monitoring/evidence/p9/`:
1. Kill switch: all flags unset →
   - `/pricing` byte-equal to the pinned prerender;
   - `/billing/prices` has `subscriptions:null`;
   - the snapshot routes 404;
   - the landing shows not-found;
   - no FX request appears in the server log.
2. Pricing with offers: three tiers, monthly/annual, FX line with rate dates. The first read after boot is USD only, the next has rates. Real NBU/NBP fetch from the dev machine; "not measured" if offline.
3. Snapshot happy path end to end through the worker:
   - the result shows mentions for the seeded brand, named instead and domains;
   - DB check: no monitoring rows created, ledger rows only on the snapshot and service days.
4. Abuse:
   - second snapshot on the same account (409);
   - www twin from another account (409 with date only, no content);
   - IP limit, registrable-domain cap, daily count;
   - queued snapshots against the USD cap (D-C101), and USD sub-cap → partial;
   - scheduler stop → 503, and `paused` on a queued snapshot;
   - unverified → 403;
   - `pl` on `.com` → 400.
5. Failure:
   - fake script `failures` with every item pre-billing → failed, claims released, retry next (clock) day succeeds;
   - every item settled at its bound → failed, claims kept;
   - service cap during generation → failed/budget, not deferred.
6. Methodology on `/checks` (hydrated) and the landing `#method` in en/uk/ru; cabinet method line.
7. Retention: clock +31 days → snapshot gone, account claim kept; +731 days → domain claim gone.

Real-answer parsing stays "not measured" until OWNER-QUEUE 23.

---

## 8. Owner items to add (the orchestrator edits OWNER-QUEUE)

- **36. Enabling the free snapshot.** Keep `MONITORING_SNAPSHOT_ENABLED=false` until item 23 (paid capture) passed and monitoring runs on real providers. Then enable it with the default caps ($5/day, 20/day) and read the owner alerts in the first week.
- **37. Landing address and indexing.**
  - The landing is `/monitoring/ai-visibility` (client-rendered, no nginx change, D-C87).
  - `/monitoring/*` has no `X-Robots-Tag`, so the cabinet and the landing answer 200 even with the flag off (soft 404, as the cabinet does today).
  - The landing cannot rank until it is prerendered. Keep it out of the sitemap.
  - Later changes:
    - a top-level address, a robots header for `/monitoring` (nginx);
    - a prerendered landing (changes the prerender pins);
    - a home-page teaser or a public nav link (also changes the pins).
- **38. Sharing snapshot results across accounts (opt-in, D-C93).** Today another account adding a claimed domain sees only "already had a free snapshot on <date>". Serving the first result to others, as PLAN.md §7 first proposed, would show the first customer's questions, brand and the businesses named instead. Turn it on only if you accept that; it is a code change plus privacy and terms text.
- **39. Outbound rate requests.** Production calls `bank.gov.ua` and `api.nbp.pl` (no key, at most once a day, only with monitoring on). If an egress rule blocks them, pricing shows USD only. Nothing else breaks.
- **40. Two UAH figures on /pricing.** The one-time cards keep the static NBU reference of 2026-12-23 (`payment-trust.ts`); with monitoring on it now shows its date. The monitoring block uses the daily rate with its own date. Aligning them changes the prerender and is a separate change.
- **41. Domain claims can be taken by anyone (D-C92).** A verified account can add any business's domain as a profile and use that domain's free snapshot, blocking it for 24 months. The owner of the domain then gets no free snapshot. Accepted for launch. If it happens, the manual fix is a production DB delete of that one `VisibilitySnapshotClaim` row (asks first, like any prod write). A domain-ownership check is a later option.
- **14 (update).** The three DRAFT files exist. They include the OWNER-QUEUE 1 copy corrections, the "kept after deletion" list and the snapshot rules.

---

## 9. Order, slots and merge

- 9a, 9b and 9c start together (three slots). 9a's first commit (contracts + samples) is merged into 9b's branch before 9b writes sample-based tests.
- Merge order: 9a → 9b → 9c (9c is docs only, any time). After each merge: `git merge origin/main`, push, wait for CI on the latest SHA (prod stage, no `[skip ci]`).
- No package edits a file owned by another, and none touches `schema.prisma`, migrations, `apps/api/src/index.ts`, `.github/workflows/*`, `deploy/**` (nginx and Caddy included), release or rollback scripts, or the prod compose file.
- New environment variables: none. The PR description lists the existing snapshot variables and their defaults.
- Each package gets at most three fix rounds. A package still failing is merged dark (9a: D-C100) or recorded as blocked with an honest note.
- After 9: QA-REPORT.md and the PR description (PLAN.md "QA + PR"). The PR "Not finished" section gains nothing from package 9 unless D-C100 applies. The PR records the deviations D-C87 (no nginx edit), D-C93 (no cached results) and D-C98 (Perplexity wording).

## 10. Merge records (2026-12-28)

### 9a merged after 3 fix rounds (verify PASS, review approve)

- Cost per snapshot at the bound $0.23915; 20 a day $4.78 of the $5 cap. A takeover while a question is in flight re-asks it, so one snapshot can cost more than the bound (measured $0.26); the day caps still hold. PR note.
- The IP hash uses a subkey derived from `SESSION_SECRET`, or from `INTEGRATION_ENCRYPTION_KEY` when it is unset. Setting `SESSION_SECRET` later changes the key and resets address counts for up to 30 days (OWNER-QUEUE 43).
- `recoverExpiredJobs` (queue/job-store.ts:178-193) and the domain-cap count (snapshot/claim.ts:73) compare Dates bound in raw SQL against UTC `timestamp` columns, correct only while the database session is on UTC (OWNER-QUEUE 42). Pre-existing; follow-up.
- To INT-8: `saveProgress` transaction timeouts; the abort-guard comment; a test for a takeover between the generation save and the first mark.

### 9b merged after 3 fix rounds (D-C105)

- To INT-8: copy for a finished snapshot with `statusReason: 'paused'`; the en /pricing description pin; landing Retry focus.
- Already on main, not changed here: public menubar and language button focus rings (base.css:3421), the "Start with Complete" ring on the dark card, older in-text links in light /checks panels, header buttons on the blue desktop, landing lede and footer contrast. Follow-up.
- /faq still prerenders "Is this a subscription? No… Nothing renews" while monitoring is on (owner item: changing it moves prerender pins).
- The /pricing JSON-LD name keeps the one-time title after load.

### INT-8 merged after 3 fix rounds (verify PASS, review approve)

- Snapshot page copy for paused, kept, released, budget and partial endings; the next-day block was removed because the API frees claims at once; monthly-scan limit lines (web and PDF) no longer claim a search count; directory marks described as the code decides them.
- `apps/api/src/monitoring/db-time.ts` converts every Date bound in raw SQL to UTC. No raw Date bind is left in apps/api/src (checked across 504 files).
- Carry-over: the comment at packages/contracts/src/monitoring-reports.ts:90 still quotes "1 search each".

### INT-9 merged after 2 fix rounds (verify PASS, review approve)

- **D-C109 (orchestrator, 2026-12-29):** round 2 was a one-line change that the round-1 verifier had already written and tested in its own copy (319/319). It was merged without a separate re-verify; the author's full web suite (6765) and e2e (81) passed, and CI checks the merged result. *Reason:* the checker, not the author, wrote and proved the fix.
- Carry-overs: a retry after a failed Google sign-in loses every deep link (already on main); under StrictMode only, a pending-tour Google return to non-monitoring screens ends on My sites; a Partial scan shows the score verdict "Completed" (already on main); with every ask answered 429, the provider back-off keeps a snapshot running for minutes.

### INT-10 merged after 1 fix round (verify PASS, review approve-with-changes)

- Found while writing the PR description: `MONITORING_SCHEDULER_ENABLED=false` did not stop on-demand question generation or FAQ drafts. Both now refuse with 409 `MONITORING_GENERATION_HELD` before any slot, reservation or call; a foreign site or action still answers 404 first.
- **D-C110 (orchestrator, 2026-12-29):** the free draft kinds (structured data, llms.txt) are refused under the stop too. *Reason:* one rule for the customer and one message, and no paid kind can slip through a kind check; nothing is lost, as refusals use no allowance.
- `.env.example` now says the flag is read at boot and that there is no graceful shutdown; downgrade lead default shown as 72.
- Carry-overs: the actions panel still offers draft buttons while held (the dialog explains); the snapshot hold is 503 while this one is 409; a graceful shutdown handler does not exist (outside monitoring).

### INT-11 merged after 2 fix rounds (verify PASS, review approve-with-changes, live QA PASS)

- /faq "Is this a subscription?" uses the /pricing rule (`useMonitoringOffers() !== null`): one-time answer while monitoring cannot be bought, monitoring answer once offers load; FAQPage JSON-LD follows the visible text. All 113 prerendered HTML files are unchanged apart from asset names.
- **D-C111 (orchestrator, 2026-12-29):** on /faq the monitoring answer's last paragraph points to "Payment terms" on the Pricing page (`faqLastParagraph`), instead of "in the monitoring block", which is not on /faq. *Reason:* a pointer must lead somewhere on the page it is read on; a test keeps both endings on one stem.
- **D-C112 (orchestrator, 2026-12-29):** round 2 added tests only (language switch, failed prices read, settled negatives, stem check) and was merged without a separate re-verify; the author's mutation of the microtask failed the new test, and live QA ran on the merged result. *Reason:* no production code changed after the PASS verify.
- Carry-overs: crawlers without JavaScript read the one-time answer; /faq reads /billing/prices with monitoring off too; other FAQ answers about one-time scans do not mention monthly scans.

### INT-12 merged at once (verify PASS, review approve, live QA PASS)

- The extra-sites purchase shows the plan checkout's AI provider notice (shared `SubscriptionAiNotice`), before the payment button, en/uk/ru. The plan checkout renders byte-identically.
- **D-C113 (orchestrator, 2026-12-29):** the plan's cancel and refund lines are not added to the extra-sites form. *Reason:* add-on refunds follow the plan (refunds.ts, payment-refund.ts), so the plan wording would be wrong there; OWNER-QUEUE 15 carries it.
- Carry-over: default paragraph gaps in the extra-sites form (25px against 12px); cosmetic, fix suggested in the PR description.

