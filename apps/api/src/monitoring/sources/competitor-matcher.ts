// Which cited hosts belong to a business the customer competes with, told by its name. The
// customer's profile and most answers give brand names, not addresses.
//
// A name that hides a real directory costs the customer a place to appear, so a spelling counts
// only when it says more than what kind of business this is.

import { parse as parseHost } from 'tldts';

import { skeletonOf } from '../actions/derive.ts';
import { foldName, hostOf } from '../metrics/visibility-metrics.ts';

/**
 * `host` is `domain` or one of its subdomains, never its parent: a competitor at
 * `rival.zocdoc.com` says nothing about `zocdoc.com`, which stays a place to appear.
 */
export function isWithinDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

const MIN_JOINED_NAME_LENGTH = 3;
const MIN_SINGLE_WORD_LENGTH = 5;
const HOST_SHAPE = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const BRACKETED = /\([^()]*\)/g;

function wordsOf(text: string): string[] {
  return foldName(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
}

function wordSet(lines: readonly string[]): ReadonlySet<string> {
  return new Set(lines.flatMap(wordsOf));
}

/** Words for the kind of business, which an address often leaves off the name. */
const BUSINESS_KIND_WORDS = wordSet([
  'clinic clinics studio center centre group company co ltd llc inc',
  'dental dentistry dentist dentists stomatology medical med doctor',
  'клініка клініки студія центр група компанія лікарня лікарні поліклініка лікар доктор',
  'стоматологія стоматологічна стоматологічний стоматолог дантист лабораторія медичний медична',
  'клиника клиники студия центр группа компания больница больницы поликлиника врач',
  'стоматология стоматологическая стоматологический лаборатория медцентр',
  'медицинский медицинская',
  'klinika centrum grupa firma stomatologia stomatologiya',
  'gabinet przychodnia dentysta stomatolog lekarz',
]);

// By sound as well, so `Стоматолог` and `Дентал` are no more anyone's name than the Latin words.
const BUSINESS_KIND_SKELETONS: ReadonlySet<string> = new Set(
  [...BUSINESS_KIND_WORDS].map(skeletonOf),
);

/** A city says where the business is, not what it is called; the locatives follow a preposition. */
const CITY_WORDS = wordSet([
  'kyiv київ киев києві киеве lviv львів львов львові львове',
  'odesa odessa одеса одесса одесі одессе dnipro дніпро днепр дніпрі днепре',
  'kharkiv kharkov харків харьков харкові харькове',
  'zaporizhzhia запоріжжя запорожье запоріжжі vinnytsia вінниця винница вінниці виннице',
  'poltava полтава полтаві полтаве chernivtsi чернівці черновцы чернівцях черновцах',
  'ternopil тернопіль тернополь тернополі тернополе lutsk луцьк луцк луцьку луцке',
  'rivne рівне ровно рівному zhytomyr житомир житомирі житомире',
  'cherkasy черкаси черкассы черкасах черкассах sumy суми сумы сумах',
  'chernihiv чернігів чернигов чернігові чернигове',
  'mykolaiv миколаїв николаев миколаєві николаеве kherson херсон херсоні херсоне',
  'uzhhorod ужгород ужгороді ужгороде khmelnytskyi хмельницький хмельницкий хмельницькому',
  'хмельницком kropyvnytskyi кропивницький кропивницкий кропивницькому кропивницком',
  'irpin ірпінь ирпень ірпені ирпене brovary бровари бровары броварах bucha буча бучі буче',
  'warsaw warszawa варшава варшаві варшаве krakow kraków краків краков кракові кракове',
  'wroclaw wrocław вроцлав gdansk gdańsk гданськ гданьск poznan poznań познань',
  'lodz łódź лодзь lublin katowice szczecin',
]);

/** What stands between a name and its city: `Люкс у Львові`. */
const PLACE_PREPOSITIONS = wordSet(['в у во in']);

const isKindWord = (word: string): boolean => BUSINESS_KIND_SKELETONS.has(skeletonOf(word));

/** A word that would be true of any such business: what it is, where it is, or what joins them. */
const isGenericWord = (word: string): boolean =>
  isKindWord(word) || CITY_WORDS.has(word) || PLACE_PREPOSITIONS.has(word);

/**
 * The name, and without a leading or trailing kind word when two words or more remain
 * (`Bright Teeth Clinic` at `brightteeth`). One remaining word is not enough: `Rival Clinic`
 * must not claim every host called `rival`.
 */
function kindVariants(words: readonly string[]): (readonly string[])[] {
  const variants = [words];
  if (words.length > 2) {
    if (isKindWord(words[0] ?? '')) variants.push(words.slice(1));
    if (isKindWord(words.at(-1) ?? '')) variants.push(words.slice(0, -1));
  }
  return variants;
}

/** Not only generic words, and long enough: a single short word is too common to be anyone's. */
function isDistinctive(words: readonly string[]): boolean {
  if (words.every(isGenericWord)) return false;
  const length = Array.from(words.join('')).length;
  return length >= (words.length === 1 ? MIN_SINGLE_WORD_LENGTH : MIN_JOINED_NAME_LENGTH);
}

/** The name without the city it ends with, and the preposition before it; null if it has none. */
function withoutTrailingCity(words: readonly string[]): readonly string[] | null {
  if (words.length < 2 || !CITY_WORDS.has(words.at(-1) ?? '')) return null;
  const rest = words.slice(0, -1);
  return rest.length > 1 && PLACE_PREPOSITIONS.has(rest.at(-1) ?? '') ? rest.slice(0, -1) : rest;
}

/**
 * The ways an address may spell a name: a bracketed note and a trailing city may be left off.
 * Unlike a kind word, which goes only if two words remain, a city may leave a single one
 * (`DentaLux Kyiv`): the city is surely not the brand, and the one word still has to pass the
 * five-letter rule, and the customer's own site is never taken for a competitor.
 */
function labelSpellings(name: string): string[] {
  const bases = [name, name.replace(BRACKETED, ' ')].map(wordsOf);
  const withoutCity = bases.map(withoutTrailingCity).filter((words) => words !== null);
  return [...bases, ...withoutCity]
    .flatMap(kindVariants)
    .filter(isDistinctive)
    .map((words) => words.join(''));
}

/**
 * A test for one set of names, each read once. A name that is an address stands for that host and
 * its subdomains, never its parent (`rival.example`). Any other name matches a host whose
 * registrable label is spelled as the name is (`Smile Clinic` and `smile-clinic.example`), a
 * Cyrillic one also by its Latin transliteration (`ДентКер` and `dentker`). Only that label
 * counts: neither the public suffix (`com`, `co.uk`, `com.ua`) nor a subdomain in front of it
 * can make a match.
 */
export function competitorMatcher(names: readonly string[]): (host: string) => boolean {
  const addresses: string[] = [];
  const spellings = new Set<string>();
  const skeletons = new Set<string>();
  for (const name of new Set(names)) {
    const asHost = hostOf(name);
    if (HOST_SHAPE.test(asHost)) {
      addresses.push(asHost);
      continue;
    }
    for (const spelling of labelSpellings(name)) {
      spellings.add(spelling);
      if (CYRILLIC.test(spelling)) skeletons.add(skeletonOf(spelling));
    }
  }
  return (host) => {
    if (addresses.some((address) => isWithinDomain(host, address))) return true;
    const label = wordsOf(parseHost(host).domainWithoutSuffix ?? '').join('');
    return spellings.has(label) || (skeletons.size > 0 && skeletons.has(skeletonOf(label)));
  };
}

export function isNamedCompetitorHost(host: string, names: readonly string[]): boolean {
  return competitorMatcher(names)(host);
}
