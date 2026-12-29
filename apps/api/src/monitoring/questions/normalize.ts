// What makes two questions the same question.
//
// A question's history belongs to its normalised hash, so the rule has to be
// stable: "Best dentist in Kyiv?" and "best dentist in  Kyiv" are one question,
// and a disabled one that is typed again comes back with its history.

import { createHash } from 'node:crypto';

/** Apostrophes and their look-alikes; Ukrainian words are typed with any of them. */
const APOSTROPHES = /['\u02BC\u2019\u2018`\u00B4]/g;

/** Zero-width and direction-override characters: invisible, so they must never tell two questions apart. */
const INVISIBLE_FORMAT_CHARACTERS = /\p{Cf}/gu;

/** The text as stored and shown: composed, one space between words, trimmed. */
export function cleanQuestionText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/** The comparison form: case, punctuation and spacing do not make a new question. */
export function normalizedQuestionKey(text: string): string {
  return cleanQuestionText(text)
    .replace(INVISIBLE_FORMAT_CHARACTERS, '')
    .toLowerCase()
    .replace(APOSTROPHES, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function questionHash(text: string): string {
  return createHash('sha256').update(normalizedQuestionKey(text), 'utf8').digest('hex');
}
