import { useCallback, useEffect, useState, type ReactNode } from 'react';

// Several of these modules bring their own stylesheet, and stylesheets cascade in
// the order they are first imported, all of them ahead of base.css below. Moving
// an import can reorder the cascade.
import { AlertDialog, Button, Notice, LoadingState, Window } from './components';
import type { Account } from './api';
import { AccountRoute, PasswordResetRoute } from './AccountRoutes';
import { AdminStatsScreen } from './AdminStats';
import { useAppModel, type AppModel, type AppModelProps } from './app-model';
import { publicPageRoute, publicPagePath, hasPrivateEntry } from './public-page-routing';
import { isPublicDocument, readInitialRoute, type InitialRoute } from './app-routes';
import { accountCopy } from './account-copy';
import { CookieConsent } from './CookieConsent';
import { DesktopRoute, IntegrationsRoute, ReportsRoute } from './SiteRoutes';
import { publicPlanActions, visitorHandlers } from './plan-actions';
import { HomeRoute } from './HomeRoute';
import { AuthDialog } from './HomeScreen';
import { copy, readInitialLanguage, storeLanguage, type Language } from './i18n';
import { NotFoundScreen } from './NotFoundScreen';
import { OnboardingTour } from './OnboardingTour';
import { PublicDocument } from './PublicDocument';
import {
  CheckoutRoute,
  IssuesRoute,
  NewScanRoute,
  PrintRoute,
  ResultsRoute,
  ScanRoute,
} from './ScanRoutes';
import { CheckoutRecovery } from './Checkout';
import { MonitoringRoutes } from './monitoring/MonitoringRoutes';
import { MonitoringLanding } from './MonitoringLanding';
import { UnsubscribeScreen } from './monitoring/UnsubscribeScreen';
import { OfflineBanner } from './OfflineBanner';
import { Styleguide } from './Styleguide';
import { StartingFreeCheck } from './StartingFreeCheck';
import { SupportWidget } from './SupportWidget';
import { AppFrame, VerifyBanner, WorkspaceFooter, WorkspaceHeader } from './WorkspaceChrome';
import './styles/base.css';
import './styles/public-language.css';
import './styles/account.css';
import './styles/narrow-screens.css';
import { siteChromeCopy } from './site-chrome-copy';

interface AppProps {
  readonly initialRoute?: InitialRoute;
  readonly initialLanguage?: Language;
}

/**
 * The address decides, once, whether the app starts a session at all: the unsubscribe page
 * from an email is public and must not read or restore one, so it never reaches the app model.
 */
export function App(props: AppProps = {}) {
  const [entryRoute] = useState<InitialRoute>(() => props.initialRoute ?? readInitialRoute());
  if (entryRoute.screen === 'unsubscribe') {
    return <UnsubscribePage initialLanguage={props.initialLanguage} />;
  }
  return <SessionApp initialRoute={entryRoute} initialLanguage={props.initialLanguage} />;
}

function UnsubscribePage({ initialLanguage }: { readonly initialLanguage?: Language }) {
  const [language, setLanguage] = useState<Language>(
    () => initialLanguage ?? readInitialLanguage(),
  );
  const changeLanguage = useCallback((next: Language) => {
    setLanguage(next);
    storeLanguage(next);
  }, []);
  return <UnsubscribeScreen language={language} onLanguageChange={changeLanguage} />;
}

function SessionApp({ initialRoute, initialLanguage }: AppProps) {
  const [language, setLanguage] = useState<Language>(
    () => initialLanguage ?? readInitialLanguage(),
  );
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const changeLanguage = useCallback((next: Language) => {
    setLanguage(next);
    storeLanguage(next);
    const route = publicPageRoute(window.location.pathname);
    if (route !== null && !hasPrivateEntry(window.location.search) && route.language !== next) {
      const params = new URLSearchParams(window.location.search);
      params.delete('lang');
      const search = params.toString();
      window.history.pushState(
        null,
        '',
        publicPagePath(route.page, next) + (search ? '?' + search : '') + window.location.hash,
      );
    }
  }, []);
  // The support form floats over every screen, so it lives beside the screens
  // rather than in each of them; all it needs from the session is whose
  // address a reply goes to.
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const changeAccount = useCallback((next: Account | null) => {
    setAccountEmail(next?.email ?? null);
  }, []);
  return (
    <>
      <AppContent
        initialRoute={initialRoute}
        language={language}
        changeLanguage={changeLanguage}
        onAccountChange={changeAccount}
      />
      <SupportWidget language={language} accountEmail={accountEmail} />
      {mounted ? <CookieConsent language={language} /> : null}
    </>
  );
}

