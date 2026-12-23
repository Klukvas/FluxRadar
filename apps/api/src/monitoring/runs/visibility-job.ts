// Handler of `visibility-run` jobs: one site's questions put to the engines for one
// period, and the result of each (PLAN-5 section 5b).
//
// The order of a run, which is also the order of its risk:
//
//   1. claim the run and write its plan (a compare-and-set, never raised);
//   2. every first answer, a question at a time with its engines in parallel;
//   3. retries of items that failed, then re-asks of items whose value flipped;
//   4. one VisibilityResult per item that was reached, and the end state.
//
// Money rules, enforced here and in the ledger rather than left to good manners:
//   * no provider call without a claimed slot (run-store.ts), at most 3 calls an item;
//   * every call goes through the engines (limiter, spend guard, ledger); nothing
//     here talks to a provider;
//   * a paid answer is written before anything else can leave this function;
//   * the ledger is never called from inside a transaction this module holds (it
//     opens none).
//
// A run can be interrupted anywhere (a lost lease, a retry of the job, the daily
// cap) and picked up again: everything it knows is in its rows. Time is `context.now`.

import type { PrismaClient } from '@prisma/client';
import { SpendLimitReachedError, type AiConsent } from '@fluxradar/ai';
import type { MonitoringEngine, SubscriptionTier } from '@fluxradar/contracts';

import { describeError } from '../../http/logger.ts';
import { consentForRun } from '../consent.ts';
import {
  DEFAULT_MONITORING_MODELS,
  monitoringTiers,
  type MonitoringTierConfig,
} from '../config.ts';
import type { HandlerOutcome, JobContext, MonitoringJobHandler } from '../queue/handler-types.ts';
import { answerHash } from './answer-json.ts';
import { parseAnswer } from './answer-parse.ts';
import { ENGINE_MODEL_KEY, ENGINE_PROVIDER } from './engine-requests.ts';
import type { EngineAnswer, ExtractionResult } from './engines.ts';
import { fallbackResult } from './extraction.ts';
import { buildRunPlan, type PlanItem } from './run-plan.ts';
import {
  FIRST_ATTEMPT,
  MAX_CALLS_PER_ITEM,
  claimBudgetStopAlert,
  claimExtraSlot,
  claimFirstSlot,
  claimRun,
  endRun,
  itemKey,
  lastModelOf,
  loadAnswers,
  loadResultKeys,
  previousMentions,
  releaseSlot,
  summarizeResults,
  writeAnswer,
  writeModelIds,
  writePlan,
  writeResult,
  type NewAnswer,
  type RunEnd,
  type StoredAnswer,
} from './run-store.ts';
import { needsReask, settleItem, type SettleAnswer } from './settle.ts';

export const scheduled = true;

const SKIPPED = {
  noConsent: 'no-consent',
  noQuestions: 'no-questions',
  noSubscription: 'no-subscription',
} as const;

interface RunRow {
  readonly id: string;
  readonly accountId: string;
  readonly monitoredSiteId: string;
  readonly cadence: 'weekly' | 'monthly';
  readonly periodKey: string;
  readonly billingPeriodStart: Date;
  readonly plannedAnswers: number;
  readonly brand: { readonly name: string; readonly domain: string };
  readonly trackedCompetitors: readonly string[];
  readonly tier: MonitoringTierConfig;
}

interface Item {
  readonly plan: PlanItem;
  answers: StoredAnswer[];
  /** A provider rejection or a slot that was not there: asking again cannot help. */
  isClosedToRetry: boolean;
}

/** Which slot a call spends. `reused` is the item's first slot, unspent because nothing was billed. */
interface Call {
  readonly item: Item;
  readonly attempt: number;
  readonly slot: 'first' | 'extra' | 'reused';
}

/** Whether an answer was billed: only a failure that was released at $0 was not. */
function isBilled(answer: StoredAnswer): boolean {
  return (
    answer.status !== 'budget-skipped' && !(answer.status === 'failed' && answer.costMicroUsd === 0)
  );
}

