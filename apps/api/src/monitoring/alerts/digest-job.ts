// Handler of `weekly-digest` jobs (one per account per ISO week). Stub: the
// alerts package replaces `handle` and sets `scheduled = true`.

import type { MonitoringJobHandler } from '../queue/handler-types.ts';

export const scheduled = false;

export const handle: MonitoringJobHandler = async () => ({
  outcome: 'skipped',
  reason: 'not-implemented',
});
