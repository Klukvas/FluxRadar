# Live QA, package-5 integration (commit 8713fdcc, detached worktree FluxRadar-p5-qa)

VERDICT: PASS (9 of 9 scenarios pass; 3 LOW defects, 0 blocking).

## Setup
- Worktree detached at 8713fdcc; `pnpm install --frozen-lockfile --prefer-offline`; `pnpm -r --filter './packages/*' build`; API run from source (`node src/index.ts`), web = `vite --port 5911`, API on 3911.
- Own container `p5-qa-pg` (postgres:17-alpine, 127.0.0.1:55511). One database per scenario copied from a seeded template (`template_p5`: `monitoring-qa-seed.ts --set all --period year --now 2027-01-11T09:00:00Z`; 1 Monitor site, 3 Pro sites, 10 Agency sites, 1 account without subscription). A second template for W53 seeded at `--now 2026-12-14T09:00:00Z`.
- Env: `MONITORING_ENABLED=true MONITORING_PROVIDERS=fake MONITORING_SCHEDULER_ENABLED=false FLUXRADAR_ENABLE_MOCK_EMAIL=true`, placeholder `SESSION_SECRET`, no real keys, loopback only. Seeded password is the repo's fixed dev value.
- API clock for the UI: Date-shifting preload (`tools/date-shift.mjs`, `QA_NOW`), moved per scenario (data lives in 2027, real date is 2026-12-24). Backfill: `monitoring-qa-clock.ts --weeks N --fake-script <name>`; step runs: `qa-observe.ts` (copied from the 5b evidence).
- UI driven with headless Chromium through Playwright (`tools/shot.mjs`): signs in through the real `/auth/login`, opens `/monitoring/sites/:id?lang=en`, saves PNG + page text + the monitoring API calls the page made. Cookie banner: "Only necessary".
- QA fixture adjustment: `Account.onboardingSkippedAt` set by SQL on the seeded accounts. Otherwise a deep link redirects a pending-onboarding account to the desktop and shows the tour (expected product behaviour, not a defect).
- Tools: `tools/` (scripts, per-backfill summaries). Screenshots: this folder (`*.png`). Page texts: `pages/`.

## 1. Dashboards with data, Monitor / Pro / Agency — PASS
Commands: clock `--now 2027-01-11T09:00:00Z --weeks 8 --fake-script steady` (137 runs, all `completed`, 4,352 answers); `--weeks 6 --fake-script flip` (100 runs, 93 re-asks, 66 unconfirmed); `--weeks 6 --fake-script model-switch`; `--weeks 3 --fake-script over-bound` (scenario 9). API clock 2027-03-08T08:00Z.
`GET /monitoring/sites/:id/dashboard` (first site of each account), API vs independent SQL over `VisibilityResult` (weekly, chatgpt+perplexity, 2027-W06..W09) vs the page text:

| account | API headline | SQL | UI text | engines (mentioned/answered) |
|---|---|---|---|---|
| Monitor | 104 of 200 = 0.52, `ready` | 104 / 200 | "52%", "named in 104 of 200 answers", share of voice 104 of 400 = 26% | chatgpt 44/100, perplexity 60/100, gemini 40/100, claude `not-in-plan` |
| Pro | 32 of 80 = 0.40 | 32 / 80 | "40%", "32 of 80", share of voice 32 of 158 = 20% | 20/40, 12/40, gemini 8/40 |
| Agency | 28 of 80 = 0.35 | 28 / 80 | "35%", "28 of 80" | 16/40, 12/40, gemini 20/40 |

