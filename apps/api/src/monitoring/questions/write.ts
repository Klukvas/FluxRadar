// Adding, re-enabling, disabling and replacing questions. Every function here
// runs inside the caller's transaction, after the account row is locked, so the
// counts it reads cannot change under it.

import type { Prisma } from '@prisma/client';
import type { MonitoredQuestionSource } from '@fluxradar/contracts';

import { conflict } from '../../http/errors.ts';
import { questionHash } from './normalize.ts';
import { countCountedPriority, nextPriorityRank, type SiteWithProfile } from './store.ts';
import { countCountedQuestions } from '../sites/limits.ts';

type Tx = Prisma.TransactionClient;

export interface WriteLimits {
  readonly questionLimit: number;
  readonly priorityLimit: number;
}

export interface NewQuestion {
  readonly text: string;
  readonly source: MonitoredQuestionSource;
  readonly templateKey?: string;
  /** Whether it may take a priority slot when one is free (the first generated ones do). */
  readonly priorityIfRoom: boolean;
}

export interface InsertResult {
  readonly added: number;
  /** Rows that existed, were switched off, and came back with their history. */
  readonly reEnabled: number;
  readonly skippedDuplicates: number;
  readonly stoppedAtLimit: boolean;
}

interface Counters {
  room: number;
  priorityRoom: number;
}

async function counters(tx: Tx, accountId: string, limits: WriteLimits): Promise<Counters> {
  const [counted, priority] = await Promise.all([
    countCountedQuestions(tx, accountId),
    countCountedPriority(tx, accountId),
  ]);
  return {
    room: Math.max(0, limits.questionLimit - counted),
    priorityRoom: Math.max(0, limits.priorityLimit - priority),
  };
}

/**
 * Adds questions to a site, in order, until the account's limit is full.
 *
 * A text that is already active is skipped. A text that was switched off comes
 * back as the same row, so its history comes with it. `ordered` keeps the first
 * ones first: they get the default priority while priority slots are free.
 */
export async function insertQuestions(
  tx: Tx,
  site: SiteWithProfile,
  language: string,
  items: readonly NewQuestion[],
  limits: WriteLimits,
): Promise<InsertResult> {
  const left = await counters(tx, site.accountId, limits);
  let rank = await nextPriorityRank(tx, site.id);
  let added = 0;
  let reEnabled = 0;
  let skippedDuplicates = 0;
  let stoppedAtLimit = false;

  for (const item of items) {
    const normalizedHash = questionHash(item.text);
    const existing = await tx.monitoredQuestion.findUnique({
      where: { monitoredSiteId_normalizedHash: { monitoredSiteId: site.id, normalizedHash } },
    });
    if (existing?.status === 'active') {
      skippedDuplicates += 1;
      continue;
    }
    if (left.room === 0) {
      stoppedAtLimit = true;
      break;
    }
    const takesPriority = item.priorityIfRoom && left.priorityRoom > 0;
    if (existing !== null) {
      await tx.monitoredQuestion.update({
        where: { id: existing.id },
        data: { status: 'active', disabledAt: null },
      });
      reEnabled += 1;
    } else {
      await tx.monitoredQuestion.create({
        data: {
          monitoredSiteId: site.id,
          accountId: site.accountId,
          text: item.text,
          normalizedHash,
          language,
          source: item.source,
          templateKey: item.templateKey ?? null,
          isPriority: takesPriority,
          priorityRank: rank,
        },
      });
      rank += 1;
      added += 1;
    }
    left.room -= 1;
    if (takesPriority && existing === null) left.priorityRoom -= 1;
  }
  return { added, reEnabled, skippedDuplicates, stoppedAtLimit };
}

