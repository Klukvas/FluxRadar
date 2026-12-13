import { CURRENT_AI_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { expect, it, vi } from 'vitest';
import { createPrismaClient } from '../db.ts';
import { silentLogger } from '../http/logger.ts';
import { createDefaultAiProvider } from '../orchestrator/geo.ts';
import { createEgressLocationMonitor } from '../integrations/crawl-egress-monitor.ts';
import { resolveLaunchEgressLocation } from '../scans/launch-egress.ts';
import { prospectHomepage } from '../test-utils/prospect-homepage.ts';
import { runProspectScan } from './prospect-scan.ts';

const egress = await resolveLaunchEgressLocation(
  createEgressLocationMonitor({ locations: [], logger: silentLogger }),
  undefined,
);
it('returns the exact provider exchange alongside the homepage findings', async () => {
  const prisma = createPrismaClient('postgresql://unused@localhost/unused');
  const provider = createDefaultAiProvider('Bike repair', 'bikes.example');
  const send = vi.spyOn(provider, 'send');
  try {
    const result = await runProspectScan(
      {
        worker: {
          prisma,
          logger: silentLogger,
          createAiProvider: () => provider,
          egressLocations: [],
          crawl: { fetcher: prospectHomepage },
        },
        createProvider: () => provider,
      },
      { origin: 'https://bikes.example', brand: 'Bike repair', aiLanguage: 'uk', egress },
      new AbortController().signal,
    );
    expect(result.homepage).toMatchObject({ read: true, httpStatus: 200 });
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          evidenceExcerpt: expect.any(String),
          messages: expect.any(Object),
        }),
      ]),
    );
    const [request, promptText] = send.mock.calls[0]!;
    expect(request.scanId).toMatch(/^prospect-/);
    const response = await send.mock.results[0]!.value;
    expect(result.geo).toMatchObject({
      kind: 'asked',
      promptText,
      promptVersion: request.promptVersion,
      question: request.question,
      noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      aiRequestKey: expect.any(String),
      provider: response.provider,
      modelId: response.modelId,
      requestId: response.requestId,
      createdAt: response.createdAt,
      answerText: response.rawText,
      evaluation: expect.any(Object),
    });
  } finally {
    await prisma.$disconnect();
  }
});

it('stops after an interrupted homepage read without starting a provider', async () => {
  const prisma = createPrismaClient('postgresql://unused@localhost/unused');
  const controller = new AbortController();
  const provider = vi.fn(() => {
    throw Error('unexpected provider');
  });
  try {
    await expect(
      runProspectScan(
        {
          worker: {
            prisma,
            logger: silentLogger,
            createAiProvider: provider,
            egressLocations: [],
            crawl: {
              fetcher: async (url) => {
                controller.abort();
                return prospectHomepage(url);
              },
            },
          },
          createProvider: provider,
        },
        { origin: 'https://example.com', aiLanguage: 'en', egress },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(provider).not.toHaveBeenCalled();
  } finally {
    await prisma.$disconnect();
  }
});
