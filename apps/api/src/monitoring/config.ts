// Configuration of the monitoring subscription: the tier and price tables (JSON
// files under apps/api/config/monitoring) and every MONITORING_* environment
// variable. This is the only module that reads either.
//
// Every variable is optional. With none of them set monitoring is off and the
// application behaves exactly as it did before this feature existed.
//
// The JSON files are data, not code: a change to a limit, a budget or a price is
// a data-only diff in a pull request. They are validated here with zod and pinned
// by config.test.ts, and they resolve relative to this module, so the same path
// works from `src/` (tests, dev) and from `dist/` (production image).

import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  MONITORING_GRANT_SCAN_PLANS,
  MONITORING_REPORT_KINDS,
  SUBSCRIPTION_TIERS,
  type SubscriptionTier,
} from '@fluxradar/contracts';

import { parseQaOriginMap } from './health/health-options.ts';

/** A per-row cost is an `Int` column: it can never exceed what PostgreSQL stores. */
export const MAX_ROW_MICRO_USD = 2_147_483_647;
/** Budget aggregates are `BigInt` columns; ten million dollars is far beyond any real cap. */
export const MAX_BUDGET_MICRO_USD = 10_000_000_000_000;
const MICRO_USD_PER_USD = 1_000_000;

const CONFIG_DIRECTORY = new URL('../../config/monitoring/', import.meta.url);

const rowMicroUsd = z.number().int().nonnegative().max(MAX_ROW_MICRO_USD);
const positiveInt = z.number().int().positive();
const countInt = z.number().int().nonnegative();
const fraction = z.number().min(0).max(1);

const tierSchema = z.strictObject({
  priceMonthlyCents: positiveInt,
  priceAnnualCents: positiveInt,
  siteLimit: positiveInt,
  questionLimit: positiveInt,
  weeklyQuestions: positiveInt,
  monthlyRotationQuestions: countInt,
  claudeQuestions: countInt,
  competitorLimit: positiveInt,
  scanPlan: z.enum(MONITORING_GRANT_SCAN_PLANS),
  report: z.enum(MONITORING_REPORT_KINDS),
  plannedWeeklyAnswers: countInt,
  weeklyRetryPoolAnswers: countInt,
  plannedMonthlyAnswers: countInt,
  monthlyRetryPoolAnswers: countInt,
  weeklyRunBoundMicroUsd: rowMicroUsd,
  monthlyRunBoundMicroUsd: rowMicroUsd,
  grantScanBudgetMicroUsd: rowMicroUsd,
  generationBudgetMicroUsd: rowMicroUsd,
});

const AI_PROVIDERS = ['openai', 'perplexity', 'google', 'anthropic'] as const;

const tiersFileSchema = z.strictObject({
  version: z.literal(1),
  currency: z.literal('USD'),
  /** Site activations allowed per billing period on top of the tier's site limit (swap limit). */
  siteActivationAllowance: countInt,
  pools: z.strictObject({ weeklyRetryFraction: fraction, monthlyRetryFraction: fraction }),
  grantScan: z.strictObject({ aiRequestLimit: positiveInt }),
  /** Tokens added to every model step of a reservation bound: provider tool/system tokens and the step-1 re-read. */
  reserveStepOverheadTokens: countInt,
  providerRequestsPerMinute: z.strictObject({
    openai: positiveInt,
    perplexity: positiveInt,
    google: positiveInt,
    anthropic: positiveInt,
  }),
  tiers: z.strictObject({
    Monitor: tierSchema,
    Pro: tierSchema,
    Agency: tierSchema,
  }),
  extraSite: z.strictObject({
    priceMonthlyCents: positiveInt,
    priceAnnualCents: positiveInt,
    grantScanBudgetMicroUsd: rowMicroUsd,
    generationBudgetMicroUsd: rowMicroUsd,
  }),
});

const modelPriceSchema = z.strictObject({
  provider: z.enum(AI_PROVIDERS),
  inputMicroUsdPerMillionTokens: z.number().int().nonnegative().max(MAX_ROW_MICRO_USD),
  outputMicroUsdPerMillionTokens: z.number().int().nonnegative().max(MAX_ROW_MICRO_USD),
  searchMicroUsdPerCall: rowMicroUsd,
  /** Gemini reports thinking tokens next to its output count, not inside it. */
  reasoningBilledSeparately: z.boolean(),
});

