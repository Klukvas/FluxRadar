// Tells the owner about a billing event that needs a person: an annual refund to
// issue by hand, a duplicate subscription that was cancelled, an orphan add-on.
//
// The alert carries ids and a sentence, never a customer's name or address.
// It is always logged; the email is sent only when MONITORING_OWNER_ALERT_EMAIL
// is set, and a failed send is logged rather than swallowed.

import { emailText, type Mailer } from '../email/mailer.ts';
import { describeError, type ApiLogger } from '../http/logger.ts';

export interface OwnerAlertMessage {
  readonly subject: string;
  readonly detail: string;
}

export interface OwnerAlert {
  notify(message: OwnerAlertMessage): Promise<void>;
}

export function createOwnerAlert(deps: {
  readonly logger: ApiLogger;
  readonly mailer: Mailer;
  readonly to: string | null;
}): OwnerAlert {
  return {
    async notify(message) {
      deps.logger.warn('subscription owner alert', {
        subject: message.subject,
        detail: message.detail,
      });
      if (deps.to === null) return;
      try {
        const result = await deps.mailer.send({
          to: deps.to,
          subject: `[FluxRadar billing] ${message.subject}`,
          html: `<p>${emailText(message.subject)}</p><p>${emailText(message.detail)}</p>`,
          text: `${message.subject}\n\n${message.detail}`,
        });
        if (result.status !== 'sent') {
          deps.logger.warn('subscription owner alert email not sent', { status: result.status });
        }
      } catch (error) {
        deps.logger.warn('subscription owner alert email failed', { error: describeError(error) });
      }
    },
  };
}

/** A recorder for tests. */
export function recordingOwnerAlert(): OwnerAlert & { readonly messages: OwnerAlertMessage[] } {
  const messages: OwnerAlertMessage[] = [];
  return {
    messages,
    async notify(message) {
      messages.push(message);
    },
  };
}
