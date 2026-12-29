# Live QA 5b — evidence (commit f948309a, detached worktree FluxRadar-mon-5b-qa)

Setup: docker postgres:17-alpine `mon-5b-qa-pg` on 127.0.0.1:55491 (one database per scenario, copied from a seeded template), `MONITORING_ENABLED=true MONITORING_PROVIDERS=fake`, mock mailer, no real keys. Seed: `node scripts/monitoring-qa-seed.ts --set all --period year --now 2027-01-11T09:00:00Z` (annual periods so an 8-week window fits inside the period; 1 Monitor site, 3 Pro sites, 10 Agency sites). Backfill: `node scripts/monitoring-qa-clock.ts --now 2027-01-11T09:00:00Z --weeks N --fake-script <name>`.
`qa-observe.ts` (this folder) is a throwaway step-by-step driver (same runtime as the clock script, prints state after each 6 h step; optional ledger shrink). It was untracked in the QA worktree; nothing in the repo was edited.

## 1. 8-week backfill, all tiers — PASS
Command: clock `--weeks 8 --fake-script steady` (50 s wall). 113 weekly runs (W02..W10; Pro/Agency W10 starts after the window), 26 monthly runs (2 service months x 13 sites), all `completed`, 0 failed/partial, 0 re-asks (steady script).

Per ISO week (cost in micro-USD; weekly bound from tiers.json in brackets):
| tier | runs/wk | answers/wk | cost/wk (range W02..W09) | bound |
|---|---|---|---|---|
| Monitor | 1 | 75 (all ok) | 600,875 .. 608,285 | 1,080,000 |
| Pro | 3 | 90 | 721,050 .. 730,800 | 2,150,000 |
| Agency | 10 | 300 | 2,403,500 .. 2,433,140 | 4,290,000 |

Monthly runs (service months sm-2027-01-11, sm-2027-02-11): Pro 3 runs, 175 answers, 2,236,040 / 2,232,530 (bound 3,720,000); Agency 10 runs, 160 answers, 4,604,600 / 4,601,090 (bound 14,750,000). Claude answered only in monthly runs (Pro 50, Agency 200 answers over 2 months).
Ledger vs runs (SQL): sum of run costs = sum of answer costs = `MonitoringBudget.committedMicroUsd` per tier and cadence: Agency weekly 19,269,340, Agency monthly 9,205,690, Monitor weekly 5,415,675, Pro weekly 5,779,710, Pro monthly 4,468,570. Totals: ledger 44,138,985 = runs 44,138,985 = `ServiceBudgetDay` 44,138,985 = answers 44,138,985. Peak service day 3.77 M of 30 M cap.
Annual-billing caps: weekly-runs cap = 53 x weekly bound (Pro 113,950,000), monthly-runs cap grows by one month's bound when a service month opens (Pro 7,440,000 = 2 x 3,720,000 after 2 months). Committed is far under every cap.
Re-asks (steady has none, so a second run): `--weeks 5 --fake-script flip` on its own DB: W03 re-asks spend the pool exactly (extra/cap: Monitor 15/15, Pro 18/18, Agency 60/60); 93 results `confirmed`, 66 `unconfirmed` (flips beyond the pool), 2,592 `single`; ledger = run cost per tier again (e.g. Agency weekly 12,540,710 = 12,540,710). All runs `completed`.
Note: the clock script's week windows start at 09:00, so a Monday 00:00 run lands in the previous window; the numbers above are grouped by ISO week key instead. Runs of one account are staggered across the week by design.

## 2. Daily service cap deferral — PASS
Env only: `MONITORING_DAILY_USD_CAP=0.4` (cap 400,000), single Monitor account, observer driver, 6 h steps.
- 2027-01-11 09:00 tick: run `weekly/2027-W02` -> `deferred (service-cap)`, 47/75 answers, 384,440 of 400,000 spent that day; job `pending(service-cap)` with notBefore 2027-01-12T00:00:00Z; owner alert `service-cap-reached` logged once, `ServiceBudgetDay.ownerAlertedAt` set. Ticks at 15:00 and 21:00 did nothing (no spend).
- 2027-01-12 03:00 tick: resumed, run `completed` 75/75, cost 607,505. Day 2 spent 223,065.
- No paid answer lost: 75 answers = 75 distinct (question, engine, attempt), 0 not-ok; 47 asked day 1 + 28 day 2; answer cost 607,505 = run cost = ledger = service days (384,440 + 223,065); 75 results.

## 3. Budget stopped — PASS
Pro `weekly-runs` cap set (SQL, throwaway DB) to committed + 270,000 at 2027-01-18 09:00, `--fake-script flip --fake-switch-week 2027-W03`, so W03 needs re-asks.
Pro W03 (3 sites, 30 planned each): site-1 `budget-stopped (budget)`, 30/30 first answers, 2 re-asks used (cost 260,130); site-2 `budget-stopped` 1 answer (5,425); site-3 `budget-stopped` 0 answers (0).
- 59 answer rows `budget-skipped`, cost 0 (attempt 1); results of those items `no-answer` (59).
- Re-asks that could not be paid: 7 results `unconfirmed` (2 `confirmed`, 22 `single`).
- Ledger after: cap 1,000,800, committed 996,355, `boundViolationAt` null (never over cap).
- Owner alert: exactly 1 `run-budget-stopped` log line for the Pro account (3 runs stopped); one marker job `budget-stop-alert:<pro account>:2027-01-11T09:00:00.000Z:weekly`. Monitor and Agency: none. (Delivery is log-only here, `MONITORING_OWNER_ALERT_EMAIL` unset; there is no outbox table, the dedup marker is a `MonitoringJob` row.)

## 4. Model-change mark — PASS
`--weeks 5 --fake-script model-switch` (default switch week 2027-W03). Results: chatgpt `gpt-6-luna` in W02 (155 results), `gpt-6-luna-2027-01-04` from W03; gemini and perplexity unchanged.
API on the same DB (scheduler off, process clock moved to 2027-02-15T12:00Z with a Date-shifting preload, because the real date 2026-12-24 is before the seeded weeks and shows `collecting`). `GET /monitoring/sites/cmy0u0xhw00219k99qri77oo6/dashboard` as the Pro account: 200, `state: ready`, `modelChanges: [{engine: chatgpt, periodKey: 2027-W03, fromModelId: gpt-6-luna, toModelId: gpt-6-luna-2027-01-04}]`, headline window W03..W06, `missingWeeks: []`.

## 5. Ownership — PASS (real HTTP, logged in with the seeded accounts)
- Owner (Pro): dashboard 200, question results 200.
- Agency account reads Pro's site: dashboard 404 `monitored site not found`; question results 404; own site id + Pro's question id: 404 `question not found`.
- Monitor account reads Pro's site: both 404.
- Foreign-site 404 body is byte-identical to the 404 for a nonexistent site id (md5 7c81a21b...), so existence does not leak. No 403 anywhere.
- No session: both routes 401 `authentication required`.

## Not measured
- Real providers, real-answer parsing, owner-alert email delivery (log only), the web UI.
- Monthly rotation across a 3rd service month; a run interrupted by a worker crash (lease loss) in live conditions.
- Clock windows beyond 8 weeks; Agency W10.

## Defects
None blocking. LOW: after a service-cap deferral the finished job keeps `statusReason = 'service-cap'` while `status = done` (worker-loop deferJob reason is not cleared on the retry's success); cosmetic, seen in `MonitoringJob` of scenario 2.

## Cleanup
API process (pid 68531) stopped by pid; container `mon-5b-qa-pg` and worktree `FluxRadar-mon-5b-qa` removed.
