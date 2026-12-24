// Placeholder for the Telegram link and webhook.
// The package that owns it replaces this file; until then it mounts no route,
// so the surface is exactly what the foundation package ships.

import { Router } from 'express';

import type { MonitoringAreaDeps } from '../area-deps.ts';

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature pinned for the owning package to fill in
export function monitoringTelegramRouter(_deps: MonitoringAreaDeps): Router {
  return Router();
}
