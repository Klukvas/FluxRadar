import { describe, expect, it } from 'vitest';

import {
  diffRun,
  historyFindings,
  structuredDataFindings,
  ttfbBaseline,
  ttfbFinding,
} from './diff.ts';
import { HEALTH_KIND_SEVERITY, type HealthFindingDetail } from './finding-kinds.ts';
import {
  RECOVERED_TTFB_MS,
  TTFB_OPEN_FACTOR,
  TTFB_OPEN_MIN_MS,
  TTFB_RECOVERY_FACTOR,
  subjectRechecked,
  type HealthRunStatus,
  type HealthSummary,
  type RunWithFindings,
} from './summary.ts';
import { HOME, healthPage, healthSummary } from './test-support.ts';

const PAGE = 'https://smile.example/implants';
const ROBOTS: HealthFindingDetail = {
  kind: 'robots-blocks-ai',
  agents: ['OAI-SearchBot'],
  purposes: ['search'],
};
const DOWN: HealthFindingDetail = { kind: 'site-unavailable', httpStatus: 503, reason: 'http-5xx' };
const PAGE_RULE: HealthFindingDetail = { kind: 'page-rule', ruleId: 'missing-title', url: PAGE };

let sequence = 0;

function run(
  status: HealthRunStatus,
  findings: Readonly<Record<string, HealthFindingDetail>>,
  summary: Partial<HealthSummary> = {},
): RunWithFindings {
  sequence += 1;
  return {
    run: {
      id: `run-${String(sequence)}`,
      status,
      summary: healthSummary({
        pages: [healthPage(HOME), healthPage(PAGE)],
        ...(status === 'unreachable'
          ? { reachable: false, homeTtfbMs: null, aiCrawlers: unavailableRobots() }
          : {}),
        ...summary,
      }),
      finishedAt: new Date(Date.UTC(2027, 0, sequence)),
    },
    findings: new Map(
      Object.entries(findings).map(([fingerprint, detail]) => [
        fingerprint,
        { severity: HEALTH_KIND_SEVERITY[detail.kind], detail },
      ]),
    ),
  };
}

function unavailableRobots(): HealthSummary['aiCrawlers'] {
  return { status: 'robots-unavailable', blocked: [], trainingOnlyBlocked: [] };
}

function pick(diff: ReturnType<typeof diffRun>) {
  return {
    opened: diff.opened,
    kept: diff.kept,
    resolved: diff.resolved,
    retired: diff.retired,
    returned: diff.returned,
  };
}

interface Picked {
  readonly opened: readonly string[];
  readonly kept: readonly string[];
  readonly resolved: readonly string[];
  readonly retired: readonly string[];
  readonly returned: readonly string[];
}

const none: Picked = { opened: [], kept: [], resolved: [], retired: [], returned: [] };

describe('diffRun', () => {
  it.each<[string, () => RunWithFindings[], RunWithFindings, Picked]>([
    [
      'opens a new finding',
      () => [],
      run('completed', { robots: ROBOTS }),
      { ...none, opened: ['robots'] },
    ],
    [
      'keeps one seen again',
      () => [run('completed', { robots: ROBOTS })],
      run('completed', { robots: ROBOTS }),
      { ...none, kept: ['robots'] },
    ],
    [
      'resolves one re-checked and gone',
      () => [run('completed', { robots: ROBOTS })],
      run('completed', {}),
      { ...none, resolved: ['robots'] },
    ],
    [
      'does not resolve one that was not re-checked (robots unreadable)',
      () => [run('completed', { robots: ROBOTS })],
      run('partial', {}, { aiCrawlers: unavailableRobots() }),
      none,
    ],
    [
      'an unreachable run resolves nothing but unavailability',
      () => [run('completed', { robots: ROBOTS, page: PAGE_RULE })],
      run('unreachable', { down: DOWN }),
      { ...none, opened: ['down'] },
    ],
    [
      'the next reachable run resolves the unavailability',
      () => [run('unreachable', { down: DOWN })],
      run('completed', {}),
      { ...none, resolved: ['down'] },
    ],
    [
      'returned: opened again after it was resolved once',
      () => [run('completed', { robots: ROBOTS }), run('completed', {})],
      run('completed', { robots: ROBOTS }),
      { ...none, opened: ['robots'], returned: ['robots'] },
    ],
    [
      'retires a page finding whose page left the key-page set',
      () => [run('completed', { page: PAGE_RULE })],
      run('completed', {}, { pages: [healthPage(HOME)], retiredPages: [PAGE] }),
      { ...none, retired: ['page'] },
    ],
    [
      'a page that left the set but was still read OK this week is retired, not fixed',
      () => [run('completed', { page: PAGE_RULE })],
      run('completed', {}, { retiredPages: [PAGE] }),
      { ...none, retired: ['page'] },
    ],
    [
      'retires a page finding whose page answers 404',
      () => [run('completed', { page: PAGE_RULE })],
      run(
        'completed',
        {},
        { pages: [healthPage(HOME), healthPage(PAGE, { status: 404, isHtml: false })] },
      ),
      { ...none, retired: ['page'] },
    ],
    [
      'a retired episode is not "returned" when the page finding shows up again',
      () => [
        run('completed', { page: PAGE_RULE }),
        run('completed', {}, { pages: [healthPage(HOME)], retiredPages: [PAGE] }),
      ],
      run('completed', { page: PAGE_RULE }),
      { ...none, opened: ['page'] },
    ],
  ])('%s', (_label, previous, current, expected) => {
    expect(pick(diffRun(previous(), current))).toEqual(expected);
  });
});

