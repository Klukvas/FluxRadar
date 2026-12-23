// Placeholder: replaced by the package that builds this screen.

import type { Language } from '../i18n';
import { PlaceholderScreen } from './PlaceholderScreen';

const TITLE = { en: 'Site visibility', uk: 'Видимість сайту', ru: 'Видимость сайта' } as const;

export function SiteDashboard(props: { readonly language: Language; readonly siteId: string }) {
  return <PlaceholderScreen language={props.language} windowTitle={TITLE} />;
}
