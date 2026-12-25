// The path Telegram calls, kept in a module of its own so the owner's script can name it without
// loading the router (express, sessions, Prisma).

export const WEBHOOK_PATH = '/monitoring/telegram/webhook';
