import type { Account } from './api';
import type { AppModel } from './app-model';
import { HomeScreen } from './HomeScreen';
import { visitorHandlers, ownerPlanHandlers } from './plan-actions';

/**
 * The home page, for a visitor or for a signed-in owner. Both are the same
 * HomeScreen element with different props, as they were when the shell drew
 * them itself, so a sign-in that lands while the page is showing updates the
 * page instead of drawing it again.
 */
export function HomeRoute({ app }: { readonly app: AppModel }) {
  return app.account === null ? visitorHome(app) : ownerHome(app, app.account);
}

function visitorHome(app: AppModel) {
  const { authMode, changeLanguage, emailAction, entryRoute, error, intent } = app;
  const { language, onAuthed, screen, setError } = app;
  const handlers = visitorHandlers(app);
  return (
    <HomeScreen
      signedIn={false}
      onStart={handlers.onStart}
      onStartSite={handlers.onStartSite}
      onChoosePlan={handlers.onChoosePlan}
      pendingSite={intent?.site ?? null}
      onLogin={handlers.onLogin}
      onRegister={handlers.onRegister}
      onOpenWorkspace={() => undefined}
      scrollTo={entryRoute.scrollTo}
      language={language}
      onLanguageChange={changeLanguage}
      authOpen={screen === 'auth'}
      authAction={emailAction}
      authMode={authMode}
      authError={error}
      onAuthError={setError}
      onAuthed={onAuthed}
      onCloseAuth={handlers.onCloseAuth}
      onGuestAccount={handlers.onGuestAccount}
      onSignInForPlan={handlers.onSignInForPlan}
    />
  );
}

function ownerHome(app: AppModel, account: Account) {
  const { changeLanguage, entryRoute, followIntent, language, navigate, onAuthed } = app;
  const { setError } = app;
  return (
    <HomeScreen
      signedIn
      accountEmail={account.email}
      onStart={() => navigate('desktop')}
      onStartSite={(site) => {
        if (site === null) {
          navigate('desktop');
          return;
        }
        void followIntent({ site, plan: null }, account);
      }}
      onChoosePlan={ownerPlanHandlers(app).onChoosePlan}
      onLogin={() => undefined}
      onRegister={() => undefined}
      onOpenWorkspace={() => navigate('desktop')}
      onOpenScreen={navigate}
      scrollTo={entryRoute.scrollTo}
      language={language}
      onLanguageChange={changeLanguage}
      pendingSite={app.intent?.site ?? null}
      authOpen={app.screen === 'auth' && app.authMode === 'free-check'}
      authAction={null}
      authMode={app.authMode}
      authError={app.error}
      onAuthError={setError}
      onAuthed={onAuthed}
      onCloseAuth={() => navigate('home')}
    />
  );
}
