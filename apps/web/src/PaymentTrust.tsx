import { useContext } from 'react';

import type { Language } from './i18n';
import { estimateDateSuffix } from './monitoring-price-format';
import { approximateUah, paymentTrustCopy } from './payment-trust';
import { pricingPageCopy } from './pricing-page-copy';
import { BASIC_PRICE } from './tariff-prices';
import { UahEstimateDateContext } from './use-monitoring-offers';

export function PaymentTrust({
  language,
  basicPrice,
}: {
  language: Language;
  basicPrice?: string;
}) {
  const estimate = basicPrice === BASIC_PRICE ? approximateUah(language, 'Basic') : null;
  // A date is provided only once /pricing also sells the subscription, where "one-time
  // payment" holds for the two reports and no longer for everything on the page. With a
  // `basicPrice` the line sits in the Basic dialog, which is about that one report.
  const estimateDate = useContext(UahEstimateDateContext);
  const trust =
    estimateDate === null || basicPrice !== undefined
      ? paymentTrustCopy[language]
      : pricingPageCopy[language].reportsPaymentTrust;
  return (
    <p className="payment-trust">
      {estimate && (
        <span className="price-estimate">
          {estimate}
          {estimateDateSuffix(estimateDate, language)}
        </span>
      )}
      {trust}
    </p>
  );
}
