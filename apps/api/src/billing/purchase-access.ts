import type { PrismaClient } from '@prisma/client';

import { issueEmailToken } from '../auth/email-tokens.ts';
import { isUniqueViolation } from './prisma-errors.ts';
import type { Mailer } from '../email/mailer.ts';
import { renderPurchaseAccessEmail } from '../email/purchase-access-email.ts';
import { displayDomain } from '../export/pdf/report-format.ts';
import type { BackgroundRuns } from '../http/background-runs.ts';
import { describeError, type ApiLogger } from '../http/logger.ts';

// Mails every buyer a way back to the report they paid for.
//
// A buyer who checked out as a guest has no password: once the browser that
// paid is gone, this email is their only way in. So it carries a sign-in link
// straight to the scan's page, and it goes to every buyer, guest or not — the
// one rule is the same for all. Creem still sends the receipt; this is access,
// not a second receipt.
//
// Like the OpenAI Ads report it runs after the webhook has committed and
// answered, as detached work, so a slow or failing mail provider costs an
// email and never a Creem retry. The EmailNotification row is the claim: its
// event key is unique, so one purchase is mailed at most once however many
// times its confirmation arrives. There is no retry; a failure is logged and
// kept on the row.

/** Long enough to open the email the next day; a requested link lives an hour. */
export const PURCHASE_ACCESS_LINK_TTL_MS = 24 * 60 * 60 * 1000;

const EVENT_KIND = 'purchase_access';

export interface PurchaseAccessDeps {
  readonly prisma: PrismaClient;
  readonly mailer: Mailer;
  readonly runs: BackgroundRuns;
  readonly logger: ApiLogger;
  readonly frontendOrigin: string;
  readonly now: () => Date;
}

/** What the Creem webhook calls for each purchase it confirmed. */
export type MailPurchaseAccess = (purchaseId: string) => void;

export function createPurchaseAccessMailer(deps: PurchaseAccessDeps): MailPurchaseAccess {
  return (purchaseId) => {
    deps.runs.start(
      () => mailPurchaseAccess(deps, purchaseId),
      (error) => {
        deps.logger.error(
          'purchase access email failed',
          { purchaseId, error: describeError(error) },
          error,
        );
      },
    );
  };
}

async function mailPurchaseAccess(deps: PurchaseAccessDeps, purchaseId: string): Promise<void> {
  const scan = await deps.prisma.scan.findUnique({
    where: { purchaseId },
    select: { id: true, domain: true, accountId: true, account: { select: { email: true } } },
  });
  if (scan === null) {
    deps.logger.warn('purchase access email skipped', { purchaseId, reason: 'no-scan' });
    return;
  }
  const notification = await claimNotification(deps.prisma, scan.accountId, purchaseId);
  if (notification === null) return;

  const token = await issueEmailToken(
    deps.prisma,
    scan.accountId,
    'sign_in',
    deps.now(),
    PURCHASE_ACCESS_LINK_TTL_MS,
  );
  const origin = deps.frontendOrigin.replace(/\/+$/, '');
  const link = `${origin}/scans/${encodeURIComponent(scan.id)}?sign_in_token=${encodeURIComponent(token)}`;
  const delivery = await deps.mailer
    .send({
      to: scan.account.email,
      ...renderPurchaseAccessEmail(displayDomain(scan.domain), link),
    })
    .catch((error: unknown) => ({ status: 'provider-error' as const, error }));

  if (delivery.status === 'sent') {
    await deps.prisma.emailNotification.update({
      where: { id: notification.id },
      data: { status: 'sent', sentAt: deps.now(), attemptCount: 1 },
    });
    deps.logger.info('purchase access email sent', { purchaseId, scanId: scan.id });
    return;
  }
  await deps.prisma.emailNotification.update({
    where: { id: notification.id },
    data: { status: 'failed', attemptCount: 1, lastError: delivery.status },
  });
  deps.logger.warn('purchase access email not sent', { purchaseId, status: delivery.status });
}

/** The row that makes this purchase's email ours to send, or null when it is already claimed. */
async function claimNotification(
  prisma: PrismaClient,
  accountId: string,
  purchaseId: string,
): Promise<{ readonly id: string } | null> {
  try {
    return await prisma.emailNotification.create({
      data: {
        accountId,
        eventKey: `purchase-access:${purchaseId}`,
        kind: EVENT_KIND,
        status: 'sending',
      },
      select: { id: true },
    });
  } catch (error) {
    if (isUniqueViolation(error, 'eventKey')) return null;
    throw error;
  }
}
