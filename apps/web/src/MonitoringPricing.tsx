// The monitoring tiers, shown on the pricing page and on the monitoring landing. It draws
// nothing until the offer is read, so the prerendered page and the page with monitoring off
// stay as they were. Every number on it comes from the offer.

import { Fragment, useId, useState } from 'react';

import type { Language } from './i18n';
import { isOffered, offerPrice } from './monitoring/SubscriptionPlanPicker';
import type { SubscriptionBillingPeriod } from './monitoring/subscription-api';
import {
  approximateParts,
  hasTwoMonthsFree,
  listPrice,
  monthlyEquivalentCents,
} from './monitoring-price-format';
import { monitoringPricingCopy, type MonitoringPricingCopy } from './monitoring-pricing-copy';
import { publicPagePath } from './public-page-routing';
import {
  useMonitoringOffers,
  type MonitoringOffers,
  type MonitoringTierOffer,
} from './use-monitoring-offers';
import './styles/monitoring-public.css';

const SUBSCRIPTION_PATH = '/monitoring/subscription';
const LANDING_PATH = '/monitoring/ai-visibility';
const SNAPSHOT_PATH = '/monitoring/snapshot';
const PERIODS = ['month', 'year'] as const;
/** The block's heading, which the landing also links to. */
export const MONITORING_OFFER_TITLE_ID = 'monitoring-offer-title';

interface MonitoringPricingProps {
  readonly language: Language;
  /** The landing is where "how it works" leads, so it does not link to itself. */
  readonly showLandingLink?: boolean;
}

export function MonitoringPricing(props: MonitoringPricingProps) {
  const offers = useMonitoringOffers();
  return offers === null ? null : <MonitoringPricingBlock {...props} offers={offers} />;
}

interface CardProps {
  readonly language: Language;
  readonly copy: MonitoringPricingCopy;
  readonly offers: MonitoringOffers;
  readonly tier: MonitoringTierOffer;
  readonly period: SubscriptionBillingPeriod;
}

function featureLines(copy: MonitoringPricingCopy, tier: MonitoringTierOffer): readonly string[] {
  return [
    copy.sites(tier.siteLimit),
    copy.questions(tier.questionLimit),
    copy.weekly(tier.weeklyQuestions),
    ...(tier.monthlyRotationQuestions > 0
      ? [copy.monthlyRotation(tier.monthlyRotationQuestions)]
      : []),
    ...(tier.claudeQuestions > 0 ? [copy.claude(tier.claudeQuestions)] : []),
    copy.competitors(tier.competitorLimit),
    copy.scan(tier.scanPlan),
    copy.report[tier.report],
  ];
}

function Approximation({ parts }: { readonly parts: readonly string[] }) {
  if (parts.length === 0) return null;
  return (
    <span className="monitoring-offer__approx">
      {parts.map((part) => (
        <Fragment key={part}>
          <span className="monitoring-offer__approx-part">{part}</span>{' '}
        </Fragment>
      ))}
    </span>
  );
}

/**
 * A sentence with its amount kept on one line. A no-break space would do that too, but the
 * monospace font draws it double width beside the sentence's own spaces.
 */
function WithUnbrokenAmount(props: { readonly sentence: string; readonly amount: string }) {
  const [before, ...after] = props.sentence.split(props.amount);
  return (
    <>
      {before}
      <span className="monitoring-offer__amount">{props.amount}</span>
      {after.join(props.amount)}
    </>
  );
}

/** Extra sites are sold on the Agency plan only, in the period the card shows. */
function ExtraSiteLine({ language, copy, offers, tier, period }: CardProps) {
  const extra = offers.extraSite;
  const isSold = period === 'month' ? extra.availableMonthly : extra.availableAnnual;
  if (tier.tier !== 'Agency' || !isSold) return null;
  const cents = period === 'month' ? extra.priceMonthlyCents : extra.priceAnnualCents;
  const amount = listPrice(cents, language);
  return (
    <p className="home__plan-limits">
      <WithUnbrokenAmount sentence={copy.extraSite(amount, period)} amount={amount} />
      <Approximation parts={approximateParts(cents, offers.fx, language)} />
    </p>
  );
}

