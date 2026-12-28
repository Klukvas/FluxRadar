// The Telegram link of the account, inside the Telegram block of the notification settings.
//
// It shows whether a chat is connected, creates a one-time deep link (`https://t.me/<bot>?start=
// <code>`, opened in a new tab with no opener), and disconnects after a second click. Once the
// link is opened it asks the API every 5 seconds whether the chat got connected, for the code's
// 15 minutes (see telegram-link-hooks.ts); it stops as soon as the chat is connected, on Cancel,
// and when the panel goes away. A link used without a click here (middle-click, copied to a
// phone) is read once when its time is up. Cancel also revokes the code on the server, so a later
// Start cannot connect a chat the panel is not watching for.
//
// A linked chat stays linked while a new link is live: the panel then waits for a different
// chat, and says which one is connected now. Only a private chat can link, and the name comes from
// that chat's user, so a wait that began linked to @x and ends linked to @x means no other chat
// used the code: the notice says so rather than claiming a move. Without a bot on the server it
// draws nothing.
//
// Focus: every control that can take focus away with it (the Open Telegram link, Cancel, the
// Disconnect question) hands it to something that still exists — the status line, or the button
// that is there now — so a keyboard or screen-reader user is never dropped on the page. The status
// line takes focus and a separate hidden live region speaks, so no element does both; when focus
// moves to the status line the region stays empty, or the same words would be read twice.

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';

