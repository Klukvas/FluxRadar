import { useContext } from 'react';

import type { Language } from './i18n';
import { estimateDateSuffix } from './monitoring-price-format';
import { approximateUah, paymentTrustCopy } from './payment-trust';
import { BASIC_PRICE } from './tariff-prices';
import { UahEstimateDateContext } from './use-monitoring-offers';

export function PaymentTrust({ language, basicPrice }: { language: Language; basicPrice?: string }) {
  const estimate = basicPrice === BASIC_PRICE ? approximateUah(language, 'Basic') : null;
  const estimateDate = useContext(UahEstimateDateContext);
  return (
    <p className="payment-trust">
      {estimate && (
        <span className="price-estimate">
          {estimate}
          {estimateDateSuffix(estimateDate, language)}
        </span>
      )}
      {paymentTrustCopy[language]}
    </p>
  );
}
