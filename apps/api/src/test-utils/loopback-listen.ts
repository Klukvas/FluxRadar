// Makes every test server listen on 127.0.0.1 instead of the wildcard address.
//
// supertest hands an Express app to `http.createServer(app).listen(0)`, which binds
// the wildcard address. A stub server of another local process that owns the same
// port number on 127.0.0.1 is then the more specific listener, and it answers the
// test's request (a random 404 or "socket hang up"). Loopback-only binding makes the
// test's own port the only one the request can reach.

import dns from 'node:dns';
import { Server } from 'node:net';

const LOOPBACK = '127.0.0.1';
const PATCHED = Symbol.for('fluxradar.loopback-listen');

type ListenFunction = (this: Server, ...args: unknown[]) => Server;

function isPortOnly(value: unknown): boolean {
  return typeof value === 'number' || (typeof value === 'string' && /^\d+$/u.test(value));
}

/** Adds the loopback host to a `listen` call that names a port and no host. */
export function withLoopbackHost(args: readonly unknown[]): unknown[] {
  const [first, second, ...rest] = args;
  if (isPortOnly(first) && (second === undefined || typeof second === 'function')) {
    return [first, LOOPBACK, ...(second === undefined ? [] : [second]), ...rest];
  }
  if (isPortOnly(first) && typeof second === 'number') {
    // listen(port, backlog, cb): the host slot sits between them.
    return [first, LOOPBACK, second, ...rest];
  }
  if (typeof first === 'object' && first !== null && !Array.isArray(first)) {
    const options = first as { port?: unknown; host?: unknown; path?: unknown };
    if (options.port !== undefined && options.host === undefined && options.path === undefined) {
      return [{ ...options, host: LOOPBACK }, second, ...rest].filter(
        (value, index) => index === 0 || value !== undefined,
      );
    }
  }
  return [...args];
}

type Lookup = typeof dns.lookup;

/**
 * supertest reads `server.address()` on the line after `listen(0)`. Node resolves a
 * host through `dns.lookup`, whose callback comes on a later tick even for an IP
 * literal, so the address would still be null. For the loopback literal alone the
 * answer is known, so it is given at once, and only for the length of this one call.
 */
function listenWithImmediateLoopback(server: Server, original: ListenFunction, args: unknown[]) {
  const realLookup = dns.lookup;
  const immediateLookup = ((host: string, ...rest: unknown[]) => {
    const callback = rest[rest.length - 1];
    if (host === LOOPBACK && typeof callback === 'function') {
      // net asks for every address of the host (`all: true`), one entry for a literal.
      const wantsAll = (rest[0] as { all?: boolean } | undefined)?.all === true;
      const answer = wantsAll ? [{ address: LOOPBACK, family: 4 }] : LOOPBACK;
      (callback as (...results: unknown[]) => void)(null, answer, wantsAll ? undefined : 4);
      return {};
    }
    return (realLookup as (...lookupArgs: unknown[]) => unknown)(host, ...rest);
  }) as unknown as Lookup;
  dns.lookup = immediateLookup;
  try {
    return original.apply(server, args);
  } finally {
    dns.lookup = realLookup;
  }
}

/** Idempotent: a second call finds the patch in place. */
export function installLoopbackListen(): void {
  const prototype = Server.prototype as unknown as Record<symbol, unknown> & {
    listen: ListenFunction;
  };
  if (prototype[PATCHED] === true) return;
  const original = prototype.listen;
  prototype.listen = function listenOnLoopback(this: Server, ...args: unknown[]): Server {
    const bound = withLoopbackHost(args);
    const addsLoopback = bound.length !== args.length || bound[0] !== args[0];
    return addsLoopback
      ? listenWithImmediateLoopback(this, original, bound)
      : original.apply(this, bound);
  };
  prototype[PATCHED] = true;
}
