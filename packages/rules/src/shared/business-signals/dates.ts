// Publication dates as a reader sees them on a blog listing: "12 березня 2024",
// "5 лют. 2025", "March 3, 2024", "03.04.2024", ISO. Its own parser rather than a
// change to content-trust's `displayedDate`: CONTENT-008 answers "is there a
// date at all" and must not start accepting new forms because a listing did.

const MONTH_STEMS: readonly (readonly [stem: string, month: number])[] = [
  // Ukrainian, nominative and genitive share the stem
  ['січ', 1],
  ['лют', 2],
  ['бер', 3],
  ['квіт', 4],
  ['трав', 5],
  ['черв', 6],
  ['лип', 7],
  ['серп', 8],
  ['вер', 9],
  ['жовт', 10],
  ['лист', 11],
  ['груд', 12],
  // Russian; May spelled out, since a bare "ма" would open any word
  ['янв', 1],
  ['фев', 2],
  ['мар', 3],
  ['апр', 4],
  ['мая', 5],
  ['май', 5],
  ['июн', 6],
  ['июл', 7],
  ['авг', 8],
  ['сен', 9],
  ['окт', 10],
  ['ноя', 11],
  ['дек', 12],
  // English
  ['jan', 1],
  ['feb', 2],
  ['mar', 3],
  ['apr', 4],
  ['may', 5],
  ['jun', 6],
  ['jul', 7],
  ['aug', 8],
  ['sep', 9],
  ['oct', 10],
  ['nov', 11],
  ['dec', 12],
];

const DAY_MONTH_YEAR = /(?<![\p{L}\d])(\d{1,2})\s+(\p{L}{3,10})\.?,?\s+(\d{4})(?!\d)/gu;
const MONTH_DAY_YEAR = /(?<![\p{L}\d])(\p{L}{3,10})\.?\s+(\d{1,2}),?\s+(\d{4})(?!\d)/gu;
const NUMERIC = /(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4})(?![\d.])/g;
const ISO = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;

function monthOf(word: string): number | null {
  const lower = word.toLowerCase();
  return MONTH_STEMS.find(([stem]) => lower.startsWith(stem))?.[1] ?? null;
}

/** yyyy-mm-dd for a real calendar day in a plausible publishing range, else null. */
export function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/** Every full date written in the text, as ISO strings. */
export function datesInText(text: string): readonly string[] {
  const found = [
    ...[...text.matchAll(DAY_MONTH_YEAR)].map((match) => {
      const month = monthOf(match[2] ?? '');
      return month === null ? null : isoDate(Number(match[3]), month, Number(match[1]));
    }),
    ...[...text.matchAll(MONTH_DAY_YEAR)].map((match) => {
      const month = monthOf(match[1] ?? '');
      return month === null ? null : isoDate(Number(match[3]), month, Number(match[2]));
    }),
    ...[...text.matchAll(NUMERIC)].map((match) =>
      isoDate(Number(match[3]), Number(match[2]), Number(match[1])),
    ),
    ...[...text.matchAll(ISO)].map((match) =>
      isoDate(Number(match[1]), Number(match[2]), Number(match[3])),
    ),
  ];
  return found.filter((date): date is string => date !== null);
}

/** A machine date (`datetime`, `content`, JSON-LD) in ISO or ISO-with-time form. */
export function machineDate(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return match === null ? null : isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

export function newest(dates: readonly string[]): string | null {
  return dates.reduce<string | null>(
    (latest, date) => (latest === null || date > latest ? date : latest),
    null,
  );
}
