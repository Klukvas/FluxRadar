// The ChatGPT ad click, kept until the visitor buys — and only with consent.
//
// An ad in ChatGPT lands on the site with OpenAI's click id (`oppref`) in the
// address. A purchase rarely follows on the same page: sign-up and the email
// verification link come first, and either can open a new tab. So the id is
// kept in this browser for up to 30 days, and the paid checkout request carries
// it to the API, which reports the confirmed order to OpenAI (server to
// server; no OpenAI script, pixel or cookie ever runs here).
//
// Keeping it is part of the analytics category, exactly as the cookie banner
// says: nothing is written before analytics is allowed, and the stored copy is
// removed the moment that permission ends — withdrawn here, in another tab, or
// expired. The address is read once at start-up, like the Google Ads click id
// in analytics.ts, because the app may rewrite it before a first-time visitor
// has answered the banner; a visitor who allows analytics a moment later on the
// same page is still captured from that reading.

import { approvedOpenAiClickId, isOpenAiClickId } from './analytics-attribution';
import {
  COOKIE_CONSENT_CHANGE_EVENT,
  COOKIE_CONSENT_KEY,
  analyticsAllowed,
  readCookieConsent,
} from './browser-consent';

export const CHATGPT_AD_CLICK_KEY = 'fluxradar.chatgptAdClick';
export const CHATGPT_AD_CLICK_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** setTimeout's ceiling; a longer wait is reached in steps. */
const MAX_TIMEOUT_MS = 2_147_483_647;

interface StoredClick {
  readonly oppref: string;
  readonly expiresAt: number;
}

let started = false;
/**
 * The click this page landed with, and the end of its 30 days, counted from the
 * moment the page read it. Every copy this tab stores carries that same expiry,
 * so no later consent change, storage event or long-lived tab can extend it.
 */
let landingClick: StoredClick | null = null;
/** The next moment something stored here has to go: the consent's end or the click's. */
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

function removeStoredClick(): void {
  try {
    window.localStorage.removeItem(CHATGPT_AD_CLICK_KEY);
  } catch {
    // Blocked storage holds nothing of ours to remove.
  }
}

function storeClick(click: StoredClick): void {
  try {
    window.localStorage.setItem(CHATGPT_AD_CLICK_KEY, JSON.stringify(click));
  } catch {
    // Private mode or a full quota: this visit simply goes unmeasured.
  }
}

/** The stored record if it has the shape this module writes, expired or not. */
function readStoredClick(): StoredClick | null {
  try {
    const raw = window.localStorage.getItem(CHATGPT_AD_CLICK_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { oppref, expiresAt } = parsed as Readonly<Record<string, unknown>>;
    return isOpenAiClickId(oppref) && typeof expiresAt === 'number' && Number.isFinite(expiresAt)
      ? { oppref, expiresAt }
      : null;
  } catch {
    return null;
  }
}

/** Inside its 30 days, and not claiming more of them than a click can have. */
function isLive(click: StoredClick, now: number): boolean {
  return click.expiresAt > now && click.expiresAt - now <= CHATGPT_AD_CLICK_TTL_MS;
}

/** The stored record if it is still live; one that expired or was never ours is removed. */
function liveStoredClick(now: number): StoredClick | null {
  const stored = readStoredClick();
  if (stored !== null && isLive(stored, now)) return stored;
  removeStoredClick();
  return null;
}

/**
 * Follows the current consent, on every page load, every consent change and
 * the moment the consent or the stored click runs out: removes the stored click
 * as soon as analytics is not allowed, prunes one past its 30 days, and stores
 * this page's landing click once analytics is allowed.
 *
 * A click is kept for 30 days from when it landed, and never longer:
 * - the stored copy always carries the landing time's expiry, so a consent
 *   save, another tab's storage event or a tab left open does not restart it;
 * - a tab whose own click is past its 30 days stores nothing;
 * - the same click already stored and still live is left as it is; the same
 *   click found expired is pruned and dropped from this page for good, so
 *   neither the reload that found it nor anything later on that page brings it
 *   back;
 * - a different click replaces the stored one only if it is newer, so an
 *   older tab cannot overwrite the last ad before the purchase, which is the
 *   one credited.
 *
 * A reload after an earlier page already pruned the expired copy cannot tell
 * the old click from a new one — nothing of it is kept to compare with — and
 * so stores it as new. Keeping an expired id only to recognise it would be
 * keeping it past its 30 days.
 */
function sync(): void {
  clearTimeout(expiryTimer);
  if (!analyticsAllowed()) {
    removeStoredClick();
    return;
  }
  const now = Date.now();
  const stored = readStoredClick();
  const live = liveStoredClick(now);
  if (landingClick !== null && stored?.oppref === landingClick.oppref && live === null) {
    landingClick = null;
  }
  if (
    landingClick !== null &&
    isLive(landingClick, now) &&
    stored?.oppref !== landingClick.oppref &&
    (live === null || live.expiresAt <= landingClick.expiresAt)
  ) {
    storeClick(landingClick);
  }
  scheduleExpiry(now);
}

/**
 * Wakes `sync` when the consent or the stored click ends, so neither outlives
 * its end in a page that stays open with no other event to notice it.
 */
function scheduleExpiry(now: number): void {
  const deadlines = [readCookieConsent()?.expiresAt, readStoredClick()?.expiresAt].filter(
    (deadline): deadline is number => deadline !== undefined,
  );
  if (deadlines.length === 0) return;
  const wait = Math.max(0, Math.min(...deadlines) - now);
  expiryTimer = setTimeout(sync, Math.min(wait, MAX_TIMEOUT_MS));
}

function onStorage(event: StorageEvent): void {
  if (event.key === COOKIE_CONSENT_KEY || event.key === null) sync();
}

/** Reads the landing address and starts following consent. Safe to call more than once. */
export function startChatGptAdClickCapture(): void {
  if (started) return;
  started = true;
  const oppref = approvedOpenAiClickId(window.location.search);
  landingClick =
    oppref === null ? null : { oppref, expiresAt: Date.now() + CHATGPT_AD_CLICK_TTL_MS };
  window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
  window.addEventListener('storage', onStorage);
  sync();
}

/**
 * The click id a paid checkout may carry, or null. Asked at the moment of the
 * checkout, so consent is checked then and not when the id was stored; an
 * expired, refused or malformed record is removed on the way.
 */
export function chatGptAdClickForCheckout(): string | null {
  if (!analyticsAllowed()) {
    removeStoredClick();
    return null;
  }
  return liveStoredClick(Date.now())?.oppref ?? null;
}

/** Test seam: forgets the landing reading and the listeners. */
export function resetChatGptAdClickForTests(): void {
  clearTimeout(expiryTimer);
  window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
  window.removeEventListener('storage', onStorage);
  started = false;
  landingClick = null;
}
