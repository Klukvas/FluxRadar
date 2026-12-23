// Where the subscription screen may send the browser.

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/**
 * Only an https address is ever navigated to: a link from the server is not trusted blindly.
 * A loopback address is accepted too, for the local fake Creem (the server refuses it in production).
 */
export function isSafeNavigationTarget(url: string): boolean {
  try {
    const target = new URL(url);
    return (
      target.protocol === 'https:' ||
      (target.protocol === 'http:' && LOOPBACK_HOSTS.has(target.hostname))
    );
  } catch {
    return false;
  }
}
