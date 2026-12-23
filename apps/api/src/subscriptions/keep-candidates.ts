// The sites and questions a customer can choose to keep when moving to a smaller
// plan. Own rows only; paused and removed ones are never offered.

import type { PrismaClient } from '@prisma/client';
import type { SubscriptionKeepCandidates } from '@fluxradar/contracts';

export async function loadKeepCandidates(
  prisma: PrismaClient,
  accountId: string,
): Promise<SubscriptionKeepCandidates> {
  const sites = await prisma.monitoredSite.findMany({
    where: { accountId, status: 'active' },
    orderBy: { activatedAt: 'asc' },
    select: { id: true, domain: true, siteProfile: { select: { name: true } } },
  });
  const questions = await prisma.monitoredQuestion.findMany({
    where: { accountId, status: 'active', monitoredSite: { status: 'active' } },
    orderBy: [{ monitoredSiteId: 'asc' }, { priorityRank: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, monitoredSiteId: true, text: true },
  });
  return {
    sites: sites.map((site) => ({ id: site.id, name: site.siteProfile.name, domain: site.domain })),
    questions,
  };
}
