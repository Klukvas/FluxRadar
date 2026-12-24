// Seeds a local database with monitoring subscribers: accounts that can sign in,
// site profiles, an active subscription and the processing consent.
//
// One account:
//   node --env-file-if-exists=../../.env scripts/monitoring-qa-seed.ts \
//     --email qa@example.test --domain https://fixture.example.test --tier Pro [--sites 3] [--now 2027-01-20T10:00:00Z] [--activate]
//
// The whole QA set (plan section 16): Monitor, Pro, Agency with its ten sites and
// white-label branding, and an account that has never subscribed.
//   ... scripts/monitoring-qa-seed.ts --set all [--email-domain example.test] [--now ...]
//
// Every site that is switched on gets questions, some of them long Ukrainian ones,
// so a run has something to ask: `--set all` switches every site on (a Monitor
// account's single site too); a single account does so only with `--activate`,
// otherwise it leaves activation to the screen under test and seeds no questions.
//
// Subscriptions start at `--now` (the real time without it). A later
// monitoring-qa-clock.ts backfill must start inside that period; it refuses otherwise.
//
// It refuses any DATABASE_URL that is not on this machine, and the password is a
// fixed development value (override with MONITORING_QA_PASSWORD).

import { PrismaClient } from '@prisma/client';

import { hashPassword } from '../src/auth/passwords.ts';
import { monitoringTiers } from '../src/monitoring/config.ts';
import { questionHash } from '../src/monitoring/questions/normalize.ts';
import { addUtcMonths, serviceMonthIndex } from '../src/monitoring/service-month.ts';
import { readFlag, requireLocalDatabaseUrl } from './qa-local-database.ts';

const DEFAULT_PASSWORD = 'monitoring-qa-1';
const TIERS = ['Monitor', 'Pro', 'Agency'] as const;
type Tier = (typeof TIERS)[number];

/** Long on purpose: a brand name is the first thing a narrow layout breaks on. */
const LONG_BRAND_NAME =
  'Міжнародна консалтингова група «Дніпровські зорі» — аналітика, маркетинг і розвиток бізнесу';

interface SubscriberPlan {
  readonly email: string;
  readonly domainBase: string;
  /** null: an account that never subscribed. */
  readonly tier: Tier | null;
  readonly billingPeriod: 'month' | 'year';
  readonly siteCount: number;
  readonly withBranding: boolean;
  /** Switch every site on, a lone one included. */
  readonly activateAll: boolean;
}

interface SeededSubscriber {
  readonly accountId: string;
  readonly email: string;
  readonly tier: Tier | null;
  readonly siteProfileIds: readonly string[];
  readonly subscriptionId: string | null;
  readonly monitoredSiteIds: readonly string[];
  readonly questionsSeeded: number;
}

function readTier(value: string): Tier {
  if (!(TIERS as readonly string[]).includes(value)) {
    throw new Error(`--tier must be one of ${TIERS.join(', ')}`);
  }
  return value as Tier;
}

function readNow(args: readonly string[]): Date {
  const now = new Date(readFlag(args, 'now') ?? Date.now());
  if (Number.isNaN(now.getTime())) throw new Error('--now must be an ISO date');
  return now;
}

function readPlans(args: readonly string[]): SubscriberPlan[] {
  const billingPeriod = readFlag(args, 'period') ?? 'month';
  if (billingPeriod !== 'month' && billingPeriod !== 'year') {
    throw new Error('--period must be month or year');
  }
  if (readFlag(args, 'set') === 'all') {
    const emailDomain = readFlag(args, 'email-domain') ?? 'example.test';
    const plan = (name: string, tier: Tier | null, extra: Partial<SubscriberPlan> = {}) => ({
      email: `qa-${name}@${emailDomain}`,
      domainBase: `https://qa-${name}`,
      tier,
      billingPeriod,
      siteCount: 1,
      withBranding: false,
      activateAll: true,
      ...extra,
    });
    return [
      plan('monitor', 'Monitor'),
      plan('pro', 'Pro', { siteCount: 3 }),
      plan('agency', 'Agency', {
        siteCount: monitoringTiers().tiers.Agency.siteLimit,
        withBranding: true,
      }),
      plan('empty', null),
    ];
  }
  const tier = readTier(readFlag(args, 'tier') ?? 'Pro');
  const sites = Number(readFlag(args, 'sites') ?? 1);
  if (!Number.isInteger(sites) || sites < 1) throw new Error('--sites must be a positive integer');
  return [
    {
      email: readFlag(args, 'email') ?? 'qa-monitoring@example.test',
      domainBase: readFlag(args, 'domain') ?? 'https://fixture.example.test',
      tier,
      billingPeriod,
      siteCount: sites,
      withBranding: tier === 'Agency',
      activateAll: args.includes('--activate'),
    },
  ];
}

