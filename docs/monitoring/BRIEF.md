# AI visibility monitoring subscription: brief

Adds a brand-visibility monitoring subscription to the live FluxRadar product (fluxradar.net, repository `Klukvas/FluxRadar`). It ships as one production-grade delivery, not a throwaway MVP. Code, commits and comments are in English. Interface text is provided in every language the product already has.

**Main success criterion:** the customer understands whether AI assistants recommend their business, who is recommended instead, and what exactly to fix. The numbers can be trusted: they are honestly described and do not jump because of randomness. The subscription cannot run at a loss on API costs.

## Product

### Positioning and buyers

Positioning: "Why ChatGPT does not recommend your business, and what to fix". The chain is: monitoring, then diagnosis (what on the site gets in the way), then concrete actions, then visible growth. One-time scans stay as the entry point.

- First buyer: Ukrainian agencies and SEO freelancers (many sites, a client report is needed).
- Second buyer: small-business owners.

### Tariffs (seeded in config, not constants in code)

| | Monitor | Pro | Agency |
|---|---|---|---|
| Price per month | $29 | $79 | $249 |
| Sites | 1 | 3 | 10, each additional +$15 |
| Tracked questions (per account) | 25 | 100 | 300 |
| Weekly (ChatGPT and Perplexity with search, Gemini without search) | all 25 questions | 50 priority questions | 100 priority questions |
| Monthly | none | the remaining questions in the same engines; Claude with search on the 25 priority questions | the remaining questions; Claude with search on the 100 priority questions |
| Competitors per site | 3 | 5 | 5 |
| Full scan once a month | Basic | Complete for each site | Complete for each site |
| Report | none | PDF without branding | PDF with the agency's branding |

Priority questions are chosen by the customer (by default, the first generated ones). The monthly full scan under a subscription runs with a reduced AI-request limit (config, default 100 per scan), not with the one-time Complete scan's `aiRequestLimit`.

### Billing and money rules

