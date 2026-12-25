// What preparing a queued email produces: a message ready for the mailer, or the reason there is
// nothing to send. Shared by the alert and the digest builders and by the delivery that sends.

import type { EmailMessage } from '../../email/mailer.ts';

export type PreparedEmail =
  | { readonly outcome: 'ready'; readonly message: EmailMessage }
  | { readonly outcome: 'skip'; readonly reason: string };

export const skip = (reason: string): PreparedEmail => ({ outcome: 'skip', reason });
