// The stand-in a monitoring screen has until the package that owns it ships.
// Each placeholder file re-exports a named screen built from this, so the later
// package replaces that one file and nothing that imports it changes.

import { EmptyState, Window } from '../components';
import type { Language } from '../i18n';
import '../styles/monitoring-base.css';

const COPY: Readonly<Record<Language, { title: string; body: string }>> = {
  en: {
    title: 'Coming soon',
    body: 'This part of monitoring is being prepared and is not available yet.',
  },
  uk: {
    title: 'Скоро',
    body: 'Цю частину моніторингу ще готуємо, вона поки недоступна.',
  },
  ru: {
    title: 'Скоро',
    body: 'Эту часть мониторинга ещё готовим, она пока недоступна.',
  },
};

export function PlaceholderScreen(props: {
  readonly language: Language;
  readonly windowTitle: Readonly<Record<Language, string>>;
}) {
  const copy = COPY[props.language];
  return (
    <Window title={props.windowTitle[props.language]} className="monitoring-window">
      <EmptyState title={copy.title} description={copy.body} />
    </Window>
  );
}
