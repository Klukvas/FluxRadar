// How a response body becomes text: BOM > header charset > <meta> > UTF-8.
// Fixtures are inline hex so the test shows exactly which bytes came off the wire.

import { describe, expect, it } from 'vitest';

import {
  META_SNIFF_BYTES,
  charsetFromContentType,
  decodeBody,
  sniffMetaCharset,
} from './decode-body.js';

/** "Привіт" in windows-1251. */
const CP1251_PRYVIT = Buffer.from('cff0e8e2b3f2', 'hex');
/** "Привіт" in KOI8-U. */
const KOI8U_PRYVIT = Buffer.from('f0d2c9d7a6d4', 'hex');
/** "Привет" in KOI8-R. */
const KOI8R_PRIVET = Buffer.from('f0d2c9d7c5d4', 'hex');
/** "Привет" in ISO-8859-5. */
const ISO88595_PRIVET = Buffer.from('bfe0d8d2d5e2', 'hex');
/** "café" in ISO-8859-1. */
const LATIN1_CAFE = Buffer.from('636166e9', 'hex');
const UTF8_BOM = Buffer.from('efbbbf', 'hex');

function page(head: string, title: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(`<!doctype html><html><head>${head}<title>`, 'latin1'),
    title,
    Buffer.from('</title></head><body></body></html>', 'latin1'),
  ]);
}

function titleOf(text: string): string {
  return /<title>(.*)<\/title>/.exec(text)?.[1] ?? '';
}

describe('decodeBody: header charset', () => {
  it('1: decodes windows-1251 named in the header', () => {
    const result = decodeBody(page('', CP1251_PRYVIT), 'text/html; charset=windows-1251');
    expect(titleOf(result.text)).toBe('Привіт');
    expect(result).toMatchObject({ source: 'header', charset: 'windows-1251' });
  });

  it('4: header wins over a contradicting <meta charset="utf-8">', () => {
    const result = decodeBody(
      page('<meta charset="utf-8">', CP1251_PRYVIT),
      'text/html; charset=windows-1251',
    );
    expect(titleOf(result.text)).toBe('Привіт');
    expect(result.source).toBe('header');
  });

  it('5: header utf-8 wins over <meta charset="windows-1251">, UTF-8 text intact', () => {
    const result = decodeBody(
      page('<meta charset="windows-1251">', Buffer.from('Привіт', 'utf8')),
      'text/html; charset=utf-8',
    );
    expect(titleOf(result.text)).toBe('Привіт');
    expect(result).toMatchObject({ source: 'header', charset: 'utf-8' });
  });

  it.each([
    ['koi8-u', KOI8U_PRYVIT, 'Привіт'],
    ['koi8-r', KOI8R_PRIVET, 'Привет'],
    ['iso-8859-5', ISO88595_PRIVET, 'Привет'],
  ])('7: decodes %s Cyrillic', (label, bytes, expected) => {
    const result = decodeBody(page('', bytes), `text/html; charset=${label}`);
    expect(titleOf(result.text)).toBe(expected);
    expect(result.source).toBe('header');
  });

  it('8: iso-8859-1 reads as windows-1252, like browsers', () => {
    const result = decodeBody(LATIN1_CAFE, 'text/plain; charset=iso-8859-1');
    expect(result).toEqual({ text: 'café', charset: 'windows-1252', source: 'header' });
  });

  it('9: an unknown label falls back to UTF-8 without throwing', () => {
    const result = decodeBody(Buffer.from('Привіт', 'utf8'), 'text/html; charset=x-bogus');
    expect(result).toEqual({ text: 'Привіт', charset: 'utf-8', source: 'default' });
  });

  it('13: quoted, uppercase CHARSET="Windows-1251" is understood', () => {
    const result = decodeBody(CP1251_PRYVIT, 'Text/HTML; CHARSET="Windows-1251"');
    expect(result).toEqual({ text: 'Привіт', charset: 'windows-1251', source: 'header' });
  });
});

