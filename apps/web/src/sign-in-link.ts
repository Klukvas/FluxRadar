// The sign-in link from an email: `?sign_in_token=` on any address.
//
// The API mails it after a purchase (to `/scans/<id>`) and on request (to `/`).
// A guest who bought with an email alone has no password, so this link is how
// they get back to the report they paid for. The token is spent before the
// session is read, so the session that read finds is the one the link opened,
// and the address the link named then opens as it would for any owner.

import { ApiRequestError, apiRequest, type Account } from './api';
import { normalizeSiteAddress } from './site-address-input';
import type { Language } from './i18n';

export const SIGN_IN_TOKEN_PARAM = 'sign_in_token';

export const SIGN_IN_LINK_FAILED: Record<Language, string> = {
  en: 'That sign-in link has expired or has already been used. Sign in here, or choose “Forgot password?” and we will email you a new link.',
  uk: 'Це посилання для входу вже недійсне або ним уже скористалися. Увійдіть тут або натисніть «Забули пароль?», і ми надішлемо нове посилання.',
  ru: 'Эта ссылка для входа уже недействительна или ею уже воспользовались. Войдите здесь или нажмите «Забыли пароль?», и мы пришлём новую ссылку.',
};

export interface SignInLinkOutcome {
  readonly signedIn: boolean;
  readonly site: string | null;
}

// One spend per page load. React runs a mount effect twice in development, and
// the second run finds the token already gone from the address; it must wait
// for the same request rather than read the session before the cookie is set.
let spending: Promise<SignInLinkOutcome> | null = null;

/**
 * Takes the token out of the address bar and spends it, once.
 *
 * Null when the address carries no token and none is being spent. The token
 * leaves the address before the request starts, so it is not left in the
 * history, a bookmark or a shared link even if the request fails.
 */
export function spendSignInLinkFromAddress(): Promise<SignInLinkOutcome> | null {
  const url = new URL(window.location.href);
  const token = url.searchParams.get(SIGN_IN_TOKEN_PARAM);
  if (token === null && !url.searchParams.has('free_check_site')) return spending;
  const parsed = normalizeSiteAddress(url.searchParams.get('free_check_site') ?? '');
  const site = parsed.ok ? parsed.origin : null;
  url.searchParams.delete('free_check_site');
  url.searchParams.delete(SIGN_IN_TOKEN_PARAM);
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  if (token === null) return spending;
  spending = apiRequest<Account>('/auth/sign-in-link/consume', {
    method: 'POST',
    body: JSON.stringify({ token }),
  }).then(
    (): SignInLinkOutcome => ({ signedIn: true, site }),
    (caught: unknown): SignInLinkOutcome => {
      // A used or expired link is an ordinary answer; anything else is worth a line.
      if (!(caught instanceof ApiRequestError))
        console.error('FluxRadar sign-in link failed', caught);
      return { signedIn: false, site };
    },
  );
  return spending;
}

export function finishSignInLink(
  spent: Promise<SignInLinkOutcome> | null,
  outcome: SignInLinkOutcome | null,
): string | null {
  if (!spent || spending !== spent) return null;
  spending = null;
  return outcome?.signedIn ? outcome.site : null;
}

export function resetSignInLinkForTests(): void {
  spending = null;
}
