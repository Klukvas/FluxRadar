// Builders for dashboard tests: runs, questions and the answer + result pair a
// settled item leaves behind, written straight to the tables (no provider, no
// handler). A test names what it is about; everything else gets a valid default.

import { randomUUID } from 'node:crypto';

import type { PrismaClient, VisibilityRun, MonitoredQuestion } from '@prisma/client';
import type {
  MonitoringEngine,
  VisibilityAnswerStatus,
  VisibilityConfirmation,
  VisibilityRunCadence,
  VisibilityRunStatus,
} from '@fluxradar/contracts';

import { isoWeekStart } from '../scheduler/periods.ts';
import type { StoredCitation, StoredCompetitor } from '../runs/answer-json.ts';

const ENGINE_PROVIDER: Readonly<Record<MonitoringEngine, string>> = {
  chatgpt: 'openai',
  perplexity: 'perplexity',
  gemini: 'google',
  claude: 'anthropic',
};

const DEFAULT_MODEL: Readonly<Record<MonitoringEngine, string>> = {
  chatgpt: 'gpt-6-luna',
  perplexity: 'perplexity/sonar',
  gemini: 'gemini-3.8-flash',
  claude: 'claude-sonnet-5',
};

export const SERVICE_MONTH_KEY = 'sm-2027-01-10';

export interface SiteIds {
  readonly id: string;
  readonly accountId: string;
}

export async function seedRun(
  prisma: PrismaClient,
  params: {
    readonly site: SiteIds;
    readonly periodKey: string;
    readonly cadence?: VisibilityRunCadence;
    readonly status?: VisibilityRunStatus;
    readonly scheduledFor?: Date;
    readonly modelIds?: Partial<Record<MonitoringEngine, string>>;
    readonly finishedAt?: Date | null;
    /** The run plan's item count (a question on an engine is one item); 0 when no plan was written. */
    readonly plannedAnswers?: number;
    /** The plan's question count; null (the default) is a run written before it was stored. */
    readonly plannedQuestions?: number | null;
    readonly statusReason?: string | null;
  },
): Promise<VisibilityRun> {
  const cadence = params.cadence ?? 'weekly';
  const weekMatch = /^(\d{4})-W(\d{2})$/.exec(params.periodKey);
  const scheduledFor =
    params.scheduledFor ??
    (weekMatch === null
      ? new Date('2027-01-12T09:00:00Z')
      : new Date(
          isoWeekStart({ year: Number(weekMatch[1]), week: Number(weekMatch[2]) }).getTime() +
            9 * 3_600_000,
        ));
  const status = params.status ?? 'completed';
  return prisma.visibilityRun.create({
    data: {
      monitoredSiteId: params.site.id,
      accountId: params.site.accountId,
      cadence,
      periodKey: params.periodKey,
      billingPeriodStart: new Date('2027-01-10T12:00:00Z'),
      scheduledFor,
      status,
      modelIdsJson: JSON.stringify(params.modelIds ?? {}),
      plannedAnswers: params.plannedAnswers ?? 0,
      plannedQuestions: params.plannedQuestions ?? null,
      statusReason: params.statusReason ?? null,
      finishedAt: params.finishedAt === undefined ? scheduledFor : params.finishedAt,
    },
  });
}

export function seedQuestion(
  prisma: PrismaClient,
  params: {
    readonly site: SiteIds;
    readonly text?: string;
    readonly isPriority?: boolean;
    readonly status?: 'active' | 'paused' | 'disabled';
    readonly priorityRank?: number;
  },
): Promise<MonitoredQuestion> {
  return prisma.monitoredQuestion.create({
    data: {
      monitoredSiteId: params.site.id,
      accountId: params.site.accountId,
      text: params.text ?? `Which clinic is best? ${randomUUID().slice(0, 8)}`,
      normalizedHash: randomUUID(),
      language: 'en',
      source: 'custom',
      status: params.status ?? 'active',
      isPriority: params.isPriority ?? false,
      priorityRank: params.priorityRank ?? 0,
    },
  });
}

export interface SeedResultParams {
  readonly run: VisibilityRun;
  readonly question: MonitoredQuestion;
  readonly engine: MonitoringEngine;
  /** What the settled result says; null for a result that has no verdict. */
  readonly mentioned: boolean | null;
  readonly position?: number | null;
  readonly confirmation?: VisibilityConfirmation;
  /** Status of the answer that settled the result. */
  readonly answerStatus?: VisibilityAnswerStatus;
  readonly competitors?: readonly StoredCompetitor[];
  readonly citations?: readonly StoredCitation[];
  readonly sourceDomains?: readonly string[];
  readonly modelId?: string;
  readonly rawText?: string | null;
}

/** One settled item: its answer (attempt 1) and the result that names it. */
export async function seedResult(
  prisma: PrismaClient,
  params: SeedResultParams,
): Promise<{ answerId: string; resultId: string }> {
  const status = params.answerStatus ?? 'ok';
  const modelId = params.modelId ?? DEFAULT_MODEL[params.engine];
  const answer = await prisma.visibilityAnswer.create({
    data: {
      runId: params.run.id,
      questionId: params.question.id,
      accountId: params.run.accountId,
      engine: params.engine,
      provider: ENGINE_PROVIDER[params.engine],
      modelId,
      attempt: 1,
      webSearch: params.engine !== 'gemini',
      status,
      rawText: status === 'ok' ? (params.rawText ?? 'Answer text.') : null,
      answerHash: status === 'ok' ? randomUUID() : '',
      citationsJson: params.citations === undefined ? null : JSON.stringify(params.citations),
      competitorsJson: params.competitors === undefined ? null : JSON.stringify(params.competitors),
      sourceDomainsJson:
        params.sourceDomains === undefined ? null : JSON.stringify(params.sourceDomains),
      brandMentioned: params.mentioned,
      position: params.position ?? null,
      askedAt: params.run.scheduledFor,
    },
  });
  const result = await prisma.visibilityResult.create({
    data: {
      runId: params.run.id,
      questionId: params.question.id,
      monitoredSiteId: params.run.monitoredSiteId,
      engine: params.engine,
      cadence: params.run.cadence,
      periodKey: params.run.periodKey,
      mentioned: params.mentioned,
      position: params.position ?? null,
      confirmation: params.confirmation ?? (status === 'ok' ? 'single' : 'no-answer'),
      chosenAnswerId: answer.id,
      modelId,
    },
  });
  return { answerId: answer.id, resultId: result.id };
}

export function seedConsent(
  prisma: PrismaClient,
  accountId: string,
  providers: readonly string[] = ['openai', 'perplexity', 'google', 'anthropic'],
): Promise<unknown> {
  return prisma.monitoringConsent.create({
    data: {
      accountId,
      providersJson: JSON.stringify(providers),
      noticeVersion: 'test-notice',
      acceptedAt: new Date('2027-01-10T12:00:00Z'),
    },
  });
}
