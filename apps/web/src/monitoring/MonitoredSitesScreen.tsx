// The account's monitored sites: which of its sites are watched, who is paused
// and why, how many places the plan has left, and how to add or release one.
//
// All limits are the server's: this screen shows them and relays a refusal in
// words, it never decides one. Its address is /monitoring.

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiRequestError, type SiteProfile } from '../api';
import {
  AlertDialog,
  Button,
  EmptyState,
  LoadingState,
  Panel,
  SelectField,
  StatusChip,
  Window,
} from '../components';
import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import {
  MONITORING_MARKET_LANGUAGES,
  activateMonitoredSite,
  loadMonitoredSites,
  pauseMonitoredSite,
  removeMonitoredSite,
  resumeMonitoredSite,
  type MonitoredSiteView,
  type MonitoringAccessDenialReason,
  type MonitoringMarketLanguage,
  type MonitoringSitesResponse,
} from './monitoring-api';
import { MonitoringLink } from './MonitoringLink';
import { sitesCopy, type SitesCopy } from './sites-copy';
import { EXTRA_SITES_ANCHOR_ID } from './subscription-ids';
import '../styles/monitoring-base.css';

type ActFn = (
  action: () => Promise<unknown>,
  focusIds: readonly string[],
  failureIds?: readonly string[],
) => Promise<void>;

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly data: MonitoringSitesResponse };

function errorMessage(copy: SitesCopy, caught: unknown): string {
  // The write limiter answers 429 whatever the code says: one sentence, not a guess.
  if (caught instanceof ApiRequestError && caught.status === 429) return copy.tooManyChanges;
  const code = caught instanceof ApiRequestError ? caught.code : null;
  return (code !== null ? copy.errors[code] : undefined) ?? copy.genericError;
}

/**
 * The language the questions are asked in by default: Ukrainian or English, from
 * the profile's own language. Russian and Polish are never a default: they are
 * options the customer picks (Polish only for a .pl address, see languageOptions).
 */
export function defaultMarketLanguage(profile: SiteProfile | undefined): MonitoringMarketLanguage {
  const own = profile?.language ?? null;
  return own === 'uk' || own === 'en' ? own : 'en';
}

/** A site's language choices: Polish only for a .pl address, as the server enforces. */
function languageOptions(copy: SitesCopy, domain: string) {
  return MONITORING_MARKET_LANGUAGES.filter(
    (value) => value !== 'pl' || new URL(domain).hostname.endsWith('.pl'),
  ).map((value) => ({ value, label: copy.languageNames[value] ?? value }));
}

function safeHostname(domain: string): string {
  try {
    return new URL(domain).hostname;
  } catch {
    return domain;
  }
}

function isNameShared(candidates: readonly SiteProfile[], candidate: SiteProfile): boolean {
  return candidates.some((other) => other.id !== candidate.id && other.name === candidate.name);
}

const TITLE_ID = 'monitoring-title';
const INTRO_ID = 'monitoring-intro';
const LOAD_ERROR_ID = 'monitoring-sites-load-error';
const SUBSCRIPTION_PATH = '/monitoring/subscription';
const NOTIFICATIONS_PATH = '/monitoring/notifications';
const LIST_HEADING_ID = 'monitoring-sites-heading';
const rowId = (siteId: string): string => `monitoring-site-${siteId}`;

/** True while keyboard focus is on the page itself or the screen's heading, i.e. nowhere the customer chose. */
function isFocusFree(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active.id === TITLE_ID;
}

/** Where keyboard focus goes after an action: the first of these that is still on the page. */
export function focusFirstPresent(ids: readonly string[]): void {
  for (const id of ids) {
    const element = document.getElementById(id);
    if (element !== null) {
      element.focus();
      return;
    }
  }
}

