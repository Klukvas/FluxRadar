const INTERNAL_FREE_EMAILS_ENV = 'FLUXRADAR_INTERNAL_FREE_EMAILS';

/** Normalizes an email before comparing it with the server-side allowlist. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Reads the exact-email allowlist from the environment. Empty list entries are
 * ignored so an unset variable fails closed.
 */
export function getInternalFreeEmails(env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  return new Set(
    (env[INTERNAL_FREE_EMAILS_ENV] ?? '')
      .split(',')
      .map(normalizeEmail)
      .filter((email) => email !== ''),
  );
}

export interface InternalAccessAccount {
  readonly email: string;
  readonly emailVerifiedAt: Date | null;
}

/** Whether the allowlist names this address, confirmed or not. */
export function isInternalFreeListed(email: string, allowlist: ReadonlySet<string>): boolean {
  return allowlist.has(normalizeEmail(email));
}

/**
 * Whether this account runs paid plans for free: its address is listed and has
 * been confirmed. The one rule behind the checkout route and the account DTO.
 */
export function hasInternalFreeAccess(
  account: InternalAccessAccount,
  allowlist: ReadonlySet<string>,
): boolean {
  return account.emailVerifiedAt !== null && isInternalFreeListed(account.email, allowlist);
}
