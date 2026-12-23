// Monthly reports and grant scans. Filled in by the grant-scan package.

export const MONITORING_REPORT_ACCESS_DENIALS = [
  'void',
  'inactive',
  'wrong-period',
  'budget-spent',
] as const;
export type MonitoringGrantDenial = (typeof MONITORING_REPORT_ACCESS_DENIALS)[number];
