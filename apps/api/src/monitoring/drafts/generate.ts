// Making a draft for an action: the free path (schema, llms.txt) and the FAQ path.
//
// While the scheduler's emergency stop is on, neither path makes anything.
//
// FAQ order, every time: access check -> slot claim -> reserve -> call -> validate -> store.
// The call goes through the same road question generation uses: `runAiRequest` applies the
// consent, the redaction and the input cap, and `withSpendGuard` reserves the request's bound on
// the DB ledger (scope `generation` with the site, so the D-C22 top-up applies) before anything
// is sent. A slot is given back only when the guard proved nothing was billed: nothing was
// reserved, or the reservation was released before billing. A call that may have cost money
// keeps its slot, whatever came back, and an answer that fails validation is stored nowhere.

import type { ActionItem, PrismaClient } from '@prisma/client';
import {
  AiQuotaTracker,
  MONITORING_CONSENT_POLICY,
  SpendLimitReachedError,
  monitoringAiConsent,
  runAiRequest,
  withSpendGuard,
  type SpendGuardEvent,
  type SpendLedger,
  type SpendLimitKind,
  type StoredMonitoringConsent,
} from '@fluxradar/ai';
import {
  MONITORING_GENERATION_HELD_CODE,
  type ActionDraftKind,
  type ActionDraftView,
  type ActionKind,
} from '@fluxradar/contracts';

import { ApiError, conflict } from '../../http/errors.ts';
import { stdoutLogger, type ApiLogger } from '../../http/logger.ts';
import { allowsMonthlyWork } from '../../subscriptions/access.ts';
import { isDraftKindApplicable } from '../actions/draft-kinds.ts';
import { readItemState, type ActionParamMap } from '../actions/history.ts';
import { latestMonitoringConsent } from '../consent.ts';
import type { MonitoringSpendScope } from '../costs/budget.ts';
import { latestHealthRun } from '../health/summary.ts';
import {
  findOwnSite,
  loadPlan,
  monthKeyOf,
  requireAccess,
  serviceMonthEnd,
  type SiteWithProfile,
  type SubscriptionRow,
} from '../questions/store.ts';
import type { DraftDeps, FaqDraftDeps } from './draft-deps.ts';
import { claimDraftSlot, releaseDraftSlot } from './draft-slots.ts';
import {
  DETERMINISTIC_MODEL_ID,
  buildDeterministicDraft,
  draftFactsOf,
  faqInputOf,
  faqPageObject,
  renderFaqDraft,
  schemaContext,
  type DraftSiteFacts,
} from './deterministic.ts';
import { buildFaqDraftRequest, faqInputText, type FaqDraftInput } from './prompts.ts';
import { MAX_FAQ_JSON_LD_BYTES, validateFaqAnswer, validateSchemaDraft } from './validate.ts';

export const DRAFT_LIST_LIMIT = 5;
/** Drafts are offered for items the customer can still act on. */
const DRAFTABLE_STATUSES: readonly string[] = ['open', 'done'];

export interface DraftServiceDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays: number;
  /** False while the emergency stop is on: no draft of any kind is made; reading them works. */
  readonly schedulerOn: boolean;
  readonly drafts: DraftDeps;
  readonly logger?: ApiLogger;
}

// ---------------------------------------------------------------------------
// The FAQ call
// ---------------------------------------------------------------------------

export type FaqCallOutcome =
  | {
      readonly kind: 'answer';
      readonly rawText: string;
      readonly modelId: string;
      readonly costMicroUsd: number;
    }
  /** The ledger refused the reservation: nothing was sent, nothing billed. */
  | { readonly kind: 'refused'; readonly limit: SpendLimitKind }
  | { readonly kind: 'failed'; readonly reason: string; readonly possiblyBilled: boolean };

/** What the spend guard did with this one call, read from its events. */
class SpendWatch {
  private reservedAmount: number | null = null;
  private released = false;
  private settledAmount: number | null = null;
  refusal: SpendLimitKind | null = null;

