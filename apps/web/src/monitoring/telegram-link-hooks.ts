// The two hooks of the Telegram link panel: the poll that waits for a chat to get connected, and
// the link the panel starts from. Kept apart from the panel so the panel is about what is drawn.

import { useEffect, useState } from 'react';

import { ApiRequestError } from '../api';
import { loadTelegramLink, type TelegramLinkStatus, type TelegramLinkView } from './telegram-api';

export const TELEGRAM_POLL_MS = 5_000;
export const TELEGRAM_POLL_LIMIT_MS = 15 * 60 * 1000;

/** The link as the settings screen reads it: everything but a code. */
export interface TelegramLinkStatusView {
  readonly configured: boolean;
  readonly status: TelegramLinkStatus;
  readonly username: string | null;
}

export interface Waiting {
  readonly deadline: number;
  readonly before: TelegramLinkStatusView;
}

/** A code this panel asked for, with what was true when it did. */
export interface IssuedLink {
  readonly deepLink: string;
  readonly expiresAt: string;
  readonly before: TelegramLinkStatusView;
  /**
   * When the code's life ends, on this browser's clock: the time the code arrived plus its
   * lifetime. The server's `expiresAt` is not compared with this clock, which may be off.
   */
  readonly deadline: number;
}

export type WaitEnd = 'expired' | 'signed-out';

/** What the last answer said when the wait ran out; null when no answer ever arrived. */
export type LastAnswer = TelegramLinkView | null;

export function statusOf(view: TelegramLinkView): TelegramLinkStatusView {
  return { configured: view.configured, status: view.status, username: view.username };
}

/**
 * A chat connected since the wait began: a first link, or another chat than before. The same
 * chat pressing Start again cannot be told apart from no Start at all, so it is not "new".
 */
export function isNewLink(view: TelegramLinkView, before: TelegramLinkStatusView): boolean {
  if (view.status !== 'linked') return false;
  return before.status !== 'linked' || view.username !== before.username;
}

/**
 * Polls while `waiting` is set; ends on a new link, on a 401, on unmount, and at the deadline.
 * The deadline is not the end of the looking: one last read is made first, so a chat connected in
 * the final seconds (after the last poll, before the deadline) is not reported as a link that ran
 * out.
 */
export function useLinkPolling(
  waiting: Waiting | null,
  onLinked: (view: TelegramLinkView) => void,
  onEnd: (reason: WaitEnd, last: LastAnswer) => void,
): void {
  useEffect(() => {
    if (waiting === null) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: LastAnswer = null;

    /** One read. `true` when the wait is over (a new link, a 401, or the panel went away). */
    const look = async (): Promise<boolean> => {
      try {
        const view = await loadTelegramLink();
        if (cancelled) return true;
        last = view;
        if (isNewLink(view, waiting.before)) {
          onLinked(view);
          return true;
        }
      } catch (caught) {
        if (cancelled) return true;
        // A missed answer is tried again on the next tick; an ended session is not.
        if (caught instanceof ApiRequestError && caught.status === 401) {
          onEnd('signed-out', last);
          return true;
        }
      }
      return false;
    };

    const tick = async () => {
      const isLastLook = Date.now() >= waiting.deadline;
      if (await look()) return;
      // The wait may have been cancelled, or the panel gone, since that answer arrived.
      if (cancelled) return;
      if (isLastLook) return onEnd('expired', last);
      timer = setTimeout(() => void tick(), TELEGRAM_POLL_MS);
    };
    // A wait that begins at or past its deadline reads at once: that read is the last look.
    const firstDelay = Math.min(TELEGRAM_POLL_MS, Math.max(0, waiting.deadline - Date.now()));
    timer = setTimeout(() => void tick(), firstDelay);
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
export function useInitialLink(given: TelegramLinkStatusView | undefined) {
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
