// Whether an overdue extra-site add-on has no paid time left (D-C33). One rule for the
// removal (which cancels at once or at the period end) and for the words the cabinet shows
// before it, so the two cannot disagree. Reads our own rows only; never calls Creem.

import type { PrismaClient, Subscription } from '@prisma/client';

type LapseRow = Pick<Subscription, 'id' | 'addonStatus' | 'addonPastDueSince'>;

interface PaymentDates {
  readonly periodStart: Date;
  readonly periodEnd: Date;
}

// A payment recorded before its period was known has zero length until a snapshot fills it in.
function isPlaceholder(payment: PaymentDates): boolean {
  return payment.periodEnd.getTime() <= payment.periodStart.getTime();
}

/**
 * The add-on is past due and its own paid time is over: nothing paid is left to keep.
 * Like the base plan's D-C28, it does not read the period end Creem states, which may move
 * forward on a failed renewal: the time is the stored past-due moment and the end of the
 * last add-on payment actually recorded.
 *
 * With no recorded add-on payment, or a latest one whose dates are not known yet (a
 * zero-length placeholder), the paid time cannot be told: "not lapsed" is the answer, so the
 * removal is scheduled for the period end and no paid add-on days are lost.
 */
export async function isAddonLapsed(
  prisma: PrismaClient,
  now: Date,
  row: LapseRow,
): Promise<boolean> {
  if (row.addonStatus !== 'past_due' || row.addonPastDueSince === null) return false;
  const nowMs = now.getTime();
  if (nowMs < row.addonPastDueSince.getTime()) return false;
  const payments = await prisma.subscriptionPayment.findMany({
    where: { subscriptionId: row.id, kind: 'addon' },
    select: { periodStart: true, periodEnd: true },
    orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
  });
  const latest = payments[0];
  if (latest === undefined || isPlaceholder(latest)) return false;
  const lastPaidEndMs = Math.max(
    ...payments.filter((payment) => !isPlaceholder(payment)).map((p) => p.periodEnd.getTime()),
  );
  return nowMs >= lastPaidEndMs;
}
