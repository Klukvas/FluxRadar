// Bodies the parsers cannot read, on any route: the caller's mistake, answered as such and not
// logged. An error of an outgoing client that looks alike stays a server fault.

import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { errorHandler } from './error-handler.ts';
import { silentLogger } from './logger.ts';

function build(failure?: Error, verify?: () => void) {
  const logger = { ...silentLogger, warn: vi.fn(), error: vi.fn() };
  const app = express();
  app.use(express.json({ limit: '1kb', ...(verify === undefined ? {} : { verify }) }));
  app.post('/things', (_req, res) => {
    if (failure !== undefined) throw failure;
    res.json({ ok: true });
  });
  app.use(errorHandler(logger));
  return { app, logger };
}

const post = (app: express.Express, body: string, type = 'application/json') =>
  request(app).post('/things').set('Content-Type', type).send(body);

describe('errorHandler and a body that cannot be read', () => {
  it.each([
    ['not JSON', '{"token":', 'application/json', 400, 'VALIDATION', 'entity.parse.failed'],
    [
      'over the limit',
      `"${'a'.repeat(2048)}"`,
      'application/json',
      413,
      'PAYLOAD_TOO_LARGE',
      'entity.too.large',
    ],
    [
      'in an unknown charset',
      '{}',
      'application/json; charset=latin9',
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'charset.unsupported',
    ],
  ])('answers a body that is %s', async (_label, body, contentType, status, code, type) => {
    const { app, logger } = build();
    const response = await post(app, body, contentType);
    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({ success: false, error: { code } });
    expect(logger.error).not.toHaveBeenCalled();
    // Exactly these fields: nothing of the body reaches the log.
    expect(logger.warn.mock.calls).toEqual([
      ['unreadable request body', { method: 'POST', path: '/things', status, type }],
    ]);
  });

  it('leaves a body its verify hook refused a logged server fault, not a 400', async () => {
    const { app, logger } = build(undefined, () => {
      throw new Error('signature mismatch');
    });
    const response = await post(app, '{}');
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: 'INTERNAL' } });
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('keeps an outgoing client’s 4xx error with a type a logged server fault', async () => {
    const upstream = Object.assign(new Error('upstream refused'), {
      status: 401,
      type: 'authentication_error',
    });
    const { app, logger } = build(upstream);
    const response = await post(app, '{}');
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: 'INTERNAL' } });
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
