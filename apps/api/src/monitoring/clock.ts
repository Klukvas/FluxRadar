// Time is injected everywhere it matters: access, scheduling, budgets, sweeps.
// A module that reads the wall clock directly cannot be tested across a week
// boundary, a leap day or a grace-period edge.

export type Clock = () => Date;

export const systemClock: Clock = () => new Date();

/** A clock a test or the QA harness moves by hand. */
export function fixedClock(start: Date | string): {
  now: Clock;
  set: (to: Date | string) => void;
  advanceMs: (ms: number) => void;
} {
  let current = new Date(start);
  return {
    now: () => new Date(current),
    set: (to) => {
      current = new Date(to);
    },
    advanceMs: (ms) => {
      current = new Date(current.getTime() + ms);
    },
  };
}
