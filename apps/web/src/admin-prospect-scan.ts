// Check the response before drawing it: the dashboard and API can be deployed
// separately, and a partial record would misrepresent the evidence being copied.

import { isListOf, isShape } from './admin-stats';
import { ApiRequestError, apiRequest } from './api';

/** Owner-only endpoint used by the dashboard. */
export const PROSPECT_SCAN_PATH = '/admin/prospect-scan';

const text = (value: unknown): value is string => typeof value === 'string';
const optionalText = (value: unknown) => value === null || text(value);
interface Finding {
  readonly title: string;
  readonly ruleId: string;
  readonly severity: string | null;
  readonly targetUrl: string;
  readonly evidenceType: string;
  readonly evidenceExcerpt: string;
  readonly recommendation: string;
  readonly messages: unknown;
}
interface GeoStatus {
  readonly kind: 'asked' | 'skipped' | 'unavailable';
  readonly status: string;
  readonly statusReason: string | null;
  readonly noticeVersion: string;
}
interface Answer extends GeoStatus {
  readonly kind: 'asked';
  readonly question: string;
  readonly promptText: string;
  readonly answerText: string;
  readonly createdAt: string;
  readonly answeredAt: string;
  readonly provider: string;
  readonly modelId: string;
  readonly requestId: string;
  readonly apiVersion: string;
  readonly finishReason: string;
  readonly promptVersion: string;
  readonly aiRequestKey: string;
  readonly citations: readonly string[];
  readonly mention: { readonly brand: string; readonly domain: string } | null;
  readonly evaluation: unknown;
}
type Geo = Answer | (GeoStatus & { readonly kind: 'skipped' | 'unavailable' });
/** Evidence fields the result view and its text export consume. */
export interface ProspectResult {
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
  readonly findings: readonly Finding[];
  readonly geo: Geo;
}
function isFinding(value: unknown): value is Finding {
  return (
    isShape(value) &&
    ['ruleId', 'title', 'targetUrl', 'evidenceType', 'evidenceExcerpt', 'recommendation'].every(
      (k) => text(value[k]),
    ) &&
    optionalText(value.severity) &&
    (value.messages === null || isShape(value.messages))
  );
}
function isGeo(value: unknown): value is Geo {
  if (
    !isShape(value) ||
    !text(value.status) ||
    !optionalText(value.statusReason) ||
    !text(value.noticeVersion)
  )
    return false;
  if (value.kind !== 'asked') return value.kind === 'skipped' || value.kind === 'unavailable';
  return (
    [
      'question',
      'promptText',
      'answerText',
      'createdAt',
      'answeredAt',
      'provider',
      'modelId',
      'requestId',
      'apiVersion',
      'finishReason',
      'promptVersion',
      'aiRequestKey',
    ].every((k) => text(value[k])) &&
    isListOf(value.citations, text) &&
    (value.mention === null ||
      (isShape(value.mention) && text(value.mention.brand) && text(value.mention.domain))) &&
    (value.evaluation === null || isShape(value.evaluation))
  );
}
/** Checks the complete evidence shape before exposing it to the result view. */
export function isProspectResult(value: unknown): value is ProspectResult {
  if (!isShape(value) || !isShape(value.homepage)) return false;
  const h = value.homepage;
  return (
    ['origin', 'brand', 'startedAt', 'finishedAt'].every((k) => text(value[k])) &&
    optionalText(value.egressLocation) &&
    typeof h.read === 'boolean' &&
    optionalText(h.reason) &&
    optionalText(h.finalUrl) &&
    (h.httpStatus === null || typeof h.httpStatus === 'number') &&
    isListOf(value.findings, isFinding) &&
    isGeo(value.geo)
  );
}

/** Returns null when the route is hidden and preserves other API errors for the form. */
export async function scanProspect(
  input: {
    readonly url: string;
    readonly brand?: string;
    readonly aiLanguage: 'en' | 'uk' | 'ru';
    /** Absent lets the server pick the location suggested for the site. */
    readonly egressLocation?: string;
  },
  signal: AbortSignal,
): Promise<ProspectResult | null> {
  try {
    const data = await apiRequest<unknown>(PROSPECT_SCAN_PATH, {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    });
    if (!isProspectResult(data)) throw new Error('Unexpected prospect scan response.');
    return data;
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return null;
    if (error instanceof ApiRequestError && error.status >= 200 && error.status < 300)
      throw new Error('Unexpected prospect scan response.', { cause: error });
    throw error;
  }
}

function mentionText(signal: string | undefined): string {
  if (signal === 'mentioned') return 'yes';
  if (signal === 'not-mentioned') return 'no';
  return signal?.replaceAll('-', ' ') ?? 'unknown';
}

/** The portable evidence record, with line breaks in the provider exchange preserved. */
export function formatProspectResult(result: ProspectResult): string {
  const { homepage, geo } = result;
  const lines = [
    `Prospect scan — ${result.brand} (${result.origin})`,
    `Checked: ${result.finishedAt} · egress ${result.egressLocation ?? 'direct'} · homepage ${homepage.finalUrl ?? result.origin}` +
      (homepage.httpStatus === null ? '' : ` HTTP ${homepage.httpStatus}`) +
      (homepage.read ? '' : ` (unread: ${homepage.reason ?? 'unknown'})`),
    '',
    `Findings (${result.findings.length}):`,
  ];
  for (const [index, item] of result.findings.entries()) {
    lines.push(
      `${index + 1}. [${item.severity ?? 'informational'}] ${item.title} — ${item.targetUrl}`,
      `   Evidence: ${item.evidenceExcerpt}`,
      `   Fix: ${item.recommendation}`,
    );
  }
  lines.push('');
  if (geo.kind === 'asked') {
    lines.push(
      `AI visibility (provider ${geo.provider}, model ${geo.modelId}, answered ${geo.answeredAt}, request ${geo.requestId}, prompt version ${geo.promptVersion}, key ${geo.aiRequestKey}, notice ${geo.noticeVersion})`,
      `Question: ${geo.question}`,
      'Prompt sent:',
      geo.promptText,
      'Answer:',
      geo.answerText,
      `Mentioned brand: ${mentionText(geo.mention?.brand)} · domain: ${mentionText(geo.mention?.domain)}`,
    );
    if (geo.citations.length) lines.push('Citations:', ...geo.citations);
  } else {
    lines.push(
      `AI visibility ${geo.kind}: ${geo.statusReason ?? geo.status} (notice ${geo.noticeVersion})`,
    );
  }
  return lines.join('\n');
}
