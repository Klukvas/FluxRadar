// Extra sites of an Agency plan. With no add-on yet the first purchase goes through a
// checkout of its own (kind `extra-sites`); once the add-on exists its number is
// changed in place. Nothing here is shown while the plan is not an active Agency plan.

import { useState } from 'react';

import { Checkbox, Field } from '../components';
import type { Language } from '../i18n';
import type { CurrentActions } from './subscription-actions';
import type {
  SubscriptionBillingPeriod,
  SubscriptionDetails,
  SubscriptionOffers,
} from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';
import { controlId, regionId } from './subscription-ids';
import { formatUsd } from './subscription-money';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { SubscriptionPanel } from './SubscriptionPanel';
import { outcomeFor, problemFor, type Feedback } from './subscription-problems';

const MAX_EXTRA_SITES = 50;

/** Whether an add-on subscription exists whose number can be changed. */
export function hasExtraSitesAddon(details: SubscriptionDetails): boolean {
  return (
    details.addonStatus !== null &&
    details.addonStatus !== 'canceled' &&
    details.addonStatus !== 'held'
  );
}

function unitPriceCents(
  offers: SubscriptionOffers,
  period: SubscriptionBillingPeriod,
): number | null {
  const { extraSite } = offers;
  if (period === 'month') return extraSite.availableMonthly ? extraSite.priceMonthlyCents : null;
  return extraSite.availableAnnual ? extraSite.priceAnnualCents : null;
}

function clampUnits(raw: string, minimum: number): number {
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? minimum : Math.min(MAX_EXTRA_SITES, Math.max(minimum, parsed));
}

function ChangeUnits(props: {
  readonly copy: SubscriptionCopy;
  readonly details: SubscriptionDetails;
  readonly busy: boolean;
  readonly result: string | null;
  readonly actions: CurrentActions;
}) {
  const { copy, details } = props;
  const current = details.pendingExtraSiteUnits ?? details.extraSiteUnits;
  const [units, setUnits] = useState(current);
  return (
    <>
      <p>{copy.extraSitesCurrent(details.extraSiteUnits)}</p>
      {props.result === null && details.pendingExtraSiteUnits !== null ? (
        <p role="status">
          {details.pendingExtraSiteUnits === 0
            ? copy.extraSitesEnding
            : copy.extraSitesPending(details.pendingExtraSiteUnits)}
        </p>
      ) : null}
      <form
        className="subscription-change"
        onSubmit={(event) => {
          event.preventDefault();
          props.actions.setExtraSites(units);
        }}
      >
        <Field
          label={copy.extraSitesLabel}
          type="number"
          inputMode="numeric"
          technical
          value={String(units)}
          onChange={(value) => setUnits(clampUnits(value, 0))}
        />
        <SubscriptionButton
          id={controlId('extra-apply')}
          type="submit"
          disabled={props.busy || units === current}
        >
          {copy.extraSitesApply}
        </SubscriptionButton>
      </form>
    </>
  );
}

function BuyFirstUnits(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly unitCents: number;
  readonly busy: boolean;
  readonly actions: CurrentActions;
}) {
  const { copy, language, details } = props;
  const [units, setUnits] = useState(1);
  const [consented, setConsented] = useState(false);
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        props.actions.buyExtraSites(units);
      }}
    >
      <p>{copy.extraSitesNone}</p>
      <Field
        label={copy.extraSitesAddLabel}
        type="number"
        inputMode="numeric"
        technical
        value={String(units)}
        onChange={(value) => setUnits(clampUnits(value, 1))}
      />
      <p>
        {copy.extraSitesTerms(formatUsd(props.unitCents * units, language), details.billingPeriod)}
      </p>
      <Checkbox label={copy.expressConsent} checked={consented} onChange={setConsented} />
      <div className="button-row">
        <SubscriptionButton
          id={controlId('extra-buy')}
          type="submit"
          variant="primary"
          disabled={props.busy || !consented}
        >
          {copy.extraSitesBuy}
        </SubscriptionButton>
      </div>
    </form>
  );
}

export function ExtraSites(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly offers: SubscriptionOffers | null;
  readonly busy: boolean;
  readonly feedback: Feedback;
  readonly actions: CurrentActions;
}) {
  const { copy, language, details, offers, feedback } = props;
  if (details.tier !== 'Agency' || details.status !== 'active') return null;
  const hasAddon = hasExtraSitesAddon(details);
  const unitCents = offers === null ? null : unitPriceCents(offers, details.billingPeriod);
  // Without an add-on and without a price there is nothing to buy: the panel stays out of the way.
  if (details.addonStatus === 'held') {
    return (
      <SubscriptionPanel title={copy.extraSitesTitle}>
        <p role="status">{copy.extraSitesHeld}</p>
      </SubscriptionPanel>
    );
  }
  if (!hasAddon && unitCents === null) return null;
  const problem = problemFor(feedback, 'extra-sites');
  const result = outcomeFor(feedback, 'extra-sites');
  return (
    <SubscriptionPanel title={copy.extraSitesTitle}>
      {unitCents === null ? null : (
        <p>{copy.extraSitesHint(formatUsd(unitCents, language), details.billingPeriod)}</p>
      )}
      {result === null ? null : (
        <p
          id={regionId('extra-result')}
          tabIndex={-1}
          role="status"
          className="subscription-result"
        >
          {result}
        </p>
      )}
      {hasAddon ? (
        <ChangeUnits
          key={`${details.extraSiteUnits}:${details.pendingExtraSiteUnits ?? ''}`}
          copy={copy}
          details={details}
          busy={props.busy}
          result={result}
          actions={props.actions}
        />
      ) : unitCents === null ? null : (
        <BuyFirstUnits
          copy={copy}
          language={language}
          details={details}
          unitCents={unitCents}
          busy={props.busy}
          actions={props.actions}
        />
      )}
      {problem === null ? null : (
        <SubscriptionAlert
          message={problem}
          dismissLabel={copy.dismiss}
          onDismiss={feedback.onDismissProblem}
        />
      )}
    </SubscriptionPanel>
  );
}
