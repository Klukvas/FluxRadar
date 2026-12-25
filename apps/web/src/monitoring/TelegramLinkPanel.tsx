// The Telegram link of the account, inside the Telegram block of the notification settings.
//
// It shows whether a chat is connected, creates a one-time deep link (`https://t.me/<bot>?start=
// <code>`, opened in a new tab with no opener), and disconnects after a second click. Once the
// link is opened it asks the API every 5 seconds whether the chat got connected, for at most 15
// minutes and never past the link's own expiry (see telegram-link-hooks.ts); it stops as soon as
// the chat is connected, on Cancel, and when the panel goes away.
//
// A linked chat stays linked while a new link is live: the panel then waits for a different
// chat, and says which one is connected now. Only a private chat can link, and the name comes from
// that chat's user, so a wait that began linked to @x and ends linked to @x means no other chat
// used the code: the notice says so rather than claiming a move. Without a bot on the server it
// draws nothing.
//
// Focus: every control that can take focus away with it (the Open Telegram link, Cancel, the
// Disconnect question) hands it to something that still exists — the status line, or the button
// that is there now — so a keyboard or screen-reader user is never dropped on the page.

import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';

import { ApiRequestError } from '../api';
import { Button } from '../components';
import type { Language } from '../i18n';
import '../styles/monitoring-telegram.css';
import {
  createTelegramCode,
  disconnectTelegram,
  type TelegramLinkCode,
  type TelegramLinkView,
} from './telegram-api';
import {
  TELEGRAM_POLL_LIMIT_MS,
  statusOf,
  useInitialLink,
  useLinkPolling,
  type LastAnswer,
  type TelegramLinkStatusView,
  type Waiting,
  type WaitEnd,
} from './telegram-link-hooks';
import { formatExpiryTime, telegramCopy, type TelegramCopy } from './telegram-copy';

export {
  TELEGRAM_POLL_LIMIT_MS,
  TELEGRAM_POLL_MS,
  type TelegramLinkStatusView,
} from './telegram-link-hooks';

export interface TelegramLinkPanelProps {
  readonly language: Language;
  /** The link the screen already read; without it the panel reads the link itself. */
  readonly status?: TelegramLinkStatusView;
  /** Told each time the panel learns a new state of the link. */
  readonly onStatusChange?: (status: TelegramLinkStatusView) => void;
}

type Busy = 'connect' | 'disconnect' | null;
type FocusName = 'status' | 'connect' | 'disconnect' | 'keep' | 'confirm';
/** `own`: the person just pressed something here. `lost`: only when focus fell to the page. */
type FocusWhen = 'own' | 'lost';