- Window shown "8 Feb 2027 – 7 Mar 2027, rolling 4 weeks" = W06..W09; trend has 8 weekly points; monthly cards "single observation", not part of the headline. Usage panel: Monitor 25 of 25 weekly questions, Pro 3 of 3 sites / 90 of 100 questions, Agency 10 of 10 sites / 120 of 300 questions. Recent checks list matches `runs[]`.
- Ledger (SQL, `s1-ledger-sql.txt`): steady: answers = runs = ledger (weekly+monthly) = service days = 42,967,770 micro-USD; flip 31,730,725 on all four; model-switch 30,984,860 on all four; 0 budgets with committed > cap. Flip: re-asks 93 used of 558 cap (weekly), `extraRequestsUsed` never above cap.
- Flip dashboards (`s1-flip-*`): trend moves (Agency 0.35 → 0.55, "up", 10 pp), and a window that contains W03 shows `unconfirmed: 6` and per-question "confirmed by a re-check" / "not re-checked" labels (`s1-flip-unconfirmed-agency-en-1280.png`).
- Also checked: `?lang=uk` renders (no raw keys); every captured page text has no `undefined`, `NaN`, `[object`, `{{`.
- Screenshots: `s1-pro-dashboard-en-1280.png`, `s1-monitor-dashboard-en-1280.png`, `s1-agency-dashboard-en-1280.png`, `s1-pro-dashboard-en-390.png`, `s1-agency-dashboard-uk-1280.png`.

## 2. Empty-state account — PASS
DB with seeded accounts and no runs, API clock 2027-01-11T10:00Z. Monitor and Pro site dashboards: 200, `state: empty`, headline `availability: no-data-yet`, share null, 0 answers, `runs: []`, `latestRun: null`, trend 0 points, share of voice null, no `missingWeeks`. UI: "No results yet. The first check has not finished…", each question "Not asked yet.", no percentages. Account without a subscription: `/monitoring/sites` 200 `access.state none, reason no-subscription, sites []`; UI "Monitoring needs a subscription"; its request for a Pro site dashboard is 404. (`s2-*`)

## 3. Daily-cap deferral — PASS
`MONITORING_DAILY_USD_CAP=0.4` (cap 400,000), one Monitor account, observer steps.
- 2027-01-11 09:00: run `weekly/2027-W02` → `deferred (service-cap)`, 47/75 answers, 384,830 spent; job `pending(service-cap)`, notBefore 2027-01-12T00:00Z; day marked alerted once; the ticks at 15:00 and 21:00 spend nothing.
- 2027-01-12 03:00: run `completed` 75/75, cost 608,285; day 2 spent 223,455.
- Nothing lost: 75 answers = 75 distinct (question, engine, attempt), 0 not ok, answer cost = run cost = ledger (608,285) = day1 + day2; 75 results. The 47 paid answers of day 1 were kept and 28 were added.
- UI while deferred (`s3-cap-deferred-day1-en-1280.png`): "The latest check was postponed and will run later. The results below do not include it yet.", recent checks "Postponed". After resume (`s3-cap-resumed-day2-en-1280.png`): "Completed. 25 of 25 questions were asked", 40% (20 of 50), "Still collecting" banner for the thin window.
- See defect D1 (0 of 0 while postponed).

## 4. Budget-stopped notice, "N of M" — PASS
Pro `weekly-runs` cap set to committed + 270,000 at 2027-01-18 09:00 (SQL, throwaway DB), `--fake-script flip --fake-switch-week 2027-W03`, stepped until the week ended.
- Runs (Pro W03, 3 sites): site 1 `budget-stopped (budget)` 1/30 first answers, cost 5,425; site 2 0/30; site 3 30/30 + 2 re-asks (258,025). 59 answers `budget-skipped`, cost 0; ledger committed 996,980 ≤ cap 1,003,530, `boundViolationAt` null.
- Owner alert: exactly 1 `run-budget-stopped` line and 1 marker job `budget-stop-alert:<pro account>:2027-01-11T09:00:00.000Z:weekly` for the 3 stopped runs.
- API (`s4-budget-api.txt`): site 1 `runs[W03] budget-stopped planned 10, asked 0`, `excluded.budgetSkipped 19`; site 3 planned 10, asked 10, `unconfirmed 6`.
- UI: banner "The latest check (Week 3, from 18 Jan 2027) stopped early: 0 of 10 questions were asked. The rest were skipped to stay within your plan's checking allowance…"; usage line "Stopped early (allowance). 0 of 10 questions were asked."; recent checks table "Stopped early (allowance) | 0 of 10". Site 3 shows "10 of 10". Headline shows the 21 answers that exist (8 of 21 = 38%), not a made-up figure. (`s4-budget-stopped-site1/site3-en-1280.png`)
- Note: "0 of 10" for site 1 although 1 first answer was paid follows the D-C48 definition (a question counts only if none of its items was skipped).

