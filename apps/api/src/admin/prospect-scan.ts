// The prospect scan itself: a Free check of a prospect's homepage plus the Free
// AI answer, built entirely in memory for the owner's outreach evidence.
//
// It reuses the Free pipeline piece by piece — the homepage read, the Free rule
// set and the Free GEO preview — but none of the persistence around it. No Scan,
// Job or module row exists, so nothing can appear in a customer account; no
// FreeCheckClaim is written, so the prospect keeps their own one-time Free
// check; and the AI consent is the owner's, built here for this one run and
// never stored as the prospect's. The one row it does write is the egress byte
// count (CrawlEgressLocationUsage, via readFreeHomepage): proxy traffic is spent
// either way, and that ledger is per location, not per account.

import { randomUUID } from 'node:crypto';
import {
  AiQuotaTracker,
  CURRENT_AI_PROCESSING_NOTICE_VERSION,
  type AiProvider,
  type GeoMentionSignals,
  type GeoAnswerEvaluation,
  type GeoAnswerLanguage,
} from '@fluxradar/ai';
import { ruleById } from '@fluxradar/contracts';
import { createSiteContext, type SiteContext, type IssueCandidate } from '@fluxradar/rules';

import type { WorkerDeps } from '../orchestrator/deps.ts';
import { runFreeCheck } from '../orchestrator/free-check.ts';
import { runFreeGeoPreview, type FreeGeoPreviewResult } from '../orchestrator/free-geo.ts';
import { buildScanEvidence } from '../orchestrator/geo-evidence.ts';
import { readFreeHomepage } from '../orchestrator/homepage-read.ts';
import { freeScanScope } from '../scans/free-scan-scope.ts';
import { scopeWithEgressLocation, type LaunchEgress } from '../scans/launch-egress.ts';

/** Worker facilities shared with the Free check, plus a scan-independent provider factory. */
export interface ProspectDeps {
  readonly worker: WorkerDeps;
  readonly createProvider: (brand: string, hostname: string) => AiProvider;
}

/** Validated operator input with its checked launch location. */
export interface ProspectScanInput {
  readonly origin: string;
  readonly brand?: string | undefined;
  readonly aiLanguage: GeoAnswerLanguage;
  readonly egress: LaunchEgress;
}

/** Homepage evidence and localizable messages for one Free rule. */
export interface ProspectFinding extends Pick<
  IssueCandidate,
  'ruleId' | 'severity' | 'targetUrl' | 'evidenceType' | 'evidenceExcerpt' | 'recommendation'
> {
  readonly title: string;
  readonly messages: NonNullable<IssueCandidate['messages']> | null;
}

interface GeoStatus {
  readonly status: string;
  readonly statusReason: string | null;
  readonly noticeVersion: string;
}

interface GeoAnswer extends GeoStatus {
  readonly kind: 'asked';
  readonly question: string;
  readonly promptText: string;
  readonly promptVersion: string;
  readonly aiRequestKey: string;
  readonly provider: string;
  readonly modelId: string;
  readonly apiVersion: string;
  readonly requestId: string;
  readonly answeredAt: string;
  readonly createdAt: string;
  readonly answerText: string;
  readonly citations: readonly string[];
  readonly finishReason: string;
  readonly mention: GeoMentionSignals | null;
  readonly evaluation: (GeoAnswerEvaluation & { readonly detail: null }) | null;
}

/** Either the exact provider exchange or the reason no answer is available. */
export type ProspectGeo = GeoAnswer | (GeoStatus & { readonly kind: 'skipped' | 'unavailable' });

/** The evidence returned directly to the operator while no scan row exists. */
export interface ProspectScanResult {
  readonly origin: string;
  readonly brand: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly egressLocation: string | null;
  readonly homepage: {
    readonly read: boolean;
    readonly reason: string | null;
    readonly finalUrl: string | null;
    readonly httpStatus: number | null;
  };
  readonly findings: readonly ProspectFinding[];
  readonly geo: ProspectGeo;
}

const NOTICE_VERSION = CURRENT_AI_PROCESSING_NOTICE_VERSION;

