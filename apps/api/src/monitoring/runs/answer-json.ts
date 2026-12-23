// The JSON a visibility answer keeps beside its text (Interface A).
//
// The columns are free text in the database, so every reader here treats what it
// finds as untrusted: a malformed value reads as empty and a malformed entry is
// skipped, never thrown. A dashboard must still open after a bad write or a
// shape change, and the stored text is only ever read back through these.

import { createHash } from 'node:crypto';
import { MONITORING_ENGINES, type MonitoringEngine } from '@fluxradar/contracts';

export interface StoredCitation {
  readonly url: string;
  readonly title: string | null;
  readonly domain: string;
}

export interface StoredCompetitor {
  readonly name: string;
  readonly source: 'tracked' | 'extracted';
  readonly domain: string | null;
}

function parseJson(json: string | null): unknown {
  if (json === null || json === '') return null;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function entriesOf(json: string | null): readonly unknown[] {
  const parsed = parseJson(json);
  return Array.isArray(parsed) ? parsed : [];
}

/** Caseless, accent-free and apostrophe-free key; names that fold alike are one name. */
function foldedKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u2018\u2019\u02bc'`]/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

export function readCitations(json: string | null): readonly StoredCitation[] {
  const seen = new Set<string>();
  const citations: StoredCitation[] = [];
  for (const entry of entriesOf(json)) {
    if (!isRecord(entry)) continue;
    const url = nonEmptyString(entry.url);
    const domain = nonEmptyString(entry.domain);
    if (url === null || domain === null || seen.has(url)) continue;
    seen.add(url);
    citations.push({ url, title: nonEmptyString(entry.title), domain });
  }
  return citations;
}

export function readCompetitors(json: string | null): readonly StoredCompetitor[] {
  const seen = new Set<string>();
  const competitors: StoredCompetitor[] = [];
  for (const entry of entriesOf(json)) {
    if (!isRecord(entry)) continue;
    const name = nonEmptyString(entry.name);
    if (name === null || (entry.source !== 'tracked' && entry.source !== 'extracted')) continue;
    const key = foldedKey(name);
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    competitors.push({ name, source: entry.source, domain: nonEmptyString(entry.domain) });
  }
  return competitors;
}

export function readSourceDomains(json: string | null): readonly string[] {
  const domains = new Set<string>();
  for (const entry of entriesOf(json)) {
    const domain = nonEmptyString(entry);
    if (domain !== null) domains.add(domain);
  }
  return [...domains];
}

/** `VisibilityRun.modelIdsJson`: the model each engine answered with in this run. */
export function readModelIds(json: string): Partial<Record<MonitoringEngine, string>> {
  const parsed = parseJson(json);
  if (!isRecord(parsed)) return {};
  const modelIds: Partial<Record<MonitoringEngine, string>> = {};
  for (const engine of MONITORING_ENGINES) {
    const modelId = nonEmptyString(parsed[engine]);
    if (modelId !== null) modelIds[engine] = modelId;
  }
  return modelIds;
}

/** Two answers that differ only by Unicode form or surrounding space hash alike. */
export function answerHash(text: string): string {
  return createHash('sha256').update(text.normalize('NFC').trim(), 'utf8').digest('hex');
}
