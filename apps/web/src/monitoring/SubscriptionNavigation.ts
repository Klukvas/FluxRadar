// Where the subscription screen may send the browser.

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const PAYMENT_PROVIDER_DOMAIN = 'creem.io';

export interface NavigationPolicy {
  /** The local fake Creem lives on a loopback address; never in a production build. */
  readonly allowLoopback: boolean;
}

const DEFAULT_POLICY: NavigationPolicy = { allowLoopback: !import.meta.env.PROD };

function isCreemHost(hostname: string): boolean {
  return hostname === PAYMENT_PROVIDER_DOMAIN || hostname.endsWith(`.${PAYMENT_PROVIDER_DOMAIN}`);
}

/**
 * A link from the server is not trusted blindly: only https on creem.io or one of its
 * subdomains is followed (checkout and billing pages), plus plain http on a loopback address
 * outside production for the local fake Creem.
 */
export function isSafeNavigationTarget(
  url: string,
  policy: NavigationPolicy = DEFAULT_POLICY,
): boolean {
  try {
    const target = new URL(url);
    if (target.protocol === 'https:') return isCreemHost(target.hostname);
    return (
      policy.allowLoopback && target.protocol === 'http:' && LOOPBACK_HOSTS.has(target.hostname)
    );
  } catch {
    return false;
  }
}
