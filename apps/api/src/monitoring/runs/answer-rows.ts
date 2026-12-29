// The rows a visibility run writes for one call: what an answer, a failure, a refusal
// or a skipped question looks like in `VisibilityAnswer`. Pure: the handler decides
// when, this decides what.

import type { MonitoringEngine } from '@fluxradar/contracts';

import { answerHash } from './answer-json.ts';
import { parseAnswer } from './answer-parse.ts';
import { ENGINE_PROVIDER } from './engine-requests.ts';
import type { EngineAnswer, ExtractionResult } from './engines.ts';
import { FIRST_ATTEMPT, type NewAnswer } from './run-store.ts';

/** What a row needs to know about the call it records. */
export interface RowSubject {
  readonly runId: string;
  readonly accountId: string;
  readonly questionId: string;
  readonly questionText: string;
  readonly engine: MonitoringEngine;
  readonly attempt: number;
  readonly brand: { readonly name: string; readonly domain: string };
  readonly trackedCompetitors: readonly string[];
  readonly askedAt: Date;
}

function baseRow(subject: RowSubject, answer: EngineAnswer) {
  return {
    runId: subject.runId,
    accountId: subject.accountId,
    questionId: subject.questionId,
    engine: subject.engine,
    provider: answer.provider,
    modelId: answer.modelId,
    attempt: subject.attempt,
    webSearch: answer.webSearch,
    inputTokens: answer.inputTokens,
    outputTokens: answer.outputTokens,
    reasoningTokens: answer.reasoningTokens,
    searchUnits: answer.searchUnits,
    askedAt: subject.askedAt,
  };
}

/** An answer that was read: its brand, position, competitors and sources, with the extraction's cost. */
export function okAnswerRow(
  subject: RowSubject,
  answer: EngineAnswer,
  text: string,
  extraction: ExtractionResult,
): NewAnswer {
  const parsed = parseAnswer({
    text,
    citations: answer.citations,
    brand: { name: subject.brand.name, aliases: [], domain: subject.brand.domain },
    trackedCompetitors: subject.trackedCompetitors,
    extracted: extraction,
    question: subject.questionText,
  });
  return {
    ...baseRow(subject, answer),
    status: 'ok',
    rawText: text,
    answerHash: answerHash(text),
    citationsJson: JSON.stringify(parsed.citations),
    citationCount: parsed.citations.length,
    brandMentioned: parsed.brandMentioned,
    position: parsed.position,
    positionKind: parsed.positionKind,
    competitorsJson: JSON.stringify(parsed.competitors),
    competitorCount: parsed.competitors.length,
    sourceDomainsJson: JSON.stringify(parsed.sourceDomains),
    costMicroUsd: answer.costMicroUsd + extraction.costMicroUsd,
  };
}

/** A failed or refused call: what was spent and nothing read from it. */
export function bareAnswerRow(subject: RowSubject, answer: EngineAnswer): NewAnswer {
  const refused = answer.status === 'refused';
  return {
    ...baseRow(subject, answer),
    status: refused ? 'refused' : 'failed',
    rawText: refused ? answer.text : null,
    answerHash: answerHash(refused ? (answer.text ?? '') : ''),
    citationsJson: null,
    citationCount: 0,
    brandMentioned: null,
    position: null,
    positionKind: null,
    competitorsJson: null,
    competitorCount: 0,
    sourceDomainsJson: null,
    costMicroUsd: answer.costMicroUsd,
  };
}

/** A question the run never reached when its budget ran out: cost 0, never read as "not mentioned". */
export function budgetSkippedRow(skipped: {
  readonly runId: string;
  readonly accountId: string;
  readonly questionId: string;
  readonly engine: MonitoringEngine;
  readonly modelId: string;
  readonly askedAt: Date;
}): NewAnswer {
  return {
    ...skipped,
    provider: ENGINE_PROVIDER[skipped.engine],
    attempt: FIRST_ATTEMPT,
    webSearch: false,
    status: 'budget-skipped',
    rawText: null,
    answerHash: answerHash(''),
    citationsJson: null,
    citationCount: 0,
    brandMentioned: null,
    position: null,
    positionKind: null,
    competitorsJson: null,
    competitorCount: 0,
    sourceDomainsJson: null,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    searchUnits: 0,
    costMicroUsd: 0,
  };
}
