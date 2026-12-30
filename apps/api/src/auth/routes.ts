// Маршруты auth: register / login / logout / me. Пароли — bcrypt cost 12;
// login защищён in-memory rate limit 5/15 мин на (email, IP); ответ на
// неверный email и неверный пароль одинаков — перечисление аккаунтов закрыто.

import { Router } from 'express';
import type { Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import { loginInputSchema, registerInputSchema } from '@fluxradar/contracts';
import { z } from 'zod';

import { isUniqueViolation } from '../billing/prisma-errors.ts';
import { isAdminEmail } from '../admin/admin-emails.ts';
import { hasInternalFreeAccess, isInternalFreeListed } from '../billing/internal-access.ts';
import { readCookie } from '../http/cookies.ts';
import { conflict, unauthorized, validationError } from '../http/errors.ts';
import { sendOk } from '../http/envelope.ts';
import { parseInput } from '../http/validate.ts';
import { accountDeletionHash, deleteAccountData } from '../data-retention.ts';
import { accountIdFrom, requireAuth } from './middleware.ts';
import { freeCheckLinkRouter } from './free-check-link.ts';
import { googleAuthRouter } from './google-routes.ts';
import type { GoogleLoginProvider } from './google-provider.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import {
  EMAIL_ACTION_LIMIT,
  EMAIL_ACTION_WINDOW_MS,
  EMAIL_IP_ACTION_LIMIT,
  EMAIL_TOKEN_ACTION_LIMIT,
  REGISTER_EMAIL_LIMIT,
  REGISTER_LIMIT,
  REGISTER_WINDOW_MS,
  type LoginRateLimiter,
  RequestRateLimiter,
} from './rate-limit.ts';
import { createPasswordSession } from './password-sessions.ts';
import {
  SESSION_COOKIE_NAME,
  createSession,
  deleteSessionByToken,
  type CreatedSession,
} from './sessions.ts';
import {
  consumeEmailToken,
  issueEmailToken,
  recordEmailProof,
  resetPasswordAndRevokeTokens,
} from './email-tokens.ts';
import { createMailer, type Mailer } from '../email/mailer.ts';
import { renderVerificationEmail } from '../email/verification-email.ts';
import { renderPasswordResetEmail } from '../email/password-reset-email.ts';
import { renderSignInLinkEmail } from '../email/sign-in-link-email.ts';
import type { PrivateObjectStore } from '../integrations/s3.ts';
import type { ApiLogger } from '../http/logger.ts';

export interface AuthRouterDeps {
  readonly prisma: PrismaClient;
  readonly googleProvider?: GoogleLoginProvider;
  readonly loginRateLimiter: LoginRateLimiter;
  readonly now: () => Date;
  readonly internalFreeEmails: ReadonlySet<string>;
  readonly adminEmails: ReadonlySet<string>;
  readonly requestRateLimiter?: RequestRateLimiter;
  readonly mailer?: Mailer;
  readonly freeCheckAllowedOrigins?: ReadonlySet<string>;
  readonly frontendOrigin?: string;
  readonly objectStore?: PrivateObjectStore | null;
  readonly logger?: ApiLogger;
}

function accountDto(
  account: {
    readonly id: string;
    readonly email: string;
    readonly emailVerifiedAt: Date | null;
    readonly freeCheckUsedAt?: Date | null;
    readonly onboardingCompletedAt?: Date | null;
    readonly onboardingSkippedAt?: Date | null;
  },
  internalFreeEmails: ReadonlySet<string>,
): Record<string, unknown> {
  return {
    accountId: account.id,
    email: account.email,
    internalFreeAccess: hasInternalFreeAccess(account, internalFreeEmails),
    emailVerified: account.emailVerifiedAt !== null,
    // The new-scan screen marks Free as spent beforehand instead of refusing it after Run.
    freeCheckUsed: account.freeCheckUsedAt != null,
    onboarding: {
      status:
        account.onboardingCompletedAt !== null
          ? 'completed'
          : account.onboardingSkippedAt !== null
            ? 'skipped'
            : 'pending',
    },
  };
}

const emailSchema = z.object({ email: z.email().max(254) });
const sessionLoginSchema = loginInputSchema.extend({ rememberMe: z.boolean().default(false) });
const sessionRegisterSchema = registerInputSchema.extend({
  rememberMe: z.boolean().default(false),
});
const guestAccountSchema = z.object({ email: z.email().max(254) });
const emailTokenSchema = z.object({ token: z.string().min(20).max(200) });
const resetConfirmSchema = z.object({
  token: z.string().min(20).max(200),
  password: registerInputSchema.shape.password,
});

