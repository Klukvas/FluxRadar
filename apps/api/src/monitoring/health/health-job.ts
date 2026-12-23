// Handler of `health-check` jobs (weekly crawl of the monitored site). Stub: the
// health package replaces `handle` and sets `scheduled = true`.

import type { MonitoringJobHandler } from '../queue/handler-types.ts';

export const scheduled = false;

export const handle: MonitoringJobHandler = async () => ({
  outcome: 'skipped',
  reason: 'not-implemented',
});
