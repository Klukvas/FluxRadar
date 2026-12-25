// Tells the owner when money-bounding rules fire: a bound violation, the service
// daily cap, a budget that stopped a run.
//
// Delivery is best effort and never throws into the caller: an alert that cannot
// be sent is logged and the spend path carries on. Callers decide "once" (the
// ledger flips a column first); this module only delivers. Alerts carry ids and
// counts, never prompts, answers or credentials.

import type { Mailer } from '../../email/mailer.ts';
import { emailText } from '../../email/mailer.ts';
import { describeError, type ApiLogger } from '../../http/logger.ts';

export interface OwnerAlert {
  /** Stable machine name, e.g. `bound-violation`. */
  readonly key: string;
  readonly subject: string;
  /** Flat facts: ids, amounts, dates. */
  readonly detail: Readonly<Record<string, string | number | boolean | null>>;
}

export interface OwnerAlerter {
  alert(alert: OwnerAlert): Promise<void>;
}

export interface OwnerAlerterDeps {
  readonly logger: ApiLogger;
  readonly mailer: Mailer;
  /** MONITORING_OWNER_ALERT_EMAIL; null logs only. */
  readonly ownerEmail: string | null;
}

function lines(alert: OwnerAlert): string[] {
  return Object.entries(alert.detail).map(([name, value]) => `${name}: ${String(value)}`);
}

export function createOwnerAlerter(deps: OwnerAlerterDeps): OwnerAlerter {
  return {
    async alert(alert) {
      deps.logger.warn(`monitoring owner alert: ${alert.key}`, { ...alert.detail });
      if (deps.ownerEmail === null) return;
      const body = lines(alert);
      try {
        const result = await deps.mailer.send({
          to: deps.ownerEmail,
          subject: `[FluxRadar monitoring] ${alert.subject}`,
          text: [alert.subject, '', ...body].join('\n'),
          html: `<p>${emailText(alert.subject)}</p><ul>${body
            .map((line) => `<li>${emailText(line)}</li>`)
            .join('')}</ul>`,
        });
        if (result.status !== 'sent') {
          deps.logger.warn('monitoring owner alert not delivered', {
            key: alert.key,
            status: result.status,
          });
        }
      } catch (error) {
        deps.logger.error('monitoring owner alert failed', {
          key: alert.key,
          error: describeError(error),
        });
      }
    },
  };
}

/** For tests and a process with nothing to deliver to. */
export class RecordingOwnerAlerter implements OwnerAlerter {
  readonly alerts: OwnerAlert[] = [];

  async alert(alert: OwnerAlert): Promise<void> {
    this.alerts.push(alert);
  }
}
