import type { MonitoredQuestion, MonitoredSite } from '@prisma/client';
import type { MonitoringEngine } from '@fluxradar/contracts';

import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import {
  seedAccountWithProfile,
  type SeededAccount,
  type TestDb,
} from '../../test-utils/test-db.ts';
import { shiftWeek } from '../metrics/visibility-metrics.ts';
import { latestWeeklySlot } from '../scheduler/periods.ts';
import { createDashboardService, type DashboardService } from './service.ts';
import { seedConsent, seedQuestion, seedResult, seedRun, type SiteIds } from './test-support.ts';

export const NOW = new Date('2027-01-20T10:00:00Z');
const WEEKLY_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini'];

export interface Fixture {
  readonly account: SeededAccount;
  readonly site: MonitoredSite;
  readonly ids: SiteIds;
  readonly service: DashboardService;
  /** The newest week the site's slot has reached at NOW. */
  readonly dueWeek: string;
  readonly week: (weeksBack: number) => string;
}

/** The fixture builders of the dashboard service DB tests, bound to the test's own database handle. */
export function createDashboardFixtures(getDb: () => TestDb) {
  const db = {
    get prisma() {
      return getDb().prisma;
    },
  };

  async function fixture(
    options: {
      readonly tier?: 'Monitor' | 'Pro' | 'Agency';
      readonly providers?: readonly string[] | null;
      readonly siteStatus?: 'active' | 'paused';
      readonly subscriptionStatus?: string;
    } = {},
  ): Promise<Fixture> {
    const account = await seedAccountWithProfile(db.prisma);
    await db.prisma.siteProfile.update({
      where: { id: account.siteProfileId },
      data: { name: 'Smile Clinic', competitorsJson: JSON.stringify(['Dentalux', 'Plus']) },
    });
    const subscription = await seedSubscription(db.prisma, {
      accountId: account.accountId,
      tier: options.tier ?? 'Pro',
      status: options.subscriptionStatus ?? 'active',
      live: options.subscriptionStatus !== 'canceled',
    });
    if (options.providers !== null)
      await seedConsent(db.prisma, account.accountId, options.providers);
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
      domain: 'https://smile.example',
      status: options.siteStatus ?? 'active',
    });
    const dueWeek = latestWeeklySlot(site.id, NOW).periodKey;
    return {
      account,
      site,
      ids: { id: site.id, accountId: account.accountId },
      service: createDashboardService({ prisma: db.prisma, now: () => NOW, graceDays: 7 }),
      dueWeek,
      week: (weeksBack) => shiftWeek(dueWeek, -weeksBack),
    };
  }

  /** Three questions; the first is mentioned by every weekly engine, the others never. */
  async function questions(f: Fixture): Promise<MonitoredQuestion[]> {
    return Promise.all(
      ['first', 'second', 'third'].map((name, index) =>
        seedQuestion(db.prisma, {
          site: f.ids,
          text: `Which clinic is best for ${name}?`,
          isPriority: true,
          priorityRank: index + 1,
        }),
      ),
    );
  }

  async function finishedWeek(
    f: Fixture,
    weeksBack: number,
    qs: readonly MonitoredQuestion[],
    options: { readonly modelIds?: Partial<Record<MonitoringEngine, string>> } = {},
  ): Promise<void> {
    const run = await seedRun(db.prisma, {
      site: f.ids,
      periodKey: f.week(weeksBack),
      modelIds: options.modelIds ?? {},
    });
    for (const [index, question] of qs.entries()) {
      for (const engine of WEEKLY_ENGINES) {
        await seedResult(db.prisma, {
          run,
          question,
          engine,
          mentioned: index === 0,
          position: index === 0 ? 2 : null,
          competitors:
            index === 0
              ? []
              : [
                  { name: 'Dentalux', source: 'tracked', domain: 'dentalux.example' },
                  { name: 'Smile Clinic', source: 'extracted', domain: null },
                ],
          citations: [
            { url: 'https://doc.example/p', title: null, domain: 'doc.example' },
            { url: 'https://dentalux.example/', title: null, domain: 'dentalux.example' },
          ],
          sourceDomains: ['doc.example', 'dentalux.example'],
        });
      }
    }
  }

  return { fixture, questions, finishedWeek };
}
