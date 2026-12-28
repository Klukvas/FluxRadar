// The key the free snapshot counts an address by. The address itself is never stored
// or logged: only an HMAC of its prefix, IPv4 exact and IPv6 cut to /56 (one customer
// line is handed a whole /56, so a single address would limit nothing).

import { createHmac } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';

const IPV6_GROUPS = 8;

function dottedToGroups(address: string): string {
  return address.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/u, (_match, a, b, c, d) =>
    [Number(a) * 256 + Number(b), Number(c) * 256 + Number(d)]
      .map((group) => group.toString(16))
      .join(':'),
  );
}

function expandedGroups(address: string): readonly number[] {
  const [head = '', tail] = dottedToGroups(address).split('::');
  const parse = (part: string): number[] =>
    part === '' ? [] : part.split(':').map((group) => Number.parseInt(group, 16));
  const before = parse(head);
  if (tail === undefined) return before;
  const after = parse(tail);
  const zeros = new Array<number>(IPV6_GROUPS - before.length - after.length).fill(0);
  return [...before, ...zeros, ...after];
}

/** The part of a client address the limit is counted on; `unknown` for anything else. */
export function ipPrefix(ip: string): string {
  const address = ip.split('%')[0] ?? '';
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return 'unknown';
  const groups = expandedGroups(address);
  const [first = 0, second = 0, third = 0, fourth = 0, fifth = 0, sixth = 0] = groups;
  // An IPv4 client seen through a dual-stack socket is still that IPv4 client.
  if (first + second + third + fourth + fifth === 0 && sixth === 0xffff) {
    const [high = 0, low = 0] = groups.slice(6);
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  return `${[first, second, third, fourth >> 8].map((group) => group.toString(16)).join(':')}/56`;
}

/** The secret also serves other purposes, so only a key derived from it is used here. */
function addressKey(secret: string): Buffer {
  return createHmac('sha256', secret).update('snapshot-ip-key-v1').digest();
}

export function snapshotIpHash(secret: string, ip: string): string {
  return createHmac('sha256', addressKey(secret))
    .update(`snapshot-ip:${ipPrefix(ip)}`)
    .digest('hex');
}

/**
 * The HMAC secret. `SESSION_SECRET` where the deployment sets it; production requires
 * only `INTEGRATION_ENCRYPTION_KEY`, so that stands in (the derived key keeps the two
 * uses apart). Null means an address cannot be hashed and no snapshot is taken.
 */
export function snapshotIpSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const stated = [env.SESSION_SECRET, env.INTEGRATION_ENCRYPTION_KEY]
    .map((value) => value?.trim() ?? '')
    .find((value) => value !== '');
  return stated ?? null;
}
