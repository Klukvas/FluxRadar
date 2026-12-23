// The screens under /monitoring. One component owns the address: it reads the
// path, draws the matching screen and follows Back and Forward inside the area.
// App.tsx mounts it only while the monitoring screen is open.

import { useEffect, useState } from 'react';

import type { AppModel } from '../app-model';
import { EmptyState, LoadingState, Window } from '../components';
import { useMonitoringAvailability } from './monitoring-api';
import { monitoringRoutesCopy } from './monitoring-routes-copy';
import { SubscriptionButton } from './SubscriptionButton';
import { pathForScreen } from '../app-routes';
import { MonitoredSitesScreen } from './MonitoredSitesScreen';
import { QuestionsScreen } from './QuestionsScreen';
import { SiteDashboard } from './SiteDashboard';
import { SubscriptionScreen } from './SubscriptionScreen';

export const MONITORING_BASE_PATH = '/monitoring';

export type MonitoringView =
  | { readonly kind: 'sites' }
  | { readonly kind: 'subscription' }
  | { readonly kind: 'site'; readonly siteId: string }
  | { readonly kind: 'questions'; readonly siteId: string };

/** The screen an address inside /monitoring names; anything unknown is the sites list. */
export function monitoringViewFor(pathname: string): MonitoringView {
  const parts = pathname
    .replace(/\/+$/, '')
    .split('/')
    .filter((part) => part !== '')
    .slice(1);
  if (parts[0] === 'subscription') return { kind: 'subscription' };
  if (parts[0] === 'sites' && parts[1] !== undefined) {
    const siteId = decodeURIComponent(parts[1]);
    return parts[2] === 'questions' ? { kind: 'questions', siteId } : { kind: 'site', siteId };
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
  useEffect(() => {
    const onPopState = () => setView(monitoringViewFor(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  switch (view.kind) {
    case 'subscription':
      return <SubscriptionScreen language={app.language} />;
    case 'site':
      return <SiteDashboard language={app.language} siteId={view.siteId} />;
    case 'questions':
      return <QuestionsScreen language={app.language} siteId={view.siteId} />;
    default:
      return <MonitoredSitesScreen language={app.language} profiles={app.profiles} />;
  }
}
