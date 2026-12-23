// How the scheduler asks "is this subscription really over?" before it denies
// access near the end of a billing period.
//
// Creem's renewal event can arrive late or not at all, so a subscription whose
// period has just ended may in fact have renewed. The Creem lifecycle package
// replaces the default with an on-demand fetch of the subscription; until then
// nothing is refreshed and the stored state decides.

export interface AccessRefresher {
  /** Re-reads the subscription from the provider and returns whether anything changed. */
  refreshSubscription(subscriptionId: string): Promise<boolean>;
}

export const noopAccessRefresher: AccessRefresher = {
  async refreshSubscription(): Promise<boolean> {
    return false;
  },
};
