import { describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  DEFAULT_FRONTEND_ORIGIN,
  DEFAULT_TELEGRAM_API_BASE_URL,
  MAX_BUDGET_MICRO_USD,
  MAX_ROW_MICRO_USD,
  MONITORING_CONFIG_DIRECTORY,
  monitoringConfigFileProblems,
  monitoringPrices,
  monitoringTiers,
  parsePricesConfig,
  parseTiersConfig,
  readMonitoringEnv,
  type MonitoringEnv,
} from './config.ts';
import { monitoringRuntimePlan } from './runtime-plan.ts';
import { createTelegramClient, type TelegramFetch } from './telegram/telegram-client.ts';

function okEnv(env: Record<string, string | undefined>): MonitoringEnv {
  const result = readMonitoringEnv(env);
  if (result.state !== 'ok') throw new Error(result.problems.join('; '));
  return result.env;
}

function problems(env: Record<string, string | undefined>): readonly string[] {
  const result = readMonitoringEnv(env);
  return result.state === 'invalid' ? result.problems : [];
}

const rawTiers = () =>
  JSON.parse(readFileSync(new URL('tiers.json', MONITORING_CONFIG_DIRECTORY), 'utf8'));

describe('tiers.json and ai-prices.json', () => {
  it('load from the config directory and pass their schemas', () => {
    expect(monitoringTiers().currency).toBe('USD');
    expect(Object.keys(monitoringPrices().models)).toContain('gpt-6-luna');
  });

  it('pin prices, limits and run bounds of the three tiers', () => {
    const { tiers, extraSite, siteActivationAllowance } = monitoringTiers();
    expect([
      tiers.Monitor.priceMonthlyCents,
      tiers.Pro.priceMonthlyCents,
      tiers.Agency.priceMonthlyCents,
    ]).toEqual([2900, 7900, 24900]);
    expect([
      tiers.Monitor.priceAnnualCents,
      tiers.Pro.priceAnnualCents,
      tiers.Agency.priceAnnualCents,
    ]).toEqual([29000, 79000, 249000]);
    expect([tiers.Monitor.siteLimit, tiers.Pro.siteLimit, tiers.Agency.siteLimit]).toEqual([
      1, 3, 10,
    ]);
    expect([
      tiers.Monitor.questionLimit,
      tiers.Pro.questionLimit,
      tiers.Agency.questionLimit,
    ]).toEqual([25, 100, 300]);
    expect([
      tiers.Monitor.weeklyRunBoundMicroUsd,
      tiers.Pro.weeklyRunBoundMicroUsd,
      tiers.Agency.weeklyRunBoundMicroUsd,
    ]).toEqual([1_080_000, 2_150_000, 4_290_000]);
    expect([
      tiers.Monitor.monthlyRunBoundMicroUsd,
      tiers.Pro.monthlyRunBoundMicroUsd,
      tiers.Agency.monthlyRunBoundMicroUsd,
    ]).toEqual([0, 3_720_000, 14_750_000]);
    expect([
      tiers.Monitor.grantScanBudgetMicroUsd,
      tiers.Pro.grantScanBudgetMicroUsd,
      tiers.Agency.grantScanBudgetMicroUsd,
      extraSite.grantScanBudgetMicroUsd,
    ]).toEqual([1_200_000, 1_300_000, 1_300_000, 1_300_000]);
    expect([
      tiers.Monitor.generationBudgetMicroUsd,
      tiers.Pro.generationBudgetMicroUsd,
      tiers.Agency.generationBudgetMicroUsd,
      extraSite.generationBudgetMicroUsd,
    ]).toEqual([70_000, 70_000, 70_000, 70_000]);
    expect([tiers.Monitor.scanPlan, tiers.Pro.scanPlan, tiers.Agency.scanPlan]).toEqual([
      'Basic',
      'Complete',
      'Complete',
    ]);
    expect([tiers.Monitor.report, tiers.Pro.report, tiers.Agency.report]).toEqual([
      'none',
      'pdf',
      'branded-pdf',
    ]);
    expect([extraSite.priceMonthlyCents, extraSite.priceAnnualCents]).toEqual([1500, 15000]);
    expect(siteActivationAllowance).toBe(1);
  });

  it('keeps the retry pools at 20% of weekly and 10% of monthly questions, per engine', () => {
    const { pools, tiers } = monitoringTiers();
    expect(pools).toEqual({ weeklyRetryFraction: 0.2, monthlyRetryFraction: 0.1 });
    expect([
      tiers.Monitor.weeklyRetryPoolAnswers,
      tiers.Pro.weeklyRetryPoolAnswers,
      tiers.Agency.weeklyRetryPoolAnswers,
    ]).toEqual([15, 30, 60]);
    expect([tiers.Pro.monthlyRetryPoolAnswers, tiers.Agency.monthlyRetryPoolAnswers]).toEqual([
      18, 70,
    ]);
  });

  // The 30% rule (D-C18): a tier's worst single billing month of API spend stays
  // within 30% of what the customer pays per month on the annual plan.
  // Worst month = 5 weekly runs + one service month of monthly runs, grant scans
  // and generation for every site the tier allows.
  it.each(['Monitor', 'Pro', 'Agency'] as const)(
    '%s: the worst billing month is at most 30% of annual / 12',
    (tierName) => {
      const { tiers } = monitoringTiers();
      const tier = tiers[tierName];
      const worstMonth =
        5 * tier.weeklyRunBoundMicroUsd +
        tier.monthlyRunBoundMicroUsd +
        tier.siteLimit * (tier.grantScanBudgetMicroUsd + tier.generationBudgetMicroUsd);
      const annualPerMonthMicroUsd = (tier.priceAnnualCents / 12) * 10_000;
      expect(worstMonth).toBeLessThanOrEqual(0.3 * annualPerMonthMicroUsd);
    },
  );

  it('keeps an extra Agency site at 30% of its annual price / 12 or less', () => {
    const { extraSite } = monitoringTiers();
    const worstMonth = extraSite.grantScanBudgetMicroUsd + extraSite.generationBudgetMicroUsd;
    expect(worstMonth).toBeLessThanOrEqual(0.3 * (extraSite.priceAnnualCents / 12) * 10_000);
  });

  it('pins the worst billing months of COSTS.md section 6', () => {
    const { tiers } = monitoringTiers();
    const worst = (name: 'Monitor' | 'Pro' | 'Agency') => {
      const tier = tiers[name];
      return (
        5 * tier.weeklyRunBoundMicroUsd +
        tier.monthlyRunBoundMicroUsd +
        tier.siteLimit * (tier.grantScanBudgetMicroUsd + tier.generationBudgetMicroUsd)
      );
    };
    expect([worst('Monitor'), worst('Pro'), worst('Agency')]).toEqual([
      6_670_000, 18_580_000, 49_900_000,
    ]);
  });

  it('adds 1,000 tokens per model step to reservation bounds', () => {
    expect(monitoringTiers().reserveStepOverheadTokens).toBe(1000);
  });

  it('rejects a per-row cost above what an Int column stores', () => {
    const raw = rawTiers();
    raw.tiers.Pro.weeklyRunBoundMicroUsd = MAX_ROW_MICRO_USD + 1;
    expect(() => parseTiersConfig(raw)).toThrow();
  });

  it('accepts budgets only up to the BigInt ceiling and rejects negatives and fractions', () => {
    const raw = rawTiers();
    raw.tiers.Pro.grantScanBudgetMicroUsd = -1;
    expect(() => parseTiersConfig(raw)).toThrow();
    const fractional = rawTiers();
    fractional.tiers.Pro.generationBudgetMicroUsd = 0.5;
    expect(() => parseTiersConfig(fractional)).toThrow();
    expect(MAX_BUDGET_MICRO_USD).toBeGreaterThan(MAX_ROW_MICRO_USD);
  });

  it('rejects an unknown key, a missing tier and a bad verification date', () => {
    const extra = rawTiers();
    extra.tiers.Pro.surprise = 1;
    expect(() => parseTiersConfig(extra)).toThrow();
    const missing = rawTiers();
    delete missing.tiers.Agency;
    expect(() => parseTiersConfig(missing)).toThrow();
    const prices = JSON.parse(
      readFileSync(new URL('ai-prices.json', MONITORING_CONFIG_DIRECTORY), 'utf8'),
    );
    prices.verifiedOn = 'yesterday';
    expect(() => parsePricesConfig(prices)).toThrow();
  });

  it('keeps pool fractions inside 0..1', () => {
    const raw = rawTiers();
    raw.pools.weeklyRetryFraction = 1.5;
    expect(() => parseTiersConfig(raw)).toThrow();
  });
});

