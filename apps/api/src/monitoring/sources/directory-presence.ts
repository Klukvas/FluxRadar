// Adds what the site's own pages link to into the local-directories view (D-C45).
//
// The weekly health check records which catalog directories the site links to. Answers win: a
// directory found in answers stays `found-in-answers`; one that was not becomes
// `linked-from-site`. Either way the link itself is shown as `siteLinkUrl`. The health run is the
// newest readable one that finished by the dashboard's `now`, never the wall clock (S5), so a
// past report never sees a later week's links.

import type { LocalDirectoryView } from '@fluxradar/contracts';
import type { Prisma, PrismaClient } from '@prisma/client';

import { latestHealthRun, type HealthSummary } from '../health/summary.ts';

type Db = PrismaClient | Prisma.TransactionClient;

export type DirectoryLinks = HealthSummary['directoryLinks'];

/** Merges the site's links into the view; never changes a directory the site does not link to. */
export function mergeSiteLinks(
  views: readonly LocalDirectoryView[],
  links: DirectoryLinks,
): LocalDirectoryView[] {
  const linkOf = new Map<string, string>();
  for (const link of links) {
    if (!linkOf.has(link.directoryKey) && /^https?:\/\//i.test(link.url)) {
      linkOf.set(link.directoryKey, link.url);
    }
  }
  return views.map((view) => {
    const siteLinkUrl = linkOf.get(view.key);
    if (siteLinkUrl === undefined) return view;
    return {
      ...view,
      presence: view.presence === 'found-in-answers' ? 'found-in-answers' : 'linked-from-site',
      siteLinkUrl,
    };
  });
}

/** The view with the links of the site's newest readable health run as of `asOf`. */
export async function withSiteLinks(
  db: Db,
  monitoredSiteId: string,
  asOf: Date,
  views: readonly LocalDirectoryView[],
): Promise<LocalDirectoryView[]> {
  const run = await latestHealthRun(db, monitoredSiteId, { asOf, readable: true });
  return mergeSiteLinks(views, run?.summary?.directoryLinks ?? []);
}
