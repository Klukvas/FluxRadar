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
import { isBoundViolation } from '../costs/budget.ts';
import { consentForRun } from '../consent.ts';
import {
  DEFAULT_MONITORING_MODELS,
  monitoringTiers,
  type MonitoringTierConfig,
} from '../config.ts';
import type { HandlerOutcome, JobContext, MonitoringJobHandler } from '../queue/handler-types.ts';
import { jobEntitlementProblem } from '../queue/entitlement.ts';
import { MONITORING_JOB_MAX_ATTEMPTS, type ClaimedJob } from '../queue/job-store.ts';
import { answerHash } from './answer-json.ts';
import { bareAnswerRow, budgetSkippedRow, okAnswerRow, type RowSubject } from './answer-rows.ts';
import { ENGINE_MODEL_KEY, ENGINE_PROVIDER } from './engine-requests.ts';
import {
  CancelledAfterReservationError,
  type EngineAnswer,
  type ExtractionResult,
} from './engines.ts';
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
  loadPlannedAnswers,
  loadQuestionTexts,
  loadResultKeys,
  previousMentions,
  releaseSlot,
  summarizeResults,
  writeAnswer,
  writeModelIds,
  writePlan,
  writeResult,
  type RunEnd,
  type StoredAnswer,
} from './run-store.ts';
import { needsReask, settleItem, type SettleAnswer } from './settle.ts';

export const scheduled = true;

/** What a run's `statusReason` says when the ledger shut its budget after a bound violation. */
const BOUND_VIOLATION_REASON = 'bound-violation';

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
  /** A provider rejection, a slot that was not there, or a question out of the rotation: asking again cannot help. */
  isClosedToRetry: boolean;
}