/** Adds one question the customer typed; a duplicate of an active one is a refusal, not a skip. */
export async function insertCustomQuestion(
  tx: Tx,
  site: SiteWithProfile,
  language: string,
  text: string,
  limits: WriteLimits,
): Promise<void> {
  const result = await insertQuestions(
    tx,
    site,
    language,
    [{ text, source: 'custom', priorityIfRoom: false }],
    limits,
  );
  if (result.skippedDuplicates > 0) {
    throw conflict('QUESTION_DUPLICATE', 'this question is already in the set');
  }
  if (result.stoppedAtLimit) {
    throw conflict('QUESTION_LIMIT_REACHED', 'the question limit of this plan is reached');
  }
}

export async function setPriority(
  tx: Tx,
  question: {
    readonly id: string;
    readonly accountId: string;
    readonly status: string;
    readonly isPriority: boolean;
  },
  wanted: boolean,
  limits: WriteLimits,
): Promise<void> {
  if (question.isPriority === wanted) return;
  if (!wanted) {
    await tx.monitoredQuestion.update({ where: { id: question.id }, data: { isPriority: false } });
    return;
  }
  if (question.status !== 'active') {
    throw conflict('QUESTION_NOT_ACTIVE', 'switch the question on before marking it as priority');
  }
  const { priorityRoom } = await counters(tx, question.accountId, limits);
  if (priorityRoom === 0) {
    throw conflict('PRIORITY_LIMIT_REACHED', 'the priority limit of this plan is reached');
  }
  await tx.monitoredQuestion.update({ where: { id: question.id }, data: { isPriority: true } });
}

export async function setStatus(
  tx: Tx,
  question: { readonly id: string; readonly accountId: string; readonly status: string },
  wanted: 'active' | 'disabled',
  now: Date,
  limits: WriteLimits,
): Promise<void> {
  if (wanted === 'disabled') {
    if (question.status === 'disabled') return;
    // A switched-off question frees its priority slot; its history stays.
    await tx.monitoredQuestion.update({
      where: { id: question.id },
      data: { status: 'disabled', disabledAt: now, isPriority: false },
    });
    return;
  }
  if (question.status === 'active') return;
  const { room } = await counters(tx, question.accountId, limits);
  if (room === 0) {
    throw conflict('QUESTION_LIMIT_REACHED', 'the question limit of this plan is reached');
  }
  await tx.monitoredQuestion.update({
    where: { id: question.id },
    data: { status: 'active', disabledAt: null },
  });
}

interface EditedQuestion {
  readonly id: string;
  readonly status: string;
  readonly normalizedHash: string;
  readonly isPriority: boolean;
  readonly priorityRank: number;
}

/**
 * Replaces a question's wording. The old question is switched off and keeps its
 * history; the new wording is a new question that takes its place and its
 * priority. Wording that only differs in case or punctuation is the same
 * question and changes nothing.
 */
export async function replaceQuestion(
  tx: Tx,
  site: SiteWithProfile,
  language: string,
  old: EditedQuestion,
  text: string,
  now: Date,
): Promise<void> {
  if (old.status !== 'active') {
    throw conflict('QUESTION_NOT_ACTIVE', 'only an active question can be edited');
  }
  const normalizedHash = questionHash(text);
  if (normalizedHash === old.normalizedHash) return;
  const target = await tx.monitoredQuestion.findUnique({
    where: { monitoredSiteId_normalizedHash: { monitoredSiteId: site.id, normalizedHash } },
  });
  if (target?.status === 'active') {
    throw conflict('QUESTION_DUPLICATE', 'this question is already in the set');
  }
  await tx.monitoredQuestion.update({
    where: { id: old.id },
    data: { status: 'disabled', disabledAt: now, isPriority: false },
  });
  const inherited = { isPriority: old.isPriority, priorityRank: old.priorityRank };
  if (target !== null) {
    await tx.monitoredQuestion.update({
      where: { id: target.id },
      data: { status: 'active', disabledAt: null, ...inherited },
    });
    return;
  }
  await tx.monitoredQuestion.create({
    data: {
      monitoredSiteId: site.id,
      accountId: site.accountId,
      text,
      normalizedHash,
      language,
      source: 'custom',
      ...inherited,
    },
  });
}
