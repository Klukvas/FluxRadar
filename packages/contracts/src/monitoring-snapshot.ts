// The free visibility snapshot: the request the web sends and the views the API
// answers with (POST/GET /monitoring/snapshot). A view carries aggregates only:
// no answer text, no citation address, nothing about who asked. The sample under
// apps/api/src/monitoring/snapshot/fixtures is parsed with these schemas.

import { z } from 'zod';

import { MONITORING_MARKET_LANGUAGES } from './monitoring-sites.js';

export const SNAPSHOT_ENGINES = ['chatgpt', 'perplexity'] as const;
export type SnapshotEngine = (typeof SNAPSHOT_ENGINES)[number];

export const SNAPSHOT_STATUSES = ['queued', 'running', 'completed', 'partial', 'failed'] as const;
export type SnapshotStatus = (typeof SNAPSHOT_STATUSES)[number];

export const SNAPSHOT_QUESTION_COUNT = 10;

export const snapshotRequestSchema = z
  .object({
    siteProfileId: z.string().min(1).max(64),
    /** 'pl' only for a `.pl` domain; the API refuses it otherwise. */
    marketLanguage: z.enum(MONITORING_MARKET_LANGUAGES).optional(),
    consent: z
      .object({
        /** Both providers, in any order. */
        providers: z
          .array(z.enum(['openai', 'perplexity']))
          .length(2)
          .refine((providers) => new Set(providers).size === providers.length),
        /** Must be the current monitoring processing notice version; the API checks it. */
        noticeVersion: z.string().min(1).max(64),
      })
      .strict(),
  })
  .strict();
export type SnapshotRequest = z.infer<typeof snapshotRequestSchema>;

export const snapshotViewSchema = z.object({
  id: z.string(),
  domain: z.string(),
  brandName: z.string(),
  status: z.enum(SNAPSHOT_STATUSES),
  /**
   * Why it ended short of complete. `paused` is also what an unfinished snapshot reads
   * as while the emergency stop holds it.
   */
  statusReason: z.enum(['budget', 'providers', 'generation', 'paused']).nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  expiresAt: z.string(),
  marketLanguage: z.enum(MONITORING_MARKET_LANGUAGES),
  engines: z.array(
    z.object({
      engine: z.enum(SNAPSHOT_ENGINES),
      modelId: z.string().nullable(),
      webSearch: z.literal(true),
    }),
  ),
  questions: z
    .array(
      z.object({
        text: z.string(),
        results: z.array(
          z.object({
            engine: z.enum(SNAPSHOT_ENGINES),
            outcome: z.enum(['mentioned', 'not-mentioned', 'no-answer', 'pending']),
            position: z.number().int().positive().nullable(),
          }),
        ),
      }),
    )
    .max(SNAPSHOT_QUESTION_COUNT),
  summary: z.object({
    perEngine: z.array(
      z.object({
        engine: z.enum(SNAPSHOT_ENGINES),
        answered: z.number().int(),
        mentioned: z.number().int(),
      }),
    ),
    namedInstead: z.array(z.object({ name: z.string().max(80), answers: z.number().int() })).max(5),
    citedDomains: z.array(z.object({ domain: z.string(), answers: z.number().int() })).max(10),
  }),
});
export type SnapshotView = z.infer<typeof snapshotViewSchema>;

/** GET /monitoring/snapshot */
export const snapshotStateSchema = z.object({
  emailVerified: z.boolean(),
  accountClaimed: z.boolean(),
  /** The account's own snapshot, while it is kept. */
  snapshot: snapshotViewSchema.nullable(),
});
export type SnapshotState = z.infer<typeof snapshotStateSchema>;

/** `data` of the 409 SNAPSHOT_DOMAIN_USED answer to POST /monitoring/snapshot. */
export const snapshotDomainUsedSchema = z.object({ claimedAt: z.string() });
export type SnapshotDomainUsed = z.infer<typeof snapshotDomainUsedSchema>;

/** POST /monitoring/snapshot, 202 only */
export const snapshotPostResponseSchema = z.object({ snapshot: snapshotViewSchema });
export type SnapshotPostResponse = z.infer<typeof snapshotPostResponseSchema>;
