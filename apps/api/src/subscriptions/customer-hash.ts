import { createHash } from 'node:crypto';

/** What identifies a customer across subscriptions without keeping the address itself. */
export function hashCustomerEmail(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}
