import { aboutCopy } from './about-copy';
import type { Language } from './i18n';
import { publicPagePath } from './public-page-routing';

export function OperatorFooter({ language }: { language: Language }) {
  const t = aboutCopy[language];
  return (
    <span className="operator-footer">
      {t.operator} · <a href={publicPagePath('about', language)}>{t.title}</a>
    </span>
  );
}
