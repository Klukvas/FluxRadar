import type { Scan } from './api';
import type { Language } from './i18n';
import { reportsCopy } from './monitoring/reports-copy';

/**
 * "Subscription monthly scan: up to N assistant requests, 1 search each" (D-C66). A subscription's
 * monthly scan asks fewer assistant requests than the one-time scan of the same plan, so every
 * place a report names its plan says so; the PDF and the monthly report say it in the same words.
 * Nothing is drawn for a one-time scan.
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
      {reportsCopy[props.language].requestLimit(limit)}
    </p>
  );
}
