import type { Account } from './api';
import type { AppModel } from './app-model';
import type { ChosenPlan } from './Pricing';

/** Every call to action a visitor has opens the sign-in dialog over the page. */
export function visitorHandlers(app: AppModel) {
  const { navigate, setAccount, setAuthMode, setEmailAction, setError, setIntent } = app;
  return {
    // The Basic dialog made a guest account: the page is now the signed-in one.
    onGuestAccount: (account: Account) => setAccount(account),
    onSignInForPlan: (site: string | null, plan: ChosenPlan) => {
      setError(null);
      setIntent({ site, plan });
      setAuthMode('login');
      navigate('auth');
    },
    onStart: () => {
      // A new owner starting a free check needs an account first, so the
      // "run a free homepage check" CTA opens registration (not sign in).
      setError(null);
      setIntent(null);
      setAuthMode('register');
      navigate('auth');
    },
    onStartSite: (site: string | null) => {
      setError(null);
      if (site !== null) setIntent({ site, plan: null });
      setAuthMode('free-check');
      navigate('auth');
    },
    onChoosePlan: (plan: ChosenPlan) => {
      setError(null);
      setIntent({ site: null, plan });
      setAuthMode('register');
      navigate('auth');
    },
    onLogin: () => {
      setError(null);
      setAuthMode('login');
      navigate('auth');
    },
    onRegister: (site?: string | null) => {
      if (site !== undefined) setIntent({ site, plan: null });
      setError(null);
      setAuthMode('register');
      navigate('auth');
    },
    onCloseAuth: () => {
      setError(null);
      setEmailAction(null);
      setIntent(null);
      navigate('home');
    },
  };
}

export function ownerPlanHandlers(app: AppModel) {
  return {
    onChoosePlan: (plan: ChosenPlan) => {
      app.setNewScanPlan(plan);
      app.navigate('new-scan');
    },
  };
}

export interface PlanActions {
  onStartSite?: (site: string | null) => void;
  onChoosePlan: (plan: ChosenPlan) => void;
  onGuestAccount?: (account: Account) => void;
  onSignInForPlan?: (site: string | null, plan: ChosenPlan) => void;
}

export function publicPlanActions(app: AppModel): PlanActions {
  return app.account === null ? visitorHandlers(app) : ownerPlanHandlers(app);
}
