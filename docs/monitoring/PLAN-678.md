# Packages 6, 7 and 8 — split into work packages (v1)

v1, 2026-12-24, for the council. Open decisions are D-C58…D-C69 in §7. Once the council rules, they go into PLAN §3.
Sources: PLAN.md v3 §8 (packages 6, 7, 8, 9), §9–§18, D-C4/C6/C9/C12/C13/C17/C21/C22/C41/C45/C46/C50/C55; carried items (the status-chip MEDIUM, the D-C45 site-link check, the 8 carry-overs in PROGRESS); COSTS.md v3; FACTS.md (D, F); OWNER-QUEUE 5, 10, 11, 13, 18, 23, 24; PLAN-5.md (format model); BRIEF.md. Code read on `feat/monitoring-subscription` at 6eb5fabe.

What the code already has, so these packages do not rebuild it:
- The scheduler already queues all four job kinds (`scheduler/weekly-work.ts`: `health-check` per site per ISO week at the site's slot, `weekly-digest` per account on Monday 12:00 UTC; `scheduler/monthly-work.ts`: `MonthlyScanGrant` + `monthly-scan` job per site per service month, with grant slots and frozen month terms). A handler module only has to set `scheduled = true`.
- Grant-scan guards exist: `guardGrantScanProvider` (`monitoring/ai-factory.ts:89`) wraps grant-scan GEO in `withSpendGuard` with scope `grant-scans`; `grantWorkDenial` / `grantReadDenial` (`monitoring/grants/grant-access.ts`) and `paidAccessDenial` (`billing/report-access.ts`) decide reads, retries and the worker. Action plans are already refused on grant scans (`action-plan/service.ts:577`).
- The gaps:
  - `index.ts:612` builds the scan `workerDeps` without `grantSpend`, so every grant-scan paid call is refused by the fail-closed default;
  - `export/pdf-routes.ts:167` still brands by `planSupports(scan.plan)`;
  - no 1-search clamp for grant scans;
  - a scan whose grant is void stays queued (`worker.ts:596`).
- Every env variable these packages need already exists in `monitoring/config.ts` and `.env.example`: Telegram trio, `MONITORING_DRAFT_MODEL`, `MONITORING_SCAN_AI_REQUEST_LIMIT`, `MONITORING_QA_ORIGIN_MAP`, `MONITORING_OWNER_ALERT_EMAIL`. One dev-only addition is proposed in D-C62.
- Placeholders exist (`AlertsPanel`, `ActionsPanel`, `ReportsScreen`, `AgencyExtraSites`, `NotificationSettingsScreen`, `UnsubscribeScreen`, the three `*-api.ts`). Contrary to PLAN §6, **none of them is mounted**: `MonitoringRoutes.tsx` has no notifications or reports view, and `SiteDashboard.tsx` mounts no alerts or actions panel. The whole `/monitoring` area requires a session, so the unsubscribe page cannot live there.
- All tables exist (2a migration): `HealthRun`, `HealthFinding`, `Alert`, `TelegramLink`, `TelegramNotification`, `ActionItem`, `ActionDraft`, `MonthlyScanGrant`, `MonitoringSettings` (with `unsubscribeToken`), `EmailNotification`, `ReportBranding`. `monitoring/retention.ts` already purges the monitoring `EmailNotification` kinds that start with `monitoring-`, sent `TelegramNotification` rows, health rows and drafts.

## 0. Rules for every work package

- **Stage prod.** No full lint/typecheck/test locally. A developer runs only the new and changed test files of its own work package. Verify runs the work package's scoped test files plus the diff check. GitHub CI on the PR is the gate, and its latest SHA must be green after each merge.
- **No commit trailers or tool credits.** Commits use `<type>(monitoring): …` and no `[skip ci]`. Developers do not push. The orchestrator merges.
- **Kill switch.** With `MONITORING_ENABLED` unset, every route added here returns 404 and no handler runs. The scheduler is not started, so `scheduled = true` changes nothing. `monitoring-disabled.integration.test.ts` stays green; its only possible exception is the unsubscribe POST (D-C61). `MONITORING_SCHEDULER_ENABLED=false` stops health crawls, digests, grant scans and the notification retry sweep, all at once.
- **Env.** Every variable stays optional and is read only in `monitoring/config.ts`. New variables (only D-C62's dev-only one) go into `.env.example` and the PR body. Nothing else is touched: no workflow, no compose file, no Caddyfile, no deploy script.
- **Money.** Every paid call goes through rate limiter → `withSpendGuard` → `DbSpendLedger`, with no bare provider:
  - drafts (7b): scope `generation`;
  - grant scans (8a): scope `grant-scans`.
  - Health probes, email and Telegram cost no provider money and are bounded by counts (§4).
  - The worst billing month stays Monitor $6.67 (27.6%), Pro $18.58 (28.2%), Agency $49.90 (24.0%), extra site $1.37 (11.0%) (§4).
- **Gemini never searches.** No package here sends a Gemini request with `webSearch`:
  - drafts run on `MONITORING_DRAFT_MODEL` (OpenAI, no tools);
  - grant scans use the scan pipeline's default providers (Claude + ChatGPT, per the grant consent rule A10), and package 0's no-search rule for Gemini stays.
  - 8a adds a test that a grant-scan request to `google` never carries `webSearch`.
- **Secrets only in env.** The Telegram bot token never appears in a log line, an error message, a URL that is logged, or a test snapshot. Pattern: `support/support-channel.ts:64-66`.
- **Every route:**
  - `requireAuth` unless it is the Telegram webhook or the unsubscribe POST;
  - ownership through `findOwnSite` / account id, with 404 (never 403) for a foreign id;
  - zod on every body, query and param;
  - limits through the shared `RequestRateLimiter` that `router.ts` passes in.
- **No wall clock.** Every module in `health/`, `alerts/`, `telegram/`, `actions/`, `drafts/`, `monthly/` and `reports/` takes `now: () => Date`. 678-0 adds these directories to `scheduler/no-wall-clock.test.ts`.
- **No real data in QA.** Use the local harness only:
  - `monitoring-qa-seed.ts` (refuses a non-local `DATABASE_URL`), `monitoring-qa-clock.ts`;
  - `MONITORING_PROVIDERS=fake`, the fixture site through `MONITORING_QA_ORIGIN_MAP`;
  - `FLUXRADAR_ENABLE_MOCK_EMAIL=true`, the fake Telegram server (D-C62).
  - No real domain is crawled, no real address is mailed, no real chat is messaged.
- **Legal stays DRAFT.** Nothing here edits `apps/web/src/legal/*`. Privacy-relevant facts (Telegram chat id and username, unsubscribe tokens, public-page health crawls, drafts kept 12 months) are handed to package 9 in §3 H.
- **Not changed by any work package of 6, 7 or 8:**
  - `apps/api/prisma/schema.prisma` and `apps/api/prisma/migrations/` (unless §2's exception is triggered);
  - every `package.json`, `pnpm-lock.yaml`;
  - `packages/contracts/src/index.ts` (all contract files are already exported);
  - `apps/api/config/monitoring/tiers.json`, `ai-prices.json`, `local-directories.json`;
  - `queue/job-store.ts`, `queue/worker-loop.ts`, `costs/budget.ts`, `scheduler/scheduler.ts`, `scheduler/weekly-work.ts`, `scheduler/monthly-work.ts`;
  - `apps/api/src/test-utils/monitoring-seed.ts`;
  - everything under `runs/`, `metrics/`, `questions/`, `subscriptions/`.
  - `monitoring/config.ts` and `.env.example` change only in 6d, and only if D-C62 (a) is taken.
- **Cut order** (bottom-up, never the core):
  1. the draft generator (7b);
  2. niche templates (package 4, already shipped; stays);
  3. the Telegram bot (6d);
  4. the Agency-branded PDF (the last commit of 8b).
  - Core, never cut: health, email alerts, digest, unsubscribe, actions list (6a, 6b, 6c, 7a, 7c), grant scans and the plain PDF (8a, 8b, 8c).
  - A cut adds no flag unless the code is already merged. The scheduler only creates kinds whose handler says `scheduled = true`, and a UI hides what the API reports as unavailable (`draftsAvailable`, `telegram.configured`). Each cut goes into the PR's "Not finished".
- **Design.** Every UI work package passes the design check: PNGs at 360 / 768 / 1440, en + uk, long brand names, long Ukrainian questions and action titles, empty states. Verdicts SYSTEM / INTERACTION / ACCESSIBILITY / SLOP / VISUAL, evidence in `docs/monitoring/evidence/<pkg>/design`. Existing components and tokens only.

## 1. Work packages

| Id | Goal | Kind | Depends on | Cut? |
|---|---|---|---|---|
| 678-0 | Scaffold: every shared file changed once, interfaces pinned as stubs, placeholders mounted, status-chip fix | API + web, no logic | working branch at 6eb5fabe (CI green) | no |
| 6a | Weekly health check, findings, diff, alert episodes, directory site links (D-C45), fixture-site variants | API | 678-0 | no |
| 6b | Email alerts, delivery + retry sweep, digest, settings, RFC 8058 unsubscribe, mailer headers | API | 678-0 (6a not needed: tests seed `Alert` rows) | no |
| 6c | Notification settings, public unsubscribe page, alerts panel, "linked from your site" wording | web | 6b first commit | no |
| 6d | Telegram bot: link codes, webhook, sender, link panel, fake Telegram server | API + web | 6b merged | yes (3) |
| 7a | Action list: derive, refresh, done/dismiss, impact, `top-actions` for digest and PDF | API | 678-0 | no |
| 7b | Draft generator (FAQ, schema, llms.txt) through the ledger, ≤ 10 per site per service month | API | 7a first commit | yes (1) |
| 7c | Actions panel and draft dialog | web | 7a first commit | no (the draft dialog hides when drafts are off) |
| 8a | Grant scans on: handler, `createGrantScan`, spend wiring, 1-search clamp, request limit, void terminalisation, white-label gate, QA scan drain | API | 678-0 | no |
| 8b | Monthly report data + PDF (plain), then Agency branding as its last commit | API | 678-0 (8a not needed: tests seed grant scans) | branding only (4) |
| 8c | Reports screen, Agency site-limit link, `e2e/monitoring-agency.spec.ts` | web + e2e | 8b first commit | no |

**Start order (at most 3 developers at once):**
1. **678-0 alone.** Small and wide, no logic. Verify + review + chip spot check, then merge. Nothing else starts before it.
2. **6a, 7a, 8a together.** These are the API cores, one per package. Each one's first commit is its contract or pinned file, where it has one (7a: contract + samples).
3. As slots free up, in this priority order: **6b → 8b → 7c → 6c → 8c → 7b → 6d**. A work package starts only if its "depends on" is met. 6c waits for 6b's first commit, 8c for 8b's first commit, and 6d for 6b merged. Drafts (7b) and Telegram (6d) are last on purpose, because they come first in the cut order.
4. **678 integration** (§6.3) after every merge: one fix step for cross-package items, then verify, review and live QA of the cross-package flows.

**Ownership rule.** Each path below has exactly one owner at a time. 678-0 touches every shared file once. After it merges, each shared file passes to the single owner named here, and only that owner edits it in this wave:

| Shared file | 678-0 does | Owner afterwards |
|---|---|---|
| `apps/api/src/monitoring/router.ts` | mounts all areas with one `MonitoringAreaDeps` | nobody (frozen) |
| `apps/api/src/index.ts` | mounts the public router, spreads `grantScanWorkerDeps` | nobody (frozen) |
| `queue/handler-types.ts`, `scheduler/timers.ts` | optional context fields, sweeps | nobody (frozen) |
| `scheduler/no-wall-clock.test.ts` | guards new dirs | nobody (frozen) |
| `apps/api/scripts/monitoring-qa-clock.ts` | `--dump-mail`, sweeps per step | 8a (scan drain) |
| `packages/contracts/src/monitoring-results.ts` | presence widening | nobody (frozen) |
| `packages/contracts/src/monitoring-alerts.ts` | — | 6b |
| `packages/contracts/src/monitoring-actions.ts` | — | 7a |
| `packages/contracts/src/monitoring-reports.ts` | — | 8b |
| `apps/api/src/email/mailer.ts` | — | 6b |
| `apps/api/src/monitoring/ai-factory.ts` | — | 8a |
| `apps/api/src/monitoring/dashboard/service.ts` | — | 6a (one call, ≤ 15 lines) |
| `apps/web/src/monitoring/MonitoringRoutes.tsx` (+ test) | views `notifications`, `reports` | nobody (frozen) |
| `apps/web/src/monitoring/SiteDashboard.tsx` | mounts AlertsPanel, ActionsPanel, reports link | nobody (frozen) |
| `apps/web/src/styles/monitoring-dashboard.css` | status-chip fix | nobody (frozen) |
| `apps/web/src/monitoring/dashboard-copy.ts`, `dashboard-copy-translations.ts` | reports-link label | 6c |
| `apps/web/src/monitoring/LocalDirectoriesPanel.tsx` | compiles with the widened type | 6c |
| `apps/web/src/monitoring/dashboard-api.ts` | mirrors the widened type | nobody (frozen) |
| `apps/web/src/monitoring/MonitoredSitesScreen.tsx`, `sites-copy.ts` | "Notifications" link | 8c |
| `apps/web/src/app-routes.ts`, `App.tsx`, `deploy/nginx.conf`, `nginx-spa-routes.test.ts` | — | 6c (public `/unsubscribe`) |
| `apps/api/src/monitoring/monitoring-disabled.integration.test.ts` | the D-C61 exception, if (a) | nobody (frozen) |

### 678-0 — Scaffold (S, alone)

Owned paths:
1. `apps/api/src/monitoring/area-deps.ts` (new). `MonitoringAreaDeps { prisma; now; plan; graceDays; requestRateLimiter?; logger?; mailer?; providerLimiter? }`.
2. `apps/api/src/monitoring/router.ts`. Passes `MonitoringAreaDeps` to alerts, telegram, actions, drafts and reports, and mounts the new `monitoringDraftsRouter`.
3. `apps/api/src/monitoring/alerts/routes.ts`: stub, signature only (`MonitoringAreaDeps`).
4. `apps/api/src/monitoring/telegram/routes.ts`: stub, signature only.
5. `apps/api/src/monitoring/actions/routes.ts`: stub, signature only.
6. `apps/api/src/monitoring/drafts/routes.ts`: new stub, empty router.
7. `apps/api/src/monitoring/reports/routes.ts`: stub, signature only.
8. `apps/api/src/monitoring/alerts/public-routes.ts`: new stub, empty router. With D-C61 (a), `index.ts` mounts it whenever the Prisma client exists; with (b), inside the monitoring router.
9. `apps/api/src/monitoring/alerts/delivery.ts`: new stub (Interface E). `createAlertNotifier()` returns a no-op notifier, `runNotificationSweeps()` returns `{ email: 0, telegram: 0 }`.
10. `apps/api/src/monitoring/telegram/sender.ts`: new stub. `createTelegramSender(config)` returns `null`, meaning not configured.
11. `apps/api/src/monitoring/health/finding-kinds.ts`: new, pinned (Interface A).
12. `apps/api/src/monitoring/health/summary.ts`: new, pinned (Interface A). `latestHealthRun` is implemented here, not stubbed. It is a plain read.
13. `apps/api/src/monitoring/health/health-options.ts`: new. `HealthCrawlOptions` and `healthCrawlOptions(env)`, which parses `MONITORING_QA_ORIGIN_MAP` (`domain=origin,…`; loopback origins only; null in production).
14. `apps/api/src/monitoring/health/health-options.test.ts`.
15. `apps/api/src/monitoring/actions/top-actions.ts`: new stub (Interface C). Returns `[]`, and `actionTitle` returns the key.
16. `apps/api/src/monitoring/monthly/grant-scan-wiring.ts`: new stub (Interface D). `grantScanWorkerDeps()` returns `{}`, the fail-closed default as today.
17. `apps/api/src/monitoring/area-scaffold.test.ts`: the stubs' defaults, a summary and finding-detail round trip, and the origin-map parser refusing non-loopback origins.
18. `apps/api/src/monitoring/queue/handler-types.ts`: `JobContext` gains **optional** `mailer?: Mailer`, `notifier?: AlertNotifier`, `health?: HealthCrawlOptions`. Optional, so no package-5 test builder changes. Absent means `NotConfiguredMailer`, a no-op notifier and default crawl options.
19. `apps/api/src/monitoring/scheduler/timers.ts`: puts `mailer`, `createAlertNotifier(...)` and `healthCrawlOptions(env)` into the context. `MonitoringRuntime` gains `sweeps: { run(): Promise<void> }`, which calls `runNotificationSweeps`. The tick runs it after `worker.kick()`, single-flight.
20. `apps/api/src/monitoring/scheduler/no-wall-clock.test.ts`: adds `health/`, `alerts/`, `telegram/`, `actions/`, `drafts/`, `monthly/`, `reports/`.
21. `apps/api/src/index.ts`: two changes only. It mounts `monitoringPublicRouter` (D-C61), and spreads `...grantScanWorkerDeps({ plan, prisma, now, logger, providerLimiter })` into `workerDeps`.
22. `apps/api/src/monitoring/monitoring-disabled.integration.test.ts`, only with D-C61 (a). The unsubscribe POST is the one path that answers while disabled, and it changes nothing for an unknown token.
23. `apps/api/scripts/monitoring-qa-clock.ts`:
    - `--dump-mail <dir>` writes every `MockMailer` message (subject, headers, text, html) as files;
    - each step runs `runtime.sweeps.run()`.
24. `packages/contracts/src/monitoring-results.ts`: `LocalDirectoryView.presence` gains `'linked-from-site'`, and the view gains optional `siteLinkUrl: string | null`. Samples still parse.
25. `apps/web/src/monitoring/dashboard-api.ts`: mirrors 24.
26. `apps/web/src/monitoring/LocalDirectoriesPanel.tsx`: compiles with the new value and treats it as found. The wording comes in 6c.
27. `apps/web/src/monitoring/MonitoringRoutes.tsx`: views `{ kind: 'notifications' }` (`/monitoring/notifications`) and `{ kind: 'reports'; siteId }` (`/monitoring/sites/:id/reports`), mounting the existing placeholders.
28. `apps/web/src/monitoring/MonitoringRoutes.test.tsx`: the new `monitoringViewFor` cases, incl. trailing slash and encoded ids.
29. `apps/web/src/monitoring/SiteDashboard.tsx`:
    - `<AlertsPanel>` above `Notices`, `<ActionsPanel>` after the headline pair, both still rendering `null`;
    - a "Monthly reports" `MonitoringLink`, shown only when `usage` says the tier has a report.
    - The file stays under 600 lines.
30. `apps/web/src/monitoring/dashboard-copy.ts` and `dashboard-copy-translations.ts`: the reports-link label (en/uk/ru).
31. `apps/web/src/styles/monitoring-dashboard.css`: the carried MEDIUM. In the Recent checks card, `.status-chip { white-space: normal; max-width: 100%; overflow-wrap: anywhere; }`, scoped to the card.
32. `apps/web/src/monitoring/MonitoredSitesScreen.tsx`: a "Notifications" `MonitoringLink` next to the subscription link.
33. `apps/web/src/monitoring/sites-copy.ts`: its label.
34. `apps/web/src/monitoring/TelegramLinkPanel.tsx`: new placeholder rendering `null`, owned by 6d.

Checks:
- **Verify.** Scoped tests: area-scaffold, health-options, no-wall-clock, monitoring-disabled, MonitoringRoutes, SiteDashboard, MonitoredSitesScreen, contract-samples. Nothing renders differently except the chip, the two links and the new views showing placeholders.
- **Review (Sonnet).** Stubs are fail-closed or no-op, nothing reachable spends or sends, and the public router is empty.
- **Design spot check.** The status chip in Recent checks at 360 px en/uk/ru, against `evidence/p5/design-findings.md`.

### 6a — Health check and alert episodes (API)

Owned paths:
1. `apps/api/src/monitoring/health/health-job.ts`: replaces the stub; `scheduled = true`.
2. `apps/api/src/monitoring/health/checks.ts`: probes are injected (`HealthProbes`: crawl, TLS, fetch of `/llms.txt`).
3. `apps/api/src/monitoring/health/key-pages.ts`: home plus ≤ 10 key pages. They come from same-site home links and the sitemap, ranked by depth and by matching the profile's services. No query strings.
4. `apps/api/src/monitoring/health/diff.ts`: pure. It takes this run's findings and the previous runs' findings and returns open / keep / resolve / returned, plus the TTFB median.
5. `apps/api/src/monitoring/health/directory-links.ts`: outbound hrefs of the read pages → catalog directory keys (D-C45). Only parsing; nothing is fetched.
6. `apps/api/src/monitoring/health/finding-kinds.ts`: owned after 678-0. Additive only, and a kind is added only by plan amendment.
7. `apps/api/src/monitoring/health/summary.ts`: owned after 678-0. Additive optional fields only.
8. `apps/api/src/monitoring/health/test-support.ts`
9. `apps/api/src/monitoring/health/checks.test.ts`
10. `apps/api/src/monitoring/health/key-pages.test.ts`
11. `apps/api/src/monitoring/health/diff.test.ts`
12. `apps/api/src/monitoring/health/directory-links.test.ts`
13. `apps/api/src/monitoring/health/health-job.db.test.ts`
14. `apps/api/src/monitoring/alerts/alerts.ts`: episode store (Interface E). Open, keep, resolve; the dedup-key rule; the per-account daily cap.
15. `apps/api/src/monitoring/alerts/alerts.db.test.ts`
16. `apps/api/src/monitoring/sources/directory-presence.ts`: new. Merges the latest health run's `directoryLinks` into `LocalDirectoryView` (`linked-from-site`, `siteLinkUrl`).
17. `apps/api/src/monitoring/sources/directory-presence.test.ts`
18. `apps/api/src/monitoring/dashboard/service.ts`: one call to `directory-presence` after `buildLocalDirectories`; ≤ 15 lines changed.
19. `apps/api/src/monitoring/dashboard/directory-presence.db.test.ts`
20. `apps/api/src/monitoring/dashboard/fixtures/site-dashboard.sample.json`: one `linked-from-site` entry.
21. `apps/api/scripts/monitoring-fixture-site.ts`:
    - variants switched by `POST /__variant` on loopback (`ok`, `robots-block`, `no-markup`, `slow`, `down`, `no-llms`);
    - a link from the home page to a directory profile (e.g. `https://doc.ua/clinic/fixture-dental`).

Rules:
- **Handler.**
  - Re-check entitlement with `queue/entitlement.ts` (an active site, access `active` or `grace`).
  - Create `HealthRun` with `createMany … skipDuplicates` on `(monitoredSiteId, periodKey)`; a second worker finds it and returns `done`.
  - Run the probes, write findings and `summaryJson` in one transaction, then open and resolve alert episodes. `notifier.notifyNewAlert(id)` is called **after** that transaction commits.
- **Probes.**
  - The crawl is `crawl({ maxPages: 11, seedUrls })` with `probeMedia: false`, the shared `HostLimiter`, the scan egress proxy (`integrations/crawl-egress-config.ts`, default location) and `signal`.
  - Page rules are the page-level subset of `FREE_CHECK_RULE_IDS`, run as in `orchestrator/free-check.ts:14`.
  - Robots via `assessAiCrawlerReadiness`.
  - TLS via `inspectTlsCertificate` (safe-fetch DNS guard, same proxy, 10 s timeout).
  - `/llms.txt` via `safeFetch`: HEAD, falling back to GET of ≤ 64 KiB, with no redirect to another site.
  - With `HealthCrawlOptions.originOverride` (QA only), crawls go to the loopback origin with `dangerouslyAllowLoopback`, and TLS reports `unverified` ("local fixture").
- **Findings (Interface A).**
  - `site-unavailable`: home unreachable, or 5xx on two attempts 30 s apart.
  - `robots-blocks-ai`: any search or user-fetch agent blocked. Training-only blocks are recorded in the summary and raise no alert.
  - `certificate-expiring`: `daysLeft < 14`. `certificate-invalid`: when `authorized` is false.
  - `ttfb-regressed`: home TTFB more than 50% above the median of the previous ≤ 4 finished runs, needing ≥ 3 of them, and above 800 ms in absolute terms.
  - `structured-data-missing`: a page that had JSON-LD types in the previous finished run has none now.
  - `page-rule`: per rule and URL.
  - `llms-txt-missing`: info severity, feeds actions only.
- **Episodes.**
  - A finding of an alerting kind (D-C60) opens an `Alert` with `dedupKey = health:<siteId>:<fingerprint>:<openedPeriodKey>` unless an unresolved one with the same fingerprint exists.
  - When a finished run no longer has the fingerprint, the alert gets `resolvedAt`.
  - If a fingerprint seen before, then resolved, comes back, the new episode is opened with `payload.returned = true`. That is the brief's "an already-fixed problem came back".
  - A run that is `unreachable` resolves nothing except `site-unavailable` (it cannot tell).
- **Daily cap.** At most 10 new alert notifications per account per UTC day. Above it, the `Alert` rows are still written, the notifier is not called, and the digest lists them. This bounds email and Telegram volume.
- **Directory links (D-C45).** A link counts when its registrable domain is a catalog directory domain for the site's market (`catalogFor`). `presence` becomes `linked-from-site` only when it is not already `found-in-answers` (answers win), and `siteLinkUrl` is set either way.
- **Bounds.** ≤ 11 pages + robots.txt + sitemap (`SITEMAP_MAX_URLS`) + `/llms.txt` + 1 TLS handshake per site per week. Every request goes through the existing egress accounting. Per-host limits as for scans.

### 6b — Notifications: email alerts, digest, settings, unsubscribe (API)

Owned paths:
1. `packages/contracts/src/monitoring-alerts.ts`: **first commit** (Interface F).
2. `apps/api/src/monitoring/alerts/fixtures/notification-settings.sample.json`: first commit.
3. `apps/api/src/monitoring/alerts/fixtures/alerts-list.sample.json`: first commit.
4. `apps/api/src/monitoring/alerts/fixtures/telegram-link.sample.json`: first commit (6d's shapes).
5. `apps/api/src/monitoring/alerts/contract-samples.test.ts`: first commit.
6. `apps/api/src/email/mailer.ts`: `EmailMessage.headers?: Readonly<Record<string, string>>`, sent by `ResendMailer` as `headers` and kept by `MockMailer`. Header names come from an allow-list (`List-Unsubscribe`, `List-Unsubscribe-Post`), and values are checked for CR/LF.
7. `apps/api/src/email/mailer.test.ts`
8. `apps/api/src/email/monitoring-alert-email.ts`
9. `apps/api/src/email/monitoring-alert-email.test.ts`
10. `apps/api/src/email/monitoring-digest-email.ts`
11. `apps/api/src/email/monitoring-digest-email.test.ts`
12. `apps/api/src/monitoring/alerts/delivery.ts`: replaces the stub.
    - `createAlertNotifier` and `runNotificationSweeps`.
    - Email outbox on `EmailNotification`: kinds `monitoring-alert` and `monitoring-digest`; `eventKey` is `monitoring-alert:<alertId>` or `monitoring-digest:<accountId>:<isoWeek>`; claim by status + `nextAttemptAt` with a `leaseUntil` of 2 min; ≤ 5 attempts with backoff 15 min × 2ⁿ.
    - Telegram enqueue on `TelegramNotification` through `createTelegramSender`.
13. `apps/api/src/monitoring/alerts/delivery.db.test.ts`
14. `apps/api/src/monitoring/alerts/digest-job.ts`: replaces the stub; `scheduled = true`.
15. `apps/api/src/monitoring/alerts/digest-content.ts`: pure.
16. `apps/api/src/monitoring/alerts/digest-content.test.ts`
17. `apps/api/src/monitoring/alerts/digest.db.test.ts`
18. `apps/api/src/monitoring/alerts/settings.ts`: the settings row is created lazily with a 256-bit `unsubscribeToken` and the account's language.
19. `apps/api/src/monitoring/alerts/notification-links.ts`: app URLs from the deps' `frontendOrigin` (`FRONTEND_ORIGIN`, as `auth/routes.ts:113`), the API URL for `List-Unsubscribe` (`<frontendOrigin>/api/monitoring/unsubscribe`, per the Caddy `handle_path /api/*`).
20. `apps/api/src/monitoring/alerts/routes.ts`: replaces the stub. `GET /monitoring/alerts`, `GET /monitoring/notifications`, `PUT /monitoring/notifications`.
21. `apps/api/src/monitoring/alerts/public-routes.ts`: replaces the stub. `POST /monitoring/unsubscribe`.
22. `apps/api/src/monitoring/alerts/unsubscribe.test.ts`
23. `apps/api/src/monitoring/alerts/alerts-ownership.db.test.ts`

Rules:
- **Alert email.**
  - In the account's `notificationLanguage`; only if `emailAlertsEnabled`.
  - Content: domain, alert kind as text, the metric (days left, TTFB vs median, agents blocked), "came back" when `returned`, the date in `MonitoringSettings.timezone`, and a link to `/monitoring/sites/<id>`.
  - No answer text, no competitor names (D-C63).
  - Headers: `List-Unsubscribe: <…/api/monitoring/unsubscribe?t=<token>&k=alerts>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
- **Digest (D-C25).**
  - The job for ISO week W runs Monday 12:00 UTC of W+1.
  - It is sent only when `digestEnabled` and at least one site of the account has a finished weekly run in W, or the account has an open alert. Otherwise the job is `skipped: no-data`.
  - Content per site, through `createDashboardService` at `now = the job's now` (read only):
    - headline share and its change vs the previous week's trend point, with engine names, n and the week range;
    - the "up / down / stable / not enough data" wording from `trend.direction`;
    - best 3 and worst 3 questions: by rolling-window mention share, ties by priority rank; the question text is the customer's own;
    - open alerts;
    - **3 actions** from `topActionsForDigest(…, 3)` (Interface C; the stub returns none, and then the section is left out).
  - Metrics and links only (D-C13, D-C63).
  - Once per account per ISO week. The `MonitoringJob` dedup and the `EmailNotification` `eventKey` both enforce it.
- **Settings.**
  - `PUT` takes zod `{ timezone (IANA, `Intl.supportedValuesOf`), notificationLanguage ('en'|'uk'|'ru'), digestEnabled, emailAlertsEnabled, telegramAlertsEnabled }`.
  - `GET` returns the same, plus `telegram: { configured, status }` read from `TelegramLink`. The token is never returned.
- **Unsubscribe (RFC 8058).**
  - `POST /monitoring/unsubscribe?t=&k=`, `k ∈ {digest, alerts, all}`.
  - It accepts `application/x-www-form-urlencoded` with body `List-Unsubscribe=One-Click` (urlencoded parser on this route only, 1 KiB limit) **and** JSON `{ token, kind }` from the web page.
  - It answers 200 with no redirect, idempotently, for any well-formed token, known or not, so token existence cannot be probed.
  - A `GET` on the API never unsubscribes (link scanners).
  - The token is compared through the unique index (256-bit random), and the query string is dropped from Caddy's logs (`Caddyfile` filter).
  - Limits: 30 per IP per 10 min.
- **Retry sweep.** It runs from `runtime.sweeps` on every scheduler tick, and so stops with `MONITORING_SCHEDULER_ENABLED=false`. Retries re-render from the `Alert` row or the digest week, so no rendered text is stored. A `not-configured` mailer is recorded as `failed` with that reason and retried; it never reads as sent.

### 6c — Notifications web

Owned paths:
1. `apps/web/src/monitoring/NotificationSettingsScreen.tsx`: replaces the placeholder and mounts `TelegramLinkPanel`.
2. `apps/web/src/monitoring/NotificationSettingsScreen.test.tsx`: renders `notification-settings.sample.json`.
3. `apps/web/src/monitoring/UnsubscribeScreen.tsx`: replaces the placeholder. A public page that reads `t` and `k` from the query, has one button that POSTs JSON, then shows the result and a sign-in link to settings.
4. `apps/web/src/monitoring/UnsubscribeScreen.test.tsx`
5. `apps/web/src/monitoring/AlertsPanel.tsx`: replaces the placeholder. The site's open alerts, newest first, each with kind, metric, date in `displayTimeZone` and "came back".
6. `apps/web/src/monitoring/AlertsPanel.test.tsx`: renders `alerts-list.sample.json`.
7. `apps/web/src/monitoring/alerts-api.ts`: fills the stub; types mirror Interface F.
8. `apps/web/src/monitoring/alerts-copy.ts`: en/uk/ru.
9. `apps/web/src/styles/monitoring-alerts.css`
10. `apps/web/src/monitoring/LocalDirectoriesPanel.tsx`: owned after 678-0. "Linked from your site" wording; `siteLinkUrl` as an https-only link.
11. `apps/web/src/monitoring/LocalDirectoriesPanel.test.tsx`: new.
12. `apps/web/src/monitoring/dashboard-copy.ts` and `apps/web/src/monitoring/dashboard-copy-translations.ts`: the directory wording.
13. `apps/web/src/app-routes.ts`: public route `unsubscribe` for `/unsubscribe`.
14. `apps/web/src/App.tsx`: renders `UnsubscribeScreen` without a session.
15. `deploy/nginx.conf`: `/unsubscribe` in the SPA route map.
16. `apps/web/src/nginx-spa-routes.test.ts`
17. `e2e/monitoring-notifications.spec.ts`: on the API stub. Settings toggles save, the Telegram block hides when `configured: false`, and the signed-out `/unsubscribe?t=…&k=digest` page confirms.

Rules:
- The unsubscribe page never needs a session, never shows the account email, and never places anything but `t` and `k` in the URL.
- The settings time zone is a searchable list of IANA zones. The default is the browser's zone, offered but not saved until the customer saves.
- Errors appear inline with `role="alert"` next to the control (the 2c pattern). Focus returns after save. Targets are ≥ 44 px.

### 6d — Telegram bot (API + web; cut item 3)

Owned paths:
1. `apps/api/src/monitoring/telegram/telegram-client.ts`:
   - `sendMessage`, `setWebhook` (owner script only);
   - required `FetchLike`, base URL from config;
   - the token is used only to build the request URL, which is never logged;
   - errors carry the method name and HTTP status only.
2. `apps/api/src/monitoring/telegram/telegram-client.test.ts`
3. `apps/api/src/monitoring/telegram/link.ts`: code issue, consume, unlink.
4. `apps/api/src/monitoring/telegram/link.db.test.ts`
5. `apps/api/src/monitoring/telegram/messages.ts`: alert text in en/uk/ru, plain text with no `parse_mode`. The domain is the only external string.
6. `apps/api/src/monitoring/telegram/messages.test.ts`
7. `apps/api/src/monitoring/telegram/sender.ts`: replaces the stub. It enqueues a `TelegramNotification` and sends it, sharing 6b's sweep.
8. `apps/api/src/monitoring/telegram/routes.ts`: replaces the stub.
   - `POST /monitoring/telegram/link-code` (auth);
   - `DELETE /monitoring/telegram/link` (auth);
   - `GET /monitoring/telegram/link` (auth);
   - `POST /monitoring/telegram/webhook` (public; secret header).
9. `apps/api/src/monitoring/telegram/webhook.db.test.ts`
10. `apps/api/scripts/fake-telegram-server.ts`: loopback only.
    - It records `sendMessage` calls to a JSON file.
    - `--send-start <code>` posts a `/start <code>` update to the local webhook with the secret.
    - `--block <chatId>` makes later sends to that chat answer 403.
11. `apps/api/src/monitoring/config.ts`: only with D-C62 (a). It adds `MONITORING_TELEGRAM_API_BASE_URL`: default `https://api.telegram.org`, loopback http only, refused in production.
12. `apps/api/src/monitoring/config.test.ts`: only with D-C62 (a).
13. `.env.example`: only with D-C62 (a).
14. `apps/web/src/monitoring/TelegramLinkPanel.tsx`: replaces the placeholder.
    - Shows the status.
    - "Connect Telegram" creates a code and shows the deep link `https://t.me/<bot>?start=<code>` with its expiry.
    - "Disconnect" is a button.
    - After the link is opened, the panel polls `GET` every 5 s for ≤ 15 min.
15. `apps/web/src/monitoring/TelegramLinkPanel.test.tsx`: renders `telegram-link.sample.json`.
16. `apps/web/src/monitoring/telegram-api.ts`
17. `apps/web/src/monitoring/telegram-copy.ts`

Rules:
- **Code.**
  - `randomBytes(16)` as base64url (22 characters, within Telegram's 64-character and charset limits; FACTS F).
  - Stored as SHA-256 in `linkCodeHash`, expiring after 15 min.
  - One live code per account: a new one replaces the old.
  - Single use: a compare-and-set from `pending` with an unexpired hash to `linked` with `chatId`.
  - Limits: 5 codes per account per hour.
- **Webhook.**
  - The `X-Telegram-Bot-Api-Secret-Token` header is compared with `timingSafeEqual`; a mismatch answers 401.
  - Only `message.chat.type === 'private'` and the text `/start <code>` or `/stop` are acted on. Everything else answers 200 and is ignored.
  - `/start` is limited per chat to 10 per hour (shared limiter, key `telegram-start:<chatId>`).
  - `update_id` is not stored (D-C15): a replayed `/start` finds the code already used.
  - `/stop` unlinks with reason `user-stop`.
  - Replies say "linked" or "this code is not valid or has expired" in the account's language, or in `language_code` when the code is unknown.
- **Sending.** Only when the link is `linked` and `telegramAlertsEnabled` is set. A 403 from Telegram unlinks the link (`blocked`) and stops retries. A 429 honours `retry_after`.
- **Without the trio of env vars**, `createTelegramSender` returns null, the routes return `{ configured: false }` (or 404 for the webhook), and the panel shows nothing.

### 7a — Action list (API)

Owned paths:
1. `packages/contracts/src/monitoring-actions.ts`: **first commit** (Interface G, including the draft shapes for 7b and 7c).
2. `apps/api/src/monitoring/actions/fixtures/actions-list.sample.json`: first commit.
3. `apps/api/src/monitoring/actions/fixtures/draft.sample.json`: first commit (for 7c).
4. `apps/api/src/monitoring/actions/contract-samples.test.ts`: first commit.
5. `apps/api/src/monitoring/actions/derive.ts`: pure. `ActionSources` → `ActionCandidate[]`.
6. `apps/api/src/monitoring/actions/derive.test.ts`
7. `apps/api/src/monitoring/actions/sources.ts`: loads the inputs (Interfaces A, B, the dashboard's `localDirectories`, active questions).
8. `apps/api/src/monitoring/actions/service.ts`: refresh (upsert, auto-resolve, reopen), list, mark done, dismiss, reopen.
9. `apps/api/src/monitoring/actions/impact.ts`: pure.
10. `apps/api/src/monitoring/actions/impact.test.ts`
11. `apps/api/src/monitoring/actions/routes.ts`: replaces the stub.
12. `apps/api/src/monitoring/actions/top-actions.ts`: replaces the stub (Interface C).
13. `apps/api/src/monitoring/actions/action-copy.ts`: API-side titles and short descriptions in en/uk/ru, for the digest and the PDF.
14. `apps/api/src/monitoring/actions/action-copy.test.ts`: every kind has en/uk/ru, and the params fill.
15. `apps/api/src/monitoring/actions/service.db.test.ts`
16. `apps/api/src/monitoring/actions/actions-ownership.db.test.ts`
17. `apps/api/src/monitoring/actions/test-support.ts`

Rules:
- **Kinds and sources** (`sourceRef` makes `@@unique([monitoredSiteId, kind, sourceRef])` idempotent):

| kind | source | sourceRef | severity |
|---|---|---|---|
| `fix-health` | open health finding of a non-info kind (Interface A) | finding fingerprint | from the finding |
| `add-llms-txt` | `llms-txt-missing` | `llms-txt` | info |
| `fix-scan-issue` | top 10 issues of the latest finished, non-void grant scan (Interface B) | issue `fingerprint` | Critical/High → critical, Medium → warning, Low → info |
| `appear-in-directory` | directory with `presence = not-found-in-answers` from `catalog`, or one found in answers without the brand | directory key | warning |
| `page-for-question` | active priority question whose words (folded; stop words removed; ≥ 2 content words) match no key-page title/h1 or sitemap path slug in the latest health summary | question id | warning |

- **Refresh is lazy (D-C59).** `refreshActions(siteId)` runs on a list read, on `topActionsForDigest` and on `actionsForReport`, at most once per site per 10 minutes (in-memory per process). It upserts open candidates.
  - It resolves open items whose source has gone (status `resolved`, a new contract literal; no migration).
  - It reopens `done` or `resolved` items whose source is back. Status becomes `open`, `doneAt` is kept in `paramsJson.history`, and the baseline is cleared.
  - It never touches `dismissed`.
- **Done (impact).**
  - Marking done stores `baselineJson`: headline share and the linked questions' rolling share, n, week range, taken from the dashboard at that moment.
  - The list shows "after" only once ≥ 2 weekly runs have finished since `doneAt`, with both dates and n and no causal wording ("Visibility since you marked this done").
  - `page-for-question` links its question; other kinds link the headline only.
- **Never in an action:**
  - raw answer text;
  - `Issue.evidenceExcerpt` or `recommendation` of GEO or other AI-written modules. Only `ruleId`, `severityRank`, `targetUrl`, `fingerprint` and `module`, with titles from the rule registry (`ruleById`);
  - competitor names.
- **Routes:**
  - `GET /monitoring/sites/:siteId/actions` returns `{ items, draftsAvailable, draftsLeftThisMonth }`;
  - `POST /monitoring/sites/:siteId/actions/:actionId/{done|dismiss|reopen}`.
  - Ownership: `findOwnSite`, plus the action must belong to that site and account.
  - Reads are allowed in any access state (as D-C46). Writes need access `active` or `grace` (no writes for an ended subscription).
  - Limits: reads 600 per account / 1,200 per IP per 10 min; writes 120 per account per 10 min.

### 7b — Draft generator (API; cut item 1)

Owned paths:
1. `apps/api/src/monitoring/drafts/draft-deps.ts`: provider, ledger and estimator, mirroring `generation-deps.ts`.
   - Provider: `RateLimitedProvider(createMonitoringProvider)`; in fake mode, `drafts/fake-drafts.ts` routed as `models.draft` so the price table knows it.
   - The HTTP ledger with `lockTimeoutMs = HTTP_LEDGER_LOCK_TIMEOUT_MS`.
2. `apps/api/src/monitoring/drafts/fake-drafts.ts`
3. `apps/api/src/monitoring/drafts/prompts.ts`: instructions per kind and language (uk/en/ru, pl for `.pl`). Input is limited to the site profile (brand, niche, city, services), the action's question texts and page URL/title, and the site's own domain. No answer text from the engines, and no competitor names.
4. `apps/api/src/monitoring/drafts/prompts.test.ts`: every prompt within `maxInputTokens` 3,000 at 1 token per 2 characters.
5. `apps/api/src/monitoring/drafts/validate.ts`: zod per kind (below).
6. `apps/api/src/monitoring/drafts/validate.test.ts`
7. `apps/api/src/monitoring/drafts/draft-slots.ts`: marker rows `draft-slot:<siteId>:<serviceMonth>:<n>` (n = 1…10) in `MonitoringJob`, as `grant-slot` and `gen-site`.
8. `apps/api/src/monitoring/drafts/draft-slots.db.test.ts`
9. `apps/api/src/monitoring/drafts/generate.ts`
10. `apps/api/src/monitoring/drafts/generate.test.ts`
11. `apps/api/src/monitoring/drafts/drafts.db.test.ts`
12. `apps/api/src/monitoring/drafts/routes.ts`: replaces the stub.
    - `POST /monitoring/sites/:siteId/actions/:actionId/drafts` with zod `{ kind: 'faq'|'schema'|'llms-txt' }`;
    - `GET /monitoring/sites/:siteId/actions/:actionId/drafts` (latest 5).
13. `apps/api/src/monitoring/drafts/drafts-ownership.db.test.ts`

Rules:
- **Which kind fits which action:** `faq` → `page-for-question`; `schema` → `fix-health` (`structured-data-missing`) or `page-for-question`; `llms-txt` → `add-llms-txt`. Anything else answers 409 `DRAFT_KIND_NOT_APPLICABLE`.
- **Request caps:**
  - `maxInputTokens` 3,000, `maxOutputTokens` 2,000, `maxReasoningUnits` 0, no search (`webSearch` false, `maxSearchUnits` 0);
  - JSON response schema;
  - consent `AiConsent { scanId: monitoringConsentScanId('draft:<draftSlotKey>') }` from `MonitoringConsent`; OpenAI must be among its providers, else 409 `CONSENT_REQUIRED`.
- **Slots (D-C69).**
  - A slot is claimed before the call, in the order: access check → slot claim → reserve → call.
  - A pre-billing failure (released, $0) gives the slot back.
  - Maybe-billed failures, validation failures of a billed answer, and successes keep it.
  - No free slot answers 409 `DRAFT_LIMIT` with the next service month's start date.
- **Spend.**
  - Scope `{ kind: 'generation', accountId, subscriptionId, monitoredSiteId }`, so the D-C22 site top-up applies.
  - A spend refusal answers 409 `BUDGET_STOPPED` with an honest message and no slot used (released).
  - `ActionDraft.costMicroUsd` stores the settled actual.
- **Bound check at build (like D-C55).** `draft-deps` computes the draft bound for the configured `MONITORING_DRAFT_MODEL`. When `12 × bound` exceeds the tier's `generationBudgetMicroUsd` (70,000), drafts are off: `draftsAvailable: false`, a log line and one owner alert per day.
- **Validation** (an invalid answer is stored nowhere, and the slot stays used):
  - `faq`: `{ items: { q, a }[] }`, 3–8 items, each q ≤ 200 and a ≤ 700 characters. Rendered server-side into text HTML plus a `FAQPage` JSON-LD.
  - `schema`: one JSON-LD object.
    - `@context` must be `https://schema.org`;
    - `@type` from an allow-list (`LocalBusiness` and its subtypes in the niche templates, `Organization`, `Service`, `FAQPage`);
    - every URL value on the site's own registrable domain;
    - ≤ 8 KiB.
  - `llms-txt`: markdown with a `# <brand>` heading; every link on the site's own domain; ≤ 8 KiB; no HTML.
- **Display contract.** `contentText` is plain text, and the web shows it in a `<pre>` / `<textarea readonly>` with copy. It is never rendered as HTML (XSS test with a brand name containing `<script>`).
- **Limits.** 20 per account per hour, beyond the monthly slots.

### 7c — Actions panel and draft dialog (web)

Owned paths:
1. `apps/web/src/monitoring/ActionsPanel.tsx`: replaces the placeholder.
   - Open items grouped by severity;
   - done, dismissed and resolved behind a disclosure;
   - each item has a title, why it matters, its source (health check / monthly scan / AI answers / your questions) with a date, and buttons Done / Dismiss / Reopen;
   - impact text once it is available.
2. `apps/web/src/monitoring/ActionsPanel.test.tsx`: renders `actions-list.sample.json`; long uk titles at 360.
3. `apps/web/src/monitoring/DraftDialog.tsx`: kind, generate, readonly result with copy, "N of 10 left this month", errors inline.
4. `apps/web/src/monitoring/DraftDialog.test.tsx`: renders `draft.sample.json`; script-tag text shown as text.
5. `apps/web/src/monitoring/actions-api.ts`: fills the stub.
6. `apps/web/src/monitoring/actions-copy.ts`: en/uk/ru.
7. `apps/web/src/styles/monitoring-actions.css`

Rules: the draft button is shown only when `draftsAvailable` is set and the kind applies. With drafts cut, the panel works unchanged. Focus moves to the item's status line after Done/Dismiss, and the dialog returns focus to its trigger.

### 8a — Grant scans on (API, money)

Owned paths:
1. `apps/api/src/monitoring/monthly/monthly-scan-job.ts`: replaces the stub; `scheduled = true`.
2. `apps/api/src/monitoring/monthly/grant-scan.ts`: `createGrantScan`, modelled on `billing/internal-checkout.ts:32`.
3. `apps/api/src/monitoring/monthly/grant-capabilities.ts`: plan, white-label, request limit, consent and egress for a grant. Pure.
4. `apps/api/src/monitoring/monthly/grant-scan-wiring.ts`: replaces the stub.
   - `grantScanWorkerDeps` returns `grantSpend: { ledger: DbSpendLedger, estimator: createSpendEstimator(), onEvent }` when monitoring is enabled.
   - In fake mode outside production, a grant-scan `createAiProvider` returns `mockRoutingProvider(defaultGeoFixtures…)` with priced model ids. This applies to grant scans only, so one-time scans are unchanged.
   - With `qaOriginMap`, `crawl.originOverride` and `dangerouslyAllowLoopback` apply to grant scans only.
5. `apps/api/src/monitoring/monthly/test-support.ts`
6. `apps/api/src/monitoring/ai-factory.ts`: `guardGrantScanProvider` adds a `GrantScanCapsProvider` inside the spend guard. It clamps `caps.maxSearchUnits` to 1 and `maxReasoningUnits` to 0 (D-C66), and drops `webSearch` for `google`.
7. `apps/api/src/monitoring/ai-factory.db.test.ts`
8. `apps/api/src/orchestrator/run-attempt.ts`: a grant scan's GEO quota is `AiQuotaTracker` with `min(plan aiRequestLimit, grant.aiRequestLimit)` (D-C67). A budget refusal ends the attempt Partial with `statusReason` "monthly cost limit reached".
9. `apps/api/src/orchestrator/worker.ts`: a scan blocked with `grant-void` is ended `Cancelled` with reason `grant-void` instead of staying queued (PROGRESS carry-over). Its job is finished, and nothing is spent.
10. `apps/api/src/export/pdf-routes.ts`: brand = for a grant scan, `grant.whiteLabel`; otherwise `planSupports(scan.plan, 'whiteLabel')` as today (R2, D-C6).
11. `apps/api/src/monitoring/monthly/grant-scan.db.test.ts`
12. `apps/api/src/monitoring/monthly/grant-retry.db.test.ts`
13. `apps/api/src/monitoring/monthly/grant-capabilities.test.ts`
14. `apps/api/src/monitoring/monthly/monthly-scan-job.db.test.ts`
15. `apps/api/src/orchestrator/run-attempt.grant-budget.test.ts`
16. `apps/api/src/orchestrator/worker.grant-void.db.test.ts`
17. `apps/api/src/export/pdf-routes.grant.test.ts`
18. `apps/api/scripts/monitoring-qa-clock.ts`: owned after 678-0. `--drain-scans` runs `processPendingJobs` with the grant-scan worker deps after each step.
19. `apps/api/scripts/monitoring-qa-seed.ts`: only if needed. Agency already has 10 sites and a `ReportBranding` (§16); a second, disabled branding for a Pro account to prove the gate.

Rules:
- **Handler.**
  1. Load the grant (`job.refId`).
  2. `grantWorkDenial(now)`:
     - `wrong-period` or `inactive` → `skipped` with the reason, and the grant stays `granted` (never a scan for a past month);
     - `void` → `skipped`.
  3. Then `createGrantScan` in one transaction:
     - lock the profile (`lockOwnProfile`);
     - `Scan { purchaseId: null, plan: grant.plan, monitoringGrantKey: grant.id, executionConfigJson: captureExecutionConfig(profile, plan, scope, aiLanguage) }`;
     - the scan `Job`;
     - `AiConsent` from `grantScanAiConsent(scanId, MonitoringConsent)`, default providers only;
     - `grant.status` CAS from `granted` to `scan-created` with `scanId`.
  - A second worker finds the CAS lost and returns `done`.
  - The Free path is never touched: no `freeCheckUsedAt`, no `FreeCheckClaim`, no `/scans` route. Scope is the plan's default scope with the default egress location (`scans/launch-egress.ts`).
- **Grant status.**
  - `scan-created` → `completed` when the scan's attempt finalizes (`worker.ts`, same file as 9).
  - Readers (7a, 8b) use the scan's terminal status, not `grant.status` (Interface B).
- **Retry and process (D-C6)** stay as `report-access.ts` decides. 8a only adds the tests: retry after a budget stop → 409 with no spend; retry in a later service month → 409.
- **Never** a grant scan for a site that is paused or removed when the job runs (entitlement re-check). Never more than one per site per service month (the unique key exists; test).

### 8b — Monthly report and PDF (API; branding = cut item 4)

Owned paths:
1. `packages/contracts/src/monitoring-reports.ts`: **first commit** (Interface H).
2. `apps/api/src/monitoring/reports/fixtures/reports-list.sample.json`: first commit.
3. `apps/api/src/monitoring/reports/contract-samples.test.ts`: first commit.
4. `apps/api/src/monitoring/reports/monthly-report.ts`: `MonthlyReportData` for one site and finished service month (D-C64, D-C65).
5. `apps/api/src/monitoring/reports/monthly-pdf.ts`: a pure renderer from data and brand to bytes. It reuses `export/pdf/document.ts`, `fonts.ts`, `cover.ts`, `branding.ts` and `glyphs.ts`, read only.
6. `apps/api/src/monitoring/reports/report-copy.ts`: en/uk/ru.
7. `apps/api/src/monitoring/reports/routes.ts`: replaces the stub.
   - `GET /monitoring/sites/:siteId/reports` (list);
   - `GET /monitoring/sites/:siteId/reports/:periodKey.pdf?language=`.
8. `apps/api/src/monitoring/reports/monthly-report.db.test.ts`
9. `apps/api/src/monitoring/reports/monthly-pdf.test.ts`
10. `apps/api/src/monitoring/reports/reports-ownership.db.test.ts`
11. `apps/api/src/monitoring/reports/report-branding.db.test.ts`: **last commit**, with branding.

Rules:
- **Data.** `createDashboardService({ now: () => monthEnd − 1 ms })` gives the site's numbers as of the month's end, read only. Added to it:
  - the month's `monthly` observations (rotation, Claude), labelled single observations;
  - grant-scan summary: status, plan, finished date, issue counts by severity, top 10 issue titles from the rule registry, with "Partial: monthly cost limit reached" when it applies;
  - actions: `actionsForReport(siteId, month)` (Interface C), with open / done in month / resolved in month;
  - the method line ("official APIs with web search, no personalisation, EU…", the Gemini label, dates and engines on every number).
- **Content limits (D-C13, D-C63).**
  - Aggregates, entity names with counts (competitors ≤ 10), cited domains (≤ 20) and cited URLs (≤ 20, http(s) only, ≤ 200 characters).
  - Question texts (customer's own, ≤ 50 rows).
  - **No answer text from any engine**, no question detail, no `evidenceExcerpt`.
  - A canary test plants a unique string in fake answers' `rawText` and asserts it is absent from the PDF text.
- **Access.**
  - Ownership through `findOwnSite` (removed sites 404), with `periodKey` one of the site's finished service months.
  - Tier `report = 'none'` for that month's frozen tier → 403 `REPORT_NOT_IN_PLAN` (own resource). A month whose grant is void (refund or dispute) → 403 `REPORT_VOID` (D-C6).
  - Reads are allowed in any access state, as D-C46.
  - Limits: list 600 per account per 10 min; PDF 20 per account per hour and 60 per IP per hour.
- **Branding (last commit).** Branded only when the service month's frozen tier is Agency (or `grant.whiteLabel` where a grant exists) **and** `ReportBranding.enabled`. Pro gets the plain PDF even with an enabled `ReportBranding` (test). The filename is via `brandedFilename`.
- **Size.** ≤ 12 pages and ≤ 2 MiB; a larger render answers 413. Rendered on demand, never stored (no new table, no archive).

### 8c — Reports screen and Agency (web + e2e)

Owned paths:
1. `apps/web/src/monitoring/ReportsScreen.tsx`: replaces the placeholder.
   - List of finished service months with status, the grant-scan line and a download button per language (en/uk/ru).
   - For Monitor: "Monthly PDF reports are part of Pro and Agency" with a link to the subscription screen.
   - Before the first month ends: "Your first report will be ready on <date>".
2. `apps/web/src/monitoring/ReportsScreen.test.tsx`: renders `reports-list.sample.json`.
3. `apps/web/src/monitoring/reports-api.ts`: fills the stub; the download is a fetch to a Blob, then a link with the server's filename.
4. `apps/web/src/monitoring/reports-copy.ts`: en/uk/ru.
5. `apps/web/src/styles/monitoring-reports.css`
6. `apps/web/src/monitoring/AgencyExtraSites.tsx`: **deleted** (D-C68 (a)). It is imported nowhere.
7. `apps/web/src/monitoring/MonitoredSitesScreen.tsx`: owned after 678-0. For Agency at the site limit, an "Add extra sites" link to the subscription screen's extra-sites panel (`SubscriptionExtraSites`, 2c).
8. `apps/web/src/monitoring/MonitoredSitesScreen.test.tsx`
9. `apps/web/src/monitoring/sites-copy.ts`
10. `e2e/monitoring-agency.spec.ts`: on the API stub, typed against `packages/contracts`. An Agency account with 10 sites: the sites list, the site-limit link, a dashboard, reports, and a branded PDF download (the stub returns PDF bytes with a branded filename).

## 2. Schema and migrations

**No package of 6, 7 or 8 needs a schema change.** Every column exists:
- health: `HealthRun.summaryJson`, `HealthFinding.fingerprint/detailJson`;
- episodes: `Alert.dedupKey/resolvedAt/payloadJson`;
- outbox: `EmailNotification`, `TelegramNotification`;
- link: `TelegramLink.linkCodeHash/codeExpiresAt/chatId`;
- settings and unsubscribe: `MonitoringSettings`;
- actions: `ActionItem.status/baselineJson/paramsJson`, `ActionDraft`;
- grants: `MonthlyScanGrant.status/scanId/budgetMicroUsd/committedMicroUsd/aiRequestLimit/whiteLabel`, `Scan.monitoringGrantKey`;
- branding: `ReportBranding`.

The new status literals need no migration: `ActionItem.status = 'resolved'`, the `HealthRun.status` values, and `Scan.statusReason = 'grant-void'`. The draft and digest counters use `MonitoringJob` marker rows, as `grant-slot` and `gen-site` do. The accepted residuals that wanted a column (the 2d "sending" marker, stored plan items) stay accepted, and none of these packages reopens them.

**If a work package finds it cannot proceed without a column**, the rule is:
1. The developer stops and reports it. Nobody edits `schema.prisma` on a guess.
2. The council amends this plan.
3. One additive migration (new table or nullable column, no backfill, reversible by drop) is generated without the production DB:
   `prisma migrate diff --from-schema-datamodel <before> --to-schema-datamodel <after> --script`.
4. It gets the next free reserved timestamp. Each is later than `20261224140000_monitoring_run_planned_questions`:
   - package 6: `20261224150000_monitoring_notifications`;
   - package 7: `20261224160000_monitoring_actions`;
   - package 8: `20261224170000_monitoring_reports`.
5. Only one migration is open at a time. Its work package becomes the single editor of `schema.prisma` and `apps/api/src/test-utils/truncated-tables.ts` until it is merged. Any other work package that needs the new column waits for that merge.
   - Work packages that do not need it continue unchanged, because their files are disjoint.
   - After the merge, every open branch merges the working branch before its checks, and `prisma migrate diff` from migrations to schema must be empty.
6. Billing-009-style rollback test and the migration header (rollback leftovers), as D-C16.

## 3. Interfaces

### A. Health findings and summary (6a writes; 7a and `directory-presence` read) — `health/finding-kinds.ts`, `health/summary.ts` (pinned by 678-0)

```ts
export const HEALTH_FINDING_KINDS = [
  'site-unavailable', 'robots-blocks-ai', 'certificate-expiring', 'certificate-invalid',
  'ttfb-regressed', 'structured-data-missing', 'page-rule', 'llms-txt-missing',
] as const;
export type HealthFindingKind = (typeof HEALTH_FINDING_KINDS)[number];
export const HEALTH_SEVERITIES = ['critical', 'warning', 'info'] as const;
export type HealthSeverity = (typeof HEALTH_SEVERITIES)[number];
/** Kinds that open an Alert episode (D-C60). The rest feed the action list only. */
export const ALERTING_KINDS: ReadonlySet<HealthFindingKind>; // all but 'page-rule' and 'llms-txt-missing'

export type HealthFindingDetail =
  | { readonly kind: 'site-unavailable'; readonly httpStatus: number | null;
      readonly reason: 'timeout' | 'dns' | 'connect' | 'tls' | 'http-error' | 'blocked-by-guard' }
  | { readonly kind: 'robots-blocks-ai'; readonly agents: readonly string[];
      readonly purposes: readonly ('search' | 'user-fetch')[] }
  | { readonly kind: 'certificate-expiring'; readonly validTo: string; readonly daysLeft: number }
  | { readonly kind: 'certificate-invalid'; readonly reason: string } // node error code only
  | { readonly kind: 'ttfb-regressed'; readonly ttfbMs: number; readonly medianMs: number;
      readonly baselineRuns: number }
  | { readonly kind: 'structured-data-missing'; readonly url: string;
      readonly previousTypes: readonly string[] }
  | { readonly kind: 'page-rule'; readonly ruleId: string; readonly url: string }
  | { readonly kind: 'llms-txt-missing' };
export const healthFindingDetailSchema: z.ZodType<HealthFindingDetail>;
export function readFindingDetail(json: string): HealthFindingDetail | null;
/** sha256(siteId | kind | stable subject): url for page kinds, agent set, or the kind alone. */
export function healthFingerprint(siteId: string, detail: HealthFindingDetail): string;
// HealthFinding row: kind = detail.kind, ruleId = detail.ruleId (page-rule) or null,
// url = the page or the home URL, severity, fingerprint, detailJson = JSON of detail.

export type HealthRunStatus = 'running' | 'completed' | 'partial' | 'unreachable' | 'skipped';
export const FINISHED_HEALTH_STATUSES = ['completed', 'partial', 'unreachable'] as const;
export interface HealthPage {
  readonly url: string;
  readonly status: number | null;
  readonly title: string | null;
  readonly h1: string | null;
  readonly structuredDataTypes: readonly string[];
}
export interface HealthSummary {
  readonly version: 1;
  readonly checkedUrl: string;
  readonly reachable: boolean;
  readonly homeTtfbMs: number | null;
  readonly pages: readonly HealthPage[];        // ≤ 11, home first
  readonly sitemapPaths: readonly string[];     // ≤ 500 same-site paths, no query
  readonly directoryLinks: readonly { readonly directoryKey: string; readonly url: string }[]; // ≤ 30
  readonly aiCrawlers: { readonly status: 'checked' | 'robots-unavailable';
                         readonly blocked: readonly string[]; readonly trainingOnlyBlocked: readonly string[] };
  readonly certificate: { readonly status: 'checked' | 'unverified';
                          readonly validTo: string | null; readonly daysLeft: number | null };
  readonly llmsTxt: 'present' | 'missing' | 'unknown';
}
export const healthSummarySchema: z.ZodType<HealthSummary>;
export function readHealthSummary(json: string): HealthSummary | null;
export async function latestHealthRun(db: Db, monitoredSiteId: string): Promise<{
  readonly id: string; readonly periodKey: string; readonly finishedAt: Date;
  readonly status: HealthRunStatus; readonly summary: HealthSummary | null;
} | null>;
```

Consumers test with seeded `HealthRun` / `HealthFinding` rows built from these types. 7a never imports 6a's handler code.

### B. Grant-scan issues (8a writes rows; 7a and 8b read) — facts, no shared code

- `MonthlyScanGrant` `granted` → `scan-created` sets `scanId`. This happens in the same transaction as the `Scan` (`monitoringGrantKey = grant.id`, `purchaseId = null`, `plan = grant.plan`) and its `Job`.
- **A grant scan is finished when its `Scan.status` is terminal with a report** (the helper `isReportSnapshotReady` uses). Readers never rely on `grant.status = 'completed'`, so 7a and 8b work before 8a merges.
- "Latest grant-scan issues" = the newest finished grant of the site with `status <> 'void'` (by `periodKey` desc), its `Issue` rows by `severityRank asc, fingerprint asc`, top 10. 7a's reader:

```ts
export interface GrantScanIssues {
  readonly scanId: string;
  readonly periodKey: string;
  readonly finishedAt: Date;
  readonly partial: boolean;
  readonly issues: readonly { readonly fingerprint: string; readonly ruleId: string; readonly module: string;
                              readonly severityRank: number; readonly targetUrl: string }[];
}
export async function latestGrantScanIssues(db: Db, monitoredSiteId: string): Promise<GrantScanIssues | null>;
```

### C. Actions → digest and PDF (7a produces; 6b and 8b consume) — `actions/top-actions.ts` (stub by 678-0)

```ts
export interface ActionSummary {
  readonly id: string;
  readonly siteId: string;
  readonly domain: string;
  readonly kind: ActionKind;            // from monitoring-actions.ts
  readonly severity: 'critical' | 'warning' | 'info';
  readonly status: ActionItemStatus;    // incl. 'resolved'
  readonly params: Readonly<Record<string, string | number>>; // no answer text, no competitor names
  readonly appPath: string;             // '/monitoring/sites/<id>'
  readonly doneAt: string | null;
}
export interface ActionReadDeps { readonly prisma: PrismaClient; readonly now: () => Date; readonly graceDays: number }
/** Refreshes (throttled) and returns the account's open items: severity, then kind order, then age; at most `limit`. */
export function topActionsForDigest(deps: ActionReadDeps, accountId: string, limit: number): Promise<readonly ActionSummary[]>;
/** Open at month end, done and resolved within the service month. */
export function actionsForReport(deps: ActionReadDeps, siteId: string, serviceMonth: { start: Date; end: Date }):
  Promise<{ readonly open: readonly ActionSummary[]; readonly done: readonly ActionSummary[]; readonly resolved: readonly ActionSummary[] }>;
/** Title in the account's language; the stub returns the kind. */
export function actionTitle(action: Pick<ActionSummary, 'kind' | 'params'>, language: 'en' | 'uk' | 'ru'): string;
```

Until 7a merges, the stub returns `[]` / empty lists. 6b's digest test and 8b's PDF test cover both "no actions" and a fake list passed to the pure renderers (`digest-content.ts`, `monthly-pdf.ts` take the list as input). The 678 integration checks the real top 3.

### D. Grant-scan worker wiring (8a fills; `index.ts` calls) — `monthly/grant-scan-wiring.ts` (stub by 678-0)

```ts
export function grantScanWorkerDeps(options: {
  readonly plan: MonitoringRuntimePlan;
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly logger: ApiLogger;
  readonly providerLimiter?: ProviderRateLimiter;
}): Pick<WorkerDeps, 'grantSpend'> & {
  /** Wraps the default factory: grant scans in fake mode get the fake provider; others unchanged. */
  readonly wrapCreateAiProvider?: (inner: WorkerDeps['createAiProvider']) => WorkerDeps['createAiProvider'];
  /** QA only (qaOriginMap, never production): grant scans crawl the fixture origin. */
  readonly crawl?: WorkerCrawlOptions;
};
```

678-0 makes `index.ts` apply all three, so 8a never edits `index.ts`. The stub returns `{}`, and production stays exactly as today until 8a merges.

### E. Alert episodes and delivery (6a ↔ 6b ↔ 6d) — `alerts/alerts.ts` (6a), `alerts/delivery.ts` (stub by 678-0, then 6b), `telegram/sender.ts` (stub, then 6d)

```ts
// alerts/alerts.ts (6a)
export type AlertKind = Exclude<HealthFindingKind, 'page-rule' | 'llms-txt-missing'>;
export interface AlertPayload {               // metrics + links only (D-C13)
  readonly domain: string;
  readonly metric: { readonly name: 'daysLeft' | 'ttfbMs' | 'medianMs' | 'httpStatus' | 'agents';
                     readonly value: number | string }[];
  readonly returned: boolean;
  readonly openedPeriodKey: string;
  readonly appPath: string;
}
export function alertDedupKey(siteId: string, fingerprint: string, openedPeriodKey: string): string;
export async function openOrKeepAlert(tx: Prisma.TransactionClient, input: {
  readonly accountId: string; readonly siteId: string; readonly kind: AlertKind;
  readonly severity: HealthSeverity; readonly fingerprint: string; readonly payload: AlertPayload;
}): Promise<{ readonly alertId: string; readonly isNew: boolean }>;
export async function resolveAbsentAlerts(tx: Prisma.TransactionClient, siteId: string,
  presentFingerprints: ReadonlySet<string>, scope: 'all' | 'unavailability-only', now: Date): Promise<number>;
export async function underDailyAlertCap(db: Db, accountId: string, now: Date): Promise<boolean>; // ≤ 10 per UTC day

// alerts/delivery.ts (6b)
export interface AlertNotifier { notifyNewAlert(alertId: string): Promise<void> } // never throws
export function createAlertNotifier(deps: { prisma; now; mailer; logger; frontendOrigin: string;
  telegram: TelegramSender | null }): AlertNotifier;
export function runNotificationSweeps(deps: { prisma; now; mailer; logger; frontendOrigin: string;
  telegram: TelegramSender | null }): Promise<{ readonly email: number; readonly telegram: number }>;

// telegram/sender.ts (6d)
export interface TelegramSender {
  /** Enqueues (eventKey = 'telegram-alert:<alertId>') and attempts one send; 403 unlinks. */
  sendAlert(accountId: string, alertId: string): Promise<'sent' | 'queued' | 'not-linked' | 'disabled'>;
  retryDue(limit: number): Promise<number>;
}
export function createTelegramSender(config: MonitoringEnv['telegram'], deps: { prisma; now; logger }): TelegramSender | null;
```

The key is the same across the email outbox and Telegram: one `Alert` row gives at most one email (`monitoring-alert:<alertId>`) and one Telegram message (`telegram-alert:<alertId>`).

### F. Notifications contract (6b → 6c, 6d) — `packages/contracts/src/monitoring-alerts.ts`

```ts
export const NOTIFICATION_LANGUAGES = ['en', 'uk', 'ru'] as const;
export const UNSUBSCRIBE_KINDS = ['digest', 'alerts', 'all'] as const;
export interface NotificationSettingsView {
  readonly timezone: string;
  readonly notificationLanguage: (typeof NOTIFICATION_LANGUAGES)[number];
  readonly digestEnabled: boolean;
  readonly emailAlertsEnabled: boolean;
  readonly telegramAlertsEnabled: boolean;
  readonly telegram: { readonly configured: boolean; readonly status: TelegramLinkStatus | 'none';
                       readonly username: string | null };
}
export const notificationSettingsUpdateSchema; // zod, strict, all five editable fields
export interface AlertView {
  readonly id: string; readonly siteId: string; readonly domain: string;
  readonly kind: string; readonly severity: 'critical' | 'warning' | 'info';
  readonly metric: readonly { readonly name: string; readonly value: number | string }[];
  readonly returned: boolean; readonly openedAt: string; readonly resolvedAt: string | null;
}
export interface AlertsListResponse { readonly items: readonly AlertView[]; readonly displayTimeZone: string } // ≤ 50, open first
export const unsubscribeBodySchema; // { token: base64url 43 chars, kind }
export interface TelegramLinkView {
  readonly configured: boolean;
  readonly status: TelegramLinkStatus | 'none';
  readonly username: string | null;
  readonly code: { readonly deepLink: string; readonly expiresAt: string } | null; // only in the POST answer
}
```

### G. Actions contract (7a → 7b, 7c) — `packages/contracts/src/monitoring-actions.ts`

```ts
export const ACTION_ITEM_STATUSES = ['open', 'done', 'dismissed', 'resolved'] as const;
export const ACTION_KINDS = ['fix-health', 'add-llms-txt', 'fix-scan-issue', 'appear-in-directory', 'page-for-question'] as const;
export const ACTION_DRAFT_KINDS = ['faq', 'schema', 'llms-txt'] as const;
export interface ActionImpactView {
  readonly baseline: { readonly share: number | null; readonly answered: number; readonly window: WeekRange | null };
  readonly after: { readonly share: number | null; readonly answered: number; readonly window: WeekRange | null } | null; // null until ≥ 2 runs
  readonly scope: 'headline' | 'question';
}
export interface ActionItemView {
  readonly id: string;
  readonly kind: (typeof ACTION_KINDS)[number];
  readonly severity: 'critical' | 'warning' | 'info';
  readonly status: (typeof ACTION_ITEM_STATUSES)[number];
  readonly source: { readonly type: 'health' | 'grant-scan' | 'answers' | 'questions'; readonly date: string | null };
  readonly params: Readonly<Record<string, string | number>>; // the web renders titles from its own copy by kind + params
  readonly draftKinds: readonly (typeof ACTION_DRAFT_KINDS)[number][]; // applicable kinds
  readonly doneAt: string | null;
  readonly impact: ActionImpactView | null;
}
export interface ActionsListResponse {
  readonly items: readonly ActionItemView[];   // ≤ 100
  readonly draftsAvailable: boolean;
  readonly draftsLeftThisMonth: number;        // 0–10
  readonly displayTimeZone: string;
}
export interface ActionDraftView {
  readonly id: string; readonly kind: (typeof ACTION_DRAFT_KINDS)[number];
  readonly contentText: string; readonly createdAt: string; readonly modelId: string;
}
export const draftRequestSchema; // { kind }
```

### H. Reports contract (8b → 8c) — `packages/contracts/src/monitoring-reports.ts`; toward package 9

```ts
export interface MonthlyReportListItem {
  readonly periodKey: string;                  // service month key
  readonly from: string; readonly to: string;
  readonly available: boolean;
  readonly unavailableReason: 'not-in-plan' | 'void' | null;
  readonly branded: boolean;
  readonly grantScan: { readonly status: 'none' | 'running' | 'finished' | 'partial'; readonly plan: 'Basic' | 'Complete' | null } | null;
}
export interface MonthlyReportsResponse {
  readonly site: { readonly id: string; readonly domain: string };
  readonly report: 'none' | 'pdf' | 'branded-pdf';     // the current tier, for the upsell text
  readonly firstReportDate: string | null;             // end of the first service month while none is finished
  readonly items: readonly MonthlyReportListItem[];    // newest first, ≤ 12
}
// Internal to 8b (not a contract): MonthlyReportData { site, month, dashboardAsOf: SiteDashboardResponse,
//   grantScan, actions, method } → renderMonthlyPdf(data, brand | null, language): Promise<Uint8Array>.
```

**Toward package 9** (read only, nothing for 9 to wait for):
- Pricing reads `tiers.json.report`.
- Methodology adds three facts: the weekly health check (public pages only, ≤ 11 pages, no AI engines), alerts by email/Telegram, and drafts as suggestions to review before publishing.
- The privacy DRAFT adds:
  - Telegram as sub-processor (chat id and username stored until unlink or account deletion);
  - unsubscribe tokens;
  - health-check data (12 months);
  - drafts (12 months);
  - alert/notification records (90 days after sending);
  - grant scans (365 days).

## 4. Money

Formulas and figures come from COSTS.md §1, §3, §6 and §7. No value in `tiers.json` changes.

### Per package

| Package | Paid calls | Ledger scope | Bound per call | Cap |
|---|---|---|---|---|
| 6 | none (health = HTTP/TLS to the client's own site, email via Resend, Telegram free) | — | — | counts: ≤ 14 requests per site per week; ≤ 10 alert notifications per account per day; 1 digest per account per week |
| 7b | drafts on `MONITORING_DRAFT_MODEL` (`gpt-6-luna`), no search | `generation` (+ `monitoredSiteId`) | (3,000 + 1,000) × $0.10/M + 2,000 × $0.50/M = **$0.0014** (1,400 micro-USD) | ≤ 10 per site per service month (slots) and the `generation` row |
| 8a | grant-scan GEO (Claude + ChatGPT by default), 1 search, reasoning 0 (D-C66) | `grant-scans` (`grantId`) | Claude: 2 steps (8,000 + 1,000) + (8,000 + 1,000 + 16,000) = 34,000 × $2/M + 2,000 × $10/M + $0.01 = **$0.098** (COSTS §3) | grant `budgetMicroUsd` ($1.20 Basic / $1.30 Complete) + the account's `grant-scans` row + the service daily cap; request count ≤ min(plan, 100) |

**Drafts within the generation row.** The row is $0.07 per site per service month (COSTS §3, §7). Worst use per site per month:
- 2 question generations at 1,400 each = 2,800 micro-USD (the code generates on `models.draft`; COSTS sized them on Sonnet at $0.026, so the row has margin);
- 10 drafts at 1,400 each = 14,000 micro-USD.
- Total 16,800 ≤ 70,000.

The row stays the guarantee. A pricier `MONITORING_DRAFT_MODEL` is refused at build when `12 × bound > 70,000` (7b rule), so drafts can never starve question generation.

**Grant scans.** One grant per site per service month (unique key + grant slots, `monthly-work.ts`), each with its stored budget. The account's `grant-scans` row = service months × sites × budget.

### Worst billing month (31 days, 5 weekly runs incl. baseline), unchanged

- **Monitor:** 5 × $1.08 + grant $1.20 + generation $0.07 = **$6.67**. Against annual/12 $24.17: **27.6%** ≤ 30%.
- **Pro:** 5 × $2.15 + monthly runs $3.72 + grants 3 × $1.30 = $3.90 + generation 3 × $0.07 = $0.21 → **$18.58**. Against $65.83: **28.2%**.
- **Agency:** 5 × $4.29 + $14.75 + 10 × $1.30 = $13.00 + 10 × $0.07 = $0.70 → **$49.90**. Against $207.50: **24.0%**.
- **Extra Agency site:** $1.30 + $0.07 = **$1.37**. Against $12.50: **11.0%**.

Packages 6, 7 and 8 add nothing to these figures:
- 6 makes no paid call;
- 7b draws inside the existing generation row;
- 8a spends exactly the grant-scan rows that COSTS already counts.

D-C17 also holds: grants for sites added mid-month start next month, which `monthly-work.ts` already enforces through frozen month terms.

### Money rules with tests (M1–M8)

| # | Package | Rule | Test |
|---|---|---|---|
| M1 | 8a | `index.ts` passes a real `grantSpend` only through `grantScanWorkerDeps`. Without monitoring enabled it stays fail-closed. | `ai-factory.db.test.ts`: a grant-scan call reserves on the grant and on the account row; with deps `{}` it is refused |
| M2 | 8a | Every grant-scan request is clamped to `maxSearchUnits` 1 and `maxReasoningUnits` 0. `google` never gets `webSearch`. | `run-attempt.grant-budget.test.ts`: request bodies captured; bound = 98,000 micro-USD for Claude |
| M3 | 8a | A budget stop ends the scan Partial ("monthly cost limit reached"). A retry is 409 with no reservation. A retry in a later month is 409. | `grant-retry.db.test.ts` |
| M4 | 8a | The request count is `min(plan aiRequestLimit, grant.aiRequestLimit)`. | `run-attempt.grant-budget.test.ts` |
| M5 | 8a | A void grant's scan ends `Cancelled` with no call. | `worker.grant-void.db.test.ts` |
| M6 | 7b | Order: slot → reserve → call. A pre-billing failure releases both. An 11th draft is 409 with no reservation. Concurrent requests (`Promise.all` × 12) never get more than 10 slots. | `draft-slots.db.test.ts`, `drafts.db.test.ts` |
| M7 | 7b | Bound check at build; a pricier model turns drafts off with an owner alert. | `generate.test.ts` |
| M8 | 6a/6b | Health makes no provider call (the handler's context `engines` is never touched; asserted with a throwing stub). The alert cap and the digest-once rule bound email volume. | `health-job.db.test.ts`, `alerts.db.test.ts`, `digest.db.test.ts` |

Owner-queue effects (the orchestrator edits OWNER-QUEUE; no developer does):
- **Item 10 (enabling sequence):** "the first monthly grant scan of your own Monitor subscription spends real money through the scan providers, not the monitoring engines"; "register the Telegram bot only after email alerts work".
- **Item 11 (daily cap):** grant scans and drafts draw from `MONITORING_DAILY_USD_CAP`. The recommended formula already includes grant budgets.
- **Item 23 (paid capture):** grant scans use the scan pipeline's providers, which the capture does not measure. Their bound is the COSTS §3 arithmetic, and the grant budget plus the bound-violation alert protect it. Item 18's first-month review covers their actuals.
- **Item 24 (directory list):** the list now also drives `appear-in-directory` actions and the site-link check. Its review matters more before launch.

## 5. Access, privacy and abuse

| Surface | Auth | Ownership | Limits | Notes |
|---|---|---|---|---|
| `GET /monitoring/alerts`, `GET/PUT /monitoring/notifications` | session | account | read 600/acct, 1,200/IP per 10 min; write 30/acct per 10 min | token never returned |
| `POST /monitoring/unsubscribe` | none (token) | token → account | 30/IP per 10 min | RFC 8058 urlencoded + JSON; 200 for any well-formed token; GET never acts; query dropped from Caddy logs; mounted outside the flag only with D-C61 (a) |
| `/unsubscribe` web page | none | — | — | no email shown; only `t`, `k` in the URL |
| `POST/GET/DELETE /monitoring/telegram/link…` | session | account | codes 5/acct per hour | code ≥ 128 bits, SHA-256 at rest, 15 min, single use, one live code per account |
| `POST /monitoring/telegram/webhook` | secret header (timing-safe) | code → account | `/start` 10 per chat per hour | private chats only; 200 for ignored updates; token never logged |
| `GET/POST /monitoring/sites/:id/actions…` | session | `findOwnSite` + action ∈ site ∈ account | read 600/1,200; write 120/acct per 10 min | writes need access active/grace |
| `GET/POST …/actions/:aid/drafts` | session | as above | 10/site/service month (slots) + 20/acct per hour | consent must include OpenAI; plain-text display only |
| `GET /monitoring/sites/:id/reports`, `….pdf` | session | `findOwnSite` + finished month of that site | list 600/acct; PDF 20/acct + 60/IP per hour | 403 `REPORT_NOT_IN_PLAN` / `REPORT_VOID` for own resources, 404 for foreign |
| grant-scan report (`/scans/:id/…`) | as today | as today | as today | branding = `grant.whiteLabel` (Agency only) |

- **SSRF (health, 6a).**
  - Every request uses `packages/safe-fetch`: `crawl` → `safeFetch` (public-IP guard, DNS pinning, redirect re-validation, size and time limits) and `inspectTlsCertificate` (the same guard).
  - The egress proxy is the scans' one.
  - The crawl scope is the monitored site's registrable domain. Key pages come only from same-site links and the sitemap. Directory links are parsed, never fetched.
  - `dangerouslyAllowLoopback` is set only when `healthCrawlOptions` maps a domain, which `config.ts` refuses in production.
  - Test: a site whose DNS resolves to `127.0.0.1` / `10.0.0.1` / `169.254.169.254` produces `site-unavailable` (`blocked-by-guard`) and no request.
- **Notification content (D-C13, D-C63).**
  - Email and Telegram carry domain, kind, metrics, dates, customer-entered question texts and app links.
  - They never carry answer text, extracted competitor names or cited URLs.
  - Every external string is escaped (`emailText`). Telegram is sent as plain text.
- **PDF content (8b).**
  - Aggregates; entity names with counts (≤ 10); cited domains and URLs (≤ 20 each); customer question texts (≤ 50).
  - No answer text from any engine (canary test), no `evidenceExcerpt`, no question detail. ≤ 12 pages, ≤ 2 MiB.
- **White-label gate.**
  - Grant-scan report: `grant.whiteLabel`.
  - Monthly PDF: the month's frozen tier is Agency (or `grant.whiteLabel`) and `ReportBranding.enabled`.
  - One-time Complete scans are unchanged.
  - Tests: Pro grant + enabled branding → plain; Agency grant → branded; one-time Complete → as today.
- **Drafts (7b).** The prompt input is the customer's own data, and the output is validated (same-domain URLs, schema.org allow-list, size). The web shows it as text only (XSS test).
- **Retention and deletion.** These are already in `retention.ts` / `data-deletion.ts` (2a):
  - health 12 months; drafts 12 months;
  - sent notifications 90 days (email kinds must start with `monitoring-`, a test asserts it);
  - grant scans 365 days.
  - Account deletion cascades every new row, and `deleteAccountData` removes `EmailNotification` by account.

## 6. Tests and checks

### 6.1 Tests per work package

**678-0**
- `area-scaffold.test.ts`: stub defaults; summary/detail zod round trip; the notifier no-op never throws.
- `health-options.test.ts`: parser; non-loopback refused; production null.
- `no-wall-clock.test.ts`: the new directories are guarded.
- `monitoring-disabled.integration.test.ts`: with D-C61 (a), the unsubscribe exception.
- Web: `MonitoringRoutes.test.tsx` view cases; `SiteDashboard.test.tsx` unchanged and still green.

**6a**
- `checks.test.ts`: probe outcomes per variant with injected probes. TLS expiry at 13 / 14 / 15 days. Robots search vs training. llms.txt HEAD → GET fallback. SSRF guard outcomes.
- `key-pages.test.ts`: ≤ 10, same site only, no query, ranked.
- `diff.test.ts` (table):
  - open; keep;
  - resolve on a finished run, but not on `unreachable` except unavailability;
  - returned after a resolved episode;
  - TTFB median needs ≥ 3 runs and the 800 ms floor;
  - structured data gone vs never present.
- `directory-links.test.ts`: catalog match per market, `.pl` list, subdomain profiles, no fetch.
- `health-job.db.test.ts`:
  - idempotent per site/week, and two workers produce one run;
  - entitlement re-check;
  - findings and summary written together;
  - alerts opened once over 3 ticks;
  - notifier called after commit;
  - no engine call.
- `alerts.db.test.ts`: one alert per episode; reopen = new dedupKey; the daily cap holds the 11th notification but writes the row.
- `directory-presence.test.ts` + `dashboard/directory-presence.db.test.ts`: answers win over links; `siteLinkUrl` set; another account's health never read.

**6b**
- `contract-samples.test.ts`.
- `mailer.test.ts`: headers on Resend and Mock; CR/LF refused; names outside the allow-list refused.
- `monitoring-alert-email.test.ts`, `monitoring-digest-email.test.ts`: en/uk/ru; no answer text or competitor names; the unsubscribe headers; dates in the account time zone.
- `delivery.db.test.ts`:
  - claim with lease;
  - retry backoff and ≤ 5 attempts;
  - `not-configured` → failed and retried;
  - one email per alert under concurrent sweeps;
  - re-render from the row;
  - Telegram enqueue only through the sender port.
- `digest-content.test.ts`: best/worst ordering; "not enough data"; actions present and absent.
- `digest.db.test.ts`:
  - once per ISO week per account;
  - across W53 → W01;
  - the account time zone across a DST change for displayed dates;
  - `digestEnabled = false` honoured;
  - `skipped: no-data`.
- `unsubscribe.test.ts`:
  - RFC 8058 urlencoded POST and JSON POST;
  - unknown token → 200 and no change;
  - GET → 405/404 and no change;
  - `k` = digest / alerts / all;
  - rate limit.
- `alerts-ownership.db.test.ts`: 401 without session; a foreign account's alerts are invisible; settings are per account.

**6c**
- `NotificationSettingsScreen.test.tsx`, `UnsubscribeScreen.test.tsx`, `AlertsPanel.test.tsx`, `LocalDirectoriesPanel.test.tsx`.
- `nginx-spa-routes.test.ts`.
- `e2e/monitoring-notifications.spec.ts`.

**6d**
- `telegram-client.test.ts`: the token is never in logged errors, URLs or snapshots (a spy logger plus a scan of serialised errors); 429 `retry_after`.
- `link.db.test.ts`: the code is ≥ 128 bits and base64url ≤ 64 characters; 15-min expiry; single use under concurrent `/start`; a new code invalidates the old; unlink; `/stop`.
- `webhook.db.test.ts`: wrong or missing secret → 401; non-private chat ignored; per-chat limit; 403 from Telegram → `unlinked` (`blocked`).
- `messages.test.ts`: en/uk/ru, plain text.
- `config.test.ts` (D-C62 (a)): the base URL is refused in production and must be loopback otherwise.
- `TelegramLinkPanel.test.tsx`.

**7a**
- `contract-samples.test.ts`, `action-copy.test.ts`.
- `derive.test.ts` (table): every kind from fixtures; no `evidenceExcerpt` and no names in params; question/page matching uk and en incl. apostrophes.
- `impact.test.ts`: null until 2 runs; dates and n.
- `service.db.test.ts`:
  - refresh idempotent;
  - auto-resolve;
  - reopen of done/resolved when the source returns;
  - dismissed untouched;
  - throttle;
  - grant-scan issues from a seeded finished grant scan, while a void one is ignored.
- `actions-ownership.db.test.ts`: 401; 404 for a foreign site, a foreign action, and an action of another site of the same account; writes refused for an ended subscription.

**7b**
- `prompts.test.ts`, `validate.test.ts` (FAQ bounds, schema allow-list, off-domain URL refused, size).
- `generate.test.ts`: bound check (M7); fake mode reads fixtures only.
- `draft-slots.db.test.ts`: 12 concurrent requests → 10 slots; a pre-billing failure returns the slot (M6).
- `drafts.db.test.ts`:
  - spend settled on the generation row;
  - a budget refusal → 409 and no slot;
  - a consent without OpenAI → 409;
  - kind not applicable → 409.
- `drafts-ownership.db.test.ts`.

**7c**
- `ActionsPanel.test.tsx`, `DraftDialog.test.tsx` (text-only rendering).

**8a**
- `grant-capabilities.test.ts`: Basic for Monitor, Complete for Pro/Agency; whiteLabel only for Agency; `min` request limit; consent from default providers only.
- `grant-scan.db.test.ts`:
  - one scan per grant under two workers;
  - `purchaseId` null and the marker set;
  - `freeCheckUsedAt` and `FreeCheckClaim` untouched;
  - a paused site is skipped;
  - a wrong-period grant is skipped.
- `monthly-scan-job.db.test.ts`: `scheduled = true`; the scheduler creates the jobs; the job is done after the scan is created.
- `grant-retry.db.test.ts` (M3).
- `run-attempt.grant-budget.test.ts` (M2, M4).
- `worker.grant-void.db.test.ts` (M5).
- `pdf-routes.grant.test.ts` (the white-label gate).
- `ai-factory.db.test.ts` (M1; `google` never searches).

**8b**
- `contract-samples.test.ts`.
- `monthly-report.db.test.ts`:
  - as-of numbers stable after later weeks are added (D-C65 pin);
  - monthly observations labelled;
  - grant summary incl. Partial;
  - a void month → `REPORT_VOID`.
- `monthly-pdf.test.ts`: the page and size limits; the canary string absent; cited URLs only http(s) and ≤ 200 characters; en/uk/ru.
- `reports-ownership.db.test.ts`: 401; 404 foreign; 403 not in plan.
- `report-branding.db.test.ts` (last commit): Agency branded, Pro plain with enabled branding, filename.

**8c**
- `ReportsScreen.test.tsx`, `MonitoredSitesScreen.test.tsx` (the site-limit link for Agency only).
- `e2e/monitoring-agency.spec.ts`.

### 6.2 Check chain per work package

Every work package goes through verify → review → design (UI only), with at most three fix rounds; after that the item is blocked with an honest note. Each package gets live QA once its last work package is merged.

| Id | Verify (scoped) | Review | Design |
|---|---|---|---|
| 678-0 | §6.1 678-0 files | Sonnet: stubs fail-closed, nothing reachable spends or sends | chip spot check |
| 6a | `monitoring/health`, `alerts/alerts*`, `sources/directory-presence*`, `dashboard/directory-presence*` | **Opus**: SSRF, crawl scope, episode logic, cap | — |
| 6b | `monitoring/alerts`, `email/mailer*`, `email/monitoring-*` | **Opus**: public unsubscribe, ownership, content limits, header injection | — |
| 6c | web `src/monitoring` notifications files, nginx test, e2e spec | Sonnet: truthful states, no PII in URLs | yes (settings, unsubscribe page, alerts panel, linked directories) |
| 6d | `monitoring/telegram`, `config.test.ts` | **Opus**: public webhook, link codes, token never logged | yes (link panel) |
| 7a | `monitoring/actions` | **Opus**: ownership, no answer text or names, refresh semantics | — |
| 7b | `monitoring/drafts` | **Opus**: money (slots, ledger, bound check), output validation | — |
| 7c | web actions files | Sonnet | yes (actions panel inside the dashboard at 360/768/1440, draft dialog; the status chip rechecked here) |
| 8a | `monitoring/monthly`, `ai-factory.db`, the three orchestrator/export test files | **Opus**: money (M1–M5), access (D-C6), Free path untouched | — |
| 8b | `monitoring/reports` | **Opus**: access, branding gate, PDF content | — |
| 8c | web reports files, e2e spec | Sonnet | yes (reports screen, Monitor upsell, first-report state, Agency 10 sites) |

### 6.3 Live QA (local harness, fake providers, synthetic data)

Common setup:
- local Postgres; `monitoring-qa-seed.ts --now <t>`;
- `monitoring-fixture-site.ts --port 4020`;
- `MONITORING_ENABLED=true MONITORING_PROVIDERS=fake MONITORING_QA_ORIGIN_MAP=<seeded domains>=http://127.0.0.1:4020 FLUXRADAR_ENABLE_MOCK_EMAIL=true`.

Evidence goes in `docs/monitoring/evidence/p6|p7|p8|p678/`.

**Package 6** (after 6c; Telegram scenarios after 6d):
1. **Health over time.** `qa-clock --weeks 6 --dump-mail <dir>` on the Pro account:
   - week 1 `ok` (no alert);
   - week 2 variant `robots-block` → one `robots-blocks-ai` alert email (uk for the uk account) with the unsubscribe headers;
   - week 3 the same → no second email;
   - week 4 `ok` → resolved;
   - week 5 `robots-block` → new episode "came back".
2. **Unavailable, speed, markup.** `down` → `site-unavailable`. `slow`, after ≥ 3 baseline runs → `ttfb-regressed`. `no-markup` → `structured-data-missing`.
3. **Alert cap.** Many sites flipping at once → ≤ 10 notifications that day; the rest listed in the digest.
4. **Digest.** Exactly one per account per ISO week, on Monday 12:00 UTC:
   - with best/worst questions and the action section (empty until 7a);
   - dates in the account's time zone;
   - an account with no finished run gets none.
5. **Unsubscribe.**
   - `curl -X POST -d 'List-Unsubscribe=One-Click' '<api>/monitoring/unsubscribe?t=…&k=digest'` → 200, `digestEnabled = false`, no digest the next week.
   - The public `/unsubscribe` page in the browser, signed out.
   - An unknown token → 200 with no change.
   - GET → no change.
6. **Retry.** Run without mock email (the not-configured mailer) → rows `failed`. Enable mock email → the next sweep sends once.
7. **Directory link.** The fixture home links to a directory profile → the dashboard shows "Linked from your site".
8. **Ownership.** 404s through the real API for another account's alerts and settings.
9. **Kill switch.** With the flag off, every new route is 404 (except unsubscribe with D-C61 (a)).
10. **Telegram** (6d; D-C62 (a)):
    - `fake-telegram-server.ts` + `--send-start <code>` → linked;
    - the next alert is recorded by the fake server in the account language;
    - `--block` → the next send unlinks;
    - a wrong secret → 401;
    - the token is absent from all logs (`grep` of API stdout).

**Package 7** (after 7b):
1. Seed health findings (via package 6's handler on the fixture variants, or seeded rows if 6 is not merged yet), a finished grant scan (seeded, or 8a's), directory gaps and a question with no matching page. The actions list shows each kind with source and date.
2. Mark done → `qa-clock` 2 more weeks → impact with both dates and n. Dismiss stays dismissed. Fix the fixture (`ok`) → the item reads resolved. Break it again → reopened.
3. Drafts (fake):
   - FAQ, schema and llms.txt each generated and validated;
   - the 11th in the month → 409 with the next month's date;
   - the spend is visible on the `generation` budget row;
   - a brand name with `<script>` shows as text.
4. Ownership 404s; writes refused for a cancelled subscription.

**Package 8** (after 8c):
1. `qa-clock --weeks 6 --drain-scans` across a service-month boundary on Monitor, Pro and Agency:
   - one grant scan per site per service month (Basic / Complete);
   - `purchaseId` null;
   - `freeCheckUsedAt` untouched;
   - the scan reads the fixture site with mock providers;
   - settled spend ≤ the grant budget.
2. Lower one grant's budget in the local DB → the scan ends Partial, "monthly cost limit reached". `/scans/:id/retry` → 409. The next month, the old grant's retry → 409.
3. A refund event through `send-creem-event.ts` → the grant is void, its queued scan is Cancelled, and the month's report → `REPORT_VOID`.
4. Reports:
   - Monitor sees the upsell;
   - Pro downloads a plain PDF even with an enabled branding row;
   - **Agency, 10 sites:** branded PDF for each of 3 sampled sites, screenshots (the brief's Done item).
   - `pdftotext` of each PDF lacks the fake-answer canary string.
5. Ownership 404s through the real API.

**678 integration** (after all merges): one developer step for cross-package items, then verify on the merged branch, review and QA:
- the digest shows the real top 3 actions;
- a health finding opens an alert and a `fix-health` action;
- a grant scan's issues become `fix-scan-issue` actions;
- the PDF lists the month's actions;
- the directory link both shows on the dashboard and resolves an `appear-in-directory` action.

**Not measured** (marked in QA-REPORT with the reason):
- real Telegram delivery (unless the owner provides a test bot);
- real email delivery (Resend) and inbox rendering, incl. Gmail's one-click unsubscribe button;
- real provider answers in drafts and grant scans;
- real TLS expiry of a public host (unit-tested only: the fixture is loopback http);
- real Creem refund events;
- crawl egress through the production proxy.

## 7. Decisions for the council

**D-C58 How shared files are split.**
- (a) **678-0 scaffold**: one small work package changes every shared file once, pins the cross-package interfaces as stubs, and freezes those files.
- (b) First-commit hand-overs (the PLAN-5 style). Each package owns its shared file, and the others wait for that commit.
- (c) Run 6, 7 and 8 one after another.

*Recommend (a).* Six files are shared by two or three packages (`router.ts`, `index.ts`, `handler-types.ts`, `scheduler/timers.ts`, `MonitoringRoutes.tsx`, `SiteDashboard.tsx`), and none of them is mounted for 6–8 today. One scaffold gives 3 parallel developers fully disjoint paths for the price of one short serial step. (b) leaves three hand-over chains and (c) triples the wall time.

**D-C59 When the action list is derived.**
- (a) **Lazily**, on a list read, the digest and the PDF: idempotent upsert, throttled per site to 10 min.
- (b) Hooks at the end of the health, visibility and grant-scan handlers.
- (c) A fifth job kind.

*Recommend (a).* (b) puts 7's code inside 6's and 8's handlers, so files are no longer disjoint. (c) changes `job-store.ts` kinds and the contract parity test. The read is a handful of indexed queries.

**D-C60 What raises an alert.**
- (a) **Health kinds only**: unavailable, AI-crawler block, certificate, speed, markup gone, and "came back". Visibility changes go in the weekly digest.
- (b) (a) plus a visibility alert when `trend.direction` turns `down`.
- (c) (b) plus a customer alert on a budget stop.

*Recommend (a).* The brief lists alerts under site health. A trend flip is already in the digest a few days later, and budget stops already show on the dashboard. (b) and (c) add kinds, copy and noise to an M package.

**D-C61 Unsubscribe while `MONITORING_ENABLED=false`.**
- (a) **Mount only `POST /monitoring/unsubscribe` outside the flag.** The kill-switch test names it as the single exception, and it changes nothing for unknown tokens.
- (b) Everything 404s while off.

*Recommend (a).* A digest sent on Monday must stay unsubscribable if the owner flips the flag on Tuesday. Otherwise the opt-out is lost and re-enabling mails the person again. RFC 8058 and bulk-sender rules expect the link to work. Risk: one public route exists with the feature hidden. It holds no data and spends nothing.

**D-C62 Telegram evidence in QA.**
- (a) **A dev-only `MONITORING_TELEGRAM_API_BASE_URL`** (loopback http only, refused in production) plus `scripts/fake-telegram-server.ts`.
- (b) Injected client in tests only; live QA marks Telegram "not measured".

*Recommend (a).* The brief requires Telegram linking. With (a), the link → alert → block → unlink path runs end to end through the real webhook code at no cost, following the precedent of `MONITORING_QA_ORIGIN_MAP` and `CREEM_API_BASE_URL`. Cost: one optional env var in `config.ts` and `.env.example` (6d only).

**D-C63 Names outside the app.**
- (a) **PDF:** entity names as aggregate labels with counts (≤ 10) and cited domains and URLs (≤ 20). **Email and Telegram:** no extracted competitor names and no cited URLs, only counts, customer-entered question texts and app links.
- (b) Names everywhere as aggregate labels.
- (c) No names outside the app, PDF included.

*Recommend (a).* It keeps D-C13: notifications carry metrics and links. It keeps the agency PDF useful: "who is recommended instead" is the report's point, and FACTS D treats our PDF as generated by our application. Email is the least controlled channel for derived data.

**D-C64 Which months have a report.**
- (a) **Finished service months only** (last 12). Before the first month ends, show "first report on <date>".
- (b) Also the current month as "month to date".

*Recommend (a).* A month-end report is stable, matches the grant scan's completion, and is what agencies send to clients. The live month is the dashboard.

**D-C65 Where report numbers come from.**
- (a) **Reuse `createDashboardService` with `now` = month end** (as of), plus monthly observations and the grant summary.
- (b) A separate report aggregation over the `metrics/*` pure functions.

*Recommend (a)*, pinned by a test that adding later weeks does not change a past month's report. If that test cannot pass, 8b falls back to (b) inside its own files. One definition of the numbers means the PDF can never disagree with the dashboard.

**D-C66 Grant-scan request caps.**
- (a) Clamp searches to 1 only. Bound with the default caps: (8,000 + 1,000) + (8,000 + 1,000 + 16,000) = 34,000 input × $2/M + (2,000 output + 4,000 reasoning) × $10/M + $0.01 = $0.138 per Claude request.
- (b) **Clamp searches to 1 and `maxReasoningUnits` to 0.** Bound $0.098.

*Recommend (b).* COSTS §3 and owner item 5 were costed at $0.098, without the default 4,000 reasoning units. Under (a), each $1.30 grant fits about 9 reserved Claude requests instead of 13, so more scans end Partial. The adapters already accept reasoning 0 (monitoring's ChatGPT and Claude caps use it). The effect on scan answer quality is "not measured" and goes to owner item 18's first-month review.

**D-C67 Grant-scan AI request limit.**
- (a) **`min(plan aiRequestLimit, grant.aiRequestLimit)`**: Basic 50, Complete 100.
- (b) Always `grant.aiRequestLimit` (100), per the brief's literal "default 100 per scan".

*Recommend (a).* The brief's intent is a *reduced* limit versus the one-time scan. Raising Monitor's Basic scan from 50 to 100 requests would contradict it, and the USD budget binds first anyway.

**D-C68 The `AgencyExtraSites` placeholder.**
- (a) **Delete it.** The extra-sites purchase stays in `SubscriptionExtraSites` (2c). 8c adds an "Add extra sites" link on the sites screen for Agency at the site limit.
- (b) Build a separate per-site panel.

*Recommend (a).* 2c already ships the extra-sites checkout, its unit changes and its edge cases (D-C33). A second entry point would duplicate money-moving UI that has passed three review rounds.

**D-C69 What a draft slot counts.**
- (a) **Claimed before the call and kept for every call that may have cost money** (success, invalid output, maybe-billed failure). Given back on a pre-billing failure or a spend refusal.
- (b) Count only successful drafts.

*Recommend (a).* It mirrors D-C52, and the slots (not the budget) are the customer-visible "10 per month". Under (b), a model that keeps returning invalid output could be asked without limit inside the generation row.

## 8. Risks and the cut plan

| Risk | Effect | Handling |
|---|---|---|
| The scaffold (678-0) grows logic | parallel waves wait on a big serial step | 678-0 holds stubs and wiring only (34 small paths, no handler logic); its review rejects logic |
| `dashboard/service.ts` (706 lines) nears 800 | file-size rule | 6a adds one call (≤ 15 lines); the merge logic lives in `sources/directory-presence.ts` |
| As-of dashboard leaks later weeks into a past report | wrong month numbers | D-C65 pin test; fallback (b) inside 8b's files |
| Grant scans end Partial too often at $1.20/$1.30 | weaker monthly scan | D-C66 (b); the first-month actuals review (owner item 18); headroom Monitor $0.58, Pro $1.17, Agency $12.35 (COSTS §6) |
| Grant-scan bounds are not covered by the paid capture (owner item 23) | an unverified multi-step input assumption | grant USD budget + bound-violation alert; owner note under item 23 |
| `gpt-6-luna` reasons by default on drafts | actual above bound → bound-violation alert | `maxReasoningUnits` 0 and reasoning effort low on the request; the alert blocks the row; the bound check at build |
| Alert storm (many sites, flaky host) | email or Telegram flood, Resend volume | episode dedup; 2-attempt unavailability rule; ≤ 10 notifications per account per day; the rest in the digest |
| False "unavailable" from the egress proxy | wrong alert | two attempts 30 s apart; an `unreachable` run resolves nothing else; the proxy health is already monitored (`crawl-egress-health.ts`) |
| Health crawl blocked by the client's WAF | permanent "unavailable" | the reason `blocked`/`http-error` is shown with the status code; the alert opens once and is not re-sent |
| A Telegram token leak through an error path | secret exposure | client-only URL building; serialised-error scan test; Opus review |
| Unsubscribe link prefetch by scanners | unwanted opt-out | GET never acts; POST only |
| Flaky frontend focus tests under load (seen in 2c/2d/5) | CI reruns | new web tests await focus changes, never timers; at most one `gh run rerun --failed` per PR policy |
| Three developers plus checks exceed the slot count | stalls | the strict priority order in §1; drafts and Telegram last |

**Cut plan** (only if the schedule or three failed fix rounds force it; bottom-up):

1. **Drafts (7b).**
   - Not merged: the `drafts/routes.ts` stub stays, `draftsAvailable` is false, and 7c hides the button.
   - Merged: `draft-deps` returns unavailable behind a cut flag added at that moment.
   - Goes to the PR's "Not finished".
2. **Niche templates.** Package 4, already shipped; not cut here.
3. **Telegram (6d).** Not merged: the `sender.ts` stub returns null, settings report `configured: false`, and the panel renders nothing. Email alerts keep working.
4. **Agency branding.** 8b's last commit is not merged. Every PDF is plain, and the Agency QA scenario is marked "plain PDF; branding not finished".

Never cut: 678-0, 6a, 6b, 6c (email alerts, digest, unsubscribe), 7a and 7c (action list), 8a (grant scans), the plain PDF (8b) and 8c. A work package that stays blocked after three fix rounds is recorded as blocked with an honest note. It does not move the cut line on its own.