function settleView(answer: StoredAnswer): SettleAnswer {
  return {
    id: answer.id,
    status: answer.status,
    brandMentioned: answer.brandMentioned,
    position: answer.position,
  };
}

function competitorsOf(json: string | null, limit: number): string[] {
  if (json === null) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
      .slice(0, limit);
  } catch {
    return [];
  }
}

async function loadRun(prisma: PrismaClient, runId: string) {
  const run = await prisma.visibilityRun.findUnique({
    where: { id: runId },
    select: {
      id: true,
      accountId: true,
      monitoredSiteId: true,
      subscriptionId: true,
      cadence: true,
      periodKey: true,
      billingPeriodStart: true,
      plannedAnswers: true,
      monitoredSite: {
        select: { domain: true, siteProfile: { select: { name: true, competitorsJson: true } } },
      },
    },
  });
  if (run === null) return null;
  const subscription =
    run.subscriptionId === null
      ? null
      : await prisma.subscription.findUnique({
          where: { id: run.subscriptionId },
          select: { tier: true },
        });
  return { run, tier: subscription?.tier ?? null };
}

class RunExecution {
  private readonly context: JobContext;
  private readonly run: RunRow;
  private readonly consent: AiConsent;
  private readonly startedAt: Date;
  private items: Item[] = [];
  private plannedItemCount = 0;
  private previous: Map<string, boolean> | null = null;
  private readonly modelIds: Partial<Record<MonitoringEngine, string>> = {};
  private readonly fallbackModels = new Map<MonitoringEngine, string>();
  private budgetStop: SpendLimitReachedError | null = null;
  private deferral: SpendLimitReachedError | null = null;
  private fault: unknown = null;

  constructor(context: JobContext, run: RunRow, consent: AiConsent, startedAt: Date) {
    this.context = context;
    this.run = run;
    this.consent = consent;
    this.startedAt = startedAt;
  }

  private get prisma(): PrismaClient {
    return this.context.prisma;
  }

  private get hasStopped(): boolean {
    return this.budgetStop !== null || this.deferral !== null || this.fault !== null;
  }

  // -- plan ------------------------------------------------------------------------

  /** Writes the plan and loads what is left to do; false when the run has nothing to ask and was ended. */
  async prepare(): Promise<boolean> {
    const { run } = this;
    const plan = await buildRunPlan({
      prisma: this.prisma,
      run: {
        accountId: run.accountId,
        monitoredSiteId: run.monitoredSiteId,
        cadence: run.cadence,
        periodKey: run.periodKey,
        startedAt: this.startedAt,
      },
      tier: run.tier,
      pools: monitoringTiers().pools,
      consentedProviders: this.consent.providers,
    });
    if (run.plannedAnswers === 0) {
      if (plan.plannedAnswers === 0) {
        await this.end('skipped', SKIPPED.noQuestions);
        return false;
      }
      // The loser of a race changes nothing: the stored plan is the plan, and the slots
      // it counts are what bounds this worker too.
      await writePlan(this.prisma, run.id, plan);
    }
    const [answers, finished] = await Promise.all([
      loadAnswers(this.prisma, run.id),
      loadResultKeys(this.prisma, run.id),
    ]);
    this.plannedItemCount = plan.plannedAnswers;
    this.items = plan.items
      .filter((planned) => !finished.has(itemKey(planned.questionId, planned.engine)))
      .map((planned) => ({
        plan: planned,
        answers: answers.filter(
          (answer) =>
            itemKey(answer.questionId, answer.engine) ===
            itemKey(planned.questionId, planned.engine),
        ),
        isClosedToRetry: false,
      }));
    for (const answer of answers) {
      if (answer.status === 'ok') this.modelIds[answer.engine] ??= answer.modelId;
    }
    return true;
  }

