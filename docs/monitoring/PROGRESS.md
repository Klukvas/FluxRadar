# Progress

Working branch: feat/monitoring-subscription
PR: https://github.com/Klukvas/FluxRadar/pull/169 (draft)
Package branches: `feat/monitoring-<pkg>` from the working branch, each in its own worktree under `~/Desktop/Projects/.worktrees/`, merged back into the working branch.

| # | Package | Size | Status | Branch | SHA | CI |
|---|---|---|---|---|---|---|
| 1 | Step 0 facts, plan, decision review | - | done (FACTS, PLAN v2, COSTS v2, OWNER-QUEUE 1–17) | feat/monitoring-subscription | baec43b2 | — |
| 0 | Gemini without search in one-time scans | S | done (verify PASS, review approve-with-changes → fixed, re-verify PASS) | feat/monitoring-subscription | 1a9d7b40 | green (4a10d975) |
| 2a | Foundation: schema, config, access, sites, consent, SpendGuard, scaffolding, QA harness | M/L | merged; design FAIL after 3 rounds, open items moved to package 5 (D-C26) | feat/monitoring-2a | 1f53bd46 (working branch 71aac677) | green (71aac677) |
| 2b | Creem subscription lifecycle | L | merged (D-C31): verify PASS, money review approve-with-changes after 3 fix rounds, security approve-with-changes, live QA PASS (~230 checks); design FAIL moved to package 2c | feat/monitoring-2b | d9065daf | green (ebd182fc) |
| 2c | Subscription UI fixes | M | merged: design recheck PASS (all 8 HIGH/MEDIUM fixed), verify PASS after 3 fix rounds (web 5551/5552, the one failure an unrelated load flake), money review approve-with-changes (1 LOW → server follow-up) | feat/monitoring-2c | 6ac972e8 | green (76c2bf13) |
| int | Integration of 2b, 3, 4 (API) | M | merged: verify PASS after 3 fix rounds (scoped DB 696 ×3, whole api DB 1264/1269 with only the 5 known src/deploy failures), review approve (2 LOW → package 5) | feat/monitoring-integration | 79b768c3 | green (76c2bf13) |
| 2d | Subscription server follow-up (D-C33: past-due cancel, add-on edge cases, 72 h add-on send, add-on dates) | M | merged: money review approve after 3 fix rounds (2 BLOCKING found and fixed: stale-row cancel, paid add-on sites dropped early), verify PASS (API DB 697 ×3, web 5601/5601); residuals accepted in PLAN | feat/monitoring-2d | a6ad6e05 | green (be85cf84) |
| 3 | Queue, scheduler, budgets | M | merged: verify PASS ×3, review approve-with-changes after 2 fix rounds (lows moved to the integration step), live QA PASS (caps, W53, grace, catch-up, entitlement, 30% rule) | feat/monitoring-3 | fbb291a7 | green (151ff653) |
| 4 | Question sets, templates, generation | M | merged: verify PASS ×3, review approve-with-changes, design PASS after 3 fix rounds, live QA PASS (ownership, validation, limits, generation spend, duplicates, access, rate limits) | feat/monitoring-4 | 792d46bf | green (86fa6bb1) |
| 5 | Runs, metrics, sources, local directories, dashboard, trends | L | done: 5f, 5a, 5c, 5d, integration step, 5b, 5e merged; package-5 integration verify PASS, review approve-with-changes → integration fix in 3 rounds (run question count stored, D-C57, migration 20261224140000 adds one nullable column; stop cause; where-to-appear; plurals; focus timer CI error), each round verify PASS and re-review approve; live QA PASS 9/9 (evidence/p5/qa.md); design PASS, spot check PASS with 1 MEDIUM carried (status chip clipped at 360 px) | feat/monitoring-p5fix-api | 93e3dd95 (merge 85cef1d2) | green 13/13 (6eb5fabe) |
| 6 | Site health, alerts, digest, Telegram bot | M | in progress: 6b (email alerts, digest, unsubscribe) merged — verify PASS ×3, review approve after 2 fix rounds (Europe/Kyiv kept, idempotent sends, one-row claims); 6a (weekly health check, alert episodes) merged — verify PASS ×3, review approve-with-changes after 2 fix rounds (own origin, no false outage on redirects or bot challenges, retired actions stay retired, D-C74); 6c (notification settings, unsubscribe page, alerts panel) merged — verify PASS ×4, review approve after 1 fix round (no token to analytics, chosen zone kept), design PASS after 2 rounds; 6d pending | feat/monitoring-6b, feat/monitoring-6a, feat/monitoring-6c | 1997c6c4, c9fdfe53 | see merges |
| 7 | What to fix and draft generator | M | in progress: 7a (action list) merged — verify PASS ×3, review approve-with-changes after 2 fix rounds (resolution by the closing run, answers counted, no answer hosts in titles, D-C70 month finality); 7c (actions panel, draft dialog) merged — verify PASS ×4, review approve-with-changes, design PASS on M/L after 3 fix rounds (phone dialog, 3-item fold, focus trap D-C73); 7b (FAQ, structured data and llms.txt drafts) merged — verify PASS ×4, review approve-with-changes after 2 fix rounds (no facts in brackets, no draft text in logs, D-C77–D-C79) | feat/monitoring-7a, feat/monitoring-7c, feat/monitoring-7b | 55613cd6, df4371bb, a0485908 | see merges |
| 8 | Monthly grant scans, PDF, Agency branding and extra sites | M | in progress: 8a (grant scans) merged — verify PASS ×4, review approve after 3 fix rounds (fail-closed boot, min of plan/grant/operator limit, stop reasons across stages, D-C71 safeguard hold, account budget check); 8b (monthly report list and PDF) merged — verify PASS ×2, review approve-with-changes after 1 fix round (failed scans honest, retention-safe list, D-C75); 8c (reports screen, Agency extra-sites link) merged — verify PASS ×3, review approve after 2 fix rounds (iOS download, honest refresh notice), design PASS (3 LOW carried over) | feat/monitoring-8a, feat/monitoring-8b, feat/monitoring-8c | 230e65ab, 7a77972f, 0db0a37e | see merges |
| 9 | Pricing, free snapshot, methodology, legal DRAFT | M | pending | — | — | — |
| QA | QA report and PR description | - | pending | — | — | — |

