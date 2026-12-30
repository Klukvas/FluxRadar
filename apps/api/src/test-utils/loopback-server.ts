import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';

const open = new Set<Server>();

/**
 * Serves an app on a loopback-only ephemeral port, for supertest.
 *
 * Handed a bare app, supertest listens on every address and then calls
 * 127.0.0.1. Another process already holding that port on 127.0.0.1 does not
 * stop such a bind, and it is that process which answers the request.
 */
export async function serveOnLoopback(app: RequestListener): Promise<Server> {
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  open.add(server);
  return server;
}

export async function closeLoopbackServers(): Promise<void> {
  const servers = [...open];
  open.clear();
  await Promise.all(
    servers.map((server) => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    }),
  );
}
