// What a snapshot looks like to the account that asked for it: aggregates only. No
// answer text, no citation address, nothing about the request's address or consent.

import {
  SNAPSHOT_ENGINES,
  type SnapshotEngine,
  type SnapshotStatus,
  type SnapshotView,
} from '@fluxradar/contracts';

import {
  DEAD_JOB_STATUSES,
  answeredCount,
  isOpenSnapshot,
  readEnvelope,
  readResults,
  type SnapshotAnswer,
  type SnapshotResults,
} from './snapshot-record.ts';

const NAMED_INSTEAD_LIMIT = 5;
const CITED_DOMAIN_LIMIT = 10;
const NAME_MAX_LENGTH = 80;

export interface SnapshotViewSource {
  readonly row: {
    readonly id: string;
    readonly domain: string;
    readonly status: string;
    readonly questionsJson: string | null;
    readonly resultsJson: string | null;
    readonly createdAt: Date;
    readonly expiresAt: Date;
  };
  /** False while the emergency stop holds queued work. */
  readonly schedulerOn: boolean;
  /** The status of the snapshot's queue job, when the job still exists. */
  readonly jobStatus: string | null;
}

/** A name from a model's reading of a page: no control or bidi characters, at most 80. */
export function cleanBusinessName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, NAME_MAX_LENGTH)
    .replace(/[\uD800-\uDBFF]$/u, '')
    .trimEnd();
}

interface Counted {
  readonly label: string;
  readonly answers: number;
}

/** How many answers hold each value; an answer counts once per key. */
function countByAnswer(lists: readonly (readonly string[])[], limit: number): Counted[] {
  const counted = new Map<string, Counted>();
  for (const list of lists) {
    const unique = new Map(list.map((label) => [label.toLowerCase(), label]));
    for (const [key, label] of unique) {
      const known = counted.get(key);
      counted.set(key, { label: known?.label ?? label, answers: (known?.answers ?? 0) + 1 });
    }
  }
  return [...counted.values()]
    .sort((left, right) => right.answers - left.answers || left.label.localeCompare(right.label))
    .slice(0, limit);
}

function statusOf(source: SnapshotViewSource, results: SnapshotResults): SnapshotStatus {
  const { row, jobStatus } = source;
  // A job that died without finishing its snapshot must not read as running for ever.
  if (isOpenSnapshot(row.status) && jobStatus !== null && DEAD_JOB_STATUSES.has(jobStatus)) {
    return answeredCount(results) === 0 ? 'failed' : 'partial';
  }
  return row.status as SnapshotStatus;
}

function answerOf(
  results: SnapshotResults,
  index: number,
  engine: SnapshotEngine,
): SnapshotAnswer | undefined {
  return results.questions
    .find((question) => question.index === index)
    ?.answers.find((answer) => answer.engine === engine);
}

function summaryOf(results: SnapshotResults, brandName: string): SnapshotView['summary'] {
  const answers = results.questions.flatMap((question) => question.answers);
  const brand = cleanBusinessName(brandName).toLowerCase();
  const names = answers.map((answer) =>
    answer.businesses
      .map(cleanBusinessName)
      .filter((name) => name !== '' && name.toLowerCase() !== brand),
  );
  return {
    perEngine: SNAPSHOT_ENGINES.map((engine) => {
      const answered = answers.filter(
        (answer) => answer.engine === engine && answer.outcome !== 'no-answer',
      );
      return {
        engine,
        answered: answered.length,
        mentioned: answered.filter((answer) => answer.outcome === 'mentioned').length,
      };
    }),
    namedInstead: countByAnswer(names, NAMED_INSTEAD_LIMIT).map(({ label, answers: count }) => ({
      name: label,
      answers: count,
    })),
    citedDomains: countByAnswer(
      answers.map((answer) => answer.domains),
      CITED_DOMAIN_LIMIT,
    ).map(({ label, answers: count }) => ({ domain: label, answers: count })),
  };
}

export function buildSnapshotView(source: SnapshotViewSource): SnapshotView {
  const { row, schedulerOn } = source;
  const envelope = readEnvelope(row.questionsJson);
  const results = readResults(row.resultsJson);
  const status = statusOf(source, results);
  const isOpen = isOpenSnapshot(status);
  return {
    id: row.id,
    domain: row.domain,
    brandName: envelope.subject.name,
    status,
    statusReason: isOpen && !schedulerOn ? 'paused' : results.statusReason,
    createdAt: row.createdAt.toISOString(),
    finishedAt: results.finishedAt,
    expiresAt: row.expiresAt.toISOString(),
    marketLanguage: envelope.marketLanguage,
    engines: SNAPSHOT_ENGINES.map((engine) => ({
      engine,
      modelId:
        results.questions
          .flatMap((question) => question.answers)
          .find((answer) => answer.engine === engine && answer.modelId !== null)?.modelId ?? null,
      webSearch: true,
    })),
    questions: envelope.questions.map((text, index) => ({
      text,
      results: SNAPSHOT_ENGINES.map((engine) => {
        const answer = answerOf(results, index, engine);
        return {
          engine,
          outcome: answer?.outcome ?? (isOpen ? 'pending' : 'no-answer'),
          position: answer?.position ?? null,
        };
      }),
    })),
    summary: summaryOf(results, envelope.subject.name),
  };
}
