// Where each screen of the app lives in the address bar, and how an address is
// read back into a screen.
//
// A reload, a bookmark, a shared link and the Back button all depend on these
// rules agreeing with each other, so they sit together here rather than
// spread through the component that renders the screens.

import {
  PUBLIC_PAGE_PATHS,
  screenForPublicPage,
  publicPageRoute,
  hasPrivateEntry,
  type PublicPageRoute,
} from './public-page-routing';
import { ADMIN_STATS_PATH } from './admin-stats';
import { isReportReady, type Scan } from './api';
import { isTerminalScanStatus } from './scan-status';
import type { SeoPageId } from './seo';
import { MONITORING_PATH, WORKSPACE_PATHS, type WorkspaceTabScreen } from './workspace-paths';

export type Screen =
  | 'home'
  | 'auth'
  | 'not-found'
  | 'desktop'
  | 'new-scan'
  | 'reports'
  | 'scan'
  | 'results'
  | 'issues'
  | 'integrations'
  | 'faq'
  | 'privacy'
  | 'terms'
  | 'cookies'
  | 'checks'
  | 'bot'
  | 'pricing'
  | 'about'
  | 'geo-audit'
  | 'example-report'
  | 'account'
  | 'monitoring'
  | 'monitoring-landing'
  | 'unsubscribe'
  | 'admin-stats'
  | 'print'
  | 'styleguide';

/**
 * Screens that only exist for a signed-in account.
 *
 * A signed-out visitor who follows one of their URLs is asked to sign in and is
 * then taken to the screen they asked for, rather than being dropped on the
 * marketing home page with no explanation of where their link went.
 */
const WORKSPACE_SCREENS: readonly Screen[] = [
  'desktop',
  'new-scan',
  'reports',
  'scan',
  'results',
  'issues',
  'integrations',
  'account',
  'monitoring',
  'admin-stats',
  'print',
];

/**
 * The page an unsubscribe link in an email opens. It needs no session, and it is not a
 * workspace screen: a signed-out visitor stays on it instead of being asked to sign in.
 */
export const UNSUBSCRIBE_PATH = '/unsubscribe';

/**
 * The public monitoring landing. It lives under the monitoring prefix so the server's SPA
 * rule answers it, and it needs no session, so it is read before the workspace area.
 */
export const MONITORING_LANDING_PATH = `${MONITORING_PATH}/ai-visibility`;

/** The account screen's URL. Not a menu tab: it is reached from the header's address. */
const ACCOUNT_PATH = '/account';

/**
 * The public example report.
 *
 * Named for what it is rather than for a section of the product: it is linked
 * from the home page, the pricing block and the footers, and a stranger
 * following one of those links has to be able to tell from the address that
 * nothing on the page is their own site.
 */
export const EXAMPLE_REPORT_PATH = '/example-report';

/**
 * Where the Creem checkout sends the buyer back to. Not a screen of its own:
 * it is the workspace with the checkout's reference attached, so the
 * confirming window can pick the payment up — and, being a workspace address,
 * a signed-out buyer is asked to sign in and then lands on it.
 */
const CHECKOUT_RETURN_PATH = '/checkout/return';
/** The query parameter Creem echoes the checkout's `request_id` back in. */
const CHECKOUT_RETURN_REFERENCE_PARAM = 'request_id';
/** A checkout reference as the server issues it: `frcs_` and a UUID. */
const CHECKOUT_REFERENCE_PATTERN = /^frcs_[0-9a-f-]{36}$/;

export function isWorkspaceScreen(screen: Screen): boolean {
  return WORKSPACE_SCREENS.includes(screen);
}

/** The pages anyone can read. They render at once and never wait on the API. */
const PUBLIC_DOCUMENTS = [
  'privacy',
  'terms',
  'cookies',
  'checks',
  'faq',
  'bot',
  'pricing',
  'about',
  'geo-audit',
  'example-report',
  'monitoring-landing',
] as const;

export type PublicDocumentScreen = (typeof PUBLIC_DOCUMENTS)[number];

export function isPublicDocument(screen: Screen): screen is PublicDocumentScreen {
  return (PUBLIC_DOCUMENTS as readonly Screen[]).includes(screen);
}

/**
 * The URL a screen lives at.
 *
 * Every workspace screen has one, which is the whole point: a reload, a
 * bookmark, a shared link and the browser's back button all have to land the
 * owner where they were, and a screen that shares `/` with another one cannot
 * do that.
 */
