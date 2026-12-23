// After a sign-in the app opens the screen the visitor's link named. For monitoring that
// screen has addresses of its own (/monitoring/subscription, a site's questions), and a
// plain navigate('monitoring') would shorten them all to /monitoring.

import type { Navigate } from '../app-navigation';
import { MONITORING_PATH } from '../workspace-paths';

/**
 * Opens the monitoring area at the address the visitor arrived on. The entry is
 * rewritten in place, so the history gets one entry, not two.
 */
export function navigateToMonitoringKeepingAddress(navigate: Navigate): void {
  const { pathname, search } = window.location;
  const isSubAddress = pathname.startsWith(`${MONITORING_PATH}/`);
  if (!isSubAddress) {
    navigate('monitoring');
    return;
  }
  // `navigate` replaces an entry that already has its path, and pushes otherwise.
  window.history.replaceState(null, '', MONITORING_PATH);
  navigate('monitoring');
  // The monitoring routes read the address when they draw, which is after this returns.
  window.history.replaceState(null, '', `${pathname}${search}`);
}
