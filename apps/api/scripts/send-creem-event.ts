// Sends one signed fake Creem subscription webhook to a local API.
//
//   node scripts/send-creem-event.ts --event subscription.paid --subscription sub_1 \
//     --product prod_x --secret <webhook secret> --url http://127.0.0.1:3000/webhooks/creem \
//     [--status active] [--start 2027-01-10T12:00:00Z] [--end 2027-02-10T12:00:00Z]
//
// `--event checkout.completed --reference <ref> --transaction txn_1` sends the first
// event of a paid subscription checkout (the subscription is the one named by
// --subscription), as Creem posts it.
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
import { CREEM_SIGNATURE_HEADER, signCreemWebhook } from '../src/billing/creem/signature.ts';
import { subscriptionCheckoutCompletedObject } from '../src/billing/creem/test-payloads.ts';
import { readFlag } from './qa-local-database.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const target = new URL(readFlag(args, 'url') ?? 'http://127.0.0.1:3000/webhooks/creem');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
    throw new Error('Refusing to send: the target is not a local address.');
  }
  const event = readFlag(args, 'event') ?? 'subscription.paid';
  const allowed = [...FAKE_CREEM_SUBSCRIPTION_EVENTS, 'checkout.completed'] as readonly string[];
  if (!allowed.includes(event)) {
    throw new Error(`--event must be one of ${allowed.join(', ')}`);
  }
  const secret = readFlag(args, 'secret') ?? process.env.CREEM_WEBHOOK_SECRET;
  if (secret === undefined || secret === '')
    throw new Error('--secret or CREEM_WEBHOOK_SECRET is required');
  const start = new Date(readFlag(args, 'start') ?? Date.now());
  const end = new Date(readFlag(args, 'end') ?? start.getTime() + 31 * 24 * 60 * 60 * 1000);
  const reference = readFlag(args, 'reference');

  const delivery =
    event === 'checkout.completed'
      ? signedCheckoutCompleted(args, secret)
      : signedFakeSubscriptionDelivery(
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

function signedCheckoutCompleted(args: readonly string[], secret: string) {
  const reference = readFlag(args, 'reference');
  if (reference === null) throw new Error('--reference is required for checkout.completed');
  const transaction = readFlag(args, 'transaction') ?? 'txn_fake';
  const rawBody = JSON.stringify({
    id: `evt_${Date.now().toString(36)}`,
    eventType: 'checkout.completed',
    created_at: Date.now(),
    object: subscriptionCheckoutCompletedObject({
      checkoutId: `ch_${transaction}`,
      reference,
      subscriptionId: readFlag(args, 'subscription') ?? 'sub_fake',
      productId: readFlag(args, 'product') ?? 'prod_fake',
      orderId: `ord_${transaction}`,
      amountCents: Number(readFlag(args, 'amount') ?? 7900),
    }),
  });
  return { rawBody, signature: signCreemWebhook(rawBody, secret) };
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
