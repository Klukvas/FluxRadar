// Perplexity Agent API adapter (raw `fetch`, no SDK) — used by monitoring.
//
// Sonar Chat Completions stopped on 2026-09-27 and `perplexity-provider.ts`
// still speaks that surface; one-time scans keep it until their own migration.
// Monitoring asks the Agent API instead.
//
// Read from https://docs.perplexity.ai/docs/agent-api/migrate-from-sonar/ on
// 2026-12-23:
//   • `POST https://api.perplexity.ai/v1/agent`; `/v1/responses` is the same
//     endpoint. `Authorization: Bearer <key>`.
//   • request: `model` (`perplexity/sonar`; a bare `sonar` is a 400), `input`,
//     `instructions`, `max_output_tokens` (was `max_tokens`), `max_steps`,
//     `tools: [{ type: 'web_search', search_type, max_tokens, max_tokens_per_page }]`.
//     `search_type: 'fast'` bills $0.001 per invocation, `'web'` $0.0025.
//   • response: `output[]` with `search_results` items (`results[]` of `title`,
//     `url`, …) and a `message` item whose `content[]` holds `output_text` parts
//     (`text`, `annotations`); `usage.input_tokens`, `usage.output_tokens`,
//     `usage.tool_calls_details.<tool>.invocation`.
//
// What this adapter does NOT paper over:
//   1. The docs do not say that `max_steps` caps the number of searches, only
//      that it bounds multi-step search. It is sent as the request's search cap
//      and the count that comes back is still checked: an answer over the cap
//      fails the §5 contract, and the money for it is settled at its actual
//      cost by the spend guard. Refusal after the fact, not prevention.
//   2. `max_tokens` on the tool is the search context one invocation may add
//      (`caps.maxSearchContentTokens`); how Perplexity counts it per page is
//      their business, and what was billed is what comes back as usage.
//   3. Only the two documented endpoint paths are allowed, so no setting can
//      send customer context to a host nobody documented.
//
// An unreadable or rejecting endpoint is Unavailable, never an answer.

import type { AiRequestCapsShape } from '@fluxradar/contracts';

import { UnavailableError } from './errors.js';
import { capsFor, estimateTokens, TOKENIZER_VERSION } from './prompt-builder.js';
import {
  boundedCitations,
  capOutputText,
  DEFAULT_REQUEST_TIMEOUT_MS,
  httpFailure,
  isRecord,
  nonEmptyString,
  positiveCount,
  readJsonBody,
  reportedOrEstimated,
  requestSignal,
  SEARCH_REQUEST_TIMEOUT_MS,
  throwIfCancelled,
  transportFailureReason,
  usageSourceOf,
} from './provider-support.js';
import type { AiProvider, AiProviderConfig, AiRequest, NormalizedAiResponse } from './types.js';

export const PERPLEXITY_AGENT_DEFAULT_ENDPOINT = 'https://api.perplexity.ai/v1/agent';

/** The only URLs this adapter posts to: the Agent API path and its documented alias. */
export const PERPLEXITY_AGENT_ENDPOINTS: readonly string[] = [
  PERPLEXITY_AGENT_DEFAULT_ENDPOINT,
  'https://api.perplexity.ai/v1/responses',
];

/** A bare `sonar` is rejected by the Agent API; the model id carries its vendor. */
export const PERPLEXITY_AGENT_DEFAULT_MODEL = 'perplexity/sonar';

export interface PerplexityAgentProviderOptions {
  readonly apiKey: string;
  readonly modelId?: string;
  readonly apiVersion?: string;
  /** One of `PERPLEXITY_AGENT_ENDPOINTS`; anything else is refused. */
  readonly endpointUrl?: string;
  readonly timeoutMs?: number;
  readonly fetcher?: typeof fetch;
  readonly now?: () => Date;
}

interface AgentResponseBody {
  readonly id?: unknown;
  readonly created_at?: unknown;
  readonly model?: unknown;
  readonly status?: unknown;
  readonly incomplete_details?: unknown;
  readonly output?: unknown;
  readonly usage?: unknown;
}

