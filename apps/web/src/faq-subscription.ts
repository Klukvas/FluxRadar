// "Is this a subscription?" is answered "no" while only one-time scans are sold. Once /faq
// also knows monitoring is on sale, the answer has to cover the subscription too.

import type { FaqEntry } from './faq-copy';
import type { Language } from './i18n';
import { pricingPageCopy } from './pricing-page-copy';

/** The answer /faq gives to one entry, as it is true for what is on sale. */
export function faqAnswer(
  entry: FaqEntry,
  language: Language,
  sellsMonitoring: boolean,
): readonly string[] {
  const { question, answer, faqLastParagraph } = pricingPageCopy[language].monitoringSubscription;
  if (!sellsMonitoring || entry.question !== question) return entry.answer;
  return [...answer.slice(0, -1), faqLastParagraph];
}
