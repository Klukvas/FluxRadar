// The screens under /monitoring. One component owns the address: it reads the
// path, draws the matching screen and follows Back and Forward inside the area.
// App.tsx mounts it only while the monitoring screen is open.

import { useEffect, useState } from 'react';

import type { AppModel } from '../app-model';
import { LoadingState } from '../components';
import { useMonitoringAvailability } from './monitoring-api';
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

export function MonitoringRoutes({ app }: { readonly app: AppModel }) {
  const availability = useMonitoringAvailability();
  const { navigate } = app;
  useEffect(() => {
    if (availability !== 'off') return;
    // A deployment without monitoring has no such address. The entry is replaced,
    // not pushed, so Back does not land on /monitoring and bounce again.
    window.history.replaceState(null, '', pathForScreen('desktop', null));
    navigate('desktop');
  }, [availability, navigate]);
  if (availability === 'checking') return <LoadingState />;
  if (availability === 'off') return null;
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
  const openSubscription = () => {
    window.history.pushState(null, '', `${MONITORING_BASE_PATH}/subscription`);
    setView({ kind: 'subscription' });
    window.scrollTo({ top: 0, left: 0 });
  };

  switch (view.kind) {
    case 'subscription':
      return <SubscriptionScreen language={app.language} />;
    case 'site':
      return <SiteDashboard language={app.language} siteId={view.siteId} />;
    case 'questions':
      return <QuestionsScreen language={app.language} siteId={view.siteId} />;
    default:
      return (
        <MonitoredSitesScreen
          language={app.language}
          profiles={app.profiles}
          onOpenSubscription={openSubscription}
        />
      );
  }
}
