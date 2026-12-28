// The two samples are the `data` payloads the web renders and the e2e journey serves as its stub,
// so they must stay valid against the contract the API answers with, and they must keep the rules
// the copy depends on: no answer text, no engine-written text, and a before/after that carries its
// own n and dates.

import { readFileSync } from 'node:fs';

import {
  ACTION_DRAFT_KINDS,
  ACTION_ITEM_STATUSES,
  ACTION_KINDS,
  actionDraftViewSchema,
  actionItemViewSchema,
  actionsListResponseSchema,
  draftRequestSchema,
  type ActionsListResponse,
} from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { draftKindsFor, isDraftKindApplicable } from './draft-kinds.ts';

function sample(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
}

function list(): ActionsListResponse {
  return actionsListResponseSchema.parse(sample('actions-list.sample.json'));
}

describe('actions list sample', () => {
  it('parses against the contract, with writable and the draft fields', () => {
    const data = list();
    expect(data.writable).toBe(true);
    expect(data.draftsAvailable).toBe(true);
    expect(data.items.length).toBeGreaterThan(0);
  });

  // The list route always sends the field, so the contract must not let it go missing again.
  it('refuses an item without dismissedAt', () => {
    const [item] = list().items;
    expect(actionItemViewSchema.safeParse(item).success).toBe(true);
    const { dismissedAt, ...without } = item!;
    expect(dismissedAt).toBeNull();
    expect(actionItemViewSchema.safeParse(without).success).toBe(false);
  });

  it('shows every kind and the statuses the panel renders', () => {
    const data = list();
    expect(new Set(data.items.map((item) => item.kind))).toEqual(new Set(ACTION_KINDS));
    for (const status of ['open', 'done', 'resolved']) {
      expect(data.items.some((item) => item.status === status)).toBe(true);
    }
    for (const item of data.items) expect(ACTION_ITEM_STATUSES).toContain(item.status);
  });

  it('gives a directory its citation evidence and a scan issue its report link', () => {
    const data = list();
    const directory = data.items.find((item) => item.kind === 'appear-in-directory');
    expect(directory?.evidence).toEqual({ citations: 7, weeks: 4 });
    const issue = data.items.find((item) => item.kind === 'fix-scan-issue');
    expect(issue?.link).toBe(`/scans/${String(issue?.params.scanId)}/issues`);
  });

  it('carries n and dates on both sides of an impact, never a causal word', () => {
    const impact = list().items.find((item) => item.impact !== null)?.impact;
    expect(impact?.baseline.answered).toBeGreaterThan(0);
    expect(impact?.baseline.window).not.toBeNull();
    expect(impact?.after?.weeks).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(list())).not.toMatch(/because|caused|thanks to/i);
  });

  it('offers only the draft kinds draftKindsFor allows', () => {
    for (const item of list().items) {
      const allowed = draftKindsFor(item.kind, item.params);
      for (const kind of item.draftKinds) expect(allowed).toContain(kind);
    }
  });
});

describe('draft sample', () => {
  it('parses against the contract and is plain text under the review banner', () => {
    const draft = actionDraftViewSchema.parse(sample('draft.sample.json'));
    expect(draft.contentText).toMatch(/^Draft: check every fact before publishing/);
    expect(draft.contentText).not.toMatch(/<script/i);
  });

  it('accepts a known draft kind in a request and nothing else', () => {
    for (const kind of ACTION_DRAFT_KINDS)
      expect(draftRequestSchema.safeParse({ kind }).success).toBe(true);
    expect(draftRequestSchema.safeParse({ kind: 'press-release' }).success).toBe(false);
    expect(draftRequestSchema.safeParse({ kind: 'faq', extra: 1 }).success).toBe(false);
  });
});

describe('draftKindsFor', () => {
  it('pins which kind fits which action', () => {
    expect(draftKindsFor('page-for-question', {})).toEqual(['faq', 'schema']);
    expect(draftKindsFor('fix-health', { findingKind: 'structured-data-missing' })).toEqual([
      'schema',
    ]);
    expect(draftKindsFor('fix-health', { findingKind: 'robots-blocks-ai' })).toEqual([]);
    expect(draftKindsFor('add-llms-txt', {})).toEqual(['llms-txt']);
    expect(draftKindsFor('fix-scan-issue', { ruleId: 'SEO-TECH-015' })).toEqual([]);
    expect(draftKindsFor('appear-in-directory', {})).toEqual([]);
  });

  it('refuses a kind the action does not take', () => {
    expect(isDraftKindApplicable('add-llms-txt', {}, 'faq')).toBe(false);
    expect(isDraftKindApplicable('page-for-question', {}, 'llms-txt')).toBe(false);
    expect(isDraftKindApplicable('page-for-question', {}, 'schema')).toBe(true);
  });
});
