import { createContext, useContext, type RefObject } from 'react';
import { trackUpgradeClicked, type UpgradeSource } from './funnel-analytics';
import type { PaidPlan } from './plan-modules';

/** All upgrade buttons in a report lead to the same dialog or scan form. */
export const ReportUpgradeLock = createContext<RefObject<boolean> | null>(null);

export function useReportUpgrade(onUpgrade?: (plan: PaidPlan) => void) {
  const lock = useContext(ReportUpgradeLock);
  return (plan: PaidPlan, source: UpgradeSource) => {
    if (!onUpgrade || lock?.current) return;
    if (lock) lock.current = true;
    trackUpgradeClicked(plan, source);
    onUpgrade(plan);
  };
}
