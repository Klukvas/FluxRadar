// The Telegram side of an alert. Stub: the Telegram package replaces `createTelegramSender`.
// Until then no sender exists, which every caller reads as "not configured".

import type { PrismaClient } from '@prisma/client';

import type { ApiLogger } from '../../http/logger.ts';
import type { MonitoringEnv } from '../config.ts';

export interface TelegramSender {
  /** Enqueues (eventKey = 'telegram-alert:<healthRunId>') and attempts one send; 403 unlinks. */
  sendRunAlerts(
    accountId: string,
    healthRunId: string,
  ): Promise<'sent' | 'queued' | 'not-linked' | 'disabled'>;
  retryDue(limit: number): Promise<number>;
}

export interface TelegramSenderDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly logger: ApiLogger;
}

/** Null means Telegram is not configured: no alert is sent there and no sweep retries. */
export function createTelegramSender(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature pinned for the owning package to fill in
  _config: MonitoringEnv['telegram'],
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature pinned for the owning package to fill in
  _deps: TelegramSenderDeps,
): TelegramSender | null {
  return null;
}
