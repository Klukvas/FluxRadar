// Ukrainian and Russian names for the time zones people look for most, so the search box
// finds "київ" or "варшава" and not only the English IANA name. A zone that is not listed
// here is still found by its IANA name.

const ALIASES: Readonly<Record<string, readonly string[]>> = {
  'Europe/Kyiv': ['київ', 'киев', 'україна', 'украина'],
  'Europe/Warsaw': ['варшава', 'польща', 'польша'],
  'Europe/London': ['лондон', 'британія', 'британия', 'великобританія', 'великобритания'],
  'Europe/Berlin': ['берлін', 'берлин', 'німеччина', 'германия'],
  'Europe/Paris': ['париж', 'франція', 'франция'],
  'Europe/Madrid': ['мадрид', 'іспанія', 'испания'],
  'Europe/Rome': ['рим', 'італія', 'италия'],
  'Europe/Prague': ['прага', 'чехія', 'чехия'],
  'Europe/Vienna': ['відень', 'вена', 'австрія', 'австрия'],
  'Europe/Amsterdam': ['амстердам', 'нідерланди', 'нидерланды'],
  'Europe/Lisbon': ['лісабон', 'лиссабон', 'португалія', 'португалия'],
  'Europe/Bucharest': ['бухарест', 'румунія', 'румыния'],
  'Europe/Chisinau': ['кишинів', 'кишинев', 'молдова'],
  'Europe/Helsinki': ['гельсінкі', 'хельсинки', 'фінляндія', 'финляндия'],
  'Europe/Athens': ['афіни', 'афины', 'греція', 'греция'],
  'Europe/Istanbul': ['стамбул', 'туреччина', 'турция'],
  'Europe/Moscow': ['москва'],
  'Europe/Minsk': ['мінськ', 'минск', 'білорусь', 'беларусь'],
  'Asia/Tbilisi': ['тбілісі', 'тбилиси', 'грузія', 'грузия'],
  'Asia/Dubai': ['дубай', 'оае', 'эмираты', 'емірати'],
  'Asia/Tel_Aviv': ['тель-авів', 'тель-авив', 'ізраїль', 'израиль'],
  'Asia/Jerusalem': ['єрусалим', 'иерусалим', 'ізраїль', 'израиль'],
  'America/New_York': ['нью-йорк', 'нью йорк'],
  'America/Los_Angeles': ['лос-анджелес', 'лос анджелес'],
  'America/Chicago': ['чикаго'],
  'America/Toronto': ['торонто', 'канада'],
};

/** Lower case, "ё" as "е", no apostrophes, hyphens as spaces: how both sides are compared. */
export function foldSearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/['’ʼ`]/g, '')
    .replace(/[_/-]+/g, ' ');
}

/** The localized names of a zone, folded for searching; empty for a zone without any. */
export function localizedZoneText(zone: string): string {
  return (ALIASES[zone] ?? []).map(foldSearchText).join(' ');
}
