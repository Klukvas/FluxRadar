// The two samples are the `data` payload of the dashboard envelopes. The web
// renders them and the e2e journey serves them as its stub, so they must stay
// valid against the contract the API answers with, and they must keep the rule
// that no number appears without the engine and the period it belongs to.

import { readFileSync } from 'node:fs';

import {
  questionDetailResponseSchema,
  siteDashboardResponseSchema,
  type SiteDashboardResponse,
} from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

function sample(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
}

function dashboard(): SiteDashboardResponse {
  return siteDashboardResponseSchema.parse(sample('site-dashboard.sample.json'));
}

describe('dashboard sample', () => {
  it('parses against the contract', () => {
    expect(
      siteDashboardResponseSchema.safeParse(sample('site-dashboard.sample.json')).success,
    ).toBe(true);
  });

  it('gives every share its engine and the week range it was computed over', () => {
    const data = dashboard();
    const shares = [data.headline, ...data.engines];
    for (const view of shares) {
      expect(view.engine).toBeTruthy();
      if (view.availability === 'measured') expect(view.window).not.toBeNull();
    }
    for (const view of data.positions) expect(view.window).not.toBeNull();
    expect(data.shareOfVoice.window).not.toBeNull();
    expect(data.shareOfVoice.engines.length).toBeGreaterThan(0);
  });

  it('gives every monthly figure its engine and service month', () => {
    const data = dashboard();
    expect(data.monthly.length).toBeGreaterThan(0);
    for (const view of data.monthly) {
      expect(view.engine).toBeTruthy();
      expect(view.serviceMonth).toMatch(/^sm-\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('gives every trend point and result cell a period key under its engine', () => {
    const data = dashboard();
    for (const series of data.trend) {
      expect(series.engine).toBeTruthy();
      for (const point of series.points) expect(point.periodKey).toMatch(/^\d{4}-W\d{2}$/);
    }
    for (const change of data.modelChanges) {
      expect(change.engine).toBeTruthy();
      expect(change.periodKey).toBeTruthy();
    }
    for (const row of data.questions) {
      for (const cell of row.latest) {
        expect(cell.engine).toBeTruthy();
        expect(cell.periodKey).toBeTruthy();
      }
    }
  });

  it('keeps a share equal to mentioned over answered, and null when nothing was answered', () => {
    const data = dashboard();
    for (const view of [data.headline, ...data.engines, ...data.monthly]) {
      if (view.answered === 0) expect(view.share).toBeNull();
      else expect(Math.abs((view.share ?? -1) - view.mentioned / view.answered)).toBeLessThan(1e-4);
    }
  });

  it('shows a gap as a null point listed in missingWeeks', () => {
    const data = dashboard();
    const gaps = data.trend.flatMap((series) =>
      series.points.filter((point) => point.share === null).map((point) => point.periodKey),
    );
    expect(new Set(gaps)).toEqual(new Set(data.missingWeeks));
  });

  it('labels the engine that answers from model knowledge', () => {
    const data = dashboard();
    expect(data.engines.find((view) => view.engine === 'gemini')?.searchMode).toBe(
      'model-knowledge',
    );
  });

  it('names why a run stopped on its budget, and only then', () => {
    const data = dashboard();
    const runs = [...data.runs, ...(data.usage.latestRun === null ? [] : [data.usage.latestRun])];
    expect(runs.some((run) => run.status === 'budget-stopped')).toBe(true);
    for (const run of runs) {
      expect(run.stopReason !== null).toBe(run.status === 'budget-stopped');
    }
  });

  it('refuses a payload with a field the contract does not know', () => {
    const extra = { ...(sample('site-dashboard.sample.json') as object), rawAnswer: 'text' };
    expect(siteDashboardResponseSchema.safeParse(extra).success).toBe(false);
  });
});

describe('question detail sample', () => {
  it('parses against the contract', () => {
    expect(
      questionDetailResponseSchema.safeParse(sample('question-detail.sample.json')).success,
    ).toBe(true);
  });

  it('gives every engine its model and every answer its attempt and time', () => {
    const detail = questionDetailResponseSchema.parse(sample('question-detail.sample.json'));
    expect(detail.periods.length).toBeGreaterThan(0);
    for (const period of detail.periods) {
      for (const engine of period.engines) {
        expect(engine.modelId).toBeTruthy();
        for (const answer of engine.answers) {
          expect(answer.attempt).toBeGreaterThanOrEqual(1);
          expect(Number.isNaN(Date.parse(answer.askedAt))).toBe(false);
        }
      }
    }
  });

  it('carries citations as links', () => {
    const detail = questionDetailResponseSchema.parse(sample('question-detail.sample.json'));
    const urls = detail.periods.flatMap((period) =>
      period.engines.flatMap((engine) =>
        engine.answers.flatMap((answer) => answer.citations.map((citation) => citation.url)),
      ),
    );
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toMatch(/^https:\/\//);
  });
});
