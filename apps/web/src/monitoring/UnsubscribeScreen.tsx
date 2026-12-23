// Placeholder: replaced by the package that builds this screen.

import type { Language } from '../i18n';
import { PlaceholderScreen } from './PlaceholderScreen';

const TITLE = { en: 'Unsubscribe', uk: 'Відписка', ru: 'Отписка' } as const;

export function UnsubscribeScreen(props: { readonly language: Language }) {
  return <PlaceholderScreen language={props.language} windowTitle={TITLE} />;
}