## 5. Model-change mark and Gemini label — PASS
`--fake-script model-switch` (switch week default 2027-W03). API clock 2027-02-22: `modelChanges: [{engine chatgpt, periodKey 2027-W03, from gpt-6-luna, to gpt-6-luna-2027-01-04}]`. UI: numbered dashed marker "1" on the chart at 18 Jan plus "Model changes: ChatGPT switched from gpt-6-luna to gpt-6-luna-2027-01-04 in Week 3, from 18 Jan 2027. Figures before and after may not be comparable." Gemini card: badge "Model knowledge, no web search" (`searchMode: model-knowledge`); ChatGPT and Perplexity "Searches the web". (`s5-*` PNGs)

## 6. Gap after a skipped week — PASS
Note: the scheduler catches a missed week up when it is next started (a first attempt with a skipped start produced W04 anyway). The gap was therefore made by deleting the W04 weekly runs of the throwaway DB (cascade removes their answers and results; W02, W03, W05, W06, W07 remain, 30 results each for the site).
API: `missingWeeks: ["2027-W04"]`; every trend series has the W04 point with `share: null, answered: 0` (not 0.0); the headline window W04..W07 holds 60 answers (3 weeks), not 80. UI: hatched band at W04 with the note "Hatched band: no finished check that week. That is missing data, not 0%." and lines broken across the gap. (`s6-gap-trend-section-en-1280.png`)

## 7. W53 → W01 — PASS
Seed at 2026-12-14, `--weeks 8 steady`. Week keys of weekly runs: 2026-W51 (12-14), W52 (12-21..27), **2026-W53 (12-28..2027-01-03)**, **2027-W01 (01-04..10)**, 2027-W02 … 2027-W05. Postgres `to_char(…,'IYYY-"W"IW')` disagrees with `periodKey` on 0 of 112 runs; no `2026-W54`, `2027-W00` or `2027-W53` key exists.
To make an off-by-one visible, the W53 results of site 1 were set to 0 mentioned of 20 (others 4 of 20). Expected rolling-4-week series computed independently: W51 0.20, W52 0.20, **W53 0.1333**, W01 0.15, W02 0.15, W03 0.15, W04 0.20, W05 0.20. API trend: identical, all 8 points on consecutive keys. Headline windows read 2026-W53..2027-W03 (16 of 80) and 2026-W52..2027-W02 (16 of 80), both equal to SQL; UI labels "28 Dec 2026 – 24 Jan 2027, rolling 4 weeks" and recent checks "WEEK 53, FROM 28 DEC 2026", "WEEK 1, FROM 4 JAN 2027". (`s7-*`)

## 8. Ownership — PASS
Real HTTP with logged-in seeded accounts (`s8-ownership-http.txt`):
- Owner (Pro): dashboard 200, question results 200.
- Agency → Pro's site dashboard: 404 `monitored site not found`; → Pro's site question results: 404; Agency's own site + Pro's question id: 404 `question not found`; Monitor → Pro's site: 404. No 403 anywhere.
- Foreign-site 404 body md5 = nonexistent-site 404 body md5 (`fb374383…`); foreign-question = nonexistent-question (`d7d1cf4f…`).
- No session: both routes 401 `authentication required`.
- Web: Agency opening Pro's site id and a nonexistent id both show "This site is not among your monitored sites."; foreign question id shows "This question was not found. It may have been removed from this site."; no session shows the public home with the sign-in prompt; own question page for the owner shows the answer, model, sources. (`s8-web-*` PNGs)

