// The paid calls of a free snapshot: one question generation, then each question
// asked of the two engines with one extraction per answer. Every call draws on the
// snapshot budget, and only aggregates come out: an answer's text ends here.

import {
  AiQuotaTracker,
  MONITORING_CONSENT_POLICY,
  SpendLimitReachedError,
  monitoringAiConsent,
  runAiRequest,
  withSpendGuard,
  type AiConsent,
  type AiProvider,
  type SpendLedger,
} from '@fluxradar/ai';
import {
  SNAPSHOT_ENGINES,
  SNAPSHOT_QUESTION_COUNT,
  type SnapshotEngine,
} from '@fluxradar/contracts';

import type { MonitoringSpendScope } from '../costs/budget.ts';
import { createSpendEstimator } from '../costs/request-bound.ts';
import { buildGenerationRequest, parseGeneratedQuestions } from '../questions/generate.ts';
import { answerHash } from '../runs/answer-json.ts';
import { parseAnswer } from '../runs/answer-parse.ts';
import {
  CancelledAfterReservationError,
  type EngineAnswer,
  type EngineAskInput,
  type ExtractionResult,
  type VisibilityEngines,
} from '../runs/engines.ts';
import { SNAPSHOT_GENERATION_COUNT } from './snapshot-bound.ts';
import type { SnapshotAnswer, SnapshotEnvelope } from './snapshot-record.ts';

const SCOPE: MonitoringSpendScope = { kind: 'snapshot' };
const BUSINESSES_PER_ANSWER = 10;

export interface SnapshotCall {
  readonly snapshotId: string;
  readonly accountId: string;
  readonly envelope: SnapshotEnvelope;
  readonly signal: AbortSignal;
}

const requestId = (snapshotId: string): string => `snapshot:${snapshotId}`;

function consentOf(call: SnapshotCall): AiConsent | null {
  return monitoringAiConsent(requestId(call.snapshotId), call.envelope.consent);
}

export interface SnapshotGeneration {
  readonly questions: readonly string[];
  readonly costMicroUsd: number;
  readonly budgetStopped: boolean;
}

/** One generation call; no questions means it failed or there was no money for it. */
export async function generateSnapshotQuestions(
  call: SnapshotCall,
  provider: AiProvider,
  ledger: SpendLedger,
): Promise<SnapshotGeneration> {
  let costMicroUsd = 0;
  let limitReached = false;
  const guarded = withSpendGuard({
    inner: provider,
    ledger,
    estimator: createSpendEstimator(),
    scope: SCOPE,
    onEvent: (event) => {
      if (event.type === 'settled') costMicroUsd = event.actualMicroUsd;
    },
  });
  // The request runner turns a spend limit into a plain "unavailable", so it is noted here.
  const watched: AiProvider = {
    config: guarded.config,
    send: async (request, promptText, signal) => {
      try {
        return await guarded.send(request, promptText, signal);
      } catch (error) {
        limitReached = error instanceof SpendLimitReachedError;
        throw error;
      }
    },
  };
  const { marketLanguage, facts } = call.envelope;
  const { outcome } = await runAiRequest(
    buildGenerationRequest(
      { ...facts, language: marketLanguage },
      SNAPSHOT_GENERATION_COUNT,
      requestId(call.snapshotId),
    ),
    {
      provider: watched,
      quota: AiQuotaTracker.withLimit(1),
      consent: consentOf(call),
      consentPolicy: MONITORING_CONSENT_POLICY,
      signal: call.signal,
    },
  );
  const questions =
    outcome.kind === 'response' && outcome.response.finishReason !== 'safety'
      ? parseGeneratedQuestions(outcome.response.rawText, marketLanguage, SNAPSHOT_QUESTION_COUNT)
      : [];
  return { questions, costMicroUsd, budgetStopped: limitReached };
}

/** Whether anything may have been billed for a question whose result was not stored. */
export interface SpendWatch {
  possiblyBilled: boolean;
}

interface EngineResult {
  readonly answer: SnapshotAnswer;
  readonly costMicroUsd: number;
  readonly budgetStopped: boolean;
}

function noAnswer(engine: SnapshotEngine, modelId: string | null): SnapshotAnswer {
  return { engine, modelId, outcome: 'no-answer', position: null, businesses: [], domains: [] };
}

interface Asked {
  readonly answer: EngineAnswer | null;
  readonly costMicroUsd: number;
  readonly budgetStopped: boolean;
}

