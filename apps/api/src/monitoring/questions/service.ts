// The question set of a monitored site: read it, add to it, change it, and fill
// it from the site profile or from a niche template.
//
// Ownership is checked on every call and a foreign id answers 404. Writes that
// count against a limit run in one transaction that first locks the account row.
// Generation is the one call that leaves the product: it is limited to two per
// site and service month, reserves its cost before it goes out, and falls back
// to templates whenever the model cannot be used.

import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  ApplyTemplatesInput,
  MonitoringNicheKey,
  MonitoringQuestionsResponse,
  QuestionGenerationNotice,
  QuestionGenerationResponse,
  UpdateQuestionInput,
} from '@fluxradar/contracts';
import {
  MONITORING_GENERATION_HELD_CODE,
  QUESTION_GENERATIONS_PER_SERVICE_MONTH,
} from '@fluxradar/contracts';

import { conflict, forbidden } from '../../http/errors.ts';
import { stdoutLogger, type ApiLogger } from '../../http/logger.ts';
import { allowsMonthlyWork } from '../../subscriptions/access.ts';
import { monitoringTiers } from '../config.ts';
import { latestMonitoringConsent } from '../consent.ts';
import { countCountedQuestions } from '../sites/limits.ts';
import {
  GENERATION_TARGET_MAX,
  runQuestionGeneration,
  type GenerationSite,
  type QuestionGenerationDeps,
} from './generate.ts';
import { effectiveQuestionLanguage } from './language.ts';
import {
  GENERATION_JOB_KIND,
  buildResponse,
  findOwnQuestion,
  findOwnSite,
  generationDedupKey,
  loadPlan,
  lockAccount,
  monthKeyOf,
  requireAccess,
  serviceMonthEnd,
  type PlanContext,
  type SiteWithProfile,
  type SubscriptionRow,
} from './store.ts';
import { cityFromRegion, detectNiche, templateQuestions } from './templates.ts';
import {
  insertCustomQuestion,
  insertQuestions,
  replaceQuestion,
  setPriority,
  setStatus,
  type NewQuestion,
  type WriteLimits,
} from './write.ts';

export interface QuestionsServiceDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays: number;
  /** False while the emergency stop is on: generation refuses, everything else works. */
  readonly schedulerOn: boolean;
  /** Absent until the deployment wires a provider and a ledger: generation then uses templates. */
  readonly generation?: QuestionGenerationDeps;
  readonly logger?: ApiLogger;
}

type ActivePlan = PlanContext & {
  readonly subscription: SubscriptionRow;
};

function writeLimits(plan: PlanContext): WriteLimits {
  if (plan.access.state === 'none') {
    throw forbidden('MONITORING_NOT_AVAILABLE', 'an active monitoring subscription is required');
  }
  return {
    questionLimit: plan.access.questionLimit,
    priorityLimit: monitoringTiers().tiers[plan.access.tier].weeklyQuestions,
  };
}

function requireActiveSite(site: SiteWithProfile): void {
  if (site.status !== 'active') {
    throw conflict(
      'SITE_NOT_ACTIVE',
      'questions can be changed only on a monitored site that is on',
    );
  }
}

function generationSite(site: SiteWithProfile): GenerationSite {
  const profile = site.siteProfile;
  return {
    industry: profile.industry,
    region: profile.region,
    offerings: profile.offerings,
    targetAudience: profile.targetAudience,
    businessDescription: profile.businessDescription,
    language: effectiveQuestionLanguage(site),
  };
}

