// Placeholder: replaced by the package that builds this screen.

import type { Language } from '../i18n';
import { PlaceholderScreen } from './PlaceholderScreen';

const TITLE = { en: 'Questions', uk: 'Запитання', ru: 'Вопросы' } as const;

export function QuestionsScreen(props: { readonly language: Language; readonly siteId: string }) {
  return <PlaceholderScreen language={props.language} windowTitle={TITLE} />;
}
