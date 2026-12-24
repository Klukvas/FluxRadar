// Delivery of alerts: the email outbox, the Telegram enqueue and their retry sweeps.
// Stub: the notifications package replaces both functions. Until then nothing is sent.

import type { PrismaClient } from '@prisma/client';

import type { Mailer } from '../../email/mailer.ts';
import type { ApiLogger } from '../../http/logger.ts';
import type { TelegramSender } from '../telegram/sender.ts';

export interface AlertNotifier {
  /** Tells the channels about the alerts a health run opened. Never throws. */
  notifyNewAlerts(healthRunId: string): Promise<void>;
}

export interface NotificationDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly mailer: Mailer;
  readonly logger: ApiLogger;
  readonly frontendOrigin: string;
  /** The process's one sender; null when Telegram is not configured. */
  readonly telegram: TelegramSender | null;
}

/** What a sweep delivered, per channel. */
export interface NotificationSweepResult {
  readonly email: number;
  readonly telegram: number;
}

export const NO_OP_ALERT_NOTIFIER: AlertNotifier = {
  notifyNewAlerts: () => Promise.resolve(),
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature pinned for the owning package to fill in
export function createAlertNotifier(_deps: NotificationDeps): AlertNotifier {
  return NO_OP_ALERT_NOTIFIER;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature pinned for the owning package to fill in
export function runNotificationSweeps(_deps: NotificationDeps): Promise<NotificationSweepResult> {
  return Promise.resolve({ email: 0, telegram: 0 });
}
