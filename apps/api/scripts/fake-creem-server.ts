// A stand-in for the Creem API on localhost, for QA runs that must not touch the
// real one. It keeps subscriptions and transactions in memory and answers the calls
// the subscription lifecycle makes (read, search, cancel, resume, plan change, units,
// refund, portal, checkout) the way Creem documents them.
//
//   node scripts/fake-creem-server.ts --port 4010
//
// Seed a subscription from outside (and optionally its first paid transaction):
//   curl -X PUT localhost:4010/__subscriptions/sub_1 -d '{"productId":"prod_x",
//     "customerId":"cust_1","reference":"<checkout reference>","transactionId":"txn_1",
//     "periodStart":"2027-01-10T12:00:00Z","periodEnd":"2027-02-10T12:00:00Z"}'
// Change its state:  PUT /__subscriptions/sub_1/status  -d '{"status":"past_due"}'
// Add a renewal:     POST /__subscriptions/sub_1/renew  -d '{"transactionId":"txn_2",
//     "periodStart":"...","periodEnd":"..."}'
// Checkouts made so far (their FluxRadar reference is what a purchase is seeded with):
//                    GET /__checkouts
//
// It listens on loopback only.

import type { AddressInfo } from 'node:net';

import { createFakeCreemServer } from '../src/test-utils/fake-creem-http.ts';
import { FakeCreemApi } from '../src/test-utils/fake-creem-subscriptions.ts';
import { readFlag } from './qa-local-database.ts';

const requestedPort = Number(readFlag(process.argv.slice(2), 'port') ?? 4010);
const server = createFakeCreemServer(new FakeCreemApi({ now: () => new Date() }));

server.listen(requestedPort, '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  process.stdout.write(`fake Creem listening on http://127.0.0.1:${port}\n`);
});
