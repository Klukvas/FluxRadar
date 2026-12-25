# Step 0 — Verified facts for the monitoring subscription

Checked 2026-12-23 against primary sources (live pages, fetched the same day). Quotes are kept to 25 words or fewer. Anything not confirmed is marked **UNVERIFIED** with what was tried.

Repository facts come from the worktree `FluxRadar-monitoring` (read-only).

---

## A. Creem

Docs index: https://docs.creem.io/llms.txt (every page is also served as `.md`).

### A.1 Webhook envelope and delivery

Source: https://docs.creem.io/code/webhooks.md

- Envelope: `{ id, eventType, created_at, object }`. Sample: `"id": "evt_21mO1jWmU2QHe7u2oFV7y1", "eventType": "subscription.paid", "created_at": 1728734327355`. **Event `created_at` is epoch milliseconds (number)**; timestamps inside `object` are ISO 8601 strings.
- Retries: "There are 5 attempts in total — the initial delivery, then retries after 30 seconds, 5 minutes, 30 minutes and 6 hours."
- Timeout: "CREEM waits up to 15 seconds for a response, and a slower response counts as a failed attempt."
- Idempotency trap: "Automatic retries keep the event `id`, but a manual resend is sent with a new `id` and `created_at`." → dedupe on event id alone is not enough for manual resends; also key on (subscription id, transaction id, status).
- 2xx = delivered: "Any 2xx status code counts as delivered."

### A.2 Event types (confirmed list of headings on the page)

`checkout.completed`, `subscription.active`, `subscription.paid`, `subscription.canceled`, `subscription.scheduled_cancel`, `subscription.past_due`, `subscription.unpaid`, `subscription.expired`, `refund.created`, `dispute.created`, `subscription.update`, `subscription.trialing`, `subscription.paused`, plus credit events `credits.granted`, `credits.consumed`, `customer_credits.exhausted`, `credits.auto_recharged`.

Semantics worth coding against:
- `subscription.active`: "Use only for synchronization, we encourage using `subscription.paid` for activating access." Also fires when a paused subscription resumes.
- `subscription.paid`: "Fires for the first payment and every renewal." `last_transaction.customer` is `null` in this event — "read the customer from the subscription's `customer` object."
- Only `canceled`, `scheduled_cancel`, `expired` (and `paid`) carry `last_transaction`; "The other `subscription.*` events don't include `last_transaction` … or `next_transaction_date`."
- `subscription.scheduled_cancel`: "The subscription remains active until `current_period_end_date`, after which it transitions to `canceled`." and can be resumed via the Resume endpoint.
- `subscription.past_due`: "CREEM will automatically retry the payment according to the retry schedule … If all retries are exhausted, the subscription is canceled."
- `subscription.unpaid`: "Treat it like `subscription.past_due` in payment-recovery UI, and suspend access according to your policy."
- `subscription.expired`: "CREEM checks once a day … so the event arrives up to a day after the period ended. The event doesn't change the subscription". Status is terminal only at `canceled`.
- `subscription.update`: "A subscription object was updated without a change of status."
- `refund.created`: "CREEM sends the event once the refund reaches the `succeeded` status."

### A.3 Payload fields (subscription object)