function AppContent(props: AppModelProps) {
  const app = useAppModel(props);
  const { account, changeLanguage, language, navigate, screen } = app;
  if (screen === 'styleguide') {
    return (
      <Styleguide onNavigate={navigate} language={language} onLanguageChange={changeLanguage} />
    );
  }
  if (screen === 'not-found') return <NotFoundScreen app={app} />;
  // Keep the invoking control, form values and navigation guard mounted under auth.
  const documentScreen = screen === 'auth' && app.authOrigin ? app.authOrigin.screen : screen;
  if (documentScreen === 'monitoring-landing') return <MonitoringLanding app={app} />;
  if (isPublicDocument(documentScreen)) {
    const planActions = publicPlanActions(app);
    if (screen === 'auth') {
      const { onCloseAuth } = visitorHandlers(app);
      planActions.renderAuth = (openBasic) => (
        <AuthDialog
          language={language}
          signedIn={account !== null}
          pendingSite={app.intent?.site ?? null}
          authAction={app.emailAction}
          authMode={app.authMode}
          authError={app.error}
          onAuthError={app.setError}
          onAuthed={app.onAuthed}
          onCloseAuth={onCloseAuth}
          onBasic={() => {
            onCloseAuth();
            openBasic();
          }}
        />
      );
    }
    return (
      <PublicDocument
        planActions={planActions}
        screen={documentScreen}
        language={language}
        onLanguageChange={changeLanguage}
        signedIn={account !== null}
      />
    );
  }
  return <SessionScreen app={app} />;
}

/**
 * The screens that wait for the session: the boot window, then the home page,
 * the print view or the workspace.
 */
function SessionScreen({ app }: { readonly app: AppModel }) {
  const {
    account,
    booting,
    clearNotice,
    entryRoute,
    language,
    notice,
    retrySession,
    screen,
    selectedScan,
    sessionError,
  } = app;
  // Auth and home have different numbers of banners. Keep the same HomeRoute
  // when closing auth and opening its locally owned Basic dialog in one click.
  const home = <HomeRoute key="home" app={app} />;
  if (screen === 'home' && entryRoute.emailAction === null && entryRoute.checkoutReturn === null) {
    return (
      <>
        <OfflineBanner language={language} />
        {notice ? (
          <Notice
            message={notice}
            onClose={clearNotice}
            closeLabel={accountCopy[language].banner.dismiss}
          />
        ) : null}
        {sessionError ? (
          <Notice
            message={siteChromeCopy[language].sessionUncheckable}
            onClose={retrySession}
            closeLabel={siteChromeCopy[language].retry}
          />
        ) : null}
        {home}
        <StartingFreeCheck site={app.startingCheckFor} language={language} />
      </>
    );
  }
  if (booting) {
    return (
      <AppFrame app={app} className="app-shell" active="desktop" signedIn={false}>
        <Window title={copy[language].workspace.booting} terminal>
          <LoadingState />
        </Window>
      </AppFrame>
    );
  }
  if (sessionError) {
    const unavailable = siteChromeCopy[language].unavailable;
    return (
      <AppFrame app={app} className="app-shell" active="desktop" signedIn={false}>
        <Window title={unavailable.title} terminal>
          <p>{unavailable.body}</p>
          <Button onClick={retrySession}>{unavailable.retry}</Button>
        </Window>
      </AppFrame>
    );
  }
  // Shown over whichever surface is current: "your account was deleted" is said
  // on the home page the owner lands on.
  const noticeElement = notice ? (
    <Notice
      message={notice}
      onClose={clearNotice}
      closeLabel={accountCopy[language].banner.dismiss}
    />
  ) : null;

  if (account === null || (screen === 'auth' && app.authMode === 'free-check')) {
    return (
      <>
        <OfflineBanner language={language} />
        {noticeElement}
        {home}
      </>
    );
  }

  // Signed in on home while an email action or checkout return is being
  // processed: the same surface as the branches above, so it carries the
  // banner too rather than being the one home view where going offline is
  // silent.
  if (screen === 'home')
    return (
      <>
        <OfflineBanner language={language} />
        {home}
        <StartingFreeCheck site={app.startingCheckFor} language={language} />
      </>
    );

  // The client report is a document, not a workspace window: it is drawn on its
  // own so what prints is the report and nothing around it.
  if (screen === 'print') {
    const printScanId = selectedScan?.id ?? entryRoute.scanId;
    if (printScanId !== null) return <PrintRoute app={app} printScanId={printScanId} />;
  }

  return (
    // `workspace-shell` makes the shell a column the desktop stretches to fill,
    // which is what gives the footer below a floor to sink to on a report short
    // enough not to fill the viewport.
    <AppFrame app={app} className="app-shell workspace-shell" active={screen} signedIn>
      <Workspace app={app} account={account} noticeElement={noticeElement} />
    </AppFrame>
  );
}

