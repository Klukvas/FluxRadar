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

import { stdoutLogger, type ApiLogger } from '../http/logger.ts';

const providersSchema = z.array(z.string());

function readProviders(json: string): string[] | null {
  try {
    const parsed = providersSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function latestMonitoringConsent(
  prisma: PrismaClient,
  accountId: string,
  logger: ApiLogger = stdoutLogger,
): Promise<StoredMonitoringConsent | null> {
  const row = await prisma.monitoringConsent.findFirst({
    where: { accountId },
    orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, providersJson: true, noticeVersion: true },
  });
  if (row === null) return null;
  const providers = readProviders(row.providersJson);
  // A row nobody can read is no consent: work waits until the customer accepts again.
  if (providers === null) {
    logger.warn('monitoring consent row is unreadable and counts as no consent', {
      consentId: row.id,
      accountId,
    });
    return null;
  }
  return { providers, noticeVersion: row.noticeVersion };
}

export async function consentForRun(
  prisma: PrismaClient,
  accountId: string,
  runId: string,
  logger?: ApiLogger,
): Promise<AiConsent | null> {
  const stored = await latestMonitoringConsent(prisma, accountId, logger);
  return stored === null ? null : monitoringAiConsent(runId, stored);
}

export async function consentForGrantScan(
  prisma: PrismaClient,
  accountId: string,
  scanId: string,
  logger?: ApiLogger,
): Promise<AiConsent | null> {
  const stored = await latestMonitoringConsent(prisma, accountId, logger);
  return stored === null ? null : grantScanAiConsent(scanId, stored);
}
