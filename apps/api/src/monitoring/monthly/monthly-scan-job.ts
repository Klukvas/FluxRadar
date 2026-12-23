// Handler of `monthly-scan` jobs (the full scan a subscription includes each
// service month, tied to a MonthlyScanGrant). Stub: the grant-scan package
// replaces `handle` and sets `scheduled = true`.

import type { MonitoringJobHandler } from '../queue/handler-types.ts';

export const scheduled = false;

export const handle: MonitoringJobHandler = async () => ({
  outcome: 'skipped',
  reason: 'not-implemented',
});