interface WorkspaceProps {
  readonly app: AppModel;
  readonly account: Account;
  readonly noticeElement: ReactNode;
}

/**
 * The workspace, one slot per surface in the order they are drawn. Each screen
 * keeps its own slot, so switching screens unmounts one and mounts the other.
 */
function Workspace({ app, account, noticeElement }: WorkspaceProps) {
  const {
    checkoutVisible,
    emailAction,
    error,
    issueRuleFilter,
    language,
    pendingCheckout,
    resumeCheckout,
    screen,
    tourOpen,
  } = app;
  const { finishOnboarding, selectedScan, setError, skipOnboarding, verifyBannerHidden } = app;
  // While a free check is being started, no screen is drawn under its window:
  // the add-a-site form a new account opens by itself would sit there usable,
  // and could restore an old draft nobody can see.
  if (app.startingCheckFor !== null) {
    return (
      <>
        <WorkspaceHeader app={app} account={account} />
        <StartingFreeCheck site={app.startingCheckFor} language={language} />
        <WorkspaceFooter language={language} />
      </>
    );
  }
  return (
    <>
      <WorkspaceHeader app={app} account={account} />
      {account.emailVerified === false && !verifyBannerHidden && screen !== 'account' ? (
        <VerifyBanner app={app} account={account} />
      ) : null}
      {error ? (
        <AlertDialog message={error} language={language} floating onClose={() => setError(null)} />
      ) : null}
      {noticeElement}
      <OfflineBanner language={language} />
      {pendingCheckout !== null && !checkoutVisible ? (
        <CheckoutRecovery
          language={language}
          onResume={resumeCheckout}
          onStopTracking={app.endCheckout}
        />
      ) : null}
      {screen === 'auth' && emailAction?.kind === 'reset' ? <PasswordResetRoute app={app} /> : null}
      {screen === 'account' ? <AccountRoute app={app} account={account} /> : null}
      {screen === 'admin-stats' ? <AdminStatsScreen /> : null}
      {screen === 'desktop' ? <DesktopRoute app={app} /> : null}
      {screen === 'reports' ? <ReportsRoute app={app} /> : null}
      {pendingCheckout !== null && checkoutVisible ? (
        <CheckoutRoute app={app} pendingCheckout={pendingCheckout} />
      ) : null}
      {screen === 'new-scan' && pendingCheckout === null ? (
        <NewScanRoute app={app} account={account} />
      ) : null}
      {screen === 'scan' ? <ScanRoute app={app} /> : null}
      {screen === 'results' ? <ResultsRoute app={app} /> : null}
      {screen === 'issues' ? (
        <IssuesRoute
          // Remounted per report and per problem, so a filter from one never
          // leaks into another.
          key={`${selectedScan?.id ?? 'none'}:${issueRuleFilter ?? ''}`}
          app={app}
        />
      ) : null}
      {screen === 'integrations' ? <IntegrationsRoute app={app} /> : null}
      {screen === 'monitoring' ? <MonitoringRoutes app={app} /> : null}
      {tourOpen && screen === 'desktop' ? (
        <OnboardingTour language={language} onFinish={finishOnboarding} onSkip={skipOnboarding} />
      ) : null}
      <WorkspaceFooter language={language} />
    </>
  );
}
