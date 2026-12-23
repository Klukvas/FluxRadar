// Basic checkout from the pricing cards or a signed-in owner's Free report.

import { useRef, type FormEvent } from 'react';

import type { Account } from './api';
import { Button, Field, TextAreaField, Window } from './components';
import { expressBasicCopy } from './express-basic-copy';
import { FreeAiLanguageField } from './FreeAiLanguageField';
import { copy, type Language } from './i18n';
import { OFFERINGS_MAX_LENGTH } from './market-context-gate';
import { PaymentTrust } from './PaymentTrust';
import { PurchaseTerms } from './NewScanOrderSummary';
import { TermsNotice } from './NewScanPlanStep';
import { publicPagePath } from './public-page-routing';
import { normalizeSiteAddress } from './site-address-input';
import { useDialogHandoff, useFormDialog } from './use-form-dialog';
import {
  useBasicOffer,
  useExpressBasic,
  type ExpressBasicState,
  type KnownBasicSite,
  type Offer,
} from './use-express-basic';

export type ExpressBasicDialogProps = {
  readonly language: Language;
  readonly onClose: () => void;
} & (
  | {
      readonly known?: undefined;
      /** The guest account now exists and this browser holds its session. */
      readonly onAccount: (account: Account) => void;
      /** The email has an account already: the sign-in dialog, keeping the site and Basic. */
      readonly onSignIn: (site: string | null) => void;
      /** Basic cannot be bought here right now: the ordinary registration path. */
      readonly onCreateAccount: () => void;
    }
  | {
      readonly known: KnownBasicSite;
      readonly onOpenScanForm: () => void;
    }
);

export function ExpressBasicDialog(props: ExpressBasicDialogProps) {
  const t = expressBasicCopy[props.language];
  const dialogRef = useRef<HTMLDivElement>(null);
  const offer = useBasicOffer();
  const flow = useExpressBasic(
    props.language,
    offer.state === 'ready',
    props.known ? undefined : props.onAccount,
    props.known,
  );
  const close = () => {
    if (!flow.busy) props.onClose();
  };
  useFormDialog(dialogRef, true, close);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        className="auth-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t.title}
      >
        <Window title={t.title} className="window--dialog" onClose={close} closeLabel={t.close}>
          <OfferGate {...props} offer={offer} flow={flow} />
        </Window>
      </div>
    </div>
  );
}

function OfferGate(props: ExpressBasicDialogProps & { offer: Offer; flow: ExpressBasicState }) {
  const t = expressBasicCopy[props.language];
  const { offer } = props;
  const openFallback = useDialogHandoff(props.known ? props.onOpenScanForm : props.onCreateAccount);
  if (offer.state === 'loading') return <p className="muted">{t.loadingOffer}</p>;
  if (offer.state === 'unavailable') {
    return (
      <div className="stack">
        <p>{props.known ? t.knownUnavailable : t.unavailable}</p>
        <Button variant="primary" onClick={openFallback}>
          {props.known ? t.openScanForm : t.createAccount}
        </Button>
      </div>
    );
  }
  return <ExpressBasicSteps {...props} price={offer.price} />;
}

function ExpressBasicSteps(
  props: ExpressBasicDialogProps & { readonly price: string; flow: ExpressBasicState },
) {
  const { flow } = props;
  const t = expressBasicCopy[props.language];
  return (
    <div className="stack">
      <p className="muted">{t.lead(props.price)}</p>
      <PaymentTrust language={props.language} basicPrice={props.price} />
      {flow.step === 'details' ? <DetailsStep flow={flow} language={props.language} /> : null}
      {flow.step === 'email-taken' && !props.known ? (
        <EmailTakenStep flow={flow} language={props.language} onSignIn={props.onSignIn} />
      ) : null}
      {flow.step === 'confirm' ? (
        <ConfirmStep
          onOpenScanForm={props.known ? props.onOpenScanForm : undefined}
          flow={flow}
          language={props.language}
          price={props.price}
        />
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
  const signIn = useDialogHandoff(() => props.onSignIn(typed.ok ? typed.origin : null));
  return (
    <div className="stack">
      <p role="alert">{t.emailTaken}</p>
      <Button variant="primary" onClick={signIn}>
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

function ConfirmStep(props: {
  onOpenScanForm: (() => void) | undefined;
  flow: ExpressBasicState;
  language: Language;
  price: string;
}) {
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
      {props.onOpenScanForm && (
        <FreeAiLanguageField language={props.language} aiLanguage={flow.aiLanguage} />
      )}
      <SiteCheckLine flow={flow} language={props.language} onOpenScanForm={props.onOpenScanForm} />
      <TermsNotice
        eyebrow={newScan.aiConsentEyebrow}
        mode={newScan.aiConsentOptional}
        note={newScan.aiConsentNote}
        href={`${publicPagePath('terms', props.language)}#terms-paid-ai`}
        link={newScan.aiConsentTerms}
      />
      <TermsNotice
        eyebrow={newScan.actionPlanInfoEyebrow}
        mode={newScan.actionPlanInfoMode}
        note={newScan.actionPlanNote}
        href={`${publicPagePath('terms', props.language)}#terms-action-plan`}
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

function SiteCheckLine({
  flow,
  language,
  onOpenScanForm,
}: {
  flow: ExpressBasicState;
  language: Language;
  onOpenScanForm: (() => void) | undefined;
}) {
  const t = expressBasicCopy[language];
  if (flow.siteCheck.state === 'ok') return null;
  if (flow.siteCheck.state === 'checking') return <p className="muted">{t.siteChecking}</p>;
  return (
    <div className="stack">
      <ProblemLine message={flow.siteCheck.message} />
      <div className="button-row">
        <Button onClick={flow.recheckSite} disabled={flow.busy}>
          {t.checkAgain}
        </Button>
        {onOpenScanForm && (
          <Button onClick={onOpenScanForm} disabled={flow.busy}>
            {t.openScanForm}
          </Button>
        )}
      </div>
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
