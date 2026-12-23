// Captures what the monitoring engines really answered for a few questions, as
// fixtures the fake engines can replay later. It makes REAL, PAID provider calls,
// so it needs the explicit --confirm-paid flag and the usual provider keys, and
// it never runs under CI or in a test.
//
//   node --env-file-if-exists=../../.env scripts/monitoring-capture-fixtures.ts \
//     --confirm-paid --out ./captured-answers.json \
//     --question "best dentist in Lviv" --question "where to fix braces in Kyiv" \
//     [--engines chatgpt,perplexity,gemini,claude] [--language uk] [--overwrite]
//
// Money rules, the same as production's:
//   * every call goes Gemini no-search check -> rate limiter -> spend guard ->
//     ledger, with the worst case reserved before the call;
//   * the sum of every planned call's worst case must fit in USD 1 before the
//     first call is made, or the script refuses to start;
//   * the ledger here holds USD 1 and refuses the call that would pass it, so the
//     script stops there even if its plan was wrong.
//
// A response is written only when it passed the response contract and the answer
// parser. The file is a fixture bank to review and merge by hand into
// src/monitoring/runs/fixtures/; this script never edits that directory.

import { existsSync, writeFileSync } from 'node:fs';

import {
  AnthropicProvider,
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  GeminiProvider,
  OpenAiProvider,
  PerplexityAgentProvider,
  SpendLimitReachedError,
  monitoringAiConsent,
  type AiConsent,
  type AiProvider,
  type SpendLedger,
  type SpendReservation,
  type SpendReservationRequest,
} from '@fluxradar/ai';
import { MONITORING_ENGINES, type MonitoringEngine } from '@fluxradar/contracts';

import { readIntegrationConfig } from '../src/integrations/config.ts';
import {
  monitoringPrices,
  monitoringTiers,
  readMonitoringEnv,
  type MonitoringEnv,
} from '../src/monitoring/config.ts';
import { createPriceTable } from '../src/monitoring/costs/pricing.ts';
import { createSpendEstimator } from '../src/monitoring/costs/request-bound.ts';
import { providerRateLimiter } from '../src/monitoring/queue/provider-limiter.ts';
import { answerHash } from '../src/monitoring/runs/answer-json.ts';
import { parseAnswer } from '../src/monitoring/runs/answer-parse.ts';
import {
  ENGINE_CAPS,
  ENGINE_MODEL_KEY,
  buildEngineRequest,
  buildExtractionRequest,
  checkEngineBounds,
  inputAllowanceFor,
} from '../src/monitoring/runs/engine-requests.ts';
import { costReportingFetcher, runCaptureLoop } from '../src/monitoring/runs/capture-control.ts';
import { sendThroughRoad, type RoadDeps } from '../src/monitoring/runs/engines.ts';
import { parseExtractionText } from '../src/monitoring/runs/extraction.ts';
import { readFlag } from './qa-local-database.ts';

/** USD 1, in micro-USD: the most a capture may plan for and the most it may spend. */
const MAX_TOTAL_MICRO_USD = 1_000_000;
const CAPTURE_RUN_ID = 'capture';
/** Only used to run the answer parser: a capture is about the answer, not a brand. */
const PLACEHOLDER_BRAND = { name: 'Placeholder Brand', aliases: [], domain: 'placeholder.test' };

/** USD 1 of room, nothing persisted: the guard's ledger for a run with no database. */
class CaptureLedger implements SpendLedger {
  private committed = 0;
  private sequence = 0;

  get committedMicroUsd(): number {
    return this.committed;
  }

  async reserve(request: SpendReservationRequest): Promise<SpendReservation> {
    if (this.committed + request.amountMicroUsd > MAX_TOTAL_MICRO_USD) {
      throw new SpendLimitReachedError('budget', 'the capture would pass USD 1');
    }
    this.committed += request.amountMicroUsd;
    this.sequence += 1;
    return {
      id: `capture-${this.sequence}`,
      amountMicroUsd: request.amountMicroUsd,
      scope: request.scope,
    };
  }

  async settle(reservation: SpendReservation, actualMicroUsd: number) {
    this.committed += actualMicroUsd - reservation.amountMicroUsd;
    return { boundViolation: actualMicroUsd > reservation.amountMicroUsd };
  }

  async release(reservation: SpendReservation): Promise<void> {
    this.committed -= reservation.amountMicroUsd;
  }
}