import { ApiRequestError } from '../api';
import { Button } from '../components';
import type { Language } from '../i18n';
import '../styles/monitoring-telegram.css';
import {
  createTelegramCode,
  disconnectTelegram,
  revokeTelegramCode,
  type TelegramLinkView,
} from './telegram-api';
import {
  TELEGRAM_POLL_LIMIT_MS,
  isNewLink,
  statusOf,
  useInitialLink,
  useLinkPolling,
  type IssuedLink,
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

type Busy = 'connect' | 'cancel' | 'disconnect' | null;
type FocusName = 'status' | 'connect' | 'cancel' | 'disconnect' | 'keep' | 'confirm';
/**
 * `own`: the person just pressed something here. `lost`: the panel changed by itself, and focus
 * that was inside it fell to the page.
 */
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
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  // The issued link that was clicked here; a later link is another object, so nothing resets this.
  const [openedLink, setOpenedLink] = useState<IssuedLink | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  // Spoken only: what the status line already shows, such as the chat that just got connected.
  const [spoken, setSpoken] = useState('');
  // Focus moved to the status line, so a screen reader is already reading it.
  const [isReadByFocus, setIsReadByFocus] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const hintId = useId();
  const errorId = useId();
  const confirmTextId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLAnchorElement>(null);
  const connectRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const disconnectRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const focusAsked = useRef<{ name: FocusName; when: FocusWhen; wasInside: boolean } | null>(null);
  // Read through a ref so a parent that hands in a new function each render cannot restart the poll.
  const onStatusChangeRef = useRef(props.onStatusChange);
  useEffect(() => {
    onStatusChangeRef.current = props.onStatusChange;
  }, [props.onStatusChange]);

  // Focus is moved after the render that removed the old target, when the new one is in the DOM.
  // A layout effect, so the live region is emptied before its words reach a screen reader.
  useLayoutEffect(() => {
    const asked = focusAsked.current;
    if (asked === null) return;
    focusAsked.current = null;
    const active = document.activeElement;
    const isOnPage = active === null || active === document.body;
    const isInside = rootRef.current?.contains(active) === true;
    const mayMove = asked.when === 'own' ? isOnPage || isInside : asked.wasInside && isOnPage;
    if (!mayMove) return;
    const targets: Record<FocusName, RefObject<HTMLElement | null>> = {
      status: statusRef,
      connect: connectRef,
      cancel: cancelRef,
      disconnect: disconnectRef,
      keep: keepRef,
      confirm: confirmRef,
    };
    targets[asked.name].current?.focus({ preventScroll: true });
    if (asked.name === 'status') setIsReadByFocus(true);
  });
  const askFocus = useCallback((name: FocusName, when: FocusWhen) => {
    const wasInside = rootRef.current?.contains(document.activeElement) === true;
    focusAsked.current = { name, when, wasInside };
  }, []);
  const say = useCallback((text: string, aloud = '') => {
    setNotice(text);
    setSpoken(aloud);
    setIsReadByFocus(false);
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
      setIssued(null);
      // The status line already names the chat that is connected now.
      say('', view.username === null ? copy.linkedNoName : copy.linkedTo(view.username));
      askFocus('status', 'lost');
    },
    [copy, learn, say, askFocus],
  );
  const onEnd = useCallback(
    (reason: WaitEnd, last: LastAnswer) => {
      setWaiting(null);
      setIssued(null);
      // The last answer may show what happened elsewhere, such as /stop in the chat.
      if (last !== null) learn(last);
      if (reason === 'signed-out') {
        say('');
        setError(copy.signInAgain);
      } else if (last?.status === 'linked') {
        // The wait began linked and still is: nobody else used the code (see the header).
        say(copy.stillLinked(last.username));
      } else {
        const stillHasChat = last === null && issued?.before.status === 'linked';
        say(stillHasChat ? copy.expiredWhileLinked : copy.expired);
      }
      askFocus('status', 'lost');
    },
    [copy, issued, learn, say, askFocus],
  );
  useLinkPolling(waiting, onLinked, onEnd);

  // A link nobody clicked here may still have been used: when its time is up it gets one last
  // read before it is called expired.
  useEffect(() => {
    if (issued === null || waiting !== null) return undefined;
    const timer = setTimeout(
      () => setWaiting({ deadline: issued.deadline, before: issued.before }),
      Math.max(0, issued.deadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [issued, waiting]);

  useEffect(() => {
    if (issued !== null) openRef.current?.focus();
  }, [issued]);

  if (loadFailed) return <LoadFailed copy={copy} onRetry={retry} />;
  if (link === null || !link.configured) return null;
  const current = link;

  async function connect() {
    setBusy('connect');
    setError(null);
    say('');
    setIsConfirming(false);
    try {
      const view = await createTelegramCode();
      learn(view);
      setIssued(
        view.code === null
          ? null
          : {
              ...view.code,
              before: statusOf(view),
              deadline: Date.now() + TELEGRAM_POLL_LIMIT_MS,
            },
      );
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
    say('');
    try {
      learn(await disconnectTelegram());
      setWaiting(null);
      setIssued(null);
      setIsConfirming(false);
      say(copy.disconnected);
      askFocus('status', 'own');
    } catch (caught) {
      setError(errorText(caught, copy, copy.genericError));
      askFocus('confirm', 'own');
    } finally {
      setBusy(null);
    }
  }

  function opened() {
    if (issued === null) return;
    setWaiting({ deadline: issued.deadline, before: issued.before });
    setOpenedLink(issued);
    say(copy.waiting);
  }

  /** Revokes the code, so the link stops working; until that succeeds the panel keeps watching. */
  async function cancelLink(before: TelegramLinkStatusView) {
    setBusy('cancel');
    setError(null);
    try {
      const view = await revokeTelegramCode();
      // A Start that beat the Cancel is a connected chat, and is said as one.
      if (isNewLink(view, before)) {
        onLinked(view);
      } else {
        learn(view);
        setWaiting(null);
        setIssued(null);
        say('');
      }
      askFocus('connect', 'own');
    } catch (caught) {
      setError(errorText(caught, copy, copy.genericError));
      askFocus('cancel', 'own');
    } finally {
      setBusy(null);
    }
  }

  function askToDisconnect() {
    setIsConfirming(true);
    askFocus('keep', 'own');
  }

  function keepConnected() {
    setIsConfirming(false);
    setError(null);
    askFocus('disconnect', 'own');
  }

  function closeOnEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || busy !== null) return;
    event.preventDefault();
    event.stopPropagation();
    keepConnected();
  }

  const linked = current.status === 'linked';
  const described = error === null ? undefined : errorId;
  // Shown below the buttons, so the tap that starts the wait does not move them.
  const isWaitingShown = issued !== null && issued === openedLink;
  return (
    <div ref={rootRef} className="telegram-link" data-block="telegram-link">
      <div ref={statusRef} className="telegram-link__status muted" tabIndex={-1}>
        <p>{statusLine(current, copy, issued !== null)}</p>
        {notice === '' || isWaitingShown ? null : <p>{notice}</p>}
      </div>
      <p className="sr-only" role="status">
        {isReadByFocus ? '' : spoken || notice}
      </p>
      {issued === null ? (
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
              href={issued.deepLink}
              target="_blank"
              rel="noopener noreferrer"
              aria-describedby={hintId}
              onClick={opened}
            >
              {copy.openTelegram}
            </a>
            <PanelButton
              variant="default"
              buttonRef={cancelRef}
              onClick={() => void cancelLink(issued.before)}
              disabled={busy !== null}
              describedBy={described}
            >
              {copy.cancel}
            </PanelButton>
          </div>
          <p id={hintId} className="muted telegram-link__hint">
            {copy.openTelegramHint(formatExpiryTime(issued.expiresAt, props.language))}
          </p>
          {isWaitingShown ? <p className="muted telegram-link__waiting">{copy.waiting}</p> : null}
        </>
      )}
      {!linked ? null : isConfirming ? (
        <div
          className="telegram-link__confirm"
          role="group"
          aria-labelledby={confirmTextId}
          onKeyDown={closeOnEscape}
        >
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
