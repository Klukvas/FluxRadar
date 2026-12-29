// Monitored sites: which of the account's site profiles are watched, and the
// limits that decide how many.

import { z } from 'zod';

import { SUBSCRIPTION_TIERS } from './subscription.js';

export const MONITORED_SITE_STATUSES = ['active', 'paused', 'removed'] as const;
export type MonitoredSiteStatus = (typeof MONITORED_SITE_STATUSES)[number];

export const MONITORED_SITE_PAUSED_REASONS = [
  'user',
  'downgrade',
  'unpaid',
  'ended',
  'refunded',
] as const;
export type MonitoredSitePausedReason = (typeof MONITORED_SITE_PAUSED_REASONS)[number];

/**
 * The language questions are asked in. Russian is an option the customer picks,
 * never a default; Polish is offered only for a `.pl` domain (enforced by the API).
 */
export const MONITORING_MARKET_LANGUAGES = ['uk', 'en', 'ru', 'pl'] as const;
export type MonitoringMarketLanguage = (typeof MONITORING_MARKET_LANGUAGES)[number];

/**
 * The error code of a question generation or draft refused while the scheduler's emergency stop
 * (MONITORING_SCHEDULER_ENABLED=false) is on: nothing was claimed, reserved or sent.
 */
export const MONITORING_GENERATION_HELD_CODE = 'MONITORING_GENERATION_HELD';

export const MONITORING_ACCESS_STATES = ['active', 'grace', 'none'] as const;
export type MonitoringAccessState = (typeof MONITORING_ACCESS_STATES)[number];

export const MONITORING_ACCESS_DENIAL_REASONS = [
  'no-subscription',
  'not-started',
  'period-ended',
  'unpaid',
  'canceled',
  'paused',
] as const;
export type MonitoringAccessDenialReason = (typeof MONITORING_ACCESS_DENIAL_REASONS)[number];

export const activateMonitoredSiteInputSchema = z.object({
  siteProfileId: z.string().min(1),
  marketLanguage: z.enum(MONITORING_MARKET_LANGUAGES).optional(),
});
export type ActivateMonitoredSiteInput = z.infer<typeof activateMonitoredSiteInputSchema>;

export const monitoredSiteViewSchema = z.object({
  id: z.string(),
  siteProfileId: z.string(),
  name: z.string(),
  domain: z.string(),
  status: z.enum(MONITORED_SITE_STATUSES),
  pausedReason: z.enum(MONITORED_SITE_PAUSED_REASONS).nullable(),
  marketLanguage: z.enum(MONITORING_MARKET_LANGUAGES),
  activatedAt: z.string(),
  pausedAt: z.string().nullable(),
});
export type MonitoredSiteView = z.infer<typeof monitoredSiteViewSchema>;

export const monitoringLimitsViewSchema = z.object({
  tier: z.enum(SUBSCRIPTION_TIERS),
  siteLimit: z.number().int(),
  activeSites: z.number().int(),
  /** Activations used in the current billing period / service month, and what is allowed. */
  activationsUsed: z.number().int(),
  activationsAllowed: z.number().int(),
  questionLimit: z.number().int(),
  competitorLimit: z.number().int(),
});
export type MonitoringLimitsView = z.infer<typeof monitoringLimitsViewSchema>;

export const monitoringSitesResponseSchema = z.object({
  access: z.object({
    state: z.enum(MONITORING_ACCESS_STATES),
    reason: z.enum(MONITORING_ACCESS_DENIAL_REASONS).nullable(),
    accessEndsAt: z.string().nullable(),
  }),
  limits: monitoringLimitsViewSchema.nullable(),
  sites: z.array(monitoredSiteViewSchema),
});
export type MonitoringSitesResponse = z.infer<typeof monitoringSitesResponseSchema>;
