import type { Scan } from './api';
import type { Language } from './i18n';
import { reportsCopy } from './monitoring/reports-copy';

/**
 * "This monthly scan used up to N assistant requests, fewer than a one-time scan." (D-C66). A
 * subscription's monthly scan asks fewer assistant requests than the one-time scan of the same
 * plan, so the report says so right under its plan line; the PDFs and the reports list carry the
 * limit in their own words. Nothing is drawn for a one-time scan.
 */
export function GrantScanLimitNote(props: {
  readonly scan: Pick<Scan, 'grantRequestLimit'>;
  readonly language: Language;
  readonly className?: string;
}) {
  const limit = props.scan.grantRequestLimit;
  if (typeof limit !== 'number') return null;
  return (
    <p className={props.className ?? 'muted'} data-grant-scan-limit>
      {reportsCopy[props.language].reportLimitNote(limit)}
    </p>
  );
}
