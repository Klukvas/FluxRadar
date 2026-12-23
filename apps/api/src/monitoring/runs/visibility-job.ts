// Handler of `visibility-run` jobs. Stub: the runs package replaces `handle`
// and sets `scheduled = true`, which is what makes the scheduler start creating
// weekly and monthly runs. Until then no run row is created and nothing is asked.

import type { MonitoringJobHandler } from '../queue/handler-types.ts';

export const scheduled = false;

export const handle: MonitoringJobHandler = async () => ({
  outcome: 'skipped',
  reason: 'not-implemented',
});
