# Packages 6, 7 and 8 — split into work packages (v2)

v2, 2026-12-24, amended after the plan council. D-C58…D-C69 are ruled in §7, and PLAN §3 points there.

## Council record

- **Date:** 2026-12-24.
- **Auditors:** three. One covered money and access, one seams and parallelism, and one product and honesty.
- **Verdicts:** all three approved with changes. The rulings on D-C58…D-C69 were unanimous. The orchestrator ruled the one open fork (grant retry after a budget stop, §7).
- **This version reflects all of their changes:**
  - the blocking ones (S1–S7, P1–P7, M-B1–M-B3) are written into the sections they affect;
  - each non-blocking one is a requirement in its work package;
  - the copy that must stay true is in §3 I, handed to package 9.

Sources: PLAN.md v3 §8 (packages 6, 7, 8, 9), §9–§18, D-C4/C6/C9/C12/C13/C17/C21/C22/C41/C45/C46/C50/C55; carried items (the status-chip MEDIUM, the D-C45 site-link check, the 8 carry-overs in PROGRESS); COSTS.md v3; FACTS.md (D, F); OWNER-QUEUE 5, 10, 11, 13, 18, 23, 24; PLAN-5.md (format model); BRIEF.md. Code read on `feat/monitoring-subscription` at 6eb5fabe.

