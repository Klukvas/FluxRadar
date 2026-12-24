# Package 5 — split into work packages (v2)

v2, 2026-12-23: council applied (architecture auditor, money auditor; both approve-with-changes). Decisions D-C34…D-C56 are in `plan-5-decisions.md`, ready for PLAN §3. The money LOWs L1–L7 are assigned in §6.
Source: PLAN.md v3 §8 "Package 5" (+ carried notes), §10–13, §16, §17, D-C4/C17/C19/C20/C21/C23/C24/C26; COSTS.md v3; BRIEF.md; PROGRESS.md (2a, 2b, 2c, int, 2d, 3, 4 merged). Code read on `feat/monitoring-subscription` at be85cf84.

## 0. Rules for every work package

- **Cost.** Worst billing month ≤ 30% of annual/12. Recheck after v2: Monitor $6.67 (27.6%), Pro $18.58 (28.2%), Agency $49.90 (24.0%), extra site $1.37 (11.0%). These are unchanged because every v2 change only lowers or bounds spend: floor pools ≤ the ceil pools of COSTS §3, run cap ≤ the cadence bound, rotation capped at the tier's rotation count, and the input allowance changes validation, not bounds. The account `MonitoringBudget` rows stay the guarantee.
- Every provider call (first answer, retry, re-ask, extraction) goes rate limiter → `withSpendGuard` → `DbSpendLedger`. No bare provider anywhere in `runs/`.
- Gemini is never sent `webSearch` in monitoring: the request builder never sets it, `engines.ts` throws before sending if it is set, and each has a test.
- Per-answer bounds on the built requests = COSTS §3: ChatGPT 13,100; Perplexity 9,400; Gemini 11,300; Claude 62,000; extraction 650 micro-USD (test).
- **No wall clock.** Every module in `runs/`, `metrics/`, `sources/` and `dashboard/` takes `now: () => Date` (D20). `scheduler/no-wall-clock.test.ts` guards those directories (5c owns the guard change).
- **No real providers in production** until the owner capture has recorded actual usage against the bound per engine (D-C41; an OWNER-QUEUE item to add).
- **Not changed by any package 5 work package:** `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/`, every `package.json`, `pnpm-lock.yaml`, `apps/api/src/monitoring/config.ts`, `.env.example`, `apps/api/config/monitoring/tiers.json`, `apps/api/config/monitoring/ai-prices.json`, `packages/contracts/src/index.ts`, `apps/api/src/monitoring/queue/job-store.ts`, `apps/api/src/monitoring/queue/worker-loop.ts`, `apps/api/src/test-utils/monitoring-seed.ts`, `apps/api/src/monitoring/questions/store.ts` (imported, not edited), `packages/ai/src/openai-provider.ts`.

## 1. Schema

**No schema change** (D-C34). All the columns exist: `VisibilityRun.plannedAnswers / completedAnswers / extraRequestsUsed / extraRequestsCap / costMicroUsd / modelIdsJson`, `VisibilityAnswer`, `VisibilityResult`, `ExtractionCache`. The per-run cap and the counters use existing columns (D-C35, D-C38). The "settled marker" LOW is closed by the P2028 pin and a test. The 2d "sending marker" stays accepted.

## 2. Packages

| Id | Goal | Owned paths | Depends on | Parallel with |
|---|---|---|---|---|
| 5a | Engines, Perplexity Agent adapter, per-request input allowance, caps, parsing, brand-independent extraction, fake engines + scripts, fixtures, capture script | 25 | working branch | 5c, 5f, then 5d |
| 5b | `visibility-run` handler on; run plan, settle, run cap and counters in the ledger, ledger LOWs, QA clock/seed | 17 (+1 hand-over) | 5a merged | 5c, 5d, 5f (≤ 3 open) |
| 5c | Metrics, sources, local directories, dashboard + question-detail API, results contract, samples, wall-clock guard | 26 | 5a first commit (answer-json) before metrics | 5a, 5f, then 5d |
| 5d | Site dashboard, question detail, chart, panels, routes, e2e journey | 16 | 5c first commit (contract + samples) | 5a, 5c, then 5b |
| 5e | `dashboard-from-runs.db.test.ts`: real runs on fake engines → dashboard numbers | 1 | 5b and 5c merged | 5d (if still open) |
| 5f | Carried UI items (D-C26, package-4 LOWs), sites row link, focus flake fix (first commit) | 13 (+1 conditional) | working branch | 5a, 5c |

**Start order (at most 3 developers at once):**
1. Start **5a, 5c and 5f** together. 5a's first commit = `runs/answer-json.ts` + its test; it is merged into 5c's branch before 5c writes metrics. 5c's first commit = the contract + both sample JSONs. 5f's first commit = the `QuestionsScreen.focus` flake fix.
2. **5d** starts in the first slot that frees up. 5f is the smallest of the three, so it is expected to finish first. 5d needs 5c's first commit, which exists by then.
3. **5b** starts when 5a is merged, in the slot 5a frees.
4. **5e** starts when 5b and 5c are both merged.
5. Then the package-5 integration (§5).

Ownership is disjoint except for one **sequential hand-over**: `runs/engines.db.test.ts` belongs to 5a, and 5b may modify it after 5a is merged, only if the ledger change breaks its setup. No package edits another package's files.

### 5a — Engines and answer processing (API + packages/ai)