interface ParsedOutput {
  readonly rawText: string;
  readonly annotationUrls: readonly string[];
  readonly resultUrls: readonly string[];
  readonly searchResultItems: number;
  readonly refused: boolean;
}

function urlOf(entry: unknown): string | undefined {
  return isRecord(entry) ? nonEmptyString(entry.url) : undefined;
}

function parseOutput(output: unknown): ParsedOutput {
  const texts: string[] = [];
  const annotationUrls: string[] = [];
  const resultUrls: string[] = [];
  let searchResultItems = 0;
  let refused = false;
  if (Array.isArray(output)) {
    for (const item of output) {
      if (!isRecord(item)) continue;
      if (item.type === 'search_results') {
        searchResultItems += 1;
        if (Array.isArray(item.results)) {
          for (const result of item.results) {
            const url = urlOf(result);
            if (url !== undefined) resultUrls.push(url);
          }
        }
        continue;
      }
      if (item.type !== 'message' || !Array.isArray(item.content)) continue;
      for (const part of item.content) {
        if (!isRecord(part)) continue;
        if (part.type === 'refusal') {
          refused = true;
          continue;
        }
        if (part.type !== 'output_text' || typeof part.text !== 'string') continue;
        texts.push(part.text);
        if (!Array.isArray(part.annotations)) continue;
        for (const annotation of part.annotations) {
          const url = urlOf(annotation);
          if (url !== undefined) annotationUrls.push(url);
        }
      }
    }
  }
  return { rawText: texts.join('\n'), annotationUrls, resultUrls, searchResultItems, refused };
}

/** Invocations the usage block reports, summed over every tool it lists. */
function reportedInvocations(usage: Record<string, unknown> | undefined): number {
  const details = usage?.tool_calls_details;
  if (!isRecord(details)) return 0;
  let total = 0;
  for (const entry of Object.values(details)) {
    if (isRecord(entry)) total += positiveCount(entry.invocation) ?? 0;
  }
  return total;
}

