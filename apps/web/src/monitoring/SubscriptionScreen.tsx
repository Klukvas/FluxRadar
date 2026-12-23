// Placeholder: replaced by the package that builds this screen.

import type { Language } from '../i18n';
import { PlaceholderScreen } from './PlaceholderScreen';

const TITLE = { en: 'Subscription', uk: 'Підписка', ru: 'Подписка' } as const;

export function SubscriptionScreen(props: { readonly language: Language }) {
  return <PlaceholderScreen language={props.language} windowTitle={TITLE} />;
}
