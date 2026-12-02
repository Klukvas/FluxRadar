// The shape of `fetch` every provider client depends on instead of the global,
// so tests can substitute a stub without touching module-level state.
export type FetchLike = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
    /** Set by a client that must never be redirected to a host it did not name. */
    redirect?: FetchRedirect;
  },
) => Promise<Response>;

/** How `fetch` treats a redirect answer, as the Fetch standard names the modes. */
export type FetchRedirect = 'follow' | 'error' | 'manual';
