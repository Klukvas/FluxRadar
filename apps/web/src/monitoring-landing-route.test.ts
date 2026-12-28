import { afterEach, describe, expect, it } from 'vitest';

import { MONITORING_LANDING_PATH, pathForScreen, readInitialRoute } from './app-routes';
import { monitoringViewFor } from './monitoring/MonitoringRoutes';

function screenAt(path: string) {
  window.history.replaceState(null, '', path);
  return readInitialRoute().screen;
}

afterEach(() => window.history.replaceState(null, '', '/'));

describe('monitoring addresses', () => {
  it('reads the landing as its own public screen', () => {
    expect(screenAt('/monitoring/ai-visibility')).toBe('monitoring-landing');
    expect(screenAt('/monitoring/ai-visibility/?lang=uk#method')).toBe('monitoring-landing');
    expect(pathForScreen('monitoring-landing', null)).toBe(MONITORING_LANDING_PATH);
  });

  it('reads the snapshot inside the monitoring workspace', () => {
    expect(screenAt('/monitoring/snapshot')).toBe('monitoring');
    expect(monitoringViewFor('/monitoring/snapshot')).toEqual({ kind: 'snapshot' });
  });

  it.each(['/monitoring', '/monitoring/subscription', '/monitoring/sites/abc'])(
    'leaves %s in the monitoring workspace',
    (path) => {
      expect(screenAt(path)).toBe('monitoring');
    },
  );
});
