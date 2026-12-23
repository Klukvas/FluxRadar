// Runs, answers and results. Filled in by the runs package; 2a owns only the
// vocabulary the schema and the queue already store.

export const MONITORING_ENGINES = ['chatgpt', 'perplexity', 'gemini', 'claude'] as const;
export type MonitoringEngine = (typeof MONITORING_ENGINES)[number];

export const VISIBILITY_RUN_CADENCES = ['weekly', 'monthly'] as const;
export type VisibilityRunCadence = (typeof VISIBILITY_RUN_CADENCES)[number];

export const VISIBILITY_RUN_STATUSES = [
  'pending',
  'running',
  'completed',
  'partial',
  'budget-stopped',
  'deferred',
  'failed',
  'skipped',
] as const;
export type VisibilityRunStatus = (typeof VISIBILITY_RUN_STATUSES)[number];

export const VISIBILITY_ANSWER_STATUSES = ['ok', 'failed', 'refused', 'budget-skipped'] as const;
export type VisibilityAnswerStatus = (typeof VISIBILITY_ANSWER_STATUSES)[number];

export const VISIBILITY_CONFIRMATIONS = [
  'single',
  'confirmed',
  'reverted',
  'unconfirmed',
  'no-answer',
] as const;
export type VisibilityConfirmation = (typeof VISIBILITY_CONFIRMATIONS)[number];

export const MONITORING_JOB_KINDS = ['visibility', 'health', 'digest', 'monthly-scan'] as const;
export type MonitoringJobKind = (typeof MONITORING_JOB_KINDS)[number];

export const MONITORING_JOB_STATUSES = ['pending', 'claimed', 'done', 'failed', 'skipped'] as const;
export type MonitoringJobStatus = (typeof MONITORING_JOB_STATUSES)[number];

/** The sub-budgets of one billing period (D-C4). */
export const MONITORING_BUDGET_KINDS = [
  'weekly-runs',
  'monthly-runs',
  'grant-scans',
  'generation',
] as const;
export type MonitoringBudgetKind = (typeof MONITORING_BUDGET_KINDS)[number];

export const MONITORING_GRANT_STATUSES = ['granted', 'scan-created', 'completed', 'void'] as const;
export type MonitoringGrantStatus = (typeof MONITORING_GRANT_STATUSES)[number];
