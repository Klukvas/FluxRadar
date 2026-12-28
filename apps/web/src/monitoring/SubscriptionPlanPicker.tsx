// What a customer without a live subscription sees: the plans with their prices, the
// renewal terms next to the price, the consent to start at once, and the way into the
// payment page. Also the "subscribe again" block under an ended subscription.

import { useState } from 'react';

import { Checkbox } from '../components';
import type { Language } from '../i18n';
import { publicPagePath } from '../public-page-routing';
import { PLANS_HEADING_ID, controlId } from './subscription-ids';
import { approximateLocalAmount, formatUsd } from './subscription-money';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { SubscriptionPanel } from './SubscriptionPanel';
import { problemFor, type Feedback } from './subscription-problems';
import type {
  SubscriptionBillingPeriod,
  SubscriptionOffers,
  SubscriptionTierOffer,
  SubscriptionView,
} from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';
import { NOTICE_PROVIDERS } from './subscription-copy-providers';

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

/** "790 USD per year" and, for a reader with local money, the rough amount under it. */
export function PriceLines(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly cents: number;
  readonly period: SubscriptionBillingPeriod;
}) {
  const approximate = approximateLocalAmount(props.cents, props.language);
  return (
    <>
      <span className="technical">
        {props.copy.price(formatUsd(props.cents, props.language), props.period)}
      </span>
      {approximate === null ? null : (
        <span className="muted subscription-plan__approx">
          {props.copy.approximateLocal(approximate)}
        </span>
      )}
    </>
  );
}

/** What continuing to payment sends to which AI service, next to the button that does it. */
function AiProcessingNotice(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
}) {
  const { copy, language } = props;
  const services = new Intl.ListFormat(language).format(
    NOTICE_PROVIDERS.map((provider) => copy.aiServiceNames[provider]),
  );
  return (
    <p className="subscription-ai-notice">
      {copy.aiNoticeQuestions(services)} {copy.aiNoticeSiteData}{' '}
      <a href={publicPagePath('privacy', language)} target="_blank" rel="noopener noreferrer">
        {copy.aiPrivacyLink}
        <span className="sr-only"> ({copy.aiPrivacyNewTab})</span>
      </a>
    </p>
  );
}

export function PlanPicker(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly offers: SubscriptionOffers | null;
  readonly offersFailed: boolean;
  readonly onRetryOffers: () => void;
  readonly terms: SubscriptionView['terms'];
  readonly busy: boolean;
  readonly resubscribe: boolean;
  readonly feedback: Feedback;
  readonly onSubscribe: (
    tier: SubscriptionTierOffer['tier'],
    period: SubscriptionBillingPeriod,
  ) => void;
}) {
  const { copy, language, offers } = props;
  const [period, setPeriod] = useState<SubscriptionBillingPeriod>('month');
  const [tier, setTier] = useState<SubscriptionTierOffer['tier'] | null>(null);
  const [consented, setConsented] = useState(false);
  const title = props.resubscribe ? copy.resubscribeTitle : copy.plansTitle;

  if (props.offersFailed) {
    return (
      <SubscriptionPanel title={title} headingId={PLANS_HEADING_ID}>
        <p role="alert">{copy.offersFailed}</p>
        <div className="button-row">
          <SubscriptionButton onClick={props.onRetryOffers}>{copy.retry}</SubscriptionButton>
        </div>
      </SubscriptionPanel>
    );
  }
  const available = offers?.tiers.filter((offer) => isOffered(offer, period)) ?? [];
  const chosen = available.find((offer) => offer.tier === tier) ?? null;
  const anyOffered =
    offers?.tiers.some((offer) => offer.availableMonthly || offer.availableAnnual) === true;
  if (!anyOffered)
    return (
      <SubscriptionPanel>
        <p role="status">{copy.unavailable}</p>
      </SubscriptionPanel>
    );
  const problem = problemFor(props.feedback, 'checkout');

  return (
    <SubscriptionPanel title={title} headingId={PLANS_HEADING_ID}>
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
            <PriceLines
              copy={copy}
              language={language}
              cents={offerPrice(offer, period)}
              period={period}
            />
            <span>
              {copy.tierLimits({
                sites: offer.siteLimit,
                questions: offer.questionLimit,
                weekly: offer.weeklyQuestions,
              })}
            </span>
            {offer.tier === tier ? (
              <span className="subscription-plan__chosen">{copy.chosenPlan}</span>
            ) : null}
            <SubscriptionButton
              variant={offer.tier === tier ? 'primary' : 'default'}
              label={`${offer.tier}: ${copy.choosePlan}`}
              pressed={offer.tier === tier}
              onClick={() => setTier(offer.tier)}
            >
              {copy.choosePlan}
            </SubscriptionButton>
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
          <h4 className="section-heading">{copy.termsTitle}</h4>
          <p>{copy.terms(formatUsd(offerPrice(chosen, period), language), period)}</p>
          <p>{copy.cancelTerms}</p>
          <p>{props.resubscribe ? copy.refundTermsAgain : copy.refundTerms}</p>
          <p className="muted">{copy.currencyNote}</p>
          <Checkbox label={copy.expressConsent} checked={consented} onChange={setConsented} />
          <AiProcessingNotice copy={copy} language={language} />
          {problem === null ? null : (
            <SubscriptionAlert
              message={problem}
              dismissLabel={copy.dismiss}
              onDismiss={props.feedback.onDismissProblem}
            />
          )}
          <div className="button-row">
            <SubscriptionButton
              id={controlId('subscribe')}
              type="submit"
              variant="primary"
              disabled={props.busy || !consented}
            >
              {copy.subscribe}
            </SubscriptionButton>
          </div>
        </form>
      ) : null}
    </SubscriptionPanel>
  );
}