const pricesFileSchema = z.strictObject({
  version: z.literal(1),
  verifiedOn: z.iso.date(),
  unit: z.string(),
  models: z.record(z.string().min(1), modelPriceSchema),
});

export type MonitoringTierConfig = z.infer<typeof tierSchema>;
export type MonitoringTiersConfig = z.infer<typeof tiersFileSchema>;
export type MonitoringModelPrice = z.infer<typeof modelPriceSchema>;
export type MonitoringPricesConfig = z.infer<typeof pricesFileSchema>;

export function parseTiersConfig(raw: unknown): MonitoringTiersConfig {
  return tiersFileSchema.parse(raw);
}

export function parsePricesConfig(raw: unknown): MonitoringPricesConfig {
  return pricesFileSchema.parse(raw);
}

function readJsonFile(name: string, directory: URL): unknown {
  return JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
}

let cachedTiers: MonitoringTiersConfig | null = null;
let cachedPrices: MonitoringPricesConfig | null = null;

/** The tier table, read and validated once per process. A bad file fails loudly. */
export function monitoringTiers(directory: URL = CONFIG_DIRECTORY): MonitoringTiersConfig {
  if (directory !== CONFIG_DIRECTORY)
    return parseTiersConfig(readJsonFile('tiers.json', directory));
  cachedTiers ??= parseTiersConfig(readJsonFile('tiers.json', directory));
  return cachedTiers;
}

export function monitoringPrices(directory: URL = CONFIG_DIRECTORY): MonitoringPricesConfig {
  if (directory !== CONFIG_DIRECTORY) {
    return parsePricesConfig(readJsonFile('ai-prices.json', directory));
  }
  cachedPrices ??= parsePricesConfig(readJsonFile('ai-prices.json', directory));
  return cachedPrices;
}

export function tierConfig(tier: SubscriptionTier): MonitoringTierConfig {
  return monitoringTiers().tiers[tier];
}

export const MONITORING_CONFIG_DIRECTORY = CONFIG_DIRECTORY;

/**
 * Whether tiers.json and ai-prices.json can be read and pass their schemas.
 * Names the file and the failure, never a value: the answer is for a boot log.
 */