  // -- phases ----------------------------------------------------------------------

  async runPhases(): Promise<void> {
    await this.askInBatches(
      this.items
        .filter((item) => item.answers.length === 0)
        .map((item) => ({ item, attempt: FIRST_ATTEMPT, slot: 'first' as const })),
    );
    // A retry after a failure that cost nothing reuses the item's first slot; one after
    // a possibly billed failure draws on the pool. At most three calls an item.
    for (let round = 1; round < MAX_CALLS_PER_ITEM && !this.hasStopped; round += 1) {
      const retries = this.items
        .filter((item) => this.canRetry(item))
        .map((item): Call => this.retryOf(item));
      if (retries.length === 0) break;
      await this.askInBatches(retries);
    }
    if (this.hasStopped) return;
    await this.loadPrevious();
    await this.askInBatches(
      this.items
        .filter((item) => this.canReask(item))
        .map((item): Call => ({ item, attempt: item.answers.length + 1, slot: 'extra' })),
    );
  }

  private canRetry(item: Item): boolean {
    const last = item.answers.at(-1);
    return (
      last !== undefined &&
      last.status === 'failed' &&
      !item.isClosedToRetry &&
      item.answers.length < MAX_CALLS_PER_ITEM
    );
  }

  private retryOf(item: Item): Call {
    return {
      item,
      attempt: item.answers.length + 1,
      slot: item.answers.some(isBilled) ? 'extra' : 'reused',
    };
  }

  private canReask(item: Item): boolean {
    return (
      !item.isClosedToRetry &&
      item.answers.length < MAX_CALLS_PER_ITEM &&
      needsReask({
        cadence: this.run.cadence,
        answers: item.answers.map(settleView),
        previous: this.previous?.get(itemKey(item.plan.questionId, item.plan.engine)) ?? null,
      })
    );
  }

  private async loadPrevious(): Promise<Map<string, boolean>> {
    if (this.previous === null) {
      this.previous =
        this.run.cadence === 'weekly'
          ? await previousMentions(this.prisma, this.run, [
              ...new Set(this.items.map((item) => item.plan.questionId)),
            ])
          : new Map();
    }
    return this.previous;
  }

  /** A question at a time, its engines in parallel, in the run's order, until something stops it. */
  private async askInBatches(calls: readonly Call[]): Promise<void> {
    const byQuestion = new Map<number, Call[]>();
    for (const call of calls) {
      const { sequence } = call.item.plan;
      byQuestion.set(sequence, [...(byQuestion.get(sequence) ?? []), call]);
    }
    for (const batch of byQuestion.values()) {
      if (this.hasStopped) return;
      if (this.context.signal.aborted) {
        throw this.context.signal.reason ?? new Error('the run was cancelled');
      }
      // allSettled: a spend error on one engine must not drop the paid answers of the others.
      const settled = await Promise.allSettled(batch.map((call) => this.callOnce(call)));
      for (const outcome of settled) {
        if (outcome.status === 'rejected') this.noteStop(outcome.reason);
      }
    }
  }

  /** What stops the run, in the order the end will treat it: a fault, then a budget, then the daily cap. */
  private noteStop(error: unknown): void {
    if (error instanceof SpendLimitReachedError) {
      if (error.limit === 'budget' || error.limit === 'blocked') this.budgetStop ??= error;
      else if (error.limit === 'service-cap') this.deferral ??= error;
      else this.fault ??= error;
      return;
    }
    this.fault ??= error;
  }

  // -- one call --------------------------------------------------------------------

  private claimSlot(call: Call): Promise<boolean> {
    if (call.slot === 'reused') return Promise.resolve(true);
    const now = this.context.now();
    return call.slot === 'first'
      ? claimFirstSlot(this.prisma, this.run.id, now)
      : claimExtraSlot(this.prisma, this.run.id, now);
  }

