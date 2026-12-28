# Live QA, monitoring branch, commit af90e072 (2026-12-28)

Harness: local Postgres 17 (tmpfs, no volume), built API on 127.0.0.1, built web behind a local proxy,
fake providers, fake Telegram server, mock mailbox, fixture site, synthetic accounts only.
Weeks were driven by `monitoring-qa-clock.ts` (needed `--experimental-transform-types` and a
keep-alive preload, see D1 and D2).

Verdict: FAIL (flows work; fix D3, D4, D5 and D1 before the flag is turned on).

## Defects

| ID | Severity | What | Where | Repro | Evidence |
|----|----------|------|-------|-------|----------|
| D1 | medium | API `dev` script and QA scripts cannot load the source: TypeScript parameter properties (none on origin/main). Built `dist` is fine | apps/api/src/monitoring/monthly/grant-capabilities.ts:85, monthly/fake-search-cap-provider.ts:24, reports/monthly-pdf.ts:36-39 | `cd apps/api && node -e "import('./src/index.ts')"` | defect-node-src.log |
| D2 | medium-low (tooling) | QA clock exits 0 silently partway through health weeks: only an unref'd limiter timer is left | packages/safe-fetch/src/rate-limit.ts:93 | run the clock with `--weeks` without a keep-alive | none |
| D3 | medium | Competitors are listed as "directories" with an "appear there" action: a competitor named without a domain is not excluded | apps/api/src/monitoring/sources/local-directories.ts:277, sources/sources.ts:65-74 | Pro site, fake answers naming DentCare without a domain: "dentcare.test is a directory for your market" (also in the monthly PDF) | actions-competitor-sites-as-directories.jpg, pdf/month-pro-s1.pdf |
| D4 | medium | Monthly-scan report offers "Write the Action Plan"; the server always answers 403 "not included in this plan" | apps/web/src/ActionPlan.tsx:168 (gates on plan only, ignores grantRequestLimit); server action-plan/service.ts:101 | open a monthly scan report (Complete), press the button | grant-report-action-plan-403.jpg |
| D5 | low-medium | Monthly PDF "By assistant" table: headings and cells collide ("NamedWeeks", "60% (24/40)2026-W46"), en/uk/ru | apps/api/src/monitoring/reports/monthly-pdf.ts:156-159 | download any Pro/Agency monthly PDF | month-table-overlap-1.png |
| D6 | low-medium | Health actions do not show which page: identical cards repeat (params carry `url`); digest lines "Appear on a site the answers often cite" repeat without a site name | apps/web/src/monitoring/actions-copy.ts:500; api actions/action-copy.ts:197-201; email/monitoring-digest-email.ts (actionLine) | Pro dashboard, two "Meta description is missing" cards | actions-health-no-page-duplicates.jpg |
| D7 | low (spec) | Slow-response alert does not name the egress location (PLAN-678.md line 271 and 6.3 item 2) | apps/api/src/email/monitoring-alert-email.ts:132,152,172; telegram/messages.ts; web alerts-copy.ts:143 | fixture `slow` after 3 baseline weeks | telegram-excerpt.json |
| D8 | low (copy) | Double full stop after the date in uk/ru alerts ("2026 р..") | email/monitoring-alert-email.ts:236,245; telegram/messages.ts:61,75 | any uk/ru alert | mail/alert-robots-uk.txt |
| D9 | low (copy) | Monthly PDF: "Complete Partial: some checks did not run"; "business?. Your business" | reports/monthly-pdf.ts:234 and :263 | monthly PDF | pdf/month-pro-s1.pdf |

Observations, not counted: saved FAQ drafts cannot be reopened once the 10 monthly slots are used
(button hidden); 409 messages show in English whatever the interface language; an item with no
citations stays open; a mailer outage longer than the 5 attempts (about 4 hours) drops those emails.

## Flows

| Flow | Result | Evidence |
|------|--------|----------|
| Telegram link, alerts, weekly digest, block then unlink (email still sent) | PASS | tg-01-linked.jpg, telegram-excerpt.json |
| Digest gating: digest off, Telegram switch off; agency with digest off still refreshes actions | PASS | telegram-excerpt.json |
| Digest: one per account per ISO week, empty account none, uk/ru/en, top actions | PASS (D6) | mail/digest-uk.txt |
| Robots alert, no repeat, resolved, came back, unsubscribe headers | PASS (D8) | mail/alert-robots-uk.* |
| Down, blocked 403, markup removed, slow response | PASS (D7) | telegram-excerpt.json |
| Daily alert cap (10) | NOT EXERCISED: at most 3 per account per day arose | none |
| Failed email is retried and sent once (under the 5-attempt cap) | PASS | none (database rows) |
| Unsubscribe: one-click, unknown token, GET 303, signed-out page digest/all in en/uk/ru | PASS | unsub-*.jpg |
| Kill switch off: routes 404, unsubscribe still works | PASS | kill-switch.log |
| Webhook wrong secret 401 then 429; bot token and secret absent from logs | PASS | webhook-secret.log |
| Health check to alert to fix-health action, resolved by re-check | PASS (D6) | dashboard-pro-site1.jpg |
| Monthly-scan issues to fix-scan-issue action, link opens the scan's issues | PASS | none |
| Done, dismiss, impact before/after (shifted-clock API), dismissed stays dismissed | PASS | none |
| Disabled question retires its action | NOT EXERCISED | none |
| Drafts: schema, FAQ with placeholders, llms.txt, banner, markup in brand name stripped, 11th FAQ 409, spend on generation budget | PASS | draft-limit.log, draft-llms.log |
| Directory link shows "linked-from-site" (API, shifted clock; web label not viewed) | PASS | directory-link.log |
| Cancelled subscription: not writable, write 403 | PASS | cancelled-subscription.log |
| One monthly scan per site per month, Basic/Complete, no purchase, Free check untouched | PASS | none |
| "up to N assistant requests" label: web report, print view, PDF | PASS (D4) | grant-report-label-web.jpg, grant-report-print-unbranded.jpg, pdf/scan-* |
| Branding only when white label: Pro plain despite a branding row, Agency branded (3 sites) | PASS | cover-*.png |
| Monthly reports: Monitor list and upsell only (403 on PDF), Pro plain, Agency branded, 4 ISO weeks line, no answer text or usage | PASS (D3, D5, D9) | pdf/month-*, monthly-reports-list-pro.jpg |
| Retry: spent budget 409, safeguard hold 409 with its own message, past month 409 | PASS | retry-409.log, retry-409-paused-ui.jpg |
| Lowered budget gives a Partial scan "monthly cost limit reached" | NOT REPRODUCED: under 98000 uUSD left the scan is skipped before it starts; 118000 did not run out with fake prices | none |
| Voided month: REPORT_VOID, list shows void (set in the database) | PASS | none |
| Refund event voids the grant | NOT CHECKED: send-creem-event.ts has no refund event | none |
| Ownership: other account gets 404 (sites, reports, actions, questions, alerts, drafts, pause, scans) | PASS | none |
| apps/api/src/index.ts is 884 lines (limit 893) | PASS | none |

## Not measured

Real email and Telegram delivery, real assistants and prices, real TLS expiry, crawl egress through
the production proxy, real payment events.

## Harness artefacts (not defects)

Real time is 2026-12-28 while the clock wrote weeks into 2027, so some screens show future weeks.
Monthly scans ended Partial because the fixture has no UX fake and no reachable performance service.
TTFB medians of 1 ms come from the loopback fixture.
