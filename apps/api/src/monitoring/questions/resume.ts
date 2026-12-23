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
  const excess = (await countCountedQuestions(tx, accountId)) - limits.questionLimit;
  let leftOff = 0;
  if (excess > 0) {
    // Non-priority first, then the lowest place in the set, newest first.
    const surplus = await tx.monitoredQuestion.findMany({
      where: { accountId, monitoredSiteId: siteId, status: 'active' },
      orderBy: [
        { isPriority: 'asc' },
        { priorityRank: 'desc' },
        { createdAt: 'desc' },
        { id: 'asc' },
      ],
      take: excess,
      select: { id: true },
    });
    const paused = await tx.monitoredQuestion.updateMany({
      where: { id: { in: surplus.map((question) => question.id) } },
      data: { status: 'paused', isPriority: false },
    });
    leftOff = paused.count;
  }
  const priorityExcess = (await countCountedPriority(tx, accountId)) - limits.priorityLimit;
  if (priorityExcess > 0) {
    const marked = await tx.monitoredQuestion.findMany({
      where: { accountId, monitoredSiteId: siteId, status: 'active', isPriority: true },
      orderBy: [{ priorityRank: 'desc' }, { id: 'asc' }],
      take: priorityExcess,
      select: { id: true },
    });
    await tx.monitoredQuestion.updateMany({
      where: { id: { in: marked.map((question) => question.id) } },
      data: { isPriority: false },
    });
  }
  return leftOff;
}