  private async callOnce(call: Call): Promise<void> {
    const { item } = call;
    if (!(await this.claimSlot(call))) {
      item.isClosedToRetry = true;
      return;
    }
    let answer: EngineAnswer;
    try {
      answer = await this.context.engines.ask(item.plan.engine, {
        runId: this.run.id,
        cadence: this.run.cadence,
        periodKey: this.run.periodKey,
        questionId: item.plan.questionId,
        text: item.plan.text,
        language: item.plan.language,
        attempt: call.attempt,
        sequence: item.plan.sequence,
        consent: this.consent,
        signal: this.context.signal,
      });
    } catch (error) {
      // A refusal by the ledger means nothing was sent, so the slot was never spent.
      if (error instanceof SpendLimitReachedError && call.slot !== 'reused') {
        await releaseSlot(this.prisma, this.run.id, call.slot, this.context.now());
      }
      throw error;
    }
    if (answer.rejectedByProvider === true) item.isClosedToRetry = true;
    await this.recordAnswer(call, answer);
  }

  /** Reads the answer, extracts what it names and writes the row; the row is written whatever the extraction does. */
  private async recordAnswer(call: Call, answer: EngineAnswer): Promise<void> {
    const { item } = call;
    const row =
      answer.status === 'ok' && answer.text !== null
        ? this.okRow(call, answer, answer.text, await this.extract(answer.text))
        : this.bareRow(call, answer);
    const stored = await writeAnswer(this.prisma, row);
    item.answers = [...item.answers.filter((known) => known.id !== stored.id), stored].sort(
      (a, b) => a.attempt - b.attempt,
    );
    if (answer.status === 'ok') this.modelIds[item.plan.engine] ??= answer.modelId;
  }

  /** A paid answer is kept when its extraction is refused or fails: the fallback is read instead. */
  private async extract(text: string): Promise<ExtractionResult> {
    try {
      return await this.context.engines.extract({
        accountId: this.run.accountId,
        runId: this.run.id,
        answerHash: answerHash(text),
        text,
        signal: this.context.signal,
      });
    } catch (error) {
      this.noteStop(error);
      return fallbackResult(0);
    }
  }

  private baseRow(call: Call, answer: EngineAnswer) {
    return {
      runId: this.run.id,
      accountId: this.run.accountId,
      questionId: call.item.plan.questionId,
      engine: call.item.plan.engine,
      provider: answer.provider,
      modelId: answer.modelId,
      attempt: call.attempt,
      webSearch: answer.webSearch,
      inputTokens: answer.inputTokens,
      outputTokens: answer.outputTokens,
      reasoningTokens: answer.reasoningTokens,
      searchUnits: answer.searchUnits,
      askedAt: this.context.now(),
    };
  }

  private okRow(
    call: Call,
    answer: EngineAnswer,
    text: string,
    extraction: ExtractionResult,
  ): NewAnswer {
    const parsed = parseAnswer({
      text,
      citations: answer.citations,
      brand: { name: this.run.brand.name, aliases: [], domain: this.run.brand.domain },
      trackedCompetitors: this.run.trackedCompetitors,
      extracted: extraction,
      question: call.item.plan.text,
    });
    return {
      ...this.baseRow(call, answer),
      status: 'ok',
      rawText: text,
      answerHash: answerHash(text),
      citationsJson: JSON.stringify(parsed.citations),
      citationCount: parsed.citations.length,
      brandMentioned: parsed.brandMentioned,
      position: parsed.position,
      positionKind: parsed.positionKind,
      competitorsJson: JSON.stringify(parsed.competitors),
      competitorCount: parsed.competitors.length,
      sourceDomainsJson: JSON.stringify(parsed.sourceDomains),
      costMicroUsd: answer.costMicroUsd + extraction.costMicroUsd,
    };
  }

