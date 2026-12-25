// Changing the plan of a live subscription. A bigger plan is charged at once, so it
// asks first, with the price and what is paid now; a smaller plan starts at the end of
// the period (and may ask what to keep, in the dialog). Moving down from Agency while
// extra sites exist asks first too: they end with the period.

import { useState } from 'react';

import { SelectField } from '../components';
import { formatDate } from '../format-date';
import { addonEndBeforePlan } from './subscription-addon-text';
import type { Language } from '../i18n';
import type { CurrentActions } from './subscription-actions';
import {
  SUBSCRIPTION_TIER_ORDER,
  type SubscriptionDetails,
  type SubscriptionOffers,
  type SubscriptionTier,
  type SubscriptionTierOffer,
} from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';
import { controlId, regionId } from './subscription-ids';
import { approximateLocalAmount, formatUsd } from './subscription-money';
import { offerPrice } from './SubscriptionPlanPicker';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { SubscriptionPanel } from './SubscriptionPanel';
import { useFocusAfterRender } from './subscription-focus';
import { outcomeFor, problemFor, type Feedback } from './subscription-problems';

function isUpgrade(from: SubscriptionTier, to: SubscriptionTier): boolean {
  return SUBSCRIPTION_TIER_ORDER.indexOf(to) > SUBSCRIPTION_TIER_ORDER.indexOf(from);
}

/** What the confirmation is about: a charge now, or extra sites that stop with the period. */
type ConfirmKind = 'upgrade' | 'downgrade-extra-sites';

function offerFor(
  offers: SubscriptionOffers | null,
  tier: SubscriptionTier,
): SubscriptionTierOffer | undefined {
  return offers?.tiers.find((offer) => offer.tier === tier);
}

export function ChangePlan(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly offers: SubscriptionOffers | null;
  readonly offersFailed: boolean;
  readonly onRetryOffers: () => void;
  readonly busy: boolean;
  readonly feedback: Feedback;
  readonly actions: CurrentActions;
}) {
  const { copy, language, details, offers, feedback } = props;
  const [chosen, setChosen] = useState<SubscriptionTier | null>(null);
  const [confirming, setConfirming] = useState<ConfirmKind | null>(null);
  const focusAfterRender = useFocusAfterRender();

  const others = SUBSCRIPTION_TIER_ORDER.filter((tier) => {
    const offer = offerFor(offers, tier);
    return (
      tier !== details.tier &&
      offer !== undefined &&
      (details.billingPeriod === 'month' ? offer.availableMonthly : offer.availableAnnual)
    );
  });
  const target = chosen !== null && others.includes(chosen) ? chosen : (others[0] ?? null);
  const targetOffer = target === null ? undefined : offerFor(offers, target);
  const problem = problemFor(feedback, 'plan');
  const result = outcomeFor(feedback, 'plan');
  const periodEnd = formatDate(details.currentPeriodEnd, language);

  const priceText = (offer: SubscriptionTierOffer): string =>
    copy.price(
      formatUsd(offerPrice(offer, details.billingPeriod), language),
      details.billingPeriod,
    );

  function confirmText(offer: SubscriptionTierOffer, tier: SubscriptionTier): string {
    if (confirming === 'downgrade-extra-sites') {
      return copy.downgradeExtraSitesConfirm(
        tier,
        periodEnd,
        details.extraSiteUnits,
        addonEndBeforePlan(details, language),
      );
    }
    const cents = offerPrice(offer, details.billingPeriod);
    const approximate = approximateLocalAmount(cents, language);
    const price = priceText(offer);
    return copy.upgradeConfirm(
      tier,
      approximate === null ? price : `${price} (${copy.approximateLocal(approximate)})`,
    );
  }

  function change(): void {
    if (target === null) return;
    const kind = confirmKindFor(target);
    if (kind !== null) {
      setConfirming(kind);
      focusAfterRender([regionId('plan-confirm-group')]);
      return;
    }
    props.actions.changePlan(target);
  }

  function confirmKindFor(tier: SubscriptionTier): ConfirmKind | null {
    if (isUpgrade(details.tier, tier)) return 'upgrade';
    return details.tier === 'Agency' && details.extraSiteUnits > 0 ? 'downgrade-extra-sites' : null;
  }

  function leaveConfirm(): void {
    setConfirming(null);
    focusAfterRender([controlId('plan-change')]);
  }

  return (
    <SubscriptionPanel title={copy.changePlanTitle}>
      {result === null ? null : (
        <p id={regionId('plan-result')} tabIndex={-1} role="status" className="subscription-result">
          {result}
        </p>
      )}
      {details.pendingTier !== null ? (
        <p role="status">{copy.pendingChange(details.pendingTier, periodEnd)}</p>
      ) : null}
      {details.planChangeLocked ? <p>{copy.changeLocked}</p> : null}
      <p>{copy.changePlanHint}</p>
      {props.offersFailed ? (
        <>
          <p role="alert">{copy.offersFailed}</p>
          <div className="button-row">
            <SubscriptionButton onClick={props.onRetryOffers}>{copy.retry}</SubscriptionButton>
          </div>
        </>
      ) : target === null || targetOffer === undefined ? (
        <p>{copy.noOtherPlan}</p>
      ) : (
        <div className="subscription-change">
          <SelectField
            label={copy.newPlanLabel}
            value={target}
            onChange={(value) => {
              setChosen(value as SubscriptionTier);
              setConfirming(null);
            }}
            options={others.map((tier) => {
              const offer = offerFor(offers, tier);
              return {
                value: tier,
                label: offer === undefined ? tier : copy.planOption(tier, priceText(offer)),
              };
            })}
          />
          <SubscriptionButton
            id={controlId('plan-change')}
            disabled={props.busy || details.planChangeLocked}
            onClick={change}
          >
            {copy.changePlanAction}
          </SubscriptionButton>
        </div>
      )}
      {confirming !== null && target !== null && targetOffer !== undefined ? (
        <div
          id={regionId('plan-confirm-group')}
          tabIndex={-1}
          role="group"
          aria-labelledby={`${regionId('plan-confirm-group')}-text`}
          className="subscription-confirm"
        >
          <p id={`${regionId('plan-confirm-group')}-text`}>{confirmText(targetOffer, target)}</p>
          <div className="button-row">
            <SubscriptionButton
              id={controlId('plan-confirm')}
              variant="primary"
              disabled={props.busy}
              onClick={() => {
                setConfirming(null);
                props.actions.changePlan(target);
              }}
            >
              {confirming === 'upgrade'
                ? copy.confirmUpgrade(target)
                : copy.confirmDowngrade(target)}
            </SubscriptionButton>
            <SubscriptionButton onClick={leaveConfirm}>{copy.back}</SubscriptionButton>
          </div>
        </div>
      ) : null}
      {problem === null ? null : (
        <SubscriptionAlert
          message={problem}
          dismissLabel={copy.dismiss}
          onDismiss={feedback.onDismissProblem}
        />
      )}
      {details.pendingTier !== null && !details.planChangeLocked ? (
        <div className="button-row">
          <SubscriptionButton
            id={controlId('plan-keep')}
            disabled={props.busy}
            onClick={() => props.actions.changePlan(details.tier)}
          >
            {copy.cancelPendingChange}
          </SubscriptionButton>
        </div>
      ) : null}
    </SubscriptionPanel>
  );
}