export function monitoringConfigFileProblems(directory: URL = CONFIG_DIRECTORY): string[] {
  const problems: string[] = [];
  const check = (name: string, load: () => unknown): void => {
    try {
      load();
    } catch (error) {
      problems.push(
        `${name} is unusable: ${error instanceof Error ? error.name : 'unknown failure'}`,
      );
    }
  };
  check('config/monitoring/tiers.json', () => monitoringTiers(directory));
  check('config/monitoring/ai-prices.json', () => monitoringPrices(directory));
  return problems;
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

export const MONITORING_PROVIDER_MODES = ['real', 'fake'] as const;
export type MonitoringProviderMode = (typeof MONITORING_PROVIDER_MODES)[number];

export type MonitoringProductKey =
  `${Uppercase<SubscriptionTier>}_${'MONTHLY' | 'YEARLY'}` | `EXTRA_SITE_${'MONTHLY' | 'YEARLY'}`;

const PRODUCT_KEYS: readonly MonitoringProductKey[] = [
  ...SUBSCRIPTION_TIERS.flatMap((tier) => [
    `${tier.toUpperCase()}_MONTHLY` as MonitoringProductKey,
    `${tier.toUpperCase()}_YEARLY` as MonitoringProductKey,
  ]),
  'EXTRA_SITE_MONTHLY',
  'EXTRA_SITE_YEARLY',
];

export const DEFAULT_MONITORING_MODELS = {
  openai: 'gpt-6-luna',
  perplexity: 'perplexity/sonar',
  google: 'gemini-3.8-flash',
  anthropic: 'claude-sonnet-5',
  extraction: 'gpt-6-luna',
  draft: 'gpt-6-luna',
} as const;

/** What `auth/routes.ts` links to when FRONTEND_ORIGIN is not set. */
export const DEFAULT_FRONTEND_ORIGIN = 'http://localhost:5174';

export interface MonitoringEnv {
  readonly enabled: boolean;
  readonly schedulerEnabled: boolean;
  readonly providers: MonitoringProviderMode;
  readonly tickMs: number;
  readonly workerConcurrency: number;
  readonly dailyCapMicroUsd: number;
  readonly snapshotDailyCapMicroUsd: number;
  readonly snapshotDailyLimit: number;
  readonly snapshotEnabled: boolean;
  readonly ownerAlertEmail: string | null;
  readonly graceDays: number;
  readonly downgradeLeadHours: number;
  readonly models: Readonly<Record<keyof typeof DEFAULT_MONITORING_MODELS, string>>;
  /** Null means the limit in tiers.json applies; read lazily so a bad file cannot break a disabled boot. */
  readonly scanAiRequestLimit: number | null;
  readonly creemProductIds: Readonly<Partial<Record<MonitoringProductKey, string>>>;
  readonly telegram: {
    readonly botToken: string;
    readonly botUsername: string;
    readonly webhookSecret: string;
    /**
     * Where Bot API requests go: Telegram itself, or (development only) a loopback fake server
     * (D-C62 (a)). A production process always has the default.
     */
    readonly apiBaseUrl: string;
    /** The base of the one app link a Telegram message carries: the same FRONTEND_ORIGIN. */
    readonly frontendOrigin: string;
  } | null;
  /** Dev only: maps monitored domains to a local fixture site. Never set in production. */
  readonly qaOriginMap: string | null;
  /** NODE_ENV as the process had it, so nothing downstream reads the process environment itself. */
  readonly nodeEnv: string | null;
  /**
   * Where the web app lives: the base of every link in a notification. It is the existing
   * FRONTEND_ORIGIN, with the same development fallback `auth/routes.ts` uses; no new variable.
   */
  readonly frontendOrigin: string;
}

export type MonitoringEnvResult =
  | { readonly state: 'ok'; readonly env: MonitoringEnv }
  | { readonly state: 'invalid'; readonly problems: readonly string[] };

type EnvSource = Readonly<Record<string, string | undefined>>;

interface Reader {
  readonly env: EnvSource;
  readonly problems: string[];
}

function text(reader: Reader, name: string): string | null {
  const value = reader.env[name]?.trim() ?? '';
  return value === '' ? null : value;
}

function flag(reader: Reader, name: string, fallback: boolean): boolean {
  const value = text(reader, name);
  if (value === null) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  reader.problems.push(`${name} must be true or false`);
  return fallback;
}

function integer(
  reader: Reader,
  name: string,
  fallback: number,
  bounds: { readonly min: number; readonly max: number },
): number {
  const value = text(reader, name);
  if (value === null) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < bounds.min || parsed > bounds.max) {
    reader.problems.push(`${name} must be an integer from ${bounds.min} to ${bounds.max}`);
    return fallback;
  }
  return parsed;
}

function usdAsMicro(reader: Reader, name: string, fallbackUsd: number): number {
  const value = text(reader, name);
  if (value === null) return fallbackUsd * MICRO_USD_PER_USD;
  const parsed = Number(value);
  if (
    !Number.isFinite(parsed) ||
    parsed <= 0 ||
    parsed > MAX_BUDGET_MICRO_USD / MICRO_USD_PER_USD
  ) {
    reader.problems.push(`${name} must be a positive number of US dollars`);
    return fallbackUsd * MICRO_USD_PER_USD;
  }
  return Math.round(parsed * MICRO_USD_PER_USD);
}

function providerMode(reader: Reader, isProduction: boolean): MonitoringProviderMode {
  const value = text(reader, 'MONITORING_PROVIDERS') ?? 'real';
  if (value !== 'real' && value !== 'fake') {
    reader.problems.push('MONITORING_PROVIDERS must be real or fake');
    return 'real';
  }
  // Whatever MONITORING_ENABLED says: a production process must never be one
  // flag away from storing invented answers.
  if (value === 'fake' && isProduction) {
    reader.problems.push(
      'MONITORING_PROVIDERS=fake is refused in production: monitoring would store invented answers',
    );
    return 'real';
  }
  return value;
}

function models(reader: Reader): MonitoringEnv['models'] {
  const names = {
    openai: 'MONITORING_OPENAI_MODEL',
    perplexity: 'MONITORING_PERPLEXITY_MODEL',
    google: 'MONITORING_GEMINI_MODEL',
    anthropic: 'MONITORING_ANTHROPIC_MODEL',
    extraction: 'MONITORING_EXTRACTION_MODEL',
    draft: 'MONITORING_DRAFT_MODEL',
  } as const;
  const entries = Object.entries(names).map(([key, variable]) => [
    key,
    text(reader, variable) ?? DEFAULT_MONITORING_MODELS[key as keyof typeof names],
  ]);
  return Object.fromEntries(entries) as MonitoringEnv['models'];
}