  /** A failed or refused call: what was spent and nothing read from it. */
  private bareRow(call: Call, answer: EngineAnswer): NewAnswer {
    const refused = answer.status === 'refused';
    return {
      ...this.baseRow(call, answer),
      status: refused ? 'refused' : 'failed',
      rawText: refused ? answer.text : null,
      answerHash: answerHash(refused ? (answer.text ?? '') : ''),
      citationsJson: null,
      citationCount: 0,
      brandMentioned: null,
      position: null,
      positionKind: null,
      competitorsJson: null,
      competitorCount: 0,
      sourceDomainsJson: null,
      costMicroUsd: answer.costMicroUsd,
    };
  }

  // -- the end ---------------------------------------------------------------------

  /** A budget stop: the questions not yet asked are recorded as skipped, never as "not mentioned". */
  async writeBudgetSkips(): Promise<void> {
    for (const item of this.items) {
      if (item.answers.length > 0) continue;
      const { engine, questionId } = item.plan;
      item.answers = [
        await writeAnswer(this.prisma, {
          runId: this.run.id,
          accountId: this.run.accountId,
          questionId,
          engine,
          provider: ENGINE_PROVIDER[engine],
          modelId: await this.modelOf(engine),
          attempt: FIRST_ATTEMPT,
          webSearch: false,
          status: 'budget-skipped',
          rawText: null,
          answerHash: answerHash(''),
          citationsJson: null,
          citationCount: 0,
          brandMentioned: null,
          position: null,
          positionKind: null,
          competitorsJson: null,
          competitorCount: 0,
          sourceDomainsJson: null,
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          searchUnits: 0,
          costMicroUsd: 0,
          askedAt: this.context.now(),
        }),
      ];
    }
  }

  /** A skipped row names the model the engine last answered with, so it never reads as a model change. */
  private async modelOf(engine: MonitoringEngine): Promise<string> {
    const known = this.modelIds[engine] ?? this.fallbackModels.get(engine);
    if (known !== undefined) return known;
    const model =
      (await lastModelOf(this.prisma, this.run.monitoredSiteId, engine)) ??
      DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY[engine]];
    this.fallbackModels.set(engine, model);
    return model;
  }

  /** One result for every item that was reached. */
  async writeResults(): Promise<void> {
    const previous = await this.loadPrevious();
    for (const item of this.items) {
      const settled = settleItem({
        cadence: this.run.cadence,
        answers: item.answers.map(settleView),
        previous: previous.get(itemKey(item.plan.questionId, item.plan.engine)) ?? null,
      });
      if (settled === null) continue;
      const chosen = item.answers.find((answer) => answer.id === settled.chosenAnswerId);
      await writeResult(this.prisma, {
        runId: this.run.id,
        questionId: item.plan.questionId,
        monitoredSiteId: this.run.monitoredSiteId,
        engine: item.plan.engine,
        cadence: this.run.cadence,
        periodKey: this.run.periodKey,
        mentioned: settled.mentioned,
        position: settled.position,
        confirmation: settled.confirmation,
        chosenAnswerId: settled.chosenAnswerId,
        modelId: chosen?.modelId ?? (await this.modelOf(item.plan.engine)),
      });
    }
  }

  /**
   * `completed` when every item has an ok or refused answer, `partial` when some failed
   * or were never reached, `failed` when none answered, `budget-stopped` after a stop.
   * Read from the stored results, so a run that resumed after its results were
   * written ends as it would have.
   */
  async finish(): Promise<void> {
    const { reached, answered, failed } = await summarizeResults(this.prisma, this.run.id);
    let end: RunEnd = 'completed';
    let reason: string | null = null;
    if (this.budgetStop !== null) {
      end = 'budget-stopped';
      reason = this.budgetStop.limit;
    } else if (reached === 0) {
      end = 'failed';
      reason = 'nothing-asked';
    } else if (answered === 0) {
      end = 'failed';
      reason = 'all-failed';
    } else if (failed > 0 || reached < this.plannedItemCount) {
      end = 'partial';
    }
    await writeModelIds(this.prisma, this.run.id, this.modelIds);
    await this.end(end, reason);
    if (end === 'budget-stopped') await this.alertOwnerOnce(reason);
  }

  private async end(status: RunEnd, reason: string | null): Promise<void> {
    await endRun(this.prisma, this.run.id, { status, reason, now: this.context.now() });
  }

  /** One alert per account and period, however many runs stop on the same budget. */
  private async alertOwnerOnce(reason: string | null): Promise<void> {
    const { run } = this;
    if (!(await claimBudgetStopAlert(this.prisma, run, this.context.now()))) return;
    await this.context.alerter.alert({
      key: 'run-budget-stopped',
      subject: 'A monitoring run stopped because its budget ran out',
      detail: {
        accountId: run.accountId,
        runId: run.id,
        monitoredSiteId: run.monitoredSiteId,
        cadence: run.cadence,
        periodKey: run.periodKey,
        reason,
        plannedItems: this.plannedItemCount,
        effect: 'the questions not yet asked show as skipped until the next period',
      },
    });
  }

  /** The error the worker must see: a fault (retry), else the daily cap (defer) unless a budget ended the run. */
  get pendingError(): unknown {
    if (this.fault !== null) return this.fault;
    return this.budgetStop === null ? this.deferral : null;
  }

  get isBudgetStopped(): boolean {
    return this.budgetStop !== null;
  }
}

