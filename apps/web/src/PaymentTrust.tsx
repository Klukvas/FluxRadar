import type { Language } from './i18n';
import { approximateUah, paymentTrustCopy } from './payment-trust';
import { BASIC_PRICE } from './tariff-prices';

export function PaymentTrust({ language, basicPrice }: { language: Language; basicPrice?: string }) {
  const estimate = basicPrice === BASIC_PRICE ? approximateUah(language, 'Basic') : null;
  return (
    <p className="payment-trust">
      {estimate && <span className="price-estimate">{estimate}</span>}
      {paymentTrustCopy[language]}
    </p>
  );
}
