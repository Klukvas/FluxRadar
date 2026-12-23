// A stand-in for the Creem API on localhost, for QA runs that must not touch the
// real one. Subscriptions are held in memory and set from the outside:
//
//   node scripts/fake-creem-server.ts --port 4010
//   curl -X PUT localhost:4010/__subscriptions/sub_1 -d '{"status":"active",...}'
//
// GET /v1/subscriptions/:id returns what was put; POST /v1/checkouts returns a
// checkout whose URL points back at this server. It listens on loopback only.

import { createServer } from 'node:http';

import { readFlag } from './qa-local-database.ts';

const subscriptions = new Map<string, Record<string, unknown>>();

function readBody(request: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

const port = Number(readFlag(process.argv.slice(2), 'port') ?? 4010);

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    try {
      const subscriptionMatch = /^\/v1\/subscriptions\/([^/]+)$/.exec(url.pathname);
      const seedMatch = /^\/__subscriptions\/([^/]+)$/.exec(url.pathname);
      if (request.method === 'GET' && subscriptionMatch?.[1] !== undefined) {
        const found = subscriptions.get(subscriptionMatch[1]);
        return found === undefined ? send(404, { error: 'not found' }) : send(200, found);
      }
      if (request.method === 'PUT' && seedMatch?.[1] !== undefined) {
        subscriptions.set(seedMatch[1], {
          id: seedMatch[1],
          ...(JSON.parse(await readBody(request)) as object),
        });
        return send(200, { ok: true });
      }
      if (request.method === 'POST' && url.pathname === '/v1/checkouts') {
        const body = JSON.parse(await readBody(request)) as { request_id?: string };
        const id = `ch_fake_${Date.now()}`;
        return send(200, {
          id,
          object: 'checkout',
          status: 'pending',
          mode: 'test',
          checkout_url: `http://127.0.0.1:${port}/pay/${id}`,
          ...(body.request_id === undefined ? {} : { request_id: body.request_id }),
        });
      }
      return send(404, { error: 'not found' });
    } catch (error) {
      return send(400, { error: error instanceof Error ? error.message : 'bad request' });
    }
  })();
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`fake Creem listening on http://127.0.0.1:${port}\n`);
});