Owned paths:
1. `apps/api/src/monitoring/runs/answer-json.ts` — **first commit** (Interface A)
2. `apps/api/src/monitoring/runs/answer-json.test.ts` — first commit
3. `packages/ai/src/perplexity-agent-provider.ts`
4. `packages/ai/src/perplexity-agent-provider.test.ts`
5. `packages/ai/src/index.ts` (modified)
6. `packages/ai/src/response-contract.ts` (modified: optional per-request input allowance, D-C40)
7. `packages/ai/src/response-contract.test.ts` (modified)
8. `packages/ai/src/types.ts` (modified only if needed)
9. `apps/api/src/monitoring/runs/engines.ts`
10. `apps/api/src/monitoring/runs/engine-requests.ts`
11. `apps/api/src/monitoring/runs/engine-requests.test.ts`
12. `apps/api/src/monitoring/runs/answer-parse.ts`
13. `apps/api/src/monitoring/runs/answer-parse.test.ts`
14. `apps/api/src/monitoring/runs/extraction.ts`
15. `apps/api/src/monitoring/runs/extraction.test.ts`
16. `apps/api/src/monitoring/runs/extraction.db.test.ts`
17. `apps/api/src/monitoring/runs/fake-engines.ts` (Interface D)
18. `apps/api/src/monitoring/runs/fake-engines.test.ts`
19. `apps/api/src/monitoring/runs/fixtures/` (directory)
20. `apps/api/src/monitoring/runs/engines.db.test.ts` (its test runs set `plannedAnswers` and `extraRequestsCap` before reserving)
21. `apps/api/src/monitoring/ai-factory.ts` (modified: `createVisibilityEngines`)
22. `apps/api/src/monitoring/ai-factory.db.test.ts` (modified)
23. `apps/api/src/monitoring/costs/request-bound.ts` (modified only if needed, e.g. to export a billed-input helper)
24. `apps/api/src/monitoring/costs/request-bound.test.ts` (modified only if 23 changes)
25. `apps/api/scripts/monitoring-capture-fixtures.ts` (modified: the capture itself + the D-C41 cap)

Rules:
- **Requests.** `scanId = monitoringConsentScanId(runId)`, `brandFacts: []`, `pageTitles: []`, monitoring instructions (search first, cite pages, ≤ 200 words), `keyIdentity = questionId:engine:attempt`.
- **Caps.**
  - ChatGPT: `maxSearchUnits 1`, `maxOutputTokens 2000`, `maxReasoningUnits 0`, `maxInputTokens 1500`.
  - Perplexity: 2 invocations, `maxSearchContentTokens 4000`, output 1000.
  - Gemini: no `webSearch`, `reasoningMode: 'disabled'`, `maxOutputTokens 1000`, `maxReasoningUnits 0`.
  - Claude: `maxSearchUnits 1`, output 1000, thinking off.
- **Input allowance (D-C40).**
  - `validateNormalizedResponse(response, caps, options?)` gains `options.inputAllowanceTokens`.
  - Monitoring engines pass the request's billed multi-step input bound (`boundInputTokens(request)`). One-time scans pass nothing and keep today's single-step allowance (`maxInputTokens + searchUnits × maxSearchContentTokens`).
  - Why: today a ChatGPT monitoring answer at 21,000 billed input tokens would fail the shared 17,500 allowance (`response-contract.ts:119-124`).
  - Tests per engine: the COSTS §3 billed tokens (ChatGPT 21,000; Perplexity 19,500; Gemini 2,500; Claude 21,000) pass and one token above fails; the call without options is unchanged.
  - A contract failure in `engines.ts` returns `failed` with `failureClass: 'maybe-billed'` and `costMicroUsd` = the settled actual.
- **`search_context_size` omitted (D-C44).** `openai-provider.ts` is not touched. `engine-requests.test.ts` captures the ChatGPT request body through a fetch stub and asserts the parameter is absent.
- **Extraction is brand-independent (D-C42).** The prompt asks for every named business (name, plus domain when given) and every cited source, with no brand or tracked list in the input. Brand and tracked matching happen deterministically afterwards. The cache key is `accountId + answerHash`, and a hit counts only when `extractorVersion` matches (a new version overwrites the row). Invalid JSON or a refusal → deterministic fallback (`fallback: true`, tracked competitors from `parseAnswer` only), and the answer is kept.
- **Fake engines (D-C51).** Fixtures load lazily and only in `fake` mode; a test builds `real` mode and asserts no fixture file is read. Script selection is a pure function (no env, no DB).
- **Capture script (D-C41).** Requires `--confirm-paid` and refuses CI. Hard total cap ≤ $1: the sum of planned call bounds is checked before the first call, and the run stops when the settled actual reaches $1. It prints, per engine, bound vs actual input/output/search and the ratio. It writes only responses that passed `answer-parse` and the contract.
- **Money LOWs (§6):** L4 Gemini no-search wrapper applied first in both modes (D-C54); L5 adapter and invocation tests; L6 bounds vs tier budgets checked when engines are built (D-C55); L7 instructions ≤ 300 tokens (D-C56).
- No wall clock; take `now`.

Tests:
- `engine-requests.test.ts`: Gemini never `webSearch`; caps; bounds = COSTS §3; `search_context_size` absent.
- `answer-parse.test.ts`: the §16 list (uk/en, Cyrillic folding, false-positive substring, lists/tables, refusals, Gemini without citations, duplicate citations, competitor named only by domain).
- `extraction.test.ts`: invalid JSON → fallback; refusal → fallback; brand not in the prompt.
- `extraction.db.test.ts`: cache hit across two brands of one account; version mismatch re-extracts.
- `response-contract.test.ts`: allowance per engine; default unchanged.
- `perplexity-agent-provider.test.ts`.
- `fake-engines.test.ts`: scripts deterministic; fixtures lazy; real mode reads none.
- `engines.db.test.ts`: each engine through limiter + SpendGuard + DbSpendLedger; release on 429; settle at bound on timeout/5xx; spend errors surface typed.

Checks: verify (scoped: packages/ai + `monitoring/runs` + ai-factory). Review for **API spend**: no unguarded path, limiter before reserve, bounds, Gemini search impossible, allowance only for monitoring, capture cap, keys never logged. No design. No live QA of its own (real-answer parsing "not measured").

### 5b — Visibility runs on (API, money)