export function pathForScreen(screen: Screen, scanId: string | null): string {
  switch (screen) {
    case 'desktop':
    case 'new-scan':
    case 'reports':
    case 'integrations':
      return WORKSPACE_PATHS[screen];
    case 'checks':
      return '/checks';
    case 'bot':
      return '/bot';
    case 'example-report':
      return EXAMPLE_REPORT_PATH;
    case 'pricing':
      return PUBLIC_PAGE_PATHS.pricing;
    case 'about':
      return PUBLIC_PAGE_PATHS.about;
    case 'geo-audit':
      return PUBLIC_PAGE_PATHS.geoAudit;
    case 'faq':
      return '/faq';
    case 'privacy':
      return '/privacy';
    case 'terms':
      return '/terms';
    case 'cookies':
      return '/cookies';
    case 'scan':
    case 'results':
      // A report screen without a scan is the reports list, not a broken URL.
      return scanId === null ? '/reports' : `/scans/${encodeURIComponent(scanId)}`;
    case 'issues':
      return scanId === null ? '/reports' : `/scans/${encodeURIComponent(scanId)}/issues`;
    case 'print':
      return scanId === null ? '/reports' : `/scans/${encodeURIComponent(scanId)}/report`;
    case 'account':
      return ACCOUNT_PATH;
    case 'monitoring':
      return MONITORING_PATH;
    case 'monitoring-landing':
      return MONITORING_LANDING_PATH;
    case 'unsubscribe':
      return UNSUBSCRIBE_PATH;
    case 'admin-stats':
      return ADMIN_STATS_PATH;
    default:
      return '/';
  }
}

/** The query parameter the new-scan screen keeps its chosen site in. */
export const SCAN_PROFILE_PARAM = 'profile';

/**
 * The new-scan screen's address, with the site it is set up for.
 *
 * `/scan` carried no identifier, so a reload — the thing an owner does when a
 * form looks stuck — dropped the chosen site and the form reopened on whichever
 * profile happened to be first. The id is the owner's own saved profile and is
 * read back only if it still names one of their profiles.
 */
export function newScanPath(profileId: string | null): string {
  const base = WORKSPACE_PATHS['new-scan'];
  if (profileId === null || profileId === '') return base;
  return `${base}?${SCAN_PROFILE_PARAM}=${encodeURIComponent(profileId)}`;
}

export interface InitialRoute {
  readonly screen: Screen;
  readonly scanId: string | null;
  /**
   * The site the new-scan address names, or null on every other address and on
   * a `/scan` with none. Untrusted — anyone can type an address — so it is
   * matched against the account's own profiles before anything is selected.
   */
  readonly profileId: string | null;
  readonly emailAction: { readonly kind: 'verify' | 'reset'; readonly token: string } | null;
  /** Home section to scroll to on entry, used by legacy links such as /plans. */
  readonly scrollTo: 'pricing' | null;
  /**
   * The checkout a Creem return address names, or null on any other address.
   * Nothing in it grants anything: it only says which payment to poll for.
   */
  readonly checkoutReturn: { readonly reference: string } | null;
}

/**
 * Workspace paths that carry no identifier, read back to their screens. Built
 * from `WorkspaceTabScreen`, so an entry in the table that is not a `Screen`
 * fails to compile here instead of routing to nothing.
 */
const SCREEN_BY_WORKSPACE_PATH: Readonly<Record<string, Screen>> = Object.fromEntries(
  (Object.keys(WORKSPACE_PATHS) as WorkspaceTabScreen[]).map(
    (screen) => [WORKSPACE_PATHS[screen], screen] as const,
  ),
);

/** A screen reached by its path alone, with nothing else to carry. */
function plainRoute(screen: Screen): InitialRoute {
  return {
    screen,
    scanId: null,
    profileId: null,
    emailAction: null,
    scrollTo: null,
    checkoutReturn: null,
  };
}

/**
 * The return from a Creem checkout. The reference is untrusted — anyone can
 * type an address — and is accepted only in the exact shape the server issues,
 * so a crafted value never reaches the status endpoint. A return with no usable
 * reference is just the workspace.
 */
function checkoutReturnRoute(search: string): InitialRoute {
  const reference = new URLSearchParams(search).get(CHECKOUT_RETURN_REFERENCE_PARAM);
  const checkoutReturn =
    reference !== null && CHECKOUT_REFERENCE_PATTERN.test(reference) ? { reference } : null;
  return { ...plainRoute('desktop'), checkoutReturn };
}

/** The link in a verification or password-reset email, when the address carries one. */
function emailActionFrom(search: string): InitialRoute['emailAction'] {
  const params = new URLSearchParams(search);
  const verifyToken = params.get('verify_email');
  const resetToken = params.get('reset_token');
  return verifyToken !== null
    ? { kind: 'verify', token: verifyToken }
    : resetToken !== null
      ? { kind: 'reset', token: resetToken }
      : null;
}

/** The address of the sign-in dialog on its own: it opens over the home page. */
const LOGIN_PATH = '/login';

/** Paths that are the home page under another spelling, not a missing page. */
const HOME_ALIAS_PATHS: readonly string[] = ['/', '/index.html'];

/** The screen for a path no table knows: the home page only for its own spellings, else "not found". */
function unknownPathScreen(path: string): Screen {
  return HOME_ALIAS_PATHS.includes(path) ? 'home' : 'not-found';
}

/**
 * A path no table knows: an email link signs in first, else the legacy hash
 * screens, else a "page not found" screen. Only the home page's own spellings
 * land on home, so a mistyped or removed address no longer looks like a
 * working page (nginx answers such paths with a 404 status to match).
 */