/** Which slot a call holds: every call claims one, and gives it back when nothing was billed. */
interface Call {
  readonly item: Item;
  readonly attempt: number;
  readonly slot: 'first' | 'extra';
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
    const [answers, finished, plannedAnswers] = await Promise.all([
      loadAnswers(this.prisma, run.id),
      loadResultKeys(this.prisma, run.id),
      loadPlannedAnswers(this.prisma, run.id),
    ]);
    // The stored plan decides how many items the run was to reach, not the live rows
    // (a question paused since is still owed its place in the "N of M").
    this.plannedItemCount = plannedAnswers;
    const outsidePlan = await this.answeredOutsidePlan(plan.items, answers);
    const outsideKeys = new Set(outsidePlan.map((item) => itemKey(item.questionId, item.engine)));
    this.items = [...plan.items, ...outsidePlan]
      .filter((planned) => !finished.has(itemKey(planned.questionId, planned.engine)))
      .map((planned) => ({
        plan: planned,
        answers: answers.filter(
          (answer) =>
            itemKey(answer.questionId, answer.engine) ===
            itemKey(planned.questionId, planned.engine),
        ),
        // A question that left the rotation gets its result from the rows it already
        // has: asking it again would spend slots the plan no longer owes it.
        isClosedToRetry: outsideKeys.has(itemKey(planned.questionId, planned.engine)),
      }));
    for (const answer of answers) {
      if (answer.status === 'ok') this.modelIds[answer.engine] ??= answer.modelId;
    }
    return true;
  }

  /**
   * A resume rebuilds the plan from live rows, and a question paused or removed from
   * the rotation since the run began is gone from it. Whatever was paid for in this run
   * stays an item, so it gets its result from the rows it has. It is closed to retry
   * and re-ask: the plan no longer owes it more calls.
   */
  private async answeredOutsidePlan(
    planned: readonly PlanItem[],
    answers: readonly StoredAnswer[],
  ): Promise<PlanItem[]> {
    const known = new Set(planned.map((item) => itemKey(item.questionId, item.engine)));
    const missing = new Map<string, StoredAnswer>();
    for (const answer of answers) {
      const key = itemKey(answer.questionId, answer.engine);
      if (!known.has(key) && !missing.has(key)) missing.set(key, answer);
    }
    if (missing.size === 0) return [];
    const questions = await loadQuestionTexts(this.prisma, [
      ...new Set([...missing.values()].map((answer) => answer.questionId)),
    ]);
    const sequences = new Map<string, number>();
    let sequence = planned.reduce((highest, item) => Math.max(highest, item.sequence), 0);
    const items: PlanItem[] = [];
    for (const answer of missing.values()) {
      const question = questions.get(answer.questionId);
      if (question === undefined) continue;
      if (!sequences.has(answer.questionId)) {
        sequence += 1;
        sequences.set(answer.questionId, sequence);
      }
      items.push({
        questionId: answer.questionId,
        text: question.text,
        language: question.language,
        engine: answer.engine,
        sequence: sequences.get(answer.questionId) ?? sequence,
      });
    }
    return items;
  }

  // -- phases ----------------------------------------------------------------------

  async runPhases(): Promise<void> {
    await this.askInBatches(
      this.items
        .filter((item) => item.answers.length === 0)
        .map((item) => ({ item, attempt: FIRST_ATTEMPT, slot: 'first' as const })),
    );
    // A retry after a failure that cost nothing claims a first slot again (the failed
    // call gave its own back); one after a possibly billed failure draws on the pool.
    // At most three calls an item.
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
      slot: item.answers.some(isBilled) ? 'extra' : 'first',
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
      throw await this.settleSlotAfterError(call, error);
    }
    if (answer.rejectedByProvider === true) item.isClosedToRetry = true;
    await this.recordAnswer(call, answer);
  }

  /**
   * What happens to a slot when the engines threw, and the error to rethrow. Nothing
   * was sent for a refusal by the ledger or a cancellation before the reservation, so
   * the slot goes back. A cancellation after the reservation may have been billed: the
   * committed bound is written as a failed answer, the slot stays spent, and the
   * resume retries the item through the pool.
   */
  private async settleSlotAfterError(call: Call, error: unknown): Promise<unknown> {
    if (!(error instanceof CancelledAfterReservationError)) {
      await releaseSlot(this.prisma, this.run.id, call.slot, this.context.now());
      return error;
    }
    await this.recordAnswer(call, {
      engine: call.item.plan.engine,
      provider: ENGINE_PROVIDER[call.item.plan.engine],
      modelId: error.modelId,
      webSearch: error.webSearch,
      status: 'failed',
      text: null,
      citations: [],
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      searchUnits: 0,
      costMicroUsd: error.costMicroUsd,
      failureClass: 'maybe-billed',
    });
    return error.cause ?? error;
  }

  /** Reads the answer, extracts what it names and writes the row; the row is written whatever the extraction does. */
  private async recordAnswer(call: Call, answer: EngineAnswer): Promise<void> {
    const { item } = call;
    // A call that failed before the provider billed anything gives its slot back first:
    // if the process dies before the row is written, the resume asks the item again
    // with a slot of its own instead of finding one that was never spent.
    if (
      answer.status === 'failed' &&
      answer.failureClass === 'pre-billing' &&
      answer.costMicroUsd === 0
    ) {
      await releaseSlot(this.prisma, this.run.id, call.slot, this.context.now());
    }
    const row =
      answer.status === 'ok' && answer.text !== null
        ? okAnswerRow(this.rowSubject(call), answer, answer.text, await this.extract(answer.text))
        : bareAnswerRow(this.rowSubject(call), answer);
    const stored = await writeAnswer(this.prisma, row);
    item.answers = [...item.answers.filter((known) => known.id !== stored.id), stored].sort(
      (a, b) => a.attempt - b.attempt,
    );
    if (answer.status === 'ok') this.modelIds[item.plan.engine] ??= answer.modelId;
  }

  private rowSubject(call: Call): RowSubject {
    return {
      runId: this.run.id,
      accountId: this.run.accountId,
      questionId: call.item.plan.questionId,
      questionText: call.item.plan.text,
      engine: call.item.plan.engine,
      attempt: call.attempt,
      brand: this.run.brand,
      trackedCompetitors: this.run.trackedCompetitors,
      askedAt: this.context.now(),
    };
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
      this.noteStop(
        error instanceof CancelledAfterReservationError ? (error.cause ?? error) : error,
      );
      return fallbackResult(0);
    }
  }

  // -- the end ---------------------------------------------------------------------

  /** A budget stop: the questions not yet asked are recorded as skipped, never as "not mentioned". */
  async writeBudgetSkips(): Promise<void> {
    for (const item of this.items) {
      if (item.answers.length > 0) continue;
      const { engine, questionId } = item.plan;
      item.answers = [
        await writeAnswer(
          this.prisma,
          budgetSkippedRow({
            runId: this.run.id,
            accountId: this.run.accountId,
            questionId,
            engine,
            modelId: await this.modelOf(engine),
            askedAt: this.context.now(),
          }),
        ),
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
      // `blocked` is also what an access or scope refusal says: only a bound violation
      // may read as one on the dashboard.
      reason = isBoundViolation(this.budgetStop) ? BOUND_VIOLATION_REASON : this.budgetStop.limit;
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

  /**
   * The ledger says `blocked` for a bound violation and for an account whose access
   * ended mid-run. Only the first is a budget: the second is a run nobody is entitled
   * to any more, which must not tell the owner a budget ran out. Null when the run
   * still has its access (or the stop was not `blocked`).
   */
  async entitlementProblemAfterBlock(job: ClaimedJob): Promise<string | null> {
    if (this.budgetStop?.limit !== 'blocked') return null;
    return jobEntitlementProblem(this.prisma, job, this.context.now(), this.context.graceDays);
  }

  /**
   * On the attempt after which the job fails for good, whatever was paid for must read
   * as a result: nothing resumes this run to write them later (Interface B). A job
   * whose lease was lost is someone else's by now and may still be asking.
   */
  async settleBeforeFailingForGood(job: ClaimedJob): Promise<void> {
    if (this.fault === null || this.context.signal.aborted) return;
    if (job.attempts < MONITORING_JOB_MAX_ATTEMPTS) return;
    try {
      await this.writeResults();
    } catch (error) {
      this.context.logger.error(
        'visibility run results were not written before the job failed',
        { runId: this.run.id, error: describeError(error) },
        error,
      );
    }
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
    await execution.settleBeforeFailingForGood(job);
    throw pending;
  }
  if (execution.isBudgetStopped) {
    const problem = await execution.entitlementProblemAfterBlock(job);
    if (problem !== null) return skipRun(context, run.id, problem);
    await execution.writeBudgetSkips();
  }
  await execution.writeResults();
  await execution.finish();
  return { outcome: 'done' };
};
