// How a health crawl (and, later, a grant scan) may be pointed at a local fixture site.
// Only the QA harness uses this: MONITORING_QA_ORIGIN_MAP maps a monitored domain to a
// loopback origin, and a production process never has one.

import type { MonitoringEnv } from '../config.ts';

export interface HealthCrawlOptions {
  /**
   * The loopback origin to crawl instead of the monitored domain, or null for a domain that
   * is not mapped. A mapped crawl may reach loopback; nothing else ever may.
   */
  readonly originOverride: (domain: string) => string | null;
  readonly dangerouslyAllowLoopback: true;
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

function loopbackOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const isPlainOrigin =
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === '';
  return isPlainOrigin ? url.origin : null;
}

/**
 * Parses `domain=origin,domain=origin`. Every origin must be a bare loopback origin
 * (http or https on 127.0.0.1, localhost or [::1]); anything else fails loudly, because a
 * map that points a monitored domain at another host would turn the crawler into a proxy.
 * The error names the variable and the entry's position, never its text.
 */
export function parseQaOriginMap(raw: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  raw.split(',').forEach((entry, index) => {
    const trimmed = entry.trim();
    if (trimmed === '') return;
    const separator = trimmed.indexOf('=');
    const domain = separator < 1 ? '' : trimmed.slice(0, separator).trim().toLowerCase();
    const origin = separator < 1 ? null : loopbackOrigin(trimmed.slice(separator + 1).trim());
    if (domain === '' || origin === null) {
      throw new Error(
        `MONITORING_QA_ORIGIN_MAP entry ${String(index + 1)} must be <domain>=<loopback origin>, ` +
          'for example fixture.test=http://127.0.0.1:4545',
      );
    }
    map.set(domain, origin);
  });
  return map;
}

/**
 * The crawl options the QA origin map asks for; null when there is none, and always null in
 * production (the config already drops the map there, and this refuses it a second time).
 */
export function healthCrawlOptions(
  env: Pick<MonitoringEnv, 'qaOriginMap'>,
  nodeEnv: string | undefined,
): HealthCrawlOptions | null {
  if (nodeEnv === 'production' || env.qaOriginMap === null) return null;
  const map = parseQaOriginMap(env.qaOriginMap);
  if (map.size === 0) return null;
  return {
    originOverride: (domain) => map.get(domain.toLowerCase()) ?? null,
    dangerouslyAllowLoopback: true,
  };
}
