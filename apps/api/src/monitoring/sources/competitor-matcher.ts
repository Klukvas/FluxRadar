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
  'стоматологія стоматологічна стоматологічний медичний медична',
  'клиника клиники студия центр группа компания больница больницы поликлиника врач',
  'стоматология стоматологическая стоматологический медицинский медицинская',
  'klinika centrum grupa firma stomatologia stomatologiya',
]);

/** A city after a name says where the business is, not what it is called. */
const CITY_WORDS = wordSet([
  'kyiv київ киев lviv львів львов odesa odessa одеса одесса dnipro дніпро днепр',
  'kharkiv kharkov харків харьков zaporizhzhia запоріжжя запорожье vinnytsia вінниця винница',
  'poltava полтава chernivtsi чернівці черновцы ternopil тернопіль тернополь lutsk луцьк луцк',
  'rivne рівне ровно zhytomyr житомир cherkasy черкаси черкассы sumy суми сумы',
  'chernihiv чернігів чернигов mykolaiv миколаїв николаев kherson херсон uzhhorod ужгород',
  'khmelnytskyi хмельницький хмельницкий kropyvnytskyi кропивницький кропивницкий',
  'warsaw warszawa варшава krakow kraków краків краков wroclaw wrocław вроцлав',
  'gdansk gdańsk гданськ гданьск poznan poznań познань lodz łódź лодзь',
]);

const isKindWord = (word: string | undefined): boolean => BUSINESS_KIND_WORDS.has(word ?? '');

/**
 * The name, and without a leading or trailing kind word when two words or more remain
 * (`Bright Teeth Clinic` at `brightteeth`). One remaining word is not enough: `Rival Clinic`
 * must not claim every host called `rival`.
 */
function kindVariants(words: readonly string[]): (readonly string[])[] {
  const variants = [words];
  if (words.length > 2) {
    if (isKindWord(words[0])) variants.push(words.slice(1));
    if (isKindWord(words.at(-1))) variants.push(words.slice(0, -1));
  }
  return variants;
}

/** Not only kind words, and long enough: a single short word is too common to be anyone's. */
function isDistinctive(words: readonly string[]): boolean {
  if (words.every(isKindWord)) return false;
  const length = Array.from(words.join('')).length;
  return length >= (words.length === 1 ? MIN_SINGLE_WORD_LENGTH : MIN_JOINED_NAME_LENGTH);
}

/** The ways an address may spell a name: a bracketed note and a trailing city may be left off. */
function labelSpellings(name: string): string[] {
  const bases = [name, name.replace(BRACKETED, ' ')].map(wordsOf);
  const withoutCity = bases
    .filter((words) => words.length > 1 && CITY_WORDS.has(words.at(-1) ?? ''))
    .map((words) => words.slice(0, -1));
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