describe('monitoringConfigFileProblems', () => {
  function copyOfConfig(): { directory: URL; cleanup: () => void } {
    const path = mkdtempSync(join(tmpdir(), 'monitoring-config-'));
    cpSync(new URL('.', MONITORING_CONFIG_DIRECTORY), path, { recursive: true });
    return {
      directory: pathToFileURL(`${path}/`),
      cleanup: () => rmSync(path, { recursive: true, force: true }),
    };
  }

  it('finds nothing wrong with the shipped files', () => {
    expect(monitoringConfigFileProblems()).toEqual([]);
  });

  it('names the broken file, and never a value from it', () => {
    const copy = copyOfConfig();
    try {
      writeFileSync(new URL('tiers.json', copy.directory), '{ "secret-ish": ');
      writeFileSync(new URL('ai-prices.json', copy.directory), '{"models": "wrong shape"}');
      const problems = monitoringConfigFileProblems(copy.directory);
      expect(problems).toHaveLength(2);
      expect(problems[0]).toContain('tiers.json');
      expect(problems[1]).toContain('ai-prices.json');
      expect(problems.join(' ')).not.toContain('secret-ish');
    } finally {
      copy.cleanup();
    }
  });

  it('reports a missing file the same way', () => {
    const copy = copyOfConfig();
    try {
      rmSync(new URL('ai-prices.json', copy.directory));
      expect(monitoringConfigFileProblems(copy.directory)).toEqual([
        expect.stringContaining('ai-prices.json'),
      ]);
    } finally {
      copy.cleanup();
    }
  });
});