What the code already has, so these packages do not rebuild it:
- The scheduler already queues all four job kinds (`scheduler/weekly-work.ts`: `health-check` per site per ISO week at the site's slot, `weekly-digest` per account on Monday 12:00 UTC; `scheduler/monthly-work.ts`: `MonthlyScanGrant` + `monthly-scan` job per site per service month, with grant slots and frozen month terms). A handler module only has to set `scheduled = true`.
- Grant-scan guards exist: `guardGrantScanProvider` (`monitoring/ai-factory.ts:89`) wraps grant-scan GEO in `withSpendGuard` with scope `grant-scans`; `grantWorkDenial` / `grantReadDenial` (`monitoring/grants/grant-access.ts`) and `paidAccessDenial` (`billing/report-access.ts`) decide reads, retries and the worker. Action plans are already refused on grant scans (`action-plan/service.ts:577`).
- The gaps:
  - `index.ts` builds the scan `WorkerDeps` twice (`createApp` ~:246 and `startServer` ~:612), both without `grantSpend`, so every grant-scan paid call is refused by the fail-closed default. `index.ts` is already 893 lines;
  - `grantWorkDenial` reports `budget-spent` only when `committed >= budget`, so a retry with less than one request's bound left still starts work;
  - `export/pdf-routes.ts:167` still brands by `planSupports(scan.plan)`;
  - no 1-search clamp for grant scans;
  - a scan whose grant is void stays queued (`worker.ts:596`).
- Every env variable these packages need already exists in `monitoring/config.ts` and `.env.example`: Telegram trio, `MONITORING_DRAFT_MODEL`, `MONITORING_SCAN_AI_REQUEST_LIMIT`, `MONITORING_QA_ORIGIN_MAP`, `MONITORING_OWNER_ALERT_EMAIL`, and `FRONTEND_ORIGIN` (already read by `auth/routes.ts`). Two changes are made:
  - 678-0 adds `frontendOrigin` to `MonitoringEnv`, read from the existing `FRONTEND_ORIGIN` (S1). This is no new variable.
  - D-C62 adds one dev-only variable in 6d.
- Placeholders exist (`AlertsPanel`, `ActionsPanel`, `ReportsScreen`, `AgencyExtraSites`, `NotificationSettingsScreen`, `UnsubscribeScreen`, the three `*-api.ts`). Contrary to PLAN §6, **none of them is mounted**: `MonitoringRoutes.tsx` has no notifications or reports view, and `SiteDashboard.tsx` mounts no alerts or actions panel. The whole `/monitoring` area requires a session, so the unsubscribe page cannot live there.
- All tables exist (2a migration): `HealthRun`, `HealthFinding`, `Alert`, `TelegramLink`, `TelegramNotification`, `ActionItem`, `ActionDraft`, `MonthlyScanGrant`, `MonitoringSettings` (with `unsubscribeToken`), `EmailNotification`, `ReportBranding`. `monitoring/retention.ts` already purges the monitoring `EmailNotification` kinds that start with `monitoring-`, sent `TelegramNotification` rows, health rows and drafts.

## 0. Rules for every work package

- **Stage prod.** No full lint/typecheck/test locally. A developer runs only the new and changed test files of its own work package. Verify runs the work package's scoped test files plus the diff check. GitHub CI on the PR is the gate, and its latest SHA must be green after each merge.
- **No commit trailers or tool credits.** Commits use `<type>(monitoring): …` and no `[skip ci]`. Developers do not push. The orchestrator merges.
- **Kill switch.** With `MONITORING_ENABLED` unset, every route added here returns 404 and no handler runs. The scheduler is not started, so `scheduled = true` changes nothing. `MONITORING_SCHEDULER_ENABLED=false` stops health crawls, digests, grant scans and the notification retry sweep, all at once.
  - `monitoring-disabled.integration.test.ts` stays green, with one exception (D-C61 (a)): `POST /monitoring/unsubscribe` works while monitoring is off.
  - Only the POST changes state, and it answers 200 for any well-formed token. The GET on the same path only redirects (303) to the web page and changes nothing.
  - The PR body records this departure from the brief's literal "monitoring routes 404" test.
- **Env.** Every variable stays optional and is read only in `monitoring/config.ts`.
  - 678-0 adds `frontendOrigin` to `MonitoringEnv`, read from the existing `FRONTEND_ORIGIN` (S1).
  - The only new variable is D-C62's dev-only one (6d). It goes into `.env.example` and the PR body.
  - Nothing else is touched: no workflow, no compose file, no proxy configuration, no deploy script.
- **Money.** Every paid call goes through rate limiter → `withSpendGuard` → `DbSpendLedger`, with no bare provider:
  - FAQ drafts (7b): scope `generation`. Schema and llms.txt drafts are built deterministically and make no model call (P5);
  - grant scans (8a): scope `grant-scans`. The request clamp wraps the spend guard from outside: `GrantScanCapsProvider(withSpendGuard(inner))` (D-C66, M-B1).
  - Health probes, email and Telegram cost no provider money and are bounded by counts (§4).
  - The worst billing month stays Monitor $6.67 (27.6%), Pro $18.58 (28.2%), Agency $49.90 (24.0%), extra site $1.37 (11.0%) (§4).
- **Gemini never searches.** No package here sends a Gemini request with `webSearch`:
  - drafts run on `MONITORING_DRAFT_MODEL` (OpenAI, no tools);
  - grant scans use the scan pipeline's default providers (Claude + ChatGPT, per the grant consent rule A10), and package 0's no-search rule for Gemini stays.
  - 8a adds a test that a grant-scan request to `google` never carries `webSearch`.
- **Secrets only in env.** The Telegram bot token never appears in a log line, an error message, a URL that is logged, or a test snapshot. Pattern: `support/support-channel.ts:64-66`.
- **Every route:**
  - `requireAuth` unless it is the Telegram webhook or `/monitoring/unsubscribe` (POST, and the redirect-only GET);
  - ownership through `findOwnSite` / account id, with 404 (never 403) for a foreign id;
  - zod on every body, query and param;
  - limits through the shared `RequestRateLimiter` that `router.ts` passes in.
- **No wall clock.** Every module in `health/`, `alerts/`, `telegram/`, `actions/`, `drafts/`, `monthly/` and `reports/` takes `now: () => Date`. 678-0 adds these directories to `scheduler/no-wall-clock.test.ts`.
- **No real data in QA.** Use the local harness only:
  - `monitoring-qa-seed.ts` (refuses a non-local `DATABASE_URL`), `monitoring-qa-clock.ts`;
  - `MONITORING_PROVIDERS=fake`, the fixture site through `MONITORING_QA_ORIGIN_MAP`;
  - `FLUXRADAR_ENABLE_MOCK_EMAIL=true`, the fake Telegram server (D-C62).
  - No real domain is crawled, no real address is mailed, no real chat is messaged.
- **Legal stays DRAFT.** Nothing here edits `apps/web/src/legal/*`. Privacy-relevant facts (Telegram chat id and username, unsubscribe tokens, public-page health crawls, drafts kept 12 months) are handed to package 9 in §3 H. The copy that must stay true in every surface is §3 I.
- **Not changed by any work package of 6, 7 or 8:**
  - `apps/api/prisma/schema.prisma` and `apps/api/prisma/migrations/` (unless §2's exception is triggered);
  - every `package.json`, `pnpm-lock.yaml`;
  - `packages/contracts/src/index.ts` (all contract files are already exported);
  - `apps/api/config/monitoring/tiers.json`, `ai-prices.json`, `local-directories.json`;
  - `queue/job-store.ts`, `queue/worker-loop.ts`, `costs/budget.ts`, `scheduler/scheduler.ts`, `scheduler/weekly-work.ts`, `scheduler/monthly-work.ts`;
  - `apps/api/src/test-utils/monitoring-seed.ts`;
  - everything under `runs/`, `metrics/`, `questions/`, `subscriptions/`.
  - `monitoring/config.ts` and `config.test.ts` change only in 678-0 (`frontendOrigin`) and then in 6d (D-C62's base URL). `.env.example` changes only in 6d.
- **Cut order** (bottom-up, never the core):
  1. FAQ drafts, the model part of 7b (P5). The deterministic schema and llms.txt drafts stay unless 7b as a whole is blocked;
  2. niche templates (package 4, already shipped; stays);
  3. the Telegram bot (6d);
  4. the Agency-branded PDF (the last commit of 8b).
  - Core, never cut: health, email alerts, digest, unsubscribe, actions list (6a, 6b, 6c, 7a, 7c), grant scans and the plain PDF (8a, 8b, 8c).
  - A cut adds no flag unless the code is already merged. The scheduler only creates kinds whose handler says `scheduled = true`, and a UI hides what the API reports as unavailable (`draftsAvailable`, `telegram.configured`). Each cut goes into the PR's "Not finished".
- **Design.** Every UI work package passes the design check: PNGs at 360 / 768 / 1440, en + uk, long brand names, long Ukrainian questions and action titles, empty states. Verdicts SYSTEM / INTERACTION / ACCESSIBILITY / SLOP / VISUAL, evidence in `docs/monitoring/evidence/<pkg>/design`. Existing components and tokens only.

## 1. Work packages

| Id | Goal | Kind | Depends on | Cut? |
|---|---|---|---|---|
| 678-0 | Scaffold: every shared file changed once, interfaces pinned as stubs, placeholders mounted, monitoring wiring moved out of `index.ts`, `frontendOrigin`, status-chip fix | API + web, no logic (two pinned reads only) | working branch at 6eb5fabe (CI green) | no |
| 6a | Weekly health check, findings (incl. `checker-blocked`), diff, alert episodes with the notify flag and the atomic daily cap, directory site links (D-C45), fixture-site variants | API | 678-0 | no |
| 6b | Email alerts (one email per site per health run), delivery + retry sweep, digest, settings, RFC 8058 unsubscribe, mailer headers | API | 678-0 (6a not needed: tests seed `Alert` rows) | no |
| 6c | Notification settings, public unsubscribe page, alerts panel, "linked from your site" wording | web | 6b first commit | no |
| 6d | Telegram bot: link codes, webhook, sender, link panel, fake Telegram server | API + web | 6b merged | yes (3) |
| 7a | Action list: derive, refresh with status history, done/dismiss, impact, `top-actions` for digest and PDF | API | 678-0 | no |
| 7b | Drafts: schema and llms.txt built deterministically (free); FAQ through the ledger, ≤ 10 FAQ drafts per site per service month | API | 7a first commit | FAQ part (1) |
| 7c | Actions panel and draft dialog | web | 7a first commit | no (the draft dialog hides when drafts are off) |
| 8a | Grant scans on: handler, `createGrantScan`, spend wiring, 1-search clamp outside the guard, request limit, retry denial below one request's bound, void terminalisation, white-label gate, QA scan drain | API | 678-0 | no |
| 8b | Monthly report data + PDF (plain), grant-scan list for every tier, then Agency branding as its last commit | API | 678-0 (8a not needed: tests seed grant scans) | branding only (4) |
| 8c | Reports screen, Agency site-limit link, `e2e/monitoring-agency.spec.ts` | web + e2e | 8b first commit | no |

**Start order (at most 3 developers at once):**
1. **678-0 alone.** Small and wide, no logic. Verify + review + chip spot check, then merge. Nothing else starts before it.
2. **Wave 2: 6b, 7a, 8a together.** 6b heads the longest chain (6b → 6c, 6b → 6d). Each one's first commit is its contract or pinned file, where it has one:
   - 6b: the notifications contract and samples;
   - 7a: the actions contract, samples and `draftKindsFor`;
   - 8a: none.
3. **6a takes the next free slot.** Then, as slots free up, in this priority order: **8b → 7c → 6c → 8c → 7b → 6d**.
   - A work package starts only if its "depends on" is met: 6c waits for 6b's first commit, 8c for 8b's first commit, and 6d for 6b merged.
   - Drafts (7b) and Telegram (6d) are last on purpose, because they come first in the cut order.
4. **Live QA of package 7** runs after 6a and 8a are merged. It uses their real health findings and grant scans, so 7a needs no seed script of its own.
5. **678 integration** (§6.3) after every merge: one fix step for the cross-package items listed in §6.3, then verify, review and live QA of the cross-package flows.

**Ownership rule.** Each path below has exactly one owner at a time. 678-0 touches every shared file once. After it merges, each shared file passes to the single owner named here, and only that owner edits it in this wave:

| Shared file | 678-0 does | Owner afterwards |
|---|---|---|
| `apps/api/src/monitoring/router.ts` | mounts all areas with one `MonitoringAreaDeps` | nobody (frozen) |
| `apps/api/src/index.ts` | replaces its monitoring wiring with calls to `monitoring/server-wiring.ts` in `createApp` and `startServer`; no net growth | nobody (frozen) |
| `apps/api/src/monitoring/server-wiring.ts` (new) | public router mount, `grantScanWorkerDeps` spread into both `WorkerDeps` | nobody (frozen) |
| `apps/api/src/monitoring/config.ts`, `config.test.ts` | `frontendOrigin` from `FRONTEND_ORIGIN` (S1) | 6d (D-C62 base URL) |
| `.env.example` | — | 6d |
| `queue/handler-types.ts`, `scheduler/timers.ts` | optional context fields, sweeps | nobody (frozen) |
| `scheduler/no-wall-clock.test.ts` | guards new dirs | nobody (frozen) |
| `apps/api/scripts/monitoring-qa-clock.ts` | `--dump-mail`, sweeps per step | 8a (scan drain) |
| `packages/contracts/src/monitoring-results.ts` | presence widening | nobody (frozen) |
| `packages/contracts/src/monitoring-alerts.ts` | — | 6b |
| `packages/contracts/src/monitoring-actions.ts` | — | 7a |
| `packages/contracts/src/monitoring-reports.ts` | — | 8b |
| `apps/api/src/email/mailer.ts` | — | 6b |
| `apps/api/src/monitoring/ai-factory.ts` | — | 8a |
| `apps/api/src/monitoring/grants/grant-access.ts` | — | 8a (M-B2) |
| `apps/api/src/monitoring/drafts/availability.ts` (new) | stub `draftAvailability` (S3) | 7b |
| `apps/api/src/monitoring/dashboard/service.ts` | — | 6a (one call, ≤ 15 lines) |
| `apps/web/src/monitoring/MonitoringRoutes.tsx` (+ test) | views `notifications`, `reports` | nobody (frozen) |
| `apps/web/src/monitoring/SiteDashboard.tsx` | mounts AlertsPanel, ActionsPanel, an always-shown reports link | nobody (frozen; the 678 integration step changes the `zeroNextStep` link target, §6.3) |
| `apps/web/src/monitoring/SiteDashboard.test.tsx` | the reports link, always shown | 6c (the not-found sample assertions) |
| `e2e/monitoring-journey.spec.ts` | the reports link, only if an assertion depends on it | 6c |
| `apps/web/src/styles/monitoring-dashboard.css` | status-chip fix | 7c (status-chip recheck in its design step) |
| `apps/web/src/monitoring/dashboard-copy.ts`, `dashboard-copy-translations.ts` | reports-link label | 6c |
| `apps/web/src/monitoring/LocalDirectoriesPanel.tsx` | compiles with the widened type | 6c |
| `apps/web/src/monitoring/dashboard-api.ts` | mirrors the widened type | nobody (frozen) |
| `apps/web/src/monitoring/MonitoredSitesScreen.tsx`, `sites-copy.ts` | "Notifications" link | 8c |
| `apps/web/src/app-routes.ts` (incl. the `Screen` union), `App.tsx`, `deploy/nginx.conf`, `nginx-spa-routes.test.ts` | — | 6c (public `/unsubscribe`) |
| `apps/web/src/workspace-paths.ts` | — | 6c, only if `/unsubscribe` needs it |
| `apps/api/src/monitoring/monitoring-disabled.integration.test.ts` | the D-C61 exception | nobody (frozen) |

The 678 integration step (§6.3) is the only step allowed to edit a frozen file. It does so only for the items listed there.

### 678-0 — Scaffold (S, alone)

Owned paths:
1. `apps/api/src/monitoring/area-deps.ts` (new). `MonitoringAreaDeps { prisma; now; plan; graceDays; frontendOrigin; requestRateLimiter?; logger?; mailer?; providerLimiter? }`.
2. `apps/api/src/monitoring/router.ts`. Passes `MonitoringAreaDeps` to alerts, telegram, actions, drafts and reports, and mounts the new `monitoringDraftsRouter`.
3. `apps/api/src/monitoring/alerts/routes.ts`: stub, signature only (`MonitoringAreaDeps`).
4. `apps/api/src/monitoring/telegram/routes.ts`: stub, signature only.
5. `apps/api/src/monitoring/actions/routes.ts`: stub, signature only.
6. `apps/api/src/monitoring/drafts/routes.ts`: new stub, empty router.
7. `apps/api/src/monitoring/reports/routes.ts`: stub, signature only.
8. `apps/api/src/monitoring/alerts/public-routes.ts`: new stub, empty router. Its signature is pinned: `monitoringPublicRouter({ prisma, now, requestRateLimiter, logger })`. `server-wiring.ts` mounts it whenever the Prisma client exists, outside `if (monitoring.enabled)` (D-C61 (a)).
9. `apps/api/src/monitoring/alerts/delivery.ts`: new stub (Interface E). `createAlertNotifier()` returns a no-op notifier, `runNotificationSweeps()` returns `{ email: 0, telegram: 0 }`.
10. `apps/api/src/monitoring/telegram/sender.ts`: new stub. `createTelegramSender(env.telegram, { prisma, now, logger })` returns `null`, meaning not configured.
11. `apps/api/src/monitoring/health/finding-kinds.ts`: new, pinned (Interface A). It includes `checker-blocked` (P6) and the severity per kind.
12. `apps/api/src/monitoring/health/summary.ts`: new, pinned (Interface A). It implements three plain reads over seeded rows, which are the only logic in 678-0:
    - `latestHealthRun(db, siteId, { asOf, readable? })`;
    - `openHealthFindings(db, siteId, asOf)`;
    - the pure rule `subjectRechecked(detail, summary)` that both use (P2).
    - 6a's `diff.ts` uses the same rule to resolve episodes.
13. `apps/api/src/monitoring/health/health-options.ts`: new. `HealthCrawlOptions` and `healthCrawlOptions(env)`, which parses `MONITORING_QA_ORIGIN_MAP` (`domain=origin,…`; loopback origins only; null in production). 8a reuses this parser for grant scans.
14. `apps/api/src/monitoring/health/health-options.test.ts`.
15. `apps/api/src/monitoring/actions/top-actions.ts`: new stub (Interface C). It returns `[]` and empty lists. `actionTitle` returns the kind, and `actionDescription` returns `''`.
16. `apps/api/src/monitoring/monthly/grant-scan-wiring.ts`: new stub (Interface D). `grantScanWorkerDeps()` returns `{}`, the fail-closed default as today.
17. `apps/api/src/monitoring/drafts/availability.ts`: new stub (S3). `draftAvailability(deps, siteId)` returns `{ available: false, leftThisMonth: 0, nextSlotDate: null }`. 7a calls it, and 7b fills it.
18. `apps/api/src/monitoring/server-wiring.ts`: new, the named helper that keeps `index.ts` from growing (S2). It exports:
    - `mountMonitoringPublicRoutes(app, { prisma, now, requestRateLimiter, logger })`;
    - `withGrantScanWorkerDeps(base: WorkerDeps, options): WorkerDeps`. It spreads `grantScanWorkerDeps({ plan, prisma, now, logger, providerLimiter })` into the base. `wrapCreateAiProvider` wraps the base factory, and an explicit `options.createAiProvider` or `options.crawl` from `createApp` still wins.
19. `apps/api/src/monitoring/area-scaffold.test.ts` covers:
    - the stubs' defaults, incl. `draftAvailability`;
    - a summary and finding-detail round trip;
    - `latestHealthRun` with `asOf` and `readable`;
    - `openHealthFindings` over seeded runs (a page not re-fetched stays open; an `unreachable` run closes only unavailability);
    - the origin-map parser refusing non-loopback origins;
    - `withGrantScanWorkerDeps` keeping an explicit `createAiProvider` and `crawl`.
20. `apps/api/src/monitoring/config.ts`: `MonitoringEnv.frontendOrigin`, read from the existing `FRONTEND_ORIGIN` (S1). No new variable.
21. `apps/api/src/monitoring/config.test.ts`: `frontendOrigin` read, trimmed, and an absent value handled as `auth/routes.ts` does.
22. `apps/api/src/monitoring/queue/handler-types.ts`: `JobContext` gains **optional** `mailer?: Mailer`, `notifier?: AlertNotifier`, `health?: HealthCrawlOptions`, `frontendOrigin?: string`. Optional, so no package-5 test builder changes. Absent means `NotConfiguredMailer`, a no-op notifier and default crawl options.
23. `apps/api/src/monitoring/scheduler/timers.ts`: puts `mailer`, `createAlertNotifier(...)`, `healthCrawlOptions(env)` and `env.frontendOrigin` into the context.
    - It builds **one** `createTelegramSender(env.telegram, { prisma, now, logger })` and passes the same instance to both `createAlertNotifier` and `runNotificationSweeps` (S1).
    - `MonitoringRuntime` gains `sweeps: { run(): Promise<void> }`, which calls `runNotificationSweeps`. The tick runs it after `worker.kick()`, single-flight.
24. `apps/api/src/monitoring/scheduler/no-wall-clock.test.ts`: adds `health/`, `alerts/`, `telegram/`, `actions/`, `drafts/`, `monthly/`, `reports/`.
25. `apps/api/src/index.ts`: its monitoring wiring moves into `server-wiring.ts`, and the line count does not grow (≤ 893; the diff check counts it).
    - `createApp` (~:246) calls `mountMonitoringPublicRoutes` after `express.json` and before `notFoundHandler`, outside `if (monitoring.enabled)`.
    - Both `WorkerDeps` (`createApp` ~:246 and `startServer` ~:612) are built through `withGrantScanWorkerDeps` (S2).
26. `apps/api/src/monitoring/monitoring-disabled.integration.test.ts` (D-C61 (a)). The unsubscribe POST is the one path that answers while disabled. It answers 200 and changes nothing for an unknown token, and a GET on it changes nothing.
27. `apps/api/scripts/monitoring-qa-clock.ts`:
    - `--dump-mail <dir>` writes every `MockMailer` message (subject, headers, text, html) as files;
    - each step runs `runtime.sweeps.run()`.
28. `packages/contracts/src/monitoring-results.ts`: `LocalDirectoryView.presence` gains `'linked-from-site'`, and the view gains optional `siteLinkUrl: string | null`. Samples still parse.
29. `apps/web/src/monitoring/dashboard-api.ts`: mirrors 28.
30. `apps/web/src/monitoring/LocalDirectoriesPanel.tsx`: compiles with the new value and treats it as found. The wording comes in 6c.
31. `apps/web/src/monitoring/MonitoringRoutes.tsx`: views `{ kind: 'notifications' }` (`/monitoring/notifications`) and `{ kind: 'reports'; siteId }` (`/monitoring/sites/:id/reports`), mounting the existing placeholders.
32. `apps/web/src/monitoring/MonitoringRoutes.test.tsx`: the new `monitoringViewFor` cases, incl. trailing slash and encoded ids.
33. `apps/web/src/monitoring/SiteDashboard.tsx`:
    - `<AlertsPanel>` above `Notices`, `<ActionsPanel>` after the headline pair, both still rendering `null`;
    - a "Monthly reports" `MonitoringLink`, **shown always** except for a missing site (S7). `ReportsScreen` explains what each tier gets.
    - The file stays under 600 lines.
34. `apps/web/src/monitoring/SiteDashboard.test.tsx`: the reports link renders for every tier. 6c owns this file afterwards.
35. `e2e/monitoring-journey.spec.ts`: changed only if an assertion depends on the dashboard's links. 6c owns this file afterwards.
36. `apps/web/src/monitoring/dashboard-copy.ts` and `dashboard-copy-translations.ts`: the reports-link label (en/uk/ru).
37. `apps/web/src/styles/monitoring-dashboard.css`: the carried MEDIUM. In the Recent checks card, `.status-chip { white-space: normal; max-width: 100%; overflow-wrap: anywhere; }`, scoped to the card. 7c owns this file afterwards.
38. `apps/web/src/monitoring/MonitoredSitesScreen.tsx`: a "Notifications" `MonitoringLink` next to the subscription link.
39. `apps/web/src/monitoring/sites-copy.ts`: its label.
40. `apps/web/src/monitoring/TelegramLinkPanel.tsx`: new placeholder rendering `null`, owned by 6d.

Checks:
- **Verify.** Scoped tests: area-scaffold, health-options, config, no-wall-clock, monitoring-disabled, MonitoringRoutes, SiteDashboard, MonitoredSitesScreen, contract-samples.
  - Nothing renders differently except the chip, the two links and the new views showing placeholders.
  - `wc -l apps/api/src/index.ts` is ≤ 893.
- **Review (Sonnet).** Stubs are fail-closed or no-op, nothing reachable spends or sends, and the public router is empty. The only logic is the two pinned reads and `subjectRechecked`.
- **Design spot check.** The status chip in Recent checks at 360 px en/uk/ru, against `evidence/p5/design-findings.md`.

### 6a — Health check and alert episodes (API)

Owned paths:
1. `apps/api/src/monitoring/health/health-job.ts`: replaces the stub; `scheduled = true`.
2. `apps/api/src/monitoring/health/checks.ts`: probes are injected (`HealthProbes`: crawl, TLS, fetch of `/llms.txt`, home timing).
3. `apps/api/src/monitoring/health/key-pages.ts`: home plus ≤ 10 key pages. They come from same-site home links and the sitemap, ranked by depth and by matching the profile's services. No query strings. The set stays stable week to week (rule below).
4. `apps/api/src/monitoring/health/diff.ts`: pure. It takes this run's findings and summary and the previous runs' findings and summaries. It returns open / keep / resolve / returned, plus the TTFB median. Resolution uses `subjectRechecked` from `summary.ts` (P2).
5. `apps/api/src/monitoring/health/directory-links.ts`: outbound hrefs of the read pages → catalog directory keys (D-C45). Only parsing; nothing is fetched.
6. `apps/api/src/monitoring/health/finding-kinds.ts`: owned after 678-0. Additive only, and a kind is added only by plan amendment.
7. `apps/api/src/monitoring/health/summary.ts`: owned after 678-0. Additive optional fields only. The pinned reads and `subjectRechecked` keep their signatures.
8. `apps/api/src/monitoring/health/test-support.ts`
9. `apps/api/src/monitoring/health/checks.test.ts`
10. `apps/api/src/monitoring/health/key-pages.test.ts`
11. `apps/api/src/monitoring/health/diff.test.ts`
12. `apps/api/src/monitoring/health/directory-links.test.ts`
13. `apps/api/src/monitoring/health/health-job.db.test.ts`
14. `apps/api/src/monitoring/alerts/alerts.ts`: episode store (Interface E). It covers open, keep and resolve, the dedup-key rule, the "seen before" lookup, the `notify` flag and the atomic per-account daily cap.
15. `apps/api/src/monitoring/alerts/alerts.db.test.ts`
16. `apps/api/src/monitoring/sources/directory-presence.ts`: new. It merges `directoryLinks` from `latestHealthRun(db, siteId, { asOf: <the dashboard's now>, readable: true })` into `LocalDirectoryView` (`linked-from-site`, `siteLinkUrl`). It takes the dashboard's `now` and never reads the wall clock (S5).
17. `apps/api/src/monitoring/sources/directory-presence.test.ts`
18. `apps/api/src/monitoring/dashboard/service.ts`: one call to `directory-presence` after `buildLocalDirectories`, passing the service's `now`; ≤ 15 lines changed.
19. `apps/api/src/monitoring/dashboard/directory-presence.db.test.ts`
20. `apps/api/src/monitoring/dashboard/fixtures/site-dashboard.sample.json`: one **new** `linked-from-site` entry. Existing entries are never converted.
21. `apps/api/scripts/monitoring-fixture-site.ts`:
    - variants switched by `POST /__variant` on loopback (`ok`, `robots-block`, `no-markup`, `slow`, `down`, `blocked-403`, `no-llms`);
    - a link from the home page to a directory profile (e.g. `https://doc.ua/clinic/fixture-dental`).

Rules:
- **Handler.**
  - Re-check entitlement with `queue/entitlement.ts` (an active site, access `active` or `grace`).
  - Create `HealthRun` with `createMany … skipDuplicates` on `(monitoredSiteId, periodKey)`; a second worker finds it and returns `done`.
  - Run the probes. Then, in one transaction:
    - write findings and `summaryJson`;
    - open, keep and resolve alert episodes;
    - for each new episode, claim a daily-cap marker and write `AlertPayload.notify`.
  - `notifier.notifyNewAlerts(healthRunId)` is called **after** that transaction commits. 6b's sweep is the backstop when the process dies in between.
- **Probes.**
  - The crawl is `crawl({ maxPages: 11, seedUrls })` with `probeMedia: false` and JS rendering off. It uses the shared `HostLimiter`, the scan egress proxy (`integrations/crawl-egress-config.ts`, default location) and `signal`.
  - Egress is counted: the run's bytes go through `recordEgressUsage` (`integrations/crawl-egress-usage.ts`) for the location used. `health-job.db.test.ts` asserts the row grows.
  - A per-run request counter allows **≤ 25 requests** per health run (pages, robots.txt, sitemap, `/llms.txt`, TLS, timing samples, the unavailability re-try). The run stops reading at the limit and records `partial`.
  - Page rules are the page-level subset of `FREE_CHECK_RULE_IDS`, run as in `orchestrator/free-check.ts:14`.
  - Robots via `assessAiCrawlerReadiness`.
  - TLS via `inspectTlsCertificate` (safe-fetch DNS guard, same proxy, 10 s timeout).
  - `/llms.txt` via `safeFetch`: HEAD, falling back to GET of ≤ 64 KiB, with no redirect to another site.
  - Home TTFB is the median of 3 samples in the same run.
  - With `HealthCrawlOptions.originOverride` (QA only), crawls go to the loopback origin with `dangerouslyAllowLoopback`, and TLS reports `unverified` ("local fixture").
- **Findings (Interface A; severity per kind is pinned there).**
  - `site-unavailable` (critical): only network failures (timeout, DNS, connect, TLS) and 5xx, on two attempts 30 s apart.
  - `checker-blocked` (warning, P6): the home answers 403, 429 or 451, or a bot challenge page. Wording: "Our weekly check was blocked (HTTP 403). Visitors may be fine, but assistant crawlers may be blocked too." It is never reported as unavailable.
  - `robots-blocks-ai` (critical): any search or user-fetch agent blocked. Training-only blocks are recorded in the summary and raise no alert.
  - `certificate-invalid` (critical): when `authorized` is false. `certificate-expiring` (warning): `daysLeft < 14`.
  - `ttfb-regressed` (warning): home TTFB more than 50% above the median of the previous ≤ 4 finished runs, needing ≥ 3 of them, and above 800 ms in absolute terms. Wording: "home page response time, measured weekly from <egress location>".
  - `structured-data-missing` (warning): a page that had JSON-LD types in the previous finished run, fetched OK (200 + HTML) in both runs, has none now.
  - `page-rule` (warning): per rule and URL.
  - `llms-txt-missing` (info): feeds actions only.
- **Resolution (P2).** A finding is resolved only when the same subject was re-checked and passed. The rule is `subjectRechecked`:
  - a page finding needs its URL fetched with 200 + HTML in a finished run;
  - `structured-data-missing` needs the page fetched OK in both runs;
  - a site-level finding needs its probe to have run (robots read, TLS checked, home answered).
  - A finding whose subject was not re-checked stays open. Health episodes resolve on the same rule.
- **Key-page stability (P2).** The key-page set changes only when a page fails or the sitemap changes. The change and its reason are recorded in the summary (`keyPagesChanged`). Week-to-week ranking noise never swaps pages.
- **Episodes.**
  - A finding of an alerting kind (D-C60) opens an `Alert` with `dedupKey = health:<siteId>:<fingerprint>:<openedPeriodKey>` unless an unresolved one with the same fingerprint exists.
  - `Alert` has no fingerprint column, so the fingerprint is stored in `AlertPayload.fingerprint`, together with `healthRunId`.
  - When a finished run re-checked the subject and no longer has the fingerprint, the alert gets `resolvedAt`.
  - **"Seen before"** is pinned as: an earlier `Alert` row of the same site whose `payload.fingerprint` equals and whose `resolvedAt` is set. Then the new episode is opened with `payload.returned = true`. That is the brief's "an already-fixed problem came back".
  - A run that is `unreachable` resolves nothing except `site-unavailable` (it cannot tell).
- **Daily cap.** At most 10 notified alerts per account per UTC day. The cap is claimed atomically in the episode transaction with `MonitoringJob` marker rows `alert-notify:<accountId>:<utcDay>:<n>`, n = 1…10 (`createMany … skipDuplicates`, first free n). The markers use the marker pattern (`status = 'done'`, `finishedAt = null`, `accountId` set), as `grant-slot` does, so the worker never claims them. A new episode that wins a marker gets `notify = true`, and one that does not gets `notify = false`. Above the cap, the `Alert` rows are still written and the digest lists them. This bounds email and Telegram volume.
- **Directory links (D-C45).** A link counts when its registrable domain is a catalog directory domain for the site's market (`catalogFor`). `presence` becomes `linked-from-site` only when it is not already `found-in-answers` (answers win), and `siteLinkUrl` is set either way.
- **Bounds.** ≤ 25 requests per site per health run, one run per site per ISO week. Every request goes through the egress accounting. Per-host limits as for scans.
- **Costs note.** COSTS §10 gains a line for health and grant-scan egress. The 678 integration step writes it (§6.3), because no work package owns `COSTS.md`.
- **Pages leaving the key-page set (678-0 review N4).** A `page-rule` or `structured-data-missing` subject whose page left the key-page set (the run lists it in `retiredPages`; a key page answering 404/410 is dropped from the set, so it is retired this way) is closed as `retired` (not "resolved", no "fixed" wording, no reopen), so it never stays open forever. The direct 404/410 test is kept only for a summary without `retiredPages`. 7a retires the matching action silently while the latest readable summary's `keyPages` leaves the page out (D-C74, `pageOutsideKeySet`); the 20-run change window covers only a summary without `keyPages` and a page back in the set that is not read yet.
- **Loopback only behind the QA map (678-0 review N7).** `HealthCrawlOptions.dangerouslyAllowLoopback` is applied only to requests whose `originOverride` returned non-null.
- **Resolution rules fixed in 678-0:** `structured-data-missing` is re-checked only when the page was fetched OK and has markup again; `ttfb-regressed` recovers only when home TTFB ≤ 700 ms or ≤ 1.3 × the median stored when the episode OPENED (hysteresis against the > 800 ms and > 1.5 × open rule). `openHealthFindings` and 6a's `diff.ts` both resolve against the episode's opening detail (the Alert payload stored at open), never the latest occurrence.
- **Pinned for 6b's readers (6b review, 2026-12-24):** `openOrKeepAlert` writes `Alert.createdAt = input.now` (never the database default) and stamps `HealthRun.startedAt` from the same injected clock before episodes are written; the Alert payload is written with compact `JSON.stringify(payload)` (6b's sweep pre-filters on `"notify":true`).
- **From the 678-0 re-review:** `diff.ts` reuses the opening-detail logic of `openHealthFindings` (export a shared helper rather than a second copy); the opening (> 800 ms, > 1.5×) and recovery (≤ 700 ms, ≤ 1.3×) TTFB constants live side by side in one module; add a DB test for close → reopen with a new median (judged against the new opening median).
- **Linked-only directories (678-0 deviation from item 30).** `LocalDirectoriesPanel` shows a `linked-from-site` row as "Not found in answers", because answers win and the row was not seen in answers; 6c adds its own wording for "linked from your site" and must not relabel it as found.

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
    - Email outbox on `EmailNotification`:
      - kinds `monitoring-alert` and `monitoring-digest`;
      - `eventKey` is `monitoring-alert:<healthRunId>` (one email per site per health run, listing every new alert of that run with `notify = true`) or `monitoring-digest:<accountId>:<isoWeek>`;
      - rows are created with `status: 'pending'` **explicitly**, because the column defaults to `'sent'` (test);
      - the claim query filters `kind IN ('monitoring-alert', 'monitoring-digest')` and claims by status + `nextAttemptAt` with a `leaseUntil` of 2 min;
      - ≤ 5 attempts with backoff 15 min × 2ⁿ.
    - Telegram enqueue on `TelegramNotification` through the one `TelegramSender` passed in.
13. `apps/api/src/monitoring/alerts/delivery.db.test.ts`
14. `apps/api/src/monitoring/alerts/digest-job.ts`: replaces the stub; `scheduled = true`.
15. `apps/api/src/monitoring/alerts/digest-content.ts`: pure.
16. `apps/api/src/monitoring/alerts/digest-content.test.ts`
17. `apps/api/src/monitoring/alerts/digest.db.test.ts`
18. `apps/api/src/monitoring/alerts/settings.ts`: the settings row is created lazily with a 256-bit `unsubscribeToken` and the account's language.
19. `apps/api/src/monitoring/alerts/notification-links.ts`: app URLs from `frontendOrigin` (`MonitoringEnv.frontendOrigin`, added by 678-0). It builds:
    - the API URL for `List-Unsubscribe`: `<frontendOrigin>/api/monitoring/unsubscribe?token=<token>&kind=<kind>`. The production proxy strips `/api`;
    - the web page `<frontendOrigin>/unsubscribe?token=<token>&kind=<kind>`;
    - the settings page `<frontendOrigin>/monitoring/notifications`.
20. `apps/api/src/monitoring/alerts/routes.ts`: replaces the stub. `GET /monitoring/alerts`, `GET /monitoring/notifications`, `PUT /monitoring/notifications`.
21. `apps/api/src/monitoring/alerts/public-routes.ts`: replaces the stub, keeping 678-0's signature `monitoringPublicRouter({ prisma, now, requestRateLimiter, logger })`. It serves `POST /monitoring/unsubscribe` and `GET /monitoring/unsubscribe` (redirect only).
22. `apps/api/src/monitoring/alerts/unsubscribe.test.ts`
23. `apps/api/src/monitoring/alerts/alerts-ownership.db.test.ts`

Rules:
- **Alert email.**
  - In the account's `notificationLanguage`; only if `emailAlertsEnabled`.
  - One email per site per health run. It lists every new alert of the run with `notify = true`.
  - Content per alert:
    - the alert kind as text;
    - the metric (days left, TTFB vs median, agents blocked, HTTP status for `checker-blocked`);
    - "came back" when `returned`.
  - Content per email: the domain, the date in `MonitoringSettings.timezone`, a link to `/monitoring/sites/<id>`, a visible unsubscribe link (the web page), and a link to notification settings.
  - No answer text, no entity names, no cited URLs (D-C63).
  - Headers: `List-Unsubscribe: <…/api/monitoring/unsubscribe?token=<token>&kind=alerts>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
- **Fast path and sweep.**
  - `notifyNewAlerts(healthRunId)` creates the run's email row and Telegram row, then attempts one send each.
  - The sweep is the backstop. It queues mail for alerts that match all of the following, grouped by `payload.healthRunId`:
    - `notify = true`;
    - created in the last 24 h;
    - unresolved;
    - no `monitoring-alert:<healthRunId>` row exists for the run that opened them.
  - It uses `createMany … skipDuplicates`, so concurrent sweeps add no second email.
- **Digest (D-C25).**
  - The job for ISO week W runs Monday 12:00 UTC of W+1.
  - It always calls `topActionsForDigest(…, 3)` first, for every account, even with the digest off. That call refreshes the actions (D-C59).
  - It re-checks access at run time: the account must be `active` or `grace`, else `skipped: no-access`.
  - It is sent only when `digestEnabled` and at least one site of the account has a finished weekly run in W, or the account has an open alert. Otherwise the job is `skipped: no-data`.
  - The digest week is stored in `EmailNotification.detail`. Retries re-render with `now` = the end of that week.
  - Content per site, through `createDashboardService` at `now` = the end of week W (read only):
    - headline share and its change vs the previous week's trend point, with engine names, n and the week range;
    - the "up / down / stable / not enough data" wording from `trend.direction`;
    - best 3 questions by rolling-window mention share, ties by priority rank. Question texts are the customer's own;
    - **what changed**: questions that gained or lost a mention (majority-confirmed), as counts plus the customer's own question texts;
    - "N questions with no mention", instead of an arbitrary worst 3;
    - open alerts, incl. those held back by the daily cap;
    - **3 actions** from `topActionsForDigest`. New or changed items come first, and repeats are marked "open since <date>" (P4). The stub returns none, and then the section is left out.
  - Every body has a visible unsubscribe link and a settings link.
  - Metrics and links only (D-C13, D-C63).
  - Once per account per ISO week. The `MonitoringJob` dedup and the `EmailNotification` `eventKey` both enforce it.
- **Settings.**
  - `PUT` takes zod `{ timezone (IANA, `Intl.supportedValuesOf`), notificationLanguage ('en'|'uk'|'ru'), digestEnabled, emailAlertsEnabled, telegramAlertsEnabled }`.
  - `GET` returns the same, plus `telegram: { configured, status }` read from `TelegramLink`. The token is never returned.
- **Unsubscribe (RFC 8058; D-C61 (a)).**
  - `POST /monitoring/unsubscribe?token=&kind=`, `kind ∈ {digest, alerts, all}`. The query keys are `token` and `kind` everywhere: `List-Unsubscribe`, the email body link and the web page `/unsubscribe` (S6).
  - It accepts `application/x-www-form-urlencoded` with body `List-Unsubscribe=One-Click` (urlencoded parser on this route only, 1 KiB limit) **and** JSON `{ token, kind }` from the web page.
  - It answers 200 with no redirect, idempotently, for any well-formed token, known or not, so token existence cannot be probed.
  - It works while `MONITORING_ENABLED` is off: the router is mounted by `server-wiring.ts` after `express.json`, before `notFoundHandler`, outside `if (monitoring.enabled)`.
  - A `GET` on the API never changes state. It answers 303 to the web page `/unsubscribe?token=…&kind=…` with a relative `Location`. Link scanners therefore unsubscribe nobody.
  - The token is compared through the unique index (256-bit random). The production access log already deletes the `token` query key, so no proxy configuration changes.
  - Limits: 30 per IP per 10 min.
- **Retry sweep.** It runs from `runtime.sweeps` on every scheduler tick, and so stops with `MONITORING_SCHEDULER_ENABLED=false`. Retries re-render from the `Alert` rows of the run or from the digest week, so no rendered text is stored. A `not-configured` mailer is recorded as `failed` with that reason and retried; it never reads as sent.
- **Not measured.** Whether Resend's DKIM signature covers `List-Unsubscribe` and `List-Unsubscribe-Post` is not measured locally. It goes to QA-REPORT "Not measured" and to OWNER-QUEUE (the orchestrator adds it).
- **Root-mounted public router (678-0 review N8).** `monitoringPublicRouter` is mounted at the app root, so `express.urlencoded` and the limiter are attached to the unsubscribe route itself, never with `router.use` (that would run for every later route). `unsubscribe.test.ts` asserts POST 200 and GET 303 through `createApp` with `MONITORING_ENABLED` off; the 678 integration step then tightens `monitoring-disabled.integration.test.ts` to exactly 200 and 303.

### 6c — Notifications web

Owned paths:
1. `apps/web/src/monitoring/NotificationSettingsScreen.tsx`: replaces the placeholder and mounts `TelegramLinkPanel`.
2. `apps/web/src/monitoring/NotificationSettingsScreen.test.tsx`: renders `notification-settings.sample.json`.
3. `apps/web/src/monitoring/UnsubscribeScreen.tsx`: replaces the placeholder. A public page that reads `token` and `kind` from the query, has one button that POSTs JSON, then shows the result and a sign-in link to settings.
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
17. `e2e/monitoring-notifications.spec.ts`: on the API stub. Settings toggles save, the Telegram block hides when `configured: false`, and the signed-out `/unsubscribe?token=…&kind=digest` page confirms.
18. `apps/web/src/monitoring/SiteDashboard.test.tsx`: owned after 678-0. The not-found sample assertions follow the "linked from your site" wording.
19. `e2e/monitoring-journey.spec.ts`: owned after 678-0. Its directory assertions follow the same wording.
20. `apps/web/src/workspace-paths.ts`: only if `/unsubscribe` needs it. The `Screen` union lives in `app-routes.ts` (item 13).

Rules:
- The unsubscribe page never needs a session, never shows the account email, and never places anything but `token` and `kind` in the URL.
- The settings time zone is a searchable list of IANA zones. The default is the browser's zone, offered but not saved until the customer saves.
- Errors appear inline with `role="alert"` next to the control (the 2c pattern). Focus returns after save. Targets are ≥ 44 px.

- **Time-zone picker (6b review, 2026-12-24).** The API keeps the zone name the customer chose (case corrected only; `Europe/Kyiv` stays `Europe/Kyiv`). Chrome's `Intl.supportedValuesOf('timeZone')` lists `Europe/Kiev`: the picker shows `Europe/Kyiv` in place of `Europe/Kiev` (and adds the stored value when the list lacks it). If the view is parsed in the browser with `notificationSettingsViewSchema`, a parse failure on an old browser without the zone falls back to showing the raw stored value, never an empty form. The `/unsubscribe` page says "all emails" and points to Telegram settings, and sets `Referrer-Policy: no-referrer`.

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
5. `apps/api/src/monitoring/telegram/messages.ts`: alert text in en/uk/ru, plain text with no `parse_mode`. The domain is the only external string. There are no entity names and no URLs other than the app link (D-C63).
6. `apps/api/src/monitoring/telegram/messages.test.ts`
7. `apps/api/src/monitoring/telegram/sender.ts`: replaces the stub, keeping the signature `createTelegramSender(env.telegram, { prisma, now, logger })`. It enqueues one `TelegramNotification` per site per health run (`telegram-alert:<healthRunId>`, the run's notified alerts only, as the email does) and sends it, sharing 6b's sweep.
8. `apps/api/src/monitoring/telegram/routes.ts`: replaces the stub.
   - `POST /monitoring/telegram/link-code` (auth);
   - `DELETE /monitoring/telegram/link` (auth);
   - `GET /monitoring/telegram/link` (auth);
   - `POST /monitoring/telegram/webhook` (public; secret header).
9. `apps/api/src/monitoring/telegram/webhook.db.test.ts`
10. `apps/api/scripts/fake-telegram-server.ts`: binds `127.0.0.1` only.
    - It records `sendMessage` calls to a JSON file.
    - `--send-start <code>` posts a `/start <code>` update to the local webhook with the secret.
    - `--block <chatId>` makes later sends to that chat answer 403.
11. `apps/api/src/monitoring/config.ts`: owned after 678-0 (D-C62 (a)). It adds `MONITORING_TELEGRAM_API_BASE_URL`: default `https://api.telegram.org`; otherwise loopback `http` only; refused under `NODE_ENV=production`.
12. `apps/api/src/monitoring/config.test.ts`: owned after 678-0. It covers the base URL rules, and a test that the real token is never sent to a non-default base URL in production.
13. `.env.example`: the new variable, commented as dev only.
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
  - One live code per account: a new one replaces the old code.
  - **A new code does not unlink a linked chat.** Issuing it keeps `status = linked` and the current `chatId`, so alerts keep going to the old chat. When the new code is consumed, the account's single `TelegramLink` row moves to the new chat. The old chat then gets nothing more, and the panel says which chat is linked.
  - Single use: a compare-and-set on an unexpired `linkCodeHash` (status `pending` or `linked`) to `linked` with the new `chatId`, clearing the hash.
  - Limits: 5 codes per account per hour.
- **Webhook.**
  - The `X-Telegram-Bot-Api-Secret-Token` header and the configured secret are both hashed (SHA-256) before `timingSafeEqual`, so different lengths never throw or leak timing. A mismatch answers 401.
  - 401 answers are limited per IP (shared limiter, key `telegram-webhook-401:<ip>`, 30 per 10 min). Above that, the route answers 429 without comparing.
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
5. `apps/api/src/monitoring/actions/draft-kinds.ts`: **first commit** (S3). `draftKindsFor(kind, params): readonly ActionDraftKind[]` is pinned here. 7b's routes and the list both use it.
6. `apps/api/src/monitoring/actions/derive.ts`: pure. `ActionSources` → `ActionCandidate[]`, with the ranking and caps (P4).
7. `apps/api/src/monitoring/actions/derive.test.ts`
8. `apps/api/src/monitoring/actions/sources.ts`: loads the inputs. These are `openHealthFindings` and `latestHealthRun` (Interface A), `latestGrantScanIssues` (Interface B), the dashboard's `localDirectories` and their citation counts, and active questions with their rolling-window mention state.
9. `apps/api/src/monitoring/actions/service.ts`: refresh (upsert, auto-resolve, retire, reopen, status history), list, mark done, dismiss, reopen.
10. `apps/api/src/monitoring/actions/history.ts`: pure. It reads and appends `paramsJson.history` and rebuilds an item's status as of a date.
11. `apps/api/src/monitoring/actions/impact.ts`: pure.
12. `apps/api/src/monitoring/actions/impact.test.ts`
13. `apps/api/src/monitoring/actions/routes.ts`: replaces the stub.
14. `apps/api/src/monitoring/actions/top-actions.ts`: replaces the stub (Interface C).
15. `apps/api/src/monitoring/actions/action-copy.ts`: API-side titles and short descriptions in en/uk/ru, for the digest and the PDF. Scan-issue titles come from `packages/rules/src/rule-titles.ts` (`RULE_TITLES` / `ruleTitle`); ru falls back as the scan report does (P3).
16. `apps/api/src/monitoring/actions/action-copy.test.ts`: every kind has en/uk/ru, and the params fill.
17. `apps/api/src/monitoring/actions/service.db.test.ts`
18. `apps/api/src/monitoring/actions/actions-ownership.db.test.ts`
19. `apps/api/src/monitoring/actions/test-support.ts`

Rules:
- **Kinds and sources** (`sourceRef` makes `@@unique([monitoredSiteId, kind, sourceRef])` idempotent):

| kind | source | sourceRef | severity |
|---|---|---|---|
| `fix-health` | open health finding of a non-info kind (`openHealthFindings`, Interface A) | finding fingerprint | from the finding |
| `add-llms-txt` | `llms-txt-missing` | `llms-txt` | info |
| `fix-scan-issue` | top 10 issues of the latest finished, non-void grant scan (Interface B) | issue `fingerprint` | Critical/High → critical, Medium → warning, Low → info |
| `appear-in-directory` | a directory cited in the niche's answers without the brand (evidence: "cited N times in your niche's answers, last 4 weeks"), or a catalog directory with `presence = not-found-in-answers` and no citations (catalog-only) | directory key | warning |
| `page-for-question` | active priority question, gated below | question id | warning |

- **`page-for-question` gate (P4).** An item exists only when all of these hold:
  - a finished readable health run with pages exists;
  - the brand was not mentioned for that question in the rolling window;
  - the question's words match no key-page title/h1 or sitemap path slug. Words are folded, stop words removed, ≥ 2 content words, with prefix/stem matching and transliterated slugs (uk → Latin);
  - at most 5 per site, by question priority.
- **Ranking (P4).** The order of kinds is pinned:
  1. `fix-health` critical (crawler block, unavailable, invalid certificate);
  2. directories cited in the niche's answers without the brand, ranked by citation count;
  3. `page-for-question`;
  4. `fix-scan-issue`;
  5. catalog-only directories, at most 3 per site;
  6. `add-llms-txt`.
  - Within a kind: severity, then evidence count, then age.
- **Scan-issue actions (P3).**
  - Titles come from `RULE_TITLES` (ru falls back as the report does).
  - `params` carry `scanId` (from `GrantScanIssues.scanId`) and the issue fingerprint.
  - Each `fix-scan-issue` links to that issue in the monthly scan report: `/scans/<scanId>/issues`, the issues view of the report path in Interface H, pointing at the issue by fingerprint where that view supports it.
  - Never `evidenceExcerpt` or any engine-written text.
- **Refresh is lazy (D-C59).** `refreshActions(siteId)` runs on a list read, on `topActionsForDigest` and on `actionsForReport` for the current month only. It runs at most once per site per 10 minutes (in-memory per process). It upserts open candidates.
  - **Status history.** Every status change appends `{ status, at, evidenceRunId? }` to `paramsJson.history`. This covers open, done, dismissed, resolved, retired and reopened. No migration (`paramsJson`). `resolvedAt` is the `finishedAt` of the check that proved the fix, never the refresh time.
  - **Resolve (P2).** An open item resolves only when the same subject was re-checked and passed:
    - health kinds: `subjectRechecked` in a finished run;
    - `fix-scan-issue`: the fingerprint is absent from the **full** issue list of a newer finished, non-void grant scan;
    - `add-llms-txt`: `/llms.txt` read as present.
  - **Retire.** An item whose question was disabled or removed is retired silently (status `resolved`, history reason `retired`). It is never shown as fixed.
  - **Answer-dependent kinds** (`appear-in-directory`, `page-for-question`) never auto-reopen once done. They show "not yet seen in answers since <date>" instead.
  - **Reopen.** Other `done` or `resolved` items reopen when their source is back. Status becomes `open`, and the history keeps `doneAt` and the old baseline (P1).
  - **Dismiss** covers the current episode only. A dismissed item stays dismissed while its source stays. Once the source has resolved and then comes back, the item reopens as a new episode.
- **Done (impact, P1).**
  - Marking done stores `baselineJson`: headline share and the linked questions' share over the **4 ISO weeks ending before `doneAt`**, with n and the week range.
  - "After" counts only weeks whose run **started after `doneAt`**. It needs ≥ 2 such weeks and is labelled "N weeks after". Both baseline and after show n and dates, with no causal wording ("Visibility since you marked this done").
  - On reopen, the baseline moves into `paramsJson.history` and is never deleted.
  - `page-for-question` links its question; other kinds link the headline only.
- **Never in an action:**
  - raw answer text;
  - `Issue.evidenceExcerpt` or `recommendation` of GEO or other AI-written modules. Only `ruleId`, `severityRank`, `targetUrl`, `fingerprint`, `module` and `scanId`, with titles from `RULE_TITLES`;
  - competitor names.
- **Routes:**
  - `GET /monitoring/sites/:siteId/actions` returns `ActionsListResponse` (Interface G), incl. `writable` and the result of `draftAvailability(deps, siteId)`. Each item's `draftKinds` comes from `draftKindsFor`, without `faq` when FAQ drafts are unavailable or used up;
  - `POST /monitoring/sites/:siteId/actions/:actionId/{done|dismiss|reopen}`.
  - Ownership: `findOwnSite`, plus the action must belong to that site and account.
  - Reads are allowed in any access state (as D-C46). Writes need access `active` or `grace`, and `writable` says so (no writes for an ended subscription).
  - Limits: reads 600 per account / 1,200 per IP per 10 min; writes 120 per account per 10 min.
- **Panel states.** The API answers an empty `items` list with the same envelope (incl. `writable`), so 7c renders the panel in both the empty and the data state. The headline `zeroNextStep` link targets the panel; the 678 integration step makes that change (§6.3).
- **Interface C** pins both `actionTitle` and `actionDescription`. The digest shows titles only. The PDF shows title and description.

### 7b — Drafts (API; the FAQ part is cut item 1)

Owned paths:
1. `apps/api/src/monitoring/drafts/draft-deps.ts`: provider, ledger and estimator for FAQ drafts, mirroring `generation-deps.ts`.
   - Real mode: `RateLimitedProvider(createMonitoringProvider(...))` with `models.draft`.
   - Fake mode: **never** `createMonitoringProvider`. It uses the provider from `drafts/fake-drafts.ts` directly, routed as `models.draft` so the price table knows it.
   - `ai-factory.ts` is never edited (8a owns it).
   - The HTTP ledger with `lockTimeoutMs = HTTP_LEDGER_LOCK_TIMEOUT_MS`.
2. `apps/api/src/monitoring/drafts/fake-drafts.ts`
3. `apps/api/src/monitoring/drafts/availability.ts`: owned after 678-0. It fills `draftAvailability(deps, siteId)`:
   - `available`: drafts work for this site;
   - `leftThisMonth`: FAQ slots left (deterministic drafts are free and not counted);
   - `nextSlotDate`: the next service month's start when no FAQ slot is left.
4. `apps/api/src/monitoring/drafts/deterministic.ts`: pure. It builds `schema` (JSON-LD) and `llms-txt` drafts from the site profile and the latest health summary, with **no model call** (P5).
5. `apps/api/src/monitoring/drafts/deterministic.test.ts`
6. `apps/api/src/monitoring/drafts/prompts.ts`: FAQ instructions per language (uk/en/ru, pl for `.pl`), in the site's question language.
   - Input is limited to the site profile (brand, niche, city, services), the action's question texts, page URL/title, and the site's own domain.
   - There is no answer text from the engines and no competitor names.
   - Any fact not in the input must be written as `[placeholder]`.
7. `apps/api/src/monitoring/drafts/prompts.test.ts`: every prompt within `maxInputTokens` 3,000 at 1 token per 2 characters.
8. `apps/api/src/monitoring/drafts/validate.ts`: zod per kind (below).
9. `apps/api/src/monitoring/drafts/validate.test.ts`
10. `apps/api/src/monitoring/drafts/draft-slots.ts`: FAQ slots as `MonitoringJob` marker rows `draft-slot:<accountId>:<domain>:<serviceMonth>:<n>` (n = 1…10). The key uses the site's frozen domain (D-C69). The markers use the marker pattern (`status = 'done'`, `finishedAt = null`), as `grant-slot` and `gen-site` do, so retention never frees them.
11. `apps/api/src/monitoring/drafts/draft-slots.db.test.ts`
12. `apps/api/src/monitoring/drafts/generate.ts`: the FAQ path (slot → reserve → call → validate) and the deterministic path.
13. `apps/api/src/monitoring/drafts/generate.test.ts`
14. `apps/api/src/monitoring/drafts/drafts.db.test.ts`
15. `apps/api/src/monitoring/drafts/routes.ts`: replaces the stub.
    - `POST /monitoring/sites/:siteId/actions/:actionId/drafts` with zod `{ kind: 'faq'|'schema'|'llms-txt' }`;
    - `GET /monitoring/sites/:siteId/actions/:actionId/drafts` (latest 5).
16. `apps/api/src/monitoring/drafts/drafts-ownership.db.test.ts`

Rules:
- **Which kind fits which action** is `draftKindsFor` (7a, pinned): `faq` → `page-for-question`; `schema` → `fix-health` (`structured-data-missing`) or `page-for-question`; `llms-txt` → `add-llms-txt`. Anything else answers 409 `DRAFT_KIND_NOT_APPLICABLE`.
- **Deterministic drafts (P5).** `schema` and `llms-txt` are built from the profile and the health summary. They make no model call and use no slot.
  - `sameAs` lists only URLs from the health summary's `directoryLinks`.
  - Never `aggregateRating`, `review`, `telephone`, `address`, `geo`, `openingHours` or `priceRange`, unless the value comes from the input (the profile).
- **FAQ request caps:**
  - `maxInputTokens` 3,000, `maxOutputTokens` 2,000, `maxReasoningUnits` 0 and `reasoningMode: 'disabled'`, no search (`webSearch` false, `maxSearchUnits` 0);
  - JSON response schema;
  - consent, redaction and input caps reuse `questions/generate.ts` and its `sendThroughRoad`, not a copy;
  - consent `AiConsent { scanId: monitoringConsentScanId('draft:<draftSlotKey>') }` from `MonitoringConsent`; OpenAI must be among its providers, else 409 `CONSENT_REQUIRED`.
- **FAQ slots (D-C69 (a)).** Only FAQ drafts count against the paid cap of 10 per site per service month.
  - A slot is claimed before the call, in the order: access check → slot claim → reserve → call.
  - The slot is released **only** when the guard released the reservation before billing (a pre-billing failure, $0, or a spend refusal).
  - It is kept whenever the call may have cost money: maybe-billed failures, validation failures of a billed answer, and successes.
  - No free slot answers 409 `DRAFT_LIMIT` with the next service month's start date.
- **Spend.**
  - Scope `{ kind: 'generation', accountId, subscriptionId, monitoredSiteId }`, so the D-C22 site top-up applies.
  - A spend refusal answers 409 `BUDGET_STOPPED` with an honest message and no slot used (released).
  - `ActionDraft.costMicroUsd` stores the settled actual, and 0 for deterministic drafts.
- **Bound check at build (like D-C55).** `draft-deps` computes the FAQ draft bound for the configured `MONITORING_DRAFT_MODEL`. When `12 × bound` exceeds the tier's `generationBudgetMicroUsd` (70,000), FAQ drafts are off: `faq` leaves every `draftKinds`, a log line is written, and the owner gets one alert per day. Deterministic drafts stay.
- **Validation** (an invalid answer is stored nowhere, and a billed slot stays used):
  - `faq`: `{ items: { q, a }[] }`, 3–8 items, each q ≤ 200 and a ≤ 700 characters.
    - The validator rejects digits, currency amounts, phone numbers, email addresses and URLs that are not in the input. Facts not in the input must appear as `[placeholder]`.
    - Rendered server-side into text HTML plus a `FAQPage` JSON-LD.
  - `schema`: one JSON-LD object.
    - `@context` must be `https://schema.org`;
    - `@type` from an allow-list (`LocalBusiness` and its subtypes in the niche templates, `Organization`, `Service`, `FAQPage`);
    - every URL value on the site's own registrable domain or in `directoryLinks` (`sameAs`);
    - the forbidden properties above are absent unless from input;
    - ≤ 8 KiB.
  - `llms-txt`: markdown with a `# <brand>` heading; every link on the site's own domain; ≤ 8 KiB; no HTML.
- **Display contract.** `contentText` is plain text, and the web shows it in a `<pre>` / `<textarea readonly>` with copy. It is never rendered as HTML (XSS test with a brand name containing `<script>`). Every draft is in the site's question language.
- **Limits.** 20 per account per hour for all kinds, beyond the monthly FAQ slots.

### 7c — Actions panel and draft dialog (web)

Owned paths:
1. `apps/web/src/monitoring/ActionsPanel.tsx`: replaces the placeholder.
   - Renders in both the empty and the data state, with the anchor `id="monitoring-actions"` that the headline `zeroNextStep` link targets;
   - open items grouped by severity, new or changed items first;
   - done, dismissed and resolved behind a disclosure;
   - each item has a title, why it matters, its source (health check / monthly scan / AI answers / your questions) with a date, its evidence ("cited N times in your niche's answers, last 4 weeks"; "open since <date>"), and buttons Done / Dismiss / Reopen. The buttons are hidden when `writable` is false;
   - answer-dependent done items show "not yet seen in answers since <date>";
   - a `fix-scan-issue` item links to its issue in the monthly scan report;
   - impact text once it is available: baseline and "N weeks after", both with n and dates.
2. `apps/web/src/monitoring/ActionsPanel.test.tsx`: renders `actions-list.sample.json` and the empty state; long uk titles at 360.
3. `apps/web/src/monitoring/DraftDialog.tsx`:
   - kind, generate, readonly result with copy;
   - the banner "Draft: check every fact before publishing";
   - for FAQ, "N of 10 FAQ drafts left this month" (schema and llms.txt are free);
   - errors inline.
4. `apps/web/src/monitoring/DraftDialog.test.tsx`: renders `draft.sample.json`; script-tag text shown as text; the banner present.
5. `apps/web/src/monitoring/actions-api.ts`: fills the stub.
6. `apps/web/src/monitoring/actions-copy.ts`: en/uk/ru.
7. `apps/web/src/styles/monitoring-actions.css`
8. `apps/web/src/styles/monitoring-dashboard.css`: owned after 678-0. The status chip is rechecked in 7c's design step.

Rules:
- A draft button is shown only for the kinds in the item's `draftKinds`, and only while `draftsAvailable` is set. With drafts cut, the panel works unchanged.
- Focus moves to the item's status line after Done/Dismiss, and the dialog returns focus to its trigger.

### 8a — Grant scans on (API, money)

Owned paths:
1. `apps/api/src/monitoring/monthly/monthly-scan-job.ts`: replaces the stub; `scheduled = true`.
2. `apps/api/src/monitoring/monthly/grant-scan.ts`: `createGrantScan`, modelled on `billing/internal-checkout.ts:32`.
3. `apps/api/src/monitoring/monthly/grant-capabilities.ts`: plan, white-label, request limit, consent and egress for a grant. Pure.
4. `apps/api/src/monitoring/monthly/grant-scan-wiring.ts`: replaces the stub.
   - `grantScanWorkerDeps` returns `grantSpend: { ledger: DbSpendLedger, estimator: createSpendEstimator(), onEvent }` when monitoring is enabled.
   - In fake mode outside production, a grant-scan `createAiProvider` returns `mockRoutingProvider(defaultGeoFixtures…)` with priced model ids. This applies to grant scans only, so one-time scans are unchanged.
   - With `qaOriginMap`, parsed by 678-0's `healthCrawlOptions` parser (reused, not copied), `crawl.originOverride` and `dangerouslyAllowLoopback` apply to grant scans only. `dangerouslyAllowLoopback` is documented in the code as for the local QA process only. The parser returns null in production.
   - **Build-time bound check (like D-C55).** For each configured scan model, compute the per-request bound under the clamp. When a model is unpriced or its bound is above `budget / 8` for the smallest grant budget, grant scans are off:
     - the handler returns `skipped` with the reason;
     - the owner gets one alert per day.
5. `apps/api/src/monitoring/monthly/test-support.ts`
6. `apps/api/src/monitoring/ai-factory.ts`: `guardGrantScanProvider` returns `GrantScanCapsProvider(withSpendGuard(inner))`. The clamp wraps the spend guard **from outside** (D-C66, M-B1), so the guard reserves on the already clamped request.
   - It clamps `caps.maxSearchUnits` to 1 and `maxReasoningUnits` to 0, and drops `webSearch` for `google`.
   - The bound per Claude request is therefore 98,000 micro-USD.
7. `apps/api/src/monitoring/ai-factory.db.test.ts`
8. `apps/api/src/monitoring/grants/grant-access.ts` (M-B2, orchestrator ruling). `grantWorkDenial` returns `budget-spent` when `budgetMicroUsd − committedMicroUsd < 98,000`, the grant's clamped per-request bound, kept as a named constant beside the clamp. Before, it did so only at `committed >= budget`.
9. `apps/api/src/orchestrator/run-attempt.ts`: a grant scan's GEO quota is `AiQuotaTracker` with `min(plan aiRequestLimit, grant.aiRequestLimit)` (D-C67).
   - Only a `budget` refusal on the grant or account row ends the attempt Partial with `statusReason` "monthly cost limit reached".
   - A `service-cap` or `ledger-unavailable` refusal reads "paused, retry later", and retry stays allowed.
10. `apps/api/src/orchestrator/worker.ts`: a scan blocked with `grant-void` is ended `Cancelled` with reason `grant-void` instead of staying queued (PROGRESS carry-over). Its job is finished, and nothing is spent.
11. `apps/api/src/export/pdf-routes.ts`: brand = for a grant scan, `grant.whiteLabel`; otherwise `planSupports(scan.plan, 'whiteLabel')` as today (R2, D-C6). The grant-scan PDF shows the visible label "Subscription monthly scan: up to N assistant requests, 1 search each" (D-C66). The web report gets the same label in the 678 integration step (§6.3).
12. `apps/api/src/monitoring/monthly/grant-scan.db.test.ts`
13. `apps/api/src/monitoring/monthly/grant-retry.db.test.ts`
14. `apps/api/src/monitoring/monthly/grant-capabilities.test.ts`
15. `apps/api/src/monitoring/monthly/monthly-scan-job.db.test.ts`
16. `apps/api/src/orchestrator/run-attempt.grant-budget.test.ts`
17. `apps/api/src/orchestrator/worker.grant-void.db.test.ts`
18. `apps/api/src/export/pdf-routes.grant.test.ts`
19. `apps/api/scripts/monitoring-qa-clock.ts`: owned after 678-0. `--drain-scans` runs `processPendingJobs` with the grant-scan worker deps after each step.
20. `apps/api/scripts/monitoring-qa-seed.ts`: only if needed. Agency already has 10 sites and a `ReportBranding` (§16); a second, disabled branding for a Pro account to prove the gate.

Rules:
- **Handler.**
  1. Load the grant (`job.refId`).
  2. `grantWorkDenial(now)`:
     - `wrong-period` → `skipped` with the reason, and the grant stays `granted` (never a scan for a past month);
     - `inactive` while the subscription is in grace → `deferred` with `notBefore` = now + 24 h, re-checked daily. Once access is `active` again within the same service month, the scan runs. At the service month's end it becomes `skipped`. Recorded decision: a grace period delays the month's scan but does not forfeit it;
     - `inactive` otherwise → `skipped`;
     - `void` → `skipped`;
     - `budget-spent` → `skipped`.
  3. Then `createGrantScan` in one transaction:
     - assert `grant.plan ∈ {Basic, Complete}`;
     - lock the profile (`lockOwnProfile`);
     - `Scan { purchaseId: null, plan: grant.plan, monitoringGrantKey: grant.id, accountId: grant.accountId, siteProfileId: <the site's profile>, executionConfigJson: captureExecutionConfig(profile, plan, scope, aiLanguage) }`. `accountId` and `siteProfileId` are set explicitly;
     - the scan `Job`;
     - `AiConsent` from `grantScanAiConsent(scanId, MonitoringConsent)`, default providers only;
     - `grant.status` CAS from `granted` to `scan-created` with `scanId`.
  - A second worker finds the CAS lost and returns `done`.
  - The Free path is never touched: no `freeCheckUsedAt`, no `FreeCheckClaim`, no `/scans` route. Scope is the plan's default scope with the default egress location (`scans/launch-egress.ts`).
- **Grant status.**
  - `scan-created` → `completed` when the scan's attempt finalizes (`worker.ts`, same file as 10).
  - Readers (7a, 8b) use the scan's terminal status, not `grant.status` (Interface B).
- **Retry and process (D-C6)** stay as `report-access.ts` decides, now reading the new `budget-spent` threshold. The tests:
  - retry after a budget stop → 409 with no spend;
  - retry in a later service month → 409;
  - a `service-cap` or `ledger-unavailable` stop → retry allowed;
  - a retry through HTTP (`/scans/:id/retry` on `createApp`), which proves the grant-scan deps are spread into `createApp`'s `WorkerDeps` too (S2).
- **Never** a grant scan for a site that is paused or removed when the job runs (entitlement re-check). Never more than one per site per service month (the unique key exists; test).
- **Egress.** Grant scans already go through the scan egress accounting. The COSTS §10 line is written in the 678 integration step (§6.3).

### 8b — Monthly report and PDF (API; branding = cut item 4)

Owned paths:
1. `packages/contracts/src/monitoring-reports.ts`: **first commit** (Interface H, incl. the grant scan's `scanId` and report path, P7).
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
  - the PDF headline, labelled "4 ISO weeks ending <date>", with the month's weekly trend points;
  - the month's `monthly` observations (rotation, Claude), labelled single observations;
  - grant-scan summary: status, plan, finished date, issue counts by severity, top 10 issue titles from `RULE_TITLES`. "Partial: monthly cost limit reached" is shown only for a `budget` stop. The reduced-limit label reads "Subscription monthly scan: up to N assistant requests, 1 search each";
  - actions: `actionsForReport(siteId, month)` (Interface C), with open at month end / done in month / resolved in month, rebuilt from the status history and never refreshed for a past month;
  - the method line ("official APIs with web search, no personalisation, EU…", the Gemini label, dates and engines on every number).
  - Current usage and limits are never in the PDF.
- **Content limits (D-C13, D-C63).**
  - Aggregates, entity names with counts (competitors ≤ 10), cited domains (≤ 20) and cited URLs (≤ 20, http(s) only, ≤ 200 characters).
  - Entity names are capped at about 80 characters, with control and bidi characters stripped.
  - Cited URLs are printed as text, never as links.
  - Question texts (customer's own, ≤ 50 rows).
  - **No answer text from any engine**, no question detail, no `evidenceExcerpt`.
  - A canary test plants a unique string in fake answers' `rawText` and asserts it is absent from the PDF text.
- **Grant scans for every tier (P7).** The list returns each finished month's grant scan with its `scanId`, status and report path (`/scans/<scanId>`, the existing scan screen; its issues at `/scans/<scanId>/issues`) for **every** tier, Monitor included. Only the monthly PDF depends on the tier. This is in 8b's first commit.
- **Access.**
  - Ownership through `findOwnSite` (removed sites 404), with `periodKey` one of the site's finished service months.
  - Tier `report = 'none'` for that month's frozen tier → 403 `REPORT_NOT_IN_PLAN` (own resource). A month whose grant is void (refund or dispute) → 403 `REPORT_VOID` (D-C6).
  - Reads are allowed in any access state, as D-C46.
  - Limits: list 600 per account per 10 min; PDF 20 per account per hour and 60 per IP per hour.
- **Branding (last commit).** Branded only when the service month's frozen tier is Agency (or `grant.whiteLabel` where a grant exists) **and** `ReportBranding.enabled`. Pro gets the plain PDF even with an enabled `ReportBranding` (test). The filename is via `brandedFilename`.
  - Recorded: "PDF without brand" for Pro means the FluxRadar standard cover.
- **Size.** ≤ 12 pages and ≤ 2 MiB; a larger render answers 413. Rendered on demand, never stored (no new table, no archive).

- **Reduced-limit label on the grant-scan PDF (moved from 8a by the orchestrator, 2026-12-24).** 8b owns `apps/api/src/export/pdf/report-data.ts`, `export/pdf/cover.ts` and `export/pdf/copy.ts` for this item only: when `scan.monitoringGrantKey` is set, load `min(plan, grant, env)` request limit and print "Subscription monthly scan: up to N assistant requests, 1 search each" (en/uk/ru) on its own line under the cover meta row (not in the Plan cell, which branded covers drop). Turn `pdf-routes.grant.test.ts`'s `it.todo` into a real test. This must land before grant scans are switched on in production.
- **Grant stop reason for the report.** 8a stores `metadataJson.grantStop: 'budget' | 'paused'` on the scan; Interface H `partialReason` reads it.

### 8c — Reports screen and Agency (web + e2e)

Owned paths:
1. `apps/web/src/monitoring/ReportsScreen.tsx`: replaces the placeholder.
   - List of finished service months with status, the grant-scan line with a link to that month's scan report (every tier, P7), and a download button per language (en/uk/ru) where the PDF is in the plan.
   - For Monitor, the upsell covers the PDF only (S7): "Monthly PDF reports are part of Pro and Agency" with a link to the subscription screen. Monitor's monthly scans stay listed and linked.
   - The grant-scan line carries the reduced-limit label.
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

The new status literals need no migration: `ActionItem.status = 'resolved'`, the `HealthRun.status` values, and `Scan.statusReason = 'grant-void'`. The FAQ draft slots (`draft-slot:`) and the daily alert cap (`alert-notify:`) use `MonitoringJob` marker rows, as `grant-slot` and `gen-site` do. Action history lives in `ActionItem.paramsJson.history`, and the alert fingerprint, run id and notify flag live in `Alert.payloadJson`. The accepted residuals that wanted a column (the 2d "sending" marker, stored plan items) stay accepted, and none of these packages reopens them.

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
  'site-unavailable', 'checker-blocked', 'robots-blocks-ai', 'certificate-expiring', 'certificate-invalid',
  'ttfb-regressed', 'structured-data-missing', 'page-rule', 'llms-txt-missing',
] as const;
export type HealthFindingKind = (typeof HEALTH_FINDING_KINDS)[number];
export const HEALTH_SEVERITIES = ['critical', 'warning', 'info'] as const;
export type HealthSeverity = (typeof HEALTH_SEVERITIES)[number];
/** Pinned severity per kind. */
export const HEALTH_KIND_SEVERITY: Readonly<Record<HealthFindingKind, HealthSeverity>> = {
  'site-unavailable': 'critical', 'robots-blocks-ai': 'critical', 'certificate-invalid': 'critical',
  'certificate-expiring': 'warning', 'ttfb-regressed': 'warning', 'structured-data-missing': 'warning',
  'checker-blocked': 'warning', 'page-rule': 'warning', 'llms-txt-missing': 'info',
};
/** Kinds that open an Alert episode (D-C60). The rest feed the action list only. */
export const ALERTING_KINDS: ReadonlySet<HealthFindingKind>; // all but 'page-rule' and 'llms-txt-missing'

export type HealthFindingDetail =
  | { readonly kind: 'site-unavailable'; readonly httpStatus: number | null;  // 5xx or null
      readonly reason: 'timeout' | 'dns' | 'connect' | 'tls' | 'http-5xx' | 'blocked-by-guard' }
  | { readonly kind: 'checker-blocked'; readonly httpStatus: 403 | 429 | 451 | null;
      readonly reason: 'http-status' | 'bot-challenge' }
  | { readonly kind: 'robots-blocks-ai'; readonly agents: readonly string[];
      readonly purposes: readonly ('search' | 'user-fetch')[] }
  | { readonly kind: 'certificate-expiring'; readonly validTo: string; readonly daysLeft: number }
  | { readonly kind: 'certificate-invalid'; readonly reason: string } // node error code only
  | { readonly kind: 'ttfb-regressed'; readonly ttfbMs: number; readonly medianMs: number;
      readonly baselineRuns: number; readonly egressLocation: string } // ttfbMs = median of 3 samples
  | { readonly kind: 'structured-data-missing'; readonly url: string;
      readonly previousTypes: readonly string[] }
  | { readonly kind: 'page-rule'; readonly ruleId: string; readonly url: string }
  | { readonly kind: 'llms-txt-missing' };
export const healthFindingDetailSchema: z.ZodType<HealthFindingDetail>;
export function readFindingDetail(json: string): HealthFindingDetail | null;
/** sha256(siteId | kind | stable subject): url for page kinds, agent set, or the kind alone. */
export function healthFingerprint(siteId: string, detail: HealthFindingDetail): string;
// HealthFinding row: kind = detail.kind, ruleId = detail.ruleId (page-rule) or null,
// url = the page or the home URL, severity = HEALTH_KIND_SEVERITY[kind], fingerprint, detailJson = JSON of detail.

export type HealthRunStatus = 'running' | 'completed' | 'partial' | 'unreachable' | 'skipped';
export const FINISHED_HEALTH_STATUSES = ['completed', 'partial', 'unreachable'] as const;
/** Runs whose pages were read: what page-level questions are answered from. */
export const READABLE_HEALTH_STATUSES = ['completed', 'partial'] as const;
export interface HealthPage {
  readonly url: string;
  readonly status: number | null;
  readonly isHtml: boolean;                     // 200 + HTML is what "re-checked" means for a page
  readonly title: string | null;
  readonly h1: string | null;
  readonly structuredDataTypes: readonly string[];
}
export interface HealthSummary {
  readonly version: 1;
  readonly checkedUrl: string;
  readonly reachable: boolean;
  readonly homeTtfbMs: number | null;           // median of 3 samples
  readonly egressLocation: string;              // where TTFB was measured from
  readonly requestCount: number;                // ≤ 25
  readonly pages: readonly HealthPage[];        // ≤ 11, home first
  readonly keyPagesChanged: { readonly reason: 'first-run' | 'page-failed' | 'sitemap-changed' } | null;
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

/** The newest finished run with finishedAt ≤ asOf; with readable, only completed | partial. Never reads the clock. */
export async function latestHealthRun(db: Db, monitoredSiteId: string,
  options: { readonly asOf: Date; readonly readable?: boolean }): Promise<{
  readonly id: string; readonly periodKey: string; readonly startedAt: Date; readonly finishedAt: Date;
  readonly status: HealthRunStatus; readonly summary: HealthSummary | null;
} | null>;

/** P2: was this finding's subject checked again, and did it pass the fetch, in this run? */
export function subjectRechecked(detail: HealthFindingDetail, run: {
  readonly status: HealthRunStatus; readonly summary: HealthSummary | null }): boolean;

/**
 * Findings open at asOf, under the same rule as alert episodes (D-C60, P2): a finding stays open
 * until a later finished run re-checked its subject (subjectRechecked) and no longer has its
 * fingerprint; an unreachable run closes only site-unavailable.
 */
export async function openHealthFindings(db: Db, monitoredSiteId: string, asOf: Date): Promise<readonly {
  readonly fingerprint: string; readonly kind: HealthFindingKind; readonly severity: HealthSeverity;
  readonly detail: HealthFindingDetail; readonly firstSeenAt: Date; readonly lastRunId: string;
}[]>;
```

- Consumers test with seeded `HealthRun` / `HealthFinding` rows built from these types. 7a never imports 6a's handler code.
- `directory-presence` calls `latestHealthRun(db, siteId, { asOf: <the dashboard's now>, readable: true })`.
- 7a calls `openHealthFindings(db, siteId, now)`.

### B. Grant-scan issues (8a writes rows; 7a and 8b read) — facts, no shared code

- `MonthlyScanGrant` `granted` → `scan-created` sets `scanId`. This happens in the same transaction as the `Scan` (`monitoringGrantKey = grant.id`, `purchaseId = null`, `plan = grant.plan`) and its `Job`.
- **A grant scan is finished when its `Scan.status` is terminal with a report** (the helper `isReportSnapshotReady` uses). Readers never rely on `grant.status = 'completed'`, so 7a and 8b work before 8a merges.
- "Latest grant-scan issues" = the newest finished grant of the site with `status <> 'void'` (by `periodKey` desc), its `Issue` rows by `severityRank asc, fingerprint asc`, top 10. 7a's reader:

```ts
export interface GrantScanIssues {
  readonly scanId: string;                     // carried into fix-scan-issue params (P3)
  readonly periodKey: string;
  readonly finishedAt: Date;
  readonly partial: boolean;
  readonly issues: readonly { readonly fingerprint: string; readonly ruleId: string; readonly module: string;
                              readonly severityRank: number; readonly targetUrl: string }[]; // top 10
  readonly allFingerprints: ReadonlySet<string>; // the FULL issue list, for resolution (P2)
}
export async function latestGrantScanIssues(db: Db, monitoredSiteId: string): Promise<GrantScanIssues | null>;
```

- A `fix-scan-issue` item resolves only when its fingerprint is absent from `allFingerprints` of a **newer** finished, non-void grant scan. Dropping out of the top 10 resolves nothing.
- Issue titles come from `packages/rules/src/rule-titles.ts` (`RULE_TITLES`, `ruleTitle(ruleId, language)`); ru falls back as the scan report does. No reader takes `evidenceExcerpt`, `recommendation` or any engine-written text.

### C. Actions → digest and PDF (7a produces; 6b and 8b consume) — `actions/top-actions.ts` (stub by 678-0)

```ts
/** One status change, appended to ActionItem.paramsJson.history (D-C59, S4). No migration. */
export interface ActionHistoryEntry {
  readonly status: ActionItemStatus;            // incl. 'resolved'
  readonly at: string;                          // ISO; for a resolution, the finishedAt of the proving check
  readonly evidenceRunId?: string;              // health run or grant scan id that proved it
  readonly reason?: 'retired' | 'source-returned' | 'customer';
  readonly baseline?: unknown;                  // the baseline moved here on reopen (P1); never deleted
}
export interface ActionSummary {
  readonly id: string;
  readonly siteId: string;
  readonly domain: string;
  readonly kind: ActionKind;            // from monitoring-actions.ts
  readonly severity: 'critical' | 'warning' | 'info';
  readonly status: ActionItemStatus;    // incl. 'resolved'; as of the date asked for
  readonly params: Readonly<Record<string, string | number>>; // no answer text, no competitor names; scanId for fix-scan-issue
  readonly appPath: string;             // '/monitoring/sites/<id>'
  readonly createdAt: string;
  readonly doneAt: string | null;
  readonly resolvedAt: string | null;   // the finishedAt of the check that proved it, never the refresh time
  readonly isNewOrChanged: boolean;     // digest: new or changed since the previous digest week
  readonly openSince: string | null;    // digest: "open since <date>" for repeats
}
export interface ActionReadDeps { readonly prisma: PrismaClient; readonly now: () => Date; readonly graceDays: number }
/**
 * Refreshes (throttled) and returns the account's open items in the pinned ranking (P4): new or changed
 * first, then kind order, then severity, evidence and age; at most `limit`. 6b calls it weekly for every
 * account, digest on or off, so refresh happens.
 */
export function topActionsForDigest(deps: ActionReadDeps, accountId: string, limit: number): Promise<readonly ActionSummary[]>;
/**
 * Open at month end, done and resolved within the service month. Rebuilt from paramsJson.history as of
 * serviceMonth.end. Never refreshes for a past month; refreshes (throttled) only for the current one.
 */
export function actionsForReport(deps: ActionReadDeps, siteId: string, serviceMonth: { start: Date; end: Date }):
  Promise<{ readonly open: readonly ActionSummary[]; readonly done: readonly ActionSummary[]; readonly resolved: readonly ActionSummary[] }>;
/** Title in the account's language; the stub returns the kind. Scan issues use RULE_TITLES. */
export function actionTitle(action: Pick<ActionSummary, 'kind' | 'params'>, language: 'en' | 'uk' | 'ru'): string;
/** One-sentence description for the PDF; the stub returns ''. The digest shows titles only. */
export function actionDescription(action: Pick<ActionSummary, 'kind' | 'params'>, language: 'en' | 'uk' | 'ru'): string;
```

Until 7a merges, the stub returns `[]` / empty lists. 6b's digest test and 8b's PDF test cover both "no actions" and a fake list passed to the pure renderers (`digest-content.ts`, `monthly-pdf.ts` take the list as input). The 678 integration checks the real top 3.

**Drafts availability** (`drafts/availability.ts`, stub by 678-0, filled by 7b; 7a calls it):

```ts
export interface DraftAvailability {
  readonly available: boolean;          // drafts work for this site at all
  readonly leftThisMonth: number;       // FAQ slots left, 0–10; deterministic drafts are free
  readonly nextSlotDate: string | null; // next service month's start when no FAQ slot is left
}
export function draftAvailability(deps: ActionReadDeps, siteId: string): Promise<DraftAvailability>;
// stub: { available: false, leftThisMonth: 0, nextSlotDate: null }
```

**Draft kinds** (`actions/draft-kinds.ts`, 7a's first commit): `draftKindsFor(kind: ActionKind, params): readonly ActionDraftKind[]`. 7b refuses any other kind with 409 `DRAFT_KIND_NOT_APPLICABLE`.

### D. Grant-scan worker wiring (8a fills; `server-wiring.ts` calls) — `monthly/grant-scan-wiring.ts` (stub by 678-0)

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
  /** QA only (qaOriginMap via healthCrawlOptions, never production): grant scans crawl the fixture origin. */
  readonly crawl?: WorkerCrawlOptions;
};

// monitoring/server-wiring.ts (678-0, frozen)
export function withGrantScanWorkerDeps(base: WorkerDeps, options: Parameters<typeof grantScanWorkerDeps>[0] & {
  readonly explicitCreateAiProvider?: WorkerDeps['createAiProvider']; // createApp's options.createAiProvider wins
  readonly explicitCrawl?: WorkerCrawlOptions;                        // createApp's options.crawl wins
}): WorkerDeps;
export function mountMonitoringPublicRoutes(app: Express, deps: {
  readonly prisma: PrismaClient; readonly now: () => Date;
  readonly requestRateLimiter: RequestRateLimiter; readonly logger: ApiLogger }): void;
```

- 678-0 makes `index.ts` build **both** `WorkerDeps` through `withGrantScanWorkerDeps`: `createApp` ~:246 and `startServer` ~:612 (S2). 8a therefore never edits `index.ts`.
- `mountMonitoringPublicRoutes` is called after `express.json` and before `notFoundHandler`, outside `if (monitoring.enabled)`.
- `index.ts` does not grow (≤ 893 lines).
- The stub returns `{}`, and production stays exactly as today until 8a merges.

### E. Alert episodes and delivery (6a ↔ 6b ↔ 6d) — `alerts/alerts.ts` (6a), `alerts/delivery.ts` (stub by 678-0, then 6b), `telegram/sender.ts` (stub, then 6d)

```ts
// alerts/alerts.ts (6a)
export type AlertKind = Exclude<HealthFindingKind, 'page-rule' | 'llms-txt-missing'>; // incl. 'checker-blocked'
export interface AlertPayload {               // metrics + links only (D-C13)
  readonly domain: string;
  readonly fingerprint: string;               // Alert has no fingerprint column; "seen before" reads this
  readonly healthRunId: string;               // the run that opened the episode; groups the email
  readonly notify: boolean;                   // written in the episode transaction: won a daily-cap marker
  readonly metric: { readonly name: 'daysLeft' | 'ttfbMs' | 'medianMs' | 'httpStatus' | 'agents';
                     readonly value: number | string }[];
  readonly returned: boolean;
  readonly openedPeriodKey: string;
  readonly appPath: string;
}
// Alert row: severity = HEALTH_KIND_SEVERITY[kind] (Interface A).
export function alertDedupKey(siteId: string, fingerprint: string, openedPeriodKey: string): string;
/** "Seen before": an earlier Alert of the site with payload.fingerprint equal and resolvedAt set. */
export async function openOrKeepAlert(tx: Prisma.TransactionClient, input: {
  readonly accountId: string; readonly siteId: string; readonly kind: AlertKind;
  readonly severity: HealthSeverity; readonly fingerprint: string; readonly healthRunId: string;
  readonly payload: Omit<AlertPayload, 'notify' | 'returned' | 'fingerprint' | 'healthRunId'>;
  readonly now: Date;
}): Promise<{ readonly alertId: string; readonly isNew: boolean; readonly notify: boolean }>;
export async function resolveAbsentAlerts(tx: Prisma.TransactionClient, siteId: string,
  run: { readonly id: string; readonly status: HealthRunStatus; readonly summary: HealthSummary | null; readonly finishedAt: Date },
  presentFingerprints: ReadonlySet<string>): Promise<number>; // resolves only re-checked subjects (subjectRechecked)
/** Atomic: claims the first free marker alert-notify:<accountId>:<utcDay>:<n>, n = 1…10, inside tx. */
export async function claimDailyAlertSlot(tx: Prisma.TransactionClient, accountId: string, now: Date): Promise<boolean>;

// alerts/delivery.ts (6b)
export interface AlertNotifier { notifyNewAlerts(healthRunId: string): Promise<void> } // never throws
export function createAlertNotifier(deps: { prisma; now; mailer; logger; frontendOrigin: string;
  telegram: TelegramSender | null }): AlertNotifier;
export function runNotificationSweeps(deps: { prisma; now; mailer; logger; frontendOrigin: string;
  telegram: TelegramSender | null }): Promise<{ readonly email: number; readonly telegram: number }>;

// telegram/sender.ts (6d)
export interface TelegramSender {
  /** Enqueues (eventKey = 'telegram-alert:<healthRunId>') and attempts one send; 403 unlinks. */
  sendRunAlerts(accountId: string, healthRunId: string): Promise<'sent' | 'queued' | 'not-linked' | 'disabled'>;
  retryDue(limit: number): Promise<number>;
}
export function createTelegramSender(config: MonitoringEnv['telegram'], deps: { prisma; now; logger }): TelegramSender | null;
```

- `scheduler/timers.ts` builds one `createTelegramSender(env.telegram, { prisma, now, logger })` and passes it to both `createAlertNotifier` and `runNotificationSweeps` (S1).
- The key is per health run in both channels. One run gives at most one email (`monitoring-alert:<healthRunId>`) and one Telegram message (`telegram-alert:<healthRunId>`). Each lists the run's new alerts with `notify = true`.
- Alerts with `notify = false` (over the daily cap) are sent in neither channel. The digest lists them.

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
export const unsubscribeBodySchema;  // { token: base64url 43 chars, kind }
export const unsubscribeQuerySchema; // query keys `token` and `kind`: List-Unsubscribe, the email link, web /unsubscribe (S6)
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
  /** The 4 ISO weeks ending before doneAt (P1). */
  readonly baseline: { readonly share: number | null; readonly answered: number; readonly window: WeekRange | null };
  /** Only weeks whose run started after doneAt; null until ≥ 2 such weeks. Shown as "N weeks after". */
  readonly after: { readonly share: number | null; readonly answered: number; readonly window: WeekRange | null;
                    readonly weeks: number } | null;
  readonly scope: 'headline' | 'question';
}
export interface ActionItemView {
  readonly id: string;
  readonly kind: (typeof ACTION_KINDS)[number];
  readonly severity: 'critical' | 'warning' | 'info';
  readonly status: (typeof ACTION_ITEM_STATUSES)[number];
  readonly source: { readonly type: 'health' | 'grant-scan' | 'answers' | 'questions'; readonly date: string | null };
  readonly params: Readonly<Record<string, string | number>>; // the web renders titles from its own copy by kind + params; scanId for fix-scan-issue
  readonly evidence: { readonly citations: number; readonly weeks: 4 } | null; // directories: "cited N times in your niche's answers, last 4 weeks"
  readonly link: string | null;                // fix-scan-issue: '/scans/<scanId>/issues'
  readonly draftKinds: readonly (typeof ACTION_DRAFT_KINDS)[number][]; // draftKindsFor, minus 'faq' when unavailable or used up
  readonly createdAt: string;
  readonly openSince: string | null;           // "open since <date>"
  readonly doneAt: string | null;
  readonly resolvedAt: string | null;          // finishedAt of the proving check
  readonly notSeenInAnswersSince: string | null; // answer-dependent kinds once done
  readonly impact: ActionImpactView | null;
}
export interface ActionsListResponse {
  readonly items: readonly ActionItemView[];   // ≤ 100; [] renders the empty state
  readonly writable: boolean;                  // access active | grace; false hides Done / Dismiss / Reopen
  readonly draftsAvailable: boolean;           // draftAvailability().available
  readonly draftsLeftThisMonth: number;        // FAQ drafts left, 0–10
  readonly nextDraftSlotDate: string | null;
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
  readonly grantScan: {
    readonly status: 'none' | 'running' | 'finished' | 'partial';
    readonly plan: 'Basic' | 'Complete' | null;
    readonly scanId: string | null;            // P7
    readonly reportPath: string | null;        // '/scans/<scanId>' for every tier, Monitor included
    readonly partialReason: 'budget' | null;   // only a budget stop reads "monthly cost limit reached"
    readonly requestLimit: number | null;      // the reduced-limit label: "up to N assistant requests, 1 search each"
  } | null;
}
export interface MonthlyReportsResponse {
  readonly site: { readonly id: string; readonly domain: string };
  readonly report: 'none' | 'pdf' | 'branded-pdf';     // the current tier; the upsell covers the PDF only
  readonly firstReportDate: string | null;             // end of the first service month while none is finished
  readonly items: readonly MonthlyReportListItem[];    // newest first, ≤ 12
}
// Internal to 8b (not a contract): MonthlyReportData { site, month, dashboardAsOf: SiteDashboardResponse,
//   headline: { label: '4 ISO weeks ending <date>', weeklyPoints }, grantScan, actions, method }
//   → renderMonthlyPdf(data, brand | null, language): Promise<Uint8Array>. No current usage or limits.
```

**Toward package 9** (read only, nothing for 9 to wait for):
- Pricing reads `tiers.json.report`.
- Methodology adds these facts:
  - the weekly health check (public pages only, ≤ 11 pages, ≤ 25 requests, no AI engines; TTFB measured weekly from the egress location);
  - alerts by email/Telegram;
  - drafts as suggestions to review before publishing;
  - subscription monthly scans with a reduced request limit.
  - Every statement in §3 I holds there too.
- The privacy DRAFT adds:
  - Telegram as sub-processor (chat id and username stored until unlink or account deletion);
  - unsubscribe tokens;
  - health-check data (12 months);
  - drafts (12 months);
  - alert/notification records (90 days after sending);
  - grant scans (365 days).

### I. Copy that must stay true (all packages; handed to package 9 and its methodology page)

Every surface (dashboard, emails, Telegram, PDF, methodology, pricing) keeps these statements true. Each work package's review checks its own copy against this list. Package 9 receives it as an input for methodology and pricing.

1. **llms.txt** is a proposed convention that no answer engine has confirmed using. It is never presented as improving visibility, and no copy promises an effect.
2. **FAQ markup** comes with no rich-result promise.
3. **Directory wording** is "not seen in answers", never "you are not listed on X".
4. **The health check** uses public pages only and no assistant engines.
5. **Drafts** are suggestions to review before publishing ("Draft: check every fact before publishing").
6. **Grant scans** carry the reduced-limit label: "Subscription monthly scan: up to N assistant requests, 1 search each".
7. **Before/after** numbers are dated, show n, and are never causal ("Visibility since you marked this done").
8. **`checker-blocked`** says that our check was blocked and that visitors may be fine. It never says the site is down.

## 4. Money

Formulas and figures come from COSTS.md §1, §3, §6 and §7. No value in `tiers.json` changes.

### Per package

| Package | Paid calls | Ledger scope | Bound per call | Cap |
|---|---|---|---|---|
| 6 | none (health = HTTP/TLS to the client's own site, email via Resend, Telegram free) | — | — | counts: ≤ 25 requests per site per health run (a per-run counter), one run per site per week, egress recorded; ≤ 10 notified alerts per account per UTC day (atomic markers); ≤ 1 alert email and 1 Telegram message per site per health run; 1 digest per account per week |
| 7b | FAQ drafts on `MONITORING_DRAFT_MODEL` (`gpt-6-luna`), no search, reasoning disabled. Schema and llms.txt drafts make no call (P5) | `generation` (+ `monitoredSiteId`) | (3,000 + 1,000) × $0.10/M + 2,000 × $0.50/M = **$0.0014** (1,400 micro-USD) | ≤ 10 FAQ drafts per site per service month (slots) and the `generation` row |
| 8a | grant-scan GEO (Claude + ChatGPT by default), 1 search, reasoning 0 (D-C66), clamped outside the guard: `GrantScanCapsProvider(withSpendGuard(inner))` | `grant-scans` (`grantId`) | Claude: 2 steps (8,000 + 1,000) + (8,000 + 1,000 + 16,000) = 34,000 × $2/M + 2,000 × $10/M + $0.01 = **$0.098** (98,000 micro-USD, COSTS §3) | grant `budgetMicroUsd` ($1.20 Basic / $1.30 Complete) + the account's `grant-scans` row + the service daily cap; request count ≤ min(plan, 100); no work starts with < 98,000 left on the grant |

**Drafts within the generation row.** The row is $0.07 per site per service month (COSTS §3, §7). Worst use per site per month:
- 2 question generations at 1,400 each = 2,800 micro-USD (the code generates on `models.draft`; COSTS sized them on Sonnet at $0.026, so the row has margin);
- 10 FAQ drafts at 1,400 each = 14,000 micro-USD (schema and llms.txt drafts cost nothing).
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

### Money rules with tests (M1–M9)

| # | Package | Rule | Test |
|---|---|---|---|
| M1 | 8a | `index.ts` passes a real `grantSpend` only through `grantScanWorkerDeps`. Without monitoring enabled it stays fail-closed. | `ai-factory.db.test.ts`: a grant-scan call reserves on the grant and on the account row; with deps `{}` it is refused |
| M2 | 8a | Clamp order (D-C66, M-B1): `guardGrantScanProvider` returns `GrantScanCapsProvider(withSpendGuard(inner))`, so the guard sees the clamped caps. Every grant-scan request is clamped to `maxSearchUnits` 1 and `maxReasoningUnits` 0. `google` never gets `webSearch`. | `run-attempt.grant-budget.test.ts` and `ai-factory.db.test.ts`: the reserved amount for a Claude request is exactly **98,000 micro-USD**, and the captured request body has `max_uses: 1` |
| M3 | 8a | Only a `budget` refusal on the grant or account row ends the scan Partial with "monthly cost limit reached". `service-cap` and `ledger-unavailable` read "paused, retry later" and keep retry allowed. `grantWorkDenial` returns `budget-spent` when budget − committed < 98,000 (M-B2), so a retry after a budget stop is 409 with no reservation. A retry in a later month is 409. | `grant-retry.db.test.ts`, incl. a retry through HTTP on `createApp` |
| M4 | 8a | The request count is `min(plan aiRequestLimit, grant.aiRequestLimit)`. | `run-attempt.grant-budget.test.ts` |
| M5 | 8a | A void grant's scan ends `Cancelled` with no call. | `worker.grant-void.db.test.ts` |
| M6 | 7b | Order for FAQ drafts: slot → reserve → call. The slot is released only when the guard released the reservation before billing. An 11th FAQ draft is 409 with no reservation. Concurrent requests (`Promise.all` × 12) never get more than 10 slots. Slot markers survive the retention sweep. Schema and llms.txt drafts make no provider call and take no slot. | `draft-slots.db.test.ts`, `drafts.db.test.ts`, `deterministic.test.ts` |
| M7 | 7b | Bound check at build; a pricier model turns FAQ drafts off with an owner alert. | `generate.test.ts` |
| M8 | 6a/6b | Health makes no provider call (the handler's context `engines` is never touched; asserted with a throwing stub). The per-run request counter, the atomic alert cap, one email per site per run and the digest-once rule bound request and email volume. | `health-job.db.test.ts`, `alerts.db.test.ts`, `delivery.db.test.ts`, `digest.db.test.ts` |
| M9 | 8a | Build-time bound check for scan models: unpriced, or bound > budget / 8 → grant scans off, the handler skips with a reason, one owner alert per day. | `grant-capabilities.test.ts` |

Owner-queue effects (the orchestrator edits OWNER-QUEUE; no developer does):
- **Item 10 (enabling sequence):** "the first monthly grant scan of your own Monitor subscription spends real money through the scan providers, not the monitoring engines"; "register the Telegram bot only after email alerts work".
- **Item 11 (daily cap):** grant scans and drafts draw from `MONITORING_DAILY_USD_CAP`. The recommended formula already includes grant budgets.
- **Item 23 (paid capture):** grant scans use the scan pipeline's providers, which the capture does not measure. Their bound is the COSTS §3 arithmetic, and the grant budget plus the bound-violation alert protect it. Item 18's first-month review covers their actuals.
- **Item 24 (directory list):** the list now also drives `appear-in-directory` actions and the site-link check. Its review matters more before launch.
- **New item (email headers):** check in a real inbox that Resend's DKIM signature covers `List-Unsubscribe` and `List-Unsubscribe-Post`, so Gmail's one-click button appears. Not measured locally.

## 5. Access, privacy and abuse

| Surface | Auth | Ownership | Limits | Notes |
|---|---|---|---|---|
| `GET /monitoring/alerts`, `GET/PUT /monitoring/notifications` | session | account | read 600/acct, 1,200/IP per 10 min; write 30/acct per 10 min | token never returned |
| `POST /monitoring/unsubscribe` | none (token) | token → account | 30/IP per 10 min | RFC 8058 urlencoded + JSON; query keys `token` and `kind`; 200 for any well-formed token; mounted outside the flag (D-C61 (a)), after `express.json`, before `notFoundHandler`; the production access log already deletes the `token` key |
| `GET /monitoring/unsubscribe` | none | — | 30/IP per 10 min | 303 to the web page with a relative `Location`; never changes state |
| `/unsubscribe` web page | none | — | — | no email shown; only `token`, `kind` in the URL |
| `POST/GET/DELETE /monitoring/telegram/link…` | session | account | codes 5/acct per hour | code ≥ 128 bits, SHA-256 at rest, 15 min, single use, one live code per account; a new code does not unlink the linked chat until consumed |
| `POST /monitoring/telegram/webhook` | secret header (both sides hashed, then timing-safe) | code → account | `/start` 10 per chat per hour; 401s 30 per IP per 10 min | private chats only; 200 for ignored updates; token never logged |
| `GET/POST /monitoring/sites/:id/actions…` | session | `findOwnSite` + action ∈ site ∈ account | read 600/1,200; write 120/acct per 10 min | writes need access active/grace (`writable`) |
| `GET/POST …/actions/:aid/drafts` | session | as above | 10 FAQ drafts/site/service month (slots) + 20/acct per hour for all kinds | FAQ consent must include OpenAI; schema and llms.txt make no call; plain-text display only |
| `GET /monitoring/sites/:id/reports`, `….pdf` | session | `findOwnSite` + finished month of that site | list 600/acct; PDF 20/acct + 60/IP per hour | 403 `REPORT_NOT_IN_PLAN` / `REPORT_VOID` for own resources, 404 for foreign |
| grant-scan report (`/scans/:id/…`) | as today | as today | as today | branding = `grant.whiteLabel` (Agency only); the reduced-limit label; listed and linked for every tier |

- **SSRF (health, 6a).**
  - Every request uses `packages/safe-fetch`: `crawl` → `safeFetch` (public-IP guard, DNS pinning, redirect re-validation, size and time limits) and `inspectTlsCertificate` (the same guard).
  - The egress proxy is the scans' one.
  - The crawl scope is the monitored site's registrable domain. Key pages come only from same-site links and the sitemap. Directory links are parsed, never fetched.
  - `dangerouslyAllowLoopback` is set only when `healthCrawlOptions` maps a domain, which `config.ts` refuses in production.
  - Test: a site whose DNS resolves to `127.0.0.1` / `10.0.0.1` / `169.254.169.254` produces `site-unavailable` (`blocked-by-guard`) and no request.
- **Notification content (D-C13, D-C63).**
  - Email and Telegram carry domain, kind, metrics, dates, customer-entered question texts and app links (incl. unsubscribe and settings).
  - They never carry answer text, entity names (competitors or others) or cited URLs.
  - Every external string is escaped (`emailText`). Telegram is sent as plain text.
- **PDF content (8b).**
  - Aggregates; entity names with counts (≤ 10, each ≤ ~80 characters, control and bidi characters stripped); cited domains and URLs (≤ 20 each, URLs printed as text, never as links); customer question texts (≤ 50).
  - No current usage or limits.
  - No answer text from any engine (canary test), no `evidenceExcerpt`, no question detail. ≤ 12 pages, ≤ 2 MiB.
- **White-label gate.**
  - Grant-scan report: `grant.whiteLabel`.
  - Monthly PDF: the month's frozen tier is Agency (or `grant.whiteLabel`) and `ReportBranding.enabled`.
  - One-time Complete scans are unchanged.
  - Tests: Pro grant + enabled branding → plain; Agency grant → branded; one-time Complete → as today.
- **Drafts (7b).** Schema and llms.txt are built deterministically from the profile and health summary. The FAQ prompt input is the customer's own data, and its output is validated: no digits, currency, phones, emails or URLs that are not in the input; `[placeholder]` for missing facts; size. The schema allow-list, same-domain URLs, and `sameAs` only from `directoryLinks` apply too. The web shows every draft as text only (XSS test), under the banner "Draft: check every fact before publishing".
- **Retention and deletion.** These are already in `retention.ts` / `data-deletion.ts` (2a):
  - health 12 months; drafts 12 months;
  - sent notifications 90 days (email kinds must start with `monitoring-`, a test asserts it);
  - grant scans 365 days.
  - Account deletion cascades every new row, and `deleteAccountData` removes `EmailNotification` by account.

## 6. Tests and checks

### 6.1 Tests per work package

**678-0**
- `area-scaffold.test.ts`:
  - stub defaults, incl. `draftAvailability` → `{ available: false, leftThisMonth: 0, nextSlotDate: null }`;
  - summary/detail zod round trip, incl. `checker-blocked`;
  - the notifier no-op never throws;
  - `latestHealthRun` with `asOf` and `readable`;
  - `openHealthFindings` (a page not re-fetched stays open; `unreachable` closes only unavailability);
  - `withGrantScanWorkerDeps` keeps an explicit `createAiProvider` and `crawl`.
- `health-options.test.ts`: parser; non-loopback refused; production null.
- `config.test.ts`: `frontendOrigin` from `FRONTEND_ORIGIN`.
- `no-wall-clock.test.ts`: the new directories are guarded.
- `monitoring-disabled.integration.test.ts`: the unsubscribe POST is the single exception (200 for an unknown token, no change); its GET changes nothing.
- Web: `MonitoringRoutes.test.tsx` view cases; `SiteDashboard.test.tsx` with the reports link shown for every tier.
- Diff check: `apps/api/src/index.ts` ≤ 893 lines.

**6a**
- `checks.test.ts`, with injected probes:
  - probe outcomes per variant;
  - TLS expiry at 13 / 14 / 15 days;
  - robots search vs training;
  - llms.txt HEAD → GET fallback;
  - SSRF guard outcomes;
  - 403 / 429 / 451 / bot challenge → `checker-blocked`, never `site-unavailable`; 5xx twice and network failures → `site-unavailable` (P6);
  - TTFB = median of 3 samples;
  - the per-run request counter stops at 25 and records `partial`.
- `key-pages.test.ts`: ≤ 10, same site only, no query, ranked; the set is stable across runs with reordered links, and changes only on a failed page or a changed sitemap (recorded).
- `diff.test.ts` (table):
  - open; keep;
  - resolve only when the subject was re-checked (a page not fetched this week stays open; `structured-data-missing` needs 200 + HTML in both runs);
  - not on `unreachable` except unavailability;
  - returned after a resolved episode;
  - TTFB median needs ≥ 3 runs and the 800 ms floor;
  - structured data gone vs never present.
- `directory-links.test.ts`: catalog match per market, `.pl` list, subdomain profiles, no fetch.
- `health-job.db.test.ts`:
  - idempotent per site/week, and two workers produce one run;
  - entitlement re-check;
  - findings, summary, episodes and `notify` written in one transaction;
  - alerts opened once over 3 ticks;
  - notifier called after commit, once per run;
  - egress recorded through `recordEgressUsage`;
  - JS rendering off;
  - no engine call.
- `alerts.db.test.ts`:
  - one alert per episode; reopen = new dedupKey;
  - "seen before" from `payload.fingerprint` → `returned`;
  - the daily cap: under concurrent runs (`Promise.all`) exactly 10 markers `alert-notify:<account>:<utcDay>:<n>` are claimed. The 11th alert is written with `notify = false`. The next UTC day starts again at n = 1.
- `directory-presence.test.ts` + `dashboard/directory-presence.db.test.ts`: answers win over links; `siteLinkUrl` set; another account's health never read; the dashboard's `now` is used (a run finished after it is not read); the sample's new `linked-from-site` entry parses and the old entries are unchanged.

**6b**
- `contract-samples.test.ts`.
- `mailer.test.ts`: headers on Resend and Mock; CR/LF refused; names outside the allow-list refused.
- `monitoring-alert-email.test.ts`, `monitoring-digest-email.test.ts`:
  - en/uk/ru;
  - no answer text, entity names or cited URLs;
  - the unsubscribe headers with `token` and `kind`;
  - a visible unsubscribe link and a settings link in every body;
  - dates in the account time zone;
  - one alert email lists several alerts of one run.
- `delivery.db.test.ts`:
  - rows created with `status: 'pending'` explicitly (a row relying on the column default would read `sent`);
  - the claim query takes only `monitoring-alert` / `monitoring-digest` kinds (a seeded other-kind row stays untouched);
  - claim with lease;
  - retry backoff and ≤ 5 attempts;
  - `not-configured` → failed and retried;
  - one email per site per health run under concurrent sweeps and the fast path;
  - the sweep queues a missed run (notify = true, < 24 h, unresolved, no row) and skips `notify = false`, resolved and older alerts;
  - re-render from the rows;
  - Telegram enqueue only through the sender port.
- `digest-content.test.ts`: best ordering; "what changed" counts with the customer's question texts; "N questions with no mention"; "not enough data"; actions present and absent; new/changed first and "open since <date>".
- `digest.db.test.ts`:
  - once per ISO week per account;
  - across W53 → W01;
  - the account time zone across a DST change for displayed dates;
  - `topActionsForDigest` called for every account, also with `digestEnabled = false`;
  - `digestEnabled = false` honoured;
  - access re-checked at run time (ended subscription → `skipped: no-access`);
  - a retry re-renders with `now` = the stored week's end;
  - `skipped: no-data`.
- `unsubscribe.test.ts`:
  - RFC 8058 urlencoded POST and JSON POST, with `token` and `kind`;
  - unknown token → 200 and no change;
  - GET → 303 to `/unsubscribe?token=…&kind=…` (relative `Location`) and no change;
  - `kind` = digest / alerts / all;
  - works with `MONITORING_ENABLED` off;
  - rate limit.
- `alerts-ownership.db.test.ts`: 401 without session; a foreign account's alerts are invisible; settings are per account.

**6c**
- `NotificationSettingsScreen.test.tsx`, `UnsubscribeScreen.test.tsx` (reads `token` and `kind`), `AlertsPanel.test.tsx` (incl. `checker-blocked` wording), `LocalDirectoriesPanel.test.tsx`, `SiteDashboard.test.tsx` (not-found sample assertions).
- `nginx-spa-routes.test.ts`.
- `e2e/monitoring-notifications.spec.ts`, `e2e/monitoring-journey.spec.ts`.

**6d**
- `telegram-client.test.ts`: the token is never in logged errors, URLs or snapshots (a spy logger plus a scan of serialised errors); 429 `retry_after`.
- `link.db.test.ts`:
  - the code is ≥ 128 bits and base64url ≤ 64 characters;
  - 15-min expiry;
  - single use under concurrent `/start`;
  - a new code invalidates the old code;
  - a new code leaves the linked chat linked until consumed, then moves the link;
  - unlink; `/stop`.
- `webhook.db.test.ts`: wrong, missing or different-length secret → 401 without throwing; 401s limited per IP; non-private chat ignored; per-chat limit; 403 from Telegram → `unlinked` (`blocked`).
- `messages.test.ts`: en/uk/ru, plain text, one message per run.
- `config.test.ts` (D-C62 (a)):
  - the base URL is refused under `NODE_ENV=production` and must be loopback `http` otherwise;
  - in production the real token is never sent to a non-default base URL.
- `TelegramLinkPanel.test.tsx`.

**7a**
- `contract-samples.test.ts` (incl. `writable` and the new item fields), `action-copy.test.ts` (scan-issue titles from `RULE_TITLES`, ru fallback).
- `derive.test.ts` (table):
  - every kind from fixtures;
  - no `evidenceExcerpt` and no names in params;
  - question/page matching uk and en incl. apostrophes, uk inflection, transliterated slugs, prefix/stem;
  - the `page-for-question` gate (no readable run → none; brand mentioned → none) and its cap of 5;
  - catalog-only directories ≤ 3;
  - the pinned kind order;
  - directory evidence counts.
- `impact.test.ts`: baseline = 4 ISO weeks ending before `doneAt`; no week whose run started before `doneAt` enters "after"; null until 2 such weeks; "N weeks after"; dates and n; the baseline kept in history on reopen.
- `service.db.test.ts`:
  - refresh idempotent;
  - every status change appended to `paramsJson.history` with `at` and `evidenceRunId`;
  - `resolvedAt` = the proving check's `finishedAt`;
  - auto-resolve only on a re-checked subject (a page not re-fetched stays open; a scan issue resolves only when absent from the full list of a newer scan);
  - a disabled or removed question retires its item silently;
  - answer-dependent kinds do not reopen once done;
  - reopen of other done/resolved items when the source returns;
  - dismiss covers the current episode only;
  - throttle;
  - grant-scan issues from a seeded finished grant scan, while a void one is ignored;
  - `actionsForReport` for a past month is rebuilt from history and is unchanged by later refreshes;
  - `topActionsForDigest` ordering: new/changed first.
- `actions-ownership.db.test.ts`: 401; 404 for a foreign site, a foreign action, and an action of another site of the same account; writes refused and `writable = false` for an ended subscription.

**7b**
- `prompts.test.ts`, `validate.test.ts`:
  - FAQ bounds;
  - digits, currency, phones, emails and off-input URLs rejected;
  - `[placeholder]` accepted;
  - schema allow-list;
  - forbidden properties refused unless from input;
  - off-domain URL refused;
  - size.
- `deterministic.test.ts`: schema and llms.txt from profile + health summary; `sameAs` only from `directoryLinks`; no forbidden property; no provider call; in the site's question language.
- `generate.test.ts`: bound check (M7); fake mode reads fixtures only and never calls `createMonitoringProvider`; `reasoningMode: 'disabled'`.
- `draft-slots.db.test.ts`:
  - 12 concurrent FAQ requests → 10 slots;
  - a slot is released only when the guard released before billing (M6);
  - the key uses the account, the frozen domain and the service month;
  - markers survive the retention sweep.
- `drafts.db.test.ts`:
  - spend settled on the generation row;
  - a budget refusal → 409 and no slot;
  - a consent without OpenAI → 409;
  - kind not applicable → 409;
  - deterministic drafts cost 0 and take no slot.
- `drafts-ownership.db.test.ts`.

**7c**
- `ActionsPanel.test.tsx` (data and empty states, anchor, `writable = false` hides buttons, evidence and "open since"), `DraftDialog.test.tsx` (text-only rendering, the banner, FAQ count only).

**8a**
- `grant-capabilities.test.ts`:
  - Basic for Monitor, Complete for Pro/Agency;
  - whiteLabel only for Agency;
  - `min` request limit;
  - consent from default providers only;
  - the build-time bound check (M9).
- `grant-scan.db.test.ts`:
  - one scan per grant under two workers;
  - `purchaseId` null and the marker set; `accountId` and `siteProfileId` set; a plan outside {Basic, Complete} refused;
  - `freeCheckUsedAt` and `FreeCheckClaim` untouched;
  - a paused site is skipped;
  - a wrong-period grant is skipped;
  - an `inactive` grant in grace is deferred 24 h and runs once access is active within the same service month.
- `monthly-scan-job.db.test.ts`: `scheduled = true`; the scheduler creates the jobs; the job is done after the scan is created.
- `grant-retry.db.test.ts` (M3): budget stop → retry 409, no reservation; remaining < 98,000 → `budget-spent`; `service-cap` / `ledger-unavailable` → retry allowed; later month → 409; a retry through HTTP on `createApp` (S2).
- `run-attempt.grant-budget.test.ts` (M2, M4): reserved 98,000 micro-USD; `max_uses: 1` in the captured body; only a budget refusal reads "monthly cost limit reached".
- `worker.grant-void.db.test.ts` (M5).
- `pdf-routes.grant.test.ts` (the white-label gate; the reduced-limit label).
- `ai-factory.db.test.ts` (M1, M2 clamp order; `google` never searches).

**8b**
- `contract-samples.test.ts` (incl. `scanId`, `reportPath`, `partialReason`, `requestLimit`).
- `monthly-report.db.test.ts`:
  - the D-C65 pin: as-of numbers and the PDF stay identical after each of these, made after the month end:
    - later weeks added;
    - a question edited, disabled or deleted;
    - a later tier change;
    - a later site pause;
    - a consent change;
    - an action resolved;
    - a health run;
  - a re-download months later is identical;
  - monthly observations labelled;
  - grant summary incl. Partial (budget only), listed for Monitor too;
  - a void month → `REPORT_VOID`.
- `monthly-pdf.test.ts`:
  - the page and size limits;
  - the canary string absent;
  - cited URLs only http(s), ≤ 200 characters and printed as text;
  - entity names capped near 80 characters with control and bidi characters stripped;
  - the headline label "4 ISO weeks ending <date>" with weekly points;
  - no current usage or limits;
  - en/uk/ru.
- `reports-ownership.db.test.ts`: 401; 404 foreign; 403 not in plan.
- `report-branding.db.test.ts` (last commit): Agency branded, Pro plain (FluxRadar standard cover) with enabled branding, filename.

**8c**
- `ReportsScreen.test.tsx` (Monitor: scans listed and linked, upsell for the PDF only), `MonitoredSitesScreen.test.tsx` (the site-limit link for Agency only).
- `e2e/monitoring-agency.spec.ts`.

### 6.2 Check chain per work package

Every work package goes through verify → review → design (UI only), with at most three fix rounds; after that the item is blocked with an honest note. Each package gets live QA once its last work package is merged.

| Id | Verify (scoped) | Review | Design |
|---|---|---|---|
| 678-0 | §6.1 678-0 files; `index.ts` ≤ 893 lines | Sonnet: stubs fail-closed, nothing reachable spends or sends, only the pinned reads hold logic | chip spot check |
| 6a | `monitoring/health`, `alerts/alerts*`, `sources/directory-presence*`, `dashboard/directory-presence*` | **Opus**: SSRF, crawl scope, episode logic, cap | — |
| 6b | `monitoring/alerts`, `email/mailer*`, `email/monitoring-*` | **Opus**: public unsubscribe (works with the flag off, GET never acts), ownership, content limits, header injection, outbox status and claim filter | — |
| 6c | web `src/monitoring` notifications files, `SiteDashboard.test.tsx`, nginx test, both e2e specs | Sonnet: truthful states, no PII in URLs, §3 I copy | yes (settings, unsubscribe page, alerts panel, linked directories) |
| 6d | `monitoring/telegram`, `config.test.ts` | **Opus**: public webhook (hashed compare, 401 limit), link codes, token never logged or sent to a non-default base URL in production | yes (link panel) |
| 7a | `monitoring/actions` | **Opus**: ownership, no answer text or names, refresh and resolve semantics, history, ranking, §3 I copy | — |
| 7b | `monitoring/drafts` | **Opus**: money (FAQ slots, ledger, bound check), output validation, deterministic drafts, §3 I copy | — |
| 7c | web actions files, `monitoring-dashboard.css` | Sonnet: §3 I copy | yes (actions panel inside the dashboard at 360/768/1440, empty and data states, draft dialog with its banner; the status chip rechecked here) |
| 8a | `monitoring/monthly`, `monitoring/grants`, `ai-factory.db`, the three orchestrator/export test files | **Opus**: money (M1–M5, M9; clamp order), access (D-C6), Free path untouched | — |
| 8b | `monitoring/reports` | **Opus**: access, branding gate, PDF content, the D-C65 pin, §3 I copy | — |
| 8c | web reports files, e2e spec | Sonnet | yes (reports screen, Monitor upsell, first-report state, Agency 10 sites) |

- **Integration items found in wave-2 reviews (2026-12-24):** `scheduler/timers.ts` passes `graceDays: env.graceDays` to the notification deps; `retention.ts` purges monitoring email rows in `failed`/`skipped` older than 90 days; `monitoring-disabled.integration.test.ts` tightened to exactly 200/303; the scheduler emergency stop (also monitoring off, or scan models over the grant budgets) holds queued and interrupted grant scans unclaimed — no crawl, no AI call, no grant used — until an API process that may spend for them starts (INT-7, `holdGrantScans`; recorded in OWNER-QUEUE 27 and the runbook line).

### 6.3 Live QA (local harness, fake providers, synthetic data)

Common setup:
- local Postgres; `monitoring-qa-seed.ts --now <t>`;
- `monitoring-fixture-site.ts --port 4020`;
- `MONITORING_ENABLED=true MONITORING_PROVIDERS=fake MONITORING_QA_ORIGIN_MAP=<seeded domains>=http://127.0.0.1:4020 FLUXRADAR_ENABLE_MOCK_EMAIL=true`.

Evidence goes in `docs/monitoring/evidence/p6|p7|p8|p678/`.

**Package 6** (after 6c; Telegram scenarios after 6d):
1. **Health over time.** `qa-clock --weeks 6 --dump-mail <dir>` on the Pro account:
   - week 1 `ok` (no alert);
   - week 2 variant `robots-block` → one alert email for the run (uk for the uk account) with the unsubscribe headers (`token`, `kind`), a visible unsubscribe link and a settings link;
   - week 3 the same → no second email;
   - week 4 `ok` → resolved;
   - week 5 `robots-block` → new episode "came back".
2. **Unavailable, blocked, speed, markup.**
   - `down` → `site-unavailable`;
   - `blocked-403` → `checker-blocked` with its wording, never "unavailable";
   - `slow`, after ≥ 3 baseline runs → `ttfb-regressed` with the egress location;
   - `no-markup` → `structured-data-missing`.
   - Two alerts in one run → one email listing both.
3. **Alert cap.** Many sites flipping at once → ≤ 10 notified alerts that day (count the `alert-notify:` markers); the rest have `notify = false` and are listed in the digest.
4. **Digest.** Exactly one per account per ISO week, on Monday 12:00 UTC:
   - best questions, "what changed" and "N questions with no mention";
   - the action section (empty until 7a);
   - dates in the account's time zone;
   - an account with no finished run gets none;
   - an account with the digest off still has its actions refreshed.
5. **Unsubscribe.**
   - `curl -X POST -d 'List-Unsubscribe=One-Click' '<api>/monitoring/unsubscribe?token=…&kind=digest'` → 200, `digestEnabled = false`, no digest the next week.
   - The public `/unsubscribe?token=…&kind=…` page in the browser, signed out.
   - An unknown token → 200 with no change.
   - GET → 303 to the web page, no change.
   - With `MONITORING_ENABLED` off, the POST still works.
6. **Retry.** Run without mock email (the not-configured mailer) → rows `failed`. Enable mock email → the next sweep sends once.
7. **Directory link.** The fixture home links to a directory profile → the dashboard shows "Linked from your site".
8. **Ownership.** 404s through the real API for another account's alerts and settings.
9. **Kill switch.** With the flag off, every new route is 404, except the unsubscribe POST (D-C61 (a)).
10. **Telegram** (6d; D-C62 (a)):
    - `fake-telegram-server.ts` (bound to 127.0.0.1) + `--send-start <code>` → linked;
    - the next run's alerts arrive as one message, recorded by the fake server in the account language;
    - `--block` → the next send unlinks;
    - a wrong secret → 401; repeated 401s from one IP → 429;
    - the token is absent from all logs (`grep` of API stdout).

**Package 7** (after 7b, and after 6a and 8a are merged):
1. Real health findings (package 6's handler on the fixture variants), a finished grant scan (8a's, drained), directory gaps and a question with no matching page. The actions list shows each kind with source, date and evidence, in the pinned order. A `fix-scan-issue` links to the scan's issues.
2. Impact and episodes:
   - Mark done → `qa-clock` 2 more weeks → "2 weeks after" with both dates and n. No pre-`doneAt` week is in "after".
   - Dismiss stays dismissed while the source stays.
   - Fix the fixture (`ok`) → the item reads resolved, dated by the run's finish.
   - Break it again → reopened, and the old baseline is kept in history.
   - Disable the question of a `page-for-question` → the item is retired, never shown as fixed.
3. Drafts (fake):
   - schema and llms.txt built with no provider call and no slot;
   - FAQ generated and validated, with `[placeholder]` for missing facts;
   - the 11th FAQ draft in the month → 409 with the next month's date;
   - the spend is visible on the `generation` budget row;
   - the banner "Draft: check every fact before publishing" is shown;
   - a brand name with `<script>` shows as text.
4. Ownership 404s; writes refused and buttons hidden for a cancelled subscription.

**Package 8** (after 8c):
1. `qa-clock --weeks 6 --drain-scans` across a service-month boundary on Monitor, Pro and Agency:
   - one grant scan per site per service month (Basic / Complete);
   - `purchaseId` null;
   - `freeCheckUsedAt` untouched;
   - the scan reads the fixture site with mock providers;
   - settled spend ≤ the grant budget;
   - the scan report and PDF show the reduced-limit label.
2. Lower one grant's budget in the local DB → the scan ends Partial, "monthly cost limit reached". `/scans/:id/retry` → 409. The next month, the old grant's retry → 409.
3. A refund event through `send-creem-event.ts` → the grant is void, its queued scan is Cancelled, and the month's report → `REPORT_VOID`.
4. Reports:
   - Monitor sees its monthly scans listed and linked, and the upsell for the PDF only;
   - Pro downloads a plain PDF (FluxRadar standard cover) even with an enabled branding row;
   - **Agency, 10 sites:** branded PDF for each of 3 sampled sites, screenshots (the brief's Done item).
   - `pdftotext` of each PDF lacks the fake-answer canary string, shows "4 ISO weeks ending <date>", and has no current usage or limits.
5. Ownership 404s through the real API.

**678 integration** (after all merges). One developer step makes exactly these cross-package changes; it may edit frozen files for them only:
1. `SiteDashboard.tsx` and `dashboard-copy*.ts`: the headline `zeroNextStep` link targets the actions panel (`#monitoring-actions`), which exists only after 7c.
2. The web scan report shows the grant-scan reduced-limit label (D-C66). 8a puts the label in the PDF only, because no work package owns the web report. The developer adds it where the report shows its plan line (`apps/web/src/PrintReport.tsx` or the screen beside it) and adds the field to the report response the web reads.
3. `docs/monitoring/COSTS.md` §10: a line for health egress and grant-scan egress (both recorded through `recordEgressUsage`).
4. Any wiring gap found when the real modules meet: the real `topActionsForDigest` in the digest, the real `draftAvailability` in the actions list, and the one Telegram sender in both notifier and sweeps.

Then verify on the merged branch, review, and QA of these cross-package flows:
- the digest shows the real top 3 actions, new/changed first;
- a health finding opens an alert and a `fix-health` action, and both resolve on the same re-check rule;
- a grant scan's issues become `fix-scan-issue` actions that link to the scan's issues;
- the PDF lists the month's actions as of month end;
- the directory link both shows on the dashboard and resolves an `appear-in-directory` action;
- the grant-scan retry through HTTP after a budget stop is 409 on the real `createApp`;
- `index.ts` is still ≤ 893 lines.

**Not measured** (marked in QA-REPORT with the reason):
- real Telegram delivery (unless the owner provides a test bot);
- real email delivery (Resend) and inbox rendering, incl. Gmail's one-click unsubscribe button and whether Resend's DKIM signature covers `List-Unsubscribe` (OWNER-QUEUE);
- real provider answers in drafts and grant scans;
- real TLS expiry of a public host (unit-tested only: the fixture is loopback http);
- real Creem refund events;
- crawl egress through the production proxy.

## 7. Decisions (ruled by the plan council, 2026-12-24)

Every decision below is **RULED**. The council was unanimous, and the options it did not take are listed for the record. The plan sections already reflect each ruling. PLAN.md §3 points here for D-C58…D-C69.

**D-C58 How shared files are split. RULED (a): the 678-0 scaffold.**
- Options: (a) one scaffold changes every shared file once and pins the interfaces as stubs; (b) first-commit hand-overs; (c) packages one after another.
- Council addition: the scaffold also carries the seams S1–S7:
  - `frontendOrigin` in `MonitoringEnv`;
  - one Telegram sender for notifier and sweeps;
  - `grantScanWorkerDeps` spread into both `WorkerDeps` through the named helper `monitoring/server-wiring.ts`, so `index.ts` does not grow;
  - the `drafts/availability.ts` stub;
  - action history fields in Interface C;
  - `latestHealthRun(db, siteId, { asOf, readable? })` and `openHealthFindings`;
  - `token` / `kind` unsubscribe keys with no proxy configuration change;
  - the always-shown "Monthly reports" link.
- *Why:* six files are shared by two or three packages. One short serial step gives three parallel developers disjoint paths.

**D-C59 When the action list is derived. RULED (a): lazily, throttled.**
- Options: (a) on list, digest and PDF reads, throttled per site to 10 min; (b) hooks in other packages' handlers; (c) a fifth job kind.
- Council additions:
  - every status change is timestamped in `paramsJson.history` as `[{ status, at, evidenceRunId? }]`;
  - evidence dates are stored, with `resolvedAt` = the `finishedAt` of the check that proved the fix;
  - 6b calls `topActionsForDigest` for every account weekly, even with the digest off, so the refresh happens;
  - `actionsForReport` rebuilds a past month from the history and never refreshes it.
- *Why:* (b) breaks disjoint files, and (c) changes the queue kinds and the parity test.

**D-C60 What raises an alert. RULED (a): health findings only.**
- Options: (a) health kinds only; (b) plus a visibility-trend alert; (c) plus a budget-stop alert.
- The alerting kinds are every health kind except `page-rule` and `llms-txt-missing`. That includes the new `checker-blocked` (P6), which is a warning. Visibility changes go in the weekly digest.
- *Why:* the brief lists alerts under site health. A trend flip is in the digest a few days later.

**D-C61 Unsubscribe while `MONITORING_ENABLED=false`. RULED (a): the POST works with monitoring off.**
- Options: (a) mount only `POST /monitoring/unsubscribe` outside the flag; (b) everything 404s.
- Council conditions:
  - POST only, 200 for any well-formed token;
  - no GET changes state (the API GET answers 303 to the web page);
  - mounted after `express.json`, before `notFoundHandler`, outside `if (monitoring.enabled)`;
  - the PR body records the departure from the brief's literal "monitoring routes 404" test.
- *Why:* an opt-out must keep working if the owner turns the flag off after a digest went out. RFC 8058 and bulk-sender rules expect the link to work.

**D-C62 Telegram evidence in QA. RULED (a): a dev-only base URL and a fake server.**
- Options: (a) `MONITORING_TELEGRAM_API_BASE_URL` plus `scripts/fake-telegram-server.ts`; (b) injected client only, live QA "not measured".
- Council conditions:
  - loopback `http` only;
  - refused under `NODE_ENV=production`;
  - the fake server binds `127.0.0.1`;
  - a test proves the real token never goes to a non-default base URL in production.
- *Why:* the link → alert → block → unlink path runs end to end through the real webhook code at no cost.

**D-C63 Names outside the app. RULED (a).**
- Options: (a) names and cited URLs in the PDF only; (b) names everywhere; (c) no names outside the app.
- Council additions:
  - PDF entity names are capped at about 80 characters, with control and bidi characters stripped;
  - cited URLs are printed as text, not links;
  - email and Telegram carry no entity names and no cited URLs, only app links.
- *Why:* it keeps D-C13 for notifications and keeps the agency PDF useful.

**D-C64 Which months have a report. RULED (a): finished service months only** (last 12), with "first report on <date>" before the first month ends.
- Option not taken: (b) a month-to-date report.
- *Why:* a month-end report is stable and matches the grant scan's completion.

**D-C65 Where report numbers come from. RULED (a): `createDashboardService` with `now` = month end.**
- Option not taken: (b) a separate aggregation.
- Council addition: the pin test must show the report unchanged after each of these, made after the month end:
  - question edit, disable or delete;
  - a later tier change;
  - a later site pause;
  - a consent change;
  - an action resolved;
  - a health run.
- A re-download months later is identical in content. Current usage and limits are never in the PDF.
- The fallback stays: 8b moves to (b) inside its own files if the pin cannot pass.

**D-C66 Grant-scan request caps. RULED (b): clamp to 1 search and 0 reasoning.**
- Option not taken: (a) clamp searches only ($0.138 per Claude request).
- Council conditions (M-B1):
  - the clamp wraps the spend guard **from outside**: `guardGrantScanProvider` returns `GrantScanCapsProvider(withSpendGuard(inner))`;
  - M2 asserts a reserved amount of 98,000 micro-USD and the request body `max_uses: 1`;
  - the grant-scan report and its PDF carry the visible label "Subscription monthly scan: up to N assistant requests, 1 search each".
- *Why:* COSTS §3 and owner item 5 were costed at $0.098. The effect on answer quality goes to owner item 18's first-month review.

**D-C67 Grant-scan AI request limit. RULED (a): `min(plan aiRequestLimit, grant.aiRequestLimit)`** (Basic 50, Complete 100).
- Option not taken: (b) always 100.
- *Why:* the brief means a reduced limit versus the one-time scan.

**D-C68 The `AgencyExtraSites` placeholder. RULED (a): delete it.** 8c adds an "Add extra sites" link for Agency at the site limit.
- Option not taken: (b) a separate panel.
- *Why:* 2c already ships the extra-sites checkout.

**D-C69 What a draft slot counts. RULED (a), with conditions.**
- Option not taken: (b) count only successful drafts.
- Conditions:
  - the slot is claimed before the call;
  - it is kept whenever the call may have cost money;
  - it is released only when the guard released the reservation (pre-billing);
  - markers use the marker pattern (`status = 'done'`, `finishedAt = null`), so retention never frees them;
  - slots are keyed by frozen domain: `draft-slot:<accountId>:<domain>:<serviceMonth>:<n>`.
- With P5, only FAQ drafts use slots. Schema and llms.txt drafts are deterministic and free.
- *Why:* it mirrors D-C52, and the slots are the customer-visible "10 per month".

**Orchestrator ruling on the open fork: grant retry after a budget stop (M-B2).**
- 8a owns `apps/api/src/monitoring/grants/grant-access.ts`, which is now in its literal paths.
- `grantWorkDenial` returns `budget-spent` when `budget − committed` is below the grant's clamped per-request bound (98,000 micro-USD). So "retry after a budget stop → 409, no spend" holds.
- Only a `budget` refusal on the grant or account row reads "monthly cost limit reached". `service-cap` and `ledger-unavailable` read "paused, retry later", and retry stays allowed.

**Other rulings recorded with the amendment:**
- Live QA of package 7 runs after 6a and 8a merge, so 7a needs no seed script.
- A grant skipped as inactive during grace is deferred and re-checked daily. It runs once access is active within the same service month.
- A new Telegram code does not unlink a linked chat until it is consumed.
- Alert email and Telegram go out once per site per health run, listing that run's notified alerts.
- Interface C pins both `actionTitle` and `actionDescription`. The digest uses titles only.
- The PDF without a brand for Pro is the FluxRadar standard cover.
- The COSTS §10 egress line is written in the 678 integration step.

### D-C70 (orchestrator ruling, 2026-12-24, after the 7a re-review): a month's report is final 7 days after the month ends

Problem: action history is evidence-dated (D-C59), so a refresh after the month end can write an entry dated inside a finished month (a closing run on Jan 30 noticed on Feb 3), and a past-month PDF could differ between two downloads (breaks the D-C65 pin). Ruling (the most cautious option that keeps both honesty and stability):
- Every history entry also stores `recordedAt` (when it was written).
- A month's report (PDF and the reports screen) becomes available on month end + 7 days ("final"); before that the month shows as "being finalised". The weekly digest refresh and weekly health runs guarantee evidence dated in the month is recorded within that window.
- `actionsForReport` for a finished month uses only entries with `at` inside the month AND `recordedAt <= month end + 7 days`; later-recorded entries never change that month.
- Rank-relevant params (`citations`, `daysLeft`, `question`, `priority`) are snapshotted into each open/reopen entry; a past month ranks and renders from the snapshot, never from current params.
- 8b's pin test downloads a final month twice with refreshes, health runs, question edits and an action resolved in between and asserts identical bytes. 8c shows "final on <date>" for the most recent month.

### 7a carry-overs (7a re-review, 2026-12-24; 7a merged at approve-with-changes, no blocking)

- **For 8b's brief:** `actionsForReport(…, { start, end })` and `monthFinalAt(end)` / `isMonthFinal(end, now)` take `end` as the LAST INCLUDED instant (next service-month start − 1 ms); 8b passes that same Date everywhere (never the exclusive next start). Interface H's report response carries `finalAt` (ISO) so 8c never imports API code. The D-C65 pin test runs after `monthFinalAt` (or with the PDF gated), because evidence dated in the month and recorded within 7 days legitimately changes it. `actionDescription` needs `status`; dismissed items are never listed in the PDF.
- **For the 678 integration step (§6.3):** (1) store `params` on an open/reopen history entry only when they differ from the last stored snapshot, and cap reopen spam (history growth); (2) the digest's "new or changed" uses `max(at, recordedAt)` so a reopen dated by an older first sighting is still flagged; (3) once 6a produces `linked-from-site`, an OPEN directory item keeps deriving its candidate (params refresh) instead of sticking open with a frozen count — test on the merged result.

### D-C72 (orchestrator ruling, 2026-12-24): 7c may adjust one frozen test assertion

`ActionsPanel` fetches its own list, so the dashboard now makes two requests. 7c edits ONLY the request-paths assertion in `apps/web/src/monitoring/SiteDashboard.test.tsx` (~line 95): order-independent, including `/monitoring/sites/<id>/actions`.

### 7c carry-overs for the 678 integration step (7c review, 2026-12-24)

- In-app navigation from an action to its monthly-scan issue: the SPA opens scans through `screen` state, `/scans/<id>/issues` is the API's JSON route. Add an `onOpenScan(scanId)` path (SiteDashboard → ActionsPanel) and turn the plain-text pointer back into a button.
- Dismissed items use the present-tense description in both the API (`actions/action-copy.ts`) and the web (`actions-copy.ts`); decide one wording and change both.
- `apps/web/src/monitoring/actions-copy.ts` mirrors API wording by hand: add a cross-check test (same plurals and phrases for a fixed sample) to stop drift.
- From the 7c round-2 verify: a test for a 404 with a code other than NOT_FOUND on an item command in ActionsPanel (the mapping at ActionsPanel.tsx ~428 is right but untested).
- L2 (ru scan-issue titles fall back to uk) follows `report-language.ts`; left to the owner, OWNER-QUEUE 30.

### 8a carry-overs for the 678 integration step (8a final review, 2026-12-24; 8a approved, no blocking)

- A held AND short account row must read as `budget-spent` / short (budget > safeguard): compute cap − committed before the held check in `grants/grant-access.ts` (~83) and `monthly/monthly-scan-job.ts` (~181); add held+short cases to `grant-access.test.ts` and `monthly-scan-account-budget.db.test.ts`.
- Comment fixes: `orchestrator/worker.ts` ~611-615 (the ledger does not check period or subscription; spend is bounded by the grant's own budget), `grant-access.ts` ~65 ("(or is blocked)").
- Tests/cleanup from the 8a final verify: a `grantWorkDenial` test with budgets loaded, a held row and a past service month (must answer `wrong-period`/inactive, not paused); remove the dead `account-blocked` branch in the monthly handler (it loads no budgets) or load budgets there.
- The handler's "no row" reading (`monthly-scan-job.ts` ~181) should match report-access (spent).

### D-C71 (orchestrator ruling, 2026-12-24, after the 8a re-review): a cost-safeguard hold is its own reason and never promises a retry

After a per-request bound violation the account's grant-scan budget is held until the owner reviews it. Ruling:
- Grant stop reasons are `budget` > `safeguard` > `paused` (worst wins). `safeguard` wording: "paused by our cost safeguard while we review it" — no retry promise, no "not charged" claim.
- Retry and process of a grant scan on a held account answer their own 409 (`MONITORING_GRANT_PAUSED`: "this monthly scan is paused by our cost safeguard while we review it; it can run again this month once the review is done"); `budget-spent` stays for a row that is really short.
- The monthly handler defers (grace re-check interval) instead of skipping while the row is held, so clearing the row brings the month's scans back; after the service month it skips as `wrong-period`.
- A `paused` stop whose retry would be refused is escalated to the refusing reason's wording at the end of the attempt.
- Interface H stays `partialReason: 'budget' | null` (the monitoring-results contract is frozen): 8b maps every other marker to null, and report/dashboard copy for a null-reason Partial never promises a retry.
- `apps/api/src/billing/report-access.ts` is accepted into 8a's owned paths (grant-scan include only); the budget rule lives once in `costs/period-budget-rows.ts` (no second copy).

- **D-C73 (orchestrator, 2026-12-25):** 7c fix round 3 may change only `FOCUSABLE` in `apps/web/src/use-modal-dialog.ts` (add `textarea:not([disabled])`, plus input/select/[tabindex] if equally safe), because Shift+Tab from the draft textarea left the modal. The hook is shared by Integrations, ReportBrandingPanel and DowngradeKeepDialog; the change only widens the trap, and their tests must stay green. Why: a modal that leaks focus fails keyboard use; fixing it in the one shared place is smaller and safer than a 7c-local trap.

- **D-C74 (orchestrator, 2026-12-25):** 6a fix round 2 may edit `pageLeftKeySet` in `apps/api/src/monitoring/actions/derive.ts` (7a, merged) and its tests, through one helper exported from `health/summary.ts` (a page finding is retired when the latest readable summary has `keyPages` and its url is neither `checkedUrl` nor in `keyPages`; the 20-run change window stays only as the fallback without `keyPages`). Why: the rule lives in 6a's summary, and a window-based reading reopens a retired action after ~20 weeks and strands it after retention (6a re-review B-1); one shared helper keeps 7a, alerts and 8b in step.
- **6a re-review carry-overs for §6.3:** expose `retired` in `AlertView`/`readAlertPayload` or hide/relabel retired alerts so the UI never calls them fixed (6b/6c seam); `openingDetails` falls back to the latest occurrence after retention (documented limit).

- **D-C75 (orchestrator, 2026-12-25, 8b review):** (a) a Failed or Cancelled grant scan is its own status `failed` in Interface H; the PDF prints "the scan could not read the site this month; see the scan report" and no issue counts. (b) The report list shows only months whose whole evidence window is inside retention (start >= now - 365 days), so a listed final month never loses sections and the D-C65 pin holds for every listed month. (c) Branding: `grant !== null ? grant.whiteLabel : frozenTier === 'Agency'`, AND `ReportBranding.enabled`. (d) The as-of reader throws on every read it does not pin, and treats `updateManyAndReturn` as a write. (e) Branding landed inside the 8b commit; cutting it (cut item 4) is a revert of those lines, accepted. Why: no false reassurance from a scan that read nothing; a "final" month must stay final; one branding rule for both PDFs; the pin must fail loudly when the dashboard reads something new.
- **8b carry-overs for §6.3:** record the effective grant request limit at attempt time (beside `grantStop` in the scan metadata) and print that in both PDFs, falling back to today's computed minimum for older rows; `siteAsOf` knows only the latest `pausedAt` (documented edge); 8c copy says "ready on <finalAt>" and suppresses the grant line for a void month.

- **6a final review carry-overs for §6.3 (2026-12-25, approve-with-changes):** (1, do first) a retired HEALTH item reopens only on new evidence: in actions/service.ts ~278 require `candidate.lastSeenAt > closedAt` for HEALTH_KINDS; then derive's in-set fallback is needed only without `keyPages`; DB test: drop, return, next read 503/challenge → stays retired. (2) Health crawls limit child sitemaps (e.g. ≤ 3) or read home and seeds before sitemaps, so a large sitemap index cannot starve the key pages. (3) structured-data comparison per URL against the latest previous run where that page was 200 + HTML. (4) A run is partial when any key page was a bot challenge or stopped by our redirect cap. (5) Wider challenge markers (DDoS-Guard and similar).

- **8b final review carry-overs for §6.3 (2026-12-25, approve-with-changes):** (1) a paused site's report anchors on its last finished week, which can predate retention: measure the evidence window from the earliest week the report actually reads and answer 404 / skip the month like the list does; (2) drop `health` from the report's retention minimum or comment why; (3) contract docs: "at most 12 months, only months whose evidence retention still keeps" and the D-C75c branding rule; (4) the as-of reader header says raw SQL passes through (or pin `$queryRaw`); (5) verify a failed grant scan's job always ends `Done`, else treat a finished job as ready in grant-summary; (6) a deleted grant scan with a kept grant row reads "no longer kept", not "not run"; (7) for 8c: refresh the list on a 404 download, never promise 12 months, a void month's failed scan has no report path, a non-void Cancelled scan wording.

- **D-C76 (orchestrator, 2026-12-25, 6c review):** 6c may edit `apps/web/src/main.tsx` so that on `/unsubscribe` it sets `<meta name="referrer" content="no-referrer">` synchronously and starts no analytics (Plausible, Google tag) before the first render, and may add `/unsubscribe` to the `$private_page_robots` map in `deploy/nginx.conf`. A customer on UTC keeps UTC selected; a "Use my browser's zone (<zone>)" button offers the browser zone. Why: the token left in the Referer of the first same-origin script request and was forwarded to plausible.io; and a silent zone change on Save misleads. Caddy changes (strip Referer to Plausible, per-path Referrer-Policy, log filter) are OWNER-QUEUE 32.

- **D-C77 (orchestrator, 2026-12-25):** 7b may change only the `draftKinds` assertion of `apps/api/src/monitoring/actions/service.db.test.ts` (~384) from `['schema']` to `['faq', 'schema']`, because the stub said drafts were unavailable and real drafts now offer FAQ. Accepted 7b deviations: FAQ calls use `runAiRequest` + `withSpendGuard` as questions/generate.ts does (`sendThroughRoad` lives in the frozen runs/ and knows only run budgets); drafts only for open or done items; FAQ in grace answers 409 MONITORING_IN_GRACE while free drafts still work; GET returns `{ items }`.

- **D-C78 (orchestrator, 2026-12-25, 7b review):** FAQ draft slots stay per frozen domain while money stays capped per account by the generation budget row. A Pro or Agency account that keeps adding new domains gets ten new slots each time, but cannot spend past the account row; drafts on churned domains may use up generation money the other sites would have used. Accepted for launch: the row is the money cap the 30% rule rests on, and site replacement is already rate-limited. Spelled-out numbers and addresses ("fifteen years", "rival dot com") are a known validator gap covered by the "check every fact" banner of the draft dialog.

- **D-C79 (orchestrator, 2026-12-25, 7b re-verify):** the generation-budget opening in `generation-money.ts` (`openGenerationMoney`) races on the first spend of a billing period: `provisionPeriodBudgets` creates the `generation` row with cap 0 and `openServiceMonth` raises the cap in a later transaction, so a concurrent reserve that sees the row skips opening and is refused as spent. No money or slot is lost (the refusal releases the slot and counts nothing), but a paying customer can be told "monthly limit reached" at the start of a month. 7b only warms the budget in its concurrency test; the ledger fix (create the row with its cap in the same transaction, or re-open and re-read before refusing) belongs to the §6.3 integration step, with a db test of 12 concurrent first spends.

- **D-C80 (orchestrator, 2026-12-25, 6d review):** 6d merges the working branch before its fix round and may then edit `apps/web/src/monitoring/NotificationSettingsScreen.tsx` and its test so the settings screen passes `status={settings.telegram}` and `onStatusChange` to `TelegramLinkPanel` (one source of truth, no second GET). 6d may add `apps/api/scripts/telegram-set-webhook.ts`, an owner-run script that reads the token and secret from env, prints nothing secret, and calls `setWebhook` with `allowed_updates: ['message']`. Accepted as PR notes, not code: the shared limiter can be crowded by rotating IPv6 addresses (same as registration and support today); the production refusal of the API base URL depends on `NODE_ENV=production`; an account that is not linked gets no Telegram row, so a run is offered again for 24 hours and a person who links within that time may get a day-old alert.

- **D-C81 (orchestrator, 2026-12-25): the 678 integration step runs as three packages, never two on the same files.** **INT-1 (API core)**: actions/** except `actions/action-copy.ts`, health/**, drafts/**, costs/** and the generation ledger (D-C79 fix + 12-concurrent db test, then the `it.fails` in draft-slots.db.test.ts becomes a normal test), grants/** and `monthly/monthly-scan-job.ts` (8a carry-overs except the worker.ts comment), the 7a, 6a final-review and 7b API carry-overs, the wiring gaps (real `topActionsForDigest` in the digest, real `draftAvailability` in the actions list), the wave-2 integration items (graceDays to notification deps, retention purge of failed/skipped email rows, kill-switch test), `COSTS.md` §10. It owns the only schema/migration slot of the step if one is needed. **INT-2 (web, reports, copy)**: apps/web/** except the Telegram files, reports/** and both PDFs, `packages/contracts/**`, alerts/** (retired alerts never read as fixed), `actions/action-copy.ts` with `apps/web/src/monitoring/actions-copy.ts` and a cross-check test (one wording for dismissed items and for the crawler term), `orchestrator/worker.ts` (comment fix and the effective grant request limit recorded at attempt time, printed in both PDFs), the 6c, 7c, 8b, 8c and 7b web carry-overs, the dashboard `zeroNextStep` link, D-C66 reduced-limit label in the web scan report, `displayTimeZone` in Interface H. **INT-3 (after 6d merges)**: one Telegram sender in notifier and sweeps, the Telegram QA scenario, then the cross-package QA of §6.3 on the merged branch. Why: the carry-overs span about forty files; one developer step would exceed the context of one worker and hide regressions, while a split by area keeps every file with one owner and lets two packages run while 6d finishes.

## 8. Risks and the cut plan

| Risk | Effect | Handling |
|---|---|---|
| The scaffold (678-0) grows logic | parallel waves wait on a big serial step | 678-0 holds stubs and wiring only (40 small paths, no handler logic; the only logic is the two pinned health reads and `subjectRechecked`); its review rejects anything else |
| `index.ts` (893 lines) grows past the file-size rule | file-size rule | the monitoring wiring moves into `monitoring/server-wiring.ts`; the diff check asserts ≤ 893 lines |
| `dashboard/service.ts` (706 lines) nears 800 | file-size rule | 6a adds one call (≤ 15 lines); the merge logic lives in `sources/directory-presence.ts` |
| As-of dashboard leaks later weeks into a past report | wrong month numbers | D-C65 pin test; fallback (b) inside 8b's files |
| Grant scans end Partial too often at $1.20/$1.30 | weaker monthly scan | D-C66 (b); the first-month actuals review (owner item 18); headroom Monitor $0.58, Pro $1.17, Agency $12.35 (COSTS §6) |
| Grant-scan bounds are not covered by the paid capture (owner item 23) | an unverified multi-step input assumption | grant USD budget + bound-violation alert; owner note under item 23 |
| `gpt-6-luna` reasons by default on drafts | actual above bound → bound-violation alert | `maxReasoningUnits` 0 and reasoning effort low on the request; the alert blocks the row; the bound check at build |
| Alert storm (many sites, flaky host) | email or Telegram flood, Resend volume | episode dedup; 2-attempt unavailability rule; ≤ 10 notified alerts per account per UTC day via atomic markers; one email per site per health run; the rest in the digest |
| False "unavailable" from the egress proxy | wrong alert | two attempts 30 s apart; an `unreachable` run resolves nothing else; the proxy health is already monitored (`crawl-egress-health.ts`) |
| Health crawl blocked by the client's WAF | a false "unavailable" | 403/429/451 and bot challenges are `checker-blocked` (warning), never `site-unavailable` (P6), shown with the status code; the alert opens once and is not re-sent |
| A Telegram token leak through an error path | secret exposure | client-only URL building; serialised-error scan test; Opus review |
| Unsubscribe link prefetch by scanners | unwanted opt-out | GET never acts; POST only |
| Flaky frontend focus tests under load (seen in 2c/2d/5) | CI reruns | new web tests await focus changes, never timers; at most one `gh run rerun --failed` per PR policy |
| Three developers plus checks exceed the slot count | stalls | the strict priority order in §1; drafts and Telegram last |

**Cut plan** (only if the schedule or three failed fix rounds force it; bottom-up):

1. **FAQ drafts (7b's model part).**
   - Not merged at all: the `drafts/routes.ts` and `drafts/availability.ts` stubs stay, `draftsAvailable` is false, and 7c hides the button.
   - Merged: FAQ leaves every `draftKinds` behind a cut flag added at that moment. The deterministic schema and llms.txt drafts stay.
   - Goes to the PR's "Not finished".
2. **Niche templates.** Package 4, already shipped; not cut here.
3. **Telegram (6d).** Not merged: the `sender.ts` stub returns null, settings report `configured: false`, and the panel renders nothing. Email alerts keep working.
4. **Agency branding.** 8b's last commit is not merged. Every PDF is plain, and the Agency QA scenario is marked "plain PDF; branding not finished".

Never cut: 678-0, 6a, 6b, 6c (email alerts, digest, unsubscribe), 7a and 7c (action list), 8a (grant scans), the plain PDF (8b) and 8c. A work package that stays blocked after three fix rounds is recorded as blocked with an honest note. It does not move the cut line on its own.

### 6c carry-overs (for §6.3)

- `apps/web/src/monitoring/actions-copy.ts` still says "AI crawlers" for the robots finding; the alerts panel says "assistant crawlers". Use one term in both (en/uk/ru).
- `offeredBrowserZone` (alerts-api.ts ~259): treat `Etc/UTC` and `GMT` as UTC so no "Use my browser's zone (Etc/UTC)" offer appears.
- Reloading `/unsubscribe` after a successful unsubscribe shows "This unsubscribe link is not valid."; a softer line for a bare `/unsubscribe` is optional.

### 8c carry-overs (for §6.3)

- Interface H carries no display time zone; the reports screen shows dates in the browser zone, so a month starting near midnight UTC can show a day different from its period key or the PDF. Add `displayTimeZone` to the list (as actions and alerts have) or format the screen and the PDF in one zone.
- The subscription screen has no anchor for the extra-sites panel; the Agency "Add extra sites" link lands at the top of the page.
- The scan-report PDF download in `apps/web/src/Report.tsx` (~786 `saveBlob`, ~795 `download`) revokes the object URL right after `click()`, the iOS Safari failure fixed for monthly reports in 8c. Keep the URL for a minute there too.
- Reports screen state (8c re-review 2): a superseded read returns success (`ReportsScreen.tsx` ~207: return `ticket === latestRead.current`); `notice` and `refusedPeriodKey` survive a site change (key ReportsScreen by `view.siteId` in MonitoringRoutes.tsx ~118 or reset both); keep a set of refused months, not one; the refused button reads "Preparing…" during the refresh; test comment says jsdom (it is happy-dom).
- 8c design LOWs: uk/ru double full stop after a date ("2027 г..") in the `notFinal`/`firstReport` templates of reports-copy.ts; the uk/ru month range wraps "г."/"р." onto its own line at 360 (non-breaking space before the suffix); the "preparing" button shrinks (min-width) and nothing announces it (aria-busy or status text).

### 7b carry-overs (for §6.3)

- `availability.ts` reads the draft model from process.env while routes use `deps.plan.env`; pass the FAQ check (or plan) into `ActionReadDeps` in actions/** so both use one source.
- DraftDialog (web) has no entry for the new 409 `BUDGET_BLOCKED`; add an honest sentence (en/uk/ru) instead of the generic error.
- 7b final re-review: fix the warm-up comment in draft-slots.db.test.ts (~132) to name the D-C79 race and add an `it.fails` reproducing it without the warm-up until the ledger is fixed; validator: `\p{Default_Ignorable_Code_Point}` instead of `\p{Cf}`, strip before NFKC, add "равлик"/"собачк…" to the @ words; store the model text with ZWJ emoji sequences and visible NFKC changes (м², …, ™) kept, checking a normalised copy instead; a bracket holding a currency word plus another word is a fact, not a placeholder; wrap a failed store of a free schema/llms.txt draft in ApiError like the FAQ path (generate.ts ~478); DraftDialog entries for `DRAFT_STORE_FAILED` and `BUDGET_BLOCKED` (en/uk/ru).

### 6d carry-overs (for INT-3; 6d merged after verify PASS ×3, review approve-with-changes, design PASS, 2 fix rounds)

- Cancel leaves the code live on the server: either a small revoke route (clears `linkCodeHash`/`codeExpiresAt`, keeps a linked chat, ownership-checked, rate-limited) called by Cancel, or say "The link still works until HH:MM" and re-read the link on `visibilitychange`/`focus`, so a later Start never leaves the panel and the hint stale.
- A link opened without the click handler (middle-click, copied to a phone) is never polled: do one final read before ending as expired; a new link → linked, same chat → stillLinked.
- A successful Disconnect announces only a call to action: add a short "Disconnected." notice (en/uk/ru).
- The settings save keeps `current.telegram` always: keep it only if it changed during the save, else take `saved.telegram` (NotificationSettingsScreen.tsx ~139).
- Focus target and live region are one element (possible double read) and the `:focus` rule adds padding/border (layout shift ~18px, shown to mouse users): focus a non-live wrapper, keep a separate visually hidden role=status, constant padding with a transparent border and `:focus-visible` only.
- "Lost focus" is guessed from `activeElement === body`: record at `askFocus` time whether focus was inside the panel.
- set-webhook "did not run" wording (the request may have reached Telegram; suggest getWebhookInfo); an unparsable FRONTEND_ORIGIN reports "set FRONTEND_ORIGIN" although it is set.
- Redaction: also replace `\p{Cf}` and U+2028/U+2029 in the Telegram description.
- Copy: drop the "Still connected to…" prefix of stillLinked (the status line says it); an `expiredWhileLinked` variant ("To move alerts to another chat, create a new one."); shorten `notLinkedLead` (the checkbox hint already says it); uk "строк його дії минув", ru "срок её действия истёк"; en "Opens Telegram in a new tab" is wrong on phones ("Opens Telegram").
- `keepConnected()` clears a stale error; Escape closes the disconnect question; `if (cancelled) return` before `onEnd` and before re-arming in telegram-link-hooks.ts ~80-86; the deadline uses the client clock against the server `expiresAt` (end from the server time or keep a margin).
- Go-live gates (OWNER-QUEUE 33, 34): Caddy log filter for the secret header before registering the webhook; the production env has no Telegram trio or a 32+ character secret before the deploy that carries 6d.

### INT-1 carry-overs (for INT-3; INT-1 merged after verify PASS, review approve-with-changes, 2 fix rounds)

- health/home-read.ts ~59: `/cdn-cgi/challenge-platform/h/` may also prefix Cloudflare's per-page JSD script (`/h/b/scripts/jsd/`, `/h/g/`): drop it or narrow to `/h/b/orchestrate/`; add `/h/b/scripts/jsd/` cases to the 200 app-shell and 503 tests.
- Missed challenges that now read as a false "read": the Imperva JS challenge (page marker for the challenge iframe `_incapsula_resource?cwudnsai=`), AWS WAF CAPTCHA on 405 (`captcha.awswaf.com`; gate on 202 or 405).
- sitemap-limit.ts: never add the home or `previousKeyPages` to `knownSitemaps`, so a site that declares its home as a sitemap cannot starve it.
- reports/report-months.ts: use `EVIDENCE_KEPT_DAYS` from `monitoring/retention-windows.ts` instead of its own min over three retention values (INT-2 owns reports; do it in INT-3 after both merge).
- `top-actions.ts` ~48 comment: baselines are "kept while a reportable month can read it", not "never deleted". PR note: `baselineForReopenEntry` rarely skips (each baseline carries its own doneAt), so it is not a size control.
- Tests: service.ts call sites of `baselineForReopenEntry` and `onBoundHit` (db); `isUnreadPage`'s redundant `refusedByUs` term (keep or remove, with a comment); split `health/checks.test.ts` (903 lines) under 800.
- Not measured: real vendor challenge pages; marker lists come from vendor documentation and common page shapes.

### D-C82: INT-2 merged after its third and last fix round (2026-12-28)

Final checks on 253b1d47: review approve-with-changes, nothing blocking; verify FAIL on one test gap only (the PDF copy plan list can omit Basic and no test notices; the product behaviour is correct, all commands green: web 6265, api export/actions/reports 480, rules 1278, db 182). The three allowed fix rounds are used, so the orchestrator merges INT-2 and carries the gap to INT-3 as a must-do test. Reason: the defect is a missing test, not wrong behaviour, and INT-3 owns the merged area next.

### INT-2 carry-overs (for INT-3)

- **Go-live gate (before grant scans run in production):** web print brands by plan (PrintReport.tsx ~117-123, `planIncludesWhiteLabel`), the API PDF by `grant.whiteLabel` (D-C75c). A Pro grant scan on an account with enabled branding prints branded in the browser and plain as a PDF. Expose the effective decision on the dashboard scan (`grant ? grant.whiteLabel : planSupports(plan)`), use it in PrintReport, update GrantScanLimitNote.test.tsx (~212) and add a Pro-grant case.
- Must-do test: grant-label.parity.test.ts `it.each(MONITORING_GRANT_SCAN_PLANS)` adds the tail to a reduced scan (limit = one-time limit - 1) for every grant plan.
- `dismissedAt`: contracts carry it, the API never sends it. Set it in actions/** from the latest dismissed history entry (a reopen-then-dismiss shows the newer date); then make it `.nullable()` and required.
- DraftDialog: the spend-blocked muted line shows together with the alert (render it only when no problem is shown, or fix the comment ~565); `aria-describedby` from the disabled Generate to that line; say "FAQ drafts", not "Drafts"; uk "входить до 10", and one of "усе одно"/"все одно".
- One word for "the app" in the monthly PDF: the hint says "в застосунку / в приложении", report-copy says "у вашому кабінеті / в вашем кабинете".
- Monthly PDF adjectives: "Щомісячний/Ежемесячный" headings vs "Місячні/Месячные" on the web; ru "лимит затрат" vs "лимит расходов".
- uk SEO-TECH-016 "Не завантажується таблиця стилів, скрипт або шрифт" in all three catalogues.
- A rendered uk/ru monthly PDF heading assertion instead of copy constants (monthly-pdf.test.ts ~136).
- `min(existing, new)` in grant-request-limit-record.ts understates when the operator raises the limit between attempts; consider recording the latest attempt's limit.
- Paused-site months, ru action titles inside digests and PDFs (uk by the report-language decision), focus on dismiss in other dialogs: none blocking.

### D-C83: INT-3 runs as three packages (2026-12-28)

INT-3a (Telegram: one sender for alerts and the weekly digest, 6d carry-overs, QA scenario), INT-3b (API carry-overs: health markers, sitemap limit, history tests, dismissedAt in the API, report-months window), INT-3c (web, reports and copy carry-overs from INT-2, incl. the branding go-live gate). Each owns its files; cross-package QA of §6.3 runs on the merged branch after all three. Why: three disjoint areas, about 60 files; one worker would exceed its context.

**Telegram digest (INT-3a, accepted by review).** The weekly digest also goes to a linked Telegram chat when the Telegram switch and the weekly digest are both on. It is tied to `digestEnabled`, so unsubscribing from the digest stops it in Telegram too; a digest in Telegram only is not possible. The message carries hosts, counts, the week and one app link (narrower than the email, D-C63). A chat linked within about 24 h of the digest row gets that digest (as D-C80 for alerts). PR note, OWNER-QUEUE 33 and the package-9 facts must say it.

### INT-3b carry-overs (merged after verify PASS and review approve-with-changes)

- health/home-read.ts: also match `/cdn-cgi/challenge-platform/h/<letter>/orchestrate/` (e.g. `/h/g/`), with a 503-challenge and a 200-with-heading test.
- packages/contracts monitoring-actions.ts: `dismissedAt` to `.nullable()` and required now that the API always sends it; update actions-list.sample.json.
- sitemap-limit.ts: the seed exemption matches the exact href; test a seed in its stored normalised form (trailing slash, www).
- History bound logger: tests for the done, customer reopen and refresh reopen writes.
- `incapsula incident id` text counts on any non-2xx: check against real Imperva 5xx origin-error pages so a down site behind Imperva is not read as blocked.

### INT-3a carry-overs (merged after 2 fix rounds: verify PASS, review approve; design MEDIUM fixed in round 1)

- delivery.ts `TELEGRAM_DIGEST_SPACING_MS` (6 days) is pinned only from below: add a test that a Telegram digest row from 7 days ago does not suppress this week's digest; consider 2 days (enough for the starvation fix, more slack for a late weekly job).
- One word for alerts in uk/ru emails: apps/api/src/email/monitoring-alert-email.ts (~234-248) and monitoring-digest-email.ts (~120-121, ~152-153) still say "сповіщення / уведомления"; the web, the bot and the Telegram digest say "попередження / предупреждения". Update their tests.
- retention.ts purges only `sent` Telegram rows: mirror the email rule (failed and skipped older than 90 days from createdAt); digest `skipped/disabled` rows add one row per linked account per week.
- monitoring-disabled.integration.test.ts: add DELETE /monitoring/telegram/link-code to the kill-switch route list.
- An offer that throws before its row is written comes back at the head of the batch each tick (transient only); a held alert can come back within 24 h when Telegram is switched on again, a held digest cannot (PR note).
- TelegramLinkPanel: the sr-only region keeps the old-language notice after a language switch mid-wait (cosmetic).

### INT-3c carry-overs (merged after 3 fix rounds: verify PASS, review approve-with-changes)

- Merge order: INT-3c copy promises the Telegram digest that only INT-3a sends; both ship in the same release, INT-3a merged first (done).
- Grant request limit record: a resumed attempt that skips a settled GEO stage still counts as targeting GEO and records the operator limit after the restart; if a deploy lowered `MONITORING_SCAN_AI_REQUEST_LIMIT` in between, "up to N" understates. Clean fix: stamp the ceiling on the GEO and UX rows when they persist and record the max of the kept stamps. Until then OWNER-QUEUE 35.
- The label is a per-run ceiling: after a GEO retry the kept UX answer (at most one request) comes on top, so a scan total can be N + 1.
- No test pins new-scan-copy.ts:334 "Аудит усе одно".
- run-attempt.ts is 1007 lines (923 on main), over the 800-line cap; split it in a later refactor.
- alerts-copy.ts en: quote the switch name (the "Telegram messages" switch) to match «…» in uk/ru.

### INT-4a carry-overs (merged after 1 fix round: verify PASS, review approve)

- ActionsPanel.tsx:103 and ActionsPanel.fold.test.tsx: the comment says an older API may leave `dismissedAt` out during a deploy; no released API serves the action list (main has no monitoring code). Reword to "a response without the field must not crash the panel".
- Digest spacing (2 days) is pinned from below at 30 h; the offer window is about 31.75 h (24 h + 7.75 h of email retries). Tighten with a `{ retriedAfter: 7.75, sweptAfter: 31.75 }` case if the spacing is ever lowered.
- uk «листів-попереджень» / ru «писем-предупреждений» are correct but bookish; «листів із попередженнями / писем с предупреждениями» is an optional style change.

### D-C84: email and Telegram keep D-C63 for directory actions (2026-12-28)

QA found identical "Appear on a site…" lines in the email digest. INT-5b first named the directory host there, which breaks D-C63 (no entity names or cited URLs in email/Telegram) and would leak a competitor host whenever name matching misses one. Ruling: email and Telegram never carry a directory host; repeated directory actions collapse into one line with a count. Web and PDF may name the directory host. Health actions may show the page path, since that is the customer's own site. Catalog directory names from our own list (Doc.ua, Prom.ua, PKT.pl) stay in the digest as before: they are our copy, not taken from answers.

### D-C85: INT-4b merged after its third and last fix round (2026-12-28)

Final review approve (all rounds); final verify FAIL on one test gap and one edge found by probes. Ruling (most cautious that keeps the fixes already proven): merge INT-4b and carry both items into the follow-up package INT-6, which gets its own verify and review. Not merging would leave the crawler twin-seed bug and the permanent-partial fix out of the release.

### INT-4b carry-overs (for INT-6; must-do before go-live)

- Test gap: dropping `!homeRead.retried` in key-pages.ts `isProvenUnread` passes every test. Add to checks.test.ts: `[HOME]: [new Error('connect ECONNRESET'), html(HOME_HTML)]` with `previousKeyPages: seeds`, expect `keyPages` equal to `seeds`.
- Edge introduced by the host filter (525cfa4e): a www site whose bare home is odd for one week (404, redirect to a parked domain or another subdomain, 5xx then bare 404/maintenance) loses its stored www key pages if the sitemap paths change that same week, because `ranked` is host-filtered and `selectKeyPages` drops them on `sitemapChanged`. Fix sketch tried by the verifier: pass `ranked: isProvenUnread ? ranked : [...ranked, ...result.rejectedSeeds.map((seed) => seed.url)]` to `selectKeyPages`; add probes as tests.
- By design: a 200 maintenance page on the bare host with no redirect retires the www pages in one run (same as a real move off www). A site stuck on a bare 404 or parked redirect stays partial every week (safe direction; watch for it).
- key-pages.ts:280 guard `new URL(home.finalUrl)` with `URL.canParse`; checks.ts:509 also drop pages whose normalised finalUrl equals the home (only if seen).
- crawler.ts is 917 lines and run-attempt.ts 1007, both over the 800-line cap; split in a later refactor.

### INT-5a carry-overs (merged after verify PASS and review approve, no fix round)

- Design step not run: the only UI changes are a hidden Action Plan block on monthly-scan reports and localized retry-refusal text in an existing message slot; no new layout.
- Tests: no test checks the right edge of the "By assistant" table (old widths with gutters overrun by 7.5% and pass); scan-monthly-flag.db.test.ts does not pin the exact predicate (marker only, grant row only); line :74 `not.toBe('ACTION_PLAN_NOT_INCLUDED')` passes on undefined — assert the expected code.
- ActionPlan.tsx:141-165: a monthly scan still sends GET /scans/:id/action-plan on mount and on language change; return early from `load` when `scan.monthlyScan`.
- retry-errors.ts: uk/ru "неактивна" reads better than "не активна"; other refusal codes (ENTITLEMENT_INACTIVE etc.) and the fallback stay English.
- Parameter properties remain only in vitest-loaded files (alerts/test-support.ts:126-129, alerts/delivery.db.test.ts:35).
- apps/web/src/api.ts is 1267 lines (over 800 before this package).

### D-C86: generic competitor names do not hide directories (2026-12-28)

A competitor name made only of business-kind words and cities ("Dental Kyiv", "Клініка", "Odesa") never matches a host by name: hiding a real directory costs the customer a lead, while listing a competitor site as a place to appear is visible and harmless (email and Telegram never name hosts, D-C84). Single-word names need at least 5 letters; kind words compare by sound across scripts.

### INT-5b carry-overs (merged after 2 fix rounds: verify PASS, review approve, design PASS)

- Matcher: tracked competitors the customer entered should match by exact full label even when generic (answer-extracted names keep the rule); "Стоматологія DentaLux Київ" / "Clinic DentaLux Kyiv" never yield `dentalux` (kind word + brand + city); add `w`, `м`, `г` markers and Polish locatives (Warszawie, Krakowie, Wrocławiu); tests for szczecin and brovary in the city list.
- monitoring-alert-email.ts:79 `plainText` still strips U+200C/U+200D, so joined emoji split in the email digest; use `\u200b\u200e\u200f` like page-path.ts.
- ActionsPanel.tsx:166-167 assumes actionName uses the default NAME_PATH_LENGTH; derive both from one helper.
- Long paths differing only in the middle (>120) give identical button names; card line and description differ (accepted).
- Malformed JSON on routes other than unsubscribe still answers 500 (global error handler); move the body-error mapping into errorHandler.
- ActionsPanel.test.tsx is 790 lines and actions-copy.ts 777; split before the next addition.
- QA "also noticed": saved FAQ drafts cannot be reopened once the 10 monthly slots are used; a mail outage longer than 5 attempts (~4 h) drops those emails.

### INT-6a carry-overs (merged after 1 fix round: verify PASS, review approve)

Done: the `!homeRead.retried` test; held www seeds ranked in an odd bare-home week with a sitemap change; `URL.canParse` guard; a key page whose redirects end at the home (saved or served address, home read as a page, site answered) counts as failed, is replaced and its findings close as retired (web, digest, PDF, alerts checked by probe); the served home is never a fill candidate.

- Home matched exactly: a redirect to `/?from=about`, to `http://…/` or to the www twin of a bare-served home is still judged as the page with the home HTML (base behaviour).
- A week where the home redirects to a key page (`/` → `/implants`) retires that key page until the set changes for another reason; a retired page that stops redirecting is not re-added until the sitemap changes or another key page fails (same policy as 404).
- A maintenance week (every page 302 to a 200 home) retires every key page; the next healthy week rebuilds the set as a first run and findings reopen as returned; the home is judged on the maintenance HTML that week. One bad week can lower the quality of the set if the sitemap was readable (same as a week of site-wide 404s). Follow-up idea: when every previous key page failed in one run, keep the set and mark the run partial.
- Two stale addresses redirecting home can swap one key slot every week (pre-existing with 404 links).
- Docs: summary.ts EpisodeClosure/pageRetired docstrings and derive.ts:238 still say a page is dropped only for 404/410 or an unread seed; add "another 4xx, non-HTML, or a redirect ending at the home". Keep one 4xx variant test for a key page whose redirect ends at a non-page home.

### INT-6b carry-overs (merged after 1 fix round: verify PASS, review approve)

Done: tracked competitors match by exact full label (answer names keep D-C86); kind word + brand + city yields the brand; place markers and Polish locatives; email text keeps emoji joiners; one helper for button name length; ActionPlan skips the GET on monthly scans; retry refusals localized en/uk/ru (no API English); unreadable JSON bodies answer 400 on every route with a warn log and no body, a refused verify hook stays a 500; Sources and directories read the same live tracked list; PDF right-edge and monthly-flag predicate tests; ActionsPanel tests split.

- error-handler.test.ts:1-2 header comment still says unreadable bodies are "not logged".
- Optional copy polish: uk/ru NOT_STARTED says "Повтор" while INVALID_TRANSITION says "повторну спробу"; "сканування/сканирование" twice in INVALID_TRANSITION.
- Anyone can produce one stderr warn line per malformed request (warn level, not Sentry).
- Sources gets the full stored tracked list, not the tier-capped one used for usage counts (directories already did).
- src/deploy/deploy-google-login-persistence.test.ts fails 2 tests locally on base and HEAD alike (unrelated).

### Live re-check of D1-D10 and INT-6 (43d15b66, 2026-12-28): PASS

Evidence: evidence/qa-recheck-2026-12-28/. Follow-ups found on the way (for INT-7):

- Digest: the folded multi-site directory line links to the site list (`/monitoring`) but reads "Open this site in FluxRadar" (email/monitoring-digest-email.ts:254, alerts/digest-content.ts:284). Use a site-list wording.
- Russian digests show scan-issue action titles in Ukrainian (actions/action-copy.ts:30-33 documents the fallback). Product call; PR note unless ru rule titles exist.
- Resolved in INT-7 (held, not run, until a process with the grant ledger starts). Investigate: with the monitoring scheduler off, the API still processed already queued monthly grant scans without the monitoring scan wiring (monthly/grant-scan-wiring.ts:237). Decide whether a queued grant scan must wait, run with its wiring, or be refused; no spend outside the grant guard.
- Also on main (not this branch): a URL that 301s to the home is kept as a second "/" page in one-time scans, so home findings count twice (packages/crawler/src/crawler.ts:547, :676). OWNER-QUEUE note, not fixed here.

### INT-7 carry-overs (merged after 3 fix rounds: verify PASS, review approve)

Scope: checkout provider notice (SubscriptionPlanPicker), digest site-list link wording, grant scans held while the process may not spend for them (claim.ts, worker.ts, grant-scan-wiring.ts, server-wiring.ts), voided grants closed at once, grant /retry and /process refused with `MONITORING_GRANT_HELD` while held.

- Orchestrator ruling after the third round: the privacy link label and its new-tab words in the notice are built from the copy in subscription-copy-providers.test.tsx:87, not pinned literally. Every notice sentence and the provider list are pinned. Accepted; pin the label literally in the final integration package.
- `GET /scans/active` returns a held grant scan, so the app opens its progress screen while the hold lasts (scans/routes.ts:219, app-session.ts:412). Hide held grant scans there or show a waiting line.
- The extra-sites purchase (SubscriptionScreen.tsx:463) creates a checkout row with stored providers but shows no notice at that click. The base subscription consent covers the same providers; show the notice there too before go-live.
- With unfit scan models, `grantScanWorkerDeps` still logs its own error twice (the server wires the worker twice). Log noise only.
- `apps/api/src/index.ts` is 885 lines on this branch (798 on main). Split startServer's timers and sweeps out before go-live.
- The notice version stays `monitoring-processing-notice-v1`: the wording changed several times but was never shown to a customer. Any edit after release bumps the version (comment at packages/ai/src/monitoring-consent.ts:20-24).
- uk/ru notice: "Також він отримує" after a sentence with "також" reads slightly repetitive; repeat "OpenAI" instead (wording only).