From the `subscription.paid` sample (webhooks.md) and the OpenAPI `SubscriptionEntity` (https://docs.creem.io/api-reference/endpoint/get-subscription.md):

| Field | Notes |
|---|---|
| `object.id` | `sub_…` subscription id |
| `object.product` | expanded object or id string; `product.id` = `prod_…`, `price` in cents, `currency`, `billing_period`, `recurring_interval`, `recurring_interval_count` |
| `object.customer` | expanded object or id string; `customer.id` = `cust_…`, `email`, `country`, `external_id` |
| `object.items[]` | `product_id`, `price_id`, `units` |
| `object.status` | see below |
| `object.current_period_start_date`, `current_period_end_date` | ISO strings, e.g. `"2024-10-12T11:58:38.000Z"` |
| `object.last_transaction_id`, `last_transaction` | transaction `tran_…` with `amount`, `amount_paid`, `tax_amount`, `currency`, `status`, `order`, `refunded_amount` |
| `object.next_transaction_date`, `canceled_at`, `created_at`, `updated_at`, `discount`, `metadata`, `recovered` | per entity schema |

`SubscriptionStatus` enum (OpenAPI): `active`, `canceled`, `unpaid`, `paused`, `trialing`, `scheduled_cancel`, `past_due`. (`expired` is an event, not a status.)

### A.4 Signature verification

webhooks.md: "CREEM signature is sent in the `creem-signature` header … generated using the HMAC-SHA256 algorithm with the webhook secret as the key, and the request payload as the message." and "generate the signature with HMAC-SHA256 using the raw request body and compare it with the `creem-signature` header."

Repo comparison: `apps/api/src/billing/creem/signature.ts` computes `createHmac('sha256', secret).update(rawBody).digest('hex')` over raw bytes and compares with `timingSafeEqual` after a length check. **Matches the docs; reuse as is.** The existing `events.ts` envelope schema (`id`, `eventType`, `created_at` number, `object`) also matches; it currently only maps `checkout.completed`, `refund.created`, `dispute.created`.

### A.5 Upgrade / downgrade — `POST /v1/subscriptions/{id}/upgrade`

Endpoint: https://docs.creem.io/api-reference/endpoint/upgrade-subscription.md — body `product_id` (or `product_external_id`) and `update_behavior` enum `proration-charge-immediately | proration-charge | proration-none`, "defaults to proration-charge-immediately".

Semantics: https://docs.creem.io/features/subscriptions/managing.md — "When upgrading or downgrading subscriptions, the plan change takes effect immediately."

| Behavior | Upgrade | Downgrade |
|---|---|---|
| `proration-charge-immediately` | "Access changes now; prorated difference is charged immediately." | "Plan changes now; unused time and tax are refunded to the original payment method." |
| `proration-charge` | "(deprecated) Behaves identically to `proration-charge-immediately`." | same |
| `proration-none` | "Access changes now; no prorated difference is charged this period." | "Plan changes now; unused time creates no credit or refund." |

Consequences for our rules ("upgrade now with proration; downgrade from next period, no refund"):
- Upgrade → `proration-charge-immediately`.
- Downgrade → **Creem has no scheduled plan change.** We must hold the pending downgrade ourselves and call upgrade with `proration-none` shortly before `current_period_end_date`. Creem's own Convex component does exactly this: "A `"period-end"` plan or unit change is sent to CREEM one hour before `currentPeriodEnd`, with `proration-none`" (https://docs.creem.io/code/sdks/convex/subscriptions, via docs search). Calling downgrade with the default behavior would refund money — never use it for downgrades.
- Caveats from managing.md: "The upgrade endpoint only supports subscriptions with a single item, and it can reject subscriptions that have a discount applied." (relevant to A.9).
- Changing monthly↔yearly: portal cannot ("they can't change only their billing cycle", customer-portal.md); via API it is a product change to a yearly product — behaviour of proration across different intervals **UNVERIFIED** (not documented; test in test mode).
- Also `POST /v1/subscriptions/{id}` (update: units/seats, default `proration-charge`) exists — relevant for Agency extra sites if modelled as units (https://docs.creem.io/api-reference/endpoint/update-subscription.md).

### A.6 Cancel, resume, pause

- Cancel: `POST /v1/subscriptions/{id}/cancel`, body `mode`: `immediate | scheduled` — "default can be configured in the store billing settings"; `onExecute`: `cancel | pause`, used only when `mode` is `scheduled` (https://docs.creem.io/api-reference/endpoint/cancel-subscription.md). → always send `mode` explicitly.
- Resume: `POST /v1/subscriptions/{id}/resume` — "Subscription must be in paused or scheduled_cancel status." (https://docs.creem.io/api-reference/endpoint/resume-subscription.md). **Yes, a scheduled cancel can be resumed via API.**
- Pause: `POST /v1/subscriptions/{id}/pause` exists ("Stop billing while retaining the subscription").

### A.7 `billing_period`

`ProductBillingPeriod` enum: `every-month`, `every-three-months`, `every-six-months`, `every-year`, `every-day`, `once`, `custom` (get-subscription.md OpenAPI). `recurring_interval` + `recurring_interval_count` "is authoritative for renewal timing".

### A.8 Customer portal

- API: `POST /v1/customers/billing`, body `customer_id` (required) and optional `subscription_id`; response `customer_portal_link`, `expires_at` (https://docs.creem.io/api-reference/endpoint/create-customer-billing.md). "Request the link when the customer clicks, on your server, and redirect to it."
- Portal capabilities (https://docs.creem.io/features/customer-portal.md): cancel — "access ends right away or at the end of the billing period, depending on your store's setting"; "Resume it … until shortly before that date"; change plan only "between products in a product bundle that has self-service upgrades turned on"; customers cannot pause.
- → Owner setting: store default cancel = end of period; keep bundle self-service upgrades OFF so plan changes go through our API (our downgrade rule).

### A.9 Reconciliation

- `GET /v1/subscriptions?subscription_id=sub_…` — "Retrieve subscription details by ID" (get-subscription.md).
- `GET /v1/subscriptions/search` with `page_number`, `page_size`, `product_id`, `price_id`, `status`, `customer_id` (https://docs.creem.io/api-reference/endpoint/search-subscriptions.md) — usable for a daily sweep.
- Transactions list: https://docs.creem.io/api-reference/endpoint/get-transactions.md (statuses include `paid`, `refunded`, `partialRefund`, `chargeback`).

### A.10 Currencies

- `ProductCurrency` enum: `EUR`, `USD` (https://docs.creem.io/api-reference/endpoint/create-product.md). FAQ: "You can price products in **USD** and **EUR** today." (https://docs.creem.io/guides/faq).
- **But the buyer can be charged in a local currency**: "A customer can pay in a different currency than your product price. Every amount on the order is still in `currency`" with `fx_currency`, `fx_rate`, `fx_amount_paid`; the example is "a USD 10.00 product bought in Poland" → `fx_currency: "PLN"` (webhooks.md). Whether this is automatic or customer-chosen: **UNVERIFIED** (not stated).

### A.11 Discount codes — feasibility of "credit a one-time scan bought in the last 30 days"

Create: `POST /v1/discounts` (https://docs.creem.io/api-reference/endpoint/create-discount-code.md). Request fields: `name`, `code` ("If left empty, a code will be generated"), `type` `percentage | fixed`, `amount` ("Only applicable if the type is \"fixed\""), `currency` (required for fixed), `expiry_date`, `max_redemptions`, `duration` `forever | once | repeating`, `duration_in_months`, `applies_to_products` (at least one product required), `external_id` (upsert key), header `If-None-Match: *` (create only), query `dry_run=true`.
- `once`: "Applies only to the first payment." (https://docs.creem.io/features/discounts.md)
- Pre-apply at checkout: `POST /v1/checkouts` field `discount_code` — "Prefill the checkout session with a discount code." (create-checkout.md)
- **No field binds a discount to a customer or a checkout.** Binding must be emulated: random generated code + `max_redemptions: 1` + short `expiry_date` + `applies_to_products` = the target subscription products + `external_id` = our credit id; then verify on `checkout.completed` / `subscription.paid` that `discount` id belongs to the paying customer.
- `checkout.custom_price` cannot be used instead: "Only supported for one-time payment products."
- Units ambiguity: discounts.md SDK example `amount: 1000, // In cents` vs REST example `"amount": 20` (= $20?). **UNVERIFIED which unit the REST API expects** — confirm in test mode (`dry_run`) before coding.
- Discount greater than price: behaviour **UNVERIFIED** (not documented) → cap at first-period price ourselves (the rule already says so).
- Risk: upgrade endpoint "can reject subscriptions that have a discount applied" — whether a spent `once` discount still blocks a later upgrade is **UNVERIFIED**.
- **Verdict: feasible via API with emulated binding**, pending two test-mode checks (amount unit, upgrade after a `once` discount).

### A.12 Refunds

- API: `POST /v1/refunds` with `transaction_id` — "Issue a full refund for a payment … The full remaining refundable amount is resolved automatically." Response `status`: `pending | requiresAction | succeeded | failed | canceled` (https://docs.creem.io/api-reference/endpoint/refund-payment.md).
- **Partial refunds: dashboard only.** Refunds doc: "Choose full or partial refund amount" in the dashboard steps (https://docs.creem.io/features/subscriptions/refunds-and-cancellations.md); the API takes no amount.
- → Monthly 14-day refund (full) can be automated; **annual pro-rata refund needs the owner in the Creem dashboard** (or an owner-queue task generated by us).
- `refund.created`: "`refund_amount` is in `refund_currency`, the currency the customer was charged in" — compare with `transaction.amount_paid`.

### A.13 Test mode

https://docs.creem.io/getting-started/test-mode.md — test API `https://test-api.creem.io`; "All API calls, payments, webhooks, and data are kept separate from your production environment". Test cards: `4111 1111 1111 1111` success, `4507 9900 0000 0028` declined, `4507 9900 0000 0010` insufficient funds. Repo `config.ts` already switches live/test base URLs and secrets.

### A.14 Not found

- Length of the failed-payment retry schedule (grace period): **UNVERIFIED** — searched docs for "retry schedule / dunning"; only "according to the retry schedule" appears.
- Customer credits (`credits.*`) as an invoice offset for subscriptions: not documented as such; docs describe a balance to "draw down against it for future purchases or service usage" — not a substitute for A.11.

---

## B. Google — Grounding with Google Search

### B.1 Gemini API Additional Terms (effective March 23, 2026)

https://ai.google.dev/gemini-api/terms#grounding-with-google-search
- "will only display the Grounded Results with the associated Search Suggestion(s) to the end user who submitted the prompt."
- "You will not … cache, frame, syndicate, resell, analyze, train on, or otherwise learn from Grounded Results or Search Suggestions."
- "will not … copy, store, or implement any click tracking, Link-tracking or other monitoring of Grounded Results". Storage exceptions: up to 2 years only to optimize display, for the end user's own chat history, or temporarily for a refinement call.

### B.2 Google Cloud (Vertex / "Gemini platform") Service Specific Terms, section 20(k) (page last modified December 20, 2026)

https://cloud.google.com/terms/service-terms
- "Customer will only display the Grounded Results with the associated Search Suggestion(s) to the End User who submitted the prompt"
- "Will not … cache, frame, syndicate, resell, analyze, train on, or otherwise learn from Grounded Results or Search Suggestions."
- Storage exceptions (3.1–3.3) mirror the Gemini API: display optimisation, the user's chat history, legal compliance; end users may store individual results but not "to be used to create a database."
- "Web Grounding for business" (20(l)): "Section 20(k) (Grounding with Google Search) also applies".

**Conclusion: Vertex AI does not allow it either.** Monitoring (storing, comparing week over week, showing to an account other than a prompt author, computing metrics) is prohibited on both channels. Gemini stays without search; no owner proposal arises.

---

## C. Prices (USD, checked 2026-12-23)

### C.1 Models used in the repo

| Engine | Model id | Where |
|---|---|---|
| OpenAI | `gpt-5.6-luna` (`OPENAI_DEFAULT_MODEL`, env `OPENAI_MODEL`) | `packages/ai/src/openai-provider.ts:65`; Responses API, tool `{type:'web_search'}`, `max_tool_calls` |
| Anthropic | `claude-sonnet-5` (`DEFAULT_ANTHROPIC_MODEL`); action plan `claude-opus-5` | `anthropic-provider.ts:130`, `apps/api/src/integrations/anthropic-config.ts:11,19`; tool `web_search_20250305`, `max_uses` |
| Google | `gemini-3.8-flash` (`GEMINI_DEFAULT_MODEL`) | `gemini-provider.ts:87`; `googleSearch` tool only when `webSearch` |
| Perplexity | `sonar` (`PERPLEXITY_DEFAULT_MODEL`), Chat Completions, `search_context_size: 'low'` | `perplexity-provider.ts:86,197` |

### C.2 OpenAI — https://developers.openai.com/api/docs/pricing (per 1M tokens)

| Model | Input | Cached | Output | Batch in/out |
|---|---|---|---|---|
| `gpt-5.6-luna` (in use) | $0.20 | $0.02 | $1.20 | $0.10 / $0.60 |
| `gpt-6-luna` (half price, supports `web_search` and Batch per https://developers.openai.com/api/docs/models/gpt-6-luna) | $0.10 | $0.01 | $0.50 | $0.05 / $0.25 |
| `gpt-5.4-nano` | $0.20 | $0.02 | $1.25 | $0.10 / $0.625 |
| `gpt-4.1-mini` | $0.40 | $0.10 | $1.60 | $0.20 / $0.80 |
| `gpt-4o-mini` | $0.15 | $0.075 | $0.60 | $0.075 / $0.30 |

- Web search: "Web search (incl. images) | $10.00 / 1k calls + Search content tokens billed at model rates."; `web_search_preview` (non-reasoning) "$25.00 / 1k calls + Search content tokens are free."
- Search content tokens: "tokens retrieved from the search index and fed to the model". For `gpt-4o-mini`/`gpt-4.1-mini` they are "billed as a fixed block of 8,000 input tokens per call."
- `gpt-5.6-luna` default `reasoning.effort` is `medium` (model page) → reasoning tokens billed as output; the provider sends no reasoning setting.
- Background-mode discount (30%/40%) lists GPT‑6 Luna but **not** GPT‑5.6 Luna.
- Batch: "50% cost discount compared to synchronous APIs" and `/v1/responses` is a batch endpoint (https://developers.openai.com/api/docs/guides/batch.md). Whether the hosted `web_search` tool runs inside Batch: **UNVERIFIED** (neither the batch nor the web-search guide states it).
- Display rule (web-search guide): "you must show inline citations as prominent, clickable links."
- Cheapest sensible extraction model: `gpt-6-luna` ($0.10/$0.50); fallback `gpt-4o-mini`.

### C.3 Anthropic — https://platform.claude.com/docs/en/about-claude/pricing (per 1M tokens)

| Model | Input | Cache hit | Output | Batch in/out |
|---|---|---|---|---|
| Claude Sonnet 5 (`claude-sonnet-5`, in use) | $2 | $0.20 | $10 | $1 / $5 |
| Claude Opus 5 (`claude-opus-5`, action plan) | $5 | $0.50 | $25 | $2.50 / $12.50 |
| Claude Haiku 5.5 (`claude-haiku-5-5`, prompts ≤100k) | $0.10 | $0.01 | $0.50 | $0.05 / $0.25 |

- Sonnet 5 footnote: "The $2/$10 … introductory pricing … is now the standard price. The previously scheduled increase to $3/$15 … will not occur."
- Web search: "$10 USD per 1,000 searches, plus standard token costs for search-generated content. Search results count as input tokens". "A web search that fails with an error is not billed."
- Batch supports web search: "All server tools (web search, web fetch, code execution …) work in batch requests." (https://platform.claude.com/docs/en/build-with-claude/batch-processing.md). Batch discount is "50 percent … on both input and output tokens" — whether the $10/1k search fee is also halved: **UNVERIFIED** (not stated; assume not).
- Display rule: "When displaying API outputs directly to end users, citations must be included to the original source." (web-search-tool.md)
- `claude-sonnet-5` and `claude-opus-5` are Active, retirement "Not sooner than June 30, 2027" / "July 24, 2027" (model-deprecations.md).
- Cheapest extraction model: Claude Haiku 5.5 ($0.10/$0.50).

### C.4 Google Gemini — https://ai.google.dev/gemini-api/docs/pricing (paid tier, per 1M tokens)

| Model | Input | Output (incl. thinking) | Batch in/out |
|---|---|---|---|
| `gemini-3.8-flash` (in use) | **$0.75 through 2026-12-31, $1.50 from 2027-01-01** | **$3.75 → $7.50 from 2027-01-01** | $0.375/$1.875 → $0.75/$3.75 |
| `gemini-3.5-flash-lite` | $0.30 | $2.50 | — |
| `gemini-3.1-flash-lite` | $0.25 | $1.50 | — |
| `gemini-2.5-flash-lite` | $0.10 | $0.40 | — |

- Grounding (Gemini 3+): "5,000 free search requests per month (shared across all Gemini 3 and newer models), then $14 per 1,000 requests", daily cap 1,500 RPD. Not used (section B).
- Paid tier "Used to improve our products: No"; free tier "Yes".
- `gemini-2.5-flash-lite` "is not deprecated and remains available … until further notice" but "Access … requires prior Gemini 2.5 model usage" (deprecations page).
- Cheapest extraction: `gemini-2.5-flash-lite` if the account has access, else `gemini-3.1-flash-lite`.

### C.5 Perplexity — https://docs.perplexity.ai/docs/getting-started/pricing.md

- **Sonar Chat Completions is retired.** "Sonar Chat Completions support ended on September 27, 2026. Synchronous and streaming requests keep working: they are being reformulated as Agent API requests" (https://docs.perplexity.ai/docs/agent-api/migrate-from-sonar/overview.md). Current billing of a reformulated `sonar` chat request: **UNVERIFIED** (pricing page no longer lists Sonar request fees or `search_context_size` tiers).
- Agent API model `perplexity/sonar`: $0.25 in / $2.50 out / $0.0625 cache read (https://docs.perplexity.ai/docs/agent-api/models.md). Mapping: "`sonar` | `"effort": "fast"`, or `"model": "perplexity/sonar"` with `"tools": [{"type": "web_search"}]`" (how-to.md).
- Tool fees: `web_search` standard "$0.0025 per invocation"; Fast Search "$0.001 per invocation".
- Search context budget: `max_tokens` / `max_tokens_per_page` on `web_search`; "You are charged for the exact number of search context tokens consumed".
- `effort: "fast"` runs `openai/gpt-6-luna` (fallback `openai/gpt-5.6-luna`) with Fast Search — i.e. **not a Perplexity model**; benchmark cost ~$0.0014–0.0018 per request (benchmarks page).
- Batch: built-in tools including `web_search` work in batch; "There is no separate batch price." OpenAI models get the `flex` tier (0.5× tokens); "Tool calls bill at their normal price." (https://docs.perplexity.ai/docs/agent-api/batch.md)
- The provider code (`disable_search`, `web_search_options.search_context_size`, `search_results[]`, `usage.num_search_queries`) targets the retired surface → migration to the Agent API (`/v1/responses`) is needed for anything long-lived.

---

## D. Terms on storing API output and showing it to a paying customer

### OpenAI — Services Agreement (Updated December 1, 2025; Effective January 1, 2026)
https://openai.com/policies/services-agreement/
- "Customer: (a) retains all ownership rights in Input; and (b) owns all Output."
- "OpenAI will not use Customer Content to develop or improve the Services, unless Customer explicitly agrees to such use."
- Data retention (https://developers.openai.com/api/docs/guides/your-data.md): abuse-monitoring logs "retained for up to 30 days" by default; ZDR needs approval.
- Summary: storing and showing to our customer is **allowed**; obligation to show clickable citations for web results (C.2).

### Anthropic — Commercial Terms (page shows "Effective Jun 17, 2025")
https://www.anthropic.com/legal/commercial-terms
- "Customer (a) retains all rights to its Inputs, and (b) owns its Outputs."
- "Anthropic may not train models on Customer Content from Services."
- Permission "to power products and services Customer makes available to its own customers and end users".
- Summary: **allowed**; citations must accompany displayed search-based output (C.3).

### Perplexity — API Terms of Service (Last updated January 23, 2026)
https://www.perplexity.ai/hub/legal/perplexity-api-terms-of-service
- Right to use: "receive Output … and display such Output, in each case, solely within the Customer Applications".
- Ownership: "Customer (i) retains all ownership rights in Input and (ii) owns all Output."
- Training: "Perplexity shall not use (or authorize third parties to use) Customer Content to train, retrain, fine-tune or otherwise improve any generative artificial intelligence models."
- Suspension risk: Perplexity may cut a Customer Application that is "competitive with Perplexity".
- Privacy page (https://docs.perplexity.ai/docs/resources/privacy-security.md): "No training by default"; "Zero Data Retention is not default"; third-party model terms apply for models Perplexity serves from other providers.
- Summary: storing and showing inside our app is **allowed** (the task's expectation "only within their app" is wrong — it is "within the Customer Applications", i.e. ours). Perplexity does **not** train on API inputs (task expectation also wrong). Open risk: whether a PDF/email export counts as "within the Customer Applications" — not addressed by the terms; treat PDFs as generated by our app and keep it in the privacy-policy DRAFT.

---

## E. Exchange rates (free, no key)

### NBU (Ukraine, UAH)
- Endpoint (verified live): `https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=USD&json` (optional `&date=YYYYMMDD`).
- Response: JSON array, e.g. `[{"r030":840,"txt":"Долар США","rate":45.1318,"cc":"USD","exchangedate":"23.12.2026","special":"N"}]`. `rate` = UAH per 1 unit.
- Official doc page https://bank.gov.ua/ua/open-data/api-dev returned HTTP 403 to automated fetch → doc quote **UNVERIFIED**; behaviour confirmed by live calls only.

### NBP (Poland, PLN)
- Docs: https://api.nbp.pl/en.html. Endpoint: `https://api.nbp.pl/api/exchangerates/rates/A/USD/?format=json` (table A = middle rates).
- Response (verified live): `{"table":"A","currency":"dolar amerykański","code":"USD","rates":[{"no":"249/A/NBP/2026","effectiveDate":"2026-12-23","mid":4.1542}]}`.
- `/today/`: "If today's table has not been published yet, the 404 error code is returned" → use the plain (last published) endpoint. Limit: "a single enquiry cannot cover a period longer than 93 days."

---

## F. Telegram Bot API (Bot API 10.5 at fetch time)

- Deep link: `https://t.me/your_bot?start=<payload>`; "A-Z, a-z, 0-9, _ and - are allowed. We recommend using base64url … The parameter can be up to 64 characters long." (https://core.telegram.org/bots/features#deep-linking)
- Update shape: "When someone opens a chat with your bot via this link, you will receive: /start airplane" — i.e. `message.text = "/start <payload>"` in a private chat.
- Webhook vs polling: "There are two mutually exclusive ways of receiving updates … getUpdates … and webhooks"; updates "will not be kept longer than 24 hours." (https://core.telegram.org/bots/api#getting-updates)
- `setWebhook.secret_token`: "sent in a header “X-Telegram-Bot-Api-Secret-Token” in every webhook request, 1-256 characters. Only characters A-Z, a-z, 0-9, _ and - are allowed."
- Webhook ports: "443, 80, 88, 8443". `update_id` lets you "ignore repeated updates".

---

## G. Discrepancies with the task statement

1. **Downgrade "from next period, no refund"**: Creem applies every plan change immediately; the default behavior refunds unused time on downgrade. We must schedule the downgrade ourselves and send `proration-none` just before period end.
2. **`proration-charge`** is deprecated and identical to `proration-charge-immediately`; only two real behaviors exist.
3. **"Списание в USD"**: Creem can charge a buyer in a local currency (`fx_currency`, example PLN) while the product stays in USD. The pricing-page note must not promise the card is charged in USD; say the price is set in USD and the bank/Creem may show local currency. Exact trigger **UNVERIFIED**.
4. **Annual pro-rata refund**: the refund API is full-only; partial refunds are dashboard-only → owner action per refund.
5. **Discount crediting**: possible, but a code cannot be bound to a customer/checkout natively; amount unit ambiguous in docs; upgrade may be rejected while a discount is applied. Needs test-mode confirmation before relying on it.
6. **Perplexity `sonar` Chat Completions is retired** (support ended 2026-09-27). The current provider targets a surface being reformulated; costs for that path are unpublished. Plan should migrate to the Agent API (`perplexity/sonar` + `web_search`) for monitoring.
7. **Perplexity terms**: display is allowed "within the Customer Applications" (ours), not "only inside Perplexity's app"; and Perplexity does **not** train on API content.
8. **Gemini 3.8 Flash price doubles on 2027-01-01** ($1.50 / $7.50). COSTS.md must use the 2027 price.
9. **Vertex AI** grounding terms are the same as the Gemini API terms → no owner proposal.
10. **OpenAI search content tokens** are billed at model rates on top of $10/1k calls; with `gpt-5.6-luna` reasoning defaults to `medium`, adding output tokens. `gpt-6-luna` is half the token price and supports `web_search` (product decision).
11. Creem webhook list in the task omits `subscription.update` semantics ("without a change of status") and the manual-resend new-`id` trap.

---

## H. Rough cost per query (ESTIMATE)

One question → one engine, 300 input tokens, 600 visible output tokens, standard (non-batch) prices as of 2026-12-23. Assumptions are mine, not provider figures; real counts must come from usage logs.

| Engine (model) | Searches | Assumptions | Est. cost per query |
|---|---|---|---|
| ChatGPT (`gpt-5.6-luna` + `web_search`) | 1 | $0.010 call + 8k search-content tokens ($0.0016) + 1k reasoning tokens ($0.0012) + I/O ($0.0008) | **≈ $0.014** |
| same, worst case | 3 | 3 calls + 3×8k content + 1k reasoning | ≈ $0.037 |
| ChatGPT on `gpt-6-luna` (option) | 1 | $0.010 + 8k×$0.10/M + 1k reasoning×$0.50/M + I/O | ≈ $0.012 |
| Claude (`claude-sonnet-5` + `web_search_20250305`) | 1 | $0.010 search + ~15k result tokens as input ($0.030) + output 600 ($0.006) | **≈ $0.046** |
| same | 2 | $0.020 + ~45k input across two sampling steps ($0.090) + $0.006 | ≈ $0.12 |
| Claude on Haiku 5.5 (option, web-search support **UNVERIFIED**) | 1 | $0.010 + 15k×$0.10/M + 600×$0.50/M | ≈ $0.012 |
| Gemini (`gemini-3.8-flash`, no search), 2026 price | 0 | 300 in + 600 out + ~1k thinking | ≈ $0.006 |
| Gemini, **2027 price** | 0 | same | **≈ $0.012** |
| Perplexity Agent API (`perplexity/sonar` + `web_search` standard) | 1 | $0.0025 + ~6k search context ($0.0015) + I/O ($0.0016) | **≈ $0.0056** |
| same with Fast Search | 1 | $0.001 + same tokens | ≈ $0.004 |
| Perplexity `effort: "fast"` | ~1 | published benchmark range | ≈ $0.0014–0.002 |
| Extraction (answer → JSON), per answer | 0 | ~1.5k in / 300 out on `gpt-6-luna`, Haiku 5.5 or `gemini-2.5-flash-lite` | ≈ $0.0003 |

Key takeaways: search fees dominate ChatGPT ($0.010) and Claude ($0.010 plus heavy result tokens). Claude Sonnet 5 with basic search is the most expensive engine by ~3–4×. Batch (Anthropic −50% tokens; OpenAI −50%, web search in batch unverified) can roughly halve token parts but not search fees.

---

## UNVERIFIED (what was tried)

1. Creem fixed-discount `amount` unit via REST (cents vs whole units) — discounts.md shows both; OpenAPI example `20`. Needs test-mode `dry_run`.
2. Creem: whether a used `once` discount blocks later `/upgrade` — only "can reject subscriptions that have a discount applied" found.
3. Creem: proration behaviour when switching monthly ↔ yearly product via `/upgrade` — not documented.
4. Creem: failed-payment retry schedule length (grace) — docs search found none.
5. Creem: whether local-currency (`fx_`) charging is automatic or buyer-chosen.
6. Creem: behaviour when a fixed discount exceeds the price.
7. OpenAI: hosted `web_search` inside the Batch API — not stated in batch or web-search guides.
8. Anthropic: whether the Batch 50% discount applies to the $10/1k search fee — pricing page says tokens only.
9. Anthropic: web search support on Claude Haiku 5.5 — not checked via Models API (`capabilities.server_tools.web_search.supported`).
10. Perplexity: billing of legacy `sonar` Chat Completions requests after reformulation — no longer on the pricing page.
11. NBU API doc page — HTTP 403 to automated fetch; endpoint verified by live calls instead.
12. Per-query token counts (search content tokens, reasoning tokens) — estimates only; no repo usage logs read.
