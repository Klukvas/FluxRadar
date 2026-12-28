// Consent for the AI visibility monitoring subscription.
//
// The subscription asks the customer's questions of four assistants every week,
// which is a different disclosure from the one a paid scan is bought under. It
// therefore has its own notice versions and its own policy, and neither list can
// claim the other: a record written under a scan notice authorises no monitoring
// request, and a monitoring record authorises no scan.
//
// A monitoring run builds its `AiConsent` in memory from the stored
// `MonitoringConsent`, under the synthetic scan id `mon:<runId>`; nothing here
// touches the `AiConsent` table, which belongs to scans.

import {
  CURRENT_AI_PROCESSING_NOTICE_VERSION,
  type AiConsent,
  type ConsentPolicy,
} from './consent.js';
import { AI_PROVIDER_NAMES, DEFAULT_VISIBILITY_PROVIDERS, type AiProviderName } from './types.js';

/**
 * v1 is the notice the checkout shows today (the `aiNotice*` lines of apps/web
 * monitoring/subscription-copy-*.ts). Any edit of that wording is a new notice: bump this
 * version and keep the old one in MONITORING_PROCESSING_NOTICE_VERSIONS.
 */
export const CURRENT_MONITORING_PROCESSING_NOTICE_VERSION = 'monitoring-processing-notice-v1';

/** Notices a stored monitoring consent may carry and still authorise work. */
export const MONITORING_PROCESSING_NOTICE_VERSIONS: readonly string[] = [
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
];

/** Monitoring names all four assistants in its notice, so every accepted notice covers them. */
export const MONITORING_CONSENT_POLICY: ConsentPolicy = {
  acceptedNoticeVersions: MONITORING_PROCESSING_NOTICE_VERSIONS,
  noticesNamingOptInProviders: MONITORING_PROCESSING_NOTICE_VERSIONS,
};

const MONITORING_SCAN_ID_PREFIX = 'mon:';

/** The id a monitoring request carries in place of a scan id. */
export function monitoringConsentScanId(runId: string): string {
  return `${MONITORING_SCAN_ID_PREFIX}${runId}`;
}

export interface StoredMonitoringConsent {
  readonly providers: readonly string[];
  readonly noticeVersion: string;
}

function knownProviders(providers: readonly string[]): readonly AiProviderName[] {
  return AI_PROVIDER_NAMES.filter((name) => providers.includes(name));
}

/**
 * The consent a monitoring run authorises its requests with, or null when the
 * stored record was written under a notice this release does not honour — in
 * which case every request is refused as `ConsentMissing`.
 */
export function monitoringAiConsent(
  runId: string,
  stored: StoredMonitoringConsent,
): AiConsent | null {
  if (!MONITORING_PROCESSING_NOTICE_VERSIONS.includes(stored.noticeVersion)) return null;
  return {
    scanId: monitoringConsentScanId(runId),
    providers: knownProviders(stored.providers),
    noticeVersion: stored.noticeVersion,
  };
}

/**
 * The consent a monthly grant scan is stored with.
 *
 * A grant scan is an ordinary scan to the pipeline, so it is authorised by the
 * scan notice and by the default providers only: Gemini and Perplexity are asked
 * by monitoring runs, never by a scan. The customer accepted the scan processing
 * disclosure as part of the monitoring notice, which is why a valid monitoring
 * consent is required before the scan notice is recorded on the scan's behalf.
 */
export function grantScanAiConsent(
  scanId: string,
  stored: StoredMonitoringConsent,
): AiConsent | null {
  if (!MONITORING_PROCESSING_NOTICE_VERSIONS.includes(stored.noticeVersion)) return null;
  const providers = knownProviders(stored.providers).filter((name) =>
    (DEFAULT_VISIBILITY_PROVIDERS as readonly AiProviderName[]).includes(name),
  );
  if (providers.length === 0) return null;
  return {
    scanId,
    providers,
    noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
  };
}
