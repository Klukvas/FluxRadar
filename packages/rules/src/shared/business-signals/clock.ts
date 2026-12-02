// What counts as a time of day after a day word. Shop copy is full of numbers
// that sit next to a weekday or "daily" and are not hours: "Доставка в суботу
// 1-2 дні", "Daily deals 10-20% off", "Sunday roast 12.50". A range is a clock
// range only when it fits a working day and nothing after it names a unit.

/** 9:00, 18:30 — a colon time with valid hours and minutes. */
const COLON_TIME = /(?<!\d)(?:[01]?\d|2[0-4]):[0-5]\d(?!\d)/u;
/** 09.00, 18.30 — a dot time only on round quarters, so "12.50" stays a price. */
const DOT_TIME = /(?<![\d.,])(?:[01]?\d|2[0-4])\.(?:00|15|30|45)(?![\d.,])/u;
const AM_PM = /(?<!\d)\d{1,2}(?::[0-5]\d)?\s*(?:am|pm|a\.m\.|p\.m\.)(?![\p{L}])/iu;
/**
 * Both ranges end at `(?!\d|[.,]\d)`: a comma or a full stop after "9-18" ends
 * the sentence, but "10-15,5" and "9-18.50" are numbers that run on.
 */
const RANGE =
  /(?<![\d.,])(\d{1,2})(?::[0-5]\d|\.(?:00|15|30|45))?\s*(?:am|pm|a\.m\.|p\.m\.)?\s*(?:-|до|to|по)\s*(\d{1,2})(?::[0-5]\d|\.(?:00|15|30|45))?\s*(?:am|pm|a\.m\.|p\.m\.)?(?!\d|[.,]\d)/giu;
/** "з 9 до 20", "с 9 до 21", "from 9 to 18": a range a sentence introduces as hours. */
const INTRODUCED_RANGE =
  /(?<![\p{L}])(?:з|із|від|с|от|from)\s+(\d{1,2})(?::[0-5]\d|\.(?:00|15|30|45))?\s*(?:-|до|to|по)\s*(\d{1,2})(?::[0-5]\d|\.(?:00|15|30|45))?(?!\d|[.,]\d)/giu;
/** An endpoint written as a clock time — "10:00", "9am" — rather than a bare number. */
const CLOCK_ENDPOINT = /[:.]\d{2}|am|pm|a\.m|p\.m/iu;
/**
 * A year or a month between a day word and a time makes it a date stamp:
 * "Mon, 03 Mar 2025 14:22:10 GMT", «Вт, 12 березня 2024, 14:30».
 */
const DATE_MARK =
  /(?<!\d)(?:19|20)\d{2}(?!\d)|(?<![\p{L}])(?:січ|лют|берез|квіт|трав|черв|лип|серп|верес|жовт|листоп|груд|янв|фев|март|апр|ма[йяе]|июн|июл|авг|сент|окт|нояб|дек|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*/iu;
/**
 * A unit right after a range makes it a quantity or a date span: days, percent,
 * money, pieces, years, a month ("з 1 по 15 березня"), a school class.
 */
const UNIT_AFTER = new RegExp(
  `^\\s*(?:${[
    '%',
    'дн',
    'день',
    'дней',
    'days?',
    'business\\s+days',
    'тиж',
    'недел',
    'weeks?',
    'міс',
    'мес',
    'months?',
    'рок',
    'років',
    'лет',
    'год',
    'years?',
    'грн',
    'uah',
    '₴',
    '\\$',
    '€',
    'usd',
    'eur',
    'руб',
    'шт',
    'pcs',
    'pieces?',
    'items?',
    'товар',
    'разів',
    'раз',
    'times',
    'кг',
    'kg',
    'км',
    'km',
    'mm',
    'мм',
    'хв',
    'мин',
    'min',
    'осіб',
    'чол',
    'people',
    'клас',
    'класс',
    'grade',
    // Months, uk / ru / en
    'січ',
    'лют',
    'берез',
    'квіт',
    'трав',
    'черв',
    'лип',
    'серп',
    'верес',
    'жовт',
    'листоп',
    'груд',
    'янв',
    'фев',
    'март',
    'апр',
    'ма[йяе]',
    'июн',
    'июл',
    'авг',
    'сент',
    'окт',
    'нояб',
    'дек',
    'jan',
    'feb',
    'mar',
    'apr',
    'may',
    'jun',
    'jul',
    'aug',
    'sep',
    'oct',
    'nov',
    'dec',
  ].join('|')})`,
  'iu',
);

const MIN_SPAN_HOURS = 2;

function plausibleClockRange(start: number, end: number): boolean {
  return start >= 0 && start <= 23 && end <= 24 && end > start && end - start >= MIN_SPAN_HOURS;
}

/** "9-5", "10-4": a 12-hour day written without am/pm, trusted only after a day word. */
function plausibleTwelveHourRange(start: number, end: number): boolean {
  return start >= 6 && start <= 11 && end >= 1 && end <= 9;
}

interface RangeOptions {
  /** After a strict day word, "9-5" may be a 12-hour day. */
  readonly twelveHour: boolean;
  /** Only ranges whose ends are written as clock times or introduced by "з … до". */
  readonly explicitOnly: boolean;
}

function hasClockRange(text: string, pattern: RegExp, options: RangeOptions): boolean {
  return [...text.matchAll(pattern)].some((match) => {
    const after = text.slice((match.index ?? 0) + match[0].length);
    const [start, end] = [Number(match[1]), Number(match[2])];
    const clockEnds = CLOCK_ENDPOINT.test(match[0]);
    const twelveHour = options.twelveHour || /am|pm|a\.m|p\.m/iu.test(match[0]);
    const plausible =
      plausibleClockRange(start, end) || (twelveHour && plausibleTwelveHourRange(start, end));
    return plausible && (!options.explicitOnly || clockEnds) && !UNIT_AFTER.test(after);
  });
}

/** The part of a window before any year or month: what follows those is a date stamp. */
export function beforeDate(window: string): string {
  const mark = DATE_MARK.exec(window);
  return mark === null ? window : window.slice(0, mark.index);
}

/** One time of day on its own: 9:00, 09.00, 9am. */
export function hasSingleTime(text: string): boolean {
  return COLON_TIME.test(text) || DOT_TIME.test(text) || AM_PM.test(text);
}

/**
 * A range of hours. After a strict day word any plausible range counts,
 * "10-19" and the 12-hour "9-5" included; after a loose word ("щодня",
 * "daily") only one written as clock times or introduced by "з … до".
 */
export function hasHoursRange(text: string, afterStrictDayWord: boolean): boolean {
  const introduced = hasClockRange(text, INTRODUCED_RANGE, {
    twelveHour: false,
    explicitOnly: false,
  });
  return (
    introduced ||
    hasClockRange(text, RANGE, {
      twelveHour: afterStrictDayWord,
      explicitOnly: !afterStrictDayWord,
    })
  );
}
