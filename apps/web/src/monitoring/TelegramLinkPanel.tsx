// The Telegram link of the account, inside the Telegram block of the notification settings.
//
// It shows whether a chat is connected, creates a one-time deep link (`https://t.me/<bot>?start=
// <code>`, opened in a new tab with no opener), and disconnects. Once the link is opened it asks
// the API every 5 seconds whether the chat got connected, for at most 15 minutes and never past
// the link's own expiry; it stops as soon as the chat is connected and when the panel goes away.
//
// A linked chat stays linked while a new link is live: the panel then waits for a different
// chat, and says which one is connected now. Pressing Start from the chat that is already linked
// changes nothing the panel can see, so a wait that began linked and ends linked says so
// ("still connected") instead of claiming the link expired. Without a bot on the server it draws
// nothing.

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { ApiRequestError } from '../api';
import { Button } from '../components';
import type { Language } from '../i18n';
import {
  createTelegramCode,
  disconnectTelegram,
  loadTelegramLink,
  type TelegramLinkCode,
  type TelegramLinkStatus,
  type TelegramLinkView,
} from './telegram-api';
import { formatExpiryTime, telegramCopy, type TelegramCopy } from './telegram-copy';

export const TELEGRAM_POLL_MS = 5_000;
export const TELEGRAM_POLL_LIMIT_MS = 15 * 60 * 1000;

/** The link as the settings screen reads it: everything but a code. */
export interface TelegramLinkStatusView {
  readonly configured: boolean;
  readonly status: TelegramLinkStatus;
  readonly username: string | null;
}

export interface TelegramLinkPanelProps {
  readonly language: Language;
  /** The link the screen already read; without it the panel reads the link itself. */
  readonly status?: TelegramLinkStatusView;
  /** Told each time the panel learns a new state of the link. */
  readonly onStatusChange?: (status: TelegramLinkStatusView) => void;
}

interface Waiting {
  readonly deadline: number;
  readonly before: TelegramLinkStatusView;
}

type Busy = 'connect' | 'disconnect' | null;
type WaitEnd = 'expired' | 'signed-out';

/** What the last answer said when the wait ran out; null when no answer ever arrived. */
type LastAnswer = TelegramLinkView | null;

function statusOf(view: TelegramLinkView): TelegramLinkStatusView {
  return { configured: view.configured, status: view.status, username: view.username };
}

/**
 * A chat connected since the wait began: a first link, or another chat than before. The same
 * chat pressing Start again cannot be told apart from no Start at all, so it is not "new".
 */
function isNewLink(view: TelegramLinkView, before: TelegramLinkStatusView): boolean {
  if (view.status !== 'linked') return false;
  return before.status !== 'linked' || view.username !== before.username;
}

function errorText(caught: unknown, copy: TelegramCopy, rateLimited: string): string {
  if (caught instanceof ApiRequestError) {
    if (caught.status === 429) return rateLimited;
    if (caught.status === 401) return copy.signInAgain;
  }
  return copy.genericError;
}