## 9. Over-bound — PASS
`--weeks 3 --fake-script over-bound`, all accounts. First over-bound answer per budget: the budget records `boundViolationAt` (5 budgets: Monitor/Pro/Agency weekly, Pro/Agency monthly), the settled actual is stored (15 `failed` answers, 277,940 micro-USD = the 5 budgets' committed 55,588 each), every later item is `budget-skipped` (1,608), all 1,623 results `no-answer`. Owner alerts over three weeks: exactly one `bound-violation` per (account, budget kind) and one `run-budget-stopped` per (account, cadence), no repeats in weeks 2 and 3 (5 + 5 lines, 5 marker jobs). The budget refuses all further reservation, so no more paid calls happen after the violation.
Dashboard honesty (API clock 2027-02-01): all three tiers `state: collecting`, headline `share: null, answered 0, excluded {failed 2, budgetSkipped 148/58/58}`, share of voice null, monthly shares null, runs `budget-stopped` with 0 or 1 of 10 asked. UI shows "—" and "No answers in this window yet.", not 0%. (`s9-*`)

## Defects (all LOW)
- D1. A postponed (service-cap) weekly run shows "0 of 0 questions were asked" and the page stays in the `empty` state although 47 of 75 answers are already paid and stored. Cause: `VisibilityRun.modelIdsJson` is written only at completion (`apps/api/src/monitoring/runs/run-store.ts:128` initial `'{}'`, `:150` at finish), and `plannedQuestionCount` in `apps/api/src/monitoring/dashboard/run-window.ts:74-81` needs it to derive the planned question count for an open run (falls back to rows = 0). Repro: scenario 3, API clock 2027-01-11T10:00Z before the resume. No data loss; the wording is misleading.
- D2. A bound-violation stop (provider reported usage above the bound, owner action needed) is shown to the customer with the same text as an allowance stop: "…skipped to stay within your plan's checking allowance" (`apps/web/src/monitoring/dashboard-copy.ts:217`, `:232`), because both end as `budget-stopped` with reasons `budget`/`blocked` shown alike. The cause is not the customer's plan. Repro: scenario 9, any dashboard.
- D3. Carried from 5b, still present: after a service-cap deferral the finished job keeps `statusReason = 'service-cap'` with `status = done` (`apps/api/src/monitoring/queue/worker-loop.ts:245` sets it; success does not clear it). Cosmetic (`done(service-cap)` in the observer output).
- Observation (not a defect): the "Where to appear" list includes domains found in answers that are competitors' own sites (e.g. dentcare.test) with "Add or complete your business profile here". With tracked competitors = 0 nothing marks them as competitors. Fixture-driven; product call.
- Observation: for a budget-stopped run with all first answers asked but re-asks unpaid (site 3), the text "10 of 10 questions were asked. The rest were skipped" reads oddly; the skipped items are re-checks, flagged only by the per-question "not re-checked" label.

## Not measured
- Real providers and real-answer parsing (fake engines only); owner-alert email delivery (log lines and marker jobs only, no mailer configured).
- Fixture artifacts: fake citations use `example.test`, so "Your site" matches by registrable domain of the QA domains; the Pro/Agency `finishedAt` of data is later than the shifted API clock in some screenshots.
- Design checks (360/768 widths, ru): only 390 and uk smoke were taken; those belong to the design stage.
- Gaps from a real missed week (scheduler catches up); the gap was produced by deleting that week's rows.
- Dashboard under a monthly-only budget-stopped run beyond the Pro/Agency cases shown; third service month; worker crash mid-run.

## Cleanup
API (pid 15274) and Vite (pids 91107, 91133) stopped by pid; container `p5-qa-pg` and worktree `FluxRadar-p5-qa` removed; my scratch files deleted.
