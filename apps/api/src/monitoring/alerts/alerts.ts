// Alert episodes of the weekly health check (Interface E): open, keep and resolve, the dedup
// key, the "seen before" lookup, and the per-account daily cap on notified alerts.
//
// Everything here runs inside the health run's one transaction. An `Alert` has no fingerprint
// column, so the fingerprint lives in the payload together with the run that opened the episode;
// the run's finding with that fingerprint is the episode's opening detail, and closing is judged
// against it with the same rule the open-findings read uses (`episodeClosure`). Payloads are
// written with plain `JSON.stringify`, compact, because the notification sweep pre-filters on
// `"notify":true`.

import type { Alert, Prisma } from '@prisma/client';
import { z } from 'zod';

import {
  ALERTING_KINDS,
  readFindingDetail,
  type HealthFindingDetail,
  type HealthFindingKind,
  type HealthSeverity,
} from '../health/finding-kinds.ts';
import {
  episodeClosure,
  readHealthSummary,
  type EpisodeClosure,
  type HealthRunStatus,
  type HealthSummary,
} from '../health/summary.ts';

export type AlertKind = Exclude<HealthFindingKind, 'page-rule' | 'llms-txt-missing'>;

export type AlertMetricName = 'daysLeft' | 'ttfbMs' | 'medianMs' | 'httpStatus' | 'agents';

/** Metrics and links only (D-C13): never a page's text, an answer or a cited address. */
export interface AlertPayload {
  readonly domain: string;
  /** `Alert` has no fingerprint column; "seen before" reads this. */
  readonly fingerprint: string;
  /** The run that opened the episode; groups the email. */
  readonly healthRunId: string;
  /** Written in the episode transaction: whether the episode won a daily-cap marker. */
  readonly notify: boolean;
  readonly metric: readonly { readonly name: AlertMetricName; readonly value: number | string }[];
  readonly returned: boolean;
  readonly openedPeriodKey: string;
  readonly appPath: string;
  /** Where a slow-response episode's opening time was measured from, as the health run says it. */
  readonly egressLocation?: string;
  /**
   * Set when the episode closed without a passing re-check: its page left the key-page set, or
   * retention removed every finding it could be judged against. Not fixed.
   */
  readonly retired?: true;
}

/** At most this many alerts per account per UTC day are sent; the rest wait for the digest. */
export const DAILY_ALERT_CAP = 10;
export const ALERT_NOTIFY_MARKER_KIND = 'alert-notify';

type Tx = Prisma.TransactionClient;

export function isAlertKind(kind: HealthFindingKind): kind is AlertKind {
  return ALERTING_KINDS.has(kind);
}

export function alertDedupKey(
  siteId: string,
  fingerprint: string,
  openedPeriodKey: string,
): string {
  return `health:${siteId}:${fingerprint}:${openedPeriodKey}`;
}

/** The metrics an alert of this finding carries. */
export function alertMetrics(detail: HealthFindingDetail): AlertPayload['metric'] {
  switch (detail.kind) {
    case 'site-unavailable':
    case 'checker-blocked':
      return detail.httpStatus === null ? [] : [{ name: 'httpStatus', value: detail.httpStatus }];
    case 'robots-blocks-ai':
      return [{ name: 'agents', value: detail.agents.join(', ') }];
    case 'certificate-expiring':
      return [{ name: 'daysLeft', value: detail.daysLeft }];
    case 'ttfb-regressed':
      return [
        { name: 'ttfbMs', value: detail.ttfbMs },
        { name: 'medianMs', value: detail.medianMs },
      ];
    default:
      return [];
  }
}

const storedPayloadSchema = z.object({
  fingerprint: z.string().optional(),
  healthRunId: z.string().optional(),
  notify: z.boolean().optional(),
  retired: z.boolean().optional(),
});