function fallbackRoute(
  emailAction: InitialRoute['emailAction'],
  hash: string,
  path: string,
): InitialRoute {
  const route = hash.slice(1);
  return {
    screen:
      emailAction !== null
        ? 'auth'
        : route === 'styleguide'
          ? 'styleguide'
          : route === 'integrations'
            ? 'integrations'
            : unknownPathScreen(path),
    scanId: null,
    profileId: null,
    emailAction,
    scrollTo: null,
    checkoutReturn: null,
  };
}

export function initialPublicRoute(route: PublicPageRoute): InitialRoute {
  return plainRoute(screenForPublicPage(route.page));
}

export function readInitialRoute(): InitialRoute {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const emailAction = emailActionFrom(window.location.search);
  if (new URLSearchParams(window.location.search).has('google_auth_error'))
    return plainRoute('auth');
  // Public, with its token and kind in the query and nothing else to read from the address.
  if (path === UNSUBSCRIBE_PATH) return plainRoute('unsubscribe');
  const publicRoute = publicPageRoute(path);
  if (
    publicRoute !== null &&
    !hasPrivateEntry(window.location.search) &&
    window.location.hash !== '#styleguide' &&
    window.location.hash !== '#integrations'
  )
    return initialPublicRoute(publicRoute);
  if (path === '/privacy') return plainRoute('privacy');
  if (path === '/terms') return plainRoute('terms');
  if (path === '/cookies') return plainRoute('cookies');
  if (path === '/checks') return plainRoute('checks');
  if (path === '/bot') return plainRoute('bot');
  if (path === EXAMPLE_REPORT_PATH) return plainRoute('example-report');
  if (path === '/pricing') return plainRoute('pricing');
  if (path === '/about') return plainRoute('about');
  if (path === '/geo-audit') return plainRoute('geo-audit');
  if (path === '/faq') return plainRoute('faq');
  if (path === ACCOUNT_PATH) return plainRoute('account');
  if (path === MONITORING_LANDING_PATH) return plainRoute('monitoring-landing');
  // The monitoring area keeps its own sub-addresses; the screen reads the rest.
  if (path === MONITORING_PATH || path.startsWith(`${MONITORING_PATH}/`)) {
    return plainRoute('monitoring');
  }
  if (path === LOGIN_PATH) return plainRoute('auth');
  // Owner-only and linked from no menu; the API decides who sees numbers.
  if (path === ADMIN_STATS_PATH) return plainRoute('admin-stats');
  // The standalone plans screen was folded into the home pricing section. Old
  // /plans links keep working by landing there instead of on an unknown route.
  if (path === '/plans') return { ...plainRoute('home'), scrollTo: 'pricing' };
  if (path === CHECKOUT_RETURN_PATH) return checkoutReturnRoute(window.location.search);
  const workspaceScreen = SCREEN_BY_WORKSPACE_PATH[path];
  if (workspaceScreen === 'new-scan') {
    const profileId = new URLSearchParams(window.location.search).get(SCAN_PROFILE_PARAM);
    return { ...plainRoute(workspaceScreen), profileId: profileId === '' ? null : profileId };
  }
  if (workspaceScreen !== undefined) return plainRoute(workspaceScreen);
  return readScanRoute(path) ?? fallbackRoute(emailAction, window.location.hash, path);
}

/** `/scans/:id`, `/scans/:id/issues` and `/scans/:id/report`, or null when the path is none. */
function readScanRoute(path: string): InitialRoute | null {
  const match = /^\/scans\/([^/]+)(\/issues|\/report)?$/.exec(path);
  if (match?.[1] === undefined) return null;
  try {
    const scanId = decodeURIComponent(match[1]);
    if (scanId.length === 0) return null;
    return {
      screen: match[2] === undefined ? 'scan' : match[2] === '/report' ? 'print' : 'issues',
      scanId,
      profileId: null,
      emailAction: null,
      scrollTo: null,
      checkoutReturn: null,
    };
  } catch {
    // Treat a malformed deep link like any other unknown public route.
    return null;
  }
}

/** Which screen of a scan a scan URL asked for. */
export function scanRoutePreference(screen: Screen): 'auto' | 'issues' | 'print' {
  return screen === 'issues' || screen === 'print' ? screen : 'auto';
}

export function isTerminalScan(scan: Scan): boolean {
  return isTerminalScanStatus(scan.status) && isReportReady(scan);
}

/**
 * Which public document a screen is, for search engines.
 *
 * `auth` is the home page with a modal over it, and `styleguide` is an internal
 * reference; everything else that is not a listed public page sits behind
 * sign-in and is marked as not indexable rather than described as something it
 * is not.
 */
export function seoPageForScreen(screen: Screen): SeoPageId {
  switch (screen) {
    case 'home':
    case 'auth':
      return 'home';
    case 'pricing':
      return 'pricing';
    case 'about':
      return 'about';
    case 'geo-audit':
      return 'geoAudit';
    case 'faq':
      return 'faq';
    case 'checks':
      return 'checks';
    case 'bot':
      return 'bot';
    case 'example-report':
      return 'exampleReport';
    case 'privacy':
      return 'privacy';
    case 'terms':
      return 'terms';
    case 'cookies':
      return 'cookies';
    default:
      return 'workspace';
  }
}
