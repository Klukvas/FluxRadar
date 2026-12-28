// Registers the Telegram bot's webhook once, after the bot's variables are set on the server.
// Run it by hand; nothing in the API calls it.
//
//   node --env-file-if-exists=../../.env scripts/telegram-set-webhook.ts [https://fluxradar.net/api/monitoring/telegram/webhook]
//
// It reads MONITORING_TELEGRAM_BOT_TOKEN and MONITORING_TELEGRAM_WEBHOOK_SECRET (with the bot
// username the server needs too) from the environment. Without an address it builds one from
// FRONTEND_ORIGIN: Caddy serves the API under /api, so the webhook is
// <FRONTEND_ORIGIN>/api/monitoring/telegram/webhook. Only https is accepted.
//
// It prints one line, "ok: ..." or "fail: ..." with Telegram's reason, never the token or the
// secret, and exits non-zero on failure. To try it without Telegram, point
// MONITORING_TELEGRAM_API_BASE_URL at scripts/fake-telegram-server.ts (outside production).

import {
  CHECK_WEBHOOK_HINT,
  registerTelegramWebhook,
} from '../src/monitoring/telegram/set-webhook.ts';

async function main(): Promise<void> {
  const outcome = await registerTelegramWebhook({
    env: process.env,
    args: process.argv.slice(2),
    fetch,
  });
  process.stdout.write(`${outcome.message}\n`);
  if (!outcome.ok) process.exitCode = 1;
}

main().catch(() => {
  // A bug here must not print an error object: its text could carry the request URL.
  process.stdout.write(`fail: the script stopped before it finished; ${CHECK_WEBHOOK_HINT}\n`);
  process.exitCode = 1;
});
