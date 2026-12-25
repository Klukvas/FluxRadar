// The words of the subscription screen and its downgrade dialog, in every
// interface language. The shape is in subscription-copy-types.ts, one file per language.

import type { Language } from '../i18n';
import { EN } from './subscription-copy-en';
import { RU } from './subscription-copy-ru';
import type { SubscriptionCopy } from './subscription-copy-types';
import { UK } from './subscription-copy-uk';

export type { SubscriptionCopy } from './subscription-copy-types';

export const subscriptionCopy: Readonly<Record<Language, SubscriptionCopy>> = {
  en: EN,
  uk: UK,
  ru: RU,
};
