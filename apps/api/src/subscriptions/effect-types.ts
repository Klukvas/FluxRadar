// Work a state change leaves for after its database transaction commits: calls to
// Creem, the owner's inbox, and the pause of sites. The transaction decides and
// records; these are only ever run afterwards, and each is safe to run twice.

import type { SubscriptionKeepChoice } from '@fluxradar/contracts';

import type { PauseReason } from './enforce-limits.ts';

export type SubscriptionEffect =
  | {
      readonly kind: 'cancel-immediately';
      readonly providerSubscriptionId: string;
      readonly reason: string;
    }
  | { readonly kind: 'refund-requests'; readonly subscriptionId: string }
  | { readonly kind: 'refund-transaction'; readonly transactionId: string }
  | {
      readonly kind: 'enforce';
      readonly subscriptionId: string;
      readonly keep: SubscriptionKeepChoice | null;
      readonly endedReason?: PauseReason;
    }
  | { readonly kind: 'refresh-addon'; readonly subscriptionId: string }
  | { readonly kind: 'owner-alert'; readonly subject: string; readonly detail: string };