- **Annual billing:** 2 months free. Charged in USD (Creem does not support UAH or PLN). On the pricing page, next to USD, show an approximate amount in hryvnia and zloty at the current rate (`≈`; the rate is refreshed once a day; labelled "charged in USD").
- **No trial period.** Instead there is a free one-time "visibility snapshot": 10 questions, ChatGPT + Perplexity, not saved into monitoring. One per account and one per domain globally (a table modelled on `FreeCheckClaim`), plus an IP limit.
- **Refunds:** monthly plan, 14 days from the first payment; annual plan, proportional to the unused months. A one-time scan that was credited is not refunded again when the subscription is refunded.
- **One-time-scan credit:** the price of a one-time scan bought within the last 30 days is credited as a discount on the first subscription month, capped at the first month's price; the remainder expires. Implemented as a one-time Creem discount code (verify in step 0; if no such mechanism exists, the item goes to OWNER-QUEUE and is not built).
- **Upgrade** takes effect immediately with a proportional surcharge. **Downgrade** takes effect at the start of the next period, with no refund.
- **Existing one-time-scan customers:** their `SiteProfile` can be connected to monitoring in one click; active Entitlements live on as they are.
- **Hard rule:** the estimated cost of a tariff is at most 30% of its price, computed on the annual price / 12, including re-runs, extraction of competitors and sources, and the monthly scan at its AI-request limit (worst case). If the prices found in step 0 break this, the number of questions or the frequency is reduced, not the price raised. The calculation lives in `COSTS.md`.
- **Gemini without search:** Gemini runs without search and is labelled in the interface "model knowledge, no search" (Google's terms forbid storing and analysing grounded results). ChatGPT, Perplexity and Claude run with search.

### Included in the subscription (everything at launch)

- **Question set per site.**
  - Generated from the site profile (niche, city, services, audience) in the market language: uk / en; Russian is an option in settings, not the default; Polish only for questions, if the client's domain is `.pl`. The interface stays in the existing en / uk / ru.
  - The customer edits, adds and disables questions.
  - Questions are stable between weeks; this is the basis of trends.
  - Ready-made question templates for niches: dentistry, lawyers, real estate, online store, beauty salon, car service.
- **Result per question and engine:** whether the brand is mentioned, position, which competitors are named (extracted from the answer, not only from a manual list), which sites were cited, `modelId`, date.
- **Metrics:**
  - Visibility share (% of answers with a mention) over a rolling 4 weeks.
  - Share of voice against competitors.
  - Position.
  - Trend.
  - One answer does not change the conclusion: if a weekly question's result flipped relative to last week, run it once more and the majority counts.
  - Monthly runs have no re-run; the window holds a single point, and the interface says so.
  - A week is an ISO week in UTC; display is in the account's time zone.
  - A site that is paused or removed from monitoring keeps its data until the end of the retention period; its questions do not count toward the limit.
- **Sources:** which domains the AI assistants cite in the client's niche. A separate "Local directories" block: Google Business Profile, Prom, Rozetka, OLX, DOU, Doc.ua, Helsi, Booksy (for `.pl` domains also the Polish ZnanyLekarz, Ceneo, Opineo) and others found in the answers. It shows whether the client is present there (by links to their domain or by name) and gives a "where to appear" checklist.
- **Site health, once a week, no AI engines:** the home page and up to 10 key pages, using existing rules, without a full crawl. Alert if robots.txt blocks AI crawlers, the certificate expires within 14 days, the site is unavailable, speed dropped, markup disappeared, or an already-fixed problem came back.
- **What to fix:** a list of actions tied to what was found: site problems, absence from cited directories, missing pages for the questions. A draft generator: FAQ block, schema markup and llms.txt for the pages that should be cited. An action can be marked "done"; after the next runs it is visible whether visibility changed.
- **Notifications:**
  - A weekly email digest (what changed, best and worst questions, 3 actions).
  - Alerts by email and in Telegram: a bot, the account is linked via deep link `/start <one-time code>`, can be unlinked, texts in the account's language.
  - One-click unsubscribe.
- **Report:** a monthly PDF; for Agency, with the agency's branding (reuse `ReportBranding` and the existing white-label).
- **Cabinet:** list of sites in monitoring, site dashboard (visibility, competitors, sources, trend, actions), question page (answers by engine and week), subscription management (change tariff, cancel, invoices), limits and their usage.

### Deferred (do not build now)

- Sentiment of mentions.
- Daily checks.
- A Polish interface.
- Slack.
- A public API.
- Team workspaces.
- Google AI Overviews / AI Mode (no official API; record in PLAN as the next step).
- Collecting answers from the ChatGPT / Gemini / Perplexity interfaces (forbidden by their terms; never do this).

## Technical

The foundation is the current code. First verify these conclusions against the code and record discrepancies in PLAN.

### Facts to verify (step 0)

Already checked against primary sources on 23.12.2026; the audit re-checks them and records them with quotes and links in `docs/monitoring/FACTS.md`.

- Creem supports subscriptions.
  - Webhook events: `subscription.active`, `.paid`, `.canceled`, `.scheduled_cancel`, `.past_due`, `.unpaid`, `.expired`, `.update`, `.trialing`, `.paused` (https://docs.creem.io/code/webhooks.md).
  - Upgrade/downgrade: `POST /v1/subscriptions/{id}/upgrade` with `update_behavior` (`proration-charge-immediately` / `proration-charge` / `proration-none`; find out the difference).
  - Cancel: `POST /v1/subscriptions/{id}/cancel`, `mode: immediate | scheduled`.
  - Annual period: `billing_period: every-year`.
  - A customer portal exists (cancel, resume, card, invoices).
  - **Product currency is only USD or EUR**; UAH and PLN are not available.
- The Gemini API terms **forbid** storing, analysing and tracking answers with Grounding with Google Search ("cache… analyze… or otherwise learn from Grounded Results") and showing them to anyone other than the author of the request (https://ai.google.dev/gemini-api/terms). Therefore Gemini in monitoring is **only without search**. The Vertex AI terms are not checked; the audit may check them. If they allow it, that is a proposal for OWNER-QUEUE, not a change to the plan.

Not yet checked; the audit finds them itself:

- Current token prices and web-search prices at OpenAI, Anthropic, Google and Perplexity for the models in `packages/ai/src/*-provider.ts`.
- The terms of OpenAI, Anthropic and Perplexity on storing API answers and showing them to a paying customer (expected: allowed; for Perplexity, only inside one's own application, and Perplexity may use the requests; reflect this in the privacy policy).

If the facts differ from this brief, the plan is corrected (tariffs within the rules above), the reason is recorded, and it goes into the PR.

### Reuse

- Provider adapters `packages/ai/src/*-provider.ts`.
- `AiQuotaTracker` (`packages/ai/src/quota.ts`).
- `geoAnswerPosition` / `summarizeGeoPositions` (`geo-position.ts`).
- `shareOfVoiceMentions` (`competitor-matcher.ts`).
- The rules from `apps/api/src/orchestrator/rule-checks.ts`.
- Email in `apps/api/src/email/mailer.ts`.
- Webhook deduplication via `WebhookEvent`.
- `ReportBranding` and the white-label PDF.

The monthly full scan under a subscription must **not** go through the Free-scan path (`apps/api/src/scans/routes.ts`; it sets `plan: 'Free'` and spends `freeCheckUsedAt` / `FreeCheckClaim`). A new scan-creation function is needed, with `plan` Basic/Complete, `purchaseId = null` and a reference to a `MonthlyScanGrant`; access is by an active grant. White-label for subscription scans is only for the Agency tariff, not via `planSupports(scan.plan)` (Complete has `whiteLabel: true`, while `ReportBranding` is one per account).

### Access model

Today it is Purchase, then Entitlement for 30 days (`ENTITLEMENT_DAYS`, `packages/contracts/src/tariffs.ts`), then Scan. Do not squeeze the subscription into that. New entities (names and fields are a planning decision):

- `Subscription` (`providerSubId` unique, tier, billingPeriod, status, currentPeriodEnd, cancelAtPeriodEnd, siteLimit, questionLimit)
- `MonitoredSite`
- `MonitoredQuestion`
- `VisibilityRun` (unique per site and week)
- `VisibilityResult`
- `HealthRun` / `HealthFinding`
- `Alert` (`dedupKey` unique)
- `ActionItem`
- `TelegramLink`
- `MonthlyScanGrant`

The `Plan` type is extended without breaking one-time tariffs.

### Creem integration

- Today only `checkout.completed`, `refund.created`, `dispute.created` are handled (`apps/api/src/billing/creem/events.ts`). Add the subscription events from step 0.
- Tariff change goes through the upgrade API; cancellation uses `mode: scheduled`; card and invoice management is a link to the Creem customer portal.
- The source of truth for renewal is the successful-payment event for the period.
- Event order is not guaranteed; compare by event time. Add a daily reconciliation of subscription statuses through the Creem API (modelled on `pending-refund-reconciliation.ts`).
- A separate Creem product per tariff and period; product ids come from env.
- Downgrade: surplus sites and questions are paused (data is not deleted); the customer chooses what to keep.
- Non-payment: 7 days of grace, then monitoring is paused and data is kept.
- Cancellation: works until the end of the paid period.

### Queue and schedule

- `Job.scanId` is required and unique (`schema.prisma`), and the worker takes jobs only for scans. A separate monitoring queue is needed (or a polymorphic Job; a planning decision) with the same lease and heartbeat.
- A tick, modelled on the `setInterval` jobs in `apps/api/src/index.ts`, creates the week's run with `INSERT … ON CONFLICT DO NOTHING` (idempotent; after downtime only the last missed period is created).
- The weekday of a run is a deterministic offset from the site id, to spread the load.
- A request limiter per provider.

### Kill switch

- All monitoring sits behind the flag `MONITORING_ENABLED` (default false). Without it the scheduler does not start, routes return 404, and the pricing page shows only one-time scans.
- All new env variables are optional: without them the app starts and works as it does now.
- Pin this with a test. This way the owner's merge does not start paid runs.

### Costs

- A per-run request limit by tariff, a monthly money ceiling per account, and a global daily ceiling for the service (env).
- On reaching a ceiling the run stops, the owner gets an alert, and the customer sees an honest note.
- Every result stores its actual cost.
- Check whether the providers' Batch API works with web search; if it does, use it for weekly runs.

### AI engines

- In monitoring, web search is on for ChatGPT, Perplexity and Claude (currently direct questions in `geo.ts` go without search).
- For Gemini, search in monitoring is always off; this is a Google terms requirement. Pin it with a test.
- Already established: the one-time scan sends discovery questions with search to all providers, including Gemini (`apps/api/src/orchestrator/geo.ts`, around line 496). This violates Google's terms. It is the first item in OWNER-QUEUE, with a ready small fix as a separate commit (Gemini without search) so the owner can release it before the subscription.
- Consent to sending data to providers (`packages/ai/src/consent.ts`) is collected at subscription checkout.
- Model ids live in config; a model change is marked on the trend chart.

### Extraction

Competitors and sources are extracted from the answer by a cheap model with a strict JSON schema, with a cache keyed by the answer hash. Parsing of positions and citations is covered by tests on real answer samples (fixtures).

### Security

- Account ownership is checked on every monitoring route.
- zod on all inputs.
- Rate limits on the visibility snapshot and on question generation.
- Secrets (Creem, Telegram, AI keys) only in env.
- The Telegram bot token is not logged.

## Honesty and law

- On the methodology page (`AuditMethodology` and the landing page) and in the cabinet: "We ask your questions through the official APIs of AI assistants with web search, without personalisation, from the EU. We show the trend and the share of mentions, not an exact copy of what a particular person sees." Every number carries a date and an engine.
- Raw AI answers are stored for 12 months, aggregates longer; deleting the account deletes everything. The answers contain names of sole proprietors (FOP) and doctors; the basis is legitimate interest, and this is reflected in the privacy policy.
- Update the privacy policy and the sub-processor list (OpenAI, Anthropic, Google, Perplexity, Telegram) as DRAFT edits in the PR; publishing happens only after the owner.

## Design

- Follow FluxRadar's existing visual language and components; do not invent new styles.
- Trend charts are simple, with engine and date labels and a marker for model changes.
- Design check (independent reviewer on rendered PNGs at 360 / 768 / 1440):
  - no horizontal scroll and no clipped text;
  - touch targets of at least 44 px;
  - AA contrast;
  - long brand names and long Ukrainian questions do not break the layout;
  - empty states (the first week without data) are clear.
- Verdict per section SYSTEM / INTERACTION / ACCESSIBILITY / SLOP / VISUAL: PASS or FAIL with evidence. PNGs go into `docs/monitoring/evidence/`.

## Packages

1. Step 0 (facts), plan and decision review.
2. Creem subscriptions and the access model (L). First; everything else depends on it.
3. Monitoring queue and scheduler with cost ceilings (M).
4. Question set: generation, niche templates, editor (M).
5. Visibility runs, metrics, sources, local directories, dashboard and trends (L).
6. Site health, diff, alerts, digest, Telegram bot (M).
7. What to fix and the draft generator (M).
8. Monthly full scan and PDF, Agency with branding and extra sites (M).
9. Landing and pricing page, free visibility snapshot, methodology, privacy DRAFT (S).

Order and parallelism: after package 2, packages 3 and 4 run in parallel; 5 starts after 3 and 4; 6, 7 and 8 run in parallel after 5; 9 is last.

**Cut line** (cut bottom-up; the core, packages 2-5 and email alerts, is not touched):

1. The FAQ/schema/llms.txt draft generator.
2. Question templates by niche (automatic generation remains).
3. The Telegram bot (email remains).
4. The branded agency PDF (the ordinary PDF remains).

Unfinished work is hidden behind a flag and goes into the PR section "Not finished".

## Tests

Required (run by CI):

- Subscription lifecycle: creation, renewal, non-payment and grace, cancellation at period end, upgrade and downgrade with pausing the surplus, refund, out-of-order events, webhook replay.
- Reconciliation with Creem.
- Scheduler: week idempotency, catch-up after downtime, day offset.
- Cost ceilings.
- Parsing of positions, competitors and sources on fixtures.
- Metrics: rolling 4 weeks, re-run on a flip.
- Alerts without duplicates.
- Access rights to other accounts' sites.
- Telegram linking.
- Screen e2e on an API stub, modelled on the existing `e2e/` suite: subscribe, add a site, questions, dashboard with data, change tariff, cancel.
- An end-to-end scenario with the backend and fake providers is covered by live QA.
- With `MONITORING_ENABLED=false` and no new env, the app starts and the monitoring routes return 404.

## Done

- All packages are merged into `feat/monitoring-subscription` (or marked blocked after 3 fix rounds with an honest note), and CI on the PR is green.
- Live QA passed the e2e scenario and the agency scenario (10 sites, branded PDF) on synthetic data; screenshots are in evidence.
- `docs/monitoring/COSTS.md` holds the cost calculation of every tariff at the step-0 prices; each is at most 30% of its price.
- `docs/monitoring/QA-REPORT.md`: every "Done" item is marked pass / fail / not measured, with evidence.
- The PR is ready for review (not draft): summary, migrations and their effect on production, environment variables, owner steps, OWNER-QUEUE, "Not finished", "Not verified".

### Owner decisions (via OWNER-QUEUE, without waiting)

1. Merging into `main` means deploy to production and a production DB migration; only the owner does it.
2. Creating products and webhooks in Creem, registering the Telegram bot, API keys and new paid API limits are the owner's; until then everything runs on fake providers.
3. Publishing privacy policy and terms edits: they stay DRAFT.
4. If step 0 shows the tariff model is impossible within the 30% rule without losing its meaning, record the options and continue with the most conservative one.

Everything else is decided in planning.
