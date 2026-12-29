// Extra sites of an Agency plan. With no add-on yet the first purchase goes through a
// checkout of its own (kind `extra-sites`); once the add-on exists its number is
// changed in place. Nothing here is shown while the plan is not an active Agency plan.
//
// The add-on is a subscription of its own with its own renewal date: more sites are
// charged at once for the rest of the add-on's period (so they ask first), fewer take
// effect when that period ends, and an add-on that is ending cannot be changed.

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
import { useFocusAfterRender } from './subscription-focus';
import {
  EXTRA_SITES_ANCHOR_ID,
  EXTRA_SITES_HEADING_ID,
  controlId,
  regionId,
} from './subscription-ids';
import { formatUsd } from './subscription-money';
import { AiProcessingNotice } from './SubscriptionAiNotice';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { SubscriptionPanel } from './SubscriptionPanel';
import {
  decreaseNoteText,
  endingText,
  pendingText,
  removeConfirmText,
} from './subscription-addon-text';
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

/** An add-on that is already cancelled at the provider, or whose number is being taken to zero. */
function isAddonEnding(details: SubscriptionDetails): boolean {
  return details.addonStatus === 'scheduled_cancel' || details.pendingExtraSiteUnits === 0;
}

function clampUnits(raw: string, minimum: number): number {
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? minimum : Math.min(MAX_EXTRA_SITES, Math.max(minimum, parsed));
}

function EndingExtraSites(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly result: string | null;
}) {
  const { copy, details } = props;
  return (
    <>
      <p>{copy.extraSitesCurrent(details.extraSiteUnits)}</p>
      {props.result === null ? (
        <p role="status">{endingText(copy, details, props.language)}</p>
      ) : null}
    </>
  );
}

function ChangeUnits(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly unitCents: number | null;
  readonly busy: boolean;
  readonly result: string | null;
  readonly actions: CurrentActions;
}) {
  const { copy, language, details, unitCents } = props;
  const current = details.pendingExtraSiteUnits ?? details.extraSiteUnits;
  const [units, setUnits] = useState(current);
  const [isConfirming, setConfirming] = useState(false);
  const focusAfterRender = useFocusAfterRender();
  const added = units - details.extraSiteUnits;
  const isIncrease = added > 0;
  // Taking the number to zero ends the add-on, which cannot be undone from this screen.
  const isRemoval = units === 0;
  const isPriceMissing = isIncrease && unitCents === null;

  function submit(): void {
    if (!isIncrease && !isRemoval) {
      props.actions.setExtraSites(units);
      return;
    }
    setConfirming(true);
    focusAfterRender([regionId('extra-confirm-group')]);
  }

  return (
    <>
      <p>{copy.extraSitesCurrent(details.extraSiteUnits)}</p>
      {props.result === null && details.pendingExtraSiteUnits !== null ? (
        <p role="status">{pendingText(copy, details, language, details.pendingExtraSiteUnits)}</p>
      ) : null}
      <form
        className="subscription-change"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field
          label={copy.extraSitesLabel}
          type="number"
          inputMode="numeric"
          technical
          value={String(units)}
          onChange={(value) => {
            setUnits(clampUnits(value, 0));
            setConfirming(false);
          }}
        />
        <SubscriptionButton
          id={controlId('extra-apply')}
          type="submit"
          disabled={props.busy || units === current || isPriceMissing}
        >
          {copy.extraSitesApply}
        </SubscriptionButton>
      </form>
      {units < details.extraSiteUnits ? (
        <p className="muted">{decreaseNoteText(copy, details, language)}</p>
      ) : null}
      {unitCents === null ? <p className="muted">{copy.extraSitesPriceUnavailable}</p> : null}
      {isConfirming && (isRemoval || unitCents !== null) ? (
        <div
          id={regionId('extra-confirm-group')}
          tabIndex={-1}
          role="group"
          aria-labelledby={`${regionId('extra-confirm-group')}-text`}
          className="subscription-confirm"
        >
          <p id={`${regionId('extra-confirm-group')}-text`}>
            {isRemoval || unitCents === null
              ? removeConfirmText(copy, details, language)
              : copy.extraSitesIncreaseConfirm(
                  added,
                  formatUsd(unitCents, language),
                  formatUsd(unitCents * added, language),
                  details.billingPeriod,
                )}
          </p>
          <div className="button-row">
            <SubscriptionButton
              id={controlId('extra-confirm')}
              variant="primary"
              disabled={props.busy}
              onClick={() => {
                setConfirming(false);
                props.actions.setExtraSites(units);
              }}
            >
              {isRemoval ? copy.confirmExtraSitesRemove : copy.confirmExtraSitesAdd}
            </SubscriptionButton>
            <SubscriptionButton
              onClick={() => {
                setConfirming(false);
                focusAfterRender([controlId('extra-apply')]);
              }}
            >
              {copy.back}
            </SubscriptionButton>
          </div>
        </div>
      ) : null}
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
      <AiProcessingNotice copy={copy} language={language} />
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
      <SubscriptionPanel
        id={EXTRA_SITES_ANCHOR_ID}
        headingId={EXTRA_SITES_HEADING_ID}
        title={copy.extraSitesTitle}
      >
        <p role="status">{copy.extraSitesHeld}</p>
      </SubscriptionPanel>
    );
  }
  if (!hasAddon && unitCents === null) return null;
  const problem = problemFor(feedback, 'extra-sites');
  const result = outcomeFor(feedback, 'extra-sites');
  const isEnding = hasAddon && isAddonEnding(details);
  return (
    <SubscriptionPanel
      id={EXTRA_SITES_ANCHOR_ID}
      headingId={EXTRA_SITES_HEADING_ID}
      title={copy.extraSitesTitle}
    >
      {unitCents === null || isEnding ? null : (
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
      {isEnding ? (
        <EndingExtraSites copy={copy} language={language} details={details} result={result} />
      ) : hasAddon ? (
        <ChangeUnits
          key={`${details.extraSiteUnits}:${details.pendingExtraSiteUnits ?? ''}`}
          copy={copy}
          language={language}
          details={details}
          unitCents={unitCents}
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