function SiteRow(props: {
  readonly site: MonitoredSiteView;
  readonly copy: SitesCopy;
  readonly language: Language;
  readonly busy: boolean;
  readonly canSwitchOn: boolean;
  /** No subscription to act under: the row is a record, not a control surface. */
  readonly readOnly: boolean;
  /** Why the subscription gives no access, or null while it does (active or grace). */
  readonly noAccessReason: MonitoringAccessDenialReason | null;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onRemove: () => void;
}) {
  const { site, copy, language, busy } = props;
  const [confirming, setConfirming] = useState(false);
  const removeTriggerRef = useRef<HTMLButtonElement>(null);
  const keepButtonRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    // Opening the question puts focus on the safe answer; closing it without
    // removing anything gives focus back to the button that opened it.
    if (confirming) keepButtonRef.current?.focus();
    else if (wasConfirming.current) removeTriggerRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  const host = safeHostname(site.domain);
  // "Monitored" only while the site is switched on and the subscription gives access:
  // a switched-on site under a cancelled or unpaid subscription is not being checked.
  const isMonitored = site.status === 'active' && props.noAccessReason === null;
  const pausedText =
    site.status !== 'active'
      ? (copy.pausedBy[site.pausedReason ?? 'user'] ?? copy.pausedBy.user)
      : props.noAccessReason !== null
        ? copy.pausedNoAccess[props.noAccessReason]
        : null;
  const encodedId = encodeURIComponent(site.id);
  const rowLinks = (
    <>
      <MonitoringLink to={`/monitoring/sites/${encodedId}`} label={copy.dashboardLinkFor(host)}>
        {copy.dashboardLink}
      </MonitoringLink>
      <MonitoringLink
        to={`/monitoring/sites/${encodedId}/questions`}
        label={copy.questionsLinkFor(host)}
      >
        {copy.questionsLink}
      </MonitoringLink>
    </>
  );
  return (
    <li
      className="monitoring-site"
      data-status={isMonitored ? 'active' : 'paused'}
      id={rowId(site.id)}
      tabIndex={-1}
    >
      <div className="monitoring-site__head">
        <div>
          <strong>{site.name}</strong>
          <span className="monitoring-site__domain technical">{host}</span>
        </div>
        <StatusChip
          status={isMonitored ? 'Completed' : 'Paused'}
          label={isMonitored ? copy.statusActive : copy.statusPaused}
        />
      </div>
      <p className="monitoring-site__meta">
        {pausedText ?? copy.activeSince(formatDate(site.activatedAt, language))}
        {' · '}
        {copy.languageNames[site.marketLanguage] ?? site.marketLanguage}
      </p>
      {props.readOnly ? (
        <div className="button-row">{rowLinks}</div>
      ) : confirming ? (
        <div className="monitoring-site__confirm" role="group" aria-label={copy.removeFor(host)}>
          <p>{copy.removeConfirm(host)}</p>
          <div className="button-row">
            <Button
              variant="danger"
              disabled={busy}
              aria-label={copy.removeFor(host)}
              onClick={props.onRemove}
            >
              {copy.remove}
            </Button>
            {/* A plain button with the shared classes: it needs a ref for focus. */}
            <button
              ref={keepButtonRef}
              type="button"
              className="button button--default"
              aria-label={copy.keepFor(host)}
              onClick={() => setConfirming(false)}
            >
              {copy.keepIt}
            </button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          {rowLinks}
          {site.status === 'active' ? (
            <Button disabled={busy} aria-label={copy.pauseFor(host)} onClick={props.onPause}>
              {copy.pause}
            </Button>
          ) : (
            <Button
              disabled={busy || !props.canSwitchOn}
              aria-label={copy.resumeFor(host)}
              onClick={props.onResume}
            >
              {copy.resume}
            </Button>
          )}
          <button
            ref={removeTriggerRef}
            type="button"
            className="button button--default"
            aria-label={copy.removeFor(host)}
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            {copy.remove}
          </button>
        </div>
      )}
    </li>
  );
}

function AddSiteForm(props: {
  readonly copy: SitesCopy;
  readonly candidates: readonly SiteProfile[];
  readonly busy: boolean;
  readonly canSwitchOn: boolean;
  readonly onActivate: (profileId: string, marketLanguage: MonitoringMarketLanguage) => void;
}) {
  const { copy, candidates } = props;
  const [profileId, setProfileId] = useState(candidates[0]?.id ?? '');
  const [chosenLanguage, setChosenLanguage] = useState<MonitoringMarketLanguage | null>(null);
  const chosen = candidates.find((candidate) => candidate.id === profileId) ?? candidates[0];
  if (chosen === undefined) return null;
  // The customer's own pick wins; until then the site's language is the default.
  const marketLanguage = chosenLanguage ?? defaultMarketLanguage(chosen);
  const options = languageOptions(copy, chosen.domain);
  const language = options.some((option) => option.value === marketLanguage)
    ? marketLanguage
    : (options[0]?.value ?? 'en');
  return (
    <Panel title={copy.addTitle}>
      <form
        className="monitoring-add"
        onSubmit={(event) => {
          event.preventDefault();
          props.onActivate(chosen.id, language);
        }}
      >
        <SelectField
          label={copy.siteLabel}
          value={chosen.id}
          onChange={setProfileId}
          hint={safeHostname(chosen.domain)}
          options={candidates.map((candidate) => ({
            value: candidate.id,
            // The domain is shown whole under the field; inside the option it would
            // be cut off on a phone. Equal names still need it to tell them apart.
            label: isNameShared(candidates, candidate)
              ? `${candidate.name} (${safeHostname(candidate.domain)})`
              : candidate.name,
          }))}
        />
        <SelectField
          label={copy.languageLabel}
          hint={copy.languageHint}
          value={language}
          onChange={(value) => setChosenLanguage(value as MonitoringMarketLanguage)}
          options={options}
        />
        <Button type="submit" variant="primary" disabled={props.busy || !props.canSwitchOn}>
          {copy.activate}
        </Button>
      </form>
    </Panel>
  );
}