/** One ask, and one retry only after a failure that provably billed nothing (D-C52). */
async function askOnce(
  engines: VisibilityEngines,
  engine: SnapshotEngine,
  input: EngineAskInput,
): Promise<Asked> {
  try {
    const first = await engines.ask(engine, input);
    const isRetryable =
      first.status === 'failed' &&
      first.failureClass === 'pre-billing' &&
      first.rejectedByProvider !== true;
    const answer = isRetryable ? await engines.ask(engine, { ...input, attempt: 2 }) : first;
    return {
      answer,
      costMicroUsd:
        answer === first ? first.costMicroUsd : first.costMicroUsd + answer.costMicroUsd,
      budgetStopped: false,
    };
  } catch (error) {
    if (!(error instanceof SpendLimitReachedError)) throw error;
    return { answer: null, costMicroUsd: 0, budgetStopped: true };
  }
}

/** Null when there was no money for it: the answer still counts, without the names. */
async function extractOnce(
  engines: VisibilityEngines,
  call: SnapshotCall,
  text: string,
): Promise<ExtractionResult | null> {
  const consent = consentOf(call);
  try {
    return await engines.extract({
      accountId: call.accountId,
      runId: requestId(call.snapshotId),
      answerHash: answerHash(text),
      text,
      signal: call.signal,
      scope: SCOPE,
      cache: false,
      ...(consent === null ? {} : { consent }),
    });
  } catch (error) {
    if (!(error instanceof SpendLimitReachedError)) throw error;
    return null;
  }
}

function askInput(
  call: SnapshotCall,
  index: number,
  engine: SnapshotEngine,
  consent: AiConsent,
): EngineAskInput {
  const { envelope, snapshotId } = call;
  return {
    runId: requestId(snapshotId),
    cadence: 'weekly',
    periodKey: 'snapshot',
    questionId: `${requestId(snapshotId)}:${index}`,
    text: envelope.questions[index] ?? '',
    language: envelope.marketLanguage,
    attempt: 1,
    sequence: index * SNAPSHOT_ENGINES.length + SNAPSHOT_ENGINES.indexOf(engine) + 1,
    consent,
    signal: call.signal,
    scope: SCOPE,
    cache: false,
    subject: { name: envelope.subject.name, domain: envelope.subject.domain },
  };
}

async function askEngine(
  engines: VisibilityEngines,
  call: SnapshotCall,
  index: number,
  engine: SnapshotEngine,
  watch: SpendWatch,
): Promise<EngineResult> {
  const consent = consentOf(call);
  if (consent === null) {
    return { answer: noAnswer(engine, null), costMicroUsd: 0, budgetStopped: false };
  }
  let asked: Asked;
  try {
    asked = await askOnce(engines, engine, askInput(call, index, engine, consent));
  } catch (error) {
    if (error instanceof CancelledAfterReservationError) watch.possiblyBilled = true;
    throw error;
  }
  if (asked.costMicroUsd > 0) watch.possiblyBilled = true;
  const { answer, costMicroUsd, budgetStopped } = asked;
  if (answer === null || answer.status !== 'ok' || answer.text === null) {
    return { answer: noAnswer(engine, answer?.modelId ?? null), costMicroUsd, budgetStopped };
  }
  const extracted = await extractOnce(engines, call, answer.text);
  const { subject, questions } = call.envelope;
  const parsed = parseAnswer({
    text: answer.text,
    citations: answer.citations,
    brand: { name: subject.name, aliases: [], domain: subject.domain },
    trackedCompetitors: subject.competitors,
    question: questions[index] ?? '',
    ...(extracted === null ? {} : { extracted }),
  });
  return {
    answer: {
      engine,
      modelId: answer.modelId,
      outcome: parsed.brandMentioned ? 'mentioned' : 'not-mentioned',
      position: parsed.position,
      businesses: parsed.competitors.slice(0, BUSINESSES_PER_ANSWER).map((entry) => entry.name),
      domains: [...parsed.sourceDomains],
    },
    costMicroUsd: costMicroUsd + (extracted?.costMicroUsd ?? 0),
    budgetStopped: budgetStopped || extracted === null,
  };
}

export interface SnapshotQuestionResult {
  readonly answers: SnapshotAnswer[];
  readonly costMicroUsd: number;
  readonly budgetStopped: boolean;
}

/** Both engines in parallel; a fault of one is raised only after the other finished. */
export async function askSnapshotQuestion(
  engines: VisibilityEngines,
  call: SnapshotCall,
  index: number,
  watch: SpendWatch,
): Promise<SnapshotQuestionResult> {
  const settled = await Promise.allSettled(
    SNAPSHOT_ENGINES.map((engine) => askEngine(engines, call, index, engine, watch)),
  );
  const results = settled.map((outcome) => {
    if (outcome.status === 'rejected') throw outcome.reason;
    return outcome.value;
  });
  return {
    answers: results.map((result) => result.answer),
    costMicroUsd: results.reduce((total, result) => total + result.costMicroUsd, 0),
    budgetStopped: results.some((result) => result.budgetStopped),
  };
}