describe('subjectRechecked: a retired page is not re-checked', () => {
  it('a page read OK is re-checked only while it is a key page', () => {
    const readOk = healthSummary({ pages: [healthPage(HOME), healthPage(PAGE)] });
    expect(subjectRechecked(PAGE_RULE, { status: 'completed', summary: readOk })).toBe(true);
    expect(
      subjectRechecked(PAGE_RULE, {
        status: 'completed',
        summary: { ...readOk, retiredPages: [PAGE] },
      }),
    ).toBe(false);
  });
});

describe('slow response: needs 3 measured runs and the 800 ms floor', () => {
  const measured = (ms: number) => run('completed', {}, { homeTtfbMs: ms });

  it('keeps the opening and recovery constants side by side', () => {
    expect([TTFB_OPEN_MIN_MS, TTFB_OPEN_FACTOR, RECOVERED_TTFB_MS, TTFB_RECOVERY_FACTOR]).toEqual([
      800, 1.5, 700, 1.3,
    ]);
  });

  it.each([
    ['two runs are not a baseline', [300, 300], 2000, false],
    ['three runs are', [300, 300, 300], 2000, true],
    ['not above 800 ms', [300, 300, 300], 800, false],
    ['not above 1.5 times the median', [600, 600, 600], 880, false],
    ['above both', [500, 500, 500], 900, true],
    ['only the last 4 runs count', [3000, 3000, 300, 300, 300, 300], 900, true],
  ])('%s', (_label, history, now, opens) => {
    const finding = ttfbFinding(
      healthSummary({ homeTtfbMs: now }),
      ttfbBaseline(history.map(measured)),
    );
    expect(finding !== null).toBe(opens);
  });

  it('records the median and the place it was measured from', () => {
    expect(
      ttfbFinding(
        healthSummary({ homeTtfbMs: 1200, egressLocation: 'Ukraine, Kyiv' }),
        ttfbBaseline([400, 500, 600, 450].map(measured)),
      ),
    ).toEqual({
      kind: 'ttfb-regressed',
      ttfbMs: 1200,
      medianMs: 475,
      baselineRuns: 4,
      egressLocation: 'Ukraine, Kyiv',
    });
  });

  it('closes against the OPENING median, not the drifting one', () => {
    const opening: HealthFindingDetail = {
      kind: 'ttfb-regressed',
      ttfbMs: 1200,
      medianMs: 400,
      baselineRuns: 3,
      egressLocation: 'Ukraine, Kyiv',
    };
    const later: HealthFindingDetail = { ...opening, ttfbMs: 1300, medianMs: 1000 };
    const history = [run('completed', { slow: opening }), run('completed', { slow: later })];
    // 750 ms is under 1.3 × 1000 (the drifted median) but over 700 ms and 1.3 × 400.
    expect(pick(diffRun(history, run('completed', {}, { homeTtfbMs: 750 })))).toEqual(none);
    expect(pick(diffRun(history, run('completed', {}, { homeTtfbMs: 520 })))).toEqual({
      ...none,
      resolved: ['slow'],
    });
  });
});

describe('structured data: gone vs never present', () => {
  const withTypes = (types: string[]) =>
    healthSummary({ pages: [healthPage(HOME, { structuredDataTypes: types })] });

  it('raises a page whose markup is gone', () => {
    expect(structuredDataFindings(withTypes([]), [withTypes(['Dentist'])])).toEqual([
      { kind: 'structured-data-missing', url: HOME, previousTypes: ['Dentist'] },
    ]);
  });

  it('says nothing for a page that never had markup, or was not read now', () => {
    expect(structuredDataFindings(withTypes([]), [withTypes([])])).toEqual([]);
    expect(
      structuredDataFindings(
        healthSummary({ pages: [healthPage(HOME, { status: 503, isHtml: false })] }),
        [withTypes(['Dentist'])],
      ),
    ).toEqual([]);
  });

  it('compares a page with the latest run that read THAT page as HTML 200, not with the newest run', () => {
    const about = 'https://example.com/about';
    const aboutWith = (types: string[]) =>
      healthSummary({ pages: [healthPage(about, { structuredDataTypes: types })] });
    const homeOnly = withTypes(['Dentist']);
    const aboutDown = healthSummary({
      pages: [healthPage(about, { status: 503, isHtml: false })],
    });
    const now = healthSummary({
      pages: [healthPage(HOME, { structuredDataTypes: ['Dentist'] }), healthPage(about)],
    });
    // Newest first: the last run did not read /about, the one before got a 503, the one before had markup.
    expect(structuredDataFindings(now, [homeOnly, aboutDown, aboutWith(['FAQPage'])])).toEqual([
      { kind: 'structured-data-missing', url: about, previousTypes: ['FAQPage'] },
    ]);
    // The latest run that read it fine had none: it never lost any.
    expect(structuredDataFindings(now, [aboutWith([]), aboutWith(['FAQPage'])])).toEqual([]);
    expect(structuredDataFindings(now, [homeOnly, aboutDown])).toEqual([]);
  });

  it('compares with the last readable run and asks nothing of an unreadable one', () => {
    const previous = [
      run('completed', {}, { pages: [healthPage(HOME, { structuredDataTypes: ['Dentist'] })] }),
      run('unreachable', { down: DOWN }),
    ];
    expect(historyFindings({ status: 'completed', summary: withTypes([]) }, previous)).toEqual([
      { kind: 'structured-data-missing', url: HOME, previousTypes: ['Dentist'] },
    ]);
    expect(historyFindings({ status: 'unreachable', summary: withTypes([]) }, previous)).toEqual(
      [],
    );
  });
});
