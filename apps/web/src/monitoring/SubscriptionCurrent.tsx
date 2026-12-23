// A customer's existing subscription: what it is, what state it is in, and what they
// can do with it (change plan, extra sites, cancel, resume, refund, payment portal).
// Every limit and every decision is the server's; this panel shows them in words.

import { useState } from 'react';

import { Button, Field, Notice, Panel, SelectField, StatusChip } from '../components';
import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import { formatUsd } from './SubscriptionPlanPicker';
import {
  SUBSCRIPTION_TIER_ORDER,
  type SubscriptionDetails,
  type SubscriptionOffers,
  type SubscriptionTier,
} from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';

export interface CurrentActions {
  readonly changePlan: (tier: SubscriptionTier) => void;
  readonly setExtraSites: (units: number) => void;
  readonly cancel: () => void;
  readonly resume: () => void;
  readonly refund: () => void;
  readonly openPortal: () => void;
}

type Confirming = 'cancel' | 'refund' | null;

function StateNotice(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly busy: boolean;
  readonly actions: CurrentActions;
}) {
  const { copy, language, details, actions } = props;
  const periodEnd = formatDate(details.currentPeriodEnd, language);
  if (details.status === 'scheduled_cancel') {
    return (
      <Panel title={copy.scheduledCancelTitle}>
        <p role="status">{copy.scheduledCancelBody(periodEnd)}</p>
        {details.canResume ? (
          <div className="button-row">
            <Button variant="primary" disabled={props.busy} onClick={actions.resume}>
              {copy.resume}
            </Button>
          </div>
        ) : null}
      </Panel>
    );
  }
  if (details.status === 'past_due') {
    return (
      <Panel title={copy.pastDueTitle}>
        <p role="status">{copy.pastDueBody(formatDate(details.graceEndsAt, language))}</p>
        <div className="button-row">
          <Button variant="primary" disabled={props.busy} onClick={actions.openPortal}>
            {copy.portalAction}
          </Button>
        </div>
      </Panel>
    );
  }
  if (details.status === 'paused')
    return (
      <Panel>
        <p role="status">{copy.pausedBody}</p>
      </Panel>
    );
  if (details.status === 'canceled')
    return (
      <Panel>
        <p role="status">{copy.canceledBody}</p>
      </Panel>
    );
  return null;
}

