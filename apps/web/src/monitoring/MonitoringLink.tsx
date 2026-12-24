// An in-app link between monitoring screens. A plain address would reload the
// whole page, so a plain click pushes the address and tells the monitoring
// router, which follows `popstate`, to read it. Modified clicks (new tab, new
// window) keep their normal meaning. Once the new screen is drawn, focus moves to
// its heading: the link that was clicked is gone, and focus would fall to the page.

import { useEffect, type MouseEvent, type ReactNode } from 'react';

import '../styles/monitoring-link.css';

export function openMonitoringPath(path: string): void {
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0, left: 0 });
}

// The first element a monitoring screen made focusable on purpose (its heading, or
// its lead text where the screen has no heading before it has loaded).
const SCREEN_START_SELECTOR = '.monitoring-window [tabindex="-1"]';
const FOCUS_POLL_MS = 25;
const FOCUS_POLL_LIMIT = 40;

function isFocusFree(link: HTMLElement): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active === link;
}

// The one pending wait. It has to outlive the link that started it (a followed link
// is replaced by the next screen at once), so it is held here, not in the link; the
// router's root cancels it when monitoring itself goes away.
let pendingFocusTimer: ReturnType<typeof setTimeout> | null = null;

export function cancelScreenStartFocus(): void {
  if (pendingFocusTimer === null) return;
  clearTimeout(pendingFocusTimer);
  pendingFocusTimer = null;
}

/** Cancels a wait for the next screen's heading when the screens that own it unmount. */
export function useCancelScreenStartFocusOnUnmount(): void {
  useEffect(() => cancelScreenStartFocus, []);
}

/**
 * Waits a beat for the router to draw the new screen (the old one is still on the
 * page right after the click), then focuses its start unless the customer moved on.
 */
function focusScreenStart(link: HTMLElement, attempt = 0): void {
  cancelScreenStartFocus();
  pendingFocusTimer = setTimeout(() => {
    pendingFocusTimer = null;
    // A timer can outlive the page (a test environment that is already torn down).
    if (typeof document === 'undefined') return;
    if (!isFocusFree(link)) return;
    const start = document.querySelector<HTMLElement>(SCREEN_START_SELECTOR);
    if (start !== null) {
      start.focus({ preventScroll: true });
    } else if (attempt < FOCUS_POLL_LIMIT) {
      focusScreenStart(link, attempt + 1);
    }
  }, FOCUS_POLL_MS);
}

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function MonitoringLink(props: {
  readonly to: string;
  readonly children: ReactNode;
  /** Overrides the accessible name when the visible text repeats across rows. */
  readonly label?: string;
}) {
  return (
    <a
      className="button button--default monitoring-link"
      href={props.to}
      aria-label={props.label}
      onClick={(event) => {
        if (!isPlainLeftClick(event)) return;
        event.preventDefault();
        openMonitoringPath(props.to);
        focusScreenStart(event.currentTarget);
      }}
    >
      {props.children}
    </a>
  );
}
