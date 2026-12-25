import { describe, expect, it } from 'vitest';

import {
  answerHash,
  readCitations,
  readCompetitors,
  readModelIds,
  readSourceDomains,
} from './answer-json.ts';

describe('readCitations', () => {
  it('reads valid entries and dedupes by url', () => {
    const json = JSON.stringify([
      { url: 'https://a.com/x', title: 'A', domain: 'a.com' },
      { url: 'https://a.com/x', title: 'A again', domain: 'a.com' },
      { url: 'https://b.org/', title: null, domain: 'b.org' },
    ]);
    expect(readCitations(json)).toEqual([
      { url: 'https://a.com/x', title: 'A', domain: 'a.com' },
      { url: 'https://b.org/', title: null, domain: 'b.org' },
    ]);
  });

  it('reads null, empty and malformed values as empty', () => {
    expect(readCitations(null)).toEqual([]);
    expect(readCitations('')).toEqual([]);
    expect(readCitations('{not json')).toEqual([]);
    expect(readCitations('{"url":"https://a.com"}')).toEqual([]);
  });

  it('skips entries that are not citations', () => {
    const json = JSON.stringify([
      null,
      'https://a.com',
      { url: '', domain: 'a.com' },
      { url: 'https://a.com', domain: 5 },
      { url: 'https://ok.com', title: 7, domain: 'ok.com' },
    ]);
    expect(readCitations(json)).toEqual([{ url: 'https://ok.com', title: null, domain: 'ok.com' }]);
  });
});

describe('readCompetitors', () => {
  it('dedupes by folded name and keeps the first', () => {
    const json = JSON.stringify([
      { name: 'Дентал Клуб', source: 'tracked', domain: null },
      { name: 'ДЕНТАЛ  клуб', source: 'extracted', domain: 'dental.ua' },
      { name: "O'Brien", source: 'extracted', domain: null },
      { name: 'O’Brien', source: 'extracted', domain: null },
    ]);
    expect(readCompetitors(json)).toEqual([
      { name: 'Дентал Клуб', source: 'tracked', domain: null },
      { name: "O'Brien", source: 'extracted', domain: null },
    ]);
  });

  it('skips entries with an unknown source or no name, and tolerates bad input', () => {
    const json = JSON.stringify([
      { name: 'X', source: 'guessed', domain: null },
      { name: ' ', source: 'tracked', domain: null },
      { name: 'Y', source: 'tracked' },
    ]);
    expect(readCompetitors(json)).toEqual([{ name: 'Y', source: 'tracked', domain: null }]);
    expect(readCompetitors(null)).toEqual([]);
    expect(readCompetitors('][')).toEqual([]);
  });
});

describe('readSourceDomains', () => {
  it('dedupes and drops non-strings', () => {
    expect(readSourceDomains(JSON.stringify(['a.com', 'b.org', 'a.com', 3, '', null]))).toEqual([
      'a.com',
      'b.org',
    ]);
    expect(readSourceDomains(null)).toEqual([]);
    expect(readSourceDomains('{}')).toEqual([]);
  });
});

describe('readModelIds', () => {
  it('keeps only known engines with a model id', () => {
    const json = JSON.stringify({ chatgpt: 'gpt-6-luna', gemini: '', bing: 'x', claude: 5 });
    expect(readModelIds(json)).toEqual({ chatgpt: 'gpt-6-luna' });
  });

  it('reads malformed json and non-objects as empty', () => {
    expect(readModelIds('')).toEqual({});
    expect(readModelIds('nope')).toEqual({});
    expect(readModelIds('[]')).toEqual({});
    expect(readModelIds('{}')).toEqual({});
  });
});

describe('answerHash', () => {
  it('is a sha256 hex of the trimmed text', () => {
    expect(answerHash('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(answerHash('  hello \n')).toBe(answerHash('hello'));
    expect(answerHash('hello')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('treats composed and decomposed Unicode alike', () => {
    expect(answerHash('Caf\u00e9')).toBe(answerHash('Cafe\u0301'));
    expect(answerHash('й')).toBe(answerHash('и\u0306'));
  });

  it('tells different texts apart', () => {
    expect(answerHash('a')).not.toBe(answerHash('b'));
  });
});

describe('readers of non-list or empty JSON', () => {
  it('reads a competitor entry that is not an object as nothing', () => {
    expect(readCompetitors('["Acme"]')).toEqual([]);
  });

  it('reads an empty object as no source domains', () => {
    expect(readSourceDomains('{}')).toEqual([]);
  });
});