describe('MONITORING_* environment', () => {
  it('defaults to everything off with no variable set', () => {
    const env = okEnv({});
    expect(env).toMatchObject({
      enabled: false,
      schedulerEnabled: false,
      providers: 'real',
      tickMs: 900_000,
      workerConcurrency: 2,
      dailyCapMicroUsd: 30_000_000,
      snapshotDailyCapMicroUsd: 5_000_000,
      snapshotDailyLimit: 20,
      snapshotEnabled: false,
      graceDays: 7,
      downgradeLeadHours: 72,
      ownerAlertEmail: null,
      telegram: null,
      qaOriginMap: null,
      nodeEnv: null,
      scanAiRequestLimit: null,
      frontendOrigin: 'http://localhost:5174',
    });
    expect(env.models).toEqual({
      openai: 'gpt-6-luna',
      perplexity: 'perplexity/sonar',
      google: 'gemini-3.8-flash',
      anthropic: 'claude-sonnet-5',
      extraction: 'gpt-6-luna',
      draft: 'gpt-6-luna',
    });
  });

  it('reads the frontend origin from FRONTEND_ORIGIN, trimmed, and falls back as auth does', () => {
    expect(okEnv({ FRONTEND_ORIGIN: '  https://fluxradar.net ' }).frontendOrigin).toBe(
      'https://fluxradar.net',
    );
    expect(okEnv({ FRONTEND_ORIGIN: '   ' }).frontendOrigin).toBe('http://localhost:5174');
    expect(okEnv({ NODE_ENV: 'production' }).frontendOrigin).toBe('http://localhost:5174');
  });

  it('turns the scheduler on with the feature unless told otherwise', () => {
    expect(okEnv({ MONITORING_ENABLED: 'true' }).schedulerEnabled).toBe(true);
    expect(
      okEnv({ MONITORING_ENABLED: 'true', MONITORING_SCHEDULER_ENABLED: 'false' }).schedulerEnabled,
    ).toBe(false);
  });

  it('refuses fake providers in production when monitoring is enabled', () => {
    expect(
      problems({
        NODE_ENV: 'production',
        MONITORING_ENABLED: 'true',
        MONITORING_PROVIDERS: 'fake',
      }),
    ).toEqual([expect.stringContaining('MONITORING_PROVIDERS=fake is refused in production')]);
    expect(
      okEnv({ NODE_ENV: 'development', MONITORING_ENABLED: 'true', MONITORING_PROVIDERS: 'fake' })
        .providers,
    ).toBe('fake');
  });

  it('refuses fake providers in production even while monitoring is switched off', () => {
    expect(problems({ NODE_ENV: 'production', MONITORING_PROVIDERS: 'fake' })).toEqual([
      expect.stringContaining('MONITORING_PROVIDERS=fake is refused in production'),
    ]);
    expect(
      problems({
        NODE_ENV: 'production',
        MONITORING_ENABLED: 'false',
        MONITORING_PROVIDERS: 'fake',
      }),
    ).toHaveLength(1);
  });

  it('refuses the QA origin map in production and ignores it nowhere else', () => {
    expect(
      problems({ NODE_ENV: 'production', MONITORING_QA_ORIGIN_MAP: 'a.test=http://x' }),
    ).toHaveLength(1);
    expect(okEnv({ MONITORING_QA_ORIGIN_MAP: 'a.test=http://127.0.0.1:4545' }).qaOriginMap).toBe(
      'a.test=http://127.0.0.1:4545',
    );
  });

  it('refuses a malformed QA origin map as a named problem, never printing its value', () => {
    const secretLooking = 'a.test=http://evil-host-secret.example';
    const found = problems({ MONITORING_QA_ORIGIN_MAP: secretLooking });
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('MONITORING_QA_ORIGIN_MAP');
    expect(found.join(' ')).not.toContain('evil-host-secret');
    expect(problems({ MONITORING_QA_ORIGIN_MAP: 'no-separator' })).toHaveLength(1);
    // A malformed map leaves monitoring off rather than failing a crawl later.
    expect(
      monitoringRuntimePlan({ MONITORING_ENABLED: 'true', MONITORING_QA_ORIGIN_MAP: 'x' }),
    ).toMatchObject({ enabled: false, env: null });
  });

  it('hands the process NODE_ENV on, so nothing downstream reads process.env', () => {
    expect(okEnv({ NODE_ENV: 'test' }).nodeEnv).toBe('test');
    expect(okEnv({ NODE_ENV: '  ' }).nodeEnv).toBeNull();
  });

  it('reports malformed values by variable name, never by value', () => {
    const found = problems({
      MONITORING_ENABLED: 'yes',
      MONITORING_TICK_MS: '5',
      MONITORING_DAILY_USD_CAP: '-3',
      MONITORING_PROVIDERS: 'secret-looking-value',
    });
    expect(found.join(' ')).toContain('MONITORING_ENABLED');
    expect(found.join(' ')).toContain('MONITORING_TICK_MS');
    expect(found.join(' ')).toContain('MONITORING_DAILY_USD_CAP');
    expect(found.join(' ')).not.toContain('secret-looking-value');
  });

  it('converts dollar caps to micro-USD', () => {
    expect(okEnv({ MONITORING_DAILY_USD_CAP: '12.5' }).dailyCapMicroUsd).toBe(12_500_000);
  });

  it('requires the three Telegram variables together and never echoes them', () => {
    const partial = problems({ MONITORING_TELEGRAM_BOT_TOKEN: 'tok-123' });
    expect(partial).toHaveLength(1);
    expect(partial[0]).toContain('MONITORING_TELEGRAM_BOT_USERNAME');
    expect(partial[0]).not.toContain('tok-123');
    expect(
      okEnv({
        MONITORING_TELEGRAM_BOT_TOKEN: 'a',
        MONITORING_TELEGRAM_BOT_USERNAME: 'b',
        MONITORING_TELEGRAM_WEBHOOK_SECRET: 'c'.repeat(32),
      }).telegram,
    ).toEqual({
      botToken: 'a',
      botUsername: 'b',
      webhookSecret: 'c'.repeat(32),
      apiBaseUrl: DEFAULT_TELEGRAM_API_BASE_URL,
      frontendOrigin: DEFAULT_FRONTEND_ORIGIN,
    });
  });

  it('collects configured Creem product ids by key', () => {
    expect(
      okEnv({
        MONITORING_CREEM_PRODUCT_PRO_MONTHLY: 'prod_p',
        MONITORING_CREEM_PRODUCT_EXTRA_SITE_YEARLY: 'prod_e',
      }).creemProductIds,
    ).toEqual({ PRO_MONTHLY: 'prod_p', EXTRA_SITE_YEARLY: 'prod_e' });
  });
});