  observe(event: SpendGuardEvent): void {
    if (event.type === 'reserved') this.reservedAmount = event.reservation.amountMicroUsd;
    else if (event.type === 'released') this.released = true;
    else if (event.type === 'settled') this.settledAmount = event.actualMicroUsd;
  }

  /** Reserved and not released: the call may have been billed, so its slot stays used. */
  get possiblyBilled(): boolean {
    return this.reservedAmount !== null && !this.released;
  }

  /** Released or never reserved: 0. Settled: the actual. Settlement lost: the bound stays committed. */
  get costMicroUsd(): number {
    if (this.reservedAmount === null || this.released) return 0;
    return this.settledAmount ?? this.reservedAmount;
  }
}

/** The ledger as the guard sees it, telling the watch when a reservation is refused. */
function watchedLedger(ledger: SpendLedger, watch: SpendWatch): SpendLedger {
  return {
    async reserve(request) {
      try {
        return await ledger.reserve(request);
      } catch (error) {
        if (error instanceof SpendLimitReachedError) watch.refusal = error.limit;
        throw error;
      }
    },
    settle: (reservation, actual) => ledger.settle(reservation, actual),
    release: (reservation) => ledger.release(reservation),
  };
}

export interface FaqCallInput {
  readonly input: FaqDraftInput;
  /** The slot key: the request's id and the consent's scan id are derived from it. */
  readonly slotKey: string;
  readonly consent: StoredMonitoringConsent;
  readonly budget: {
    readonly accountId: string;
    readonly subscriptionId: string;
    readonly monitoredSiteId: string;
  };
}

function consentRequestId(slotKey: string): string {
  return `draft:${slotKey}`;
}

/** One FAQ call. It never throws for a provider, consent or budget problem. */
export async function runFaqDraftCall(
  call: FaqCallInput,
  deps: FaqDraftDeps,
): Promise<FaqCallOutcome> {
  const watch = new SpendWatch();
  const requestId = consentRequestId(call.slotKey);
  const scope: MonitoringSpendScope = { kind: 'generation', ...call.budget };
  const guarded = withSpendGuard({
    inner: deps.provider,
    ledger: watchedLedger(deps.ledger, watch),
    estimator: deps.estimator,
    scope,
    onEvent: (event) => {
      watch.observe(event);
      deps.onEvent?.(event);
    },
  });
  try {
    const result = await runAiRequest(buildFaqDraftRequest(call.input, requestId), {
      provider: guarded,
      quota: AiQuotaTracker.withLimit(1),
      consent: monitoringAiConsent(requestId, call.consent),
      consentPolicy: MONITORING_CONSENT_POLICY,
    });
    if (watch.refusal !== null) return { kind: 'refused', limit: watch.refusal };
    if (result.outcome.kind === 'unavailable') {
      return {
        kind: 'failed',
        reason: result.outcome.reason,
        possiblyBilled: watch.possiblyBilled,
      };
    }
    const { response } = result.outcome;
    if (response.finishReason === 'safety') {
      return { kind: 'failed', reason: 'ProviderRefusal', possiblyBilled: true };
    }
    return {
      kind: 'answer',
      rawText: response.rawText,
      modelId: response.modelId,
      costMicroUsd: watch.costMicroUsd,
    };
  } catch (error) {
    // A broken adapter or an unreachable ledger: nothing usable came back. The reason names
    // the failure, never its text.
    if (watch.refusal !== null) return { kind: 'refused', limit: watch.refusal };
    return {
      kind: 'failed',
      reason: error instanceof Error ? error.name : 'unknown',
      possiblyBilled: watch.possiblyBilled,
    };
  }
}

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

