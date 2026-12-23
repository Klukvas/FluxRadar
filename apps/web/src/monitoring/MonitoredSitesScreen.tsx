// The account's monitored sites: which of its sites are watched, who is paused
// and why, how many places the plan has left, and how to add or release one.
//
// All limits are the server's: this screen shows them and relays a refusal in
// words, it never decides one. Its address is /monitoring.

import { useCallback, useEffect, useState } from 'react';

import { ApiRequestError, type SiteProfile } from '../api';
import {
  Button,
  EmptyState,
  LoadingState,
  Notice,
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
  type MonitoringMarketLanguage,
  type MonitoringSitesResponse,
} from './monitoring-api';
import { sitesCopy, type SitesCopy } from './sites-copy';
import '../styles/monitoring-base.css';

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

function SiteRow(props: {
  readonly site: MonitoredSiteView;
  readonly copy: SitesCopy;
  readonly language: Language;
  readonly busy: boolean;
  readonly canSwitchOn: boolean;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onRemove: () => void;
}) {
  const { site, copy, language, busy } = props;
  const [confirming, setConfirming] = useState(false);
  const isActive = site.status === 'active';
  return (
    <li className="monitoring-site" data-status={site.status}>
      <div className="monitoring-site__head">
        <div>
          <strong>{site.name}</strong>
          <span className="monitoring-site__domain technical">{safeHostname(site.domain)}</span>
        </div>
        <StatusChip
          status={isActive ? 'Completed' : 'Paused'}
          label={isActive ? copy.statusActive : copy.statusPaused}
        />
      </div>
      <p className="monitoring-site__meta">
        {isActive
          ? copy.activeSince(formatDate(site.activatedAt, language))
          : (copy.pausedBy[site.pausedReason ?? 'user'] ?? copy.pausedBy.user)}
        {' · '}
        {copy.languageNames[site.marketLanguage] ?? site.marketLanguage}
      </p>
      {confirming ? (
        <div className="monitoring-site__confirm" role="group" aria-label={copy.remove}>
          <p>{copy.removeConfirm(safeHostname(site.domain))}</p>
          <div className="button-row">
            <Button variant="danger" disabled={busy} onClick={props.onRemove}>
              {copy.remove}
            </Button>
            <Button onClick={() => setConfirming(false)}>{copy.keepIt}</Button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          {isActive ? (
            <Button disabled={busy} onClick={props.onPause}>
              {copy.pause}
            </Button>
          ) : (
            <Button disabled={busy || !props.canSwitchOn} onClick={props.onResume}>
              {copy.resume}
            </Button>
          )}
          <Button disabled={busy} onClick={() => setConfirming(true)}>
            {copy.remove}
          </Button>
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
  /** Where the customer goes to subscribe; the subscription screen fills it in later. */
  readonly onOpenSubscription: () => void;
}) {
  const { language, profiles } = props;
  const copy = sitesCopy[language];
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      setState({ kind: 'ready', data: await loadMonitoredSites() });
    } catch {
      setState({ kind: 'failed' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(action: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      await action();
      setState({ kind: 'ready', data: await loadMonitoredSites() });
    } catch (caught) {
      setProblem(errorMessage(copy, caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Window title={copy.windowTitle} className="monitoring-window">
      <p>{copy.intro}</p>
      {problem !== null ? (
        <Notice message={problem} onClose={() => setProblem(null)} closeLabel="OK" />
      ) : null}
      {state.kind === 'loading' ? (
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <EmptyState
          title={copy.loadFailed}
          action={<Button onClick={() => void load()}>{copy.retry}</Button>}
        />
      ) : null}
      {state.kind === 'ready' ? (
        <SitesBody
          data={state.data}
          copy={copy}
          language={language}
          profiles={profiles}
          busy={busy}
          act={act}
          onOpenSubscription={props.onOpenSubscription}
        />
      ) : null}
    </Window>
  );
}

function SitesBody(props: {
  readonly data: MonitoringSitesResponse;
  readonly copy: SitesCopy;
  readonly language: Language;
  readonly profiles: readonly SiteProfile[];
  readonly busy: boolean;
  readonly act: (action: () => Promise<unknown>) => Promise<void>;
  readonly onOpenSubscription: () => void;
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
            <Button variant="primary" onClick={props.onOpenSubscription}>
              {copy.openSubscription}
            </Button>
          </div>
        </Panel>
        {sites.length > 0 ? <SiteList {...props} /> : null}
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
            void act(() => activateMonitoredSite({ siteProfileId, marketLanguage }))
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
  readonly act: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const { data, copy, language, busy, act } = props;
  return (
    <ul className="monitoring-sites">
      {data.sites.map((site) => (
        <SiteRow
          key={site.id}
          site={site}
          copy={copy}
          language={language}
          busy={busy}
          canSwitchOn={props.canSwitchOn ?? false}
          onPause={() => void act(() => pauseMonitoredSite(site.id))}
          onResume={() => void act(() => resumeMonitoredSite(site.id))}
          onRemove={() => void act(() => removeMonitoredSite(site.id))}
        />
      ))}
    </ul>
  );
}
