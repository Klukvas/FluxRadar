import { useContext } from 'react';

import { PaymentTrust } from './PaymentTrust';
import { estimateDateSuffix } from './monitoring-price-format';
import { approximateUah } from './payment-trust';
import { freeCheckLinkCopy } from './free-check-link';
import { publicPagePath } from './public-page-routing';
import { pricingPageCopy } from './pricing-page-copy';
import { Button } from './components';
import { copy, type Language } from './i18n';
import { UahEstimateDateContext } from './use-monitoring-offers';

/** A plan chosen on the pricing cards, carried through sign-up to the scan form. */
export type ChosenPlan = 'Basic' | 'Complete';

type PricingCopy = (typeof copy)[Language]['pricing'];
type PlanCardCopy = PricingCopy['cards'][keyof PricingCopy['cards']];

function PlanCard(props: {
  plan: ChosenPlan;
  pendingPlan?: ChosenPlan | null;
  language: Language;
  card: PlanCardCopy;
  checksTitle: string;
  chooseLabel: string;
  /** The badge text, on the one card a first-time buyer is pointed to. */
  recommended: string | null;
  onChoose: (plan: ChosenPlan) => void;
}) {
  const modifier = props.plan === 'Basic' ? 'basic' : 'complete';
  const estimate = approximateUah(props.language, props.plan);
  const estimateDate = useContext(UahEstimateDateContext);
  const checksId = `pricing-${modifier}-checks`;
  return (
    <article className={`home__plan home__plan--${modifier}`}>
      <span className="home__card-index">{props.card.eyebrow}</span>
      {props.recommended === null ? null : (
        <span className="home__plan-badge">{props.recommended}</span>
      )}
      <h3>{props.card.title}</h3>
      <div className="home__price">{props.card.price}</div>
      {estimate && (
        <span className={estimateDate === null ? 'price-estimate' : 'price-estimate is-dated'}>
          {estimate}
          {estimateDateSuffix(estimateDate, props.language)}
        </span>
      )}
      <p>{props.card.description}</p>
      <p className="home__plan-checks-title" id={checksId}>
        {props.checksTitle}
      </p>
      <ul className="home__plan-checks" aria-labelledby={checksId}>
        {props.card.checks.map((check) => (
          <li key={check}>{check}</li>
        ))}
      </ul>
      <p className="home__plan-limits">{props.card.limits}</p>
      <Button
        disabled={props.pendingPlan != null}
        variant={props.recommended === null ? 'default' : 'primary'}
        onClick={() => props.onChoose(props.plan)}
      >
        {props.chooseLabel}
      </Button>
      {props.pendingPlan === props.plan && (
        <strong role="status">{copy[props.language].home.openingWorkspace}</strong>
      )}
    </article>
  );
}

/**
 * Two cards: Basic, the recommended start, and Complete. Each says in one line
 * who it is for and lists what it checks; prices come from the tariff source
 * through the dictionary, never from this file.
 */
export function PricingCards(props: {
  language: Language;
  pendingPlan?: ChosenPlan | null;
  onChoose: (plan: ChosenPlan) => void;
}) {
  const t = copy[props.language].pricing;
  return (
    <div className="home__pricing-grid">
      <PlanCard
        language={props.language}
        plan="Basic"
        pendingPlan={props.pendingPlan}
        card={t.cards.basic}
        checksTitle={t.checksTitle}
        chooseLabel={t.chooseBasic}
        recommended={t.recommended}
        onChoose={props.onChoose}
      />
      <PlanCard
        language={props.language}
        plan="Complete"
        pendingPlan={props.pendingPlan}
        card={t.cards.complete}
        checksTitle={t.checksTitle}
        chooseLabel={t.chooseComplete}
        recommended={null}
        onChoose={props.onChoose}
      />
    </div>
  );
}

export function PricingNotes(props: {
  language: Language;
  showPricingLink?: boolean;
  onFreeCheck?: (() => void) | undefined;
}) {
  const t = copy[props.language].pricing;
  return (
    <div className="home__pricing-notes">
      <PaymentTrust language={props.language} />
      <p className="home__pricing-note">{t.paidSummary}</p>
      <p className="home__pricing-note">{t.startInWorkspace}</p>
      <p className="home__pricing-note">
        {t.freeNote}{' '}
        {props.onFreeCheck && (
          <Button onClick={props.onFreeCheck}>{freeCheckLinkCopy[props.language].pricing}</Button>
        )}
      </p>
      <p className="home__pricing-links">
        {/* First of the three: somebody choosing between packages is choosing
            between reports, and this is the one place they can read one
            without paying. */}
        <a href={publicPagePath('exampleReport', props.language)}>{t.exampleLink}</a>
        <a href={publicPagePath('checks', props.language)}>{t.coverageLink}</a>
        <a href={publicPagePath('faq', props.language)}>{t.faqLink}</a>
        {props.showPricingLink !== false && (
          <a href={publicPagePath('pricing', props.language)}>
            {pricingPageCopy[props.language].link}
          </a>
        )}
      </p>
    </div>
  );
}
