// Placeholder: replaced by the package that builds this screen.

import type { Language } from '../i18n';
import { PlaceholderScreen } from './PlaceholderScreen';

const TITLE = { en: 'Notifications', uk: 'Сповіщення', ru: 'Уведомления' } as const;

export function NotificationSettingsScreen(props: { readonly language: Language }) {
  return <PlaceholderScreen language={props.language} windowTitle={TITLE} />;
}