function providerCreatedAt(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function incompleteReason(details: unknown): string | undefined {
  return isRecord(details) ? nonEmptyString(details.reason) : undefined;
}

export class PerplexityAgentProvider implements AiProvider {
  readonly config: AiProviderConfig;
  private readonly apiKey: string;
  private readonly endpointUrl: string;
  private readonly fetcher: typeof fetch;
  private readonly now: () => Date;
  private readonly timeoutOverrideMs: number | undefined;

  constructor(options: PerplexityAgentProviderOptions) {
    if (options.apiKey.trim() === '') throw new Error('Perplexity API key is empty');
    const endpointUrl = options.endpointUrl ?? PERPLEXITY_AGENT_DEFAULT_ENDPOINT;
    if (!PERPLEXITY_AGENT_ENDPOINTS.includes(endpointUrl)) {
      throw new Error(
        `Perplexity endpoint "${endpointUrl}" is not one of the documented endpoints ` +
          `(${PERPLEXITY_AGENT_ENDPOINTS.join(', ')})`,
      );
    }
    this.apiKey = options.apiKey;
    this.endpointUrl = endpointUrl;
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? ((): Date => new Date());
    this.timeoutOverrideMs = options.timeoutMs;
    this.config = {
      provider: 'perplexity',
      apiVersion: options.apiVersion ?? 'v1',
      modelId: options.modelId ?? PERPLEXITY_AGENT_DEFAULT_MODEL,
      timeoutMs: options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      maxRetries: 1,
    };
  }

  private timeoutFor(request: AiRequest): number {
    if (this.timeoutOverrideMs !== undefined) return this.timeoutOverrideMs;
    return request.webSearch === true ? SEARCH_REQUEST_TIMEOUT_MS : DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private body(request: AiRequest, promptText: string, caps: AiRequestCapsShape): string {
    return JSON.stringify({
      model: this.config.modelId,
      instructions: request.systemInstructions,
      input: promptText,
      max_output_tokens: caps.maxOutputTokens,
      // Without the tool the request is recall-only, as at the other providers:
      // the `fast` effort would add its own search, and no `effort` is sent.
      ...(request.webSearch === true
        ? {
            max_steps: caps.maxSearchUnits,
            tools: [
              {
                type: 'web_search',
                search_type: 'fast',
                max_tokens: caps.maxSearchContentTokens,
              },
            ],
          }
        : { max_tool_calls: 0 }),
    });
  }

  async send(
    request: AiRequest,
    promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    if (request.provider !== 'perplexity') {
      throw new Error(`ai: perplexity agent adapter received ${request.provider} request`);
    }
    if (request.responseSchema !== undefined) {
      throw new UnavailableError('Perplexity adapter does not support constrained JSON output');
    }
    const caps = capsFor(request);
    throwIfCancelled(signal);
    let response: Response;
    try {
      response = await this.fetcher(this.endpointUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: this.body(request, promptText, caps),
        signal: requestSignal(this.timeoutFor(request), signal),
      });
    } catch (error) {
      throwIfCancelled(signal);
      throw new UnavailableError(transportFailureReason('Perplexity', error), { cause: error });
    }
    const payload = (await readJsonBody(response, signal)) as AgentResponseBody | null;
    if (!response.ok) {
      throw httpFailure('Perplexity', response.status);
    }
    if (payload === null) {
      throw new UnavailableError('Perplexity returned no readable body');
    }
    const parsed = parseOutput(payload.output);
    // A refusal carries no text by design; anything else without text is a failure.
    if (parsed.rawText === '' && !parsed.refused) {
      throw new UnavailableError('Perplexity returned no text content');
    }
    const usage = isRecord(payload.usage) ? payload.usage : undefined;
    const output = capOutputText(parsed.rawText, caps);
    const inputCount = reportedOrEstimated(usage?.input_tokens, estimateTokens(promptText));
    const outputCount = reportedOrEstimated(usage?.output_tokens, estimateTokens(output.text));
    const usageSource = usageSourceOf([inputCount, outputCount]);
    // The answer's own citations when it has them; otherwise the pages the
    // search returned, which its bracketed markers point into.
    const citations = boundedCitations(
      parsed.annotationUrls.length > 0 ? parsed.annotationUrls : parsed.resultUrls,
      caps,
    );
    // The larger of what usage reports and what the output shows: a search that
    // one of them missed must still be counted against the cap.
    const searchUnits = Math.max(reportedInvocations(usage), parsed.searchResultItems);
    const providerRequestId = nonEmptyString(payload.id);
    const hitOutputCap =
      payload.status === 'incomplete' &&
      incompleteReason(payload.incomplete_details) === 'max_output_tokens';
    return {
      provider: 'perplexity',
      apiVersion: this.config.apiVersion,
      modelId: nonEmptyString(payload.model) ?? this.config.modelId,
      requestId: providerRequestId ?? `local-${this.now().getTime()}`,
      requestIdSource: providerRequestId === undefined ? 'local' : 'provider',
      createdAt: providerCreatedAt(payload.created_at) ?? this.now().toISOString(),
      rawText: output.text,
      citations,
      usage: {
        inputTokens: inputCount.value,
        outputTokens: outputCount.value,
        totalTokens: inputCount.value + outputCount.value,
        // Not requested and not reported separately: output covers its reasoning.
        ...(request.webSearch === true ? { searchUnits } : {}),
        ...(citations.length === 0 ? {} : { citationUnits: citations.length }),
      },
      usageSource,
      ...(usageSource === 'estimated' ? { tokenizerVersion: TOKENIZER_VERSION } : {}),
      finishReason: parsed.refused
        ? 'safety'
        : output.truncated || hitOutputCap
          ? 'length'
          : 'stop',
    };
  }
}
