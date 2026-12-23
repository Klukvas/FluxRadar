// What a customer without a subscription sees: the plans, the renewal terms next to
// the price, the consent to start at once, and the way into the payment page.

import { useState } from 'react';

import { Button, Checkbox, Panel } from '../components';
import { INTL_LOCALES, type Language } from '../i18n';
import type {
  SubscriptionBillingPeriod,
  SubscriptionOffers,
  SubscriptionTierOffer,
  SubscriptionView,
} from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';

export function formatUsd(cents: number, language: Language): string {
  return new Intl.NumberFormat(INTL_LOCALES[language], {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

export function offerPrice(
  offer: SubscriptionTierOffer,
  period: SubscriptionBillingPeriod,
): number {
  return period === 'month' ? offer.priceMonthlyCents : offer.priceAnnualCents;
}

export function isOffered(
  offer: SubscriptionTierOffer,
  period: SubscriptionBillingPeriod,
): boolean {
  return period === 'month' ? offer.availableMonthly : offer.availableAnnual;
}

export function PlanPicker(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly offers: SubscriptionOffers | null;
  readonly terms: SubscriptionView['terms'];
  readonly busy: boolean;
  readonly onSubscribe: (
    tier: SubscriptionTierOffer['tier'],
    period: SubscriptionBillingPeriod,
  ) => void;
}) {
  const { copy, language, offers } = props;
  const [period, setPeriod] = useState<SubscriptionBillingPeriod>('month');
  const [tier, setTier] = useState<SubscriptionTierOffer['tier'] | null>(null);
  const [consented, setConsented] = useState(false);

  const available = offers?.tiers.filter((offer) => isOffered(offer, period)) ?? [];
  const chosen = available.find((offer) => offer.tier === tier) ?? null;
  const anyOffered =
    offers?.tiers.some((offer) => offer.availableMonthly || offer.availableAnnual) === true;
  if (!anyOffered)
    return (
      <Panel>
        <p role="status">{copy.unavailable}</p>
      </Panel>
    );

  return (
    <Panel title={copy.plansTitle}>
      <div className="subscription-periods" role="radiogroup" aria-label={copy.periodLabel}>
        {(['month', 'year'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={period === value}
            className="subscription-period"
            data-active={period === value}
            onClick={() => setPeriod(value)}
          >
            {copy.periodNames[value]}
          </button>
        ))}
      </div>
      <ul className="subscription-plans">
        {available.map((offer) => (
          <li key={offer.tier} className="subscription-plan" data-chosen={offer.tier === tier}>
            <strong>{offer.tier}</strong>
            <span className="technical">
              {copy.price(formatUsd(offerPrice(offer, period), language), period)}
            </span>
            <span>
              {copy.tierLimits({
                sites: offer.siteLimit,
                questions: offer.questionLimit,
                weekly: offer.weeklyQuestions,
              })}
            </span>
            <Button
              variant={offer.tier === tier ? 'primary' : 'default'}
              aria-label={`${offer.tier}: ${copy.choosePlan}`}
              onClick={() => setTier(offer.tier)}
            >
              {offer.tier === tier ? copy.chosenPlan : copy.choosePlan}
            </Button>
          </li>
        ))}
      </ul>
      {chosen !== null ? (
        <form
          className="subscription-terms stack"
          onSubmit={(event) => {
            event.preventDefault();
            props.onSubscribe(chosen.tier, period);
          }}
        >
          <h3 className="section-heading">{copy.termsTitle}</h3>
          <p>{copy.terms(formatUsd(offerPrice(chosen, period), language), period)}</p>
          <p>{copy.cancelTerms}</p>
          <p>{copy.refundTerms}</p>
          <p className="muted">{copy.currencyNote}</p>
          <Checkbox label={copy.expressConsent} checked={consented} onChange={setConsented} />
          <div className="button-row">
            <Button type="submit" variant="primary" disabled={props.busy || !consented}>
              {copy.subscribe}
            </Button>
          </div>
        </form>
      ) : null}
    </Panel>
  );
}