function viewOf(row: {
  readonly id: string;
  readonly kind: string;
  readonly contentText: string;
  readonly createdAt: Date;
  readonly modelId: string;
}): ActionDraftView {
  return {
    id: row.id,
    kind: row.kind as ActionDraftKind,
    contentText: row.contentText,
    createdAt: row.createdAt.toISOString(),
    modelId: row.modelId,
  };
}

async function ownAction(
  prisma: PrismaClient,
  accountId: string,
  siteId: string,
  actionId: string,
): Promise<ActionItem> {
  const row = await prisma.actionItem.findFirst({
    where: { id: actionId, monitoredSiteId: siteId, accountId },
  });
  if (row === null) throw new ApiError(404, 'NOT_FOUND', 'action not found');
  return row;
}

function notApplicable(): ApiError {
  return conflict('DRAFT_KIND_NOT_APPLICABLE', 'this kind of draft does not fit this action');
}

function requireApplicable(row: ActionItem, params: ActionParamMap, kind: ActionDraftKind): void {
  if (!DRAFTABLE_STATUSES.includes(row.status)) throw notApplicable();
  if (!isDraftKindApplicable(row.kind as ActionKind, params, kind)) throw notApplicable();
}

function hasOpenAiConsent(
  consent: StoredMonitoringConsent | null,
): consent is StoredMonitoringConsent {
  if (consent === null) return false;
  const derived = monitoringAiConsent('draft-check', consent);
  return derived !== null && derived.providers.includes('openai');
}

function refusalError(limit: SpendLimitKind): ApiError {
  switch (limit) {
    case 'ledger-unavailable':
      return new ApiError(
        503,
        'DRAFT_UNAVAILABLE',
        'drafts are busy right now; nothing was counted, try again shortly',
      );
    case 'service-cap':
      return conflict(
        'BUDGET_STOPPED',
        'FAQ drafts are paused for today by the service cost limit; nothing was counted',
      );
    case 'blocked':
      // Spending on this budget was stopped (a request cost more than its bound, or the
      // account has no access to spend): not the plan's monthly limit, and not something
      // the customer can wait out.
      return conflict(
        'BUDGET_BLOCKED',
        'FAQ drafts are paused for this account because spending on it was stopped, and waiting will not change that; nothing was counted, please contact support',
      );
    case 'budget':
      return conflict(
        'BUDGET_STOPPED',
        "FAQ drafts are paused: this plan's monthly cost limit is reached; nothing was counted",
      );
  }
}

/** The facts of a site as of now: its profile and its latest readable health run. */
async function loadDraftFacts(
  prisma: PrismaClient,
  site: SiteWithProfile,
  now: Date,
): Promise<DraftSiteFacts> {
  const run = await latestHealthRun(prisma, site.id, { asOf: now, readable: true });
  return draftFactsOf(site, run?.summary ?? null);
}

interface FaqContext {
  readonly site: SiteWithProfile;
  readonly subscription: SubscriptionRow;
  readonly action: ActionItem;
  readonly facts: DraftSiteFacts;
  readonly params: ActionParamMap;
}

