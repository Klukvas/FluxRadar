// What an extraction is: the reading of a model's JSON, the cache of it, and
// the fallback when there is nothing to read.
//
// The extraction asks a model one brand-independent question about an answer
// text (which businesses does it name, which sites does it link), so one result
// serves every brand of an account and is cached by (accountId, answerHash,
// extractor version). The call itself goes through the same road as every
// paid call (engines.ts); this file never talks to a provider.

import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';

import { registrableDomain } from './answer-parse.ts';
import { EXTRACTION_PROMPT_VERSION } from './engine-requests.ts';
import type { ExtractionResult } from './engines.ts';

/** A cached extraction counts only for the version that wrote it. */
export const EXTRACTOR_VERSION = EXTRACTION_PROMPT_VERSION;

const MAX_BUSINESSES = 40;
const MAX_NAME_LENGTH = 120;

const extractionPayload = z.object({
  businesses: z.array(z.unknown()).default([]),
  sources: z.array(z.unknown()).default([]),
});
const businessEntry = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  domain: z.string().trim().min(1).max(253).nullish(),
});

function jsonPayload(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return JSON.parse(fenced?.[1] ?? trimmed) as unknown;
}

export type ExtractedLists = Pick<ExtractionResult, 'businesses' | 'sourceDomains'>;

/** The lists a model returned, or null when it did not return the asked-for object. */
export function parseExtractionText(rawText: string): ExtractedLists | null {
  let payload: unknown;
  try {
    payload = jsonPayload(rawText);
  } catch {
    return null;
  }
  const parsed = extractionPayload.safeParse(payload);
  if (!parsed.success) return null;
  const seen = new Set<string>();
  const businesses: { name: string; domain: string | null }[] = [];
  for (const entry of parsed.data.businesses) {
    const business = businessEntry.safeParse(entry);
    if (!business.success) continue;
    const key = business.data.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    businesses.push({ name: business.data.name, domain: business.data.domain ?? null });
    if (businesses.length >= MAX_BUSINESSES) break;
  }
  const sourceDomains = new Set<string>();
  for (const source of parsed.data.sources) {
    const domain = typeof source === 'string' ? registrableDomain(source) : null;
    if (domain !== null) sourceDomains.add(domain);
  }
  return { businesses, sourceDomains: [...sourceDomains] };
}

function storedLists(resultJson: string | null): ExtractedLists | null {
  if (resultJson === null) return null;
  try {
    const parsed = z
      .object({
        businesses: z.array(z.object({ name: z.string(), domain: z.string().nullable() })),
        sourceDomains: z.array(z.string()),
      })
      .safeParse(JSON.parse(resultJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function fallbackResult(costMicroUsd: number): ExtractionResult {
  return { businesses: [], sourceDomains: [], fallback: true, costMicroUsd };
}

export async function readExtractionCache(
  prisma: PrismaClient,
  key: { readonly accountId: string; readonly answerHash: string },
): Promise<ExtractedLists | null> {
  const row = await prisma.extractionCache.findUnique({
    where: { accountId_answerHash: { accountId: key.accountId, answerHash: key.answerHash } },
    select: { extractorVersion: true, resultJson: true },
  });
  if (row === null || row.extractorVersion !== EXTRACTOR_VERSION) return null;
  return storedLists(row.resultJson);
}

/** A new version replaces the old row, so the row's own age starts again. */
export async function writeExtractionCache(
  prisma: PrismaClient,
  key: { readonly accountId: string; readonly answerHash: string },
  result: {
    readonly lists: ExtractedLists;
    readonly modelId: string;
    readonly costMicroUsd: number;
  },
): Promise<void> {
  const where = { accountId: key.accountId, answerHash: key.answerHash };
  await prisma.$transaction([
    prisma.extractionCache.deleteMany({ where }),
    prisma.extractionCache.create({
      data: {
        ...where,
        extractorVersion: EXTRACTOR_VERSION,
        resultJson: JSON.stringify(result.lists),
        modelId: result.modelId,
        costMicroUsd: result.costMicroUsd,
      },
    }),
  ]);
}