function readFlags(args: readonly string[], name: string): string[] {
  const values: string[] = [];
  args.forEach((arg, index) => {
    if (arg !== `--${name}`) return;
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value`);
    values.push(value);
  });
  return values;
}

function chosenEngines(args: readonly string[]): readonly MonitoringEngine[] {
  const raw = readFlag(args, 'engines');
  if (raw === null) return MONITORING_ENGINES;
  const names = raw.split(',').map((name) => name.trim());
  const unknown = names.filter((name) => !(MONITORING_ENGINES as readonly string[]).includes(name));
  if (unknown.length > 0) throw new Error(`unknown engine: ${unknown.join(', ')}`);
  return names as MonitoringEngine[];
}

type CaptureModels = MonitoringEnv['models'];

/** The models the runtime would use: the same MONITORING_*_MODEL variables, read and never written. */
function configuredModels(): CaptureModels {
  const result = readMonitoringEnv(process.env);
  if (result.state === 'invalid') {
    throw new Error(
      `the monitoring configuration is invalid, so the models cannot be read the way the runtime reads them: ${result.problems.join('; ')}`,
    );
  }
  return result.env.models;
}

/** The real adapter for an engine, or null when its key is not set. */
function providerFor(
  engine: MonitoringEngine | 'extraction',
  models: CaptureModels,
  onPerplexityReportedCost: (usd: number) => void,
): AiProvider | null {
  const keys = readIntegrationConfig(process.env);
  switch (engine) {
    case 'chatgpt':
      return keys.openAiApiKey === null
        ? null
        : new OpenAiProvider({ apiKey: keys.openAiApiKey, modelId: models.openai });
    case 'extraction':
      return keys.openAiApiKey === null
        ? null
        : new OpenAiProvider({ apiKey: keys.openAiApiKey, modelId: models.extraction });
    case 'perplexity':
      return keys.perplexityApiKey === null
        ? null
        : new PerplexityAgentProvider({
            apiKey: keys.perplexityApiKey,
            modelId: models.perplexity,
            fetcher: costReportingFetcher(onPerplexityReportedCost),
          });
    case 'gemini':
      return keys.googleAiApiKey === null
        ? null
        : new GeminiProvider({ apiKey: keys.googleAiApiKey, modelId: models.google });
    case 'claude':
      return keys.anthropicApiKey === null
        ? null
        : new AnthropicProvider({ apiKey: keys.anthropicApiKey, modelId: models.anthropic });
  }
}

interface EngineStats {
  readonly model: string;
  calls: number;
  kept: number;
  boundMicroUsd: number;
  actualMicroUsd: number;
  maxInput: number;
  maxOutput: number;
  maxSearches: number;
  /** What the provider itself said the calls cost, USD; null when it reports none. */
  reportedUsd: number | null;
}

function emptyStats(model: string): EngineStats {
  return {
    model,
    calls: 0,
    kept: 0,
    boundMicroUsd: 0,
    actualMicroUsd: 0,
    maxInput: 0,
    maxOutput: 0,
    maxSearches: 0,
    reportedUsd: null,
  };
}

function sampleRequest(engine: MonitoringEngine, language: string) {
  return buildEngineRequest(engine, {
    runId: CAPTURE_RUN_ID,
    questionId: 'sample',
    text: 'sample',
    language,
    attempt: 1,
    sequence: 1,
  });
}

function printTable(stats: ReadonlyMap<MonitoringEngine, EngineStats>, language: string): void {
  const lines = [
    'engine      model                      calls kept  bound$   actual$  reported$  ratio  input/allow  output/cap  search/cap',
  ];
  for (const [engine, row] of stats) {
    const caps = ENGINE_CAPS[engine];
    const ratio = row.boundMicroUsd === 0 ? 0 : row.actualMicroUsd / row.boundMicroUsd;
    lines.push(
      [
        engine.padEnd(11),
        row.model.padEnd(26),
        String(row.calls).padStart(5),
        String(row.kept).padStart(4),
        (row.boundMicroUsd / 1e6).toFixed(4).padStart(8),
        (row.actualMicroUsd / 1e6).toFixed(4).padStart(9),
        (row.reportedUsd === null ? 'n/a' : row.reportedUsd.toFixed(4)).padStart(10),
        ratio.toFixed(2).padStart(6),
        `${row.maxInput}/${inputAllowanceFor(sampleRequest(engine, language))}`.padStart(12),
        `${row.maxOutput}/${caps.maxOutputTokens}`.padStart(11),
        `${row.maxSearches}/${caps.maxSearchUnits}`.padStart(11),
      ].join(' '),
    );
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function extractionFor(
  deps: RoadDeps,
  consent: AiConsent | null,
  inner: AiProvider,
  text: string,
) {
  const road = await sendThroughRoad(
    deps,
    buildExtractionRequest({ runId: CAPTURE_RUN_ID, answerHash: answerHash(text), text }),
    inner,
    { cadence: 'weekly', runId: CAPTURE_RUN_ID, consent, signal: new AbortController().signal },
  );
  if (road.kind !== 'response') return null;
  const lists = parseExtractionText(road.response.rawText);
  return lists === null ? null : { ...lists, fallback: false, costMicroUsd: road.costMicroUsd };
}

type Extraction = NonNullable<Awaited<ReturnType<typeof extractionFor>>>;

interface KeptAnswer {
  readonly text: string;
  readonly question: string;
  readonly citations: readonly { readonly url: string; readonly title: null }[];
}

function fixtureFrom(
  engine: MonitoringEngine,
  questionIndex: number,
  language: string,
  kept: KeptAnswer,
  extraction: Extraction | null,
) {
  const parsed = parseAnswer({
    text: kept.text,
    citations: kept.citations,
    brand: PLACEHOLDER_BRAND,
    trackedCompetitors: [],
    question: kept.question,
    ...(extraction === null ? {} : { extracted: extraction }),
  });
  return {
    id: `captured-${engine}-${questionIndex}`,
    language,
    kind: parsed.positionKind === 'list' ? 'list' : 'prose',
    mentionsBrand: false,
    engines: [engine],
    text: kept.text,
    citations: parsed.citations.map(({ url, title }) => ({ url, title })),
    competitors: (extraction?.businesses ?? []).map((b) => ({ name: b.name, domain: b.domain })),
    tracked: [],
    ...(extraction === null
      ? {}
      : {
          extraction: {
            businesses: extraction.businesses,
            sourceDomains: extraction.sourceDomains,
          },
        }),
    expect: {
      brandMentioned: parsed.brandMentioned,
      position: parsed.position,
      positionKind: parsed.positionKind,
      competitorNames: parsed.competitors.map((c) => c.name),
      citationCount: parsed.citations.length,
      sourceDomains: parsed.sourceDomains,
    },
  };
}

function refuseUnsafeProcess(args: readonly string[]): void {
  if (!args.includes('--confirm-paid')) {
    throw new Error(
      'Refusing to run: this makes paid provider calls. Pass --confirm-paid to proceed.',
    );
  }
  // Any value at all marks a CI system: `CI=1`, `CI=yes` and `CI=true` all count.
  if ((process.env.CI ?? '') !== '') {
    throw new Error('Refusing to run in CI.');
  }
  if (process.env.NODE_ENV === 'test' || process.env.VITEST === 'true') {
    throw new Error('Refusing to run in a test process.');
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  refuseUnsafeProcess(args);
  const questions = readFlags(args, 'question');
  const out = readFlag(args, 'out');
  if (questions.length === 0 || out === null) {
    throw new Error('--question (once or more) and --out are required');
  }
  if (existsSync(out) && !args.includes('--overwrite')) {
    throw new Error(`${out} exists; pass --overwrite to replace it.`);
  }
  const language = readFlag(args, 'language') ?? 'en';
  const models = configuredModels();
  const prices = createPriceTable(monitoringPrices().models);
  const tiers = monitoringTiers();
  checkEngineBounds({ models, tiers, prices });
  const estimator = createSpendEstimator(prices);

  const stats = new Map<MonitoringEngine, EngineStats>();
  const noteReportedCost = (usd: number): void => {
    const row = stats.get('perplexity');
    if (row !== undefined) row.reportedUsd = (row.reportedUsd ?? 0) + usd;
  };
  const providerOf = (engine: MonitoringEngine | 'extraction') =>
    providerFor(engine, models, noteReportedCost);

  const engines = chosenEngines(args).filter((engine) => {
    const available = providerOf(engine) !== null;
    if (!available) process.stderr.write(`skipping ${engine}: its API key is not set\n`);
    return available;
  });
  if (engines.length === 0) throw new Error('no engine has an API key; nothing to capture');
  for (const engine of engines) stats.set(engine, emptyStats(models[ENGINE_MODEL_KEY[engine]]));

  // Nothing is called until the whole worst case is known to fit.
  const extractionBound = estimator.boundMicroUsd(
    buildExtractionRequest({ runId: CAPTURE_RUN_ID, answerHash: 'x', text: 'x' }),
    models.extraction,
  );
  let planned = 0;
  for (const engine of engines) {
    const answerBound = estimator.boundMicroUsd(
      sampleRequest(engine, language),
      models[ENGINE_MODEL_KEY[engine]],
    );
    planned += questions.length * (answerBound + extractionBound);
  }
  if (planned > MAX_TOTAL_MICRO_USD) {
    throw new Error(
      `Refusing to start: the worst case of this capture is USD ${(planned / 1e6).toFixed(4)}, ` +
        `above the USD ${MAX_TOTAL_MICRO_USD / 1e6} limit. Use fewer questions or engines.`,
    );
  }
  process.stdout.write(
    `Planned worst case: USD ${(planned / 1e6).toFixed(4)} for ${questions.length} question(s) on ${engines.join(', ')}.\n`,
  );

  const ledger = new CaptureLedger();
  const deps: RoadDeps = {
    ledger,
    estimator,
    limiter: providerRateLimiter(tiers, () => new Date()),
  };
  const consent = monitoringAiConsent(CAPTURE_RUN_ID, {
    providers: ['openai', 'perplexity', 'google', 'anthropic'],
    noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  });
  const captured: unknown[] = [];
  const signal = new AbortController().signal;

  // A refusal anywhere, extraction included, ends the loop and not the script:
  // the table and whatever already passed are still written below.
  await runCaptureLoop<KeptAnswer, Extraction>(questions.length, engines, {
    async ask(engine, questionIndex) {
      const inner = providerOf(engine);
      const text = questions[questionIndex];
      if (inner === null || text === undefined) return null;
      const row = stats.get(engine) ?? emptyStats(models[ENGINE_MODEL_KEY[engine]]);
      const request = buildEngineRequest(engine, {
        runId: CAPTURE_RUN_ID,
        questionId: `capture-${questionIndex}`,
        text,
        language,
        attempt: 1,
        sequence: questionIndex + 1,
      });
      const road = await sendThroughRoad(deps, request, inner, {
        cadence: engine === 'claude' ? 'monthly' : 'weekly',
        runId: CAPTURE_RUN_ID,
        consent,
        signal,
      });
      row.calls += 1;
      row.boundMicroUsd += estimator.boundMicroUsd(request, models[ENGINE_MODEL_KEY[engine]]);
      row.actualMicroUsd += road.costMicroUsd;
      if (road.kind === 'failed') {
        process.stderr.write(`${engine}: call failed (${road.failureClass}); nothing written\n`);
        return null;
      }
      const { usage } = road.response;
      row.maxInput = Math.max(row.maxInput, usage.inputTokens);
      row.maxOutput = Math.max(row.maxOutput, usage.outputTokens);
      row.maxSearches = Math.max(row.maxSearches, usage.searchUnits ?? 0);
      if (road.kind === 'contract') {
        process.stderr.write(`${engine}: outside the contract (${road.violations.join('; ')})\n`);
        return null;
      }
      const answerText = road.response.rawText.trim();
      if (road.response.finishReason !== 'stop' || answerText === '') return null;
      return {
        text: answerText,
        question: text,
        citations: road.response.citations.map((url) => ({ url, title: null })),
      };
    },
    isBudgetSpent: () => ledger.committedMicroUsd >= MAX_TOTAL_MICRO_USD,
    extractionText: (answer) => answer.text,
    async extract(text) {
      const inner = providerOf('extraction');
      return inner === null ? null : extractionFor(deps, consent, inner, text);
    },
    keep(answer, extraction, engine, questionIndex) {
      const row = stats.get(engine);
      if (row !== undefined) row.kept += 1;
      captured.push(fixtureFrom(engine, questionIndex, language, answer, extraction));
    },
    onStop: (reason) => process.stderr.write(`stopping: ${reason}\n`),
  });

  printTable(stats, language);
  process.stdout.write(`Spent (committed): USD ${(ledger.committedMicroUsd / 1e6).toFixed(4)}\n`);
  if (captured.length === 0) {
    process.stdout.write('Nothing passed the contract and the parser; no file written.\n');
    return;
  }
  const bank = {
    version: 1,
    origin: `captured with scripts/monitoring-capture-fixtures.ts; ${captured.length} answer(s); review before merging`,
    defaultBrand: { name: 'Smile Studio', aliases: [], domain: 'smile-studio.test' },
    answers: captured,
  };
  writeFileSync(out, `${JSON.stringify(bank, null, 2)}\n`, {
    flag: args.includes('--overwrite') ? 'w' : 'wx',
  });
  process.stdout.write(`Wrote ${captured.length} answer(s) to ${out}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
