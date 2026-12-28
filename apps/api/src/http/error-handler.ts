// Центральный error-handler: типизированные ошибки → envelope с кодом,
// всё неизвестное → 500 без stack/деталей (детали остаются в логе).
// Express 5 сам пробрасывает rejected promises async-хендлеров сюда.

import type { NextFunction, Request, RequestHandler, Response } from 'express';

import {
  BillingError,
  BillingNotFoundError,
  BillingUnavailableError,
  CreemApiError,
  InvalidSignatureError,
  InvalidTransitionError,
  PlanNotPurchasableError,
  RefundPolicyError,
  SitePreconditionError,
  WebhookValidationError,
} from '../billing/index.ts';
import { bodyError } from './body-error.ts';
import { errorEnvelope } from './envelope.ts';
import { ApiError } from './errors.ts';
import type { ApiLogger } from './logger.ts';

/** Fallback для незнакомых маршрутов — тоже envelope, а не HTML Express-а. */
export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json(errorEnvelope('NOT_FOUND', 'route not found'));
};

/** BillingError-иерархия T-06 → HTTP-статусы; коды ошибок сохраняются как есть. */
function billingErrorStatus(error: BillingError): number {
  if (error instanceof InvalidSignatureError) return 400;
  if (error instanceof WebhookValidationError) return 400;
  if (error instanceof BillingNotFoundError) return 404;
  if (error instanceof InvalidTransitionError) return 409;
  if (error instanceof RefundPolicyError) return 409;
  // The request is well formed; the site it names is not ready to be audited.
  if (error instanceof SitePreconditionError) return 409;
  // The plan is real and the request is valid; this deployment cannot sell it.
  if (error instanceof PlanNotPurchasableError) return 409;
  if (error instanceof BillingUnavailableError) return 503;
  // The provider refused or was unreachable: this side of the call is healthy.
  if (error instanceof CreemApiError) return error.status === 429 ? 429 : 502;
  return 500;
}

export function errorHandler(
  logger: ApiLogger,
): (error: unknown, req: Request, res: Response, next: NextFunction) => void {
  return (error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const failure = bodyError(error);
    if (failure instanceof ApiError) {
      if (failure !== error) {
        // The caller's mistake, so a warning. The body itself is never logged.
        logger.warn('unreadable request body', {
          method: req.method,
          path: req.path,
          status: failure.status,
          type: (error as { type: string }).type,
        });
      }
      // Тело ответа не меняется — клиент, который его уже разбирает, ничего не
      // замечает; Retry-After лишь говорит корректному клиенту, когда повторять,
      // вместо того чтобы он подбирал паузу сам.
      if (failure.retryAfterSeconds !== null) {
        res.setHeader('Retry-After', String(failure.retryAfterSeconds));
      }
      res.status(failure.status).json(errorEnvelope(failure.code, failure.message));
      return;
    }
    if (error instanceof BillingError) {
      // The detail explains how this deployment is wired — absent environment
      // variables, what the provider objected to. It belongs in the log, and
      // the response carries the neutral message and the code alone.
      if (error.detail !== null) {
        logger.error(
          'billing request failed',
          {
            method: req.method,
            path: req.path,
            code: error.code,
            detail: error.detail,
          },
          error,
        );
      }
      res.status(billingErrorStatus(error)).json(errorEnvelope(error.code, error.message));
      return;
    }
    // Неизвестная ошибка: полный контекст в лог, наружу — нейтральный ответ.
    logger.error(
      'unhandled API error',
      {
        method: req.method,
        path: req.path,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      error,
    );
    res.status(500).json(errorEnvelope('INTERNAL', 'internal server error'));
  };
}