describe('decodeBody: <meta> sniffing', () => {
  it('2: <meta charset="windows-1251"> when the header has no charset', () => {
    const result = decodeBody(page('<meta charset="windows-1251">', CP1251_PRYVIT), 'text/html');
    expect(titleOf(result.text)).toBe('Привіт');
    expect(result).toMatchObject({ source: 'meta', charset: 'windows-1251' });
  });

  it('3: <meta http-equiv="Content-Type" content="text/html; charset=cp1251">', () => {
    const head = '<meta http-equiv="Content-Type" content="text/html; charset=cp1251">';
    const result = decodeBody(page(head, CP1251_PRYVIT), 'text/html');
    expect(titleOf(result.text)).toBe('Привіт');
    expect(result).toMatchObject({ source: 'meta', charset: 'windows-1251' });
  });

  it('sniffs when the content type is missing altogether', () => {
    const result = decodeBody(page('<meta charset=windows-1251>', CP1251_PRYVIT), undefined);
    expect(titleOf(result.text)).toBe('Привіт');
    expect(result.source).toBe('meta');
  });

  it('a <meta> saying utf-16 is read as UTF-8', () => {
    const result = decodeBody(
      page('<meta charset="utf-16">', Buffer.from('ok', 'utf8')),
      'text/html',
    );
    expect(result).toMatchObject({ source: 'meta', charset: 'utf-8' });
    expect(titleOf(result.text)).toBe('ok');
  });

  it('11: a <meta> past the first 4096 bytes is ignored', () => {
    const padding = `<!--${'x'.repeat(META_SNIFF_BYTES)}-->`;
    const result = decodeBody(
      page(`${padding}<meta charset="windows-1251">`, CP1251_PRYVIT),
      'text/html',
    );
    expect(result).toMatchObject({ source: 'default', charset: 'utf-8' });
    expect(titleOf(result.text)).not.toBe('Привіт');
  });

  it('12: text/plain is never sniffed for <meta>', () => {
    const result = decodeBody(page('<meta charset=windows-1251>', CP1251_PRYVIT), 'text/plain');
    expect(result).toMatchObject({ source: 'default', charset: 'utf-8' });
  });

  it('a <meta> without a charset is not a declaration', () => {
    expect(
      sniffMetaCharset(Buffer.from('<meta name="viewport" content="width=device-width">')),
    ).toBeNull();
  });
});

describe('decodeBody: BOM and default', () => {
  it('6: a UTF-8 BOM beats a header charset and is stripped from the text', () => {
    const body = Buffer.concat([UTF8_BOM, Buffer.from('Привіт', 'utf8')]);
    const result = decodeBody(body, 'text/html; charset=windows-1251');
    expect(result).toEqual({ text: 'Привіт', charset: 'utf-8', source: 'bom' });
  });

  it('honours UTF-16 byte order marks', () => {
    const le = Buffer.concat([Buffer.from('fffe', 'hex'), Buffer.from('ok', 'utf16le')]);
    expect(decodeBody(le, undefined)).toEqual({ text: 'ok', charset: 'utf-16le', source: 'bom' });
    const be = Buffer.from('feff006f006b', 'hex');
    expect(decodeBody(be, undefined)).toEqual({ text: 'ok', charset: 'utf-16be', source: 'bom' });
  });

  it('10: no BOM, no header, no meta → UTF-8', () => {
    expect(decodeBody(Buffer.from('Привіт', 'utf8'), undefined)).toEqual({
      text: 'Привіт',
      charset: 'utf-8',
      source: 'default',
    });
  });

  it('14: a cp1251 body cut short still decodes the prefix', () => {
    const truncated = page('', CP1251_PRYVIT).subarray(0, -10);
    const result = decodeBody(truncated, 'text/html; charset=windows-1251');
    expect(result.text).toContain('<title>Привіт</title>');
    expect(result.text).not.toContain('\uFFFD');
  });
});

describe('charsetFromContentType', () => {
  it.each([
    ['text/html; charset=utf-8', 'utf-8'],
    ["text/html; charset='koi8-r'", 'koi8-r'],
    ['text/html;charset = "Windows-1251" ; foo=bar', 'Windows-1251'],
    ['text/html', null],
    ['text/html; charset=', null],
    [undefined, null],
  ])('%s → %s', (value, expected) => {
    expect(charsetFromContentType(value)).toBe(expected);
  });
});
