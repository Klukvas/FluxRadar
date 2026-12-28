// Which domain a free snapshot is claimed for, and which family of hosts it counts in.
//
// The claim key is the profile's host, not its registrable domain: shops on a shared
// host must not block each other's claim. The registrable domain (with the private
// section of the public suffix list) only caps how many snapshots one owner of a
// domain can take through its subdomains.

import { getDomain } from 'tldts';

const SUFFIXES = { allowPrivateDomains: true } as const;

/**
 * The host of a profile domain, lower case and punycode, without port, trailing dot
 * and one leading `www.` or `m.`. The label stays when removing it would leave no
 * domain of its own (`m.co.uk`).
 */
export function snapshotClaimKey(profileDomain: string): string {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(profileDomain)
    ? profileDomain
    : `https://${profileDomain}`;
  const host = new URL(withScheme).hostname.toLowerCase().replace(/\.+$/u, '');
  const bare = host.replace(/^(?:www|m)\./u, '');
  return bare !== host && getDomain(bare, SUFFIXES) !== null ? bare : host;
}

/** `a.example.com` counts as `example.com`; a host with no suffix of its own stands alone. */
export function snapshotRegistrableDomain(claimKey: string): string {
  return getDomain(claimKey, SUFFIXES) ?? claimKey;
}
