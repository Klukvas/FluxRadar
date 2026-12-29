// What a weekly health check can find, and how a finding is written to its row.
// Pinned by the scaffold package: the health check writes these, the alert episodes,
// the action list and the dashboard read them, and none of them imports another's code.
// Additive only: a kind is added by amending the plan, never by a package alone.

import { createHash } from 'node:crypto';

import { z } from 'zod';

export const HEALTH_FINDING_KINDS = [
  'site-unavailable',
  'checker-blocked',
  'robots-blocks-ai',
  'certificate-expiring',
  'certificate-invalid',
  'ttfb-regressed',
  'structured-data-missing',
  'page-rule',
  'llms-txt-missing',
] as const;
export type HealthFindingKind = (typeof HEALTH_FINDING_KINDS)[number];

export const HEALTH_SEVERITIES = ['critical', 'warning', 'info'] as const;
export type HealthSeverity = (typeof HEALTH_SEVERITIES)[number];

/** Severity per kind. A `HealthFinding` row always carries the one of its kind. */
export const HEALTH_KIND_SEVERITY: Readonly<Record<HealthFindingKind, HealthSeverity>> = {
  'site-unavailable': 'critical',
  'robots-blocks-ai': 'critical',
  'certificate-invalid': 'critical',
  'certificate-expiring': 'warning',
  'ttfb-regressed': 'warning',
  'structured-data-missing': 'warning',
  'checker-blocked': 'warning',
  'page-rule': 'warning',
  'llms-txt-missing': 'info',
};

/** Kinds that open an Alert episode (D-C60). The rest feed the action list only. */
export const ALERTING_KINDS: ReadonlySet<HealthFindingKind> = new Set(
  HEALTH_FINDING_KINDS.filter((kind) => kind !== 'page-rule' && kind !== 'llms-txt-missing'),
);

export type HealthFindingDetail =
  | {
      readonly kind: 'site-unavailable';
      /** 5xx, or null for a network failure. */
      readonly httpStatus: number | null;
      readonly reason: 'timeout' | 'dns' | 'connect' | 'tls' | 'http-5xx' | 'blocked-by-guard';
    }
  | {
      readonly kind: 'checker-blocked';
      readonly httpStatus: 403 | 429 | 451 | null;
      readonly reason: 'http-status' | 'bot-challenge';
    }
  | {
      readonly kind: 'robots-blocks-ai';
      readonly agents: readonly string[];
      readonly purposes: readonly ('search' | 'user-fetch')[];
    }
  | { readonly kind: 'certificate-expiring'; readonly validTo: string; readonly daysLeft: number }
  | { readonly kind: 'certificate-invalid'; readonly reason: string } // node error code only
  | {
      readonly kind: 'ttfb-regressed';
      /** The median of the run's 3 samples. */
      readonly ttfbMs: number;
      readonly medianMs: number;
      readonly baselineRuns: number;
      readonly egressLocation: string;
    }
  | {
      readonly kind: 'structured-data-missing';
      readonly url: string;
      readonly previousTypes: readonly string[];
    }
  | { readonly kind: 'page-rule'; readonly ruleId: string; readonly url: string }
  | { readonly kind: 'llms-txt-missing' };

const count = z.number().int().nonnegative();

export const healthFindingDetailSchema: z.ZodType<HealthFindingDetail> = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({
      kind: z.literal('site-unavailable'),
      httpStatus: z.number().int().min(500).max(599).nullable(),
      reason: z.enum(['timeout', 'dns', 'connect', 'tls', 'http-5xx', 'blocked-by-guard']),
    }),
    z.strictObject({
      kind: z.literal('checker-blocked'),
      httpStatus: z.union([z.literal(403), z.literal(429), z.literal(451)]).nullable(),
      reason: z.enum(['http-status', 'bot-challenge']),
    }),
    z.strictObject({
      kind: z.literal('robots-blocks-ai'),
      agents: z.array(z.string().min(1)).min(1),
      purposes: z.array(z.enum(['search', 'user-fetch'])).min(1),
    }),
    z.strictObject({
      kind: z.literal('certificate-expiring'),
      validTo: z.string().min(1),
      daysLeft: z.number().int(),
    }),
    z.strictObject({ kind: z.literal('certificate-invalid'), reason: z.string().min(1) }),
    z.strictObject({
      kind: z.literal('ttfb-regressed'),
      ttfbMs: z.number().nonnegative(),
      medianMs: z.number().nonnegative(),
      baselineRuns: count,
      egressLocation: z.string().min(1),
    }),
    z.strictObject({
      kind: z.literal('structured-data-missing'),
      url: z.string().min(1),
      previousTypes: z.array(z.string().min(1)),
    }),
    z.strictObject({
      kind: z.literal('page-rule'),
      ruleId: z.string().min(1),
      url: z.string().min(1),
    }),
    z.strictObject({ kind: z.literal('llms-txt-missing') }),
  ],
);

/** The detail of a stored finding, or null when the row holds something this code cannot read. */
export function readFindingDetail(json: string): HealthFindingDetail | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = healthFindingDetailSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** What identifies a finding week to week within its kind. */
function stableSubject(detail: HealthFindingDetail): string {
  switch (detail.kind) {
    case 'structured-data-missing':
      return detail.url;
    case 'page-rule':
      return `${detail.ruleId}|${detail.url}`;
    case 'robots-blocks-ai':
      return [...detail.agents].sort().join(',');
    default:
      return '';
  }
}

/** sha256(siteId | kind | stable subject): the page for page kinds, the agent set, or the kind alone. */
export function healthFingerprint(siteId: string, detail: HealthFindingDetail): string {
  return createHash('sha256')
    .update(`${siteId}|${detail.kind}|${stableSubject(detail)}`)
    .digest('hex');
}

/**
 * The pinned English wording of a blocked check (P6). A blocked check is never reported as the
 * site being down: the visitors may well be fine.
 */
export function checkerBlockedWording(httpStatus: number | null): string {
  const status = httpStatus === null ? '' : ` (HTTP ${String(httpStatus)})`;
  return `Our weekly check was blocked${status}. Visitors may be fine, but assistant crawlers may be blocked too.`;
}

/** The pinned English label of a slow-response measurement: one place, once a week. */
export function ttfbMeasurementWording(egressLocation: string): string {
  return `home page response time, measured weekly from ${egressLocation}`;
}
