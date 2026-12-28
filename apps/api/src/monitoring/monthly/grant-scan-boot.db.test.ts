// The server's own boot drain under the scheduler's emergency stop: it must be given the
// worker that holds grant scans, not the bare one it is built from.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { startServer, type StartedApi } from '../../index.ts';
import { PURCHASE_STATUSES } from '../../billing/constants.ts';
import {
  createTestDb,
  describeDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../../test-utils/test-db.ts';
import { queueGrantScan } from './grant-run-support.ts';

describeDb('the boot drain with the scheduler stopped', () => {
  let db: TestDb;
  let api: StartedApi | null = null;

  beforeEach(async () => {
    db = await createTestDb();
    vi.stubEnv('DATABASE_URL', db.databaseUrl);
    vi.stubEnv('MONITORING_ENABLED', 'true');
    vi.stubEnv('MONITORING_SCHEDULER_ENABLED', 'false');
    vi.stubEnv('MONITORING_PROVIDERS', 'fake');
    vi.stubEnv('MONITORING_OWNER_ALERT_EMAIL', 'owner@example.com');
  });

  afterEach(async () => {
    await api?.close();
    api = null;
    vi.unstubAllEnvs();
    await db.cleanup();
  });

  /** A one-time scan the drain closes without any work: its purchase was refunded. */
  async function queueRefundedScan(): Promise<string> {
    const account = await seedAccountWithProfile(db.prisma);
    const { scan, purchase } = await seedScan(db.prisma, { account, status: 'Pending' });
    await db.prisma.purchase.update({
      where: { id: purchase!.id },
      data: { status: PURCHASE_STATUSES.refunded },
    });
    await db.prisma.job.create({ data: { scanId: scan.id, type: 'scan', status: 'Pending' } });
    return scan.id;
  }

  it('passes over a queued monthly scan and takes the job behind it', async () => {
    const account = await seedAccountWithProfile(db.prisma);
    // A name that resolves nowhere: a drain that does run it cannot reach a real site.
    const domain = 'https://shop.invalid';
    await db.prisma.siteProfile.update({
      where: { id: account.siteProfileId },
      data: { domain },
    });
    const { scanId } = await queueGrantScan(db.prisma, { account: { ...account, domain } });
    const sentinel = await queueRefundedScan();

    api = await startServer(0);
    await vi.waitFor(
      async () => {
        const job = await db.prisma.job.findUniqueOrThrow({ where: { scanId: sentinel } });
        expect(job.status).toBe('Done');
      },
      { timeout: 30_000, interval: 50 },
    );

    const held = await db.prisma.job.findUniqueOrThrow({ where: { scanId } });
    expect(held).toMatchObject({ status: 'Pending', attempts: 0 });
  });
});
