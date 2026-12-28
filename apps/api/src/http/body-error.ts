// A request body the parsers cannot read is the caller's mistake, never a server fault: the app's
// JSON parser and the routes' own form and raw parsers all report it through the error handler.

import { ApiError } from './errors.ts';

/**
 * A body parser's own error as the API says it: it names its `type`, carries a 4xx status (413
 * for a body over the limit, 415 for an unknown charset) and is marked `expose`. Anything else is
 * left as it is: an outgoing client's error can carry a `type` and a 4xx status too, and that one
 * is a fault of this server. So is a refusal by a parser's `verify` hook: a signature check that
 * turns a body away must not read as a 400 for badly written input.
 */
export function bodyError(error: unknown): unknown {
  const { status, type, expose } = (error ?? {}) as {
    status?: unknown;
    type?: unknown;
    expose?: unknown;
  };
  if (expose !== true || typeof type !== 'string') return error;
  if (type === 'entity.verify.failed') return error;
  if (typeof status !== 'number' || status < 400 || status >= 500) return error;
  if (status === 413) return new ApiError(413, 'PAYLOAD_TOO_LARGE', 'request body is too large');
  if (status === 415) {
    return new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'request body type is not supported');
  }
  return new ApiError(400, 'VALIDATION', 'request body could not be read');
}
