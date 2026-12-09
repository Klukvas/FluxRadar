// The Basic dialog's flow: what the visitor typed, where they are, and the
// calls that move them on. The steps themselves live in guest-basic-checkout.ts.

import { useCallback, useEffect, useRef, useState } from 'react';

import { mintIdempotencyKey, type Account, type SiteProfile } from './api';
import { trackEvent } from './analytics';
import { expressBasicCopy } from './express-basic-copy';
import {
  checkSite,
  createGuestAccount,
  payForBasic,
  readBasicOffer,
  requestSignInLink,
  saveSite,
  suggestOfferings,
} from './guest-basic-checkout';
import type { Language } from './i18n';
import { plausibleGoal } from './plausible';
import { normalizeSiteAddress } from './site-address-input';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * How long a "your site answers" stays good for paying. The API accepts a probe
 * for fifteen minutes; asking again after ten keeps a slow reader from meeting
 * a refusal on the Pay button.
 */
const SITE_CHECK_FRESH_MS = 10 * 60_000;

export type Offer =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly price: string }
  | { readonly state: 'unavailable' };

export type SiteCheck =
  | { readonly state: 'checking' }
  | { readonly state: 'ok'; readonly checkedAt: number }
  | { readonly state: 'problem'; readonly message: string };

export type Step = 'details' | 'email-taken' | 'confirm';
export type LinkState = 'idle' | 'sending' | 'sent' | 'failed';

export function useBasicOffer(): Offer {
  const [offer, setOffer] = useState<Offer>({ state: 'loading' });
  useEffect(() => {
    let current = true;
    void readBasicOffer().then((read) => {
      if (!current) return;
      setOffer(
        read !== null && read.available
          ? { state: 'ready', price: `$${read.priceUsd}` }
          : { state: 'unavailable' },
      );
    });
    return () => {
      current = false;
    };
  }, []);
  return offer;
}

export function useExpressBasic(language: Language, onAccount: (account: Account) => void) {
  const t = expressBasicCopy[language];
  const [site, setSite] = useState('');
  const [email, setEmail] = useState('');
  const [siteError, setSiteError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('details');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [profile, setProfile] = useState<SiteProfile | null>(null);
  const [offerings, setOfferingsText] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [siteCheck, setSiteCheck] = useState<SiteCheck>({ state: 'checking' });
  const [link, setLink] = useState<LinkState>('idle');
  const offeringsTouched = useRef(false);
  // One key for this purchase attempt: Pay pressed again after a failure must
  // find the checkout the first press opened, never open a second one.
  const idempotencyKey = useRef(mintIdempotencyKey());

  const runSiteCheck = useCallback(
    async (saved: SiteProfile): Promise<boolean> => {
      setSiteCheck({ state: 'checking' });
      const problem = await checkSite(saved, language);
      setSiteCheck(
        problem === null
          ? { state: 'ok', checkedAt: Date.now() }
          : { state: 'problem', message: problem },
      );
      return problem === null;
    },
    [language],
  );

  const prefill = useCallback(
    async (saved: SiteProfile) => {
      setSuggesting(true);
      const suggestion = await suggestOfferings(saved, language);
      setSuggesting(false);
      // Never over what the visitor has started writing themselves.
      if (suggestion !== null && !offeringsTouched.current) setOfferingsText(suggestion);
    },
    [language],
  );

  const ensureAccount = async (address: string): Promise<Account | null> => {
    if (account !== null) return account;
    const result = await createGuestAccount(address, language);
    if (result.kind === 'email-taken') {
      setStep('email-taken');
      return null;
    }
    if (result.kind === 'failed') {
      setError(result.message);
      return null;
    }
    setAccount(result.account);
    onAccount(result.account);
    // The same milestone a registration reports: an account now exists.
    trackEvent('sign_up', { method: 'guest' });
    plausibleGoal('sign_up');
    return result.account;
  };

  const submitDetails = async (): Promise<void> => {
    const normalized = normalizeSiteAddress(site);
    const address = email.trim().toLowerCase();
    const badSite = !normalized.ok;
    const badEmail = !EMAIL_PATTERN.test(address);
    setSiteError(badSite ? t.invalidSite : null);
    setEmailError(badEmail ? t.invalidEmail : null);
    if (!normalized.ok || badEmail) return;
    setError(null);
    setBusy(true);
    try {
      if ((await ensureAccount(address)) === null) return;
      const saved = await saveSite(normalized.origin, language);
      if (saved.kind === 'failed') {
        setError(saved.message);
        return;
      }
      setProfile(saved.profile);
      setStep('confirm');
      void runSiteCheck(saved.profile);
      void prefill(saved.profile);
    } finally {
      setBusy(false);
    }
  };

  const pay = async (): Promise<void> => {
    if (account === null || profile === null) return;
    if (offerings.trim() === '') {
      setError(t.businessRequired);
      return;
    }
    setError(null);
    setBusy(true);
    const stale =
      siteCheck.state !== 'ok' || Date.now() - siteCheck.checkedAt > SITE_CHECK_FRESH_MS;
    if (stale && !(await runSiteCheck(profile))) {
      setBusy(false);
      return;
    }
    const result = await payForBasic({
      account,
      profile,
      offerings,
      language,
      idempotencyKey: idempotencyKey.current,
    });
    // On success the tab is leaving for Creem: the button stays busy until it does.
    if (result.kind === 'failed') {
      setError(result.message);
      setBusy(false);
    }
  };

  const sendLink = async (): Promise<void> => {
    setLink('sending');
    setLink((await requestSignInLink(email.trim().toLowerCase())) ? 'sent' : 'failed');
  };

  return {
    site,
    setSite: (value: string) => {
      setSite(value);
      setSiteError(null);
    },
    email,
    setEmail: (value: string) => {
      setEmail(value);
      setEmailError(null);
    },
    siteError,
    emailError,
    step,
    backToDetails: () => {
      setStep('details');
      setLink('idle');
    },
    busy,
    error,
    offerings,
    setOfferings: (value: string) => {
      offeringsTouched.current = true;
      setOfferingsText(value);
      setError(null);
    },
    suggesting,
    siteCheck,
    recheckSite: () => (profile === null ? undefined : void runSiteCheck(profile)),
    link,
    submitDetails,
    pay,
    sendLink,
  };
}

export type ExpressBasicState = ReturnType<typeof useExpressBasic>;
