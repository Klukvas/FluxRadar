// The day counts that retention and the action history both depend on, in one module with no
// imports, so reading them never loads the retention sweep (Prisma, contracts) with them.

/**
 * How long the evidence a monthly report is built from is kept (answer text, grant scans, health
 * runs). Retention applies it to all three, so one number names the shortest of them.
 */
export const EVIDENCE_KEPT_DAYS = 365;

/**
 * Days after a month ends during which a late-recorded check can still change its report; after
 * that the month is final (D-C70).
 */
export const MONTH_FINAL_AFTER_DAYS = 7;
