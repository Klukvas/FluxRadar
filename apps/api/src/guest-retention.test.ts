import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  UNPAID_GUEST_RETENTION_DAYS,
  accountDeletionHash,
  deleteAccountData,
  purgeUnpaidGuests,
  runRetentionSweep,
  unpaidGuestWhere,
} from './data-retention.ts';
import { seedSubscription } from './test-utils/monitoring-seed.ts';
import { createTestDb, seedScan, type SeededAccount, type TestDb } from './test-utils/test-db.ts';

// Retention of guest accounts: the ones `POST /auth/guest` makes from a typed
// email so a visitor can buy before choosing a password. A guest that bought
// nothing and never proved the address is deleted after 14 days, whole. What
// matters as much is what it never touches: a buyer, anyone who proved the
// address, anyone with a password or Google, and anyone who can still pay or
// is still signed in.

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-22T12:00:00.000Z');
const PAST_RETENTION = new Date(NOW.getTime() - (UNPAID_GUEST_RETENTION_DAYS + 1) * DAY_MS);

describe('unpaid guest retention', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function seedGuest(
    data: Partial<Prisma.AccountUncheckedCreateInput> = {},
  ): Promise<SeededAccount> {
    const account = await db.prisma.account.create({
      data: { email: `guest-${randomUUID()}@example.com`, createdAt: PAST_RETENTION, ...data },
    });
    const profile = await db.prisma.siteProfile.create({
      data: { accountId: account.id, name: 'Guest Site', domain: 'https://guest.example.com' },
    });
    return { accountId: account.id, siteProfileId: profile.id, domain: profile.domain };
  }

  async function seedCheckout(guest: SeededAccount, expiresAt: Date): Promise<void> {
    await db.prisma.checkoutSession.create({
      data: {
        provider: 'creem',
        reference: `ref_${randomUUID()}`,
        accountId: guest.accountId,
        siteProfileId: guest.siteProfileId,
        plan: 'Basic',
        productPath: 'prod_basic',
        expectedAmountUsd: 39,
        liveMode: true,
        scopeJson: '{}',
        createdAt: PAST_RETENTION,
        expiresAt,
      },
    });
  }

  async function exists(accountId: string): Promise<boolean> {
    return (await db.prisma.account.count({ where: { id: accountId } })) === 1;
  }

  it('deletes an unpaid, unproven guest past 14 days with everything it made', async () => {
    const guest = await seedGuest();
    await seedScan(db.prisma, {
      account: guest,
      status: 'Completed',
      plan: 'Free',
      withPurchase: false,
    });
    await db.prisma.session.create({
      data: { accountId: guest.accountId, tokenHash: randomUUID(), expiresAt: PAST_RETENTION },
    });
    // An abandoned checkout, long past the day it could be paid.
    await seedCheckout(guest, new Date(PAST_RETENTION.getTime() + 7 * DAY_MS));
    await db.prisma.freeCheckClaim.create({ data: { origin: guest.domain } });

    const result = await purgeUnpaidGuests(db.prisma, NOW, null);

    expect(result).toEqual({ deletedGuestAccountCount: 1, orphanedArtifactCount: 0 });
    expect(await exists(guest.accountId)).toBe(false);
    expect(await db.prisma.scan.count()).toBe(0);
    expect(await db.prisma.siteProfile.count()).toBe(0);
    expect(await db.prisma.session.count()).toBe(0);
    expect(await db.prisma.checkoutSession.count()).toBe(0);
    const audit = await db.prisma.accountDeletionAudit.findUniqueOrThrow({
      where: { accountIdHash: accountDeletionHash(guest.accountId) },
    });
    expect(audit.status).toBe('completed');
    // The free check stays used for the site: deleting a guest hands out no second one.
    expect(await db.prisma.freeCheckClaim.count()).toBe(1);
  });

  it.each([
    ['is younger than 14 days', { createdAt: new Date(NOW.getTime() - 13 * DAY_MS) }],
    ['proved the address', { emailVerifiedAt: PAST_RETENTION }],
    ['has a password', { passwordHash: 'bcrypt-hash' }],
    [
      'signed in with Google',
      { googleSubject: 'google-subject-1', emailVerifiedAt: PAST_RETENTION },
    ],
  ])('keeps an account that %s', async (_why, shape) => {
    const account = await seedGuest(shape);

    const result = await purgeUnpaidGuests(db.prisma, NOW, null);

    expect(result.deletedGuestAccountCount).toBe(0);
    expect(await exists(account.accountId)).toBe(true);
  });

  it('keeps a guest who bought a report', async () => {
    const guest = await seedGuest();
    await seedScan(db.prisma, { account: guest, status: 'Completed', plan: 'Basic' });

    await purgeUnpaidGuests(db.prisma, NOW, null);

    expect(await exists(guest.accountId)).toBe(true);
  });

  it('keeps a guest with a checkout that can still be paid', async () => {
    const guest = await seedGuest();
    await seedCheckout(guest, new Date(NOW.getTime() + DAY_MS));

    await purgeUnpaidGuests(db.prisma, NOW, null);

    expect(await exists(guest.accountId)).toBe(true);
  });

  it('keeps a guest who is still signed in', async () => {
    const guest = await seedGuest();
    await db.prisma.session.create({
      data: {
        accountId: guest.accountId,
        tokenHash: randomUUID(),
        expiresAt: new Date(NOW.getTime() + DAY_MS),
      },
    });

    await purgeUnpaidGuests(db.prisma, NOW, null);

    expect(await exists(guest.accountId)).toBe(true);
  });

  it('re-checks the rule at delete time and leaves a guest who stopped matching', async () => {
    // The candidate query ran, then the guest proved the address: the deletion
    // must see that, not act on the stale candidate list.
    const guest = await seedGuest();
    const rule = unpaidGuestWhere(NOW);
    await db.prisma.account.update({
      where: { id: guest.accountId },
      data: { emailVerifiedAt: NOW },
    });

    const result = await deleteAccountData(db.prisma, guest.accountId, null, rule);

    expect(result).toEqual({ deleted: false, orphanedArtifactCount: 0 });
    expect(await exists(guest.accountId)).toBe(true);
    expect(await db.prisma.accountDeletionAudit.count()).toBe(0);
  });

  // A subscriber is never a guest, whatever state the subscription is in.
  it.each(['active', 'past_due', 'canceled', 'incomplete'])(
    'keeps an account whose subscription is %s',
    async (status) => {
      const guest = await seedGuest();
      await seedSubscription(db.prisma, {
        accountId: guest.accountId,
        status,
        live: status !== 'canceled',
      });

      const result = await purgeUnpaidGuests(db.prisma, NOW, null);

      expect(result.deletedGuestAccountCount).toBe(0);
      expect(await exists(guest.accountId)).toBe(true);
      expect(await db.prisma.subscription.count({ where: { accountId: guest.accountId } })).toBe(1);
    },
  );

  it('keeps a guest with a subscription checkout that can still be paid, and deletes one whose checkout expired', async () => {
    const waiting = await seedGuest();
    const stale = await seedGuest();
    for (const [guest, expiresAt] of [
      [waiting, new Date(NOW.getTime() + DAY_MS)],
      [stale, new Date(NOW.getTime() - DAY_MS)],
    ] as const) {
      await db.prisma.subscriptionCheckout.create({
        data: {
          reference: `sub_ref_${randomUUID()}`,
          accountId: guest.accountId,
          tier: 'Pro',
          billingPeriod: 'month',
          kind: 'base',
          productId: 'prod_x',
          consentProvidersJson: '[]',
          consentNoticeVersion: 'monitoring-processing-notice-v1',
          renewalTermsVersion: 'v1',
          expressStartConsentAt: PAST_RETENTION,
          expiresAt,
          createdAt: PAST_RETENTION,
        },
      });
    }

    await purgeUnpaidGuests(db.prisma, NOW, null);

    expect(await exists(waiting.accountId)).toBe(true);
    expect(await exists(stale.accountId)).toBe(false);
  });

  it('runs as part of the retention sweep and reports what it deleted', async () => {
    const guest = await seedGuest();

    const result = await runRetentionSweep(db.prisma, NOW, null);

    expect(result.deletedGuestAccountCount).toBe(1);
    expect(await exists(guest.accountId)).toBe(false);
  });
});
