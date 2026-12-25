import { SpendLimitReachedError } from '@fluxradar/ai';
import type { MonitoringEngine } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import {
  costReportingFetcher,
  readReportedCostUsd,
  runCaptureLoop,
  type CaptureLoopSteps,
} from './capture-control.ts';

const ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'gemini'];

interface Trace {
  readonly asked: string[];
  readonly extracted: string[];
  readonly kept: { answer: string; extraction: string | null }[];
  readonly stops: string[];
}

function stubSteps(overrides: Partial<CaptureLoopSteps<string, string>> = {}): {
  steps: CaptureLoopSteps<string, string>;
  trace: Trace;
} {
  const trace: Trace = { asked: [], extracted: [], kept: [], stops: [] };
  const steps: CaptureLoopSteps<string, string> = {
    async ask(engine, questionIndex) {
      trace.asked.push(`${engine}:${questionIndex}`);
      return `answer-${engine}-${questionIndex}`;
    },
    isBudgetSpent: () => false,
    extractionText: (answer) => answer,
    async extract(text) {
      trace.extracted.push(text);
      return `lists-of-${text}`;
    },
    keep(answer, extraction) {
      trace.kept.push({ answer, extraction });
    },
    onStop: (reason) => trace.stops.push(reason),
    ...overrides,
  };
  return { steps, trace };
}

const refusal = () => new SpendLimitReachedError('budget', 'the capture would pass USD 1');

describe('runCaptureLoop', () => {
  it('asks every engine every question and keeps each answer with its extraction', async () => {
    const { steps, trace } = stubSteps();
    const outcome = await runCaptureLoop(2, ENGINES, steps);
    expect(outcome.stoppedEarly).toBe(false);
    expect(trace.asked).toEqual(['chatgpt:0', 'gemini:0', 'chatgpt:1', 'gemini:1']);
    expect(trace.kept).toHaveLength(4);
    expect(trace.kept[0]).toEqual({
      answer: 'answer-chatgpt-0',
      extraction: 'lists-of-answer-chatgpt-0',
    });
  });

  it('stops at a refusal while asking, and asks nothing more', async () => {
    const { steps, trace } = stubSteps({
      async ask(engine, questionIndex) {
        trace.asked.push(`${engine}:${questionIndex}`);
        if (engine === 'gemini') throw refusal();
        return 'answer';
      },
    });
    const outcome = await runCaptureLoop(3, ENGINES, steps);
    expect(outcome.stoppedEarly).toBe(true);
    expect(trace.asked).toEqual(['chatgpt:0', 'gemini:0']);
    expect(trace.stops).toHaveLength(1);
    expect(trace.kept).toHaveLength(1);
  });

  it('survives a refusal during extraction: the paid answer is kept without it and the loop ends', async () => {
    const { steps, trace } = stubSteps({
      async extract() {
        throw refusal();
      },
    });
    const outcome = await runCaptureLoop(3, ENGINES, steps);
    expect(outcome.stoppedEarly).toBe(true);
    expect(trace.asked).toEqual(['chatgpt:0']);
    expect(trace.kept).toEqual([{ answer: 'answer-chatgpt-0', extraction: null }]);
    expect(trace.stops).toHaveLength(1);
  });

  it('skips the extraction, and every later call, once the budget is spent', async () => {
    const { steps, trace } = stubSteps({ isBudgetSpent: () => trace.asked.length >= 1 });
    const outcome = await runCaptureLoop(3, ENGINES, steps);
    expect(outcome.stoppedEarly).toBe(true);
    expect(trace.extracted).toEqual([]);
    expect(trace.asked).toEqual(['chatgpt:0']);
    expect(trace.kept).toEqual([{ answer: 'answer-chatgpt-0', extraction: null }]);
  });

  it('keeps nothing for a call that returned nothing and carries on', async () => {
    const { steps, trace } = stubSteps({
      async ask(engine, questionIndex) {
        trace.asked.push(`${engine}:${questionIndex}`);
        return engine === 'chatgpt' ? null : 'answer';
      },
    });
    await runCaptureLoop(1, ENGINES, steps);
    expect(trace.kept).toHaveLength(1);
    expect(trace.extracted).toHaveLength(1);
  });

  it('lets any other error through', async () => {
    const { steps } = stubSteps({
      async extract() {
        throw new Error('boom');
      },
    });
    await expect(runCaptureLoop(1, ENGINES, steps)).rejects.toThrow('boom');
  });
});

describe('readReportedCostUsd', () => {
  it('reads usage.cost.total_cost and a bare usage.cost number', () => {
    expect(readReportedCostUsd({ usage: { cost: { total_cost: 0.0123 } } })).toBe(0.0123);
    expect(readReportedCostUsd({ usage: { cost: 0.5 } })).toBe(0.5);
  });

  it('is null when the body reports no usable cost', () => {
    expect(readReportedCostUsd(null)).toBeNull();
    expect(readReportedCostUsd({})).toBeNull();
    expect(readReportedCostUsd({ usage: {} })).toBeNull();
    expect(readReportedCostUsd({ usage: { cost: { total_cost: '1' } } })).toBeNull();
    expect(readReportedCostUsd({ usage: { cost: -1 } })).toBeNull();
  });
});

describe('costReportingFetcher', () => {
  it('reports the cost and still hands the adapter an unread body', async () => {
    const seen: number[] = [];
    const inner = (async () =>
      new Response(
        JSON.stringify({ usage: { cost: { total_cost: 0.02 } }, ok: true }),
      )) as typeof fetch;
    const response = await costReportingFetcher((usd) => seen.push(usd), inner)('https://x.test');
    expect(seen).toEqual([0.02]);
    expect(await response.json()).toEqual({ usage: { cost: { total_cost: 0.02 } }, ok: true });
  });

  it('passes an unreadable body through without a report', async () => {
    const seen: number[] = [];
    const inner = (async () => new Response('not json')) as typeof fetch;
    const response = await costReportingFetcher((usd) => seen.push(usd), inner)('https://x.test');
    expect(seen).toEqual([]);
    expect(await response.text()).toBe('not json');
  });
});