Owned paths:
1. `apps/api/src/monitoring/runs/visibility-job.ts` (replace stub; `scheduled = true`)
2. `apps/api/src/monitoring/runs/visibility-job.db.test.ts`
3. `apps/api/src/monitoring/runs/run-plan.ts`
4. `apps/api/src/monitoring/runs/run-plan.db.test.ts`
5. `apps/api/src/monitoring/runs/settle.ts` (pure)
6. `apps/api/src/monitoring/runs/settle.test.ts`
7. `apps/api/src/monitoring/runs/run-store.ts` (answer/result/status writes, never inside an account-lock transaction)
8. `apps/api/src/monitoring/runs/test-support.ts` (run/question/consent builders)
9. `apps/api/src/monitoring/queue/handler-types.ts` (modified: `JobContext.engines: VisibilityEngines`, required)
10. `apps/api/src/monitoring/queue/job-store.db.test.ts` (modified: engines stub in the context builder)
11. `apps/api/src/monitoring/scheduler/timers.ts` (modified: `buildMonitoringRuntime` builds `createVisibilityEngines` with its ledger and limiter)
12. `apps/api/src/monitoring/scheduler/scheduler.db.test.ts` (modified: `visibility-run` is now scheduled)
13. `apps/api/src/monitoring/costs/budget.ts` (modified: run cap D-C35, P2028 pin, `lockTimeoutMs`)
14. `apps/api/src/monitoring/costs/budget.db.test.ts` (modified)
15. `apps/api/src/monitoring/generation-deps.ts` (modified: the HTTP ledger passes `lockTimeoutMs`)
16. `apps/api/scripts/monitoring-qa-clock.ts` (modified: `--weeks` backfill with data, `--fake-script <name>`, per-week answers/cost/statuses)
17. `apps/api/scripts/monitoring-qa-seed.ts` (modified: questions for every seeded account, incl. long Ukrainian questions and long brand names)
- Hand-over: `apps/api/src/monitoring/runs/engines.db.test.ts`, modified only if needed.

Handler (pinned):
1. **Claim and plan.** Claim → CAS `pending|deferred → running`. The plan write is a compare-and-set (D-C38): `UPDATE "VisibilityRun" SET plannedAnswers, extraRequestsCap, modelIdsJson WHERE id = ? AND "plannedAnswers" = 0`. A resumed run reads the stored plan and skips items that already have a final answer.
2. **Question sets (D-C37).**
   - Weekly: all the site's active questions when `tier.weeklyQuestions >= questionLimit`, else its active priority questions; engines chatgpt, perplexity, gemini.
   - Monthly rotation: the site's active non-priority questions, **capped at `tier.monthlyRotationQuestions` for the whole account, least-recently-asked first** (never-asked first, then the oldest monthly `VisibilityResult`; ties `priorityRank asc, createdAt asc, id asc`).
   - Claude: the site's questions among the account's first `tier.claudeQuestions` priority questions (`priorityRank asc, createdAt asc, id asc`).
   - Engines not in `MonitoringConsent.providersJson` are not planned. Questions added after the start wait for the next run.
3. **Pools.** Per engine, `floor(fraction × the site's questions on that engine)` (weekly 0.2, monthly 0.1; D-C36).
4. **Counters (D-C38).** No call without a claimed slot. At most 3 calls per item; `attempt` = call ordinal.
   - A first call claims its slot with `UPDATE … SET "completedAnswers" = "completedAnswers" + 1 WHERE id = ? AND "completedAnswers" < "plannedAnswers"` (`completedAnswers` = first-answer calls made).
   - A retry after a maybe-billed failure, or a re-ask, claims with `… SET "extraRequestsUsed" = "extraRequestsUsed" + 1 WHERE … AND "extraRequestsUsed" < "extraRequestsCap"`.
   - A pre-billing failure gives its first slot back and the retry claims a first slot again (every call holds a slot); a deterministic 4xx is not retried (D-C52, L1).
