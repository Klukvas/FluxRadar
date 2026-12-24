import { describe, expect, it, vi } from 'vitest';

import { MockMailer, ResendMailer, createMailer } from './mailer.ts';

describe('transactional email adapters', () => {
  it('uses an offline deterministic mailer outside production', async () => {
    const mailer = createMailer({ NODE_ENV: 'test', RESEND_API_KEY: 'must-not-be-used' });
    expect(mailer).toBeInstanceOf(MockMailer);
    expect(
      (await mailer.send({ to: 'test@example.com', subject: 'Test', html: '<p>x</p>', text: 'x' }))
        .status,
    ).toBe('sent');
  });

  it('does not claim production email is configured without both values', () => {
    expect(createMailer({ NODE_ENV: 'production' }).configured).toBe(false);
  });

  it('reports not-configured instead of pretending to send when Resend is absent', async () => {
    const mailer = createMailer({ NODE_ENV: 'production', RESEND_API_KEY: 'only-key' });
    expect(mailer.configured).toBe(false);
    const result = await mailer.send({
      to: 'user@example.com',
      subject: 'Hello',
      html: '<p>Hello</p>',
      text: 'Hello',
    });
    expect(result.status).toBe('not-configured');
  });

  it('sends the documented Resend request without exposing the key in the body', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ id: 'email-1' }), { status: 200 }));
    const mailer = new ResendMailer({
      apiKey: 'secret-key',
      from: 'FluxRadar <mail@example.com>',
      fetcher,
    });
    const result = await mailer.send({
      to: 'user@example.com',
      subject: 'Hello',
      html: '<p>Hello</p>',
      text: 'Hello',
    });
    expect(result).toEqual({ status: 'sent', id: 'email-1' });
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer secret-key' }),
      }),
    );
    const init = fetcher.mock.calls[0]?.[1];
    expect(String(init?.body)).not.toContain('secret-key');
  });

  describe('idempotency conflict', () => {
    const message = { to: 'user@example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' };
    const mailerAnswering = (status: number, body: string) =>
      new ResendMailer({
        apiKey: 'k',
        from: 'FluxRadar <mail@example.com>',
        fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status })),
      });

    it('treats 409 invalid_idempotent_request as already sent, flagged as a duplicate', async () => {
      const body = JSON.stringify({ statusCode: 409, name: 'invalid_idempotent_request' });
      await expect(
        mailerAnswering(409, body).send(message, { idempotencyKey: 'monitoring-alert:run-1' }),
      ).resolves.toEqual({ status: 'sent', id: 'idempotent-duplicate', idempotentDuplicate: true });
    });

    it('still fails on another 409 (a send in flight is retried later) and on an unreadable one', async () => {
      const inFlight = JSON.stringify({ statusCode: 409, name: 'concurrent_idempotent_requests' });
      await expect(mailerAnswering(409, inFlight).send(message)).rejects.toThrow('HTTP 409');
      await expect(mailerAnswering(409, 'not json').send(message)).rejects.toThrow('HTTP 409');
    });
  });

  describe('idempotency key', () => {
    const base = { to: 'user@example.com', subject: 'Hello', html: '<p>x</p>', text: 'x' };
    const okResponse = () => new Response(JSON.stringify({ id: 'email-9' }), { status: 200 });

    it('sends the key as the Idempotency-Key request header, not as an email header', async () => {
      const fetcher = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(okResponse()));
      const mailer = new ResendMailer({ apiKey: 'k', from: 'F <f@example.com>', fetcher });
      await mailer.send(base, { idempotencyKey: 'monitoring-alert:run-1' });
      const init = fetcher.mock.calls[0]?.[1];
      expect(init?.headers).toMatchObject({ 'Idempotency-Key': 'monitoring-alert:run-1' });
      const body: { headers?: unknown } = JSON.parse(String(init?.body));
      expect(body.headers).toBeUndefined();
      expect(String(init?.body)).not.toContain('Idempotency-Key');
    });

    it('sends no Idempotency-Key without one', async () => {
      const fetcher = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(okResponse()));
      await new ResendMailer({ apiKey: 'k', from: 'F <f@example.com>', fetcher }).send(base);
      expect(fetcher.mock.calls[0]?.[1]?.headers).not.toHaveProperty('Idempotency-Key');
    });

    it('refuses a key with a line break or past 256 characters before any request', async () => {
      const fetcher = vi.fn<typeof fetch>();
      const mailer = new ResendMailer({ apiKey: 'k', from: 'F <f@example.com>', fetcher });
      await expect(
        mailer.send(base, { idempotencyKey: 'a\r\nBcc: x@example.com' }),
      ).rejects.toThrow('idempotency key');
      await expect(mailer.send(base, { idempotencyKey: 'a'.repeat(257) })).rejects.toThrow(
        'idempotency key',
      );
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  describe('custom headers', () => {
    const base = { to: 'user@example.com', subject: 'Hello', html: '<p>x</p>', text: 'x' };
    const unsubscribeHeaders = {
      'List-Unsubscribe':
        '<https://app.example.com/api/monitoring/unsubscribe?token=t&kind=alerts>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };

    it('sends the one-click unsubscribe headers to Resend as `headers`', async () => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(JSON.stringify({ id: 'email-2' }), { status: 200 }));
      const mailer = new ResendMailer({ apiKey: 'k', from: 'F <f@example.com>', fetcher });
      await mailer.send({ ...base, headers: unsubscribeHeaders });
      const body: unknown = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
      expect(body).toMatchObject({ headers: unsubscribeHeaders });
    });

    it('adds no headers key when the message has none', async () => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(JSON.stringify({ id: 'email-3' }), { status: 200 }));
      await new ResendMailer({ apiKey: 'k', from: 'F <f@example.com>', fetcher }).send(base);
      expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).not.toHaveProperty('headers');
    });

    it('keeps them on the mock mailbox', async () => {
      const mailer = new MockMailer();
      await mailer.send({ ...base, headers: unsubscribeHeaders });
      expect(mailer.messages[0]?.headers).toEqual(unsubscribeHeaders);
    });

    it.each([
      ['a line break', { 'List-Unsubscribe': '<https://a.example>\r\nBcc: x@example.com' }],
      ['a bare newline', { 'List-Unsubscribe': '<https://a.example>\nBcc: x@example.com' }],
      ['a name off the allow-list', { Bcc: 'x@example.com' }],
      ['a name that is only close to an allowed one', { 'list-unsubscribe-x': 'y' }],
    ])(
      'refuses a header with %s on both mailers, before anything is sent',
      async (_name, headers) => {
        const fetcher = vi.fn<typeof fetch>();
        const resend = new ResendMailer({ apiKey: 'k', from: 'F <f@example.com>', fetcher });
        await expect(resend.send({ ...base, headers })).rejects.toThrow(/email header/);
        expect(fetcher).not.toHaveBeenCalled();
        const mock = new MockMailer();
        await expect(mock.send({ ...base, headers })).rejects.toThrow(/email header/);
        expect(mock.messages).toHaveLength(0);
      },
    );
  });
});
