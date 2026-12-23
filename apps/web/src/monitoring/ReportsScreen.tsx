// Placeholder: replaced by the package that builds this screen.

import type { Language } from '../i18n';
import { PlaceholderScreen } from './PlaceholderScreen';

const TITLE = { en: 'Monthly reports', uk: 'Місячні звіти', ru: 'Месячные отчёты' } as const;

export function ReportsScreen(props: { readonly language: Language; readonly siteId: string }) {
  return <PlaceholderScreen language={props.language} windowTitle={TITLE} />;
}
