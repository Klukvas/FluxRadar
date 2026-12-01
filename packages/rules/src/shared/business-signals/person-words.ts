// Headings that introduce people or proof rather than the business: a team,
// masters, barbers, doctors, partners, clients' reviews, the press. And the
// shape of a person's name on a card.

/** After a Cyrillic stem: not a letter, and not a hyphenated compound («Майстер-класи»). */
const END = '(?![\\p{L}]|-\\p{L})';
const START = '(?<![\\p{L}])';

/**
 * Cyrillic stems take only the plural or genitive forms — «Наші партнери»,
 * «Відгуки клієнтів» — never «Клієнтам», «Партнерам» or «Майстерня краси».
 * English needs whole phrases — "Our team", "Testimonials", "What people say"
 * — not "Team Fitness", "Guest House", "Express Flowers". A heading that is
 * just "Team" counts.
 */
const PERSON_OR_PROOF_HEADING = new RegExp(
  [
    `${START}(?:команд[аиуі]|командою)${END}`,
    // Plural, genitive, dative and instrumental forms, so a contact verb's
    // object counts too: «Зв'яжіться з нашими майстрами», «Напишіть нашим лікарям».
    `${START}(?:майстр(?:и|ів|ам|ами)|майстер|мастера|мастеров|мастерам|мастерами)${END}`,
    `${START}(?:лікар(?:і|ів|ям|ями)?|врач(?:и|ей|ам|ами)?|стоматолог(?:и|ів|ы|ов)?)${END}`,
    `${START}(?:спеціаліст(?:и|ів)|специалист(?:ы|ов)|фахівц\\p{L}*|експерт(?:и|ів)|эксперт(?:ы|ов))${END}`,
    `${START}(?:тренер(?:и|ів|ы|ов|ам|ами)?)${END}`,
    // Person forms only: «Барбершоп» and «Стилістика» are businesses, not people.
    `${START}(?:барбер(?:и|ів|ы|ов|а|ам|ами)?|стиліст(?:и|ів|а|ам|ами)?|стилист(?:ы|ов|а|ам|ами)?)${END}`,
    `${START}(?:викладач\\p{L}*|преподават\\p{L}*|колектив\\p{L}*|коллектив\\p{L}*)`,
    // Nominative plural only: «Для клієнтів», «Партнерам» address the reader.
    `${START}(?:партн[её]р(?:и|ы)|клієнти|клиенты)${END}`,
    `${START}наш\\p{L}*\\s+(?:партн[её]р|клієнт|клиент)`,
    `${START}(?:бренди|брендів|бренды|брендов|автор(?:и|ів|ы|ов|а)?)${END}`,
    `${START}(?:менеджер(?:и|ы|ів|ов|а|ам|ами)?|директор(?:и|а|ы|ів|ов)?|засновни\\p{L}*|основател\\p{L}*)${END}`,
    `${START}(?:адміністратор(?:и|ів)?|администратор(?:ы|ов)?)${END}`,
    'відгук|отзыв|довіря|доверя|пишуть|пишут|кажуть|говорят|рекоменд',
    '(?<![a-z])(?:reviews|testimonials?|partners|clients|byline|written\\s+by|recommended)(?![a-z])',
    '(?<![a-z])(?:team\\s+members?|(?:the|our)\\s+team|guest\\s+(?:author|post|writer))(?![a-z])',
    '(?<![a-z])(?:meet\\s+)?(?:our|the)\\s+(?:barbers|stylists|teachers|trainers|instructors|coaches|dentists|doctors|therapists|lawyers|attorneys|founders|owners|specialists|masters|artists|experts)(?![a-z])',
    '(?<![a-z])our\\s+(?:people|staff|experts|doctors|masters|trainers|partners|clients)(?![a-z])',
    '(?<![a-z])(?:what\\s+(?:our\\s+)?(?:people|clients|customers)\\s+say|trusted\\s+by|as\\s+seen\\s+in|in\\s+the\\s+press)(?![a-z])',
    '(?<![a-z])(?:managers?|directors?|founders?|ceos?|staff)(?![a-z])',
    '(?<![a-z])(?:stylists|barbers|doctors|dentists|therapists|trainers|instructors|coaches)(?![a-z])',
    // A heading that is just "Team"; headings are joined with " · ".
    '(?:^|·\\s*)team\\s*(?:·|$)',
  ].join('|'),
  'iu',
);

/** Whether headings over the link name people or proof rather than the business. */
export function isPersonHeading(headings: string): boolean {
  return PERSON_OR_PROOF_HEADING.test(headings);
}

/** Words a block title uses for contacts and social links, never a person's name. */
const CONTACT_OR_SOCIAL =
  /(?:контакт|соц|мереж|сет[иь]|напиш|зв['’ʼ]яз|связ|телефон|адрес|instagram|facebook|telegram|viber|whatsapp|contact|social|follow|write|call)/iu;
const MAX_NAME_WORDS = 3;

/**
 * Whether a card title reads as a person's name: one to three capitalised
 * words with no contact or social vocabulary — «Олег», «Олег Петренко», not
 * «Контакти», «Ми в соцмережах» or «Напишіть нам».
 */
export function looksLikePersonName(text: string): boolean {
  const words = text.trim().split(/\s+/u);
  if (words.length === 0 || words.length > MAX_NAME_WORDS || CONTACT_OR_SOCIAL.test(text))
    return false;
  return words.every((word) => /^\p{Lu}[\p{L}'’ʼ.-]*$/u.test(word));
}

/** A heading that names a block as the business's contacts or social links. */
const OWNER_SECTION =
  /(?:контакт|соцмереж|соцсет|соц\.\s*мереж|напиш|зв['’ʼ]яж|связ|слідку|стежте|следите|підписуй|подписыв|contact|social|follow|find\s+us|write\s+to\s+us|get\s+in\s+touch)/iu;

export function isOwnerSectionHeading(text: string): boolean {
  return OWNER_SECTION.test(text);
}
