# QA report: AI visibility monitoring subscription

Branch `feat/monitoring-subscription`, PR #169. Every check ran locally on loopback, with synthetic accounts, fake assistants, fake Creem and fake Telegram. No real customer data, keys or production URLs were used. The only real network calls were the public NBU and NBP exchange-rate endpoints (package 9, scenario 2).

## How each package was checked

Each package went through a chain of independent checkers. The author never checked their own work.

1. **Verify.** The checker read the real diff and ran the tests. Mutation testing then broke each claimed guard to prove that a test fails.
2. **Review.** A separate reviewer looked at money, access rights and API spend.
3. **Design.** For UI packages, a design check at 375 and 1280 px in en, uk and ru.
4. **Live QA.** On the local harness.

Each package was allowed at most three fix rounds. Where a package was merged with items still open, the decision and the carried items are recorded in PLAN.md, PLAN-678.md and PLAN-9.md (D-C26, D-C31, D-C82, D-C85, D-C105, D-C108).

## Live QA results

| Scope | Result | Evidence |
|---|---|---|
| Subscription lifecycle on the merged result. 217 checks: purchase and entitlements, upgrade, downgrade with the 72 h send, cancel and resume, paused resume, extra sites, resubscribe with the first-only 14-day refund, refund, dispute and deletion tombstones, generation through the API with the ledger, kill switch. | PASS | `evidence/qa-merged/` |
| Package 3: queue, scheduler, budgets (caps, week 53, grace, catch-up, entitlement, 30% rule) | PASS | `evidence/3/` |
| Package 4: question sets and generation (ownership, validation, limits, spend, duplicates, rate limits) | PASS | `evidence/4/qa/` |
| Package 5: runs, metrics, sources, directories, dashboard (9/9) | PASS | `evidence/p5/qa.md` |
| Packages 6–8, cross-package: Telegram, digest, alerts, unsubscribe, actions, drafts, grant scans, PDF, Agency branding | First pass FAIL on D1–D5; after the fixes, recheck PASS | `evidence/qa-cross-package-2026-12-28/`, `evidence/qa-recheck-2026-12-28/` |
| Package 9: kill switch, pricing with FX, free snapshot end to end, abuse limits, failures, methodology, retention, legal drafts not served, paused snapshots, dead jobs, monthly limit line, held grant retry (8 scenarios plus 5 extra) | PASS | `evidence/p9/README.md` |

## Fixed because QA or the final checks found them

- **Time comparisons in raw SQL.** On a database session outside UTC, budgets read as spent, live jobs on their last attempt failed early, and some row locks matched nothing. Every Date bound in raw SQL is now converted to UTC. All 1413 monitoring, subscription and billing DB tests pass on UTC and on Europe/Kyiv (INT-8).
- **Free snapshot routing.** A new account with the tour still pending, or a visitor returning from Google sign-in, was sent away from the free snapshot link. Both now land on the page they asked for. The return address is validated so it cannot leave our monitoring pages: a 60,000-value fuzz test produced no address outside them (INT-9).
- **The emergency stop.** `MONITORING_SCHEDULER_ENABLED=false` did not stop on-demand question generation or FAQ drafts. Both now refuse before any spend; verified live with fake providers and with the network blocked (INT-10).
- **The FAQ and the extra-sites checkout.** `/faq` said "Nothing renews" while monitoring is on sale, and the extra-sites purchase showed no AI provider notice. Both fixed and checked live in en/uk/ru at 1280 and 375 (INT-11, INT-12; evidence/int11-12).
- **Copy that promised more than the code does:** a next-day retry, one search per monthly request, whole-month annual refunds, and directory names in Telegram. All are now corrected and pinned by tests (INT-8).

## Not measured

- Parsing of real assistant answers. It needs real provider keys (OWNER-QUEUE 23).
- Real Creem checkout and webhooks, real Telegram delivery, and exchange-rate calls from production egress.
- How providers actually honour a search limit. We ask for one search; a provider can run more (OWNER-QUEUE 25).
- The production database time zone. It is expected to be UTC; check with one read-only `SHOW timezone;` (OWNER-QUEUE 42).
- A monthly report PDF for a finished service month on the live harness.
- nginx language redirects such as `/checks?lang=uk`. The local static server does not run nginx.

## Seen, not changed (pre-existing or outside this PR)

- A Partial one-time or monthly scan shows the score chip "Completed" above "A section could not be read". The chip is the score verdict, not the scan status. This behaviour is already on main.
- A retry after a failed Google sign-in no longer knows the original deep link. This applies to every deep link and is already on main.
- If every ask gets a 429 response, the per-provider back-off (up to 5 minutes) keeps a snapshot "running" for minutes. This was seen only with the fake failure script.
- Two web tests failed once each under heavy load (`Report.free-checks`, `free-check-link`) and pass when run alone. Neither file is touched by this PR.
- The comment at `packages/contracts/src/monitoring-reports.ts:90` still quotes the old "1 search each" wording. It is a comment only.
