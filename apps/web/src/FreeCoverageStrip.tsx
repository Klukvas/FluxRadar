// A bar under a Free score showing how small a part of the full audit the Free
// check covered. Neutral on purpose: the unchecked rest is "not checked", not
// "lost" or "failed" (D-237).

import { freeCoverageCopy } from './free-coverage';
import type { Language } from './i18n';

export function FreeCoverageStrip(props: { checked: number; total: number; language: Language }) {
  const { checked, total, language } = props;
  if (total <= 0 || checked >= total) return null;
  const t = freeCoverageCopy[language];
  // At least a sliver, so a check that ran is never drawn as nothing.
  const percent = Math.max((checked / total) * 100, 1);
  return (
    <div className="free-coverage" data-free-coverage>
      <div className="free-coverage__bar" role="img" aria-label={t.barLabel(checked, total)}>
        <span className="free-coverage__checked" style={{ width: `${percent}%` }} />
      </div>
      <p className="free-coverage__line">{t.line(total, checked, total - checked)}</p>
    </div>
  );
}
