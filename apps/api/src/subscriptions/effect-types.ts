// Work a state change leaves for after its database transaction commits: calls to
// Creem and the owner's inbox. The transaction decides and records, and itself pauses
// what a smaller limit no longer pays for (enforce-limits.ts); these are only ever
// run afterwards, and each is safe to run twice.

export type SubscriptionEffect =
  | {
      readonly kind: 'cancel-immediately';
      readonly providerSubscriptionId: string;
      readonly reason: string;
    }
  | { readonly kind: 'refund-requests'; readonly subscriptionId: string }
  | { readonly kind: 'refund-transaction'; readonly transactionId: string }
  | { readonly kind: 'refresh-addon'; readonly subscriptionId: string }
  | { readonly kind: 'owner-alert'; readonly subject: string; readonly detail: string };
