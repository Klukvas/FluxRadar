import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { flushSync } from 'react-dom';

import {
  apiRequest,
  mintIdempotencyKey,
  type CheckoutConfig,
  type EgressLocation,
  type Scan,
  type SiteProfile,
} from './api';
import { AI_PROCESSING_OPT_IN_PROVIDERS } from './ai-processing-notice';
import type { AiProcessingOptInProvider } from './ai-processing-notice';
import { parseApiCheckLines, type ApiCheckLineProblem } from './api-check-lines';
import { useCheckoutConfig, type PendingCheckout } from './Checkout';
import {
  effectiveEgressLocation,
  ownerEgressChoice,
  suggestedEgressLocationId,
  useLaunchConfig,
  type LaunchConfigState,
} from './egress-location';
import { copy, type Language } from './i18n';
import { launchErrorMessage } from './launch-errors';
import { useMarketContextGate, type MarketContextGate } from './market-context-gate';
import { expertSettingsChanged, useFollowSelectedProfile } from './new-scan-form-rules';
import {
  configurationStateOf,
  configurationStatusLabel,
  restoredProfileForm,
  scopeFromLastScan,
  type ConfigurationState,
} from './new-scan-configuration';
import { usePlanSelected } from './funnel-analytics';
import { useFreeAiLanguage, type FreeAiLanguage } from './use-free-ai-language';
import { requestScan } from './new-scan-request';
import { PAID_PLAN_ORDER, PLAN_MODULES, type PaidPlan, type Plan } from './plan-modules';
import {
  DEFAULT_SCOPE_FORM,
  clampScopeToPlan,
  invalidScopeFields,
  invalidSeedLines,
  profileScanConfigFingerprint,
  profileScanConfigFromForm,
  scanScopeFrom,
  scopeFormFromProfileConfig,
  type ScanScopeForm,
  type ScopeNumberField,
} from './scan-scope';

/**
 * Everything the new-scan screen knows and can do, minus how it looks.
 *
 * The screen owns a configuration saved per profile, a plan that clamps the
 * limits under it, a robots.txt override, a validation pass that has to run
 * before a checkout opens, and a purchase only the provider's webhook can
 * complete. That is one subject, and it sat 400 lines deep inside a component
 * whose other half is the form's markup, so the file holding it changed for
 * both reasons at once. It lives here; the screen destructures it and renders.
 *
 * Two neighbours carry what is not about holding form state: where the starting
 * settings come from (`new-scan-configuration.ts`) and which request actually
 * creates a scan (`new-scan-request.ts`).
 */

/** The form control each number field the scope validator can reject lives in. */
const SCOPE_FIELD_NAMES: Readonly<Record<ScopeNumberField, string>> = {
  maxPages: 'scan-max-pages',
  maxDepth: 'scan-max-depth',
};

export interface NewScanFormProps {
  accountId: string;
  onCheckoutStarted: (pending: PendingCheckout) => void;
  profiles: readonly SiteProfile[];
  selectedProfile: SiteProfile | null;
  internalFreeAccess: boolean;
  /** The account's one free check is spent, so Free is shown unavailable. */
  freeCheckUsed?: boolean;
  language: Language;
  onCreated: (scan: Scan) => void;
  /** Reloads saved profiles after their configuration changes. */
  onProfilesChanged: () => Promise<void>;
  onClose: () => void;
  onError: (value: string) => void;
  /**
   * The plan the owner already chose — on the pricing cards before signing up,
   * with a report's upgrade button (Complete from a Free report's upsell or
   * locked preview, and from a locked Action Plan), or on the dashboard card
   * (Basic after a Free scan).
   * Applied once, and only when that plan can actually be bought here. Once
   * applied, the request stands — including when the site's saved settings load
   * or reload afterwards — until the owner picks a plan themselves.
   */
  initialPlan?: Plan | null;
  /**
   * The site this form is now set up for, whenever that changes — including the
   * one it opens on.
   *
   * `/scan` carried no identifier, so refreshing the page dropped the chosen
   * site and the form reopened on whichever profile came first. The screen does
   * not own the address; it reports the site and the shell writes it there.
   */
  onTargetChange?: (profileId: string) => void;
}

/**
 * What the screen renders from and acts through.
 *
 * The actions are named after the decision they carry out rather than the state
 * they happen to set: choosing a plan also moves the limits under it, and a
 * screen handed a bare `setPlan` would have to know that.
 */
