// A body the unsubscribe route cannot read is the caller's mistake, never a server fault.
//
// Apart from the route itself because the app mounts the error handler on its own: the app's
// JSON parser runs before the router, and a body it cannot read (a form body labelled as JSON)
// skips the router altogether.

import type { ErrorRequestHandler } from 'express';

import { ApiError } from '../../http/errors.ts';

export const UNSUBSCRIBE_PATH = '/monitoring/unsubscribe';

/**
 * A body parser's own error as the API says it: it names its `type` and carries a 4xx status
 * (413 for a body over the limit, 415 for an unknown charset). Anything else is left as it is.
 */
export function bodyError(error: unknown): unknown {
  const { status, type } = (error ?? {}) as { status?: unknown; type?: unknown };
  if (typeof type !== 'string') return error;
  if (typeof status !== 'number' || status < 400 || status >= 500) return error;
  if (status === 413) return new ApiError(413, 'PAYLOAD_TOO_LARGE', 'request body is too large');
  if (status === 415) {
    return new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'request body type is not supported');
  }
  return new ApiError(400, 'VALIDATION', 'request body could not be read');
}

/** For the app to mount on `UNSUBSCRIBE_PATH`, after the router. */
export const unreadableUnsubscribeBody: ErrorRequestHandler = (error, _req, _res, next) => {
  next(bodyError(error));
};