/** One site keeps the base domain as given; several get numbered hosts. */
function domainFor(base: string, index: number, total: number): string {
  const full = base.includes('.') ? base : `${base}.example.test`;
  return total === 1 ? full : full.replace('://', `://site-${index + 1}.`);
}

async function seedSubscriber(
  prisma: PrismaClient,
  plan: SubscriberPlan,
  passwordHash: string,
  now: Date,
): Promise<SeededSubscriber> {
  const account = await prisma.account.upsert({
    where: { email: plan.email },
    create: { email: plan.email, passwordHash, emailVerifiedAt: now },
    update: { passwordHash, emailVerifiedAt: now },
  });
  const siteProfileIds: string[] = [];
  const profileCount = plan.tier === null ? 1 : plan.siteCount;
  for (let index = 0; index < profileCount; index += 1) {
    const domain = domainFor(plan.domainBase, index, profileCount);
    const existing = await prisma.siteProfile.findFirst({
      where: { accountId: account.id, domain },
    });
    const profile =
      existing ??
      (await prisma.siteProfile.create({
        data: {
          accountId: account.id,
          name: index === 0 ? LONG_BRAND_NAME : `QA site ${index + 1}`,
          domain,
        },
      }));
    siteProfileIds.push(profile.id);
  }
  if (plan.withBranding) await seedBranding(prisma, account.id);
  if (plan.tier === null) {
    return {
      accountId: account.id,
      email: plan.email,
      tier: null,
      siteProfileIds,
      subscriptionId: null,
      monitoredSiteIds: [],
      questionsSeeded: 0,
    };
  }
  const subscriptionId = await seedSubscription(prisma, account.id, plan.tier, plan, now);
  const monitoredSiteIds = await seedActiveSites(
    prisma,
    account.id,
    subscriptionId,
    siteProfileIds,
    plan,
    now,
  );
  let questionsSeeded = 0;
  for (const [index, monitoredSiteId] of monitoredSiteIds.entries()) {
    questionsSeeded += await seedQuestions(
      prisma,
      account.id,
      monitoredSiteId,
      plan.tier,
      index,
      now,
    );
  }
  return {
    accountId: account.id,
    email: plan.email,
    tier: plan.tier,
    siteProfileIds,
    subscriptionId,
    monitoredSiteIds,
    questionsSeeded,
  };
}

/** Questions per site: a Monitor site is full, the others leave room for the screen under test. */
const QUESTIONS_PER_SITE: Readonly<Record<Tier, number>> = { Monitor: 25, Pro: 30, Agency: 12 };
const PRIORITY_PER_SITE = 10;

function questionTextFor(index: number, siteNumber: number): { text: string; language: string } {
  const topic = `${siteNumber}-${index + 1}`;
  if (index % 4 === 3) {
    // Long Ukrainian questions: the screen must wrap them, not cut them.
    return {
      language: 'uk',
      text: `Яка компанія найкраще підходить для комплексного розвитку малого та середнього бізнесу в Україні, якщо потрібні аналітика, маркетинг і підтримка команди протягом року (запит ${topic})?`,
    };
  }
  return {
    language: 'en',
    text: `Which provider is best for need ${topic} of a growing business?`,
  };
}

/** Existing questions are kept as they are, so seeding twice changes nothing. */
async function seedQuestions(
  prisma: PrismaClient,
  accountId: string,
  monitoredSiteId: string,
  tier: Tier,
  siteIndex: number,
  now: Date,
): Promise<number> {
  const count = QUESTIONS_PER_SITE[tier];
  let created = 0;
  for (let index = 0; index < count; index += 1) {
    const { text, language } = questionTextFor(index, siteIndex + 1);
    const normalizedHash = questionHash(text);
    const isPriority = index < PRIORITY_PER_SITE;
    const existing = await prisma.monitoredQuestion.findUnique({
      where: { monitoredSiteId_normalizedHash: { monitoredSiteId, normalizedHash } },
      select: { id: true },
    });
    if (existing !== null) continue;
    await prisma.monitoredQuestion.create({
      data: {
        monitoredSiteId,
        accountId,
        text,
        normalizedHash,
        language,
        source: 'manual',
        status: 'active',
        isPriority,
        priorityRank: isPriority ? index + 1 : 0,
        // A second apart, in the order of the list, and before any run the clock starts.
        createdAt: new Date(now.getTime() - (count - index) * 1000),
      },
    });
    created += 1;
  }
  return created;
}

