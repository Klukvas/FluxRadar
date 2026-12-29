import dns from 'node:dns';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import { installLoopbackListen, withLoopbackHost } from './loopback-listen.ts';

describe('loopback listen', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
    );
  });

  it('puts the loopback host after a bare port and keeps callbacks and backlogs in place', () => {
    const callback = (): void => undefined;
    expect(withLoopbackHost([0])).toEqual([0, '127.0.0.1']);
    expect(withLoopbackHost([0, callback])).toEqual([0, '127.0.0.1', callback]);
    expect(withLoopbackHost([0, 511, callback])).toEqual([0, '127.0.0.1', 511, callback]);
    expect(withLoopbackHost([{ port: 0 }])).toEqual([{ port: 0, host: '127.0.0.1' }]);
  });

  it('leaves a call that names its own host or a socket path alone', () => {
    expect(withLoopbackHost([0, '0.0.0.0'])).toEqual([0, '0.0.0.0']);
    expect(withLoopbackHost([{ port: 0, host: '::1' }])).toEqual([{ port: 0, host: '::1' }]);
    expect(withLoopbackHost(['/tmp/some.sock'])).toEqual(['/tmp/some.sock']);
  });

  it('binds the server that supertest creates to 127.0.0.1', async () => {
    installLoopbackListen();
    installLoopbackListen();
    const server = createServer();
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    expect((server.address() as AddressInfo).address).toBe('127.0.0.1');
  });

  it('has an address on the very next line, which is what supertest reads', () => {
    installLoopbackListen();
    const server = createServer();
    servers.push(server);
    server.listen(0);
    expect((server.address() as AddressInfo).address).toBe('127.0.0.1');
  });

  it('puts the real dns.lookup back after the call', () => {
    installLoopbackListen();
    const before = dns.lookup;
    const server = createServer();
    servers.push(server);
    server.listen(0);
    expect(dns.lookup).toBe(before);
  });
});
