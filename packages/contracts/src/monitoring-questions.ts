// Tracked questions. Filled in by the question-set package; 2a owns only the
// vocabulary the schema already stores.

export const MONITORED_QUESTION_STATUSES = ['active', 'disabled', 'paused'] as const;
export type MonitoredQuestionStatus = (typeof MONITORED_QUESTION_STATUSES)[number];

export const MONITORED_QUESTION_SOURCES = ['generated', 'template', 'custom'] as const;
export type MonitoredQuestionSource = (typeof MONITORED_QUESTION_SOURCES)[number];
