import { describe, expect, it, vi } from 'vitest';

import {
  PERPLEXITY_AGENT_DEFAULT_ENDPOINT,
  PERPLEXITY_AGENT_DEFAULT_MODEL,
  PerplexityAgentProvider,
} from './perplexity-agent-provider.js';
import { validateNormalizedResponse } from './response-contract.js';
import { makeRequest } from './testing/harness.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The caps monitoring sets for a Perplexity answer (PLAN-5 section 5a). */
const MONITORING_CAPS = {
  maxInputTokens: 1500,
  maxOutputTokens: 1000,
  maxReasoningUnits: 0,
  maxSearchUnits: 2,
  maxSearchContentTokens: 4000,
} as const;

function monitoringRequest() {
  return makeRequest({ provider: 'perplexity', webSearch: true, caps: MONITORING_CAPS });
}

function answer(overrides: Record<string, unknown> = {}) {
  return {
    id: 'resp-1',
    created_at: 1_790_000_200,
    model: 'perplexity/sonar',
    object: 'response',
    status: 'completed',
    output: [
      {
        type: 'search_results',
        results: [
          { id: 1, title: 'Pricing', url: 'https://fluxradar.test/pricing' },
          { id: 2, title: 'Docs', url: 'https://fluxradar.test/docs' },
        ],
      },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'FluxRadar is one option [1].', annotations: [] }],
      },
    ],
    usage: {
      input_tokens: 9000,
      output_tokens: 60,
      total_tokens: 9060,
      tool_calls_details: { search_fast: { invocation: 1 } },
    },
    ...overrides,
  };
}

