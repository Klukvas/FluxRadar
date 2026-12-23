// An in-app link between monitoring screens. A plain address would reload the
// whole page, so a plain click pushes the address and tells the monitoring
// router, which follows `popstate`, to read it. Modified clicks (new tab, new
// window) keep their normal meaning.

import type { MouseEvent, ReactNode } from 'react';

import '../styles/monitoring-link.css';

export function openMonitoringPath(path: string): void {
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0, left: 0 });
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
      }}
    >
      {props.children}
    </a>
  );
}
