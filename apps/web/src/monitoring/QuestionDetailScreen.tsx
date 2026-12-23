// Placeholder: replaced by the package that builds this screen.

import type { Language } from '../i18n';
import { PlaceholderScreen } from './PlaceholderScreen';

const TITLE = { en: 'Question', uk: 'Запитання', ru: 'Вопрос' } as const;

export function QuestionDetailScreen(props: {
  readonly language: Language;
  readonly siteId: string;
  readonly questionId: string;
}) {
  return <PlaceholderScreen language={props.language} windowTitle={TITLE} />;
}