describe('PerplexityAgentProvider', () => {
  it('posts a bounded Agent API request: tool context limit, output limit and step cap', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(answer()));
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    await provider.send(monitoringRequest(), 'redacted prompt');

    expect(fetcher).toHaveBeenCalledWith(
      PERPLEXITY_AGENT_DEFAULT_ENDPOINT,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ authorization: 'Bearer pplx-key' }),
      }),
    );
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: PERPLEXITY_AGENT_DEFAULT_MODEL,
      input: 'redacted prompt',
      instructions: 'Answer factually. Cite sources when possible.',
      // L5: the 1,000 output limit, the 4,000-token context limit per invocation
      // and the search cap travel with the request.
      max_output_tokens: 1000,
      max_steps: 2,
      tools: [{ type: 'web_search', search_type: 'fast', max_tokens: 4000 }],
    });
    expect(body).not.toHaveProperty('effort');
  });

  it('reports usage.searchUnits = the invocations the answer made', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        answer({
          usage: {
            input_tokens: 19_000,
            output_tokens: 80,
            tool_calls_details: { search_fast: { invocation: 2 } },
          },
        }),
      ),
    );
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    const response = await provider.send(monitoringRequest(), 'prompt');

    expect(response.usage).toMatchObject({
      inputTokens: 19_000,
      outputTokens: 80,
      totalTokens: 19_080,
      searchUnits: 2,
    });
    expect(response.usageSource).toBe('provider');
    expect(
      validateNormalizedResponse(response, MONITORING_CAPS, { inputAllowanceTokens: 19_500 }),
    ).toEqual([]);
  });

  it('counts a search the usage block missed, so the cap still sees it', async () => {
    const searches = (n: number) =>
      Array.from({ length: n }, () => ({ type: 'search_results', results: [] }));
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        answer({
          output: [
            ...searches(3),
            { type: 'message', content: [{ type: 'output_text', text: 'Answer.' }] },
          ],
          usage: { input_tokens: 100, output_tokens: 10 },
        }),
      ),
    );
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    const response = await provider.send(monitoringRequest(), 'prompt');

    expect(response.usage.searchUnits).toBe(3);
    expect(validateNormalizedResponse(response, MONITORING_CAPS)).toEqual([
      'usage.searchUnits 3 exceeds cap 2',
    ]);
  });

  it('cites the answer annotations, else the pages the search returned', async () => {
    const withAnnotations = answer({
      output: [
        { type: 'search_results', results: [{ url: 'https://other.test/a' }] },
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: 'Text.',
              annotations: [
                { type: 'url_citation', url: 'https://cited.test/x' },
                { type: 'url_citation', url: 'https://cited.test/x' },
                { type: 'url_citation', url: 'javascript:alert(1)' },
              ],
            },
          ],
        },
      ],
    });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(withAnnotations))
      .mockResolvedValueOnce(jsonResponse(answer()));
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    const first = await provider.send(monitoringRequest(), 'prompt');
    const second = await provider.send(monitoringRequest(), 'prompt');

    expect(first.citations).toEqual(['https://cited.test/x']);
    expect(second.citations).toEqual([
      'https://fluxradar.test/pricing',
      'https://fluxradar.test/docs',
    ]);
  });

  it('sends no tool to a recall-only request', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(answer()));
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    await provider.send(makeRequest({ provider: 'perplexity' }), 'prompt');

    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty('tools');
    expect(body).toMatchObject({ max_tool_calls: 0 });
  });

  it('maps a refusal and an output-cap stop', async () => {
    const refusal = answer({
      output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No.' }] }],
    });
    const cut = answer({
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
    });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(refusal))
      .mockResolvedValueOnce(jsonResponse(cut));
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    expect((await provider.send(monitoringRequest(), 'p')).finishReason).toBe('safety');
    expect((await provider.send(monitoringRequest(), 'p')).finishReason).toBe('length');
  });

  it('reports a missing usage count as estimated, never as zero', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(answer({ usage: {} })));
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    const response = await provider.send(monitoringRequest(), 'prompt');

    expect(response.usageSource).toBe('estimated');
    expect(response.tokenizerVersion).toBeDefined();
  });

  it('treats a rejection as pre-billing and a 5xx or empty body as unavailable', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 400))
      .mockResolvedValueOnce(jsonResponse({}, 429))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse(answer({ output: [] })));
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    await expect(provider.send(monitoringRequest(), 'p')).rejects.toMatchObject({
      reason: 'Perplexity rejected the request',
    });
    await expect(provider.send(monitoringRequest(), 'p')).rejects.toMatchObject({
      reason: 'Perplexity HTTP 429',
    });
    await expect(provider.send(monitoringRequest(), 'p')).rejects.toMatchObject({
      reason: 'Perplexity HTTP 503',
    });
    await expect(provider.send(monitoringRequest(), 'p')).rejects.toMatchObject({
      reason: 'Perplexity returned no text content',
    });
  });

  it('refuses constrained output and a request for another provider before any call', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });

    await expect(
      provider.send(
        makeRequest({ provider: 'perplexity', responseSchema: { type: 'object' } }),
        'p',
      ),
    ).rejects.toMatchObject({
      reason: 'Perplexity adapter does not support constrained JSON output',
    });
    await expect(provider.send(makeRequest({ provider: 'openai' }), 'p')).rejects.toThrow(
      /perplexity agent adapter received openai request/,
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses an empty key and any endpoint that is not documented', () => {
    expect(() => new PerplexityAgentProvider({ apiKey: ' ' })).toThrow(/key is empty/);
    expect(
      () =>
        new PerplexityAgentProvider({ apiKey: 'k', endpointUrl: 'https://evil.example/v1/agent' }),
    ).toThrow(/not one of the documented endpoints/);
    expect(
      () =>
        new PerplexityAgentProvider({
          apiKey: 'k',
          endpointUrl: 'https://api.perplexity.ai/v1/responses',
        }),
    ).not.toThrow();
  });

  it('does not call the provider with an already cancelled signal', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const provider = new PerplexityAgentProvider({ apiKey: 'pplx-key', fetcher });
    const controller = new AbortController();
    controller.abort(new Error('worker stopping'));

    await expect(provider.send(monitoringRequest(), 'p', controller.signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