/** Polls while `waiting` is set; ends at the deadline, on a new link, on a 401 or on unmount. */
function useLinkPolling(
  waiting: Waiting | null,
  onLinked: (view: TelegramLinkView) => void,
  onEnd: (reason: WaitEnd, last: LastAnswer) => void,
): void {
  useEffect(() => {
    if (waiting === null) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: LastAnswer = null;
    const tick = async () => {
      if (Date.now() >= waiting.deadline) return onEnd('expired', last);
      try {
        const view = await loadTelegramLink();
        if (cancelled) return;
        last = view;
        if (isNewLink(view, waiting.before)) return onLinked(view);
      } catch (caught) {
        if (cancelled) return;
        // A missed answer is tried again on the next tick; an ended session is not.
        if (caught instanceof ApiRequestError && caught.status === 401)
          return onEnd('signed-out', last);
      }
      timer = setTimeout(() => void tick(), TELEGRAM_POLL_MS);
    };
    timer = setTimeout(() => void tick(), TELEGRAM_POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [waiting, onLinked, onEnd]);
}

/**
 * The link the screen handed in (kept in step when it hands in a different one later), or the one
 * read from the API when it handed in none.
 */
function useInitialLink(given: TelegramLinkStatusView | undefined) {
  const [link, setLink] = useState<TelegramLinkStatusView | null>(given ?? null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const needsLoad = given === undefined;
  const givenConfigured = given?.configured;
  const givenStatus = given?.status;
  const givenUsername = given?.username;
  useEffect(() => {
    if (givenConfigured === undefined || givenStatus === undefined || givenUsername === undefined) {
      return;
    }
    setLink((current) =>
      current?.configured === givenConfigured &&
      current.status === givenStatus &&
      current.username === givenUsername
        ? current
        : { configured: givenConfigured, status: givenStatus, username: givenUsername },
    );
  }, [givenConfigured, givenStatus, givenUsername]);
  useEffect(() => {
    if (!needsLoad) return undefined;
    let cancelled = false;
    loadTelegramLink()
      .then((view) => {
        if (!cancelled) setLink(statusOf(view));
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [needsLoad, attempt]);
  const retry = () => {
    setLoadFailed(false);
    setAttempt((value) => value + 1);
  };
  return { link, setLink, loadFailed, retry };
}

function LoadFailed(props: { readonly copy: TelegramCopy; readonly onRetry: () => void }) {
  return (
    <div className="telegram-link" data-block="telegram-link">
      <p className="field__error" role="alert">
        {props.copy.loadFailed}
      </p>
      <div className="button-row">
        <Button onClick={props.onRetry}>{props.copy.retry}</Button>
      </div>
    </div>
  );
}

function statusLine(link: TelegramLinkStatusView, copy: TelegramCopy, moving: boolean): string {
  if (link.status !== 'linked') return copy.notLinkedLead;
  const connected = link.username === null ? copy.linkedNoName : copy.linkedTo(link.username);
  return moving ? `${connected} ${copy.moveLead}` : connected;
}

export function TelegramLinkPanel(props: TelegramLinkPanelProps) {
  const copy = telegramCopy[props.language];
  const { link, setLink, loadFailed, retry } = useInitialLink(props.status);
  const [code, setCode] = useState<TelegramLinkCode | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const hintId = useId();
  const errorId = useId();
  const openRef = useRef<HTMLAnchorElement>(null);
  // Read through a ref so a parent that hands in a new function each render cannot restart the poll.
  const onStatusChangeRef = useRef(props.onStatusChange);
  useEffect(() => {
    onStatusChangeRef.current = props.onStatusChange;
  }, [props.onStatusChange]);

  const learn = useCallback(
    (view: TelegramLinkView) => {
      const next = statusOf(view);
      setLink(next);
      onStatusChangeRef.current?.(next);
    },
    [setLink],
  );
  const onLinked = useCallback(
    (view: TelegramLinkView) => {
      learn(view);
      setWaiting(null);
      setCode(null);
      setNotice(copy.linkedNow);
    },
    [learn, copy.linkedNow],
  );
  const onEnd = useCallback(
    (reason: WaitEnd, last: LastAnswer = null) => {
      setWaiting(null);
      setCode(null);
      if (reason === 'signed-out') setError(copy.signInAgain);
      // The wait began linked and still is: the code may well have been used by the same chat.
      else if (last?.status === 'linked') setNotice(copy.stillLinked(last.username));
      else setNotice(copy.expired);
    },
    [copy],
  );
  useLinkPolling(waiting, onLinked, onEnd);

  // A link nobody opened stops working at its expiry; the panel says so instead of offering it.
  useEffect(() => {
    if (code === null || waiting !== null) return undefined;
    const timer = setTimeout(() => onEnd('expired'), Date.parse(code.expiresAt) - Date.now());
    return () => clearTimeout(timer);
  }, [code, waiting, onEnd]);

  useEffect(() => {
    if (code !== null) openRef.current?.focus();
  }, [code]);

  if (loadFailed) return <LoadFailed copy={copy} onRetry={retry} />;
  if (link === null || !link.configured) return null;
  const current = link;

  async function connect() {
    setBusy('connect');
    setError(null);
    setNotice('');
    try {
      const view = await createTelegramCode();
      learn(view);
      setCode(view.code);
    } catch (caught) {
      setError(errorText(caught, copy, copy.codeRateLimited));
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    setBusy('disconnect');
    setError(null);
    setNotice('');
    try {
      learn(await disconnectTelegram());
      setWaiting(null);
      setCode(null);
      setNotice(copy.disconnected);
    } catch (caught) {
      setError(errorText(caught, copy, copy.genericError));
    } finally {
      setBusy(null);
    }
  }

  function opened() {
    if (code === null) return;
    const deadline = Math.min(Date.now() + TELEGRAM_POLL_LIMIT_MS, Date.parse(code.expiresAt));
    setWaiting({ deadline, before: current });
    setNotice(copy.waiting);
  }

  const linked = current.status === 'linked';
  const described = error === null ? undefined : errorId;
  return (
    <div className="telegram-link" data-block="telegram-link">
      <p className="muted">{statusLine(current, copy, code !== null)}</p>
      {code === null ? null : (
        <>
          <div className="button-row">
            <a
              ref={openRef}
              className="button button--primary monitoring-link"
              href={code.deepLink}
              target="_blank"
              rel="noopener noreferrer"
              aria-describedby={hintId}
              onClick={opened}
            >
              {copy.openTelegram}
            </a>
          </div>
          <p id={hintId} className="muted">
            {copy.openTelegramHint(formatExpiryTime(code.expiresAt, props.language))}
          </p>
        </>
      )}
      <div className="button-row">
        {code !== null ? null : (
          <Button
            variant={linked ? 'default' : 'primary'}
            onClick={() => void connect()}
            disabled={busy !== null}
            aria-describedby={described}
          >
            {busy === 'connect' ? copy.connecting : linked ? copy.moveChat : copy.connect}
          </Button>
        )}
        {linked ? (
          <Button
            variant="danger"
            onClick={() => void disconnect()}
            disabled={busy !== null}
            aria-describedby={described}
          >
            {busy === 'disconnect' ? copy.disconnecting : copy.disconnect}
          </Button>
        ) : null}
      </div>
      {error === null ? null : (
        <p id={errorId} className="field__error" role="alert">
          {error}
        </p>
      )}
      <p className="muted" role="status">
        {notice}
      </p>
    </div>
  );
}
