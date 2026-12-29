import { describe, expect, it, vi } from 'vitest';

import { validateRuntimeConfig } from './config.ts';

vi.mock('../monitoring/config.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../monitoring/config.ts')>()),
  monitoringConfigFileProblems: () => ['config/monitoring/ai-prices.json is unusable: ZodError'],
}));

const productionEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://user:pass@db:5432/fluxradar',
  INTEGRATION_ENCRYPTION_KEY: 'dedicated-key',
} satisfies NodeJS.ProcessEnv;

describe('production boot with unusable monitoring config files', () => {
  it('refuses to start when monitoring is enabled', () => {
    expect(() => validateRuntimeConfig({ ...productionEnv, MONITORING_ENABLED: 'true' })).toThrow(
      /ai-prices\.json is unusable/,
    );
  });

  it('does not look at them while monitoring is off', () => {
    expect(() => validateRuntimeConfig(productionEnv)).not.toThrow();
  });
});