function productIds(reader: Reader): MonitoringEnv['creemProductIds'] {
  const entries = PRODUCT_KEYS.flatMap((key) => {
    const value = text(reader, `MONITORING_CREEM_PRODUCT_${key}`);
    return value === null ? [] : [[key, value] as const];
  });
  return Object.fromEntries(entries);
}

export const DEFAULT_TELEGRAM_API_BASE_URL = 'https://api.telegram.org';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Characters a BotFather token is made of; anything else could bend the request path. */
const BOT_TOKEN_CHARACTERS = /^[A-Za-z0-9:_-]{1,128}$/;
/**
 * What `setWebhook.secret_token` allows (1-256 of A-Z, a-z, 0-9, _ and -; FACTS F), and at least
 * 32 of them: the webhook is public, and a short secret can be guessed.
 */
export const WEBHOOK_SECRET_MIN_LENGTH = 32;
const WEBHOOK_SECRET_CHARACTERS = new RegExp(`^[A-Za-z0-9_-]{${WEBHOOK_SECRET_MIN_LENGTH},256}$`);
/** A bot username goes into the deep link; a leading "@" is a common paste and is dropped. */
const BOT_USERNAME_CHARACTERS = /^[A-Za-z0-9_]{1,64}$/;

/**
 * Whether a base URL may receive the bot token: Telegram itself, or plain http on this machine.
 * Exported so the client checks the same rule again at the point of use.
 */
export function isAllowedTelegramApiBaseUrl(value: string): boolean {
  if (value === DEFAULT_TELEGRAM_API_BASE_URL) return true;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'http:' &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === ''
  );
}

/**
 * The Bot API base URL. The variable exists for local QA against the fake server only, so a
 * production process refuses it outright: the real token must never leave for another host.
 */
function telegramApiBaseUrl(reader: Reader, isProduction: boolean): string {
  const value = text(reader, 'MONITORING_TELEGRAM_API_BASE_URL');
  if (value === null) return DEFAULT_TELEGRAM_API_BASE_URL;
  if (isProduction) {
    reader.problems.push(
      'MONITORING_TELEGRAM_API_BASE_URL is a development tool and is refused in production',
    );
    return DEFAULT_TELEGRAM_API_BASE_URL;
  }
  const normalized = value.replace(/\/+$/, '');
  if (!isAllowedTelegramApiBaseUrl(normalized)) {
    reader.problems.push(
      'MONITORING_TELEGRAM_API_BASE_URL must be a plain http loopback origin, such as http://127.0.0.1:4020',
    );
    return DEFAULT_TELEGRAM_API_BASE_URL;
  }
  return normalized;
}

function telegramShapeProblems(
  botToken: string,
  botUsername: string,
  webhookSecret: string,
): string[] {
  return [
    BOT_TOKEN_CHARACTERS.test(botToken)
      ? null
      : 'MONITORING_TELEGRAM_BOT_TOKEN has characters a bot token never has',
    BOT_USERNAME_CHARACTERS.test(botUsername)
      ? null
      : 'MONITORING_TELEGRAM_BOT_USERNAME must be the bot username (letters, digits and _)',
    WEBHOOK_SECRET_CHARACTERS.test(webhookSecret)
      ? null
      : `MONITORING_TELEGRAM_WEBHOOK_SECRET must be ${WEBHOOK_SECRET_MIN_LENGTH}-256 of A-Z, a-z, 0-9, _ and -`,
  ].filter((problem) => problem !== null);
}

