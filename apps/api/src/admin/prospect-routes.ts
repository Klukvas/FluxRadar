// POST /admin/prospect-scan — the owner's "prospect scan" for outreach evidence.
//
// The owner names a prospect's site and gets back what a Free check would show
// for its homepage plus the Free AI answer, with the exact prompt, provider,
// model and time, so a findings-first email can quote them. It runs entirely in
// memory (prospect-scan.ts): no Scan, claim or consent row is written, so the
// prospect can still run their own one-time Free check, and nothing reaches a
// customer account.
//
// Like every /admin route it does not exist for anyone but a confirmed admin:
// the gate runs before anything observable (headers, validation, the limiter),
// and a refusal falls through to the 404 handler. The work is bounded by the
// request: a client disconnect or the deadline cancels the crawl and the
// provider call.

import { egressLocationIdSchema, httpsOriginSchema } from '@fluxradar/contracts';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { accountAndIpRules, type RequestRateLimiter } from '../auth/rate-limit.ts';
import { sendOk } from '../http/envelope.ts';
import { ApiError, conflict } from '../http/errors.ts';
import { parseInput } from '../http/validate.ts';
import type { EgressLocationMonitor } from '../integrations/crawl-egress-monitor.ts';
import { chosenOrSuggestedEgress, resolveLaunchEgressLocation } from '../scans/launch-egress.ts';
import { adminAccountId, type AdminAccessDeps } from './admin-access.ts';
import { runProspectScan, type ProspectDeps } from './prospect-scan.ts';

const bodySchema = z
  .object({
    url: httpsOriginSchema,
    brand: z.string().trim().min(1).max(120).optional(),
    aiLanguage: z.enum(['en', 'uk', 'ru']).default('en'),
    egressLocation: egressLocationIdSchema.optional(),
  })
  .strict();
const PROSPECT_SCAN_PATH = '/admin/prospect-scan';
const PROSPECT_SCAN_TIMEOUT_MS = 240_000;
const PROSPECT_SCAN_LIMITS = { account: 10, ip: 20, windowMs: 60 * 60 * 1000 };
const PROSPECT_SCAN_RATE_ACTION = 'admin-prospect-scan';

interface RouterDeps extends AdminAccessDeps, ProspectDeps {
  readonly requestRateLimiter: RequestRateLimiter;
  readonly egress: EgressLocationMonitor;
  readonly timeoutMs?: number;
}

function requestAbortSignal(res: Response, timeoutMs: number) {
  const client = new AbortController();
  const close = () => {
    if (!res.writableFinished) client.abort();
  };
  res.once('close', close);
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([client.signal, deadline]);
  // A test fetcher or egress lookup can ignore cancellation. Stop waiting for
  // it as well as signalling the underlying work.
  let onAbort: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return {
    signal,
    aborted,
    deadline,
    dispose() {
      signal.removeEventListener('abort', onAbort);
      res.off('close', close);
    },
  };
}

function isCancellation(error: unknown, signal: AbortSignal): boolean {
  return (
    error === signal.reason ||
    (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
  );
}

async function scan(
  deps: RouterDeps,
  body: z.infer<typeof bodySchema>,
  language: string | undefined,
  signal: AbortSignal,
) {
  const selected = await chosenOrSuggestedEgress(
    deps.egress,
    body.egressLocation,
    { domain: body.url, region: null },
    language,
  );
  signal.throwIfAborted();
  const egress = await resolveLaunchEgressLocation(deps.egress, selected);
  return runProspectScan(
    deps,
    { origin: body.url, brand: body.brand, aiLanguage: body.aiLanguage, egress },
    signal,
  );
}

/** Mounts the preview alongside the other routes hidden from non-admins. */
export function prospectRouter(deps: RouterDeps): Router {
  const router = Router();
  // One app serves this process. A single slot bounds concurrent crawl and AI spend.
  let busy = false;
  router.post(PROSPECT_SCAN_PATH, async (req, res, next) => {
    const account = await adminAccountId(deps, req);
    // Fall through so a refusal is indistinguishable from an unknown route.
    if (account === null) return next();
    res.setHeader('Cache-Control', 'private, no-store');
    const body = parseInput(bodySchema, req.body ?? {});
    if (busy) throw conflict('PROSPECT_SCAN_BUSY', 'A prospect scan is already running.');
    if (res.destroyed) return;
    // Charge admitted attempts only, before any egress lookup or provider work.
    deps.requestRateLimiter.assertAllowedAll(
      accountAndIpRules(
        PROSPECT_SCAN_RATE_ACTION,
        account,
        req.ip ?? 'unknown',
        PROSPECT_SCAN_LIMITS,
      ),
    );
    const abort = requestAbortSignal(res, deps.timeoutMs ?? PROSPECT_SCAN_TIMEOUT_MS);
    busy = true;
    try {
      const work = scan(deps, body, req.get('accept-language'), abort.signal);
      // When the deadline or a disconnect wins the race below, nobody awaits
      // `work` any more; this branch keeps its later rejection from becoming an
      // unhandled one (which would take the whole API process down) and still
      // records a failure that was not just the cancellation itself.
      work.catch((error: unknown) => {
        if (abort.signal.aborted && !isCancellation(error, abort.signal)) {
          deps.worker.logger.warn('prospect scan failed after it was abandoned', {
            hostname: new URL(body.url).hostname,
          });
        }
      });
      const result = await Promise.race([work, abort.aborted]);
      if (!res.destroyed) sendOk(res, result);
    } catch (error) {
      if (res.destroyed) return;
      if (abort.deadline.aborted)
        throw new ApiError(504, 'PROSPECT_SCAN_TIMEOUT', 'The prospect scan timed out.');
      throw error;
    } finally {
      busy = false;
      abort.dispose();
    }
  });
  return router;
}
