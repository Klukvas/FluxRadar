// Every URL a notification carries, built from the frontend origin (FRONTEND_ORIGIN).
//
// The unsubscribe link has two forms on purpose. The mail client's one-click POST goes to the
// API (`List-Unsubscribe`); the link a person clicks in the body goes to the web page, which
// asks before it posts. Both carry exactly the keys `token` and `kind`.

import type { UnsubscribeKind } from '@fluxradar/contracts';

function originWithoutTrailingSlash(frontendOrigin: string): string {
  return frontendOrigin.replace(/\/+$/, '');
}

function unsubscribeQuery(token: string, kind: UnsubscribeKind): string {
  return `token=${encodeURIComponent(token)}&kind=${kind}`;
}

/** The URL of the `List-Unsubscribe` header. The production proxy strips `/api`. */
export function unsubscribeApiUrl(
  frontendOrigin: string,
  token: string,
  kind: UnsubscribeKind,
): string {
  return `${originWithoutTrailingSlash(frontendOrigin)}/api/monitoring/unsubscribe?${unsubscribeQuery(token, kind)}`;
}

/** The web page the body link opens. */
export function unsubscribePageUrl(
  frontendOrigin: string,
  token: string,
  kind: UnsubscribeKind,
): string {
  return `${originWithoutTrailingSlash(frontendOrigin)}/unsubscribe?${unsubscribeQuery(token, kind)}`;
}

/** The notification settings of the signed-in customer. */
export function settingsPageUrl(frontendOrigin: string): string {
  return `${originWithoutTrailingSlash(frontendOrigin)}/monitoring/notifications`;
}

export function sitePageUrl(frontendOrigin: string, siteId: string): string {
  return `${originWithoutTrailingSlash(frontendOrigin)}${sitePath(siteId)}`;
}

/** The app path of the list of monitored sites. */
export const SITES_PATH = '/monitoring';

/** The path of a site inside the app: what an action or alert stores as `appPath`. */
export function sitePath(siteId: string): string {
  return `/monitoring/sites/${encodeURIComponent(siteId)}`;
}

/** An app path (stored as a path) joined to the origin; anything that is not a path is dropped. */
export function appUrl(frontendOrigin: string, appPath: string): string | null {
  if (!appPath.startsWith('/') || appPath.startsWith('//')) return null;
  return `${originWithoutTrailingSlash(frontendOrigin)}${appPath}`;
}
