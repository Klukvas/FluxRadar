// What a snapshot row stores in its two JSON columns (no schema change).
//
// `questionsJson` is what was captured when the snapshot was asked for, plus the
// generated questions. `resultsJson` holds aggregates only: outcomes, names and
// domains. No answer text and no citation address is ever written.

import {
  MONITORING_MARKET_LANGUAGES,
  SNAPSHOT_ENGINES,
  type SnapshotStatus,
} from '@fluxradar/contracts';
import { z } from 'zod';

const optionalText = z.string().nullable();

const envelopeSchema = z.object({
  version: z.literal(1),
  subject: z.object({ name: z.string(), domain: z.string(), competitors: z.array(z.string()) }),
  facts: z.object({
    industry: optionalText,
    region: optionalText,
    offerings: optionalText,
    targetAudience: optionalText,
    businessDescription: optionalText,
  }),
  marketLanguage: z.enum(MONITORING_MARKET_LANGUAGES),
  consent: z.object({ providers: z.array(z.string()), noticeVersion: z.string() }),
  questions: z.array(z.string()),
});
export type SnapshotEnvelope = z.infer<typeof envelopeSchema>;

const answerSchema = z.object({
  engine: z.enum(SNAPSHOT_ENGINES),
  modelId: z.string().nullable(),
  outcome: z.enum(['mentioned', 'not-mentioned', 'no-answer']),
  position: z.number().int().positive().nullable(),
  businesses: z.array(z.string()),
  domains: z.array(z.string()),
});
export type SnapshotAnswer = z.infer<typeof answerSchema>;

const resultsSchema = z.object({
  version: z.literal(1),
  statusReason: z.enum(['budget', 'providers', 'generation', 'paused']).nullable(),
  finishedAt: z.string().nullable(),
  /** The question being asked; still set on a resume means its cost was never recorded. */
  inFlight: z.number().int().nullable(),
  /** A call may have been billed without its cost reaching this row. */
  unsettled: z.boolean(),
  budgetStopped: z.boolean(),
  questions: z.array(
    z.object({
      index: z.number().int(),
      answerCostMicroUsd: z.number().int(),
      answers: z.array(answerSchema),
    }),
  ),
});
export type SnapshotResults = z.infer<typeof resultsSchema>;
export type SnapshotStopReason = NonNullable<SnapshotResults['statusReason']>;

export const EMPTY_RESULTS: SnapshotResults = {
  version: 1,
  statusReason: null,
  finishedAt: null,
  inFlight: null,
  unsettled: false,
  budgetStopped: false,
  questions: [],
};

export const OPEN_SNAPSHOT_STATUSES: readonly SnapshotStatus[] = ['queued', 'running'];

/** A job in one of these no longer runs, so it cannot end its snapshot. */
export const DEAD_JOB_STATUSES: ReadonlySet<string> = new Set(['failed', 'skipped']);

export function isOpenSnapshot(status: string): boolean {
  return (OPEN_SNAPSHOT_STATUSES as readonly string[]).includes(status);
}

export function readEnvelope(json: string | null): SnapshotEnvelope {
  return envelopeSchema.parse(JSON.parse(json ?? 'null'));
}

export function readResults(json: string | null): SnapshotResults {
  return json === null ? EMPTY_RESULTS : resultsSchema.parse(JSON.parse(json));
}

export function answeredCount(results: SnapshotResults): number {
  return results.questions
    .flatMap((question) => question.answers)
    .filter((answer) => answer.outcome !== 'no-answer').length;
}

/** What the answers and extractions cost so far; generation is not part of it (D-C102). */
export function answerCostMicroUsd(results: SnapshotResults): number {
  return results.questions.reduce((total, question) => total + question.answerCostMicroUsd, 0);
}
