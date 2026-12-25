# Monitoring subscription — cost model

Version 3, 2026-12-23 (decisions D-C4, D-C5, D-C17–D-C21 applied). Prices are from `docs/monitoring/FACTS.md` (checked 2026-12-23), with Gemini at its **2027** price. All amounts are USD. A "bound" is the most a request can cost under the caps we enforce, counting every model step of a search request. Each step adds 1,000 tokens for provider tool/system tokens and the re-read of step 1. The rule is checked against bounds.

**Result.** The headline is the **worst single billing month**: a 31-day period with 5 weekly runs, baseline included. Every tier stays under 30% of (annual price / 12), and nothing changes in prices, sites, questions, the weekly/monthly split, engines or reports:

| Tier | Worst billing month | Share of annual/12 | Averaged month (53 weekly runs / 12) | Share | 30% cap |
|---|---|---|---|---|---|
| Monitor | **$6.67** | **27.6%** | $6.04 | 25.0% | $7.25 |
| Pro | **$18.58** | **28.2%** | $17.33 | 26.3% | $19.75 |
| Agency | **$49.90** | **24.0%** | $47.40 | 22.8% | $62.25 |
| Extra Agency site | **$1.37** | **11.0%** | $1.37 | 11.0% | $3.75 |

**USD budgets are the guarantee (D-C19).** Each account has USD budgets per billing period and per kind, and spend is reserved before every call. Overshoot is limited to one request. The request-count pools (re-asks, retries) are sized so that their count-cap worst case fits inside those USD budgets. If actual costs are higher than the bounds, the USD budget stops the run first (`budget-stopped`), before the pool is used up. Spend cannot exceed the figures above.

---

## 1. The rule

| Tier | Monthly price | Annual price (10 × monthly) | Annual / 12 | 30% cap |
|---|---|---|---|---|
| Monitor | $29 | $290 | $24.17 | **$7.25** |
| Pro | $79 | $790 | $65.83 | **$19.75** |
| Agency | $249 | $2,490 | $207.50 | **$62.25** |
| Extra Agency site | $15 | $150 | $12.50 | **$3.75** |

**Worst billing month** = 5 weekly runs × the weekly-run budget, plus one service month of:
- monthly runs (rotation questions on 3 engines, plus Claude, plus their retry pools);
- grant scans at their USD budget;
- question generation and drafts.

**Averaged month** = the annual period budget / 12, with ≤ 53 weekly runs.

The free snapshot is acquisition cost (section 9).

---

## 2. Prices used (per 1M tokens unless stated)

| Engine / use | Model | Input | Output (incl. reasoning) | Search |
|---|---|---|---|---|
| ChatGPT | `gpt-6-luna` (`gpt-5.6-luna` for comparison: $0.20 / $1.20) | $0.10 | $0.50 | $10 / 1k calls + search content at input rate |
| Perplexity | `perplexity/sonar` (Agent API) | $0.25 | $2.50 | Fast Search $0.001 / invocation (standard $0.0025) + context at input rate |
| Gemini (no search) | `gemini-3.8-flash`, **2027** | $1.50 | $7.50 | none |
| Claude | `claude-sonnet-5` | $2.00 | $10.00 | $10 / 1k searches + results as input |
| Extraction, drafts | `gpt-6-luna` | $0.10 | $0.50 | none |

Each model has one price row, at its 2027 price, in `apps/api/config/monitoring/ai-prices.json`. The Creem fee (not an API cost) is 3.9% + $0.40 per transaction (`packages/export/src/econ.ts:25-26`).

---

## 3. Per-answer bounds

Common caps:
- the prompt is ≤ 1,500 tokens;
- search content is ≤ 16,000 tokens per search (`maxSearchContentTokens` in the response contract);
- each model step re-reads the prompt and the results gathered so far, plus 1,000 overhead tokens (D-C21).

| Engine | Caps | Input tokens billed | Bound |
|---|---|---|---|
| ChatGPT | `gpt-6-luna`, `max_tool_calls` 1, effort low, `max_output_tokens` 2,000; `search_context_size: 'low'` if `gpt-6-luna` accepts it (unverified, not relied on) | 2 steps: (1,500 + 1,000) + (1,500 + 16,000 + 1,000) = 21,000 | $0.0100 + $0.0021 + 2,000 × $0.50/M = **$0.0131** |
| Perplexity | Fast Search, `max_tokens` 4,000 per invocation, 2 invocations reserved, output ≤ 1,000 | 3 steps: 2,500 + 6,500 + 10,500 = 19,500 | $0.0020 + $0.0049 + $0.0025 = **$0.0094** |
| Gemini | no tools, minimal thinking, `maxOutputTokens` 1,000 assumed to bound thinking + output (unverified; runtime check in the first week) | 1 step: 2,500 | $0.0038 + $0.0075 = **$0.0113** |
| Claude (monthly) | `max_uses` 1, thinking off, output ≤ 1,000 | 2 steps: 2,500 + 18,500 = 21,000 | $0.0100 + $0.0420 + $0.0100 = **$0.0620** |
| Extraction (per answer, cache miss) | ≤ 3,000 in / 500 out | 4,000 | **$0.00065** |

