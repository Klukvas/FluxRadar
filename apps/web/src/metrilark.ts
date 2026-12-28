// Metrilark page views for the public pages of fluxradar.net.
//
// Off unless the build names a project (metrilark-config.ts), and then only on
// the production host and only while the visitor allows the analytics category.
//
// Public pages only. The SDK reads `location.href` by itself and offers no hook
// to clean it: it drops the fragment and every query parameter except `utm_*`
// and `ref`, and guesses which path segments are ids. That is good enough for a
// page anyone can read, and not a guarantee for `/scans/<id>`, the workspace or
// an address holding a one-time token. So the tag is in manual mode, where the
// SDK does not watch the history, and a page view is asked for only when
// `publicPageRoute` knows the page and `hasPrivateEntry` finds no token.
//
// The SDK writes no cookie and no storage.

import { isAnalyticsHost } from './analytics';
import {
  COOKIE_CONSENT_CHANGE_EVENT,
  COOKIE_CONSENT_KEY,
  analyticsAllowed,
} from './browser-consent';
import {
  METRILARK_ENDPOINT,
  METRILARK_SCRIPT_INTEGRITY,
  METRILARK_SCRIPT_URL,
  metrilarkProjectId,
} from './metrilark-config';
import { hasPrivateEntry, publicPageRoute } from './public-page-routing';

export const METRILARK_SCRIPT_ID = 'fluxradar-metrilark';

/** The part of the SDK's tracker this site uses. */
interface MetrilarkTracker {
  readonly pageview: () => string | undefined;
  readonly track: (name: string, properties?: Record<string, unknown>) => string | undefined;
  readonly destroy: () => void;
}

declare global {
  interface Window {
    metrilark?: MetrilarkTracker;
  }
}

let listening = false;
let countedPathname: string | null = null;

function isCountablePage(): boolean {
  const { pathname, search } = window.location;
  return publicPageRoute(pathname) !== null && !hasPrivateEntry(search);
}

function loadScript(projectId: string): void {
  const script = document.createElement('script');
  script.id = METRILARK_SCRIPT_ID;
  script.async = true;
  script.src = METRILARK_SCRIPT_URL;
  script.integrity = METRILARK_SCRIPT_INTEGRITY;
  script.crossOrigin = 'anonymous';
  script.dataset.project = projectId;
  script.dataset.endpoint = METRILARK_ENDPOINT;
  script.dataset.mode = 'manual';
  // The visitor may have moved on, or withdrawn consent, while it was loading.
  script.addEventListener('load', trackMetrilarkPageView);
  document.head.appendChild(script);
}

/** Consent is gone: whatever is queued is dropped and the tracker is removed. */
function stop(): void {
  countedPathname = null;
  window.metrilark?.destroy();
  delete window.metrilark;
  document.getElementById(METRILARK_SCRIPT_ID)?.remove();
}

/**
 * Closes the last public page when the visitor moves to one that is not
 * counted; its time on page would otherwise run on through the workspace.
 *
 * The SDK has no call for this, but a page view ends the one before it even
 * when the new one is refused, and a property with an empty name is refused
 * before anything about the current address is queued.
 */
function endPage(): void {
  if (countedPathname === null) return;
  countedPathname = null;
  window.metrilark?.track('pageview', { '': true });
}

function onStorage(event: StorageEvent): void {
  if (event.key === COOKIE_CONSENT_KEY || event.key === null) trackMetrilarkPageView();
}

/** Call after every screen change; repeated calls for the same path are ignored. */
export function trackMetrilarkPageView(): void {
  const projectId = metrilarkProjectId(import.meta.env.VITE_METRILARK_PROJECT_ID);
  if (projectId === null || !isAnalyticsHost()) return;
  if (!listening) {
    listening = true;
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, trackMetrilarkPageView);
    window.addEventListener('storage', onStorage);
  }
  if (!analyticsAllowed()) return stop();
  if (!isCountablePage()) return endPage();
  if (document.getElementById(METRILARK_SCRIPT_ID) === null) return loadScript(projectId);
  const { pathname } = window.location;
  if (window.metrilark === undefined || pathname === countedPathname) return;
  window.metrilark.pageview();
  countedPathname = pathname;
}

/** Test seam: forgets the tracker and this module's state so each test starts clean. */
export function resetMetrilarkForTests(): void {
  window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, trackMetrilarkPageView);
  window.removeEventListener('storage', onStorage);
  listening = false;
  stop();
}
