# Monitoring subscription — cost model

Version 2, 2026-12-23 (council decisions D-C4, D-C5 applied). Prices from `docs/monitoring/FACTS.md` (checked 2026-12-23), Gemini at its **2027** price. All amounts USD. "Bound" = the most a request can cost under the caps we enforce, with every model step of a search request billed; "typical" = FACTS §H estimate, context only. The rule is checked on bounds.

**Result:** every tier is at or below ~25% of (annual price / 12) at worst case, **with no change to prices, sites, questions, weekly/monthly split, engines or reports**:

| Tier | Worst case / month | 30% cap | Share of annual/12 |
|---|---|---|---|
| Monitor | **$5.86** | $7.25 | **24.3%** |
| Pro | **$16.68** | $19.75 | **25.3%** |
| Agency | **$45.71** | $62.25 | **22.0%** |
| Extra Agency site | **$1.37** | $3.75 | **11.0%** |

The levers are invisible to the customer: per-answer caps (1 search for ChatGPT and Claude), Gemini with minimal thinking bounded by `maxOutputTokens`, Perplexity Fast Search with a 4k context, ChatGPT engine on `gpt-6-luna`, a 25% weekly re-ask/retry pool, a 10% monthly retry pool, and a USD budget per monthly scan.

---

## 1. The rule

| Tier | Monthly price | Annual price (10 × monthly) | Annual / 12 | 30% cap |
|---|---|---|---|---|
| Monitor | $29 | $290 | $24.17 | **$7.25** |
| Pro | $79 | $790 | $65.83 | **$19.75** |
| Agency | $249 | $2,490 | $207.50 | **$62.25** |
| Extra Agency site | $15 | $150 | $12.50 | **$3.75** |

Worst case per month (annual billing, averaged) = weekly runs (≤ 53 per annual period incl. the baseline = 4.417 per month) × weekly-run bound + monthly runs (rotation on 3 engines + Claude, incl. 10% retry pool) + grant scans at their USD budget + question generation and drafts. The free snapshot is acquisition cost (section 9). The worst single monthly billing period is checked separately (section 6).

---

## 2. Prices used (per 1M tokens unless stated)

| Engine / use | Model | Input | Output (incl. reasoning) | Search |
|---|---|---|---|---|
| ChatGPT | `gpt-6-luna` (v1 used `gpt-5.6-luna`: $0.20 / $1.20) | $0.10 | $0.50 | $10 / 1k calls + search content at input rate |
| Perplexity | `perplexity/sonar` (Agent API) | $0.25 | $2.50 | Fast Search $0.001 / invocation (standard $0.0025) + context at input rate |
| Gemini (no search) | `gemini-3.8-flash`, **2027** | $1.50 | $7.50 | none |
| Claude | `claude-sonnet-5` | $2.00 | $10.00 | $10 / 1k searches + results as input |
| Extraction, drafts | `gpt-6-luna` | $0.10 | $0.50 | none |

One price row per model at the 2027 price in `apps/api/config/monitoring/ai-prices.json`. Creem fee (not API): 3.9% + $0.40 per transaction (`packages/export/src/econ.ts:25-26`).

---

## 3. Per-answer bounds