/** The three Telegram variables travel together: a bot with no secret is half a bot. */
function telegram(
  reader: Reader,
  isProduction: boolean,
  frontendOrigin: string,
): MonitoringEnv['telegram'] {
  const apiBaseUrl = telegramApiBaseUrl(reader, isProduction);
  const botToken = text(reader, 'MONITORING_TELEGRAM_BOT_TOKEN');
  const botUsername = text(reader, 'MONITORING_TELEGRAM_BOT_USERNAME')?.replace(/^@/, '') ?? null;
  const webhookSecret = text(reader, 'MONITORING_TELEGRAM_WEBHOOK_SECRET');
  if (botToken === null && botUsername === null && webhookSecret === null) return null;
  if (botToken === null || botUsername === null || webhookSecret === null) {
    const missing = [
      botToken === null ? 'MONITORING_TELEGRAM_BOT_TOKEN' : null,
      botUsername === null ? 'MONITORING_TELEGRAM_BOT_USERNAME' : null,
      webhookSecret === null ? 'MONITORING_TELEGRAM_WEBHOOK_SECRET' : null,
    ].filter((name) => name !== null);
    reader.problems.push(
      `monitoring Telegram bot is partially configured: missing ${missing.join(', ')}`,
    );
    return null;
  }
  const shape = telegramShapeProblems(botToken, botUsername, webhookSecret);
  if (shape.length > 0) {
    reader.problems.push(...shape);
    return null;
  }
  return { botToken, botUsername, webhookSecret, apiBaseUrl, frontendOrigin };
}

/** The QA origin map, or null; a malformed one is a named problem, so it can never reach a crawl. */
function qaOriginMapValue(reader: Reader, isProduction: boolean): string | null {
  const value = text(reader, 'MONITORING_QA_ORIGIN_MAP');
  if (value === null) return null;
  if (isProduction) {
    reader.problems.push(
      'MONITORING_QA_ORIGIN_MAP is a development tool and is refused in production',
    );
    return null;
  }
  try {
    parseQaOriginMap(value);
  } catch {
    reader.problems.push(
      'MONITORING_QA_ORIGIN_MAP must be comma-separated <domain>=<loopback origin> entries',
    );
    return null;
  }
  return value;
}

/**
 * Reads and validates every MONITORING_* variable. Names only in problems, never
 * a value: some of these are secrets.
 */
export function readMonitoringEnv(env: EnvSource = process.env): MonitoringEnvResult {
  const reader: Reader = { env, problems: [] };
  const isProduction = env.NODE_ENV === 'production';
  const enabled = flag(reader, 'MONITORING_ENABLED', false);
  const frontendOrigin = text(reader, 'FRONTEND_ORIGIN') ?? DEFAULT_FRONTEND_ORIGIN;
  const result: MonitoringEnv = {
    enabled,
    schedulerEnabled: flag(reader, 'MONITORING_SCHEDULER_ENABLED', enabled),
    providers: providerMode(reader, isProduction),
    tickMs: integer(reader, 'MONITORING_TICK_MS', 900_000, { min: 1_000, max: 86_400_000 }),
    workerConcurrency: integer(reader, 'MONITORING_WORKER_CONCURRENCY', 2, { min: 1, max: 16 }),
    dailyCapMicroUsd: usdAsMicro(reader, 'MONITORING_DAILY_USD_CAP', 30),
    snapshotDailyCapMicroUsd: usdAsMicro(reader, 'MONITORING_SNAPSHOT_DAILY_USD_CAP', 5),
    snapshotDailyLimit: integer(reader, 'MONITORING_SNAPSHOT_DAILY_LIMIT', 20, {
      min: 1,
      max: 10_000,
    }),
    snapshotEnabled: flag(reader, 'MONITORING_SNAPSHOT_ENABLED', false),
    ownerAlertEmail: text(reader, 'MONITORING_OWNER_ALERT_EMAIL'),
    graceDays: integer(reader, 'MONITORING_GRACE_DAYS', 7, { min: 0, max: 60 }),
    downgradeLeadHours: integer(reader, 'MONITORING_DOWNGRADE_LEAD_HOURS', 72, {
      min: 1,
      max: 168,
    }),
    models: models(reader),
    scanAiRequestLimit:
      text(reader, 'MONITORING_SCAN_AI_REQUEST_LIMIT') === null
        ? null
        : integer(reader, 'MONITORING_SCAN_AI_REQUEST_LIMIT', 1, { min: 1, max: 1_000 }),
    creemProductIds: productIds(reader),
    telegram: telegram(reader, isProduction, frontendOrigin),
    qaOriginMap: qaOriginMapValue(reader, isProduction),
    nodeEnv: text(reader, 'NODE_ENV'),
    frontendOrigin,
  };
  return reader.problems.length > 0
    ? { state: 'invalid', problems: reader.problems }
    : { state: 'ok', env: result };
}
