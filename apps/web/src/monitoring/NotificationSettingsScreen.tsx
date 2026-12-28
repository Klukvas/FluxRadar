// Notification settings: which emails and Telegram messages the account gets, in which
// language, and the time zone its dates are shown in. Its address is /monitoring/notifications.
//
// The time zone is chosen from a searchable list of IANA names. The stored zone stays
// selected: the API answers UTC both for an account that never chose and for one that chose
// UTC, so the form cannot tell them apart. While the stored zone is UTC and the browser is
// elsewhere, a button offers the browser's zone; nothing is saved until the customer presses
// Save. A refusal is shown next to the control it is about, and focus goes
// back to the control that was used once the save is over.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { ApiRequestError } from '../api';
import { Checkbox, LoadingState, Window } from '../components';
import { languageOptions, type Language } from '../i18n';
import {
  browserTimeZone,
  currentZoneName,
  filterTimeZones,
  isNotificationSettingsView,
  loadNotificationSettings,
  matchingTimeZones,
  offeredBrowserZone,
  saveNotificationSettings,
  timeZoneChoices,
  type NotificationLanguage,
  type NotificationSettingsView,
} from './alerts-api';
import { settingsCopy, type SettingsCopy } from './alerts-copy';
import { MonitoringLink } from './MonitoringLink';
import { TelegramLinkPanel, type TelegramLinkStatusView } from './TelegramLinkPanel';
import { telegramCopy } from './telegram-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-alerts.css';

const SITES_PATH = '/monitoring';
export const SETTINGS_TITLE_ID = 'notification-settings-title';
export const SETTINGS_SAVE_ID = 'notification-settings-save';
export const SETTINGS_ZONE_ID = 'notification-settings-zone';
const LANGUAGE_ID = 'notification-settings-language';
const SEARCH_ID = 'notification-settings-zone-search';

type LoadFailure = 'rate-limited' | 'other';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reason: LoadFailure }
  | { readonly kind: 'ready'; readonly view: NotificationSettingsView };

interface Problem {
  /** Where the message sits: under the time zone control, or beside the Save button. */
  readonly scope: 'zone' | 'save';
  readonly message: string;
}

function problemOf(caught: unknown, copy: SettingsCopy): Problem {
  if (caught instanceof ApiRequestError) {
    if (caught.status === 429) return { scope: 'save', message: copy.rateLimited };
    if (caught.status === 401) return { scope: 'save', message: copy.signInAgain };
    if (caught.status === 400 && caught.code === 'VALIDATION') {
      return { scope: 'zone', message: copy.timeZoneUnknown };
    }
  }
  return { scope: 'save', message: copy.genericError };
}

/** A link that was removed is "not connected"; one never made or still waiting is "not connected yet". */
function telegramNote(status: NotificationSettingsView['telegram']['status'], copy: SettingsCopy) {
  return status === 'unlinked' ? copy.telegramUnlinked : copy.telegramNotLinked;
}