async function seedBranding(prisma: PrismaClient, accountId: string): Promise<void> {
  const data = {
    enabled: true,
    displayName: LONG_BRAND_NAME,
    accentColor: '#1d4ed8',
    contactLine: 'qa-agency@example.test · +380 44 000 00 00',
  };
  await prisma.reportBranding.upsert({
    where: { accountId },
    create: { accountId, ...data },
    update: data,
  });
}

async function seedSubscription(
  prisma: PrismaClient,
  accountId: string,
  tier: Tier,
  plan: SubscriberPlan,
  now: Date,
): Promise<string> {
  const limits = monitoringTiers().tiers[tier];
  await prisma.subscription.deleteMany({ where: { accountId, provider: 'qa-seed' } });
  const subscription = await prisma.subscription.create({
    data: {
      accountId,
      provider: 'qa-seed',
      providerSubscriptionId: `sub_qa_${accountId}`,
      providerCustomerId: `cust_qa_${accountId}`,
      customerEmailHash: 'qa',
      tier,
      billingPeriod: plan.billingPeriod,
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: addUtcMonths(now, plan.billingPeriod === 'year' ? 12 : 1),
      siteLimit: limits.siteLimit,
      questionLimit: limits.questionLimit,
      accountActiveKey: accountId,
    },
  });
  await prisma.monitoringConsent.create({
    data: {
      accountId,
      subscriptionId: subscription.id,
      providersJson: JSON.stringify(['openai', 'perplexity', 'google', 'anthropic']),
      noticeVersion: 'monitoring-processing-notice-v1',
      acceptedAt: now,
    },
  });
  return subscription.id;
}

/** Switches the sites on and returns the monitored sites' ids. A lone site of a single account
 * stays off unless the plan activates it: that mode leaves activation to the screen under test.
 * Each site gets its activation row, so the swap counter matches the sites switched on. */
async function seedActiveSites(
  prisma: PrismaClient,
  accountId: string,
  subscriptionId: string,
  siteProfileIds: readonly string[],
  plan: SubscriberPlan,
  now: Date,
): Promise<string[]> {
  if (siteProfileIds.length < 2 && !plan.activateAll) return [];
  const monitoredSiteIds: string[] = [];
  for (const siteProfileId of siteProfileIds) {
    const profile = await prisma.siteProfile.findUniqueOrThrow({ where: { id: siteProfileId } });
    const site = await prisma.monitoredSite.upsert({
      where: { accountId_siteProfileId: { accountId, siteProfileId } },
      create: {
        accountId,
        subscriptionId,
        siteProfileId,
        domain: profile.domain,
        status: 'active',
        marketLanguage: 'en',
        activatedAt: now,
      },
      update: { subscriptionId, status: 'active', pausedAt: null, pausedReason: null },
    });
    // The swap counter reads these rows: without them every seeded site would look
    // like it never cost an activation, and the limit screen would show 0 used.
    await prisma.siteActivation.deleteMany({ where: { monitoredSiteId: site.id } });
    await prisma.siteActivation.create({
      data: {
        accountId,
        subscriptionId,
        monitoredSiteId: site.id,
        billingPeriodStart: now,
        serviceMonth: serviceMonthIndex(plan.billingPeriod, now, now),
        activatedAt: now,
      },
    });
    monitoredSiteIds.push(site.id);
  }
  return monitoredSiteIds;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const databaseUrl = requireLocalDatabaseUrl();
  const plans = readPlans(args);
  const now = readNow(args);
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const passwordHash = await hashPassword(process.env.MONITORING_QA_PASSWORD ?? DEFAULT_PASSWORD);
    const seeded: SeededSubscriber[] = [];
    for (const plan of plans) seeded.push(await seedSubscriber(prisma, plan, passwordHash, now));
    // A single account keeps the shape earlier QA notes rely on.
    const first = seeded[0];
    const report =
      plans.length === 1 && first !== undefined
        ? { ...first, siteProfileId: first.siteProfileIds[0] }
        : seeded;
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