function ChangePlan(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly offers: SubscriptionOffers | null;
  readonly busy: boolean;
  readonly onChange: (tier: SubscriptionTier) => void;
}) {
  const { copy, details } = props;
  const others = SUBSCRIPTION_TIER_ORDER.filter(
    (tier) =>
      tier !== details.tier &&
      props.offers?.tiers.some(
        (offer) =>
          offer.tier === tier &&
          (details.billingPeriod === 'month' ? offer.availableMonthly : offer.availableAnnual),
      ) === true,
  );
  const [chosen, setChosen] = useState<SubscriptionTier | null>(null);
  const target = chosen !== null && others.includes(chosen) ? chosen : (others[0] ?? null);
  return (
    <Panel title={copy.changePlanTitle}>
      {details.pendingTier !== null && details.pendingChangeAt !== null ? (
        <p role="status">
          {copy.pendingChange(
            details.pendingTier,
            formatDate(details.pendingChangeAt, props.language),
          )}
        </p>
      ) : null}
      {details.planChangeLocked ? <p>{copy.changeLocked}</p> : null}
      <p>{copy.changePlanHint}</p>
      {target === null ? (
        <p>{copy.noOtherPlan}</p>
      ) : (
        <div className="subscription-change">
          <SelectField
            label={copy.newPlanLabel}
            value={target}
            onChange={(value) => setChosen(value as SubscriptionTier)}
            options={others.map((tier) => ({ value: tier, label: tier }))}
          />
          <Button
            disabled={props.busy || details.planChangeLocked}
            onClick={() => props.onChange(target)}
          >
            {copy.changePlanAction}
          </Button>
        </div>
      )}
      {details.pendingTier !== null && !details.planChangeLocked ? (
        <div className="button-row">
          <Button disabled={props.busy} onClick={() => props.onChange(details.tier)}>
            {copy.cancelPendingChange}
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}

function ExtraSites(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly offers: SubscriptionOffers | null;
  readonly busy: boolean;
  readonly onApply: (units: number) => void;
}) {
  const { copy, details, offers } = props;
  const [units, setUnits] = useState(details.pendingExtraSiteUnits ?? details.extraSiteUnits);
  if (details.tier !== 'Agency' || offers === null) return null;
  const { extraSite } = offers;
  return (
    <Panel title={copy.extraSitesTitle}>
      <p>
        {copy.extraSitesHint(
          formatUsd(extraSite.priceMonthlyCents, props.language),
          formatUsd(extraSite.priceAnnualCents, props.language),
        )}
      </p>
      {details.pendingExtraSiteUnits !== null ? (
        <p role="status">{copy.extraSitesPending(details.pendingExtraSiteUnits)}</p>
      ) : null}
      <form
        className="subscription-change"
        onSubmit={(event) => {
          event.preventDefault();
          props.onApply(units);
        }}
      >
        <Field
          label={copy.extraSitesLabel}
          type="number"
          inputMode="numeric"
          technical
          value={String(units)}
          onChange={(value) => {
            const parsed = Number.parseInt(value, 10);
            setUnits(Number.isNaN(parsed) ? 0 : Math.min(50, Math.max(0, parsed)));
          }}
        />
        <Button
          type="submit"
          disabled={
            props.busy || units === (details.pendingExtraSiteUnits ?? details.extraSiteUnits)
          }
        >
          {copy.extraSitesApply}
        </Button>
      </form>
    </Panel>
  );
}

function RefundPanel(props: {
  readonly copy: SubscriptionCopy;
  readonly refund: NonNullable<SubscriptionDetails['refund']>;
  readonly busy: boolean;
  readonly confirming: boolean;
  readonly onAsk: () => void;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}) {
  const { copy, refund } = props;
  if (refund.requested) {
    return (
      <Panel title={copy.refundTitle}>
        <p role="status">{copy.refundRequested}</p>
      </Panel>
    );
  }
  return (
    <Panel title={copy.refundTitle}>
      <p>
        {refund.kind === 'annual-prorata'
          ? copy.refundAnnualBody
          : refund.automatic
            ? copy.refundAutomatic
            : copy.refundRequestBody}
      </p>
      {props.confirming ? (
        <div role="group" aria-label={copy.refundTitle}>
          <p>{copy.refundConfirm(refund.automatic)}</p>
          <div className="button-row">
            <Button variant="danger" disabled={props.busy} onClick={props.onConfirm}>
              {copy.confirmRefund}
            </Button>
            <Button onClick={props.onBack}>{copy.keepSubscription}</Button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          <Button disabled={props.busy} onClick={props.onAsk}>
            {copy.refundAction}
          </Button>
        </div>
      )}
    </Panel>
  );
}

export function CurrentSubscription(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly offers: SubscriptionOffers | null;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onCloseProblem: () => void;
  readonly actions: CurrentActions;
}) {
  const { copy, language, details, actions } = props;
  const [confirming, setConfirming] = useState<Confirming>(null);
  const isLive = details.status === 'active' || details.status === 'past_due';
  const canManage = isLive || details.status === 'scheduled_cancel';
  const periodEnd = formatDate(details.currentPeriodEnd, language);
  return (
    <>
      {props.problem !== null ? (
        <Notice message={props.problem} onClose={props.onCloseProblem} closeLabel="OK" />
      ) : null}
      <Panel title={copy.currentTitle}>
        <div className="subscription-head">
          <strong>{copy.planLine(details.tier, copy.periodNames[details.billingPeriod])}</strong>
          <StatusChip
            status={details.status === 'active' ? 'Completed' : 'Paused'}
            label={copy.statusNames[details.status]}
          />
        </div>
        <p>{copy.limitsLine({ sites: details.siteLimit, questions: details.questionLimit })}</p>
        {details.status === 'active' ? (
          <p>{copy.renewsOn(periodEnd, details.billingPeriod)}</p>
        ) : null}
      </Panel>
      <StateNotice
        copy={copy}
        language={language}
        details={details}
        busy={props.busy}
        actions={actions}
      />
      {details.status === 'active' || details.status === 'past_due' ? (
        <ChangePlan
          copy={copy}
          language={language}
          details={details}
          offers={props.offers}
          busy={props.busy}
          onChange={actions.changePlan}
        />
      ) : null}
      {isLive ? (
        <ExtraSites
          key={`${details.extraSiteUnits}:${details.pendingExtraSiteUnits ?? ''}`}
          copy={copy}
          language={language}
          details={details}
          offers={props.offers}
          busy={props.busy}
          onApply={actions.setExtraSites}
        />
      ) : null}
      {details.refund !== null && canManage ? (
        <RefundPanel
          copy={copy}
          refund={details.refund}
          busy={props.busy}
          confirming={confirming === 'refund'}
          onAsk={() => setConfirming('refund')}
          onConfirm={() => {
            setConfirming(null);
            actions.refund();
          }}
          onBack={() => setConfirming(null)}
        />
      ) : null}
      {canManage ? (
        <Panel>
          {confirming === 'cancel' ? (
            <div role="group" aria-label={copy.cancelAction}>
              <p>{copy.cancelConfirm(periodEnd)}</p>
              <div className="button-row">
                <Button
                  variant="danger"
                  disabled={props.busy}
                  onClick={() => {
                    setConfirming(null);
                    actions.cancel();
                  }}
                >
                  {copy.confirmCancel}
                </Button>
                <Button onClick={() => setConfirming(null)}>{copy.keepSubscription}</Button>
              </div>
            </div>
          ) : (
            <div className="button-row">
              <Button disabled={props.busy} onClick={actions.openPortal}>
                {copy.portalAction}
              </Button>
              {isLive ? (
                <Button disabled={props.busy} onClick={() => setConfirming('cancel')}>
                  {copy.cancelAction}
                </Button>
              ) : null}
            </div>
          )}
          <p className="muted">{copy.portalNote}</p>
        </Panel>
      ) : null}
    </>
  );
}
