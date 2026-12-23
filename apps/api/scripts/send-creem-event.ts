// Sends one signed fake Creem subscription webhook to a local API.
//
//   node scripts/send-creem-event.ts --event subscription.paid --subscription sub_1 \
//     --product prod_x --secret <webhook secret> --url http://127.0.0.1:3000/webhooks/creem \
//     [--status active] [--start 2027-01-10T12:00:00Z] [--end 2027-02-10T12:00:00Z]
//
// The secret is passed on the command line or CREEM_WEBHOOK_SECRET and is never
// printed. Only loopback URLs are accepted.

import {
  signedFakeSubscriptionDelivery,
  fakeSubscriptionObject,
  FAKE_CREEM_SUBSCRIPTION_EVENTS,
  type FakeSubscriptionEvent,
  type FakeSubscriptionStatus,
} from '../src/test-utils/fake-creem-subscriptions.ts';
import { CREEM_SIGNATURE_HEADER } from '../src/billing/creem/signature.ts';
import { readFlag } from './qa-local-database.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const target = new URL(readFlag(args, 'url') ?? 'http://127.0.0.1:3000/webhooks/creem');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
    throw new Error('Refusing to send: the target is not a local address.');
  }
  const event = readFlag(args, 'event') ?? 'subscription.paid';
  if (!(FAKE_CREEM_SUBSCRIPTION_EVENTS as readonly string[]).includes(event)) {
    throw new Error(`--event must be one of ${FAKE_CREEM_SUBSCRIPTION_EVENTS.join(', ')}`);
  }
  const secret = readFlag(args, 'secret') ?? process.env.CREEM_WEBHOOK_SECRET;
  if (secret === undefined || secret === '')
    throw new Error('--secret or CREEM_WEBHOOK_SECRET is required');
  const start = new Date(readFlag(args, 'start') ?? Date.now());
  const end = new Date(readFlag(args, 'end') ?? start.getTime() + 31 * 24 * 60 * 60 * 1000);
  const reference = readFlag(args, 'reference');

  const delivery = signedFakeSubscriptionDelivery(
    event as FakeSubscriptionEvent,
    fakeSubscriptionObject({
      subscriptionId: readFlag(args, 'subscription') ?? 'sub_fake',
      productId: readFlag(args, 'product') ?? 'prod_fake',
      status: (readFlag(args, 'status') ?? 'active') as FakeSubscriptionStatus,
      periodStart: start,
      periodEnd: end,
      ...(reference === null ? {} : { reference }),
    }),
    secret,
  );
  const response = await fetch(target, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [CREEM_SIGNATURE_HEADER]: delivery.signature },
    body: delivery.rawBody,
  });
  process.stdout.write(`${response.status} ${await response.text()}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
