// The choice a smaller plan needs: which sites and questions stay active. The rest
// is paused, never deleted. The server validates the choice again; this dialog only
// stops the customer from picking more than the plan allows.

import { useMemo, useState } from 'react';

import { Checkbox } from '../components';
import { useModalDialogBehavior } from '../use-modal-dialog';
import type { KeepCandidates, KeepChoice } from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';
import { controlId } from './subscription-ids';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';

export interface KeepLimits {
  readonly siteLimit: number;
  readonly questionLimit: number;
}

/** The sites and questions kept by default: the oldest sites, and the first questions of the kept sites. */
export function defaultKeepChoice(candidates: KeepCandidates, limits: KeepLimits): KeepChoice {
  const siteIds = candidates.sites.slice(0, limits.siteLimit).map((site) => site.id);
  const kept = new Set(siteIds);
  const questionIds = candidates.questions
    .filter((question) => kept.has(question.monitoredSiteId))
    .slice(0, limits.questionLimit)
    .map((question) => question.id);
  return { siteIds, questionIds };
}

function toggled(list: readonly string[], id: string, on: boolean): readonly string[] {
  return on ? [...list, id] : list.filter((entry) => entry !== id);
}

export function DowngradeKeepDialog(props: {
  readonly copy: SubscriptionCopy;
  readonly tier: string;
  readonly limits: KeepLimits;
  readonly candidates: KeepCandidates;
  readonly busy: boolean;
  /** A refusal of the change, shown inside the dialog: the page behind it is out of reach. */
  readonly problem: string | null;
  readonly onDismissProblem: () => void;
  readonly onConfirm: (choice: KeepChoice) => void;
  readonly onCancel: () => void;
}) {
  const { copy, candidates, limits } = props;
  const text = copy.keepDialog;
  const [choice, setChoice] = useState<KeepChoice>(() => defaultKeepChoice(candidates, limits));
  const dialogRef = useModalDialogBehavior(true, props.onCancel);

  const chosenSites = useMemo(() => new Set(choice.siteIds), [choice.siteIds]);
  // A question of a site that is not kept goes with it, so it is not offered or sent.
  const visibleQuestions = candidates.questions.filter((question) =>
    chosenSites.has(question.monitoredSiteId),
  );
  const questionIds = choice.questionIds.filter((id) =>
    visibleQuestions.some((question) => question.id === id),
  );
  const fits =
    choice.siteIds.length >= 1 &&
    choice.siteIds.length <= limits.siteLimit &&
    questionIds.length <= limits.questionLimit;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        // Without this the browser moves focus to the page after the dialog is gone,
        // undoing the return of focus to the plan button.
        event.preventDefault();
        props.onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className="window window--dialog subscription-keep"
        role="dialog"
        aria-modal="true"
        aria-labelledby="subscription-keep-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="window__content stack">
          <h2 id="subscription-keep-title" className="section-heading">
            {text.title}
          </h2>
          <p>
            {text.body(props.tier, { sites: limits.siteLimit, questions: limits.questionLimit })}
          </p>
          <fieldset className="subscription-keep__group">
            <legend>{text.sitesHeading}</legend>
            <p className="muted technical">
              {text.counter(choice.siteIds.length, limits.siteLimit)}
            </p>
            {candidates.sites.map((site) => (
              <Checkbox
                key={site.id}
                label={`${site.name} (${site.domain})`}
                checked={chosenSites.has(site.id)}
                onChange={(on) =>
                  setChoice({ ...choice, siteIds: toggled(choice.siteIds, site.id, on) })
                }
              />
            ))}
          </fieldset>
          {visibleQuestions.length > 0 ? (
            <fieldset className="subscription-keep__group">
              <legend>{text.questionsHeading}</legend>
              <p className="muted technical">
                {text.counter(questionIds.length, limits.questionLimit)}
              </p>
              {visibleQuestions.map((question) => (
                <Checkbox
                  key={question.id}
                  label={question.text}
                  checked={questionIds.includes(question.id)}
                  onChange={(on) =>
                    setChoice({ ...choice, questionIds: toggled(questionIds, question.id, on) })
                  }
                />
              ))}
            </fieldset>
          ) : null}
          {props.problem === null ? null : (
            <SubscriptionAlert
              message={props.problem}
              dismissLabel={copy.dismiss}
              onDismiss={props.onDismissProblem}
            />
          )}
          <div className="button-row">
            <SubscriptionButton onClick={props.onCancel} disabled={props.busy}>
              {text.cancel}
            </SubscriptionButton>
            <SubscriptionButton
              id={controlId('keep-confirm')}
              variant="primary"
              disabled={props.busy || !fits}
              onClick={() => props.onConfirm({ siteIds: choice.siteIds, questionIds })}
            >
              {text.confirm}
            </SubscriptionButton>
          </div>
        </div>
      </section>
    </div>
  );
}
