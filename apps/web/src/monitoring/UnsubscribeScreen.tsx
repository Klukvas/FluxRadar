// The page an unsubscribe link in an email opens: /unsubscribe?token=…&kind=…
//
// It needs no session and never shows the account's email. The address carries only the
// token and the kind, and one button posts them as JSON: opening the page changes nothing,
// so a link scanner that follows the link unsubscribes nobody. The page asks browsers to
// send no referrer (main.tsx sets that before the first render, so not even the app's own
// script requests carry the address), and a finished unsubscribe takes the token out of the
// address.

import { useEffect, useState } from 'react';

import { ApiRequestError } from '../api';
import { Window } from '../components';
import { UNSUBSCRIBE_PATH } from '../app-routes';
import { languageOptions, type Language } from '../i18n';
import { readUnsubscribeRequest, unsubscribe, type UnsubscribeRequest } from './alerts-api';
import { unsubscribeCopy, type UnsubscribeCopy } from './alerts-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-alerts.css';

/** Where a signed-in customer changes every notification, Telegram included. */
export const NOTIFICATION_SETTINGS_PATH = '/monitoring/notifications';
export const UNSUBSCRIBE_TITLE_ID = 'unsubscribe-title';
export const UNSUBSCRIBE_BUTTON_ID = 'unsubscribe-button';

type Progress =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working' }
  | { readonly kind: 'done' }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * Sets a `<meta>` for as long as the page is shown; the app's other screens never see it.
 * A tag of the same name already in the head (main.tsx adds the referrer policy there before
 * the first render) is reused, so the document never holds two; it gets its old content back
 * when the page closes.
 */
function useMeta(name: string, content: string): void {
  useEffect(() => {
    const existing = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    if (existing !== null) {
      const previousContent = existing.content;
      existing.content = content;
      return () => {
        existing.content = previousContent;
      };
    }
    const meta = document.createElement('meta');
    meta.name = name;
    meta.content = content;
    document.head.appendChild(meta);
    return () => meta.remove();
  }, [name, content]);
}

/**
 * States the page's language and title for as long as the page is shown. The page is not one
 * of the app's metadata screens, so without this it keeps the home page's tab title and the
 * language the document was served in.
 */
function useDocumentLanguage(language: Language, title: string): void {
  useEffect(() => {
    const root = document.documentElement;
    const previousLanguage = root.lang;
    const previousTitle = document.title;
    root.lang = language;
    document.title = title;
    return () => {
      root.lang = previousLanguage;
      document.title = previousTitle;
    };
  }, [language, title]);
}

function failureMessage(caught: unknown, copy: UnsubscribeCopy): string {
  return caught instanceof ApiRequestError && caught.status === 429
    ? copy.rateLimited
    : copy.failed;
}

function LanguageChoice(props: {
  readonly language: Language;
  readonly label: string;
  readonly onChange: (language: Language) => void;
}) {
  return (
    <div className="unsubscribe-languages" role="group" aria-label={props.label}>
      {languageOptions.map((option) => (
        <button
          key={option.value}
          className="button"
          type="button"
          lang={option.value}
          aria-pressed={props.language === option.value}
          onClick={() => props.onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SettingsLink(props: { readonly copy: UnsubscribeCopy }) {
  // A plain address, not an in-app link: this page runs outside the signed-in app, and a
  // signed-out visitor is asked to sign in and then lands on the settings.
  return (
    <p>
      <a className="button button--default unsubscribe-link" href={NOTIFICATION_SETTINGS_PATH}>
        {props.copy.settingsLink}
      </a>
    </p>
  );
}

function UnsubscribeForm(props: {
  readonly request: UnsubscribeRequest;
  readonly copy: UnsubscribeCopy;
}) {
  const { request, copy } = props;
  const [progress, setProgress] = useState<Progress>({ kind: 'idle' });
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const isWorking = progress.kind === 'working';

  useEffect(() => {
    if (focusTarget === null || isWorking) return;
    document.getElementById(focusTarget)?.focus();
    setFocusTarget(null);
  }, [focusTarget, isWorking]);

  async function submit() {
    setProgress({ kind: 'working' });
    try {
      await unsubscribe(request.token, request.kind);
      // The token has done its job: it leaves the address bar and the history entry.
      window.history.replaceState(window.history.state, '', UNSUBSCRIBE_PATH);
      setProgress({ kind: 'done' });
      setFocusTarget(UNSUBSCRIBE_TITLE_ID);
    } catch (caught) {
      setProgress({ kind: 'failed', message: failureMessage(caught, copy) });
      setFocusTarget(UNSUBSCRIBE_BUTTON_ID);
    }
  }

  if (progress.kind === 'done') {
    return (
      <div role="status">
        <h2 id={UNSUBSCRIBE_TITLE_ID} tabIndex={-1} className="monitoring-title">
          {copy.doneTitle}
        </h2>
        <p>{copy.done[request.kind]}</p>
        <SettingsLink copy={copy} />
      </div>
    );
  }
  return (
    <div>
      <h2 id={UNSUBSCRIBE_TITLE_ID} tabIndex={-1} className="monitoring-title">
        {copy.headings[request.kind]}
      </h2>
      <p>{copy.explanations[request.kind]}</p>
      <div className="unsubscribe-action">
        <button
          id={UNSUBSCRIBE_BUTTON_ID}
          className="button button--primary"
          type="button"
          disabled={isWorking}
          onClick={() => void submit()}
        >
          {isWorking ? copy.working : copy.button}
        </button>
        {progress.kind === 'failed' ? (
          <p className="field__error" role="alert">
            {progress.message}
          </p>
        ) : null}
      </div>
      <SettingsLink copy={copy} />
    </div>
  );
}

export function UnsubscribeScreen(props: {
  readonly language: Language;
  readonly onLanguageChange?: (language: Language) => void;
}) {
  const copy = unsubscribeCopy[props.language];
  // Read once: the address of an opened link does not change while the page is up.
  const [request] = useState(() => readUnsubscribeRequest(window.location.search));
  // No token at all is a reload after unsubscribing, or a typed address: nothing is wrong with it.
  const [isBare] = useState(() => !new URLSearchParams(window.location.search).has('token'));
  // A `kind` with no token is a link that lost its token on the way, not a finished unsubscribe:
  // "you are done" would be false for it.
  const [isMissingToken] = useState(
    () => new URLSearchParams(window.location.search).has('kind') && isBare,
  );
  useDocumentLanguage(props.language, copy.documentTitle);
  useMeta('referrer', 'no-referrer');
  useMeta('robots', 'noindex, nofollow');

  function refusalWords(): { readonly title: string; readonly body: string } {
    if (!isBare) return { title: copy.invalidTitle, body: copy.invalidBody };
    if (isMissingToken) return { title: copy.incompleteTitle, body: copy.incompleteBody };
    return { title: copy.bareTitle, body: copy.bareBody };
  }

  return (
    <main className="unsubscribe-page">
      <Window title={copy.windowTitle} className="monitoring-window unsubscribe-window">
        {request === null ? (
          <div>
            <h2 id={UNSUBSCRIBE_TITLE_ID} tabIndex={-1} className="monitoring-title">
              {refusalWords().title}
            </h2>
            <p>{refusalWords().body}</p>
            <SettingsLink copy={copy} />
          </div>
        ) : (
          <UnsubscribeForm request={request} copy={copy} />
        )}
        {props.onLanguageChange === undefined ? null : (
          <LanguageChoice
            language={props.language}
            label={copy.languageLabel}
            onChange={props.onLanguageChange}
          />
        )}
      </Window>
    </main>
  );
}