async function skipRun(
  context: JobContext,
  runId: string,
  reason: string,
): Promise<HandlerOutcome> {
  await endRun(context.prisma, runId, { status: 'skipped', reason, now: context.now() });
  return { outcome: 'skipped', reason };
}

export const handle: MonitoringJobHandler = async (job, context) => {
  if (job.refId === null) return { outcome: 'skipped', reason: 'ref-missing' };
  const loaded = await loadRun(context.prisma, job.refId);
  if (loaded === null) return { outcome: 'skipped', reason: 'run-missing' };
  const { run } = loaded;
  const tier =
    loaded.tier === null ? undefined : monitoringTiers().tiers[loaded.tier as SubscriptionTier];
  if (tier === undefined) return skipRun(context, run.id, SKIPPED.noSubscription);

  const startedAt = await claimRun(context.prisma, run.id, context.now());
  if (startedAt === null) return { outcome: 'skipped', reason: 'run-finished' };
  const consent = await consentForRun(context.prisma, run.accountId, run.id, context.logger);
  if (consent === null || consent.providers.length === 0) {
    return skipRun(context, run.id, SKIPPED.noConsent);
  }

  const execution = new RunExecution(
    context,
    {
      id: run.id,
      accountId: run.accountId,
      monitoredSiteId: run.monitoredSiteId,
      cadence: run.cadence === 'monthly' ? 'monthly' : 'weekly',
      periodKey: run.periodKey,
      billingPeriodStart: run.billingPeriodStart,
      plannedAnswers: run.plannedAnswers,
      brand: { name: run.monitoredSite.siteProfile.name, domain: run.monitoredSite.domain },
      trackedCompetitors: competitorsOf(
        run.monitoredSite.siteProfile.competitorsJson,
        tier.competitorLimit,
      ),
      tier,
    },
    consent,
    startedAt,
  );
  if (!(await execution.prepare())) return { outcome: 'skipped', reason: SKIPPED.noQuestions };
  await execution.runPhases();

  const pending = execution.pendingError;
  if (pending !== null) {
    // Whatever was paid for is already written. A fault or a daily-cap stop leaves the
    // run open for the worker's retry or its deferral to the next day.
    context.logger.warn('visibility run interrupted', {
      runId: run.id,
      error: describeError(pending),
    });
    throw pending;
  }
  if (execution.isBudgetStopped) await execution.writeBudgetSkips();
  await execution.writeResults();
  await execution.finish();
  return { outcome: 'done' };
};