function originFor(deps: AuthRouterDeps): string {
  return deps.frontendOrigin ?? process.env.FRONTEND_ORIGIN ?? 'http://localhost:5174';
}

async function deliverVerification(
  deps: AuthRouterDeps,
  account: { readonly id: string; readonly email: string },
  now: Date,
): Promise<'sent' | 'not-configured' | 'provider-error'> {
  const mailer = deps.mailer ?? createMailer();
  const token = await issueEmailToken(deps.prisma, account.id, 'verification', now);
  const link = `${originFor(deps)}/?verify_email=${encodeURIComponent(token)}`;
  try {
    const result = await mailer.send({ to: account.email, ...renderVerificationEmail(link) });
    return result.status;
  } catch {
    return 'provider-error';
  }
}

async function deliverPasswordReset(
  deps: AuthRouterDeps,
  account: { readonly id: string; readonly email: string },
  now: Date,
): Promise<void> {
  const mailer = deps.mailer ?? createMailer();
  const token = await issueEmailToken(deps.prisma, account.id, 'password_reset', now);
  const link = `${originFor(deps)}/?reset_token=${encodeURIComponent(token)}`;
  try {
    await mailer.send({ to: account.email, ...renderPasswordResetEmail(link) });
  } catch {
    // The request remains deliberately indistinguishable from an unknown email.
  }
}

async function deliverSignInLink(
  deps: AuthRouterDeps,
  account: { readonly id: string; readonly email: string },
  now: Date,
): Promise<void> {
  const mailer = deps.mailer ?? createMailer();
  const token = await issueEmailToken(deps.prisma, account.id, 'sign_in', now);
  const link = `${originFor(deps)}/?sign_in_token=${encodeURIComponent(token)}`;
  try {
    await mailer.send({ to: account.email, ...renderSignInLinkEmail(link) });
  } catch {
    // The request remains deliberately indistinguishable from an unknown email.
  }
}

function isPrivilegedEmail(deps: AuthRouterDeps, email: string): boolean {
  return (
    isInternalFreeListed(email, deps.internalFreeEmails) || isAdminEmail(email, deps.adminEmails)
  );
}

function setSessionCookie(res: Response, session: CreatedSession, rememberMe: boolean): void {
  // Browser persistence is a per-login choice; server-side sessions still
  // expire after seven days even when the browser keeps a session cookie.
  res.cookie(SESSION_COOKIE_NAME, session.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    ...(rememberMe ? { expires: session.expiresAt } : {}),
  });
}

async function attachSessionCookie(
  deps: AuthRouterDeps,
  res: Response,
  accountId: string,
  rememberMe: boolean,
): Promise<void> {
  setSessionCookie(res, await createSession(deps.prisma, accountId, deps.now()), rememberMe);
}

