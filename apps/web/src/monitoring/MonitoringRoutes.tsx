// The screens under /monitoring. One component owns the address: it reads the
// path, draws the matching screen and follows Back and Forward inside the area.
// App.tsx mounts it only while the monitoring screen is open.

import { useCallback, useEffect, useRef, useState } from 'react';

import type { AppModel } from '../app-model';
import { EmptyState, LoadingState, Window } from '../components';
import { useMonitoringAvailability } from './monitoring-api';
import { monitoringRoutesCopy } from './monitoring-routes-copy';
import { SubscriptionButton } from './SubscriptionButton';
import { pathForScreen } from '../app-routes';
import { MonitoredSitesScreen } from './MonitoredSitesScreen';
import { useCancelScreenStartFocusOnUnmount } from './MonitoringLink';
import { NotificationSettingsScreen } from './NotificationSettingsScreen';
import { QuestionDetailScreen } from './QuestionDetailScreen';
import { QuestionsScreen } from './QuestionsScreen';
import { ReportsScreen } from './ReportsScreen';
import { SiteDashboard } from './SiteDashboard';
import { SubscriptionScreen } from './SubscriptionScreen';
import { VisibilitySnapshotPage } from './VisibilitySnapshotPage';

export const MONITORING_BASE_PATH = '/monitoring';

export type MonitoringView =
  | { readonly kind: 'sites' }
  | { readonly kind: 'subscription' }
  | { readonly kind: 'notifications' }
  | { readonly kind: 'snapshot' }
  | { readonly kind: 'site'; readonly siteId: string }
  | { readonly kind: 'reports'; readonly siteId: string }
  | { readonly kind: 'questions'; readonly siteId: string }
  | { readonly kind: 'question'; readonly siteId: string; readonly questionId: string };

/** An address part as typed; a malformed percent sequence is kept as it is, never thrown on. */
function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * The screen an address inside /monitoring names; anything unknown is the sites list.
 * Below a question nothing more is a screen of its own, so a longer address shows the question.
 */
export function monitoringViewFor(pathname: string): MonitoringView {
  const parts = pathname
    .replace(/\/+$/, '')
    .split('/')
    .filter((part) => part !== '')
    .slice(1);
  if (parts[0] === 'subscription') return { kind: 'subscription' };
  if (parts[0] === 'notifications') return { kind: 'notifications' };
  if (parts[0] === 'snapshot') return { kind: 'snapshot' };
  if (parts[0] === 'sites' && parts[1] !== undefined) {
    const siteId = decodePart(parts[1]);
    if (parts[2] === 'reports') return { kind: 'reports', siteId };
    if (parts[2] !== 'questions') return { kind: 'site', siteId };
    return parts[3] === undefined
      ? { kind: 'questions', siteId }
      : { kind: 'question', siteId, questionId: decodePart(parts[3]) };
  }
  return { kind: 'sites' };
}

/** The answer about monitoring could not be read: say so and offer a retry, never leave the address. */
function MonitoringUnavailable(props: { readonly app: AppModel; readonly onRetry: () => void }) {
  const copy = monitoringRoutesCopy[props.app.language];
  return (
    <Window title={copy.windowTitle} className="monitoring-window">
      <div role="alert">
        <EmptyState
          title={copy.unavailableTitle}
          action={<SubscriptionButton onClick={props.onRetry}>{copy.retry}</SubscriptionButton>}
        />
      </div>
    </Window>
  );
}

export function MonitoringRoutes({ app }: { readonly app: AppModel }) {
  const [attempt, setAttempt] = useState(0);
  const availability = useMonitoringAvailability(attempt);
  const { navigate } = app;
  useEffect(() => {
    if (availability !== 'off') return;
    // Only an explicit "off" from the server sends the visitor away. A deployment
    // without monitoring has no such address; the entry is replaced, not pushed, so
    // Back does not land on /monitoring and bounce again.
    window.history.replaceState(null, '', pathForScreen('desktop', null));
    navigate('desktop');
  }, [availability, navigate]);
  if (availability === 'checking') return <LoadingState />;
  if (availability === 'off') return null;
  if (availability === 'unknown') {
    return <MonitoringUnavailable app={app} onRetry={() => setAttempt((count) => count + 1)} />;
  }
  return <EnabledMonitoringRoutes app={app} />;
}

function EnabledMonitoringRoutes({ app }: { readonly app: AppModel }) {
  const [view, setView] = useState<MonitoringView>(() =>
    monitoringViewFor(window.location.pathname),
  );
  useCancelScreenStartFocusOnUnmount();
  useEffect(() => {
    const onPopState = () => setView(monitoringViewFor(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const { openScanById } = app;
  // A scan's issues are a screen of the app outside /monitoring. The entry is pushed first so Back
  // comes home to this page; opening the scan then rewrites that entry with the scan's own address.
  // A second click while the first is opening would push the same address twice, and Back
  // would then land on the scan screen again instead of coming home.
  const isOpeningScan = useRef(false);
  const openScanIssues = useCallback(
    (scanId: string) => {
      if (isOpeningScan.current) return;
      isOpeningScan.current = true;
      const address = pathForScreen('issues', scanId);
      if (window.location.pathname !== address) window.history.pushState(null, '', address);
      void Promise.resolve(openScanById(scanId, 'issues')).finally(() => {
        isOpeningScan.current = false;
      });
    },
    [openScanById],
  );
  switch (view.kind) {
    case 'subscription':
      return <SubscriptionScreen language={app.language} />;
    case 'notifications':
      return <NotificationSettingsScreen language={app.language} />;
    case 'snapshot':
      return (
        <VisibilitySnapshotPage
          language={app.language}
          profiles={app.profiles}
          profilesFailed={app.profilesFailed}
          onReloadProfiles={() => void app.reloadProfiles()}
          onManageSites={() => app.navigate('desktop')}
          onResendVerification={() => void app.resendFromBanner()}
          hasVerifyBanner={app.account?.emailVerified === false && !app.verifyBannerHidden}
        />
      );
    case 'site':
      return (
        <SiteDashboard language={app.language} siteId={view.siteId} onOpenScan={openScanIssues} />
      );
    case 'reports':
      return <ReportsScreen key={view.siteId} language={app.language} siteId={view.siteId} />;
    case 'questions':
      return <QuestionsScreen language={app.language} siteId={view.siteId} />;
    case 'question':
      return (
        <QuestionDetailScreen
          language={app.language}
          siteId={view.siteId}
          questionId={view.questionId}
        />
      );
    default:
      return <MonitoredSitesScreen language={app.language} profiles={app.profiles} />;
  }
}