function TierCard(props: CardProps) {
  const { language, copy, offers, tier, period } = props;
  const cents = offerPrice(tier, period);
  const monthly = listPrice(monthlyEquivalentCents(cents), language);
  return (
    <li className="home__plan monitoring-offer__card">
      <h3>{tier.tier}</h3>
      <p className="monitoring-offer__price">
        <span className="home__price">{listPrice(cents, language)}</span>{' '}
        <span>{copy.periodUnit[period]}</span>
      </p>
      <Approximation parts={approximateParts(cents, offers.fx, language)} />
      {period === 'year' ? (
        <p>
          <WithUnbrokenAmount sentence={copy.monthlyEquivalent(monthly)} amount={monthly} />
        </p>
      ) : null}
      {period === 'year' && hasTwoMonthsFree(tier) ? (
        <span className="home__plan-badge">{copy.twoMonthsFree}</span>
      ) : null}
      <ul className="home__plan-checks">
        {featureLines(copy, tier).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <ExtraSiteLine {...props} />
      <a
        className="button button--default monitoring-offer__cta"
        href={`${SUBSCRIPTION_PATH}?lang=${language}`}
      >
        {copy.choose(tier.tier)}
      </a>
    </li>
  );
}

function PeriodSwitch(props: {
  readonly copy: MonitoringPricingCopy;
  readonly periods: readonly SubscriptionBillingPeriod[];
  readonly period: SubscriptionBillingPeriod;
  readonly onChoose: (period: SubscriptionBillingPeriod) => void;
}) {
  const name = useId();
  return (
    <div
      className="monitoring-offer__periods"
      role="radiogroup"
      aria-label={props.copy.periodLabel}
    >
      {props.periods.map((period) => (
        <label key={period} className="monitoring-offer__period">
          <input
            type="radio"
            name={name}
            value={period}
            checked={props.period === period}
            onChange={() => props.onChoose(period)}
          />
          {props.copy.periodNames[period]}
        </label>
      ))}
    </div>
  );
}

function Terms({
  language,
  showLandingLink,
  offers,
}: MonitoringPricingProps & { readonly offers: MonitoringOffers }) {
  const copy = monitoringPricingCopy[language];
  return (
    <div className="home__pricing-notes monitoring-offer__terms">
      <p className="home__pricing-note">{copy.currencyNote}</p>
      <h3>{copy.termsTitle}</h3>
      <ul>
        <li>{copy.renews}</li>
        <li>{copy.cancel}</li>
        <li>{copy.refundMonthly}</li>
        <li>{copy.refundAnnual}</li>
        <li>{copy.upgrade}</li>
        <li>{copy.downgrade}</li>
      </ul>
      {offers.snapshotAvailable === true ? (
        <>
          <p className="home__pricing-note">{copy.snapshot}</p>
          <a
            className="button button--default monitoring-offer__cta"
            href={`${SNAPSHOT_PATH}?lang=${language}`}
          >
            {copy.snapshotLink}
          </a>
        </>
      ) : null}
      <p className="home__pricing-links">
        <a href={publicPagePath('terms', language) + '#terms-paid'}>{copy.termsLink}</a>
        {showLandingLink === false ? null : (
          <a href={`${LANDING_PATH}?lang=${language}`}>{copy.howItWorks}</a>
        )}
      </p>
    </div>
  );
}

/** The block for an offer that has already been read and has something to sell. */
export function MonitoringPricingBlock(
  props: MonitoringPricingProps & { readonly offers: MonitoringOffers },
) {
  const { language, offers } = props;
  const copy = monitoringPricingCopy[language];
  const [chosen, setChosen] = useState<SubscriptionBillingPeriod>('month');
  const periods = PERIODS.filter((period) => offers.tiers.some((tier) => isOffered(tier, period)));
  const period = periods.includes(chosen) ? chosen : (periods[0] ?? 'month');
  return (
    <section className="monitoring-offer" aria-labelledby={MONITORING_OFFER_TITLE_ID}>
      <div className="monitoring-offer__head">
        <h2 id={MONITORING_OFFER_TITLE_ID}>{copy.heading}</h2>
        <p>{copy.lead}</p>
        {periods.length < 2 ? null : (
          <PeriodSwitch copy={copy} periods={periods} period={period} onChoose={setChosen} />
        )}
      </div>
      <ul className="home__pricing-grid monitoring-offer__cards">
        {offers.tiers
          .filter((tier) => isOffered(tier, period))
          .map((tier) => (
            <TierCard
              key={tier.tier}
              language={language}
              copy={copy}
              offers={offers}
              tier={tier}
              period={period}
            />
          ))}
      </ul>
      <Terms {...props} />
    </section>
  );
}
