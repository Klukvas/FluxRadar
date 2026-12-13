import { geoAuditCopy } from './geo-audit-copy';
import type { Language } from './i18n';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';

export function BuyerPageLinks({
  language,
  separator = ' ',
}: {
  language: Language;
  separator?: string;
}) {
  return (
    <>
      <a href={publicPagePath('pricing', language)}>{pricingPageCopy[language].link}</a>
      {separator}
      <a href={publicPagePath('geoAudit', language)}>{geoAuditCopy[language].link}</a>
      {separator}
    </>
  );
}