function errorText(caught: unknown, copy: TelegramCopy, rateLimited: string): string {
  if (caught instanceof ApiRequestError) {
    if (caught.status === 429) return rateLimited;
    if (caught.status === 401) return copy.signInAgain;
  }
  return copy.genericError;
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

/** A shared-look button that can take a ref (the shared Button does not forward one). */
function PanelButton(props: {
  readonly variant: 'default' | 'primary' | 'danger';
  readonly onClick: () => void;
  readonly children: string;
  readonly buttonRef?: RefObject<HTMLButtonElement | null>;
  readonly disabled?: boolean;
  readonly describedBy?: string;
}) {
  return (
    <button
      ref={props.buttonRef}
      type="button"
      className={`button button--${props.variant}`}
      onClick={props.onClick}
      disabled={props.disabled}
      aria-describedby={props.describedBy}
    >
      {props.children}
    </button>
  );
}

export function TelegramLinkPanel(props: TelegramLinkPanelProps) {
  const copy = telegramCopy[props.language];
  const { link, setLink, loadFailed, retry } = useInitialLink(props.status);
  const [code, setCode] = useState<TelegramLinkCode | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [isConfirming, setIsConfirming] = useState(false);
  const hintId = useId();
  const errorId = useId();
  const confirmTextId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLAnchorElement>(null);
  const connectRef = useRef<HTMLButtonElement>(null);
  const disconnectRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const focusAsked = useRef<{ name: FocusName; when: FocusWhen } | null>(null);
  // Read through a ref so a parent that hands in a new function each render cannot restart the poll.
  const onStatusChangeRef = useRef(props.onStatusChange);
  useEffect(() => {
    onStatusChangeRef.current = props.onStatusChange;
  }, [props.onStatusChange]);

  // Focus is moved after the render that removed the old target, when the new one is in the DOM.
  useEffect(() => {
    const asked = focusAsked.current;
    if (asked === null) return;
    focusAsked.current = null;
    const active = document.activeElement;
    const isOnPage = active === null || active === document.body;
    const isOwn = asked.when === 'own' && rootRef.current?.contains(active) === true;
    if (!isOnPage && !isOwn) return;
    const targets: Record<FocusName, RefObject<HTMLElement | null>> = {
      status: statusRef,
      connect: connectRef,
      disconnect: disconnectRef,
      keep: keepRef,
      confirm: confirmRef,
    };
    targets[asked.name].current?.focus({ preventScroll: true });
  });
  const askFocus = useCallback((name: FocusName, when: FocusWhen) => {
    focusAsked.current = { name, when };
  }, []);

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
      // The status line already names the chat that is connected now.
      setNotice('');
      askFocus('status', 'lost');
    },
    [learn, askFocus],
  );
  const onEnd = useCallback(
    (reason: WaitEnd, last: LastAnswer = null) => {
      setWaiting(null);
      setCode(null);
      if (reason === 'signed-out') setError(copy.signInAgain);
      // The wait began linked and still is: nobody else used the code (see the header).
      else if (last?.status === 'linked') setNotice(copy.stillLinked(last.username));
      else setNotice(copy.expired);
      askFocus('status', 'lost');
    },
    [copy, askFocus],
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
    setIsConfirming(false);
    try {
      const view = await createTelegramCode();
      learn(view);
      setCode(view.code);
    } catch (caught) {
      setError(errorText(caught, copy, copy.codeRateLimited));
      askFocus('connect', 'own');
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
      setIsConfirming(false);
      askFocus('status', 'own');
    } catch (caught) {
      setError(errorText(caught, copy, copy.genericError));
      askFocus('confirm', 'own');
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

  // No server call: the code stays valid until it expires, but nothing is watching for it.
  function cancelLink() {
    setWaiting(null);
    setCode(null);
    setNotice('');
    askFocus('connect', 'own');
  }

  function askToDisconnect() {
    setIsConfirming(true);
    askFocus('keep', 'own');
  }

  function keepConnected() {
    setIsConfirming(false);
    askFocus('disconnect', 'own');
  }

  const linked = current.status === 'linked';
  const described = error === null ? undefined : errorId;
  return (
    <div ref={rootRef} className="telegram-link" data-block="telegram-link">
      <div ref={statusRef} className="telegram-link__status muted" role="status" tabIndex={-1}>
        <p>{statusLine(current, copy, code !== null)}</p>
        {notice === '' ? null : <p>{notice}</p>}
      </div>
      {code === null ? (
        <div className="button-row">
          <PanelButton
            variant={linked ? 'default' : 'primary'}
            buttonRef={connectRef}
            onClick={() => void connect()}
            disabled={busy !== null}
            describedBy={described}
          >
            {busy === 'connect' ? copy.connecting : linked ? copy.moveChat : copy.connect}
          </PanelButton>
        </div>
      ) : (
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
            <PanelButton variant="default" onClick={cancelLink}>
              {copy.cancel}
            </PanelButton>
          </div>
          <p id={hintId} className="muted telegram-link__hint">
            {copy.openTelegramHint(formatExpiryTime(code.expiresAt, props.language))}
          </p>
        </>
      )}
      {!linked ? null : isConfirming ? (
        <div className="telegram-link__confirm" role="group" aria-labelledby={confirmTextId}>
          <p id={confirmTextId}>{copy.disconnectQuestion(current.username)}</p>
          <div className="button-row">
            <PanelButton
              variant="danger"
              buttonRef={confirmRef}
              onClick={() => void disconnect()}
              disabled={busy !== null}
              describedBy={described}
            >
              {busy === 'disconnect' ? copy.disconnecting : copy.disconnect}
            </PanelButton>
            <PanelButton
              variant="default"
              buttonRef={keepRef}
              onClick={keepConnected}
              disabled={busy !== null}
            >
              {copy.keepConnected}
            </PanelButton>
          </div>
        </div>
      ) : (
        <div className="button-row">
          <PanelButton
            variant="danger"
            buttonRef={disconnectRef}
            onClick={askToDisconnect}
            disabled={busy !== null}
          >
            {copy.disconnect}
          </PanelButton>
        </div>
      )}
      {error === null ? null : (
        <p id={errorId} className="field__error" role="alert">
          {error}
        </p>
      )}
      <p className="muted telegram-link__note">{copy.appliesRightAway}</p>
    </div>
  );
}
