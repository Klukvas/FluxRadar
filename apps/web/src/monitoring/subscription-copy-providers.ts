// The AI services the checkout notice names, in the order it names them. The checkout
// stores the customer's consent to these same services (apps/api subscriptions/checkout.ts):
// a test on each side holds the two lists equal, so change them together.

export const NOTICE_PROVIDERS = ['openai', 'perplexity', 'google', 'anthropic'] as const;

export type NoticeProvider = (typeof NOTICE_PROVIDERS)[number];