function SettingsForm(props: {
  readonly language: Language;
  readonly view: NotificationSettingsView;
}) {
  const { language } = props;
  const copy = settingsCopy[language];
  const [stored, setStored] = useState(props.view);
  const browserZone = useMemo(() => browserTimeZone(), []);
  const [zone, setZone] = useState(() => currentZoneName(props.view.timezone));
  const [query, setQuery] = useState('');
  const [notificationLanguage, setNotificationLanguage] = useState<NotificationLanguage>(
    props.view.notificationLanguage,
  );
  const [digestEnabled, setDigestEnabled] = useState(props.view.digestEnabled);
  const [emailAlertsEnabled, setEmailAlertsEnabled] = useState(props.view.emailAlertsEnabled);
  const [telegramAlertsEnabled, setTelegramAlertsEnabled] = useState(
    props.view.telegramAlertsEnabled,
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // Where focus goes once the save is over; a disabled button cannot take it earlier.
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const zoneErrorId = useId();
  const zoneHintId = useId();
  const saveErrorId = useId();
  const searchHintId = useId();
  const browserHintId = useId();
  const languageHintId = useId();
  const digestHintId = useId();
  const alertsHintId = useId();
  const telegramHintId = useId();

  useEffect(() => {
    if (focusTarget === null || isSaving) return;
    document.getElementById(focusTarget)?.focus();
    setFocusTarget(null);
  }, [focusTarget, isSaving]);

  const zones = useMemo(
    () => timeZoneChoices(stored.timezone, browserZone),
    [stored.timezone, browserZone],
  );
  const shown = useMemo(() => filterTimeZones(zones, query, zone), [zones, query, zone]);
  const matchCount = matchingTimeZones(zones, query).length;
  const hasNoMatch = query.trim() !== '' && matchCount === 0;
  const offeredZone = offeredBrowserZone(stored.timezone, zone, browserZone);
  const { telegram } = stored;
  // The panel learns of a link or a disconnect first; the screen keeps the one copy the rest of
  // the form reads (the hint under the checkbox), so the panel never reads the link a second time.
  const updateTelegram = useCallback((next: TelegramLinkStatusView) => {
    setStored((current) => ({ ...current, telegram: next }));
  }, []);

  async function save() {
    setIsSaving(true);
    setIsSaved(false);
    setProblem(null);
    const telegramWhenSaved = stored.telegram;
    try {
      const saved = await saveNotificationSettings({
        timezone: zone,
        notificationLanguage,
        digestEnabled,
        emailAlertsEnabled,
        telegramAlertsEnabled,
      });
      // The panel may have learned a connect or a disconnect while this save was in flight, and the
      // save's answer was read before that: then the panel's copy stands. Otherwise the answer is
      // the newer one (a chat that was unlinked from Telegram's side, say).
      if (isNotificationSettingsView(saved)) {
        setStored((current) => ({
          ...saved,
          telegram: current.telegram === telegramWhenSaved ? saved.telegram : current.telegram,
        }));
      }
      setIsSaved(true);
      setFocusTarget(SETTINGS_SAVE_ID);
    } catch (caught) {
      const failure = problemOf(caught, copy);
      setProblem(failure);
      setFocusTarget(failure.scope === 'zone' ? SETTINGS_ZONE_ID : SETTINGS_SAVE_ID);
    } finally {
      setIsSaving(false);
    }
  }

  function edit<T>(setter: (value: T) => void): (value: T) => void {
    return (value) => {
      setter(value);
      setIsSaved(false);
      setProblem(null);
    };
  }

  const zoneProblem = problem?.scope === 'zone' ? problem.message : null;
  const saveProblem = problem?.scope === 'save' ? problem.message : null;
  return (
    <form
      className="notify-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!isSaving) void save();
      }}
    >
      <fieldset className="notify-group">
        <legend className="monitoring-title">{copy.emailTitle}</legend>
        <Checkbox
          label={copy.digestLabel}
          checked={digestEnabled}
          describedBy={digestHintId}
          onChange={edit(setDigestEnabled)}
        />
        <p id={digestHintId} className="muted notify-hint">
          {copy.digestHint}
          {telegram.configured ? ` ${telegramCopy[language].digestNote}` : ''}
        </p>
        <Checkbox
          label={copy.alertsLabel}
          checked={emailAlertsEnabled}
          describedBy={alertsHintId}
          onChange={edit(setEmailAlertsEnabled)}
        />
        <p id={alertsHintId} className="muted notify-hint">
          {copy.alertsHint}
        </p>
      </fieldset>

      {telegram.configured ? (
        <fieldset className="notify-group" data-block="telegram">
          <legend className="monitoring-title">{copy.telegramTitle}</legend>
          <Checkbox
            label={copy.telegramLabel}
            checked={telegramAlertsEnabled}
            describedBy={telegramHintId}
            onChange={edit(setTelegramAlertsEnabled)}
          />
          <p id={telegramHintId} className="muted notify-hint">
            {copy.telegramHint}
            {telegram.status === 'linked' ? '' : ` ${telegramNote(telegram.status, copy)}`}
          </p>
          <TelegramLinkPanel
            language={language}
            status={telegram}
            onStatusChange={updateTelegram}
          />
        </fieldset>
      ) : null}

      <div className="notify-group">
        <div className="field">
          <label className="field__label" htmlFor={LANGUAGE_ID}>
            {copy.languageLabel}
          </label>
          <select
            id={LANGUAGE_ID}
            className="control"
            value={notificationLanguage}
            aria-describedby={languageHintId}
            onChange={(event) =>
              edit(setNotificationLanguage)(event.target.value as NotificationLanguage)
            }
          >
            {languageOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <span id={languageHintId} className="field__hint">
            {copy.languageHint}
          </span>
        </div>
      </div>

      <fieldset className="notify-group">
        <legend className="monitoring-title">{copy.timeZoneTitle}</legend>
        <div className="field">
          <label className="field__label" htmlFor={SEARCH_ID}>
            {copy.timeZoneSearchLabel}
          </label>
          <input
            id={SEARCH_ID}
            className="control"
            type="search"
            value={query}
            autoComplete="off"
            aria-describedby={searchHintId}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span id={searchHintId} className="field__hint">
            {copy.timeZoneSearchHint}
          </span>
          <span className="field__hint zone-search-status" aria-live="polite" aria-atomic="true">
            {hasNoMatch
              ? copy.timeZoneNoMatch
              : query.trim() === ''
                ? ''
                : copy.timeZoneResults(matchCount)}
          </span>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={SETTINGS_ZONE_ID}>
            {copy.timeZoneLabel}
          </label>
          <select
            id={SETTINGS_ZONE_ID}
            className={`control technical-input${zoneProblem === null ? '' : ' control--error'}`}
            value={zone}
            aria-invalid={zoneProblem === null ? undefined : true}
            aria-describedby={zoneProblem === null ? zoneHintId : `${zoneHintId} ${zoneErrorId}`}
            onChange={(event) => edit(setZone)(event.target.value)}
          >
            {shown.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <span id={zoneHintId} className="field__hint">
            {copy.timeZoneHint}
          </span>
          {offeredZone === null ? null : (
            <div className="notify-zone-offer">
              <button
                className="button"
                type="button"
                aria-describedby={browserHintId}
                onClick={() => {
                  edit(setZone)(offeredZone);
                  document.getElementById(SETTINGS_ZONE_ID)?.focus();
                }}
              >
                {copy.useBrowserZone(offeredZone)}
              </button>
              <span id={browserHintId} className="field__hint">
                {copy.useBrowserZoneHint}
              </span>
            </div>
          )}
          {zoneProblem === null ? null : (
            <span id={zoneErrorId} className="field__error" role="alert">
              {zoneProblem}
            </span>
          )}
        </div>
      </fieldset>

      <div className="notify-save">
        <button
          id={SETTINGS_SAVE_ID}
          className="button button--primary"
          type="submit"
          disabled={isSaving}
          aria-describedby={saveProblem === null ? undefined : saveErrorId}
        >
          {isSaving ? copy.saving : copy.save}
        </button>
        <p className="notify-saved" role="status">
          {isSaved ? copy.saved : ''}
        </p>
        {saveProblem === null ? null : (
          <p id={saveErrorId} className="field__error" role="alert">
            {saveProblem}
          </p>
        )}
      </div>
    </form>
  );
}

export function NotificationSettingsScreen(props: { readonly language: Language }) {
  const { language } = props;
  const copy = settingsCopy[language];
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const retried = useRef(false);

  useEffect(() => {
    let isCurrent = true;
    loadNotificationSettings()
      .then((view) => {
        if (!isCurrent) return;
        setState(
          isNotificationSettingsView(view)
            ? { kind: 'ready', view }
            : { kind: 'failed', reason: 'other' },
        );
      })
      .catch((caught: unknown) => {
        if (!isCurrent) return;
        const isRateLimited = caught instanceof ApiRequestError && caught.status === 429;
        setState({ kind: 'failed', reason: isRateLimited ? 'rate-limited' : 'other' });
      });
    return () => {
      isCurrent = false;
    };
  }, [attempt]);

  useEffect(() => {
    // A retry that succeeded leaves the button it was pressed on: focus goes to the heading.
    if (state.kind === 'ready' && retried.current) {
      retried.current = false;
      document.getElementById(SETTINGS_TITLE_ID)?.focus({ preventScroll: true });
    }
  }, [state.kind]);

  return (
    <Window title={copy.windowTitle} className="monitoring-window notify-screen">
      <h2 id={SETTINGS_TITLE_ID} tabIndex={-1} className="monitoring-title">
        {copy.pageTitle}
      </h2>
      <p>{copy.intro}</p>
      <div className="monitoring-subscription-link">
        <MonitoringLink to={SITES_PATH}>{copy.backToSites}</MonitoringLink>
      </div>
      {state.kind === 'loading' ? (
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <div className="alert monitoring-load-error" role="alert">
          <div className="monitoring-load-error__body">
            <p>{state.reason === 'rate-limited' ? copy.loadRateLimited : copy.loadFailed}</p>
            <button
              className="button"
              type="button"
              onClick={() => {
                retried.current = true;
                setState({ kind: 'loading' });
                setAttempt((count) => count + 1);
              }}
            >
              {copy.retry}
            </button>
          </div>
        </div>
      ) : null}
      {state.kind === 'ready' ? <SettingsForm language={language} view={state.view} /> : null}
    </Window>
  );
}
