// The job kinds the contract names are the kinds the queue stores: a kind added
// on one side only would be accepted by the schema of a job nobody can run, or
// run by a queue the contract does not describe.

import { MONITORING_JOB_KINDS as CONTRACT_KINDS } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { MONITORING_JOB_KINDS as QUEUE_KINDS, isMonitoringJobKind } from './job-store.ts';

describe('monitoring job kinds', () => {
  it('are the same list in the contract and in the queue', () => {
    expect([...CONTRACT_KINDS]).toEqual([...QUEUE_KINDS]);
  });

  it('are all accepted by the queue guard', () => {
    for (const kind of CONTRACT_KINDS) expect(isMonitoringJobKind(kind)).toBe(true);
  });
});
