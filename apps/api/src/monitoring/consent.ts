// The customer's processing consent, as monitoring work needs it.
//
// The notice and the policy are in @fluxradar/ai; this reads the latest stored
// acceptance of an account and turns it into the in-memory consent a request
// carries. There is no row to look up per run: a run's consent is derived from
// the account's, under an id that cannot be mistaken for a scan.

import type { PrismaClient } from '@prisma/client';
import {
  grantScanAiConsent,
  monitoringAiConsent,
  type AiConsent,
  type StoredMonitoringConsent,
} from '@fluxradar/ai';
import { z } from 'zod';

const providersSchema = z.array(z.string());

export async function latestMonitoringConsent(
  prisma: PrismaClient,
  accountId: string,
): Promise<StoredMonitoringConsent | null> {
  const row = await prisma.monitoringConsent.findFirst({
    where: { accountId },
    orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
    select: { providersJson: true, noticeVersion: true },
  });
  if (row === null) return null;
  const providers = providersSchema.safeParse(JSON.parse(row.providersJson));
  // A row nobody can read is no consent: work waits until the customer accepts again.
  if (!providers.success) return null;
  return { providers: providers.data, noticeVersion: row.noticeVersion };
}

export async function consentForRun(
  prisma: PrismaClient,
  accountId: string,
  runId: string,
): Promise<AiConsent | null> {
  const stored = await latestMonitoringConsent(prisma, accountId);
  return stored === null ? null : monitoringAiConsent(runId, stored);
}

export async function consentForGrantScan(
  prisma: PrismaClient,
  accountId: string,
  scanId: string,
): Promise<AiConsent | null> {
  const stored = await latestMonitoringConsent(prisma, accountId);
  return stored === null ? null : grantScanAiConsent(scanId, stored);
}
