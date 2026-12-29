import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { sendRenewalReminders } from './renewal-reminder.ts';
import {
  createSubscriptionTestKit,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

const DAY = 86_400_000;

describe('annual renewal reminder', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let accountId: string;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    accountId = await seedTestAccount(db.prisma);
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function seedYearly(daysToRenewal: number, overrides: Record<string, unknown> = {}) {
    const end = new Date(kit.clock.now().getTime() + daysToRenewal * DAY);
    return db.prisma.subscription.create({
      data: {
        accountId,
        provider: 'creem',
        providerSubscriptionId: `sub_${daysToRenewal}`,
        providerCustomerId: 'cust_1',
        customerEmailHash: 'hash',
        tier: 'Pro',
        billingPeriod: 'year',
        status: 'active',
        currentPeriodStart: new Date(end.getTime() - 365 * DAY),
        currentPeriodEnd: end,
        siteLimit: 3,
        questionLimit: 100,
        firstPaidAt: new Date(end.getTime() - 365 * DAY),
        accountActiveKey: accountId,
        ...overrides,
      },
    });
  }

  it('sends once, 15 to 45 days before renewal, in the customer language, and never twice for a period', async () => {
    await db.prisma.monitoringSettings.create({
      data: { accountId, notificationLanguage: 'uk', unsubscribeToken: 'token-uk-reminder' },
    });
    await seedYearly(30);

    expect(await sendRenewalReminders(kit.runtime)).toBe(1);
    expect(await sendRenewalReminders(kit.runtime)).toBe(0);

    expect(kit.mailer.messages).toHaveLength(1);
    const message = kit.mailer.messages[0]!;
    expect(message.subject).toContain('поновиться');
    expect(message.text).toContain('$790.00');
    expect(message.text).toContain('https://app.example.test/monitoring/subscription');
  });

  it('stays quiet outside the window, for monthly plans and for subscriptions already set to end', async () => {
    await seedYearly(10);
    expect(await sendRenewalReminders(kit.runtime)).toBe(0);
    await db.prisma.subscription.deleteMany();
    await seedYearly(60);
    expect(await sendRenewalReminders(kit.runtime)).toBe(0);
    await db.prisma.subscription.deleteMany();
    await seedYearly(30, { billingPeriod: 'month' });
    expect(await sendRenewalReminders(kit.runtime)).toBe(0);
    await db.prisma.subscription.deleteMany();
    await seedYearly(30, { status: 'scheduled_cancel', cancelAtPeriodEnd: true });
    expect(await sendRenewalReminders(kit.runtime)).toBe(0);
    expect(kit.mailer.messages).toHaveLength(0);
  });

  it('writes the reminder in English by default', async () => {
    await seedYearly(20);
    await sendRenewalReminders(kit.runtime);
    expect(kit.mailer.messages[0]?.subject).toContain('renews on');
  });
});
