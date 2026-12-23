// The wiring of the subscription lifecycle: configuration, the Creem client with
// its injected fetch, the owner alert and the logger. Built once per process by
// the composition root (routes, sweeps, the webhook handler, the deletion guard);
// every module below it takes the pieces it needs as plain arguments.

import type { PrismaClient } from '@prisma/client';

import type { FetchLike } from '../billing/fetch-like.ts';
import { createMailer, type Mailer } from '../email/mailer.ts';
import { stdoutLogger, type ApiLogger } from '../http/logger.ts';
import {
  readCreemSubscriptionConfig,
  type CreemSubscriptionConfig,
} from './creem-subscription-config.ts';
import {
  createCreemSubscriptionClient,
  type CreemSubscriptionClient,
} from './creem-subscription-client.ts';
import { createOwnerAlert, type OwnerAlert } from './owner-alert.ts';

export interface SubscriptionRuntime {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly config: CreemSubscriptionConfig;
  readonly client: CreemSubscriptionClient;
  readonly ownerAlert: OwnerAlert;
  readonly mailer: Mailer;
  readonly logger: ApiLogger;
}

/**
 * The one place the global `fetch` is named: the client itself requires an
 * injected one. A bodiless request is sent without a body, which `fetch` insists on.
 */
export const globalCreemFetch: FetchLike = (input, init) =>
  fetch(input, { ...init, body: init.body === '' ? undefined : init.body });

export interface RuntimeOptions {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: FetchLike;
  readonly mailer?: Mailer;
  readonly ownerAlert?: OwnerAlert;
  readonly logger?: ApiLogger;
}

/** Null when Creem is not configured: nothing subscription-related can run then. */
export function createSubscriptionRuntime(options: RuntimeOptions): SubscriptionRuntime | null {
  const env = options.env ?? process.env;
  const result = readCreemSubscriptionConfig(env);
  if (result.state !== 'configured') return null;
  const logger = options.logger ?? stdoutLogger;
  const mailer = options.mailer ?? createMailer(env as NodeJS.ProcessEnv);
  const config = result.config;
  return {
    prisma: options.prisma,
    now: options.now,
    config,
    client: createCreemSubscriptionClient({
      apiBaseUrl: config.creem.apiBaseUrl,
      apiKey: config.creem.apiKey,
      fetchImpl: options.fetchImpl ?? globalCreemFetch,
    }),
    ownerAlert:
      options.ownerAlert ?? createOwnerAlert({ logger, mailer, to: config.ownerAlertEmail }),
    mailer,
    logger,
  };
}