Derived values:
- **Weekly question** (3 engines + 3 extractions) = 0.0131 + 0.0094 + 0.0113 + 0.0020 = **$0.0357**. This is also the cost of one monthly rotation question.
- **Claude question** (+ extraction) = **$0.0627**.
- **Generation + drafts per site per service month**:
  - 2 generations on Sonnet at ≤ 3,000 in / 2,000 out = $0.026 each;
  - 10 drafts on `gpt-6-luna` = $0.0013 each;
  - total $0.065, so the budget is **$0.07**.

### Pools (D-C19)

Re-asks and retries happen per (question, engine), so pools are kept **per engine**:
- **Weekly:** ceil(20% × weekly questions) extra answers per engine. This covers re-asks on mention flips (typically about 15%) and retries. When a pool runs out, results are marked "unconfirmed" and flagged.
- **Monthly:** ceil(10% × that engine's monthly questions) per engine. This covers retries only.

Count-cap worst case = (questions + pool) × the engine bounds. The USD budgets below are set at exactly this value, rounded up to the cent.

### Monthly full scan (grant scan)

Grant scans use the existing scan pipeline with the default providers, **1 search per request** (test). Each request goes through the spend guard against a USD budget.

| | Basic (Monitor) | Complete (Pro, Agency) |
|---|---|---|
| The brief's literal "at its AI-request limit": 100 × the costliest request with 1 search (Claude: $0.01 search + 2 steps of 8,000 prompt + 1,000 overhead + 16,000 results = 34,000 input × $2/M + 2,000 output × $10/M = $0.098) | $9.80 | $9.80 |
| **Enforced USD budget (used below)** | **$1.20** | **$1.30** |

The literal costing alone ($9.80) is more than Monitor's whole 30% cap ($7.25), so the USD budget replaces it (owner item 5). A scan that hits the budget is marked Partial, with the reason "monthly cost limit reached". The first month of real usage shows whether $1.20/$1.30 leaves too many scans Partial. The budgets can then be raised within the headroom in section 6 (owner item 18).

---

## 4. Before: brief as written, provider-default caps

These figures use:
- the default per-request caps (`AI_REQUEST_CAPS`, `packages/contracts/src/limits.ts:144`: up to 8 searches, output 2,000 + reasoning 4,000);
- every model step billed, but without the 1,000-token step overhead (which would only raise them);
- no re-ask cap (every answer flips, ×2);
- the monthly scan costed at its 100-request limit, using the costliest request type (Claude with 8 searches: $1.396).

Per-answer bounds:

| Engine | Bound |
|---|---|
| ChatGPT `gpt-5.6-luna` | $0.1155 |
| Perplexity standard | $0.0824 |
| Gemini | $0.0473 |
| Claude | $1.279 |
| Weekly question | $0.2470 |

| Tier | Weekly | Monthly rotation | Claude | Scans | Gen + drafts | **Total (averaged month)** | Share of annual/12 |
|---|---|---|---|---|---|---|---|
| Monitor | $54.55 | — | — | $139.60 | $0.07 | **$194.22** | 804% ✗ |
| Pro | $109.10 | $12.35 | $31.99 | $418.80 | $0.21 | **$572.45** | 870% ✗ |
| Agency | $218.20 | $49.40 | $127.96 | $1,396.00 | $0.70 | **$1,792.26** | 864% ✗ |

---

## 5. Lever ladder (worst billing month; every customer-visible value kept)

All rows use: v3 bounds (step overhead included), per-engine pools (weekly 20%, monthly 10%), grant budgets $1.20 / $1.30.

| Step | Monitor | Pro | Agency |
|---|---|---|---|
| Starting caps: `gpt-5.6-luna`, Perplexity standard search with 6k context, Gemini with 500 thinking + 1,000 output | $8.42 (34.8%) ✗ | $22.73 (34.5%) ✗ | $59.53 (28.7%) |
| + Gemini minimal thinking, `maxOutputTokens` as the bound | $7.87 (32.6%) ✗ | $21.42 (32.5%) ✗ | $56.45 (27.2%) |
| + Perplexity Fast Search, 4k context | $7.17 (29.7%) | $19.82 (30.1%) ✗ | $52.77 (25.4%) |
| + ChatGPT engine on `gpt-6-luna` **(chosen)** | **$6.67 (27.6%)** | **$18.58 (28.2%)** | **$49.90 (24.0%)** |

What goes into config and the PR. All of these are marked **[CHANGED]**, and none shows in the tariff table:
- the ChatGPT model is `gpt-6-luna` (trends mark the model change like any other);
- Perplexity uses Fast Search with a 4k context;
- Gemini uses minimal thinking with `maxOutputTokens` 1,000;
- ChatGPT and Claude get 1 search per answer;
- re-ask/retry pools are per engine: 20% weekly, 10% monthly;
- grant scans have USD budgets;
- each site gets ≤ 2 generations and ≤ 10 drafts per service month.

Unchanged from the brief:
- prices;
- sites (1/3/10 + $15 per extra site);
- question pools (25/100/300);
- weekly sets (25/50/100);
- monthly rotation and Claude sets (–/25/100 and –/25/100);
- competitors (3/5/5);
- scan plans (Basic/Complete/Complete);
- reports (none/PDF/branded PDF).

---

## 6. Final worst case per tier

| Tier | Weekly-run budget = (questions + per-engine pool) × $0.0357 | Monthly runs = (rotation + pool) × $0.0357 + (Claude + pool) × $0.0627 | Grant scans | Gen + drafts | **Worst billing month (5 runs)** | Share of annual/12 | Share of monthly price |
|---|---|---|---|---|---|---|---|
| Monitor (25 weekly, 1 site, Basic) | (25 + 5) → **$1.08** | — | $1.20 | $0.07 | 5 × $1.08 + $1.27 = **$6.67** | **27.6%** | 23.0% |
| Pro (50 weekly, 50 rotation, 25 Claude, 3 sites) | (50 + 10) → **$2.15** | (50 + 5) + (25 + 3) → **$3.72** | 3 × $1.30 = $3.90 | $0.21 | 5 × $2.15 + $7.83 = **$18.58** | **28.2%** | 23.5% |
| Agency (100 weekly, 200 rotation, 100 Claude, 10 sites) | (100 + 20) → **$4.29** | (200 + 20) + (100 + 10) → **$14.75** | 10 × $1.30 = $13.00 | $0.70 | 5 × $4.29 + $28.45 = **$49.90** | **24.0%** | 20.0% |
| Extra Agency site (a site slot; questions are per account) | — | — | $1.30 | $0.07 | **$1.37** | **11.0%** | 9.1% |

Other cases:
- **Averaged month (annual):** Monitor $6.04 (25.0%), Pro $17.33 (26.3%), Agency $47.40 (22.8%).
- **28-day period (4 runs):** Monitor $5.59, Pro $16.43, Agency $45.61.
- **Agency with 10 extra sites:** $63.60 worst month against annual/12 of $332.50, which is 19.1%.

**Headroom to 30% in the worst month:** Monitor $0.58, Pro $1.17 (≈ $0.39 per site), Agency $12.35. This is the room for raising grant-scan budgets after the first month (owner item 18). If more is ever needed, the next invisible lever is a verified single Perplexity invocation, which gives Monitor 25.1% and Pro 26.1% (section 8).

### Mid-period changes (D-C17)

On an upgrade, or when add-on units are added:
- **Switch at once:** weekly answers and the question and site limits. The ceil(days/7) rule still limits the number of runs.
- **Wait for the next service month:** the new tier's per-service-month items, which are the monthly-run budget delta, grant scans for the added sites or units, and the generation delta.

Example: a monthly Monitor customer upgrades to Pro on day 30 of 31.
- Creem charges a prorated ≈ $50 × 1/31 = $1.61.
- The worst extra spend is one weekly run at the Pro budget instead of Monitor's: +$1.07.
- No grant scan and no monthly run is added in that service month.

A prorated payment therefore never buys a full month of extra spend.

### Grace (D-C20)

During the 7-day non-payment grace:
- weekly runs draw only from what is left of the last paid period's weekly-runs budget;
- no new period budget opens until a payment arrives;
- after grace, monitoring pauses.

Grace therefore adds no spend beyond the paid period.

---

## 7. Runtime caps that enforce these numbers (values for `apps/api/config/monitoring/tiers.json`)

Every cap is enforced by reserving before the call, through the spend guard. Overshoot is limited to one request: an actual cost above its bound is still settled, then blocks that budget and alerts the owner. Config stores micro-USD; this table shows dollars.

| Value | Monitor | Pro | Agency | Note |
|---|---|---|---|---|
| Weekly-run budget per account **[NEW]** | $1.08 | $2.15 | $4.29 | = count-cap worst case |
| Weekly pool per engine | 5 | 10 | 20 | ceil(20% × weekly questions) |
| Monthly-run budget per service month **[NEW]** | — | $3.72 | $14.75 | = count-cap worst case |
| Monthly pool per engine (rotation engines / Claude) | — | 5 / 3 | 20 / 10 | ceil(10%) |
| Grant-scan budget per site per service month **[NEW]** | $1.20 | $1.30 | $1.30 (+ per extra site) | stored on the grant; also counts against the account's period budget |
| Generation + drafts per site per service month **[NEW]** | $0.07 | $0.07 | $0.07 | ≤ 2 generations, ≤ 10 drafts |
| Weekly runs per billing period | ceil(days/7): 4–5 monthly, 53 annual | same | same | baseline included |
| Grant-scan AI request limit | 100 | 100 | 100 | the USD budget binds first |

Account budget per **billing period** (`MonitoringBudget`, one row per kind):

| Kind | Monitor monthly (31 d / 28 d) | Pro monthly (31 d / 28 d) | Agency monthly (31 d / 28 d) | Monitor annual | Pro annual | Agency annual |
|---|---|---|---|---|---|---|
| weekly-runs | $5.40 / $4.32 | $10.75 / $8.60 | $21.45 / $17.16 | $57.24 | $113.95 | $227.37 |
| monthly-runs | — | $3.72 | $14.75 | — | $44.64 | $177.00 |
| grant-scans | $1.20 | $3.90 | $13.00 | $14.40 | $46.80 | $156.00 |
| generation | $0.07 | $0.21 | $0.70 | $0.84 | $2.52 | $8.40 |
| **Total** | **$6.67 / $5.59** | **$18.58 / $16.43** | **$49.90 / $45.61** | **$72.48** | **$207.91** | **$568.77** |

Each extra Agency site adds $1.37 per service month (grant-scans + generation) from the next service month onwards (D-C17). After an upgrade, the weekly-runs cap becomes the new tier's cap for the remaining runs of the period. The monthly-runs, grant-scans and generation caps change at the next service month. Committed spend is kept.

Service-wide limits:
- `MONITORING_DAILY_USD_CAP` (default $30) covers all monitoring spend, including grant scans and snapshots. When it is hit, jobs move to the next UTC day within the same period.
- Recommended setting: (Σ live accounts' worst billing month / 28) × 1.5, reviewed weekly during the first month.

---

## 8. Sensitivity (worst billing month)

| Change | Effect | Verdict |
|---|---|---|
| ChatGPT allowed 2 searches | +≈ $0.013 per answer → Monitor ≈ 35%, Pro ≈ 35% | breaks the rule, so the 1-search cap is essential |
| ChatGPT on `gpt-5.6-luna` instead of `gpt-6-luna` | Monitor 29.7%, Pro 30.1% | breaks Pro, so `gpt-6-luna` is required |
| Gemini thinking not covered by `maxOutputTokens` (+1,000 tokens) | +$0.0075 per answer → Monitor 32.2%, Pro 32.3% | Spend still cannot exceed the USD budgets. Runs end `budget-stopped` and the bound-violation alert fires. In the first week, real usage must confirm the assumption, otherwise `maxOutputTokens` is lowered (owner item 10). |
| 25% weekly pool instead of 20% | Monitor 29.0%, Pro 29.0% | within 30%, but no headroom for grant budgets |
| Perplexity verified at 1 invocation | bound $0.0055 → Monitor 25.1%, Pro 26.1% | more headroom |
| Claude Haiku 5.5 for monthly Claude (web search support unverified) | bound ≈ $0.014 vs $0.062 | large saving if supported |
| Batch (Gemini weekly, Claude monthly) | −≈ 50% of their token parts | not relied on |
| Search content above 16,000 tokens per search | outside the response contract; settled anyway | overshoot limited to one request, then blocked |

---

## 9. Free visibility snapshot (acquisition cost, outside tier budgets)

- **Cost per snapshot (bound):** 10 questions × (ChatGPT $0.0131 + Perplexity $0.0094 + 2 extractions $0.0013) = $0.238, plus generation $0.008, = **$0.25**.
- **Daily limits:** a separate snapshot cap, `MONITORING_SNAPSHOT_DAILY_USD_CAP` ($5), stops snapshots before the service cap is reached. `MONITORING_SNAPSHOT_DAILY_LIMIT` is 20. Together they allow at most $5/day, ≈ $150/month.
- **Cost per paying customer:** $12.50 at 2% conversion, $5.00 at 5%, $2.50 at 10%.

---

## 10. Non-API costs (informational, not part of the 30% rule)

| | Monitor | Pro | Agency |
|---|---|---|---|
| Creem fee per month, monthly billing | $1.53 | $3.48 | $10.11 |
| Creem fee per month, annual billing | $0.98 | $2.60 | $8.13 |
| Margin after averaged worst-case API + fee, annual billing | $17.15 | $45.90 | $151.97 |

Not included: email (Resend) and Telegram (free). Crawl egress is the one non-API cost that grows with monitoring, and both sources are metered per location by `recordEgressUsage` (`integrations/crawl-egress-usage.ts`) against the proxy's monthly allowance (`DEFAULT_MONTHLY_TRAFFIC_BYTES` = 1 TB; the log warns at 80%). The counter holds body bytes only, so it is a floor, not the bill (`vnstat` on the VPS is the authority):

| Source | Counted where | Hard ceiling in code | Worst case per month |
|---|---|---|---|
| Weekly health check | `health/health-job.ts`, once per run, after the probes | `MAX_HEALTH_REQUESTS` = 25 requests per run (17 for the crawl, 8 kept back for TLS, timing, the unavailability re-try and `llms.txt`); a page body is capped at `CRAWL_LIMITS.maxHtmlBytes` (5 MiB), `llms.txt` at 64 KiB, a timing sample at 1 KiB; at most 4 sitemap files (index and 3 children) | 25 × 5 MiB = 125 MiB per site per run, 5 runs in a five-week month, so 625 MiB per site; 6.5 GB on an Agency account at its 10 sites, about 0.65% of the allowance |
| Monthly full scan (grant scan) | `orchestrator/run-attempt.ts`, once after the crawl phase (`uncountedCrawlBytes`, so a resumed attempt never counts a page twice) | The Complete plan's `urlLimit` of 50,000 pages at 5 MiB a page, the same crawl as a one-time Complete scan; one scan per site per service month | Bounded by the page count of the site, not by a monitoring cap. Example: a 1,000-page site reads at most 5.2 GB, about 0.5% of the allowance. Ceiling from the code: 50,000 URLs × 5 MiB = 262 GB (262,144,000,000 bytes) per scan, about 26% of the 1 TB allowance, and scans of several sites on one location in the same month add up (three such scans reach 79%, four pass the whole allowance) |

The meter is a warning, not a brake: nothing stops a crawl when the allowance is near. `logEgressUsage` runs after each health run, grant scan or home read is recorded, and again on the egress health timer in `index.ts`; once usage is at or past 80% (800 GB) it warns on every recorded crawl, not once; the scan that crosses 100% is not cut short. What bounds a single scan is `urlLimit` and the 5 MiB body cap, not the meter, so the 80% line is the only early sign that the monthly scans of the large sites need a second location or a lower `urlLimit`.

Neither counts toward the 30% rule (the API budgets above) and neither adds API spend: egress is a flat VPS plan, so the cost of overrunning it is an outage of every crawl, not a bill. The numbers are ceilings from the code; typical page weights are not measured here.

---

## 11. Assumptions and unverified inputs

1. Each monitoring prompt is ≤ 1,500 tokens, enforced by truncation. Each model step adds 1,000 tokens for provider tool/system tokens and the re-read (D-C21).
2. Search content is ≤ 16,000 tokens per search, per the response contract. One Anthropic search was measured at 10–13k tokens on 2026-09-22 (`limits.ts`). Perplexity context is bounded by `max_tokens` 4,000 per invocation.
3. Every model step of a search request is billed. ChatGPT and Claude take 2 steps with 1 search. Perplexity takes 3 steps, with 2 invocations reserved; the docs do not say whether the invocation count can be capped (FACTS C.5).
4. Gemini's `maxOutputTokens` is assumed to bound billed thinking tokens when thinking is minimal. **Unverified.** First-week actuals check it (owner item 10); see section 8 for what happens if it is wrong.
5. `search_context_size: 'low'` on `gpt-6-luna` is unverified. The plan sets it if the API accepts it, but the bound does not depend on it.
6. OpenAI hosted `web_search` inside Batch, and an Anthropic batch discount on search fees, are unverified and not used.
7. Release rules: a reservation is released only for errors proven to happen before billing. Timeouts, aborts and 5xx errors are settled at the bound, which the worst case already counts.
8. The grant-scan worst case is the enforced USD budget. First-month actuals decide whether to raise it within the headroom in section 6.
9. After the first 4 weeks of real usage, the bounds are compared with settled actuals (owner review). Bounds and budgets live in config.