Common caps: prompt ≤ 1,500 tokens; search content ≤ 16,000 tokens per search (the response contract's `maxSearchContentTokens`); every model step re-reads the prompt and the search results gathered so far.

| Engine | v1 caps, recomputed honestly | v2 caps (chosen) | v2 bound computation | v2 bound |
|---|---|---|---|---|
| ChatGPT | `gpt-5.6-luna`, 1 search, 2 steps: **$0.0162** | `gpt-6-luna`, 1 search, `max_output_tokens` 2,000, effort low | $0.0100 search + (2 × 1,500 + 16,000 = 19,000) × $0.10/M ($0.0019) + 2,000 × $0.50/M ($0.0010) | **$0.0129** |
| Perplexity | standard search, 6k context, 2 invocations, 3 steps (1.5k + 7.5k + 13.5k = 22.5k input): **$0.0131** | Fast Search, 4k context, 2 invocations reserved, 3 steps, output ≤ 1,000 | 2 × $0.001 + (1,500 + 5,500 + 9,500 = 16,500) × $0.25/M ($0.0041) + 1,000 × $2.50/M ($0.0025) | **$0.0086** |
| Gemini | thinking 500 + output 1,000: **$0.0135** | minimal thinking, `maxOutputTokens` 1,000 as the billed-output bound | 1,500 × $1.50/M ($0.0023) + 1,000 × $7.50/M ($0.0075) | **$0.0098** |
| Claude (monthly) | 1 search, 2 steps: **$0.0580** | unchanged | $0.0100 search + (1,500 + 1,500 + 16,000) × $2/M ($0.0380) + 1,000 × $10/M ($0.0100) | **$0.0580** |
| Extraction (per answer, cache misses) | $0.0006 | ≤ 3,000 in / 500 out | 3,000 × $0.10/M + 500 × $0.50/M | **$0.0006** |

Derived (v2):
- **Weekly question** (ChatGPT + Perplexity + Gemini + 3 extractions) = 0.0129 + 0.0086 + 0.0098 + 0.0018 = **$0.0331** (v1 honest: $0.0446)
- **Weekly question with the 25% pool** = **$0.0413**
- **Monthly rotation question with the 10% retry pool** = 0.0331 × 1.10 = **$0.0364**
- **Claude monthly question with the 10% retry pool** = 0.0586 × 1.10 = **$0.0645**
- **Generation + drafts per site per service month** = 2 generations on Sonnet (≤ 2,000 in / 2,000 out, $0.024 each) + 10 drafts on `gpt-6-luna` ($0.0014 each) = $0.062 → budget **$0.07**

### Monthly full scan (grant scan)

Runs the existing scan pipeline with default providers (Claude + ChatGPT), **1 search per request** (test), and a USD budget enforced per request by the SpendGuard decorator (reserve bound, settle actual). One scan: 1 question generation + 2 direct × 2 providers + 4 discovery × 2 providers + ≤ 12 evaluations + 1 UX review (Complete only).

| | Basic (Monitor) | Complete (Pro, Agency) |
|---|---|---|
| Brief's literal "at its AI-request limit": 100 × the costliest request with 1 search (Claude: $0.01 search + 2 steps of 8,000 prompt + 16,000 results = 32,000 input × $2/M + 2,000 output × $10/M = $0.094) | $9.40 | $9.40 |
| **Enforced USD budget (used below)** | **$1.20** | **$1.30** |

The literal costing alone exceeds Monitor's whole 30% cap ($7.25), so it cannot be the bound; the per-scan USD budget is.

The USD budget replaces the brief's "costed at its AI-request limit" (owner item for explicit acceptance). A scan reaching it records the remaining AI questions as "monthly cost limit reached" (GEO module Partial with that reason); retry/process are refused once the grant budget is spent (D-C6).

---

## 4. Before: brief as written, provider-default caps

Default per-request caps (`AI_REQUEST_CAPS`, `packages/contracts/src/limits.ts:144`: up to 8 searches, output 2,000 + reasoning 4,000), all model steps billed, no re-ask cap (every answer flips: ×2), monthly scan priced at its 100-request limit with the costliest request type (Claude, 8 searches: $1.396).

| Per answer (bound) | ChatGPT `gpt-5.6-luna` $0.1155 | Perplexity standard $0.0824 | Gemini $0.0473 | Claude $1.279 | Weekly question $0.2470 |
|---|---|---|---|---|---|

| Tier | Weekly | Monthly rotation | Claude | Scans | Gen + drafts | **Total** | Share of annual/12 |
|---|---|---|---|---|---|---|---|
| Monitor | $54.55 | — | — | $139.60 | $0.07 | **$194.22** | 804% ✗ |
| Pro | $109.10 | $12.35 | $31.99 | $418.80 | $0.21 | **$572.45** | 870% ✗ |
| Agency | $218.20 | $49.40 | $127.96 | $1,396.00 | $0.70 | **$1,792.26** | 864% ✗ |

---

## 5. Lever ladder (each step keeps every customer-visible value)

Average month, annual billing, budget model of D-C4 (≤ 53 weekly runs per year, 10% monthly retry pool, grant budgets $1.20/$1.30).

| Step | Monitor | Pro | Agency |
|---|---|---|---|
| v1 caps, recomputed with every model step billed | $7.43 (30.7%) ✗ | $20.49 (31.1%) ✗ | $54.58 (26.3%) |
| + Gemini minimal thinking, `maxOutputTokens` bound | $6.91 (28.6%) | $19.24 (29.2%) | $51.69 (24.9%) |
| + Perplexity Fast Search, 4k context | $6.29 (26.0%) | $17.76 (27.0%) | $48.21 (23.2%) |
| + ChatGPT engine on `gpt-6-luna` **(chosen; configured run bounds rounded up to the cent)** | **$5.86 (24.3%)** | **$16.68 (25.3%)** | **$45.71 (22.0%)** |

Changes that go into config and the PR (all **[CHANGED]**, none visible in the tariff table): ChatGPT model `gpt-6-luna` (a model change is marked on trends like any other); Perplexity Fast Search + 4k context; Gemini minimal thinking with `maxOutputTokens` 1,000; ChatGPT and Claude 1 search per answer; 25% weekly pool; 10% monthly retry pool; grant-scan USD budgets; ≤ 2 generations and ≤ 10 drafts per site per service month.

Unchanged from the brief: prices, sites (1/3/10 + $15), question pools (25/100/300), weekly sets (25/50/100), monthly rotation and Claude sets (–/25/100), competitors (3/5/5), scan plans (Basic/Complete/Complete), reports (none/PDF/branded PDF).

---

## 6. Final worst case per tier

| Tier | Weekly runs: 4.417 × run bound | Monthly runs (rotation + Claude, ×1.10) | Grant scans | Gen + drafts | **Worst case** | Share of annual/12 |
|---|---|---|---|---|---|---|
| Monitor (25 weekly, 1 site, Basic) | 4.417 × $1.04 = $4.59 | — | 1 × $1.20 | $0.07 | **$5.86** | **24.3%** |
| Pro (50 weekly, 50 rotation, 25 Claude, 3 sites) | 4.417 × $2.07 = $9.14 | $1.82 + $1.61 = $3.43 | 3 × $1.30 = $3.90 | $0.21 | **$16.68** | **25.3%** |
| Agency (100 weekly, 200 rotation, 100 Claude, 10 sites) | 4.417 × $4.14 = $18.29 | $7.27 + $6.45 = $13.72 | 10 × $1.30 = $13.00 | $0.70 | **$45.71** | **22.0%** |
| Extra Agency site (site slot only; questions are per account) | — | — | $1.30 | $0.07 | **$1.37** | **11.0%** |

Agency with 10 extra sites: $59.41 against annual/12 of $332.50 → 17.9%.

**Worst single monthly billing period** (31 days → 5 weekly runs): Monitor $6.47 (26.8% of annual/12; 22.3% of the $29 monthly price), Pro $17.89 (27.2%; 22.6% of $79), Agency $48.12 (23.2%; 19.3% of $249). Even this extreme month stays under 30% of annual/12.

---

## 7. Runtime caps that enforce these numbers (values for `apps/api/config/monitoring/tiers.json`)

All enforced by reserve-before-call through the SpendGuard decorator; overshoot is bounded by one request (an actual above its bound is settled, then blocks the budget and alerts the owner). Micro-USD in config, dollars here.

| Value | Monitor | Pro | Agency | Note |
|---|---|---|---|---|
| Weekly-run bound per account **[NEW]** | $1.04 | $2.07 | $4.14 | weekly answers + 25% pool + extraction |
| Monthly-run bound per service month **[NEW]** | — | $3.43 | $13.72 | rotation + Claude + extraction, 10% retry pool |
| Grant-scan budget per site per service month **[NEW]** | $1.20 | $1.30 | $1.30 (+ per extra site) | grant `committedMicroUsd`, also drawn from the account period budget |
| Generation + drafts per site per service month **[NEW]** | $0.07 | $0.07 | $0.07 | ≤ 2 generations, ≤ 10 drafts |
| Weekly runs per billing period | ceil(days/7): 4–5 monthly, 53 annual | same | same | baseline included |
| Planned weekly answers / pool | 75 / 19 | 150 / 38 | 300 / 75 | per-run cap = site share × 1.25 |
| Planned monthly answers / retry pool | 0 / 0 | 175 / 18 | 700 / 70 | |
| Grant-scan AI request limit | 100 | 100 | 100 | budget binds first |

Account budget per **billing period** (`MonitoringBudget`, one row per kind):

| Kind | Monitor monthly period (31 d / 28 d) | Pro monthly period (31 d / 28 d) | Agency monthly period (31 d / 28 d) | Monitor annual | Pro annual | Agency annual |
|---|---|---|---|---|---|---|
| weekly-runs | $5.20 / $4.16 | $10.35 / $8.28 | $20.70 / $16.56 | $55.12 | $109.71 | $219.42 |
| monthly-runs | — | $3.43 | $13.72 | — | $41.16 | $164.64 |
| grant-scans | $1.20 | $3.90 | $13.00 | $14.40 | $46.80 | $156.00 |
| generation | $0.07 | $0.21 | $0.70 | $0.84 | $2.52 | $8.40 |
| **Total** | **$6.47 / $5.43** | **$17.89 / $15.82** | **$48.12 / $43.98** | **$70.36** | **$200.19** | **$548.46** |

Each extra Agency site adds $1.37 per service month (grant-scans + generation). On upgrade mid-period the caps become the new tier's caps for the same period; committed spend is kept.

Service-wide: `MONITORING_DAILY_USD_CAP` (default $30) over all monitoring spend incl. grant scans and snapshots; when hit, jobs are deferred to the next UTC day within the same period. Recommended setting: (Σ live accounts' monthly worst case / 28) × 1.5, reviewed weekly in the first month.

---

## 8. Sensitivity

| Change | Effect | Verdict |
|---|---|---|
| ChatGPT allowed 2 searches | +$0.0118 per answer → Monitor $7.49 (31.0%) | breaks Monitor — the 1-search cap is load-bearing |
| ChatGPT on `gpt-5.6-luna` instead of `gpt-6-luna` | +$0.0033 per answer → Monitor $6.29 (26.0%), Pro $17.76 (27.0%) (ladder step 3) | still within 30%, margin smaller |
| Gemini thinking not covered by `maxOutputTokens` (+1,000 tokens) | +$0.0075 per answer → Monitor $6.90 (28.5%), Pro $19.16 (29.1%) | within 30%; bound-violation alert fires; caps adjusted |
| Perplexity verified at 1 invocation | bound $0.0053 (−$0.0034) | more headroom |
| Claude Haiku 5.5 for monthly Claude (web search support unverified) | bound ≈ $0.0124 vs $0.058 | large saving if supported |
| Batch (Gemini weekly, Claude monthly) | −≈50% of their token parts | not relied on |
| Search content above 16,000 tokens per search | outside the response contract; settled anyway | overshoot bounded by one request, then blocked |

---

## 9. Free visibility snapshot (acquisition cost, outside tier budgets)

10 questions × (ChatGPT $0.0129 + Perplexity $0.0086 + 2 extractions $0.0012) = $0.227 + generation $0.008 = **$0.24 per snapshot (bound)**. Own daily sub-cap `MONITORING_SNAPSHOT_DAILY_USD_CAP` $5 (stops before the service cap) and `MONITORING_SNAPSHOT_DAILY_LIMIT` 20 → at most $4.80/day, ≈ $146/month. Cost per paying customer at 2% / 5% / 10% conversion: $12.00 / $4.80 / $2.40.

---

## 10. Non-API costs (informational, not part of the 30% rule)

| | Monitor | Pro | Agency |
|---|---|---|---|
| Creem fee per month, monthly billing | $1.53 | $3.48 | $10.11 |
| Creem fee per month, annual billing | $0.98 | $2.60 | $8.13 |
| Margin after worst-case API + fee, annual billing | $17.33 | $46.55 | $153.66 |

Email (Resend), Telegram (free) and crawl egress for weekly health checks (≤ 11 pages per site per week, counted by the existing egress accounting) are not included.

---

## 11. Assumptions and unverified inputs

1. Prompt ≤ 1,500 tokens per monitoring question; enforced by truncation.
2. Search content ≤ 16,000 tokens per search (response contract; one Anthropic search measured 10–13k on 2026-09-22, `limits.ts`); Perplexity context bounded by `max_tokens` 4,000 per invocation.
3. Every model step of a search request is billed for the prompt plus results gathered so far: ChatGPT and Claude 2 steps with 1 search; Perplexity 3 steps with 2 invocations reserved (invocation count per request not documented as cappable — FACTS C.5).
4. Gemini `maxOutputTokens` is assumed to bound billed thinking tokens with minimal thinking — to verify on real usage; sensitivity in section 8.
5. OpenAI hosted `web_search` inside Batch and an Anthropic batch discount on search fees: unverified, not used.
6. Release rules: only errors proven pre-billing release a reservation; timeouts, aborts and 5xx are settled at the bound (worst case already counted).
7. Grant-scan worst case is the enforced USD budget; a scan that reaches it is Partial with a stated reason.
8. After the first 4 weeks of real usage the bounds are compared with settled actuals (owner review); bounds and budgets live in config.