function geoEvidence(preview: FreeGeoPreviewResult): ProspectGeo {
  if (preview.kind === 'skipped')
    return {
      kind: 'skipped',
      status: 'NotApplicable',
      statusReason: preview.reason,
      noticeVersion: NOTICE_VERSION,
    };
  const { geo } = preview;
  const answer = geo.responses[0];
  if (!answer) {
    const first = geo.outcomes[0];
    return {
      kind: 'unavailable',
      status: geo.status,
      statusReason: first?.kind === 'unavailable' ? first.reason : geo.statusReason,
      noticeVersion: NOTICE_VERSION,
    };
  }
  const { response, request, aiRequestKey } = answer;
  const evaluation = geo.answerEvaluations.get(aiRequestKey);
  return {
    kind: 'asked',
    status: geo.status,
    statusReason: geo.statusReason,
    noticeVersion: NOTICE_VERSION,
    question: request.question,
    promptText: answer.promptText,
    promptVersion: request.promptVersion,
    aiRequestKey,
    provider: response.provider,
    modelId: response.modelId,
    apiVersion: response.apiVersion,
    requestId: response.requestId,
    createdAt: response.createdAt,
    answeredAt: response.createdAt,
    answerText: response.rawText,
    citations: response.citations,
    finishReason: response.finishReason,
    mention: geo.mentions.get(aiRequestKey) ?? null,
    // A failed evaluator can carry a transport diagnostic. Only its reason belongs in the record.
    evaluation: evaluation ? { ...evaluation, detail: null } : null,
  };
}

function findingsFrom(ctx: SiteContext): readonly ProspectFinding[] {
  return runFreeCheck(ctx).findings.map(
    ({ ruleId, severity, targetUrl, evidenceType, evidenceExcerpt, recommendation, messages }) => ({
      ruleId,
      title: ruleById(ruleId)?.title ?? ruleId,
      severity,
      targetUrl,
      evidenceType,
      evidenceExcerpt,
      recommendation,
      messages: messages ?? null,
    }),
  );
}

async function askGeo(
  deps: ProspectDeps,
  input: ProspectScanInput,
  ctx: SiteContext,
  brand: string,
  hostname: string,
  signal: AbortSignal,
): Promise<FreeGeoPreviewResult> {
  // The operator authorizes this one preview. Build consent in process so no
  // customer consent or scan row survives it. The provider verifies ownership
  // by comparing scanId and consent.scanId, so both use the same synthetic ID.
  const scanId = 'prospect-' + randomUUID();
  return runFreeGeoPreview({
    scanId,
    brand,
    siteOrigin: input.origin,
    siteHostname: hostname,
    language: input.aiLanguage,
    explicitLanguage: true,
    facts: {
      consent: { scanId, providers: ['anthropic'], noticeVersion: NOTICE_VERSION },
      alreadyRequested: false,
      allowlistedOrigin: false,
    },
    buildEvidence: () =>
      buildScanEvidence(
        ctx,
        {
          name: brand,
          region: null,
          industry: null,
          language: null,
          offerings: null,
          targetAudience: null,
          targetLanguages: null,
          businessDescription: null,
        },
        hostname,
      ),
    provider: deps.createProvider(brand, hostname),
    quota: AiQuotaTracker.forPlan('Free'),
    signal,
  });
}

function logProviderResponses(
  deps: ProspectDeps,
  preview: FreeGeoPreviewResult,
  hostname: string,
  egressLocation: string | null,
): void {
  if (preview.kind === 'asked') {
    for (const outcome of [...preview.geo.responses, ...preview.geo.evaluationOutcomes]) {
      if (outcome.kind !== 'response') continue;
      const { requestId, modelId, createdAt, usage } = outcome.response;
      deps.worker.logger.info('prospect scan provider response', {
        hostname,
        egressLocation,
        aiRequestKey: outcome.aiRequestKey,
        requestId,
        modelId,
        createdAt,
        usage,
      });
    }
  }
}

/** Runs the Free homepage rules and preview without claiming the prospect domain. */
export async function runProspectScan(
  deps: ProspectDeps,
  input: ProspectScanInput,
  signal: AbortSignal,
): Promise<ProspectScanResult> {
  const { origin, egress } = input;
  const hostname = new URL(origin).hostname;
  const brand = input.brand ?? hostname;
  const now = deps.worker.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const egressLocation = egress.location?.location.id ?? null;
  signal.throwIfAborted();
  const read = await readFreeHomepage(
    deps.worker,
    origin,
    scopeWithEgressLocation(freeScanScope(), egress),
    signal,
  );
  signal.throwIfAborted();
  const page = read.crawl.pages[0];
  const homepage = {
    read: read.isRead,
    reason: read.isRead ? null : read.unreadReason,
    finalUrl: page?.finalUrl ?? null,
    httpStatus: page?.status || null,
  };
  const base = { origin, brand, startedAt, egressLocation, homepage };
  if (!read.isRead)
    return {
      ...base,
      finishedAt: now().toISOString(),
      findings: [],
      geo: {
        kind: 'skipped',
        status: 'NotApplicable',
        statusReason: read.unreadReason,
        noticeVersion: NOTICE_VERSION,
      },
    };

  const ctx = createSiteContext({ origin, crawl: read.crawl, plan: 'Free' });
  const findings = findingsFrom(ctx);
  const preview = await askGeo(deps, input, ctx, brand, hostname, signal);
  logProviderResponses(deps, preview, hostname, egressLocation);
  signal.throwIfAborted();
  return { ...base, finishedAt: now().toISOString(), findings, geo: geoEvidence(preview) };
}