export function MonitoredSitesScreen(props: {
  readonly language: Language;
  readonly profiles: readonly SiteProfile[];
}) {
  const { language, profiles } = props;
  const copy = sitesCopy[language];
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = useState<readonly string[] | null>(null);
  // Where focus returns when the error dialog is closed: the row last acted on.
  const failureFocus = useRef<readonly string[]>([LIST_HEADING_ID, INTRO_ID]);

  const load = useCallback(async (isRetry: boolean) => {
    setState({ kind: 'loading' });
    try {
      setState({ kind: 'ready', data: await loadMonitoredSites() });
      // The Retry button that was pressed is gone: the list (or the intro) takes focus.
      if (isRetry) setPendingFocus([LIST_HEADING_ID, INTRO_ID]);
    } catch {
      setState({ kind: 'failed' });
      // The first load may fail while the customer is already somewhere else.
      if (isRetry || isFocusFree()) setPendingFocus([LOAD_ERROR_ID]);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (pendingFocus === null) return;
    focusFirstPresent(pendingFocus);
    setPendingFocus(null);
  }, [pendingFocus, state]);

  /**
   * Runs one change. On success focus moves to `focusIds` (the first one still on
   * the page), so a keyboard user is not dropped at the top of the document when
   * the button they pressed re-renders or disappears; on failure the error
   * dialog takes focus, and gives it back to `failureIds` (the acted row first)
   * when it is closed.
   */
  async function act(
    action: () => Promise<unknown>,
    focusIds: readonly string[],
    failureIds: readonly string[] = focusIds,
  ): Promise<void> {
    setBusy(true);
    setProblem(null);
    failureFocus.current = failureIds;
    try {
      await action();
      setState({ kind: 'ready', data: await loadMonitoredSites() });
      setPendingFocus(focusIds);
    } catch (caught) {
      setProblem(errorMessage(copy, caught));
    } finally {
      setBusy(false);
    }
  }

  function closeProblem(): void {
    setProblem(null);
    focusFirstPresent(failureFocus.current);
  }

  return (
    <Window title={copy.windowTitle} className="monitoring-window">
      <h2 id={TITLE_ID} tabIndex={-1} className="monitoring-title">
        {copy.pageTitle}
      </h2>
      <p id={INTRO_ID} tabIndex={-1}>
        {copy.intro}
      </p>
      {/* On the screen whatever the subscription is doing, so a customer can always reach it. */}
      <div className="monitoring-subscription-link">
        <MonitoringLink to={SUBSCRIPTION_PATH}>{copy.subscriptionLink}</MonitoringLink>
      </div>
      <div className="monitoring-subscription-link">
        <MonitoringLink to={NOTIFICATIONS_PATH}>{copy.notificationsLink}</MonitoringLink>
      </div>
      {problem !== null ? (
        <AlertDialog message={problem} language={language} floating onClose={closeProblem} />
      ) : null}
      {state.kind === 'loading' ? (
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <div id={LOAD_ERROR_ID} tabIndex={-1} className="alert monitoring-load-error" role="alert">
          <div className="monitoring-load-error__body">
            <strong>{copy.loadFailed}</strong>
            <div className="button-row">
              <Button onClick={() => void load(true)}>{copy.retry}</Button>
            </div>
          </div>
        </div>
      ) : null}
      {state.kind === 'ready' ? (
        <SitesBody
          data={state.data}
          copy={copy}
          language={language}
          profiles={profiles}
          busy={busy}
          act={act}
        />
      ) : null}
    </Window>
  );
}

/** Only an active Agency subscription can buy more places, and only when every place is in use. */
function isAgencyAtSiteLimit(
  limits: NonNullable<MonitoringSitesResponse['limits']>,
  accessState: MonitoringSitesResponse['access']['state'],
): boolean {
  return (
    accessState === 'active' && limits.tier === 'Agency' && limits.activeSites >= limits.siteLimit
  );
}

function SitesBody(props: {
  readonly data: MonitoringSitesResponse;
  readonly copy: SitesCopy;
  readonly language: Language;
  readonly profiles: readonly SiteProfile[];
  readonly busy: boolean;
  readonly act: ActFn;
}) {
  const { data, copy, language, profiles, busy, act } = props;
  const { access, limits, sites } = data;
  if (limits === null || access.state === 'none') {
    const reason = access.reason ?? 'no-subscription';
    return (
      <>
        <Panel>
          <p role="status">{copy.noAccess[reason]}</p>
          <div className="button-row">
            <MonitoringLink to={SUBSCRIPTION_PATH}>{copy.openSubscription}</MonitoringLink>
          </div>
        </Panel>
        {sites.length > 0 ? <SiteList {...props} readOnly /> : null}
      </>
    );
  }
  // Weekly checks go on during grace, but nothing new is switched on until paid.
  const canSwitchOn = access.state === 'active';
  const monitoredProfileIds = new Set(sites.map((site) => site.siteProfileId));
  const candidates = profiles.filter((profile) => !monitoredProfileIds.has(profile.id));
  return (
    <>
      {access.state === 'grace' && access.accessEndsAt !== null ? (
        <Panel>
          <p role="status">{copy.graceNotice(formatDate(access.accessEndsAt, language))}</p>
          <div className="button-row">
            <MonitoringLink to={SUBSCRIPTION_PATH}>{copy.openSubscription}</MonitoringLink>
          </div>
        </Panel>
      ) : null}
      <p className="monitoring-limits technical">
        {copy.limits({
          tier: limits.tier,
          active: limits.activeSites,
          siteLimit: limits.siteLimit,
          used: limits.activationsUsed,
          allowed: limits.activationsAllowed,
        })}
      </p>
      {access.state === 'grace' ? <p>{copy.graceSwitchingHint}</p> : null}
      {isAgencyAtSiteLimit(limits, access.state) ? (
        <div className="monitoring-subscription-link">
          <p>{copy.siteLimitReached}</p>
          <div className="button-row">
            <MonitoringLink to={`${SUBSCRIPTION_PATH}#${EXTRA_SITES_ANCHOR_ID}`}>
              {copy.extraSitesLink}
            </MonitoringLink>
          </div>
        </div>
      ) : null}
      {sites.length === 0 ? (
        <EmptyState title={copy.emptyTitle} description={copy.emptyBody} />
      ) : (
        <SiteList {...props} canSwitchOn={canSwitchOn} />
      )}
      {profiles.length === 0 ? <p>{copy.noProfiles}</p> : null}
      {profiles.length > 0 && candidates.length === 0 ? <p>{copy.allMonitored}</p> : null}
      {candidates.length > 0 ? (
        <AddSiteForm
          key={candidates.map((candidate) => candidate.id).join(',')}
          copy={copy}
          candidates={candidates}
          busy={busy}
          canSwitchOn={canSwitchOn}
          onActivate={(siteProfileId, marketLanguage) =>
            void act(
              () => activateMonitoredSite({ siteProfileId, marketLanguage }),
              [LIST_HEADING_ID, INTRO_ID],
            )
          }
        />
      ) : null}
    </>
  );
}

function SiteList(props: {
  readonly data: MonitoringSitesResponse;
  readonly copy: SitesCopy;
  readonly language: Language;
  readonly busy: boolean;
  readonly canSwitchOn?: boolean;
  readonly readOnly?: boolean;
  readonly act: ActFn;
}) {
  const { data, copy, language, busy, act } = props;
  // A removed row is gone, so focus falls back to the list heading, then the intro.
  const afterRemoval = [LIST_HEADING_ID, INTRO_ID];
  const noAccessReason =
    data.access.state === 'none' ? (data.access.reason ?? 'no-subscription') : null;
  return (
    <>
      <h2 id={LIST_HEADING_ID} tabIndex={-1} className="monitoring-list-title">
        {copy.listTitle}
      </h2>
      <ul className="monitoring-sites">
        {data.sites.map((site) => (
          <SiteRow
            key={site.id}
            site={site}
            copy={copy}
            language={language}
            busy={busy}
            canSwitchOn={props.canSwitchOn ?? false}
            readOnly={props.readOnly ?? false}
            noAccessReason={noAccessReason}
            onPause={() => void act(() => pauseMonitoredSite(site.id), [rowId(site.id)])}
            onResume={() => void act(() => resumeMonitoredSite(site.id), [rowId(site.id)])}
            onRemove={() =>
              void act(() => removeMonitoredSite(site.id), afterRemoval, [
                rowId(site.id),
                ...afterRemoval,
              ])
            }
          />
        ))}
      </ul>
    </>
  );
}
