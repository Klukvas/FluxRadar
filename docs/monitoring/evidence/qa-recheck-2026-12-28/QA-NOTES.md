# Re-check of D1-D10 and INT-6, 2026-12-28

Verdict: PASS. Commit 43d15b66. Loopback only, synthetic accounts, fake assistants, fake Telegram, local fixture site.

Harness: throwaway Postgres 17, API from source, built web behind a local proxy, `monitoring-qa-clock.ts` with
the monitoring scheduler on. Weeks 2026-11-02 to 2027-02-08. Monthly PDFs and later-dated reads used a second
API instance with a shifted process clock.

| ID | Result | Evidence | What was seen |
|---|---|---|---|
| D1 | PASS | d1-d2-source-and-clock.log | `src/index.ts` imports and serves from source. |
| D2 | PASS | d1-d2-source-and-clock.log | Three weeks in one call and every later week exit 0, no keep-alive preload. |
| D3 | PASS | d3-web-sources.jpg, d3-web-directories.jpg, d3-d9-monthly-pdf-p2-en.jpg, d3-d9-monthly-2027-01-en.txt | dentcare.test and dentalkyiv.test are marked Competitor on web and are not listed as directories on web or in the PDF "What to fix". reviews.example-guide.test is still listed. |
| D4 | PASS | d4-monthly-scan-report.jpg, d4-control.log | Monthly scan report: no button, no action-plan request. Control with the monthly flag forced off in the browser: button and request appear. |
| D5 | PASS | d5-by-assistant-en/uk/ru.jpg | No collisions in the "By assistant" table. |
| D6 | PASS | d6-health-cards-en.jpg, d6-health-cards-uk-390.jpg, d6-digest-directories.txt | Cards name their page, the long path wraps in full at 390 px. Digest folds cited directories into one line with no host, "3 sites" for three hosts, singular for one. |
| D7 | PASS | d7-d8-alerts.txt, d7-web-alerts-en.jpg | Egress location named in email (en, uk, ru), Telegram (uk, ru) and web (en). |
| D8 | PASS | d7-d8-alerts.txt | 81 uk/ru dates across all mails and Telegram messages, no double full stop. |
| D9 | PASS | d9-int6-pdf-lines.txt | "Plan: Complete. Partial: ..." in en, uk, ru; no "?." in any of five PDFs. |
| D10 | PASS | d10-unsubscribe-json.log | Unsubscribe with a JSON body answers 200; malformed JSON elsewhere answers 400. |
| INT-6 redirect | PASS | int6-actions-before-after.txt, d9-int6-pdf-lines.txt | A page answering 301 to the home is retired and its weekly-check findings leave actions, digest and the month's PDF. With more than ten candidates another page takes its slot. Issues from a monthly scan taken while the page was live stay until the next monthly scan. |
| INT-6 retry refusal | PASS | int6-retry-refusal-uk.jpg, int6-retry-refusal-ru.jpg | 409 MONITORING_GRANT_UNAVAILABLE shown in the page language. The refusal was forced by marking the scan's budget as spent. |

## Seen on the way (none blocks this re-check)

1. Minor, this branch: the folded multi-site directory line links to the site list but the link says
   "Open this site in FluxRadar" (`apps/api/src/email/monitoring-digest-email.ts:254`,
   `apps/api/src/monitoring/alerts/digest-content.ts:284`). See d6-digest-directories.txt.
2. Russian digests show scan-issue action titles in Ukrainian
   (`apps/api/src/monitoring/actions/action-copy.ts:30-33`, a stated fallback).
3. Also on main: a URL that 301s to the home is kept as a second "/" page, so every home-page finding of a scan
   is counted twice (`packages/crawler/src/crawler.ts:547`, `:676`). See extra-redirect-duplicate.txt.
4. Not investigated: with the monitoring scheduler off, the API still processed already queued monthly scans
   without the monitoring scan wiring (`apps/api/src/monitoring/monthly/grant-scan-wiring.ts:237`).
