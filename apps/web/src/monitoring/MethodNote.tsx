// The method line under the dashboard heading, with the way to the full methodology.

import type { Language } from '../i18n';
import { methodNoteCopy } from './method-note-copy';
import '../styles/monitoring-public.css';

export function MethodNote({ language }: { readonly language: Language }) {
  const copy = methodNoteCopy[language];
  return (
    <p className="method-note">
      {copy.statement} <a href={`/monitoring/ai-visibility?lang=${language}#method`}>{copy.link}</a>
    </p>
  );
}
