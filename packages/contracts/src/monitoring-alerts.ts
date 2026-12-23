// Alerts, digest and Telegram. Filled in by the alerts package.

export const TELEGRAM_LINK_STATUSES = ['pending', 'linked', 'unlinked'] as const;
export type TelegramLinkStatus = (typeof TELEGRAM_LINK_STATUSES)[number];
