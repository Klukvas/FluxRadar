// What happens to a site's questions when the site is switched on again.
//
// A paused site keeps its questions and they cost nothing while it is off. When
// it comes back they count again, and the account may have filled the room in
// the meantime. Switching a site on is never refused for that: the questions
// that do not fit stay in the set as `paused` (kept, not asked, not counted),
// the lowest-ranked first, and the customer is told how many. The same goes for
// priority marks past the plan's weekly limit: the question stays, the mark goes.

import type { Prisma } from '@prisma/client';

import { countCountedQuestions } from '../sites/limits.ts';
import { countCountedPriority } from './store.ts';

type Tx = Prisma.TransactionClient;

export interface ResumeLimits {
  readonly questionLimit: number;
  readonly priorityLimit: number;
}

export interface FitResult {
  /** Questions moved to `paused`: kept, not asked, not counted. */
  readonly paused: number;
  /** Priority marks taken off questions that stay active. */
  readonly unmarked: number;
}

/**
 * Pauses what does not fit the question limit, then takes off the priority marks
 * that do not fit the weekly limit. Both pick in the same order: plain
 * questions first, then the lowest place in the set, newest first. `scope`
 * narrows the candidates; the counts are always the whole account's, because
 * that is what the limits are measured against.
 */
async function fitToLimits(
  tx: Tx,
  accountId: string,
  scope: Prisma.MonitoredQuestionWhereInput,
  limits: ResumeLimits,
): Promise<FitResult> {
  const excess = (await countCountedQuestions(tx, accountId)) - limits.questionLimit;
  let paused = 0;
  if (excess > 0) {
    const surplus = await tx.monitoredQuestion.findMany({
      where: { accountId, status: 'active', ...scope },
      orderBy: [
        { isPriority: 'asc' },
        { priorityRank: 'desc' },
        { createdAt: 'desc' },
        { id: 'asc' },
      ],
      take: excess,
      select: { id: true },
    });
    const result = await tx.monitoredQuestion.updateMany({
      where: { id: { in: surplus.map((question) => question.id) } },
      data: { status: 'paused', isPriority: false },
    });
    paused = result.count;
  }
  const priorityExcess = (await countCountedPriority(tx, accountId)) - limits.priorityLimit;
  let unmarked = 0;
  if (priorityExcess > 0) {
    const marked = await tx.monitoredQuestion.findMany({
      where: { accountId, status: 'active', isPriority: true, ...scope },
      orderBy: [{ priorityRank: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      take: priorityExcess,
      select: { id: true },
    });
    const result = await tx.monitoredQuestion.updateMany({
      where: { id: { in: marked.map((question) => question.id) } },
      data: { isPriority: false },
    });
    unmarked = result.count;
  }
  return { paused, unmarked };
}

/**
 * Call inside the activation transaction, after the site is `active` and with
 * the account row locked. Returns how many questions were left off.
 */
export async function fitQuestionsToLimits(
  tx: Tx,
  accountId: string,
  siteId: string,
  limits: ResumeLimits,
): Promise<number> {
  const { paused } = await fitToLimits(tx, accountId, { monitoredSiteId: siteId }, limits);
  return paused;
}

/**
 * Brings the whole account under new limits, for a downgrade: the questions of
 * every active site, across sites. Nothing is deleted and no history is touched;
 * a question that does not fit becomes `paused` and a priority mark that does
 * not fit is taken off. Call it inside a transaction that already holds the
 * account lock, after the subscription row carries the new limits.
 */
export async function fitAccountQuestionsToLimits(
  tx: Tx,
  accountId: string,
  limits: ResumeLimits,
): Promise<FitResult> {
  return fitToLimits(tx, accountId, { monitoredSite: { status: 'active' } }, limits);
}