Decision review: four independent opinions (architecture, scope, risk, testability), all approve-with-changes; decisions D-C1…D-C16 in PLAN.md section 3. An independent recheck of COSTS.md v2 arithmetic runs alongside package 2a.

Status notes (2026-12-23):
- 2a: verify PASS ×3, review approve (after round 1), live QA PASS (round 2), design FAIL → fix round 3 (last) → design recheck FAIL (2 medium, 3 low; the earlier 8 failures fixed) → merged per D-C26, open items in package 5. Commits a163cc4b, da495869, 1008b2a4, 1f53bd46 on feat/monitoring-2a.
- 2b, 3, 4 started from 2a candidate da495869 in their own worktrees (FluxRadar-mon-2b/-3/-4); the final 2a is merged into each before its checks.
- 4: built; follow-up (router wiring, resume vs question limit) before checks. Decision D-C22: question generation for a newly activated site is allowed at once even right after an upgrade (bounded by 2 per site per service month and the account budget, ≈ $0.07/site) — exception to D-C17.
- Carry-overs: 2b — deletion copy for scheduled_cancel, expiry of abandoned `incomplete` checkouts; 3 — keep `question-generation` MonitoringJob rows (status done, slot counters) out of the queue; resume never creates a second monthly run/grant; 8 — terminalize void-grant scans, assert Partial, white-label gate for grant scans.

- Working branch: after the 2a merge a frontend test from main failed because the header flag read made a second prices request; fixed by sharing one page-load prices read (verified), CI green on 71aac677.

- Merged result f45e096e: live QA PASS on all 9 assertions (purchase and entitlements, upgrade, downgrade with the 72 h send, cancel/resume and paused resume, extra sites, resubscribe and first-only 14-day refund, refund/dispute/deletion tombstones, generation through the real API with the ledger, kill switch), 217 checks, evidence/qa-merged. CI on f45e096e: one E2E test still clicked the old plan change without the new confirm; spec updated in 76c2bf13 (verify PASS).

- CI green on 76c2bf13 and 5db81378 (13/13). Package 2d merged at 17fb3393.

- Package 5 split into 5a–5f after a two-auditor council (money, architecture); decisions D-C34–D-C56 in PLAN, split in PLAN-5.md. Wave 1: 5c and 5f running, 5a next; 5d in the first free slot; 5b after 5a; 5e after 5b and 5c.

Next step: 6a, 6b, 6c, 7a, 7b, 7c, 8a, 8b, 8c merged; the 6c+8c join fix (int6c8c) merged and CI GREEN 13/13 on 0cd5ca60. 6d (Telegram) in fix round 1 after verify PASS and review approve-with-changes (D-C80). Then the 678 integration step (§6.3) with all carry-overs.
