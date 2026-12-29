import { describe, expect, it } from 'vitest';

import { isAlertsList, openAlertsOf, type AlertView } from './alerts-api';

const OPEN_ALERT = {
  id: 'alert_1',
  siteId: 'site_1',
  domain: 'example.com',
  kind: 'site-unavailable',
  severity: 'critical',
  metric: [],
  returned: false,
  openedAt: '2027-03-01T10:00:00.000Z',
  resolvedAt: null,
};

describe('the alerts list answer', () => {
  it('accepts an alert from before `retired` existed, and reads it as not retired', () => {
    const answer = { items: [OPEN_ALERT], displayTimeZone: 'UTC' };
    expect(isAlertsList(answer)).toBe(true);
    const [first] = openAlertsOf(answer.items as unknown as readonly AlertView[]);
    expect(first?.retired).toBeUndefined();
    expect(first?.retired ?? false).toBe(false);
  });

  it('accepts a boolean `retired` and refuses anything else', () => {
    expect(
      isAlertsList({ items: [{ ...OPEN_ALERT, retired: true }], displayTimeZone: 'UTC' }),
    ).toBe(true);
    expect(
      isAlertsList({ items: [{ ...OPEN_ALERT, retired: 'yes' }], displayTimeZone: 'UTC' }),
    ).toBe(false);
  });
});
