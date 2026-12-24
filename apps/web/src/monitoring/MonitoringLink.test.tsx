// A followed link waits a beat for the next screen's heading. That wait must never
// outlive the page it was made for.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MonitoringLink, useCancelScreenStartFocusOnUnmount } from './MonitoringLink';

function Screens(props: { readonly withHeading: boolean }) {
  useCancelScreenStartFocusOnUnmount();
  return (
    <section className="monitoring-window">
      <MonitoringLink to="/monitoring">Back to sites</MonitoringLink>
      {props.withHeading ? (
        <h2 id="next-heading" tabIndex={-1}>
          Sites
        </h2>
      ) : null}
    </section>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('the wait for the next screen heading', () => {
  it('focuses the heading once the timer fires', () => {
    vi.useFakeTimers();
    render(<Screens withHeading />);
    fireEvent.click(screen.getByRole('link', { name: 'Back to sites' }));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(document.activeElement?.id).toBe('next-heading');
  });

  it('schedules nothing more when the screens unmount before the timer fires', () => {
    vi.useFakeTimers();
    const { unmount } = render(<Screens withHeading={false} />);
    fireEvent.click(screen.getByRole('link', { name: 'Back to sites' }));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops quietly when the page is already gone by the time the timer fires', () => {
    vi.useFakeTimers();
    render(<Screens withHeading={false} />);
    fireEvent.click(screen.getByRole('link', { name: 'Back to sites' }));
    vi.stubGlobal('document', undefined);
    expect(() => vi.advanceTimersByTime(2_000)).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });
});
