// Basic bought from the public page, before the visitor has an account.
//
// The ad promised "a report from $39, no subscription", and buying one took six
// steps including registration. Here the visitor gives the site and an email;
// the API makes a passwordless account for that email (`POST /auth/guest`), and
// from then on the same signed-in calls the scan form makes run in the same
// order: the site is saved, asked whether it answers the crawler, given the one
// line about the business the report needs, and handed to Creem. Nothing about
// billing is different for a guest, which is the point.
//
// Each step is its own function because the dialog shows the visitor where
// they are between them: the account and site come first, the business line is
// filled in from the site while they read it, and payment is the last press.

import { ApiRequestError, apiRequest, type Account, type SiteProfile } from './api';
import { readabilityProblem } from './auto-free-check';
import { storePendingCheckout } from './checkout-storage';
import { expressBasicCopy } from './express-basic-copy';
import type { Language } from './i18n';
import { codedLaunchRefusal } from './launch-errors';
import { OFFERINGS_MAX_LENGTH } from './market-context-gate';
import { requestScan, type ScanRequest } from './new-scan-request';
import { reportLanguage } from './report-language';
import type { AiLanguage } from './site-language';
import { clampScopeToPlan, DEFAULT_SCOPE_FORM, scanScopeFrom } from './scan-scope';

/** What `GET /billing/prices` says about Basic, or null when it could not be read. */
export interface BasicOffer {
  readonly priceUsd: number;
  readonly available: boolean;
}

interface PricesResponse {
  readonly plans: readonly {
    readonly plan: string;
    readonly priceUsd: number;
    readonly available: boolean;
  }[];
}

export async function readBasicOffer(): Promise<BasicOffer | null> {
  try {
    const { plans } = await apiRequest<PricesResponse>('/billing/prices');
    const basic = plans.find((entry) => entry.plan === 'Basic');
    return basic === undefined ? null : { priceUsd: basic.priceUsd, available: basic.available };
  } catch (caught) {
    console.error('FluxRadar could not read the Basic price', caught);
    return null;
  }
}

export type GuestAccountResult =
  | { readonly kind: 'created'; readonly account: Account }
  /** Someone already has an account for this email: it is never signed into from here. */
  | { readonly kind: 'email-taken' }
  | { readonly kind: 'failed'; readonly message: string };

export async function createGuestAccount(
  email: string,
  language: Language,
): Promise<GuestAccountResult> {
  try {
    const account = await apiRequest<Account>('/auth/guest', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    return { kind: 'created', account };
  } catch (caught) {
    if (caught instanceof ApiRequestError && caught.code === 'EMAIL_TAKEN') {
      return { kind: 'email-taken' };
    }
    const t = expressBasicCopy[language];
    if (caught instanceof ApiRequestError && caught.status === 429) {
      return { kind: 'failed', message: t.rateLimited };
    }
    if (caught instanceof ApiRequestError && caught.status === 400) {
      return { kind: 'failed', message: t.invalidEmail };
    }
    console.error('FluxRadar could not create a guest account', caught);
    return { kind: 'failed', message: t.accountFailed };
  }
}

/** Mails a sign-in link to an address that already has an account. Never says whether it does. */
export async function requestSignInLink(email: string): Promise<boolean> {
  try {
    await apiRequest('/auth/sign-in-link/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    return true;
  } catch (caught) {
    console.error('FluxRadar could not request a sign-in link', caught);
    return false;
  }
}

export type SiteResult =
  | { readonly kind: 'saved'; readonly profile: SiteProfile }
  | { readonly kind: 'failed'; readonly message: string };

export async function saveSite(site: string, language: Language): Promise<SiteResult> {
  try {
    const { profile } = await apiRequest<{ profile: SiteProfile; created: boolean }>(
      '/profiles/resolve',
      { method: 'POST', body: JSON.stringify({ domain: site }) },
    );
    return { kind: 'saved', profile };
  } catch (caught) {
    console.error('FluxRadar could not save the site for a guest Basic purchase', caught);
    return {
      kind: 'failed',
      message: codedLaunchRefusal(caught, language) ?? expressBasicCopy[language].siteFailed,
    };
  }
}

/**
 * What the business sells, read from its homepage by the same suggestion call
 * the add-a-site form makes. Only a proposal: the visitor sees it and can
 * change it before paying. Null when the site gave nothing to go on.
 */
export async function suggestOfferings(
  profile: SiteProfile,
  language: Language,
): Promise<string | null> {
  try {
    const suggestion = await apiRequest<{ offerings?: string; businessDescription?: string }>(
      '/profiles/suggestions',
      {
        method: 'POST',
        body: JSON.stringify({ domain: profile.domain, targetLanguage: reportLanguage(language) }),
      },
    );
    const text = (suggestion.offerings ?? suggestion.businessDescription ?? '').trim();
    return text === '' ? null : text.slice(0, OFFERINGS_MAX_LENGTH);
  } catch (caught) {
    // A site that refuses the read, or a read already in flight: the visitor
    // writes the line themselves, which is what the field asks anyway.
    if (!(caught instanceof ApiRequestError)) console.error('FluxRadar suggestion failed', caught);
    return null;
  }
}

/** Null when the crawler can read the site; otherwise why not, in the reader's language. */
export function checkSite(profile: SiteProfile, language: Language): Promise<string | null> {
  return readabilityProblem(profile, language);
}

export type PaymentResult =
  /** The tab is on its way to Creem. */
  { readonly kind: 'redirecting' } | { readonly kind: 'failed'; readonly message: string };

/**
 * Saves the business line on the site and opens the Basic checkout.
 *
 * The scope is the scan form's default, clamped to Basic, with no egress
 * location named: the API then suggests the same one it probed from, so the
 * probe the dialog ran is the one the checkout accepts. The idempotency key is
 * the dialog's, reused when the visitor presses Pay again after a failure.
 */
export async function payForBasic(input: {
  readonly account: Account;
  readonly profile: SiteProfile;
  readonly offerings: string;
  readonly knownSite: boolean;
  readonly language: Language;
  readonly aiLanguage?: AiLanguage;
  readonly onCheckoutStarted?: ScanRequest['onCheckoutStarted'];
  readonly idempotencyKey: string;
}): Promise<PaymentResult> {
  const { account, profile, language } = input;
  try {
    const saved = await apiRequest<SiteProfile>(`/profiles/${encodeURIComponent(profile.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ offerings: input.offerings.trim() }),
    });
    await requestScan({
      accountId: account.accountId,
      profileId: profile.id,
      plan: 'Basic',
      scope: scanScopeFrom(clampScopeToPlan(DEFAULT_SCOPE_FORM, 'Basic'), 'Basic', null),
      expectedProfileConfigVersion: input.knownSite ? saved.scanConfigVersion : undefined,
      optInAiProviders: [],
      aiLanguage: input.aiLanguage ?? language,
      internalFreeAccess: false,
      idempotencyKey: input.idempotencyKey,
      onCheckoutStarted: input.onCheckoutStarted ?? storePendingCheckout,
    });
    return { kind: 'redirecting' };
  } catch (caught) {
    console.error('FluxRadar could not open the guest Basic checkout', caught);
    return {
      kind: 'failed',
      message: codedLaunchRefusal(caught, language) ?? expressBasicCopy[language].payFailed,
    };
  }
}