function storedPayload(json: string): z.infer<typeof storedPayloadSchema> {
  try {
    const parsed = storedPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Claims the first free marker `alert-notify:<accountId>:<utcDay>:<n>`, n = 1…10, inside `tx`.
 * Atomic across processes: the marker's unique key decides, and a concurrent transaction that
 * holds a marker makes this one wait for its outcome. Markers follow the marker pattern
 * (`status = 'done'`, `finishedAt = null`), so no worker claims them and retention keeps them.
 */
export async function claimDailyAlertSlot(tx: Tx, accountId: string, now: Date): Promise<boolean> {
  const prefix = `${ALERT_NOTIFY_MARKER_KIND}:${accountId}:${utcDay(now)}:`;
  for (let slot = 1; slot <= DAILY_ALERT_CAP; slot += 1) {
    const claimed = await tx.monitoringJob.createMany({
      data: [
        {
          kind: ALERT_NOTIFY_MARKER_KIND,
          dedupKey: `${prefix}${String(slot)}`,
          accountId,
          status: 'done',
          statusReason: 'marker',
          notBefore: now,
        },
      ],
      skipDuplicates: true,
    });
    if (claimed.count === 1) return true;
  }
  return false;
}

async function alertsOfSite(
  tx: Tx,
  siteId: string,
  kind: AlertKind,
  resolved: boolean,
): Promise<Alert[]> {
  return tx.alert.findMany({
    where: { monitoredSiteId: siteId, kind, resolvedAt: resolved ? { not: null } : null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

export interface OpenOrKeepInput {
  readonly accountId: string;
  readonly siteId: string;
  readonly kind: AlertKind;
  readonly severity: HealthSeverity;
  readonly fingerprint: string;
  readonly healthRunId: string;
  readonly payload: Omit<AlertPayload, 'notify' | 'returned' | 'fingerprint' | 'healthRunId'>;
  readonly now: Date;
}

/**
 * Keeps the open episode of this fingerprint, or opens a new one. A new episode is "returned"
 * when an earlier alert of the site with the same fingerprint was resolved (a retired one was
 * never fixed, so it does not count), and is sent only if it wins a daily-cap marker.
 */
export async function openOrKeepAlert(
  tx: Tx,
  input: OpenOrKeepInput,
): Promise<{ readonly alertId: string; readonly isNew: boolean; readonly notify: boolean }> {
  const open = (await alertsOfSite(tx, input.siteId, input.kind, false)).find(
    (alert) => storedPayload(alert.payloadJson).fingerprint === input.fingerprint,
  );
  if (open !== undefined) {
    return {
      alertId: open.id,
      isNew: false,
      notify: storedPayload(open.payloadJson).notify === true,
    };
  }
  const returned = (await alertsOfSite(tx, input.siteId, input.kind, true)).some((alert) => {
    const stored = storedPayload(alert.payloadJson);
    return stored.fingerprint === input.fingerprint && stored.retired !== true;
  });
  const notify = await claimDailyAlertSlot(tx, input.accountId, input.now);
  const egressLocation = await measuredFrom(tx, input.kind, input.healthRunId);
  const payload: AlertPayload = {
    domain: input.payload.domain,
    fingerprint: input.fingerprint,
    healthRunId: input.healthRunId,
    notify,
    metric: input.payload.metric,
    returned,
    openedPeriodKey: input.payload.openedPeriodKey,
    appPath: input.payload.appPath,
    ...(egressLocation === undefined ? {} : { egressLocation }),
  };
  const created = await tx.alert.create({
    data: {
      accountId: input.accountId,
      monitoredSiteId: input.siteId,
      kind: input.kind,
      dedupKey: alertDedupKey(input.siteId, input.fingerprint, input.payload.openedPeriodKey),
      severity: input.severity,
      payloadJson: JSON.stringify(payload),
      createdAt: input.now,
    },
    select: { id: true },
  });
  return { alertId: created.id, isNew: true, notify };
}

/** Where the run measured response times from; only a slow-response alert names it. */
async function measuredFrom(
  tx: Tx,
  kind: AlertKind,
  healthRunId: string,
): Promise<string | undefined> {
  if (kind !== 'ttfb-regressed') return undefined;
  const run = await tx.healthRun.findUnique({
    where: { id: healthRunId },
    select: { summaryJson: true },
  });
  return run === null ? undefined : readHealthSummary(run.summaryJson)?.egressLocation;
}

/** The detail each open alert opened with: its opening run's finding, else the latest one. */
async function openingDetails(
  tx: Tx,
  siteId: string,
  alerts: readonly { readonly fingerprint: string; readonly healthRunId: string | null }[],
): Promise<Map<string, HealthFindingDetail>> {
  const findings = await tx.healthFinding.findMany({
    where: { monitoredSiteId: siteId, fingerprint: { in: alerts.map((a) => a.fingerprint) } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { fingerprint: true, healthRunId: true, detailJson: true },
  });
  const details = new Map<string, HealthFindingDetail>();
  for (const alert of alerts) {
    const mine = findings.filter((finding) => finding.fingerprint === alert.fingerprint);
    const opening = mine.find((finding) => finding.healthRunId === alert.healthRunId) ?? mine[0];
    const detail = opening === undefined ? null : readFindingDetail(opening.detailJson);
    if (detail !== null) details.set(alert.fingerprint, detail);
  }
  return details;
}

/**
 * Resolves the site's open alerts whose subject this finished run re-checked and no longer
 * found (P2), and retires the page ones whose page left the key-page set (`recheck-or-retire`;
 * the open-findings read keeps those open for the action list). An unreachable run resolves
 * nothing but unavailability. Returns how many alerts it closed.
 */
export async function resolveAbsentAlerts(
  tx: Tx,
  siteId: string,
  run: {
    readonly id: string;
    readonly status: HealthRunStatus;
    readonly summary: HealthSummary | null;
    readonly finishedAt: Date;
  },
  presentFingerprints: ReadonlySet<string>,
): Promise<number> {
  const open = await tx.alert.findMany({
    where: { monitoredSiteId: siteId, resolvedAt: null, kind: { in: [...ALERTING_KINDS] } },
  });
  const absent = open.flatMap((alert) => {
    const stored = storedPayload(alert.payloadJson);
    if (stored.fingerprint === undefined || presentFingerprints.has(stored.fingerprint)) return [];
    return [
      { alert, stored, fingerprint: stored.fingerprint, healthRunId: stored.healthRunId ?? null },
    ];
  });
  if (absent.length === 0) return 0;
  const details = await openingDetails(tx, siteId, absent);
  let closed = 0;
  for (const { alert, fingerprint } of absent) {
    const opening = details.get(fingerprint);
    const closure =
      opening === undefined
        ? closureWithoutFindings(run.status)
        : episodeClosure(opening, run, false, 'recheck-or-retire');
    if (closure === null) continue;
    await closeAlert(tx, alert, closure, run.finishedAt);
    closed += 1;
  }
  return closed;
}

/**
 * No finding of the episode is left (retention took them), so there is nothing to judge a
 * re-check against. A run that read the site closes it as retired: it is not left open for ever,
 * but it was never shown fixed, so it is neither "resolved" nor "returned" when it comes back.
 */
function closureWithoutFindings(status: HealthRunStatus): EpisodeClosure | null {
  return status === 'completed' || status === 'partial' ? 'retired' : null;
}

async function closeAlert(tx: Tx, alert: Alert, closure: EpisodeClosure, at: Date): Promise<void> {
  if (closure === 'resolved') {
    await tx.alert.update({ where: { id: alert.id }, data: { resolvedAt: at } });
    return;
  }
  let payload: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(alert.payloadJson);
    if (parsed !== null && typeof parsed === 'object') payload = parsed as Record<string, unknown>;
  } catch {
    payload = {};
  }
  await tx.alert.update({
    where: { id: alert.id },
    data: { resolvedAt: at, payloadJson: JSON.stringify({ ...payload, retired: true }) },
  });
}