export function authRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const { prisma } = deps;
  router.use(
    googleAuthRouter(deps, (res, accountId, rememberMe) =>
      attachSessionCookie(deps, res, accountId, rememberMe),
    ),
  );
  const requestRateLimiter = deps.requestRateLimiter ?? new RequestRateLimiter();

  router.use(freeCheckLinkRouter(deps, requestRateLimiter, originFor(deps)));

  router.post('/auth/register', async (req, res) => {
    const input = parseInput(sessionRegisterSchema, req.body);
    const email = input.email.toLowerCase();
    // Before bcrypt, not after it. Hashing at cost 12 is ~250ms of CPU that the
    // caller gets for free on every request; a limit that runs afterwards lets a
    // flood saturate the process long before it starts refusing anything.
    // Two buckets: one client, and one target address (each attempt sends a
    // verification email to an address the caller chose).
    requestRateLimiter.assertAllowedAll([
      {
        key: `register:ip:${req.ip ?? 'unknown'}`,
        limit: REGISTER_LIMIT,
        windowMs: REGISTER_WINDOW_MS,
      },
      { key: `register:email:${email}`, limit: REGISTER_EMAIL_LIMIT, windowMs: REGISTER_WINDOW_MS },
    ]);
    const passwordHash = await hashPassword(input.password);
    try {
      const account = await prisma.account.create({ data: { email, passwordHash } });
      // Before the mail leaves: a confirmation can only follow it, and then
      // finds this session to end.
      await attachSessionCookie(deps, res, account.id, input.rememberMe);
      const verificationStatus = await deliverVerification(deps, account, deps.now());
      sendOk(
        res,
        {
          ...accountDto(account, deps.internalFreeEmails),
          emailVerification: { status: verificationStatus },
        },
        { status: 201 },
      );
    } catch (error) {
      if (isUniqueViolation(error, 'email')) {
        throw conflict('EMAIL_TAKEN', 'an account with this email already exists');
      }
      throw error;
    }
  });

  // A guest account: an email and nothing else, so a visitor can buy a report
  // before choosing a password. It signs the caller in at once (with a cookie
  // that outlives the browser session, since the next stop is Creem's hosted
  // checkout and the way back is a redirect), and it can never sign anyone into
  // an account that already exists: any existing email — password or Google —
  // is the same 409 `register` gives. No verification email is sent here; the
  // purchase email proves the address, and an unpaid guest is removed by
  // retention. Password sign-in stays impossible until one is set through the
  // reset link, which also ends the guest's sessions.
  router.post('/auth/guest', async (req, res) => {
    const input = parseInput(guestAccountSchema, req.body);
    const email = input.email.toLowerCase();
    // The same buckets as `register`: both create accounts, so a flood cannot
    // double its allowance by alternating between the two endpoints.
    requestRateLimiter.assertAllowedAll([
      {
        key: `register:ip:${req.ip ?? 'unknown'}`,
        limit: REGISTER_LIMIT,
        windowMs: REGISTER_WINDOW_MS,
      },
      { key: `register:email:${email}`, limit: REGISTER_EMAIL_LIMIT, windowMs: REGISTER_WINDOW_MS },
    ]);
    try {
      const account = await prisma.account.create({ data: { email } });
      await attachSessionCookie(deps, res, account.id, true);
      sendOk(res, accountDto(account, deps.internalFreeEmails), { status: 201 });
    } catch (error) {
      if (isUniqueViolation(error, 'email')) {
        throw conflict('EMAIL_TAKEN', 'an account with this email already exists');
      }
      throw error;
    }
  });

  router.post('/auth/login', async (req, res) => {
    const input = parseInput(sessionLoginSchema, req.body);
    const email = input.email.toLowerCase();
    const ip = req.ip ?? 'unknown';
    deps.loginRateLimiter.assertAllowed(email, ip);

    const account = await prisma.account.findUnique({ where: { email } });
    const passwordHash = account?.passwordHash ?? null;
    // No session either when the password changed while bcrypt was comparing it.
    const session =
      account !== null &&
      passwordHash !== null &&
      (await verifyPassword(input.password, passwordHash))
        ? await createPasswordSession(prisma, account.id, passwordHash, deps.now())
        : null;
    if (account === null || session === null) {
      throw unauthorized('Invalid email or password');
    }

    deps.loginRateLimiter.reset(email, ip);
    setSessionCookie(res, session, input.rememberMe);
    sendOk(res, accountDto(account, deps.internalFreeEmails));
  });

  router.post('/auth/resend-verification', async (req, res) => {
    const input = parseInput(emailSchema, req.body);
    const email = input.email.toLowerCase();
    requestRateLimiter.assertAllowed(
      `verification:${req.ip ?? 'unknown'}:${email}`,
      EMAIL_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    requestRateLimiter.assertAllowed(
      `email-action:${req.ip ?? 'unknown'}`,
      EMAIL_IP_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    const account = await prisma.account.findUnique({ where: { email } });
    if (account !== null && account.emailVerifiedAt === null) {
      void deliverVerification(deps, account, deps.now()).catch(() => undefined);
    }
    sendOk(
      res,
      { status: 'accepted', message: 'If the account exists, an email will be sent.' },
      { status: 202 },
    );
  });

  router.get('/auth/verify-email', async (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    if (token === '') throw validationError('verification token is required');
    requestRateLimiter.assertAllowed(
      `email-token:${req.ip ?? 'unknown'}`,
      EMAIL_TOKEN_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    const consumed = await consumeEmailToken(prisma, token, 'verification', deps.now());
    if (consumed === null)
      throw conflict('EMAIL_TOKEN_INVALID', 'verification link is invalid or expired');
    // The link confirms the address without signing anyone in, so an ordinary
    // account keeps the sessions it has.
    const signInRequired = await recordEmailProof(prisma, consumed.accountId, deps.now(), {
      isPrivileged: (email) => isPrivilegedEmail(deps, email),
      endsEverySession: false,
    });
    sendOk(res, { status: 'verified', ...(signInRequired ? { signInRequired } : {}) });
  });

  router.post('/auth/password-reset/request', async (req, res) => {
    const input = parseInput(emailSchema, req.body);
    const email = input.email.toLowerCase();
    requestRateLimiter.assertAllowed(
      `password-reset:${req.ip ?? 'unknown'}:${email}`,
      EMAIL_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    requestRateLimiter.assertAllowed(
      `email-action:${req.ip ?? 'unknown'}`,
      EMAIL_IP_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    const account = await prisma.account.findUnique({ where: { email } });
    if (account !== null)
      void deliverPasswordReset(deps, account, deps.now()).catch(() => undefined);
    sendOk(
      res,
      { status: 'accepted', message: 'If the account exists, an email will be sent.' },
      { status: 202 },
    );
  });

  router.post('/auth/password-reset/confirm', async (req, res) => {
    const input = parseInput(resetConfirmSchema, req.body);
    requestRateLimiter.assertAllowed(
      `email-token:${req.ip ?? 'unknown'}`,
      EMAIL_TOKEN_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    const consumed = await consumeEmailToken(prisma, input.token, 'password_reset', deps.now());
    if (consumed === null)
      throw conflict('PASSWORD_RESET_INVALID', 'password reset link is invalid or expired');
    const passwordHash = await hashPassword(input.password);
    await resetPasswordAndRevokeTokens(prisma, consumed.accountId, passwordHash);
    sendOk(res, { status: 'reset' });
  });

  // Sign-in by a mailed link: the way back into a guest account, which has no
  // password, and an alternative for every other account. The request answers
  // the same whether or not the address has an account.
  router.post('/auth/sign-in-link/request', async (req, res) => {
    const input = parseInput(emailSchema, req.body);
    const email = input.email.toLowerCase();
    requestRateLimiter.assertAllowed(
      `sign-in-link:${req.ip ?? 'unknown'}:${email}`,
      EMAIL_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    requestRateLimiter.assertAllowed(
      `email-action:${req.ip ?? 'unknown'}`,
      EMAIL_IP_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    const account = await prisma.account.findUnique({ where: { email } });
    if (account !== null) void deliverSignInLink(deps, account, deps.now()).catch(() => undefined);
    sendOk(
      res,
      { status: 'accepted', message: 'If the account exists, an email will be sent.' },
      { status: 202 },
    );
  });

  // A POST from the page the link opens, never the link itself: mail scanners
  // fetch links before the recipient does, and a GET would spend the token.
  router.post('/auth/sign-in-link/consume', async (req, res) => {
    const input = parseInput(emailTokenSchema, req.body);
    requestRateLimiter.assertAllowed(
      `email-token:${req.ip ?? 'unknown'}`,
      EMAIL_TOKEN_ACTION_LIMIT,
      EMAIL_ACTION_WINDOW_MS,
    );
    const consumed = await consumeEmailToken(prisma, input.token, 'sign_in', deps.now());
    if (consumed === null)
      throw conflict('SIGN_IN_LINK_INVALID', 'sign-in link is invalid or expired');
    // Before the new session, so ending the sessions opened before the first
    // proof cannot end this one.
    await recordEmailProof(prisma, consumed.accountId, deps.now(), {
      isPrivileged: (email) => isPrivilegedEmail(deps, email),
      endsEverySession: true,
    });
    const account = await prisma.account.findUnique({ where: { id: consumed.accountId } });
    if (account === null) throw unauthorized('account no longer exists');
    await attachSessionCookie(deps, res, account.id, true);
    sendOk(res, accountDto(account, deps.internalFreeEmails));
  });

  router.post('/auth/logout', async (req, res) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE_NAME);
    if (token !== null) {
      await deleteSessionByToken(prisma, token);
    }
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    sendOk(res, null);
  });

  router.get('/auth/me', requireAuth(prisma, deps.now), async (_req, res) => {
    const accountId = accountIdFrom(res);
    const account = await prisma.account.findUnique({ where: { id: accountId } });
    if (account === null) {
      throw unauthorized('session account no longer exists');
    }
    sendOk(res, accountDto(account, deps.internalFreeEmails));
  });

  router.delete('/account', requireAuth(prisma, deps.now), async (_req, res) => {
    const accountId = accountIdFrom(res);
    const result = await deleteAccountData(prisma, accountId, deps.objectStore);
    if (result.orphanedArtifactCount > 0) {
      deps.logger?.warn('account artifact cleanup incomplete', {
        accountIdHash: accountDeletionHash(accountId),
        orphanedArtifactCount: result.orphanedArtifactCount,
      });
    }
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    sendOk(res, { deleted: true });
  });

  router.patch('/account/onboarding', requireAuth(prisma, deps.now), async (req, res) => {
    const input = parseInput(z.object({ completed: z.boolean() }), req.body);
    const accountId = accountIdFrom(res);
    const updated = await prisma.account.update({
      where: { id: accountId },
      data: input.completed
        ? { onboardingCompletedAt: deps.now(), onboardingSkippedAt: null }
        : { onboardingCompletedAt: null, onboardingSkippedAt: deps.now() },
    });
    sendOk(res, accountDto(updated, deps.internalFreeEmails));
  });

  return router;
}
