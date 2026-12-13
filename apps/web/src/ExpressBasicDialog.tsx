// Basic from the pricing cards, for a visitor with no account: the site and an
// email, then one line about the business, then Creem. See guest-basic-checkout.ts.

import { useRef, type FormEvent } from 'react';

import type { Account } from './api';
import { Button, Field, TextAreaField, Window } from './components';
import { expressBasicCopy } from './express-basic-copy';
import { copy, type Language } from './i18n';
import { OFFERINGS_MAX_LENGTH } from './market-context-gate';
import { PurchaseTerms } from './NewScanOrderSummary';
import { TermsNotice } from './NewScanPlanStep';
import { publicPagePath } from './public-page-routing';
import { normalizeSiteAddress } from './site-address-input';
import { useFormDialog } from './use-form-dialog';
import { useBasicOffer, useExpressBasic, type ExpressBasicState } from './use-express-basic';

export interface ExpressBasicDialogProps {
  readonly language: Language;
  readonly onClose: () => void;
  /** The guest account now exists and this browser holds its session. */
  readonly onAccount: (account: Account) => void;
  /** The email has an account already: the sign-in dialog, keeping the site and Basic. */
  readonly onSignIn: (site: string | null) => void;
  /** Basic cannot be bought here right now: the ordinary registration path. */
  readonly onCreateAccount: () => void;
}

export function ExpressBasicDialog(props: ExpressBasicDialogProps) {
  const t = expressBasicCopy[props.language];
  const dialogRef = useRef<HTMLDivElement>(null);
  useFormDialog(dialogRef, true, props.onClose);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="auth-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t.title}
      >
        <Window
          title={t.title}
          className="window--dialog"
          onClose={props.onClose}
          closeLabel={t.close}
        >
          <OfferGate {...props} />
        </Window>
      </div>
    </div>
  );
}

function OfferGate(props: ExpressBasicDialogProps) {
  const t = expressBasicCopy[props.language];
  const offer = useBasicOffer();
  if (offer.state === 'loading') return <p className="muted">{t.loadingOffer}</p>;
  if (offer.state === 'unavailable') {
    return (
      <div className="stack">
        <p>{t.unavailable}</p>
        <Button variant="primary" onClick={props.onCreateAccount}>
          {t.createAccount}
        </Button>
      </div>
    );
  }
  return <ExpressBasicSteps {...props} price={offer.price} />;
}

function ExpressBasicSteps(props: ExpressBasicDialogProps & { readonly price: string }) {
  const flow = useExpressBasic(props.language, props.onAccount);
  const t = expressBasicCopy[props.language];
  return (
    <div className="stack">
      <p className="muted">{t.lead(props.price)}</p>
      {flow.step === 'details' ? <DetailsStep flow={flow} language={props.language} /> : null}
      {flow.step === 'email-taken' ? (
        <EmailTakenStep flow={flow} language={props.language} onSignIn={props.onSignIn} />
      ) : null}
      {flow.step === 'confirm' ? (
        <ConfirmStep flow={flow} language={props.language} price={props.price} />
      ) : null}
    </div>
  );
}

function submitting(action: () => Promise<void>) {
  return (event: FormEvent): void => {
    event.preventDefault();
    void action();
  };
}

function DetailsStep({ flow, language }: { flow: ExpressBasicState; language: Language }) {
  const t = expressBasicCopy[language];
  return (
    <form className="stack" onSubmit={submitting(flow.submitDetails)} noValidate>
      <Field
        label={t.siteLabel}
        name="express-basic-site"
        value={flow.site}
        onChange={flow.setSite}
        placeholder={t.sitePlaceholder}
        inputMode="url"
        autoComplete="url"
        technical
        disabled={flow.busy}
        {...(flow.siteError === null ? {} : { error: flow.siteError })}
      />
      <Field
        label={t.emailLabel}
        name="express-basic-email"
        type="email"
        value={flow.email}
        onChange={flow.setEmail}
        autoComplete="email"
        disabled={flow.busy}
        {...(flow.emailError === null ? {} : { error: flow.emailError })}
      />
      <p className="muted">{t.accountNote}</p>
      <ProblemLine message={flow.error} />
      <Button type="submit" variant="primary" disabled={flow.busy}>
        {flow.busy ? t.continuing : t.continue}
      </Button>
    </form>
  );
}

function EmailTakenStep(props: {
  flow: ExpressBasicState;
  language: Language;
  onSignIn: (site: string | null) => void;
}) {
  const { flow } = props;
  const t = expressBasicCopy[props.language];
  const typed = normalizeSiteAddress(flow.site);
  return (
    <div className="stack">
      <p role="alert">{t.emailTaken}</p>
      <Button variant="primary" onClick={() => props.onSignIn(typed.ok ? typed.origin : null)}>
        {t.signIn}
      </Button>
      <Button
        onClick={() => void flow.sendLink()}
        disabled={flow.link === 'sending' || flow.link === 'sent'}
      >
        {t.sendLink}
      </Button>
      {flow.link === 'sent' ? <p className="muted">{t.linkSent}</p> : null}
      {flow.link === 'failed' ? <ProblemLine message={t.linkFailed} /> : null}
      <Button onClick={flow.backToDetails}>{t.changeEmail}</Button>
    </div>
  );
}

function ConfirmStep(props: { flow: ExpressBasicState; language: Language; price: string }) {
  const { flow } = props;
  const t = expressBasicCopy[props.language];
  const newScan = copy[props.language].newScan;
  const blocked = flow.busy || flow.siteCheck.state !== 'ok';
  return (
    <form className="stack" onSubmit={submitting(flow.pay)} noValidate>
      <p className="muted">
        {siteHost(flow.site)} · {flow.email.trim().toLowerCase()}
      </p>
      <TextAreaField
        label={t.businessLabel}
        name="express-basic-offerings"
        value={flow.offerings}
        onChange={flow.setOfferings}
        hint={flow.suggesting ? t.businessReading : t.businessHint}
        maxLength={OFFERINGS_MAX_LENGTH}
        rows={3}
      />
      <SiteCheckLine flow={flow} language={props.language} />
      <TermsNotice
        eyebrow={newScan.aiConsentEyebrow}
        mode={newScan.aiConsentOptional}
        note={newScan.aiConsentNote}
        href={`${publicPagePath('terms', props.language)}#terms-paid-ai`}
        link={newScan.aiConsentTerms}
      />
      <PurchaseTerms plan="Basic" language={props.language} merchantKnown />
      <ProblemLine message={flow.error} />
      <Button type="submit" variant="primary" disabled={blocked}>
        {flow.busy ? t.paying : t.pay(props.price)}
      </Button>
    </form>
  );
}

function SiteCheckLine({ flow, language }: { flow: ExpressBasicState; language: Language }) {
  const t = expressBasicCopy[language];
  if (flow.siteCheck.state === 'ok') return null;
  if (flow.siteCheck.state === 'checking') return <p className="muted">{t.siteChecking}</p>;
  return (
    <div className="stack">
      <ProblemLine message={flow.siteCheck.message} />
      <Button onClick={flow.recheckSite} disabled={flow.busy}>
        {t.checkAgain}
      </Button>
    </div>
  );
}

function ProblemLine({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <p className="field__error" role="alert">
      {message}
    </p>
  );
}

function siteHost(site: string): string {
  const typed = normalizeSiteAddress(site);
  return typed.ok ? new URL(typed.origin).hostname : site.trim();
}
