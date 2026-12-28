import type { Scan } from './api';
import type { Language } from './i18n';
import { reportsCopy } from './monitoring/reports-copy';

/**
 * What a one-time scan of each monthly plan may ask the assistants. `apps/web` has no dependency
 * on `@fluxradar/contracts`, so this mirrors `TARIFFS[plan].aiRequestLimit`; the test reads that
 * table and fails when the two disagree.
 */
export const ONE_TIME_REQUEST_LIMITS: Readonly<Partial<Record<Scan['plan'], number>>> = {
  Basic: 50,
  Complete: 500,
};

/**
 * "Subscription monthly scan: up to N assistant requests, 1 search each" (D-C66), in the words
 * of the reports list and the PDF, right under the plan line it qualifies. Where the limit is
 * below the one-time scan's of the same plan it adds that; a Monitor (Basic) scan usually runs
 * with the one-time limit, so it says nothing about a difference. A branded cover never compares:
 * an agency's client bought no one-time scan from us. Nothing is drawn for a one-time scan.
 */
export function GrantScanLimitNote(props: {
  readonly scan: Pick<Scan, 'grantRequestLimit' | 'plan'>;
  readonly language: Language;
  readonly className?: string;
  readonly isBranded?: boolean;
}) {
  const limit = props.scan.grantRequestLimit;
  if (typeof limit !== 'number') return null;
  const oneTimeLimit = ONE_TIME_REQUEST_LIMITS[props.scan.plan];
  const isBelowOneTime =
    props.isBranded !== true && oneTimeLimit !== undefined && limit < oneTimeLimit;
  return (
    <p className={props.className ?? 'muted'} data-grant-scan-limit>
      {reportsCopy[props.language].reportLimitNote(limit, isBelowOneTime)}
    </p>
  );
}