export function createDraftService(deps: DraftServiceDeps) {
  const { prisma } = deps;
  const logger = deps.logger ?? stdoutLogger;

  async function store(
    action: ActionItem,
    kind: ActionDraftKind,
    content: {
      readonly contentText: string;
      readonly modelId: string;
      readonly costMicroUsd: number;
    },
  ): Promise<ActionDraftView> {
    const row = await prisma.actionDraft.create({
      data: {
        actionItemId: action.id,
        accountId: action.accountId,
        kind,
        contentText: content.contentText,
        modelId: content.modelId,
        costMicroUsd: content.costMicroUsd,
      },
    });
    return viewOf(row);
  }

  async function claimSlot(context: FaqContext, now: Date): Promise<string> {
    const slotKey = await claimDraftSlot(prisma, {
      accountId: context.site.accountId,
      domain: context.site.domain,
      serviceMonth: monthKeyOf(context.subscription, now),
      siteId: context.site.id,
      now,
    });
    if (slotKey !== null) return slotKey;
    const next = serviceMonthEnd(context.subscription, now).toISOString();
    throw conflict(
      'DRAFT_LIMIT',
      `all 10 FAQ drafts of this month are used; the next one is available on ${next}`,
    );
  }

  async function makeFaq(
    context: FaqContext,
    faq: FaqDraftDeps,
    now: Date,
  ): Promise<ActionDraftView> {
    const consent = await latestMonitoringConsent(prisma, context.site.accountId, logger);
    if (!hasOpenAiConsent(consent)) {
      throw conflict(
        'CONSENT_REQUIRED',
        'FAQ drafts need a processing consent that includes OpenAI',
      );
    }
    const slotKey = await claimSlot(context, now);
    const input = faqInputOf(context.facts, context.params);
    const outcome = await runFaqDraftCall(
      {
        input,
        slotKey,
        consent,
        budget: {
          accountId: context.site.accountId,
          subscriptionId: context.subscription.id,
          monitoredSiteId: context.site.id,
        },
      },
      faq,
    );
    const ids = { siteId: context.site.id, actionId: context.action.id, slotKey };
    if (outcome.kind === 'refused') {
      await releaseDraftSlot(prisma, slotKey);
      logger.warn('monitoring.faq-draft.refused', { ...ids, limit: outcome.limit });
      throw refusalError(outcome.limit);
    }
    if (outcome.kind === 'failed') {
      if (!outcome.possiblyBilled) await releaseDraftSlot(prisma, slotKey);
      logger.warn('monitoring.faq-draft.failed', {
        ...ids,
        reason: outcome.reason,
        slotKept: outcome.possiblyBilled,
      });
      throw outcome.possiblyBilled
        ? new ApiError(
            502,
            'DRAFT_FAILED',
            'the FAQ draft could not be made; it counts as one of this month’s 10',
          )
        : new ApiError(
            503,
            'DRAFT_UNAVAILABLE',
            'the FAQ draft could not be made; nothing was counted, try again',
          );
    }
    const checked = validateFaqAnswer(outcome.rawText, {
      inputText: faqInputText(input),
      language: context.facts.language,
      names: [input.brand, input.domain],
    });
    const schema = checked.ok
      ? validateSchemaDraft(faqPageObject(checked.value), schemaContext(context.facts), {
          maxBytes: MAX_FAQ_JSON_LD_BYTES,
        })
      : checked;
    if (!checked.ok || !schema.ok) {
      // Paid for: the slot stays used, and the answer is kept nowhere.
      // Counts only: a problem quotes the answer, and answers stay out of the log.
      logger.warn('monitoring.faq-draft.invalid', {
        ...ids,
        problems: schema.ok ? 0 : schema.problems.length,
        costMicroUsd: outcome.costMicroUsd,
      });
      throw new ApiError(
        502,
        'DRAFT_FAILED',
        'the FAQ draft did not pass the checks; it counts as one of this month’s 10',
      );
    }
    return storePaidFaq(context, ids, {
      contentText: renderFaqDraft(checked.value, context.facts.language),
      modelId: outcome.modelId,
      costMicroUsd: outcome.costMicroUsd,
    });
  }

  /** Stores a paid answer; when that fails, the slot key and the cost are logged, nothing else. */
  async function storePaidFaq(
    context: FaqContext,
    ids: { readonly siteId: string; readonly actionId: string; readonly slotKey: string },
    content: {
      readonly contentText: string;
      readonly modelId: string;
      readonly costMicroUsd: number;
    },
  ): Promise<ActionDraftView> {
    try {
      return await store(context.action, 'faq', content);
    } catch (error) {
      // The money is spent and the slot is used, and the draft is lost: the log is the only
      // trace for a refund. No customer text and no secrets go in it.
      logger.error('monitoring.faq-draft.store-failed', {
        ...ids,
        costMicroUsd: content.costMicroUsd,
        // The name only: a database error's text can quote the row, which holds the draft.
        errorName: error instanceof Error ? error.name : 'unknown',
      });
      // Not the raw error: the general handler logs its message and stack, and a database
      // error can quote the call's arguments, which hold the draft.
      throw new ApiError(
        500,
        'DRAFT_STORE_FAILED',
        'the FAQ draft could not be saved; it counts as one of this month’s 10',
      );
    }
  }

  /** Stores a free draft; a failure is an ApiError like the FAQ path's, never the raw database error. */
  async function storeFreeDraft(
    action: ActionItem,
    kind: ActionDraftKind,
    ids: { readonly siteId: string; readonly actionId: string },
    content: {
      readonly contentText: string;
      readonly modelId: string;
      readonly costMicroUsd: number;
    },
  ): Promise<ActionDraftView> {
    try {
      return await store(action, kind, content);
    } catch (error) {
      logger.error('monitoring.draft.store-failed', {
        ...ids,
        kind,
        // The name only: a database error's text can quote the row, which holds the draft.
        errorName: error instanceof Error ? error.name : 'unknown',
      });
      throw new ApiError(
        500,
        'DRAFT_STORE_FAILED',
        'the draft could not be saved; nothing was counted, try again',
      );
    }
  }

  async function create(
    accountId: string,
    siteId: string,
    actionId: string,
    kind: ActionDraftKind,
  ): Promise<ActionDraftView> {
    const now = deps.now();
    const site = await findOwnSite(prisma, accountId, siteId);
    const action = await ownAction(prisma, accountId, site.id, actionId);
    const plan = await loadPlan(prisma, accountId, now, deps.graceDays);
    requireAccess(plan);
    if (site.status !== 'active') {
      throw conflict('SITE_NOT_ACTIVE', 'drafts can be made only for a monitored site that is on');
    }
    const { params } = readItemState(action.paramsJson);
    requireApplicable(action, params, kind);
    // Before the slot, the reservation and the call.
    if (!deps.schedulerOn) {
      throw conflict(
        MONITORING_GENERATION_HELD_CODE,
        'drafts are paused for now; nothing was charged, try again once they resume',
      );
    }
    const facts = await loadDraftFacts(prisma, site, now);
    if (kind !== 'faq') {
      const built = buildDeterministicDraft(kind, facts, action.kind as ActionKind, params);
      if (!built.ok) {
        logger.warn('monitoring.draft.unbuildable', {
          siteId: site.id,
          actionId: action.id,
          kind,
          problems: built.problems.length,
        });
        throw new ApiError(502, 'DRAFT_FAILED', "the draft could not be made from the site's data");
      }
      return storeFreeDraft(
        action,
        kind,
        { siteId: site.id, actionId: action.id },
        { contentText: built.value, modelId: DETERMINISTIC_MODEL_ID, costMicroUsd: 0 },
      );
    }
    const { faq } = deps.drafts;
    if (faq === null) {
      await deps.drafts.alertFaqOff();
      throw notApplicable();
    }
    if (!allowsMonthlyWork(plan.access)) {
      throw conflict('MONITORING_IN_GRACE', 'FAQ drafts wait until the last payment goes through');
    }
    return makeFaq({ site, subscription: plan.subscription, action, facts, params }, faq, now);
  }

  /** The latest drafts of an action, newest first. Reads work in any access state. */
  async function list(
    accountId: string,
    siteId: string,
    actionId: string,
  ): Promise<readonly ActionDraftView[]> {
    const site = await findOwnSite(prisma, accountId, siteId);
    const action = await ownAction(prisma, accountId, site.id, actionId);
    const rows = await prisma.actionDraft.findMany({
      where: { actionItemId: action.id, accountId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: DRAFT_LIST_LIMIT,
    });
    return rows.map(viewOf);
  }

  return { create, list };
}

export type DraftService = ReturnType<typeof createDraftService>;