describe('MONITORING_TELEGRAM_API_BASE_URL (D-C62 (a))', () => {
  const TOKEN = '123456:REAL-token_value';
  const bot = {
    MONITORING_TELEGRAM_BOT_TOKEN: TOKEN,
    MONITORING_TELEGRAM_BOT_USERNAME: 'fluxradar_test_bot',
    MONITORING_TELEGRAM_WEBHOOK_SECRET: 'secret_value-0123456789_abcdefghij',
  } as const;

  it('defaults to Telegram itself', () => {
    expect(okEnv(bot).telegram?.apiBaseUrl).toBe('https://api.telegram.org');
  });

  it('takes a plain http loopback origin outside production, without a trailing slash', () => {
    for (const value of ['http://127.0.0.1:4020', 'http://localhost:4020/', 'http://[::1]:4020']) {
      expect(
        okEnv({ ...bot, MONITORING_TELEGRAM_API_BASE_URL: value, NODE_ENV: 'development' }).telegram
          ?.apiBaseUrl,
      ).toBe(value.replace(/\/$/, ''));
    }
  });

  it('refuses anything but plain http on loopback', () => {
    for (const value of [
      'https://127.0.0.1:4020',
      'http://example.com',
      'http://10.0.0.1:4020',
      'http://127.0.0.1.example.com',
      'http://user:pass@127.0.0.1:4020',
      'http://127.0.0.1:4020/bot',
      'http://127.0.0.1:4020?x=1',
      'not a url',
    ]) {
      const found = problems({ ...bot, MONITORING_TELEGRAM_API_BASE_URL: value });
      expect(found, value).toHaveLength(1);
      expect(found[0]).toContain('MONITORING_TELEGRAM_API_BASE_URL');
      expect(found.join(' ')).not.toContain(TOKEN);
    }
  });

  it('is refused under NODE_ENV=production, even pointing at loopback', () => {
    const found = problems({
      ...bot,
      NODE_ENV: 'production',
      MONITORING_TELEGRAM_API_BASE_URL: 'http://127.0.0.1:4020',
    });
    expect(found).toEqual([
      'MONITORING_TELEGRAM_API_BASE_URL is a development tool and is refused in production',
    ]);
    expect(
      monitoringRuntimePlan({
        ...bot,
        NODE_ENV: 'production',
        MONITORING_ENABLED: 'true',
        MONITORING_TELEGRAM_API_BASE_URL: 'http://127.0.0.1:4020',
      }).env,
    ).toBeNull();
  });

  it('in production sends the real token to Telegram only', async () => {
    const telegram = okEnv({ ...bot, NODE_ENV: 'production' }).telegram;
    if (telegram === null) throw new Error('telegram should be configured');
    const urls: string[] = [];
    const spy: TelegramFetch = async (url) => {
      urls.push(url);
      return { status: 200, json: async () => ({ ok: true, result: {} }) };
    };
    await createTelegramClient({
      botToken: telegram.botToken,
      apiBaseUrl: telegram.apiBaseUrl,
      fetch: spy,
    }).sendMessage('1', 'x');
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0] ?? '').origin).toBe('https://api.telegram.org');
    expect(() =>
      createTelegramClient({ botToken: TOKEN, apiBaseUrl: 'https://evil.example', fetch: spy }),
    ).toThrow();
    expect(urls).toHaveLength(1);
  });

  it('needs a webhook secret of at least 32 characters, up to 256, and never echoes it', () => {
    const minimumSecret = 'short_but-valid_secret_32_chars_';
    expect(minimumSecret).toHaveLength(32);
    const secretOf = (secret: string) => ({ ...bot, MONITORING_TELEGRAM_WEBHOOK_SECRET: secret });
    expect(okEnv(secretOf(minimumSecret)).telegram?.webhookSecret).toBe(minimumSecret);
    expect(okEnv(secretOf('s'.repeat(256))).telegram?.webhookSecret).toHaveLength(256);
    for (const refused of [minimumSecret.slice(1), 'a'.repeat(31), 'a'.repeat(257)]) {
      const found = problems(secretOf(refused));
      expect(found, String(refused.length)).toHaveLength(1);
      expect(found[0]).toContain('MONITORING_TELEGRAM_WEBHOOK_SECRET');
      expect(found.join(' ')).not.toContain(refused);
    }
  });

  it('checks the shape of the bot variables by name, never by value', () => {
    const found = problems({
      MONITORING_TELEGRAM_BOT_TOKEN: '123/../evil?x',
      MONITORING_TELEGRAM_BOT_USERNAME: 'bad name',
      MONITORING_TELEGRAM_WEBHOOK_SECRET: 'has space',
    });
    expect(found).toHaveLength(3);
    expect(found.join(' ')).not.toMatch(/evil|bad name|has space/);
    expect(
      okEnv({ ...bot, MONITORING_TELEGRAM_BOT_USERNAME: '@fluxradar_test_bot' }).telegram,
    ).toMatchObject({ botUsername: 'fluxradar_test_bot' });
  });
});
