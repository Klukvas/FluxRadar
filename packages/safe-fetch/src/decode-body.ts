// Turns a response body into text using the charset the page actually declares.
//
// The order follows what browsers (WHATWG "encoding sniffing") do, because a
// scan has to read a page the way its visitors see it: a byte order mark is
// proof in the bytes themselves and beats everything; an HTTP header charset
// beats an in-document declaration; a <meta> charset in the first bytes of an
// HTML page comes next; UTF-8 is the default. Decoding never throws — an
// unknown label falls back to UTF-8 and bad sequences become U+FFFD.

import { TextDecoder } from 'node:util';

export type CharsetSource = 'bom' | 'header' | 'meta' | 'default';

export interface DecodedBody {
  readonly text: string;
  /** Canonical WHATWG encoding name that was used, e.g. `windows-1251`. */
  readonly charset: string;
  readonly source: CharsetSource;
}

/** How far into the body a <meta> charset is looked for (same prescan window as browsers use). */
export const META_SNIFF_BYTES = 4096;

const DEFAULT_CHARSET = 'utf-8';

const BYTE_ORDER_MARKS: readonly { readonly bytes: readonly number[]; readonly charset: string }[] =
  [
    { bytes: [0xef, 0xbb, 0xbf], charset: 'utf-8' },
    { bytes: [0xfe, 0xff], charset: 'utf-16be' },
    { bytes: [0xff, 0xfe], charset: 'utf-16le' },
  ];

/** Only HTML can declare its charset in a <meta>; a text/plain body that mentions one does not. */
const META_SNIFFABLE_TYPES: ReadonlySet<string> = new Set(['text/html', 'application/xhtml+xml']);

const CHARSET_PARAM = /charset\s*=\s*["']?\s*([^\s"';,>/]+)/i;
const META_TAG = /<meta\b[^>]*>/gi;
const HTTP_EQUIV_CONTENT_TYPE = /http-equiv\s*=\s*["']?\s*content-type/i;
const CHARSET_ATTRIBUTE = /[\s"'/]charset\s*=/i;

export function decodeBody(bytes: Uint8Array, contentType: string | undefined): DecodedBody {
  const bomCharset = charsetFromBom(bytes);
  if (bomCharset !== null) return decodeWith(bytes, bomCharset, 'bom');

  const headerDecoder = decoderFor(charsetFromContentType(contentType));
  if (headerDecoder !== null) return decodeUsing(bytes, headerDecoder, 'header');

  if (isMetaSniffable(contentType)) {
    const metaDecoder = decoderFor(metaCharsetOverride(sniffMetaCharset(bytes)));
    if (metaDecoder !== null) return decodeUsing(bytes, metaDecoder, 'meta');
  }

  return decodeWith(bytes, DEFAULT_CHARSET, 'default');
}

/** The `charset=` parameter of a Content-Type value, quoted or not, or null. */
export function charsetFromContentType(contentType: string | undefined): string | null {
  if (contentType === undefined) return null;
  const parameters = contentType.split(';').slice(1).join(';');
  return CHARSET_PARAM.exec(parameters)?.[1] ?? null;
}

/**
 * A charset declared by `<meta charset>` or `<meta http-equiv="Content-Type">`
 * within the first META_SNIFF_BYTES bytes. Read as latin1 so every byte maps to
 * one character and ASCII markup is found whatever the real encoding is.
 */
export function sniffMetaCharset(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.subarray(0, META_SNIFF_BYTES)).toString('latin1');
  for (const tag of head.match(META_TAG) ?? []) {
    if (!CHARSET_ATTRIBUTE.test(tag) && !HTTP_EQUIV_CONTENT_TYPE.test(tag)) continue;
    const label = CHARSET_PARAM.exec(tag)?.[1];
    if (label !== undefined) return label;
  }
  return null;
}

function charsetFromBom(bytes: Uint8Array): string | null {
  const mark = BYTE_ORDER_MARKS.find(({ bytes: prefix }) =>
    prefix.every((byte, index) => bytes[index] === byte),
  );
  return mark?.charset ?? null;
}

function isMetaSniffable(contentType: string | undefined): boolean {
  const mimeType = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return mimeType === '' || META_SNIFFABLE_TYPES.has(mimeType);
}

/**
 * A page that reached us as bytes and says "utf-16" in ASCII markup cannot be
 * UTF-16, so WHATWG reads it as UTF-8 instead.
 */
function metaCharsetOverride(label: string | null): string | null {
  if (label === null) return null;
  return label.toLowerCase().startsWith('utf-16') ? DEFAULT_CHARSET : label;
}

/** A decoder for the label, or null when the platform does not know it. */
function decoderFor(label: string | null): TextDecoder | null {
  if (label === null) return null;
  try {
    return new TextDecoder(label);
  } catch {
    // An unsupported or made-up label is the site's mistake, not ours: the
    // caller moves on to the next source, ending at UTF-8.
    return null;
  }
}

function decodeWith(bytes: Uint8Array, charset: string, source: CharsetSource): DecodedBody {
  return decodeUsing(bytes, new TextDecoder(charset), source);
}

function decodeUsing(bytes: Uint8Array, decoder: TextDecoder, source: CharsetSource): DecodedBody {
  // TextDecoder drops a BOM matching its own encoding, so text never starts with U+FEFF.
  return { text: decoder.decode(bytes), charset: decoder.encoding, source };
}
