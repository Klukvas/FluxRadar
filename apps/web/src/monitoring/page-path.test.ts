import { describe, expect, it } from 'vitest';

import { LINE_PATH_LENGTH, NAME_PATH_LENGTH, pageOf } from './page-path';

const at = (url: string) => ({ kind: 'fix-health' as const, params: { url } });

describe('a shown page path', () => {
  it('is cut between characters, never inside an emoji', () => {
    // At the name length the head is 40 characters and the tail 79: an emoji sits on each edge.
    const path = `/${'a'.repeat(38)}\u{1F9B7}${'b'.repeat(80)}\u{1F9B7}${'c'.repeat(78)}`;
    const shown = pageOf(at(`https://smile.example${path}`)) ?? '';
    expect(Array.from(shown)).toHaveLength(NAME_PATH_LENGTH);
    expect(shown).not.toMatch(/\p{Cs}/u);
    expect(shown.match(/\u{1F9B7}/gu)).toHaveLength(2);
  });

  it('is whole on the card line up to its own, longer limit', () => {
    const url = `https://smile.example/${'a'.repeat(250)}`;
    expect(pageOf(at(url), { maxLength: LINE_PATH_LENGTH })).toBe(`/${'a'.repeat(250)}`);
    expect(pageOf(at(url))).toContain('…');
  });

  it('keeps an emoji made of several whole, and drops bidi controls', () => {
    const family = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}';
    expect(pageOf(at(`https://smile.example/${encodeURIComponent(family)}`))).toBe(`/${family}`);
    expect(pageOf(at('https://smile.example/a%E2%80%AEb%E2%81%A6c'))).toBe('/a b c');
    expect(pageOf(at('/a%E2%80%8Cb'))).toBe('/a\u{200C}b');
  });

  it('keeps the query and the fragment of a relative address out too', () => {
    expect(pageOf(at('/p?token=x#y'))).toBe('/p');
  });
});