export interface NewScanForm {
  readonly advancedOpen: boolean;
  /**
   * Whether "For experienced users" is unfolded: the owner's own choice, else
   * open whenever a setting inside it differs from the safe default.
   */
  readonly expertOpen: boolean;
  /**
   * Whether a setting inside "For experienced users" differs from the safe
   * default. `expertOpen` is not the same answer: the owner can unfold the
   * block over nothing but defaults, and a note explaining that the block
   * opened itself would then be explaining something that did not happen.
   */
  readonly expertConfigured: boolean;
  readonly busy: boolean;
  /** False while a submission would be refused, for whatever reason. */
  readonly canLaunch: boolean;
  /** Services or industry, asked above the pay button when the site has neither. */
  readonly marketContext: MarketContextGate;
  /** False while the settings cannot be stored on the profile. */
  readonly canSave: boolean;
  readonly carriedOver: boolean;
  readonly checkoutConfig: CheckoutConfig | null;
  readonly checkoutPending: boolean;
  readonly configurationState: ConfigurationState;
  /**
   * True while the settings of a profile with no saved configuration are still
   * being read from its last scan — the egress country among them.
   */
  readonly configLoading: boolean;
  readonly configurationStatusLabel: string;
  /** True while the deployment offers locations but none of them can be used. */
  readonly egressBlocked: boolean;
  /** Where this launch will leave from, or null while nothing is on offer. */
  readonly egressLocation: EgressLocation | null;
  /** What the deployment offers; the picker and the summary read the same answer. */
  readonly launchConfig: LaunchConfigState;
  /** Whether the reachability probe says a paid scan of this site may be sold. */
  readonly siteReachable: boolean;
  readonly setSiteReachable: (reachable: boolean) => void;
  /**
   * Returns the selected profile for the reachability probe and launch.
   */
  readonly resolveTargetProfileId: () => Promise<string | null>;
  readonly invalidScope: readonly ScopeNumberField[];
  /**
   * The same contract as `invalidScope`, for the two settings that are lists of
   * addresses rather than numbers.
   */
  readonly invalidSeedUrls: readonly string[];
  readonly apiCheckProblems: readonly ApiCheckLineProblem[];
  /**
   * The optional AI recipients this deployment can actually send to, and the
   * ones the owner turned on. Empty offer means no optional block is shown.
   */
  readonly offeredOptInAiProviders: readonly AiProcessingOptInProvider[];
  readonly optInAiProviders: readonly AiProcessingOptInProvider[];
  /** Free only: whether the one-question AI preview box is ticked (its default). */
  readonly freeAiConsent: boolean;
  readonly setFreeAiConsent: (selected: boolean) => void;
  /** Free follows the current interface; paid GEO has a separate draft override. */
  readonly freeAiLanguage: FreeAiLanguage;
  readonly paidAiLanguage: FreeAiLanguage;
  /** What the submit button says right now, including while it is working. */
  readonly launchLabel: string;
  readonly paidAvailable: boolean;
  /** True on the plans whose crawl the form may actually shape. */
  readonly paidScopeControls: boolean;
  readonly plan: Plan;
  /** The plans this form can run right now, cheapest first. */
  readonly planOptions: readonly Plan[];
  /** Free is spent and a paid plan can be chosen instead, so the Free card is disabled. */
  readonly freeCheckSpent: boolean;
  /**
   * The paid plans this deployment can open a checkout for, cheapest first.
   * The plan step's skeletons reserve exactly these slots while the checkout
   * configuration is still on its way — the same predicate the real grid draws.
   */
  readonly paidPlanOptions: readonly PaidPlan[];
  readonly robotsUnconfirmed: boolean;
  /**
   * True while the saved profile carries a robots.txt override that has not
   * been confirmed again on this screen. The form never restores that
   * confirmation (`scopeFormFromProfileConfig`); this is what lets the screen
   * say why it is asking.
   */
  readonly robotsOverrideStale: boolean;
  readonly savingConfiguration: boolean;
  readonly scope: ScanScopeForm;
  /** True when this submission is a purchase, and says so beside the button. */
  readonly showsPurchaseTerms: boolean;
  readonly target: string;
  readonly targetLabel: string;
  readonly usingSavedProfile: boolean;
  /** Setup changed locally and would be lost if the window closes. */
  readonly hasUnsavedChanges: boolean;
  readonly chooseTarget: (target: string) => void;
  readonly choosePlan: (plan: Plan) => void;
  readonly toggleAdvanced: (open: boolean) => void;
  readonly toggleExpert: (open: boolean) => void;
  readonly updateScope: (change: Partial<ScanScopeForm>) => void;
  readonly toggleOptInAiProvider: (provider: AiProcessingOptInProvider, selected: boolean) => void;
  readonly saveConfiguration: () => Promise<void>;
  readonly submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

export function useNewScanForm(props: NewScanFormProps): NewScanForm {
  const t = copy[props.language];
  // Whether a real checkout exists is a server fact, not a build-time flag: an
  // unreachable or unconfigured provider must never look like a working one.
  // Optional-provider availability is deployment state for every account.
  // Internal access skips payment, not this truthful configuration read.
  const checkout = useCheckoutConfig(true);
  const checkoutConfig = checkout.status === 'ready' ? checkout.config : null;
  const paidAvailable = props.internalFreeAccess || checkoutConfig?.available === true;
  // Where a launch may leave from (D-228). The same server answer decides what
  // the country picker offers and what the summary names, so the two cannot
  // disagree about the scan that is about to be bought.
  const launchConfig = useLaunchConfig();
  const egressConfig = launchConfig.status === 'ready' ? launchConfig.egress : null;
  /**
   * Whether the API says this site can be audited right now.
   *
   * Only the paid path reads it — a Free check is not a purchase, and gating it
   * would turn the one thing a stranger can try into a two-step form. The
   * server refuses the sale regardless (`createCreemCheckoutSession`); this is what
   * keeps a buyer from meeting that refusal at the pay button.
   */
  const [siteReachable, setSiteReachable] = useState(false);
  // Until the server has answered, the screen says it is still asking rather
  // than announcing an absence it cannot yet know about.
  const checkoutPending = checkout.status === 'loading';
  // Launches are always attached to a saved profile. Profile creation belongs
  // to the Profiles workflow, where its context is collected first.
  const [target, setTarget] = useState(props.selectedProfile?.id ?? props.profiles[0]?.id ?? '');
  useFollowSelectedProfile(props, target, setTarget);
  // Reported rather than written here: the form does not own the address bar,
  // and the one place that does can then keep the site through a reload.
  //
  // Through a ref, and keyed on the site alone: the shell builds its actions
  // again on every render, so an effect that also watched the callback would
  // run on every render of the form — and the first thing the callback does is
  // set state, which is a render loop.
  const { onTargetChange } = props;
  const reportTarget = useRef(onTargetChange);
  useEffect(() => {
    reportTarget.current = onTargetChange;
  }, [onTargetChange]);
  useEffect(() => {
    if (target !== '') reportTarget.current?.(target);
  }, [target]);
  // A saved profile owns its preferred plan; internal accounts start on
  // Complete so they can exercise the full report without a payment.
  const profilePlan = props.selectedProfile?.scanConfig?.plan;
  const [plan, setPlan] = useState<Plan>(
    profilePlan != null ? profilePlan : props.internalFreeAccess ? 'Complete' : 'Free',
  );
  // Legacy profile fixtures and profiles created before the migration still
  // fall back to the last scan while their saved config is absent. Keep the
  // plan the owner chose while that compatibility read is in flight.
  const planRef = useRef(plan);
  useEffect(() => {
    planRef.current = plan;
  }, [plan]);
  const [scope, setScope] = useState<ScanScopeForm>(() =>
    props.selectedProfile?.scanConfig == null
      ? DEFAULT_SCOPE_FORM
      : scopeFormFromProfileConfig(props.selectedProfile.scanConfig),
  );
  // The number fields the owner has been told to fix, empty until a submission
  // finds one: a form that reddens while someone is still typing into it is
  // telling them they are wrong before they have finished being right.
  const [invalidScope, setInvalidScope] = useState<readonly ScopeNumberField[]>([]);
  // The same contract as `invalidScope`, for the two settings that are lists of
  // addresses rather than numbers.
  const [invalidSeedUrls, setInvalidSeedUrls] = useState<readonly string[]>([]);
  const [apiCheckProblems, setApiCheckProblems] = useState<readonly ApiCheckLineProblem[]>([]);
  // The optional recipients this deployment can actually send to. Offering one
  // it cannot serve would sell a Partial scan: the worker builds that
  // provider's requests, every one of them meets an unconfigured provider, and
  // a Partial paid scan carries no automatic refund. The server refuses such a
  // checkout as well — this is the form not asking for the refusal.
  //
  // An internal free-access account never asks for the checkout configuration
  // (it never checks out), so it is offered both and told by the server if one
  // is not configured. That path takes no payment, so there is nothing to
  // protect it from beyond an honest refusal.
  const offeredOptInAiProviders: readonly AiProcessingOptInProvider[] =
    AI_PROCESSING_OPT_IN_PROVIDERS.filter((provider) =>
      (checkoutConfig?.optInAiProviders ?? []).includes(provider),
    );
  // Extra AI recipients, off until the owner turns one on. An unselected
  // provider is not sent — it is not in the list the scan stores, so the worker
  // never builds a request for it.
  const [optInAiProviders, setOptInAiProviders] = useState<readonly AiProcessingOptInProvider[]>(
    [],
  );
  // Ticked by default: an owner who missed an unticked box got a Free report
  // with no AI answer. Unticking it still sends no record, so nothing reaches
  // an AI service (D-236). The long disclosure lives in the terms.
  const [freeAiConsent, setFreeAiConsent] = useState(true);
  const paidAiLanguage = useFreeAiLanguage(
    props.profiles.find((profile) => profile.id === target) ?? null,
    props.language,
  );
  const freeAiLanguage: FreeAiLanguage = {
    ...paidAiLanguage,
    language: props.language,
    source: 'interface',
  };
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  // Whether the country on screen was picked here rather than loaded (ownerEgressChoice).
  const [egressPicked, setEgressPicked] = useState(false);
  // A profile switch loads a fresh persisted configuration. Its fields must not
  // inherit a discard warning from the profile the owner just left.
  useEffect(() => {
    setHasUnsavedChanges(false);
  }, [target]);
  const toggleOptInAiProvider = (provider: AiProcessingOptInProvider, selected: boolean): void => {
    setHasUnsavedChanges(true);
    setOptInAiProviders((current) =>
      selected
        ? current.includes(provider)
          ? current
          : [...current, provider]
        : current.filter((entry) => entry !== provider),
    );
  };
  // The opt-ins this scan will actually be asked to honour: only recipients the
  // deployment still offers, and only on a plan that runs the module they serve.
  // Both filters answer the same question — a tick the screen stopped showing is
  // not consent — so the request reads this rather than the raw selection.
  const selectedOptInAiProviders: readonly AiProcessingOptInProvider[] = PLAN_MODULES[
    plan
  ].includes('AI SEO / GEO')
    ? optInAiProviders.filter((provider) => offeredOptInAiProviders.includes(provider))
    : [];
  // True once the settings below came from the reusable profile configuration.
  const [carriedOver, setCarriedOver] = useState(false);
  // The crawl rules most scans never touch. Whatever a saved configuration sets
  // beyond the defaults has to be on screen before the owner pays for that
  // crawl, so the settings decide whether the group starts open — and they go
  // on deciding, since the settings arrive after the first render.
  const advancedConfigured =
    scope.includePatterns.trim() !== '' ||
    scope.excludePatterns.trim() !== '' ||
    scope.queryPolicy !== 'ignore' ||
    scope.seedUrls.trim() !== '' ||
    scope.apiChecks.trim() !== '';
  // Null until the owner opens or closes the group themselves, and null again
  // whenever the target changes: their choice belongs to the profile they made
  // it on. An effect that only ever opened the group left a second configured
  // profile closed over its own patterns, because the flag above never moved.
  const [advancedChoice, setAdvancedChoice] = useState<boolean | null>(null);
  useEffect(() => {
    setAdvancedChoice(null);
  }, [target]);
  const advancedOpen = advancedChoice ?? advancedConfigured;
  // The same contract for the folded "For experienced users" block: nothing a
  // saved configuration changed from the safe defaults may sit hidden behind
  // it while the owner pays for that crawl.
  const [expertChoice, setExpertChoice] = useState<boolean | null>(null);
  useEffect(() => {
    setExpertChoice(null);
  }, [target]);
  const [busy, setBusy] = useState(false);
  // One idempotency key per draft of the paid launch (§18 contract, client
  // half). Minted on the first submission attempt and reused across retries of
  // the same draft — `finally` deliberately does NOT clear it, so a retry
  // after a lost response replays the server's stored checkout instead of
  // opening a second payable one. Cleared on success and whenever the draft
  // changes what it asks for.
  const checkoutKeyRef = useRef<string | null>(null);
  useEffect(() => {
    checkoutKeyRef.current = null;
  }, [target, plan, scope, optInAiProviders, paidAiLanguage.language]);
  const [savingConfiguration, setSavingConfiguration] = useState(false);
  const [savedConfigFingerprint, setSavedConfigFingerprint] = useState<string | null>(() =>
    props.selectedProfile?.scanConfig == null
      ? null
      : profileScanConfigFingerprint(props.selectedProfile.scanConfig),
  );
  const [savedConfigVersion, setSavedConfigVersion] = useState<number | null>(
    props.selectedProfile?.scanConfigVersion ?? null,
  );
  // Whether the compatibility read below is still in flight. "Loading" used to
  // be inferred from the absence of a saved fingerprint, which every profile
  // that never stored a configuration has for good — so a brand-new profile
  // said "Configuration is loading…" forever.
  const [configLoading, setConfigLoading] = useState(false);
  const usingSavedProfile = target !== '';
  const selected = props.profiles.find((profile) => profile.id === target);
  const marketContext = useMarketContextGate(selected, plan);
  const currentProfileConfig = profileScanConfigFromForm(scope, plan);
  const unavailablePlanFallback =
    usingSavedProfile &&
    !paidAvailable &&
    plan === 'Free' &&
    selected?.scanConfig != null &&
    selected.scanConfig.plan !== 'Free';
  // "You changed the settings after the last save" is a statement about the
  // owner, so it waits for the owner to change something. Without
  // `hasUnsavedChanges` the panel claimed it while the form was still catching
  // up with itself: the screen opens on Free, the checkout configuration
  // arrives a moment later, and in the render between that and the saved plan
  // being restored the form held Free against a saved Basic — "Unsaved changes"
  // flashed up on a form nobody had touched. A real edit sets the flag
  // (`updateScope`, `choosePlan`, `toggleOptInAiProvider`), so an edit that
  // happens to restore the saved values reads as saved, which is what it is.
  const configurationDirty =
    usingSavedProfile &&
    hasUnsavedChanges &&
    !unavailablePlanFallback &&
    savedConfigFingerprint !== null &&
    profileScanConfigFingerprint(currentProfileConfig) !== savedConfigFingerprint;
  const updateScope = (change: Partial<ScanScopeForm>): void => {
    setHasUnsavedChanges(true);
    setScope((current) => ({ ...current, ...change }));
    if (change.egressLocation !== undefined) setEgressPicked(true);
    // Editing a field withdraws the complaint about it: the message described
    // the value that has just been replaced.
    const edited = Object.keys(change);
    setInvalidScope((current) => current.filter((field) => !edited.includes(field)));
    if (edited.includes('seedUrls')) setInvalidSeedUrls([]);
    if (edited.includes('apiChecks')) setApiCheckProblems([]);
  };

  /**
   * Choosing a plan moves the limits with it.
   *
   * A site last checked on Complete opens on Complete-sized limits; carrying
   * those into Basic asks for more pages than Basic sells, which the API
   * refuses. The numbers move to the chosen plan here, where the owner can see
   * what they are about to buy — not in the screen, which would have to know
   * that choosing a plan is three state changes.
   */
  const choosePlan = (chosen: Plan): void => {
    // The owner's own choice replaces the plan the form was opened for.
    requestedPlanRef.current = null;
    setHasUnsavedChanges(true);
    setPlan(chosen);
    setScope((current) => clampScopeToPlan(current, chosen));
    setInvalidScope([]);
  };

  /**
   * The workspace lists the account's sites, and a submission may have just
   * added one. Refreshing that list is a convenience and deliberately cannot
   * fail the submission: the profile exists either way, and a list that could
   * not be re-read must not cancel the check it was created for. It is logged
   * rather than swallowed — a refresh that always fails is otherwise invisible.
   */
  const refreshProfiles = async (): Promise<void> => {
    try {
      await props.onProfilesChanged();
    } catch (caught) {
      console.error('FluxRadar site list could not be refreshed', caught);
    }
  };

  // Read by the effect below through a ref, so that a profile list re-read
  // after a save (new objects, same settings) does not reload the form over
  // edits the owner has not saved. The effect reruns when the site, its saved
  // configuration version, or whether it has one at all changes.
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  });
  const selectedKnown = selected !== undefined;
  const selectedConfigVersion = selected?.scanConfigVersion ?? null;
  const selectedHasConfig = selected?.scanConfig != null;
  // The site the form last loaded settings for, and the configuration version
  // the form itself last wrote. A Save (or the save before a launch) bumps the
  // version, and the re-read that follows must not reload the form over what
  // the owner has just saved — that withdrew a robots.txt confirmation given
  // seconds earlier. Another site, or a version written elsewhere, still loads.
  const lastLoadedTargetRef = useRef<string | null>(null);
  const writtenVersionRef = useRef<number | null>(null);
  // The plan this form was opened for (an upgrade button, a pricing card, the
  // dashboard's free check), once applied below. The saved settings can load —
  // or load again, when the profile list is re-read — after it was applied, and
  // restoring the saved plan then silently replaced the request: a Free report's
  // "Unlock with the complete verification" opened the form on Free. The
  // request stands until the owner picks a plan themselves.
  const requestedPlanRef = useRef<Plan | null>(null);

  /** Opens the form on the reusable settings stored with the selected profile. */
  useEffect(() => {
    const selected = selectedRef.current;
    if (!usingSavedProfile) {
      setConfigLoading(false);
      lastLoadedTargetRef.current = null;
      return;
    }
    const ownWrite =
      target === lastLoadedTargetRef.current &&
      selectedConfigVersion !== null &&
      selectedConfigVersion === writtenVersionRef.current;
    if (ownWrite) return;
    lastLoadedTargetRef.current = target;
    setEgressPicked(false);
    writtenVersionRef.current = null;
    if (selected?.scanConfig != null) {
      setConfigLoading(false);
      const restored = restoredProfileForm(selected, paidAvailable);
      const requested = requestedPlanRef.current;
      setPlan(requested ?? restored.plan);
      setScope(requested === null ? restored.scope : clampScopeToPlan(restored.scope, requested));
      setCarriedOver(true);
      setSavedConfigFingerprint(restored.fingerprint);
      setSavedConfigVersion(restored.version);
      // A requested plan that differs from the saved one is a change to the
      // saved settings, exactly as when it was first applied (below).
      setHasUnsavedChanges(
        restored.hasUnsavedChanges ||
          (requested !== null && requested !== selected.scanConfig.plan),
      );
      return;
    }
    let cancelled = false;
    setConfigLoading(true);
    void (async () => {
      const carried = await scopeFromLastScan(target, planRef.current);
      if (cancelled) return;
      setScope(carried ?? DEFAULT_SCOPE_FORM);
      setCarriedOver(carried !== null);
      setSavedConfigFingerprint(null);
      setSavedConfigVersion(null);
      setConfigLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    paidAvailable,
    props.internalFreeAccess,
    selectedConfigVersion,
    selectedHasConfig,
    selectedKnown,
    target,
    usingSavedProfile,
  ]);

  // After the profile's own settings above, so the owner's explicit choice wins.
  const initialPlanApplied = useRef(false);
  const { initialPlan } = props;
  useEffect(() => {
    if (initialPlanApplied.current || initialPlan == null) return;
    if (initialPlan !== 'Free' && !paidAvailable) return;
    initialPlanApplied.current = true;
    requestedPlanRef.current = initialPlan;
    // A plan chosen on a pricing card is a change to the saved configuration,
    // and the launch saves it as a new version before the checkout opens. The
    // panel has to say so first: a visitor who pressed "Choose Complete" on a
    // site saved as Basic read "Saved · version 2" over a form holding
    // Complete, and the save that followed was silent. Only a plan that really
    // differs from the saved one counts — choosing the card for the plan the
    // profile already holds changes nothing to report.
    //
    // And only where there is a saved configuration to differ from. On a site
    // that has none, `undefined` differs from every plan, so the flag went up
    // on a form nobody had touched and closing it asked "Discard unsaved scan
    // setup? Your changes to this new scan will be lost" — about a plan the
    // visitor chose on a card, not a change they made here, and one the same
    // card gives back. Nothing is saved for the panel to contradict either:
    // `configurationDirty` already requires a saved fingerprint.
    const savedPlan = selectedRef.current?.scanConfig?.plan;
    if (savedPlan != null && initialPlan !== savedPlan) setHasUnsavedChanges(true);
    setPlan(initialPlan);
    setScope((current) => clampScopeToPlan(current, initialPlan));
  }, [initialPlan, paidAvailable, target]);

  /** Launching uses an existing profile. */
  const resolveTargetProfileId = async (): Promise<string | null> => {
    if (usingSavedProfile) return target;
    return null;
  };

  const persistProfileConfiguration = async (profileId: string): Promise<SiteProfile | null> => {
    return apiRequest<SiteProfile | null>(`/profiles/${encodeURIComponent(profileId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        scanConfig: currentProfileConfig,
        // In this same write: a separate one would move the version checked here.
        ...marketContext.patch,
        expectedProfileConfigVersion: savedConfigVersion ?? selected?.scanConfigVersion,
      }),
    });
  };

  /** Stores what the form holds, and answers with the version it now sits on. */
  const rememberSavedConfiguration = (updated: SiteProfile | null): number | undefined => {
    setSavedConfigFingerprint(
      profileScanConfigFingerprint(updated?.scanConfig ?? currentProfileConfig),
    );
    setSavedConfigVersion(updated?.scanConfigVersion ?? (savedConfigVersion ?? 0) + 1);
    writtenVersionRef.current = updated?.scanConfigVersion ?? null;
    return updated?.scanConfigVersion ?? savedConfigVersion ?? undefined;
  };

  const saveConfiguration = async (): Promise<void> => {
    setSavingConfiguration(true);
    try {
      const profileId = await resolveTargetProfileId();
      if (profileId === null) return;
      const updated = unavailablePlanFallback
        ? selected
        : await persistProfileConfiguration(profileId);
      rememberSavedConfiguration(updated ?? null);
      setHasUnsavedChanges(false);
      setCarriedOver(true);
      await refreshProfiles();
    } catch (caught) {
      props.onError(caught instanceof Error ? caught.message : 'Configuration could not be saved');
    } finally {
      setSavingConfiguration(false);
    }
  };

  // The location this launch will actually ask for: the owner's choice while it
  // is on offer, else the country the site's domain, region or the browser
  // points to.
  const egressLocation = effectiveEgressLocation(
    ownerEgressChoice(scope.egressLocation, egressPicked),
    egressConfig,
    suggestedEgressLocationId(selected, egressConfig),
  );
  // The server refuses such a launch anyway; this keeps the owner from meeting
  // that refusal at the button.
  const egressBlocked =
    egressConfig !== null && egressConfig.mode === 'proxy' && egressLocation === null;

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    // A page count of 0 or 2.5 is a typo, and the request it would become asks
    // for a scan nobody chose. It is said here, on the field, rather than left
    // to the API — by then a paid checkout has already opened.
    const invalid = invalidScopeFields(scope, plan);
    setInvalidScope(invalid);
    const [firstInvalid] = invalid;
    if (firstInvalid !== undefined) {
      // The fields are in the settings column and the button that was just
      // pressed is in the launch column beside it, so the complaint can render
      // off the screen the owner is looking at. Move them to it — unfolding
      // the block they live in first, since a folded field cannot take focus.
      const form = event.currentTarget;
      flushSync(() => setExpertChoice(true));
      const field = form.elements.namedItem(SCOPE_FIELD_NAMES[firstInvalid]);
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    // The two lists of addresses, for the same reason: a line that is not a URL
    // would simply be dropped, and the owner would find the page they typed
    // missing from a report they had already bought.
    const badSeeds = paidScopeControls ? invalidSeedLines(scope.seedUrls) : [];
    const badApiChecks = paidScopeControls ? parseApiCheckLines(scope.apiChecks).problems : [];
    setInvalidSeedUrls(badSeeds);
    setApiCheckProblems(badApiChecks);
    if (badSeeds.length > 0 || badApiChecks.length > 0) {
      const badListField = badSeeds.length > 0 ? 'scan-seed-urls' : 'scan-api-checks';
      // Both live in "Advanced crawl rules": unfold it before focusing.
      const form = event.currentTarget;
      flushSync(() => setAdvancedChoice(true));
      const field = form.elements.namedItem(badListField);
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    // The button is disabled for these reasons too, but a disabled button is
    // not a guarantee (Enter in a field submits the form): an unconfirmed
    // robots.txt override, an unreachable site or no egress must not start a
    // scan or open a checkout.
    if (!canLaunch) return;
    // Bind the key to the draft the owner submitted before any profile write.
    // Editing language during that write clears the ref for the next draft;
    // this continuation must never put its old key back into the new draft.
    const checkoutKey = checkoutKeyRef.current ?? mintIdempotencyKey();
    checkoutKeyRef.current = checkoutKey;
    setBusy(true);
    try {
      const profileId = await resolveTargetProfileId();
      if (profileId === null) return;
      const updated = unavailablePlanFallback
        ? selected
        : await persistProfileConfiguration(profileId);
      const expectedProfileConfigVersion = rememberSavedConfiguration(updated ?? null);
      await refreshProfiles();
      // First attempt mints the key; a retry of the same draft reuses it. The
      // payload is identical on retry because an unchanged configuration save
      // does not bump the profile's configuration version, so the server's
      // stored hash still matches.
      const scan = await requestScan({
        accountId: props.accountId,
        profileId,
        plan,
        // Free sends the settings it will actually run with, not the ones the
        // form happens to hold; the server stores its own answer either way. A
        // paid plan names the location on screen, not a saved one that is down.
        scope: scanScopeFrom(scope, plan, egressLocation?.id ?? null),
        expectedProfileConfigVersion,
        // The default recipients plus whatever extra ones the owner turned on.
        // A provider absent from this list receives nothing, and one the
        // deployment stopped offering while the form was open is dropped rather
        // than sent to a checkout that refuses it.
        //
        // A plan without AI SEO / GEO drops them all: the selection is only ever
        // offered beside that module, so on such a plan it can only be a
        // leftover from a plan the owner switched away from. Sending it would
        // record consent to a recipient this scan never asks — the same
        // inaccuracy as the notice promising a transfer that does not happen.
        optInAiProviders: selectedOptInAiProviders,
        freeAiConsent: plan === 'Free' && freeAiConsent,
        aiLanguage: plan === 'Free' ? props.language : paidAiLanguage.language,
        internalFreeAccess: props.internalFreeAccess,
        idempotencyKey: checkoutKey,
        onCheckoutStarted: props.onCheckoutStarted,
      });
      // The draft is consumed either way: the Free scan now exists, or the
      // paid checkout took over. The key is cleared so the next launch is a
      // new draft with its own key.
      checkoutKeyRef.current = null;
      // Null means a paid checkout took over and no scan exists yet.
      if (scan !== null) {
        setHasUnsavedChanges(false);
        props.onCreated(scan);
      }
    } catch (caught) {
      props.onError(launchErrorMessage(caught, props.language, 'Scan could not be created'));
    } finally {
      setBusy(false);
    }
  };

  // Which paid plans this deployment can actually open a checkout for.
  //
  // The server answers per plan, because a product can exist at the provider for
  // one plan and not another; a plan it cannot sell is left off the picker
  // rather than offered and refused at the pay button. Two deliberate
  // fallbacks to what the answer used to mean: a server that lists no plans at
  // all, and a listed plan with no `available` field, are both read as "sellable
  // if the checkout is", which is the only thing the older answer could say.
  const listedPlans = checkoutConfig?.plans ?? [];
  const sellablePlans = new Set(
    listedPlans.filter((entry) => entry.available !== false).map((entry) => entry.plan),
  );
  const offersPlan = (value: string): boolean =>
    props.internalFreeAccess || listedPlans.length === 0 || sellablePlans.has(value);
  // Only the plans this app knows are drawn, whatever an older server lists.
  const paidPlanOptions = PAID_PLAN_ORDER.filter((paidPlan) => offersPlan(paidPlan));
  const planOptions: readonly Plan[] = ['Free', ...(paidAvailable ? paidPlanOptions : [])];
  // Free stays selectable only while it is the sole option: with nothing else to
  // choose, the server's refusal after Run is still the honest answer.
  const freeCheckSpent =
    props.freeCheckUsed === true && paidPlanOptions.length > 0 && paidAvailable;
  useEffect(() => {
    if (!freeCheckSpent || plan !== 'Free') return;
    // Checkout can unlock the requested plan in this same render, while plan is still Free.
    const requested = requestedPlanRef.current;
    const fallback = paidPlanOptions.find((option) => option === requested) ?? paidPlanOptions[0];
    if (fallback === undefined) return;
    setPlan(fallback);
    setScope((current) => clampScopeToPlan(current, fallback));
  }, [freeCheckSpent, plan, paidPlanOptions]);
  usePlanSelected(plan, planOptions.includes(plan));
  // Free is the fixed homepage check: the crawl controls below do not reach it,
  // so they are not offered on it. The server enforces the same thing whatever
  // is sent (orchestrator/run-attempt.ts); this is the form telling the truth
  // about it instead of collecting settings that would be discarded.
  const paidScopeControls = plan !== 'Free';
  const targetLabel = selected?.domain ?? t.newScan.noProfile;
  const configurationState = configurationStateOf({
    usingSavedProfile,
    loading: configLoading,
    savedFingerprint: savedConfigFingerprint,
    dirty: configurationDirty,
  });
  // The one thing standing between a filled-in form and the checkout, said
  // beside the button rather than only at the checkbox two columns away.
  const robotsUnconfirmed =
    paidScopeControls && !scope.respectRobots && !scope.robotsOverrideConfirmed;
  const robotsOverrideStale =
    robotsUnconfirmed && selected?.scanConfig?.scope.robotsOverrideConfirmed === true;
  const expertConfigured = expertSettingsChanged(scope, paidScopeControls);
  const expertOpen = expertChoice ?? expertConfigured;
  // Both buttons refuse for the same reasons; saving refuses for two more,
  // because settings nobody can store are worse than a scan nobody can start.
  const targetChosen = target !== '';
  const idle = !busy && !savingConfiguration;
  const formReady = idle && targetChosen && !robotsUnconfirmed;
  // A paid scan of a site the crawler cannot read is a refund waiting to
  // happen, and the server refuses to sell it. Saving the settings is not a
  // purchase, so it is not gated on either of these.
  const reachabilityChecked = plan === 'Free' || props.internalFreeAccess || siteReachable;
  // A paid check with no services or industry asks the AI nothing about the
  // market, and comes back saying what the Free check already said.
  const canLaunch = formReady && !egressBlocked && reachabilityChecked && !marketContext.blocking;
  const canSave =
    formReady && !unavailablePlanFallback && invalidScopeFields(scope, plan).length === 0;
  // Who is about to be charged decides both the button and the terms line, so
  // the two cannot disagree about whether this submission is a purchase.
  const purchasing = paidScopeControls && !props.internalFreeAccess;
  const launchLabel = busy
    ? purchasing
      ? t.newScan.openingCheckout
      : t.newScan.creating
    : paidScopeControls
      ? props.internalFreeAccess
        ? t.newScan.runInternal
        : t.newScan.runPaid(plan)
      : t.newScan.runFree;

  return {
    advancedOpen,
    expertOpen,
    expertConfigured,
    busy,
    canLaunch,
    canSave,
    marketContext,
    carriedOver,
    checkoutConfig,
    checkoutPending,
    configurationState,
    configLoading,
    configurationStatusLabel: configurationStatusLabel(
      configurationState,
      props.language,
      savedConfigVersion,
    ),
    egressBlocked,
    egressLocation,
    launchConfig,
    siteReachable,
    setSiteReachable,
    resolveTargetProfileId,
    invalidScope,
    invalidSeedUrls,
    apiCheckProblems,
    offeredOptInAiProviders,
    optInAiProviders,
    freeAiConsent,
    setFreeAiConsent,
    freeAiLanguage,
    paidAiLanguage,
    launchLabel,
    paidAvailable,
    paidScopeControls,
    plan,
    planOptions,
    freeCheckSpent,
    paidPlanOptions,
    robotsUnconfirmed,
    robotsOverrideStale,
    savingConfiguration,
    scope,
    showsPurchaseTerms: purchasing,
    target,
    targetLabel,
    usingSavedProfile,
    hasUnsavedChanges,
    chooseTarget: (nextTarget) => {
      setHasUnsavedChanges(true);
      setTarget(nextTarget);
    },
    choosePlan,
    toggleAdvanced: setAdvancedChoice,
    toggleExpert: setExpertChoice,
    updateScope,
    toggleOptInAiProvider,
    saveConfiguration,
    submit,
  };
}