export function createQuestionsService(deps: QuestionsServiceDeps) {
  const { prisma } = deps;
  const logger = deps.logger ?? stdoutLogger;

  async function respond(
    accountId: string,
    siteId: string,
    options: { readonly includeRemoved?: boolean } = {},
  ): Promise<MonitoringQuestionsResponse> {
    const now = deps.now();
    const site = await findOwnSite(prisma, accountId, siteId, options);
    const plan = await loadPlan(prisma, accountId, now, deps.graceDays);
    return buildResponse(prisma, accountId, site, plan, now);
  }

  /**
   * Runs one write under the account lock and returns the refreshed set. The
   * site and the plan are read again inside the lock: what was true a moment ago
   * is not a limit.
   */
  async function writeLocked(
    accountId: string,
    siteId: string,
    work: (context: {
      readonly tx: Prisma.TransactionClient;
      readonly site: SiteWithProfile;
      readonly limits: WriteLimits;
      readonly now: Date;
    }) => Promise<void>,
  ): Promise<MonitoringQuestionsResponse> {
    const now = deps.now();
    return prisma.$transaction(async (tx) => {
      await lockAccount(tx, accountId);
      const site = await findOwnSite(tx, accountId, siteId);
      requireActiveSite(site);
      const plan = await loadPlan(tx, accountId, now, deps.graceDays);
      const limits = writeLimits(plan);
      await work({ tx, site, limits, now });
      return buildResponse(tx, accountId, site, plan, now);
    });
  }

  async function add(accountId: string, siteId: string, text: string) {
    return writeLocked(accountId, siteId, ({ tx, site, limits }) =>
      insertCustomQuestion(tx, site, effectiveQuestionLanguage(site), text, limits),
    );
  }

  async function update(
    accountId: string,
    siteId: string,
    questionId: string,
    input: UpdateQuestionInput,
  ) {
    return writeLocked(accountId, siteId, async ({ tx, site, limits, now }) => {
      const question = await findOwnQuestion(tx, accountId, siteId, questionId);
      if (input.text !== undefined) {
        await replaceQuestion(tx, site, effectiveQuestionLanguage(site), question, input.text, now);
      } else if (input.isPriority !== undefined) {
        await setPriority(tx, question, input.isPriority, limits);
      } else if (input.status !== undefined) {
        await setStatus(tx, question, input.status, now, limits);
      }
    });
  }

  async function addTemplates(
    accountId: string,
    siteId: string,
    input: ApplyTemplatesInput,
  ): Promise<QuestionGenerationResponse> {
    const outcome = await fillFromTemplates(accountId, siteId, input.nicheKey ?? null);
    if (outcome.noNiche) throw conflict('NICHE_REQUIRED', 'choose a niche to take templates from');
    return {
      ...(await respond(accountId, siteId)),
      generation: {
        source: 'templates',
        added: outcome.added,
        notice: outcome.added === 0 ? 'nothing-new' : null,
      },
    };
  }

  async function fillFromTemplates(
    accountId: string,
    siteId: string,
    chosen: MonitoringNicheKey | null,
  ): Promise<{ readonly added: number; readonly noNiche: boolean }> {
    let added = 0;
    let noNiche = false;
    await writeLocked(accountId, siteId, async ({ tx, site, limits }) => {
      const niche = chosen ?? detectNiche(site.siteProfile);
      if (niche === null) {
        noNiche = true;
        return;
      }
      const language = effectiveQuestionLanguage(site);
      const items: NewQuestion[] = templateQuestions(
        niche,
        language,
        cityFromRegion(site.siteProfile.region),
      ).map((template) => ({
        text: template.text,
        source: 'template',
        templateKey: template.templateKey,
        priorityIfRoom: true,
      }));
      const result = await insertQuestions(tx, site, language, items, limits);
      if (result.stoppedAtLimit && result.added + result.reEnabled === 0) {
        throw conflict('QUESTION_LIMIT_REACHED', 'the question limit of this plan is reached');
      }
      added = result.added + result.reEnabled;
    });
    return { added, noNiche };
  }

  /**
   * Claims one of the site's generations of this service month, or null when both are used.
   *
   * Decision (D-C17): generation for a newly activated site is allowed at once,
   * even right after an upgrade. This is an explicit exception to the "new tier
   * items start at the next service month" rule. It stays bounded by two
   * generations per site and service month and by the account's period budget
   * (about $0.07 per site), and a site without questions has no value, so making
   * it wait a month would only be a penalty.
   */
  async function claimGenerationSlot(
    site: SiteWithProfile,
    subscription: SubscriptionRow,
    now: Date,
  ): Promise<string | null> {
    const monthKey = monthKeyOf(subscription, now);
    for (let slot = 1; slot <= QUESTION_GENERATIONS_PER_SERVICE_MONTH; slot += 1) {
      const dedupKey = generationDedupKey(site.id, monthKey, slot);
      try {
        await prisma.monitoringJob.create({
          data: {
            kind: GENERATION_JOB_KIND,
            dedupKey,
            accountId: site.accountId,
            monitoredSiteId: site.id,
            status: 'done',
            // Retention clears finished jobs 30 days after this; set to the end of the
            // service month so a slot is never forgotten while its month is still running.
            finishedAt: serviceMonthEnd(subscription, now),
          },
        });
        return dedupKey;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    return null;
  }

  async function generate(accountId: string, siteId: string): Promise<QuestionGenerationResponse> {
    const now = deps.now();
    const site = await findOwnSite(prisma, accountId, siteId);
    requireActiveSite(site);
    const plan = await loadPlan(prisma, accountId, now, deps.graceDays);
    const limits = writeLimits(plan);
    requireAccess(plan);
    if (!allowsMonthlyWork(plan.access)) {
      // Generation spends money; unpaid time never creates spend.
      throw conflict('MONITORING_IN_GRACE', 'the last payment did not go through yet');
    }
    const room = limits.questionLimit - (await countCountedQuestions(prisma, accountId));
    if (room <= 0) {
      throw conflict('QUESTION_LIMIT_REACHED', 'the question limit of this plan is reached');
    }
    // Before the slot, the reservation and the call. Templates stay on their own route.
    if (!deps.schedulerOn) {
      throw conflict(
        MONITORING_GENERATION_HELD_CODE,
        'question generation is paused for now; nothing was charged, try again once it resumes',
      );
    }
    const ai = await generateWithModel(site, plan, Math.min(room, GENERATION_TARGET_MAX), now);
    if (ai.kind === 'limit') {
      throw conflict('GENERATION_LIMIT_REACHED', 'both generations of this month are used');
    }
    if (ai.kind === 'questions') {
      const saved = await saveGeneratedQuestions(accountId, siteId, ai.questions);
      return {
        // The call is paid for: a site removed meanwhile still gets its answer, which says why
        // nothing was added, rather than a 404 that hides it.
        ...(await respond(accountId, siteId, { includeRemoved: true })),
        generation: { source: 'ai', added: saved.added, notice: saved.notice },
      };
    }
    return generateFromTemplates(accountId, siteId, ai.slotKept);
  }

  async function generateFromTemplates(
    accountId: string,
    siteId: string,
    generationWasUsed: boolean,
  ): Promise<QuestionGenerationResponse> {
    const outcome = await fillFromTemplates(accountId, siteId, null);
    const notice: QuestionGenerationNotice = outcome.noNiche
      ? 'no-niche'
      : generationWasUsed
        ? 'ai-unusable'
        : 'ai-unavailable';
    return {
      ...(await respond(accountId, siteId)),
      generation: {
        source: outcome.noNiche || outcome.added === 0 ? 'none' : 'templates',
        added: outcome.added,
        notice,
      },
    };
  }

  type ModelOutcome =
    | { readonly kind: 'questions'; readonly questions: readonly string[] }
    /** `slotKept`: the call may have been billed, so the customer's generation stays used. */
    | { readonly kind: 'unavailable'; readonly slotKept: boolean }
    | { readonly kind: 'limit' };

  /**
   * A generation is given back only when the call is proven not to have been
   * billed (no consent, no budget, a refused or throttled request). A call that
   * may have been paid for keeps its slot, whatever came back: a timeout, a 5xx
   * or an answer with no usable question can be provoked again and again, and
   * the two-per-month cap is what bounds the account's shared AI budget.
   */
  async function generateWithModel(
    site: SiteWithProfile,
    plan: ActivePlan,
    count: number,
    now: Date,
  ): Promise<ModelOutcome> {
    if (deps.generation === undefined) return { kind: 'unavailable', slotKept: false };
    const consent = await latestMonitoringConsent(prisma, site.accountId, logger);
    if (consent === null) return { kind: 'unavailable', slotKept: false };
    const slot = await claimGenerationSlot(site, plan.subscription, now);
    if (slot === null) return { kind: 'limit' };
    const outcome = await runQuestionGeneration(
      {
        site: generationSite(site),
        count,
        requestId: slot,
        consent,
        budget: {
          accountId: site.accountId,
          subscriptionId: plan.subscription.id,
          monitoredSiteId: site.id,
        },
      },
      deps.generation,
    );
    if (outcome.kind === 'unavailable') {
      if (!outcome.possiblyBilled)
        await prisma.monitoringJob.deleteMany({ where: { dedupKey: slot } });
      logger.warn('question generation was not used', {
        siteId: site.id,
        reason: outcome.reason,
        slotKept: outcome.possiblyBilled,
      });
      return { kind: 'unavailable', slotKept: outcome.possiblyBilled };
    }
    if (outcome.questions.length === 0) {
      // The call was paid for and the answer was junk: it counts as a generation.
      logger.warn('question generation returned no usable question', { siteId: site.id });
      return { kind: 'unavailable', slotKept: true };
    }
    return { kind: 'questions', questions: outcome.questions };
  }

  /**
   * Writes a model answer that was already paid for. The site (even removed) or the plan
   * may have changed during the call, so nothing here is an error: the customer is told
   * why nothing was added instead of losing the answer to a 404 or a 409. The slot and the
   * money stay spent, as for every call that may have been billed.
   */
  async function saveGeneratedQuestions(
    accountId: string,
    siteId: string,
    questions: readonly string[],
  ): Promise<{ readonly added: number; readonly notice: QuestionGenerationNotice | null }> {
    const now = deps.now();
    return prisma.$transaction(async (tx) => {
      await lockAccount(tx, accountId);
      const site = await findOwnSite(tx, accountId, siteId, { includeRemoved: true });
      const plan = await loadPlan(tx, accountId, now, deps.graceDays);
      if (site.status !== 'active' || plan.access.state === 'none') {
        logger.warn('generated questions were not saved: the site or the plan changed', {
          siteId,
          siteStatus: site.status,
          accessState: plan.access.state,
          discarded: questions.length,
        });
        return { added: 0, notice: 'site-changed' };
      }
      const result = await insertQuestions(
        tx,
        site,
        effectiveQuestionLanguage(site),
        questions.map((text) => ({ text, source: 'generated', priorityIfRoom: true })),
        writeLimits(plan),
      );
      const added = result.added + result.reEnabled;
      if (added > 0) return { added, notice: null };
      return { added, notice: result.stoppedAtLimit ? 'limit-reached' : 'nothing-new' };
    });
  }

  return { list: respond, add, update, generate, addTemplates };
}

export type QuestionsService = ReturnType<typeof createQuestionsService>;

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}
