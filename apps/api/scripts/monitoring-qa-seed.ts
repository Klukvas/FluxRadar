// Seeds a local database with one monitoring subscriber: an account that can sign
// in, a site profile, an active subscription and the processing consent.
//
//   node --env-file-if-exists=../../.env scripts/monitoring-qa-seed.ts \
//     --email qa@example.test --domain https://fixture.example.test --tier Pro [--now 2027-01-20T10:00:00Z]
//
// It refuses any DATABASE_URL that is not on this machine, and the password is a
// fixed development value (override with MONITORING_QA_PASSWORD).

import { PrismaClient } from '@prisma/client';

import { hashPassword } from '../src/auth/passwords.ts';
import { monitoringTiers } from '../src/monitoring/config.ts';
import { addUtcMonths } from '../src/monitoring/service-month.ts';
import { readFlag, requireLocalDatabaseUrl } from './qa-local-database.ts';

const DEFAULT_PASSWORD = 'monitoring-qa-1';
const TIERS = ['Monitor', 'Pro', 'Agency'] as const;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const databaseUrl = requireLocalDatabaseUrl();
  const email = readFlag(args, 'email') ?? 'qa-monitoring@example.test';
  const domain = readFlag(args, 'domain') ?? 'https://fixture.example.test';
  const tier = readFlag(args, 'tier') ?? 'Pro';
  const billingPeriod = readFlag(args, 'period') ?? 'month';
  if (!(TIERS as readonly string[]).includes(tier))
    throw new Error(`--tier must be one of ${TIERS.join(', ')}`);
  if (billingPeriod !== 'month' && billingPeriod !== 'year')
    throw new Error('--period must be month or year');
  const now = new Date(readFlag(args, 'now') ?? Date.now());
  if (Number.isNaN(now.getTime())) throw new Error('--now must be an ISO date');

  const limits = monitoringTiers().tiers[tier as (typeof TIERS)[number]];
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const passwordHash = await hashPassword(process.env.MONITORING_QA_PASSWORD ?? DEFAULT_PASSWORD);
    const account = await prisma.account.upsert({
      where: { email },
      create: { email, passwordHash, emailVerifiedAt: now },
      update: { passwordHash, emailVerifiedAt: now },
    });
    const existingProfile = await prisma.siteProfile.findFirst({
      where: { accountId: account.id, domain },
    });
    const profile =
      existingProfile ??
      (await prisma.siteProfile.create({
        data: { accountId: account.id, name: 'QA site', domain },
      }));
    await prisma.subscription.deleteMany({ where: { accountId: account.id, provider: 'qa-seed' } });
    const subscription = await prisma.subscription.create({
      data: {
        accountId: account.id,
        provider: 'qa-seed',
        providerSubscriptionId: `sub_qa_${account.id}`,
        providerCustomerId: `cust_qa_${account.id}`,
        customerEmailHash: 'qa',
        tier,
        billingPeriod,
        status: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: addUtcMonths(now, billingPeriod === 'year' ? 12 : 1),
        siteLimit: limits.siteLimit,
        questionLimit: limits.questionLimit,
        accountActiveKey: account.id,
      },
    });
    await prisma.monitoringConsent.create({
      data: {
        accountId: account.id,
        subscriptionId: subscription.id,
        providersJson: JSON.stringify(['openai', 'perplexity', 'google', 'anthropic']),
        noticeVersion: 'monitoring-processing-notice-v1',
        acceptedAt: now,
      },
    });
    process.stdout.write(
      `${JSON.stringify({ accountId: account.id, siteProfileId: profile.id, subscriptionId: subscription.id, email, tier })}\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
