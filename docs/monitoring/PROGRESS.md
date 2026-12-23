# Progress

Working branch: feat/monitoring-subscription
PR: https://github.com/Klukvas/FluxRadar/pull/169 (draft)
Package branches: `feat/monitoring-<pkg>` from the working branch, each in its own worktree under `~/Desktop/Projects/.worktrees/`, merged back into the working branch.

| # | Package | Size | Status | Branch | SHA | CI |
|---|---|---|---|---|---|---|
| 1 | Step 0 facts, plan, decision review | - | done (FACTS, PLAN v2, COSTS v2, OWNER-QUEUE 1–17) | feat/monitoring-subscription | baec43b2 | — |
| 0 | Gemini without search in one-time scans | S | done (verify PASS, review approve-with-changes → fixed, re-verify PASS) | feat/monitoring-subscription | 1a9d7b40 | green (4a10d975) |
| 2a | Foundation: schema, config, access, sites, consent, SpendGuard, scaffolding, QA harness | M/L | in progress | feat/monitoring-2a | — | — |
| 2b | Creem subscription lifecycle | L | pending (after 2a) | — | — | — |
| 3 | Queue, scheduler, budgets | M | pending (after 2a) | — | — | — |
| 4 | Question set: generation, niche templates, editor | M | pending (after 2a) | — | — | — |
| 5 | Runs, metrics, sources, local directories, dashboard, trends | L | pending | — | — | — |
| 6 | Site health, alerts, digest, Telegram bot | M | pending | — | — | — |
| 7 | What to fix and draft generator | M | pending | — | — | — |
| 8 | Monthly grant scans, PDF, Agency branding and extra sites | M | pending | — | — | — |
| 9 | Pricing, free snapshot, methodology, legal DRAFT | M | pending | — | — | — |
| QA | QA report and PR description | - | pending | — | — | — |

Decision review: four independent opinions (architecture, scope, risk, testability), all approve-with-changes; decisions D-C1…D-C16 in PLAN.md section 3. An independent recheck of COSTS.md v2 arithmetic runs alongside package 2a.

Next step: package 2a implementation, then verify → review → design → live QA.