5. **Order.** All first answers (questions in sequence, each item's engines with `Promise.allSettled`; D-C43) → retries of failed items → re-asks on mention flips.
6. **Each `ok` answer.** `parseAnswer` → `extract` (scope = the run) → the `VisibilityAnswer` row, written before anything else can escape. A refused or invalid extraction keeps the answer with the fallback.
7. **Spend errors.** The batch's paid answers are written first, then:
   - `service-cap` escapes: the worker defers to the next UTC day and the run becomes `deferred`.
   - `budget` / `blocked`: remaining first answers are written `budget-skipped` (cost 0, `rawText` null, `answerHash` of ''), pending re-asks become `unconfirmed`, the run is `budget-stopped` with its reason, and the owner gets one alert per account per period.
   - `ledger-unavailable` throws, and the worker retries (≤ 3).
8. **Finish.** Every planned item that was reached has exactly one `VisibilityResult` (Interface B). Status: `completed` (all ok/refused), `partial` (some failed), `budget-stopped` or `failed`.
9. Never call the ledger inside a transaction that holds the account lock (test).
10. No wall clock; take `now`.

Ledger (D-C35):
- Inside the reserve transaction, after `lockOwner`: run cap = `min((plannedAnswers + extraRequestsCap) × costliest per-answer bound of the cadence incl. extraction, cadenceRunBound − Σ costMicroUsd of the account's other runs with the same cadence and periodKey)`.
- Costliest bound incl. extraction: weekly 13,750 (ChatGPT 13,100 + 650), monthly 62,650 (Claude 62,000 + 650). Computed by the estimator on the built requests, not from config.
- `plannedAnswers = 0` → cap 0.
- P2028: a comment that the settle/release retry is safe only because P2028 means the whole transaction rolled back, plus a test that a forced P2028 applies once.
- `lockTimeoutMs` option (`SET LOCAL lock_timeout`): HTTP ledger ≈ 5 s, workers none; reserve only, settle and release keep the long wait (D-C53, L2). The P2028 comment also records the accepted under-count (L3).
- `buildMonitoringRuntime` catches `MonitoringBoundsError` from 5a (D-C55): no scheduler or worker, a log line and an owner alert.

Tests:
- `settle.test.ts`: the Interface B table.
- `run-plan.db.test.ts`: Monitor all 25 weekly; Pro 50 priority weekly; rotation capped at 50 for the account and least-recently-asked first across 2 months; Claude top 25; paused/disabled excluded; floor pools; consent filter; CAS plan write (a second writer changes nothing).
- `visibility-job.db.test.ts` (end to end on fake engines):
  - a flip gets one re-ask;
  - service cap → `deferred`, then the run finishes;
  - budget → `budget-stopped` with counts;
  - a bound violation blocks;
  - resuming after a lost lease never re-asks paid items;
  - `allSettled` keeps the paid answers of a batch in which one engine throws a spend error;
  - a refused extraction keeps the answer.
- `budget.db.test.ts`: **the two M1 tests** (three Pro site runs of one week reserving under `Promise.all` never sum above the weekly bound; one run cannot exceed `(planned + extraCap) × costliest bound`), plus cap 0 before the plan, P2028 once, lock timeout.
- `scheduler.db.test.ts` updates.

Checks: verify (scoped DB: runs, queue, costs, scheduler).
- Review for **money / API spend**: cap formula, counters, floor pools, rotation cap, defer vs stop, grace path unchanged, one owner alert.
- Review for **access**: entitlement on every claim; no foreign question in a plan.
- Live QA (harness, fake providers):
  - qa-clock `--weeks 8` on Monitor/Pro/Agency;
  - a low `MONITORING_DAILY_USD_CAP` → runs `deferred`, finished the next UTC day;
  - the `over-bound` script → `budget-stopped` with counts and one owner alert;
  - settled spend per account ≤ the budget rows;
  - W53 → W01.

Carried notes: handlers on; per-site weekly share; daily cap and budget-stopped QA; ledger LOWs (P2028, HTTP lock timeout); no ledger call under the account lock.

### 5c — Metrics, sources and dashboard API

Owned paths:
1. `packages/contracts/src/monitoring-results.ts` — **first commit** (Interfaces E, F; job kinds aligned)
2. `apps/api/src/monitoring/dashboard/fixtures/site-dashboard.sample.json` — first commit (the envelope's `data` payload)
3. `apps/api/src/monitoring/dashboard/fixtures/question-detail.sample.json` — first commit
4. `apps/api/src/monitoring/dashboard/contract-samples.test.ts` — first commit (both samples parse; every number carries its engine and a window or period key)
5. `apps/api/src/monitoring/metrics/visibility-metrics.ts`
6. `apps/api/src/monitoring/metrics/visibility-metrics.test.ts`
7. `apps/api/src/monitoring/metrics/share-of-voice.ts`
8. `apps/api/src/monitoring/metrics/share-of-voice.test.ts`
9. `apps/api/src/monitoring/metrics/trend.ts`
10. `apps/api/src/monitoring/metrics/trend.test.ts`
11. `apps/api/src/monitoring/metrics/model-changes.ts`
12. `apps/api/src/monitoring/metrics/model-changes.test.ts`
13. `apps/api/src/monitoring/sources/sources.ts`
14. `apps/api/src/monitoring/sources/sources.test.ts`
15. `apps/api/src/monitoring/sources/local-directories.ts` (loads and validates its JSON like `questions/templates.ts`)
16. `apps/api/src/monitoring/sources/local-directories.test.ts`
17. `apps/api/config/monitoring/local-directories.json`
18. `apps/api/src/monitoring/dashboard/service.ts`
19. `apps/api/src/monitoring/dashboard/routes.ts` (replace stub; `DASHBOARD_READ_LIMITS`)
20. `apps/api/src/monitoring/dashboard/service.db.test.ts`
21. `apps/api/src/monitoring/dashboard/dashboard-ownership.db.test.ts`
22. `apps/api/src/monitoring/dashboard/test-support.ts` (result/answer row builders)
23. `apps/api/src/monitoring/router.ts` (modified: the dashboard router gets `graceDays` and the shared limiter)
24. `apps/api/src/monitoring/router-limiter.db.test.ts` (modified: dashboard reads counted by the shared limiter)
25. `apps/api/src/monitoring/queue/job-kinds-contract.test.ts` (new)
26. `apps/api/src/monitoring/scheduler/no-wall-clock.test.ts` (modified: guards `runs/`, `metrics/`, `sources/`, `dashboard/`)

Routes and access (Interface G): `GET /monitoring/sites/:siteId/dashboard` and `GET /monitoring/sites/:siteId/questions/:questionId/results`.
- `requireAuth`; the site comes from the shared `findOwnSite` (questions/store.ts:76-90, imported, which already returns 404 for removed sites).
- Question detail requires `question.monitoredSiteId = site.id AND question.accountId = accountId`. Paused and disabled questions are readable.
- Reads are allowed for active and paused sites in any access state; `accessState` is in the body.
- `DASHBOARD_READ_LIMITS = { account: 600, ip: 1200, windowMs: 600_000 }` through `accountAndIpRules`.
- Responses go through `sendOk` (the envelope); samples are its `data` payload.
- Tests: 401 without a session on both routes; 404 for a foreign site, a foreign question, a question of another site of the same account, and a removed site; 200 for a paused site and a disabled question.

Metric rules (Interfaces B, E, H):
- Rolling 4 ISO weeks (W53-aware, via `scheduler/periods.ts`); exclusions taken from the chosen answer's status; headline = ChatGPT + Perplexity; monthly figures are a single observation.
- Trend points = the rolling 4-week share at each week, `null` for a week without a finished run; `missingWeeks` lists those gaps. "Up/down" only when |Δ| ≥ 10 pp vs 4 weeks earlier and both windows have ≥ 20 answers.
- Sources and local directories come from the site's own answers (D-C45).
- Queries are bounded to 12 weekly periods + 12 service months.

Tests:
- the §17 metrics files;
- `local-directories.test.ts`: loader works from src and dist; `.pl` list;
- `service.db.test.ts`: `empty` / `collecting` / `ready`; paused site; gaps; engine availability; "N of M" counts;
- the ownership tests above;
- `job-kinds-contract.test.ts` and the guard test.

Checks: verify (scoped).
- Review for **access**: ownership on both routes, 404 not 403, no cross-account aggregation, limiter.
- Review the metric definitions against §13, and that raw Perplexity text appears only in question detail.
- No design. Live QA in the integration.

### 5d — Site dashboard UI (web)

Owned paths:
1. `apps/web/src/monitoring/SiteDashboard.tsx` (replace placeholder)
2. `apps/web/src/monitoring/SiteDashboard.test.tsx` (renders `site-dashboard.sample.json`; every number shows its engine and period)
3. `apps/web/src/monitoring/QuestionDetailScreen.tsx` (replace placeholder)
4. `apps/web/src/monitoring/QuestionDetailScreen.test.tsx` (renders `question-detail.sample.json`; citations as links)
5. `apps/web/src/monitoring/VisibilityTrendChart.tsx`
6. `apps/web/src/monitoring/VisibilityTrendChart.test.tsx` (engine and date labels, model-change marker, gaps, text alternative)
7. `apps/web/src/monitoring/CompetitorsPanel.tsx`
8. `apps/web/src/monitoring/SourcesPanel.tsx`
9. `apps/web/src/monitoring/LocalDirectoriesPanel.tsx`
10. `apps/web/src/monitoring/UsagePanel.tsx`
11. `apps/web/src/monitoring/dashboard-api.ts` (types mirror Interfaces E/F)
12. `apps/web/src/monitoring/dashboard-copy.ts` (en/uk/ru)
13. `apps/web/src/styles/monitoring-dashboard.css`
14. `apps/web/src/monitoring/MonitoringRoutes.tsx` (modified: `question` view)
15. `apps/web/src/monitoring/MonitoringRoutes.test.tsx` (modified: `monitoringViewFor` cases incl. `/monitoring/sites/a/questions/b`, a trailing slash, encoded ids)
16. `e2e/monitoring-journey.spec.ts` (imports types from `../packages/contracts/src/monitoring-results` and loads 5c's samples as stub payloads; subscribe → add site → questions → dashboard with data → change tier → cancel)
- Reads only: 5c's samples.

Screen content:
- Headline (ChatGPT + Perplexity) with n and the week range; per-engine shares with engine, period, method and `availability`.
- Gemini labelled "model knowledge, no search"; monthly figures labelled "single observation".
- Trend with model-change marks and gaps; competitors; sources; local directories + "where to appear".
- Usage and limits, incl. "N of M questions were asked" after `budget-stopped` and a `deferred` note.
- Questions with per-engine cells and cadence, linking to question detail.
- Dates in `displayTimeZone`; empty first-week, `collecting` and paused/no-access states.

Checks: verify (web tests in `src/monitoring` + the e2e spec on the stub).
- **Design check:** 360/768/1440, en + uk, long brand names and long Ukrainian questions, empty, collecting and paused states, Gemini label, chart; verdicts SYSTEM/INTERACTION/ACCESSIBILITY/SLOP/VISUAL; evidence in `docs/monitoring/evidence/5/design`.
- Review: states are truthful; no raw answer text outside question detail.
- Live QA in the integration.

### 5e — Dashboard from real runs (API test)

Owned path: `apps/api/src/monitoring/dashboard/dashboard-from-runs.db.test.ts`.

It seeds a Pro account and runs the 5b handler on fake engines (`flip` and `model-switch` scripts) over 6 ISO weeks with the injected clock. It then reads the 5c dashboard and checks: shares, unconfirmed counts, exclusions incl. budget-skipped, a trend with a gap, the model-change mark, `collecting` → `ready`, and "N of M". It uses 5b's `runs/test-support.ts` and 5c's `dashboard/test-support.ts`, read only.

Checks: verify; review the assertions against §13.

### 5f — Carried UI fixes (web)

Owned paths:
1. `apps/web/src/monitoring/QuestionsScreen.focus.test.tsx` — **first commit**: await the focus changes, no timer waits
2. `apps/web/src/monitoring/QuestionsScreen.tsx` (window title no longer repeats the h2)
3. `apps/web/src/monitoring/QuestionsBody.tsx` (the row note after Add is reachable)
4. `apps/web/src/monitoring/QuestionTools.tsx` (same)
5. `apps/web/src/monitoring/questions-copy.ts`
6. `apps/web/src/styles/monitoring-questions.css` (disabled-button contrast, scoped to monitoring)
7. `apps/web/src/monitoring/QuestionsScreen.test.tsx`
8. `apps/web/src/monitoring/QuestionsScreen.layout.test.tsx`
9. `apps/web/src/monitoring/questions-test-support.ts`
10. `apps/web/src/monitoring/MonitoredSitesScreen.tsx` (D-C26 items; row link to `/monitoring/sites/:id`; a focusable heading as the "Back to sites" target)
11. `apps/web/src/monitoring/MonitoredSitesScreen.test.tsx`
12. `apps/web/src/monitoring/sites-copy.ts`
13. `apps/web/src/styles/monitoring-base.css` (chips from 480 px; touch nav underline as a monitoring-scoped rule)
- Conditional: `apps/web/src/WorkspaceChrome.tsx`, only if a copy key it reads changes.

Checks:
- Verify: the scoped web tests, with the focus test run repeatedly under load.
- **Design recheck** against D-C26 and the package-4 LOWs (PNGs at 360/768/1440, en + uk).
- Review: the paused label is truthful (D-C49).

Carried notes:
- D-C26: focus after the error dialog and after a retry; the paused label rule; row buttons named with the domain; touch nav underline; chips from 480 px; error treatment for the load-failure state.
- Package-4 LOWs: row note after Add, window title, "Back to sites" focus, disabled-button contrast.
- The `QuestionsScreen.focus` flake.

## 3. Interfaces

### A. Stored answer JSON (5a → 5b, 5c) — `runs/answer-json.ts`

```ts
export interface StoredCitation { readonly url: string; readonly title: string | null; readonly domain: string }
export interface StoredCompetitor {
  readonly name: string;
  readonly source: 'tracked' | 'extracted';
  readonly domain: string | null;
}
// VisibilityAnswer.citationsJson = StoredCitation[] (deduped by url)
// VisibilityAnswer.competitorsJson = StoredCompetitor[] (deduped by folded name)
// VisibilityAnswer.sourceDomainsJson = string[] (registrable domains, deduped)
// VisibilityRun.modelIdsJson = Partial<Record<MonitoringEngine, string>>
export function readCitations(json: string | null): readonly StoredCitation[];
export function readCompetitors(json: string | null): readonly StoredCompetitor[];
export function readSourceDomains(json: string | null): readonly string[];
export function readModelIds(json: string): Partial<Record<MonitoringEngine, string>>;
export function answerHash(text: string): string; // sha256 of NFC-normalised trimmed text
```

### B. Result rows (5b writes, 5c reads)

| Item outcome | VisibilityAnswer rows | VisibilityResult |
|---|---|---|
| first ok, no previous value | 1 ok | `single`, mentioned = first |
| first ok, same as previous | 1 ok | `single` |
| flip, re-ask agrees with first | 2 ok | `confirmed`, mentioned = first, chosen = re-ask |
| flip, re-ask agrees with previous | 2 ok | `reverted`, mentioned = previous, chosen = re-ask |
| flip, pool empty or re-ask failed/refused | 1–3 | `unconfirmed`, mentioned = first, chosen = first |
| every call failed or refused | 1–3 failed/refused | `no-answer`, mentioned null, chosen = last answer |
| budget-skipped | 1 `budget-skipped` (cost 0) | `no-answer`, chosen = that answer |
| monthly | 1–3 (retries only) | `single` or `no-answer` |
| item never reached in a `failed` run | none | none |

- Previous value = the latest earlier weekly result for the same question and engine with `mentioned !== null`.
- Position comes from the chosen answer when it agrees with the settled value, else null.
- Metrics read results of runs in `completed`, `partial`, `budget-stopped` and `failed`; never `pending`, `running`, `deferred` or `skipped`.
- Exclusions = the chosen answer's status (`failed`, `refused`, `budget-skipped`).

### C. Engines (5a → 5b) — `runs/engines.ts`, `runs/answer-parse.ts`, `ai-factory.ts`

```ts
export interface EngineAskInput {
  readonly runId: string;
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly questionId: string;
  readonly text: string;
  readonly language: string;
  readonly attempt: number;
  readonly sequence: number;
  readonly consent: AiConsent;
  readonly signal: AbortSignal;
}
export interface EngineAnswer {
  readonly engine: MonitoringEngine;
  readonly provider: AiProviderName;
  readonly modelId: string;
  readonly webSearch: boolean;
  readonly status: 'ok' | 'failed' | 'refused';
  readonly text: string | null;
  readonly citations: readonly { readonly url: string; readonly title: string | null }[];
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly searchUnits: number;
  readonly costMicroUsd: number;
  readonly failureClass: 'pre-billing' | 'maybe-billed' | null;
}
export interface ExtractionResult {
  readonly businesses: readonly { readonly name: string; readonly domain: string | null }[];
  readonly sourceDomains: readonly string[];
  readonly fallback: boolean;
  readonly costMicroUsd: number;
}
export interface VisibilityEngines {
  /** Throws SpendLimitReachedError unchanged; provider and contract failures return status 'failed'. */
  ask(engine: MonitoringEngine, input: EngineAskInput): Promise<EngineAnswer>;
  /** Brand-independent; drawn on the run's scope; cached by accountId + answerHash + EXTRACTOR_VERSION. */
  extract(input: {
    readonly accountId: string;
    readonly runId: string;
    readonly answerHash: string;
    readonly text: string;
    readonly signal: AbortSignal;
  }): Promise<ExtractionResult>;
}
export function parseAnswer(input: {
  readonly text: string;
  readonly citations: readonly { readonly url: string; readonly title: string | null }[];
  readonly brand: { readonly name: string; readonly aliases: readonly string[]; readonly domain: string };
  readonly trackedCompetitors: readonly string[]; // SiteProfile.competitorsJson cut to tier.competitorLimit
  readonly extracted?: ExtractionResult;
}): {
  readonly brandMentioned: boolean;
  readonly position: number | null;
  readonly positionKind: 'list' | 'prose' | null;
  readonly competitors: readonly StoredCompetitor[];
  readonly citations: readonly StoredCitation[];
  readonly sourceDomains: readonly string[];
};
export function createVisibilityEngines(options: {
  readonly prisma: PrismaClient;
  readonly mode: MonitoringProviderMode;
  readonly models: MonitoringEnv['models'];
  readonly limiter: ProviderRateLimiter;
  readonly ledger: SpendLedger;
  readonly estimator?: SpendEstimator;
  readonly onSpendEvent?: (event: SpendGuardEvent) => void;
  readonly environment?: NodeJS.ProcessEnv;
  readonly fakeScript?: FakeEngineScript; // 'fake' mode only
}): VisibilityEngines;
```

5b adds `readonly engines: VisibilityEngines` to `JobContext`.

### D. Fake engine scripts (5a → 5b, 5e, QA) — `runs/fake-engines.ts`

```ts
export const FAKE_SCRIPT_NAMES = ['steady', 'flip', 'model-switch', 'failures', 'over-bound'] as const;
export type FakeScriptName = (typeof FAKE_SCRIPT_NAMES)[number];
export interface FakeEngineScript {
  readonly seed: string;
  /** Share of answers that mention the brand, per engine; default 0.4. */
  readonly mentionRate: Partial<Record<MonitoringEngine, number>>;
  /** From this ISO week, a seeded third of questions invert their mention. */
  readonly flipWeek: string | null;
  /** From this period key, the engine reports a different modelId. */
  readonly modelSwitch: {
    readonly engine: MonitoringEngine;
    readonly fromPeriod: string;
    readonly modelId: string;
  } | null;
  /** Per engine, the share of calls that fail each way. */
  readonly failures: Partial<
    Record<MonitoringEngine, { readonly preBilling: number; readonly maybeBilled: number; readonly refused: number }>
  >;
  /** Reported usage as a fraction of the request bound; default 0.6; above 1 = above the bound. */
  readonly usageFactor: number;
}
/** Pure: no env, no DB, no file read. */
export function fakeScript(name: FakeScriptName, seed?: string): FakeEngineScript;
```

Each outcome is a function of `(seed, questionId, engine, periodKey, attempt)`.

### E. Dashboard response (5c → 5d) — `packages/contracts/src/monitoring-results.ts`, zod schemas with these inferred types

```ts
export type EngineOrHeadline = MonitoringEngine | 'headline';
export type SearchMode = 'web-search' | 'model-knowledge';
export type EngineAvailability = 'measured' | 'no-data-yet' | 'not-in-plan' | 'not-consented';
export interface WeekRange { readonly fromWeek: string; readonly toWeek: string }
export interface ExcludedCounts { readonly failed: number; readonly refused: number; readonly budgetSkipped: number }
export interface VisibilityShareView {
  readonly engine: EngineOrHeadline;
  readonly searchMode: SearchMode;
  readonly availability: EngineAvailability;
  readonly share: number | null;
  readonly mentioned: number;
  readonly answered: number;
  readonly unconfirmed: number;
  readonly excluded: ExcludedCounts;
  readonly window: WeekRange | null;
  readonly method: 'rolling-4-weeks';
}
export interface MonthlyObservationView {
  readonly engine: MonitoringEngine;
  readonly searchMode: SearchMode;
  readonly serviceMonth: string;
  readonly share: number | null;
  readonly mentioned: number;
  readonly answered: number;
  readonly method: 'single-observation';
}
export interface TrendPointView {
  readonly periodKey: string;
  /** Rolling 4-week share ending this week; null when this week has no finished run. */
  readonly share: number | null;
  readonly answered: number;
}
export interface EngineTrendView {
  readonly engine: EngineOrHeadline;
  readonly points: readonly TrendPointView[]; // oldest first, up to 12 weeks
  readonly direction: 'up' | 'down' | 'stable' | 'not-enough-data';
  readonly deltaPp: number | null;
}
export interface ModelChangeView {
  readonly engine: MonitoringEngine;
  readonly periodKey: string;
  readonly fromModelId: string;
  readonly toModelId: string;
}
export interface PositionView {
  readonly engine: EngineOrHeadline;
  readonly medianRank: number | null;
  readonly top3Share: number | null;
  readonly mentionedAnswers: number;
  readonly window: WeekRange | null;
}
export interface CompetitorView { readonly name: string; readonly answers: number; readonly tracked: boolean }
export interface ShareOfVoiceView {
  readonly share: number | null;
  readonly brandMentions: number;
  readonly totalMentions: number;
  readonly recommendedInstead: readonly CompetitorView[]; // top 10
  readonly engines: readonly MonitoringEngine[];
  readonly window: WeekRange | null;
}
export interface SourceDomainView {
  readonly domain: string;
  readonly answers: number;
  readonly citations: number;
  readonly ownSite: boolean;
  readonly competitor: boolean;
}
export interface LocalDirectoryView {
  readonly key: string;
  readonly name: string;
  readonly domain: string;
  readonly origin: 'catalog' | 'found-in-answers';
  readonly presence: 'found-in-answers' | 'not-found-in-answers';
  readonly evidenceUrl: string | null;
}
export interface RunSummaryView {
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly status: VisibilityRunStatus;
  /** "N of M questions were asked": M = planned questions, N = planned questions with no budget-skipped item. */
  readonly plannedQuestions: number;
  readonly askedQuestions: number;
  readonly finishedAt: string | null;
}
export interface UsageView {
  readonly sites: { readonly used: number; readonly limit: number };
  readonly questions: { readonly used: number; readonly limit: number };
  readonly weeklyQuestions: { readonly used: number; readonly limit: number };
  readonly monthlyRotationQuestions: number;
  readonly claudeQuestions: number;
  readonly competitors: { readonly tracked: number; readonly limit: number };
  readonly latestRun: RunSummaryView | null;
}
export interface QuestionResultCell {
  readonly engine: MonitoringEngine;
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly mentioned: boolean | null;
  readonly position: number | null;
  readonly confirmation: VisibilityConfirmation;
}
export interface QuestionResultRowView {
  readonly questionId: string;
  readonly text: string;
  readonly isPriority: boolean;
  readonly status: MonitoredQuestionStatus;
  readonly latest: readonly QuestionResultCell[];
}
export interface SiteDashboardResponse {
  readonly site: {
    readonly id: string;
    readonly domain: string;
    readonly status: MonitoredSiteStatus;
    readonly pausedReason: MonitoredSitePausedReason | null;
    readonly accessState: MonitoringAccessState;
  };
  readonly generatedAt: string;
  /** MonitoringSettings.timezone; 'UTC' when the account has no settings row. */
  readonly displayTimeZone: string;
  /** empty = no finished run; collecting = ≥ 1 finished run but the 4-week window is not full; ready otherwise. */
  readonly state: 'empty' | 'collecting' | 'ready';
  readonly headline: VisibilityShareView;
  readonly engines: readonly VisibilityShareView[];
  readonly monthly: readonly MonthlyObservationView[];
  readonly trend: readonly EngineTrendView[];
  readonly missingWeeks: readonly string[];
  readonly modelChanges: readonly ModelChangeView[];
  readonly positions: readonly PositionView[];
  readonly shareOfVoice: ShareOfVoiceView;
  readonly sources: readonly SourceDomainView[]; // top 20
  readonly localDirectories: readonly LocalDirectoryView[];
  readonly questions: readonly QuestionResultRowView[];
  readonly usage: UsageView;
  readonly runs: readonly RunSummaryView[]; // latest 8
}
export const MONITORING_JOB_KINDS = ['visibility-run', 'health-check', 'weekly-digest', 'monthly-scan'] as const;
```

### F. Question detail (5c → 5d)

```ts
export interface AnswerView {
  readonly id: string;
  readonly attempt: number;
  readonly status: VisibilityAnswerStatus;
  readonly askedAt: string;
  readonly text: string | null; // null after the 12-month purge
  readonly citations: readonly { readonly url: string; readonly title: string | null }[];
  readonly competitors: readonly string[];
}
export interface QuestionDetailResponse {
  readonly question: {
    readonly id: string;
    readonly text: string;
    readonly language: string;
    readonly isPriority: boolean;
    readonly status: MonitoredQuestionStatus;
  };
  readonly displayTimeZone: string;
  readonly periods: readonly {
    readonly periodKey: string;
    readonly cadence: VisibilityRunCadence;
    readonly engines: readonly {
      readonly engine: MonitoringEngine;
      readonly modelId: string;
      readonly searchMode: SearchMode;
      readonly result: Omit<QuestionResultCell, 'engine' | 'periodKey' | 'cadence'> | null;
      readonly answers: readonly AnswerView[];
    }[];
  }[]; // newest first: the last 8 weekly + 3 monthly
}
```

The samples (`dashboard/fixtures/*.sample.json`) are the `data` payload of the `sendOk` envelope; the web's `apiRequest` unwraps it.

### G. Read access and limits (5c)

- Owner only, through `findOwnSite` (removed sites excluded).
- A question must belong to that site and that account; paused and disabled questions are readable.
- Reads are allowed in any access state.
- `DASHBOARD_READ_LIMITS = { account: 600, ip: 1200, windowMs: 600_000 }`.
- 401 without a session; 404 for everything else that isn't the owner's.

### H. Display rules (5c computes, 5d shows)

- Every number carries its engine (or `headline` = ChatGPT + Perplexity) and a window or period key (a contract test in 5c, a render test in 5d).
- "N of M" counts questions.
- Dates are shown in `displayTimeZone`.
- Gaps: `missingWeeks` and `null` trend points, shown as "no data that week".

## 4. Ambiguities resolved (the v1 list, now recorded as decisions)

1. Contract job kinds ≠ `job-store.ts` → aligned, with a parity test (D-C50).
2. `attempt` = call ordinal, ≤ 3 (D-C38).
3. Per-site share → run cap (D-C35) and floor pools (D-C36).
4. Previous settled value; a failed re-ask → `unconfirmed` (D-C39).
5. Claude set and rotation cap (D-C37).
6. Local directories from the site's own answers and citations; the site-link check → package 6 (D-C45).
7. No read-only access state → the paused label rule (D-C49).
8. Dashboard reads (D-C46).
9. Contract types in e2e + samples (D-C50).
10. Extraction cache and brand independence (D-C42).
11. `search_context_size` omitted (D-C44).
12. Gemini `thinkingBudget: 0` is unverified → production gate D-C41 + the bound-violation alert (owner item 10).
13. Dashboard router deps → 5c.
14. Question detail route → 5d.
15. The response-contract input allowance was single-step → D-C40.

## 5. Package-5 integration (after 5a–5f merge)

- Verify on the merged branch: runs, queue, costs, scheduler, metrics and dashboard DB tests (incl. 5e); web `src/monitoring`; both monitoring e2e specs.
- Review the merged diff for money (5b ledger) and access (5c routes).
- Live QA (harness, fake providers):
  - seed → qa-clock `--weeks 8` (`steady`, then accounts on `flip`, `model-switch` and `over-bound`) → dashboards with data for Monitor, Pro and Agency;
  - an empty-state account;
  - daily-cap deferral;
  - the budget-stopped notice with "N of M";
  - the model-change mark and the Gemini label;
  - a gap after a skipped week;
  - the W53 crossing;
  - ownership 404s through the real API.
  - Real-answer parsing is "not measured".
- Design recheck of 5d on live data.

## 6. Money auditor LOWs L1–L7

| Item | Package | Files | What is done |
|---|---|---|---|
| L1 | 5b | `runs/visibility-job.ts`, `runs/run-plan.ts`, `runs/visibility-job.db.test.ts` | D-C52. A pre-billing failure (released, $0) gives its first slot back and the retry claims a first slot again, so every call holds a slot and the pool is not drawn (changed in 5b fix round 1, review F1: a slot-free retry let a second worker after a lost lease pay for the plan twice). A deterministic 4xx (the provider rejected the request) is never retried; the item is `failed`. Only maybe-billed failures and re-asks draw on the pool. The ≤ 3 calls per item limit holds. Tests: a 429 then ok → 2 rows, `extraRequestsUsed` unchanged; a 400 → 1 row, no retry; a maybe-billed failure → a pool claim. Recorded consequence of D-C36: Pro's 25 Claude questions spread over 3 sites can leave a site with a Claude pool of 0 (floor(0.1 × 8) = 0). Its maybe-billed Claude failures stay `no-answer`; pre-billing failures can still retry. |
| L2 | 5b | `costs/budget.ts`, `costs/budget.db.test.ts` | D-C53. `lockTimeoutMs` stays on `reserve` only. Settle and release keep the long ledger wait (`maxWait 10 s`, `timeout 25 s`). A settle or release that still fails leaves the money at its reserved bound, which over-counts by at most one request and never lets spend exceed a cap. It is reported through the existing `settle-failed` event. Comment + a test that a timed-out settle leaves the bound committed. |
| L3 | 5b | `costs/budget.ts` (P2028 comment), `costs/budget.db.test.ts` | D-C53. The P2028 comment also says that if a settle delta were ever applied twice, it is almost always negative (actual below bound), so the error under-counts spend by at most one request's slack. This is accepted. The test from §2 5b ("a forced P2028 applies once") stays. |
| L4 | 5a | `runs/engines.ts`, `ai-factory.ts`, `runs/engines.db.test.ts`, `runs/fake-engines.test.ts` | D-C54. The Gemini no-search check is a provider wrapper (`GeminiNoSearchProvider` in `runs/engines.ts`). `createVisibilityEngines` applies it outermost in both fake and real mode: no-search check → rate limiter → SpendGuard → provider. A request with `webSearch` for `google` is refused before any reservation. Tests in fake and real mode: refused, nothing reserved, nothing sent. |
| L5 | 5a | `packages/ai/src/perplexity-agent-provider.test.ts`, `runs/engines.db.test.ts` | Adapter test asserts the request carries the 4,000-token per-invocation context limit and the 1,000 output limit, and that `usage.searchUnits` = invocations. `engines.db.test.ts`: a fake response with 3 invocations settles its actual cost (above the 2-invocation bound) and takes the bound-violation path (budget blocked, owner alert once). |
| L6 | 5a | `runs/engine-requests.ts`, `ai-factory.ts`, `runs/engine-requests.test.ts`; 5b surfaces it in `scheduler/timers.ts` | Taken, D-C55. Not at config load (`config.ts` stays unchanged). `createVisibilityEngines` computes each engine's per-answer bound for the configured `MONITORING_*_MODEL` and checks, per tier, Σ over engines of (planned + pool answers) × (answer bound + extraction bound) against the weekly and monthly run budgets in `tiers.json`. It passes when the excess is below one answer of the cadence's costliest bound (13,750 weekly, 62,650 monthly) and refuses anything beyond. Why the tolerance: with today's defaults the exact count-cap worst case is Monitor 1,072,500 / Pro 2,145,000 / Agency 4,290,000 weekly (all within budget), but monthly Pro 3,720,450 vs 3,720,000 and Agency 14,756,500 vs 14,750,000. COSTS §6 rounded the per-question cost ($0.0357, $0.0627) before multiplying, so a strict check would refuse the shipped defaults. Within the tolerance the USD budget only ends a monthly pool one answer early (`unconfirmed`), and the 30% figures stay the same. On a breach (or a model without a price) it throws `MonitoringBoundsError`. `buildMonitoringRuntime` then starts no scheduler or worker, logs the per-engine figures and alerts the owner; the API still serves. Tests: defaults pass; a pricier model override is refused with the engine named. |
| L7 | 5a | `runs/engine-requests.ts`, `runs/engine-requests.test.ts` | D-C56. Monitoring system instructions ≤ 300 tokens (counted conservatively at 1 token per 3 characters), because the OpenAI adapter sends them twice (`instructions` and inside the input) and both copies must fit the 1,000-token per-step overhead with the prompt cap. Test on every instruction text (one per question language: uk, en, ru, pl). |

The extra paths are already owned by the package named (no new files beyond 5a's and 5b's lists; `GeminiNoSearchProvider` and `MonitoringBoundsError` live in owned files).
