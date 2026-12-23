// The screens under /monitoring. One component owns the address: it reads the
// path, draws the matching screen and follows Back and Forward inside the area.
// App.tsx mounts it only while the monitoring screen is open.

import { useEffect, useState } from 'react';

import type { AppModel } from '../app-model';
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
