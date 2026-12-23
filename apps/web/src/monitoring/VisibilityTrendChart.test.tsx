import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { EngineOrHeadline, EngineTrendView, ModelChangeView } from './dashboard-api';
import { dashboardCopy } from './dashboard-copy';
import { axisWeeks, VisibilityTrendChart } from './VisibilityTrendChart';

const en = dashboardCopy.en;
const WEEKS = ['2027-W01', '2027-W02', '2027-W03', '2027-W04', '2027-W05'] as const;

function series(engine: EngineOrHeadline, shares: readonly (number | null)[]): EngineTrendView {
  return {
    engine,
    points: WEEKS.map((periodKey, index) => ({
      periodKey,
      share: shares[index] ?? null,
      answered: shares[index] === null ? 0 : 40,
    })),
    direction: 'stable',
    deltaPp: 1,
  };
}

const gemini: ModelChangeView = {
  engine: 'gemini',
  periodKey: '2027-W03',
  fromModelId: 'gemini-3.7-flash',
  toModelId: 'gemini-3.8-flash',
};

function renderChart(
  trend: readonly EngineTrendView[],
  options: { missingWeeks?: readonly string[]; modelChanges?: readonly ModelChangeView[] } = {},
) {
  return render(
    <VisibilityTrendChart
      language="en"
      copy={en}
      trend={trend}
      missingWeeks={options.missingWeeks ?? []}
      modelChanges={options.modelChanges ?? []}
    />,
  );
}

afterEach(cleanup);

describe('the weeks on the axis', () => {
  it('are every week any series or the gap list names, oldest first', () => {
    const weeks = axisWeeks([series('chatgpt', [0.1, 0.2])], ['2026-W52', '2027-W03']);
    expect(weeks).toEqual(['2026-W52', '2027-W01', '2027-W02', '2027-W03', '2027-W04', '2027-W05']);
  });
});

describe('the trend chart', () => {
  it('names each engine in the legend and writes dates on the axis', () => {
    const { container } = renderChart([
      series('headline', [0.3, 0.32, 0.35, 0.36, 0.4]),
      series('chatgpt', [0.2, 0.22, 0.25, 0.3, 0.3]),
      series('gemini', [0.1, 0.1, 0.12, 0.1, 0.1]),
    ]);
    const legend = container.querySelector('.trend__legend') as HTMLElement;
    expect(within(legend).getByText('ChatGPT + Perplexity')).toBeTruthy();
    expect(within(legend).getByText('ChatGPT')).toBeTruthy();
    expect(within(legend).getByText('Gemini')).toBeTruthy();
    const axisTexts = Array.from(container.querySelectorAll('svg text')).map(
      (text) => text.textContent,
    );
    // The Monday of each shown week, and the 0 to 100% scale.
    expect(axisTexts).toContain('4 Jan');
    expect(axisTexts).toContain('1 Feb');
    expect(axisTexts).toContain('0%');
    expect(axisTexts).toContain('100%');
  });

  it('breaks the line at a week with no finished run and hatches that week', () => {
    const { container } = renderChart(
      [
        series('headline', [0.3, 0.32, null, 0.36, 0.4]),
        series('chatgpt', [0.2, 0.2, null, 0.3, 0.3]),
      ],
      { missingWeeks: ['2027-W03'] },
    );
    expect(
      Array.from(container.querySelectorAll('[data-gap]')).map((gap) =>
        gap.getAttribute('data-gap'),
      ),
    ).toEqual(['2027-W03']);
    // Two runs of two weeks: two line segments per engine, none across the gap.
    expect(container.querySelectorAll('[data-series="headline"] polyline')).toHaveLength(2);
    // Four weeks with data, so four markers: nothing is drawn for the gap week.
    expect(container.querySelectorAll('[data-series="headline"] circle')).toHaveLength(4);
    expect(screen.getByText(en.gapLegend)).toBeTruthy();
  });

  it('draws a real 0% as a point on the baseline, which is not a gap', () => {
    const { container } = renderChart([series('headline', [0, 0, 0, 0.1, 0.2])]);
    expect(container.querySelectorAll('[data-gap]')).toHaveLength(0);
    const circles = Array.from(container.querySelectorAll('[data-series="headline"] circle'));
    expect(circles).toHaveLength(5);
    const baseline = Math.max(...circles.map((circle) => Number(circle.getAttribute('cy'))));
    expect(Number(circles[0]?.getAttribute('cy'))).toBe(baseline);
  });

  it('marks a model change on its week and explains it under the chart', () => {
    const { container } = renderChart([series('gemini', [0.1, 0.1, 0.2, 0.2, 0.2])], {
      modelChanges: [gemini],
    });
    const mark = container.querySelector('[data-model-change="gemini"]') as SVGElement;
    expect(mark.textContent).toBe('1');
    const sentence = screen.getByText(
      'Gemini switched from gemini-3.7-flash to gemini-3.8-flash in Week 3, from 18 Jan 2027. Figures before and after may not be comparable.',
    );
    expect(sentence.closest('ol')).not.toBeNull();
  });

  it('lists a model change from before the chart without drawing it', () => {
    const { container } = renderChart([series('gemini', [0.1, 0.1, 0.2, 0.2, 0.2])], {
      modelChanges: [{ ...gemini, periodKey: '2026-W40' }],
    });
    expect(container.querySelector('[data-model-change]')).toBeNull();
    expect(screen.getByText(/Gemini switched from gemini-3\.7-flash/)).toBeTruthy();
  });

  it('tells the series apart without colour: dash patterns and marker shapes differ', () => {
    const { container } = renderChart([
      series('headline', [0.3, 0.3, 0.3, 0.3, 0.3]),
      series('chatgpt', [0.2, 0.2, 0.2, 0.2, 0.2]),
      series('perplexity', [0.25, 0.25, 0.25, 0.25, 0.25]),
      series('gemini', [0.1, 0.1, 0.1, 0.1, 0.1]),
    ]);
    const dashes = ['headline', 'chatgpt', 'perplexity', 'gemini'].map(
      (engine) =>
        container
          .querySelector(`[data-series="${engine}"] polyline`)
          ?.getAttribute('stroke-dasharray') ?? 'solid',
    );
    expect(new Set(dashes).size).toBe(4);
    const shapes = ['headline', 'chatgpt', 'perplexity', 'gemini'].map(
      (engine) => container.querySelector(`[data-series="${engine}"] > :not(polyline)`)?.tagName,
    );
    expect(new Set(shapes).size).toBe(3); // circle, rect, polygon (twice): three element kinds, four shapes
  });

  it('has a named image with a summary, and a table with the same figures', () => {
    renderChart([series('headline', [0.3, null, 0.35, 0.36, 0.4])], { missingWeeks: ['2027-W02'] });
    const chart = screen.getByRole('img', { name: en.chartLabel });
    expect(chart.getAttribute('aria-describedby')).not.toBeNull();
    expect(chart.querySelector('desc')?.textContent).toBe(en.chartSummary(5, 1));
    const table = screen.getByRole('table', { name: en.chartLabel });
    expect(within(table).getByRole('columnheader', { name: 'ChatGPT + Perplexity' })).toBeTruthy();
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(6);
    expect(within(rows[2] as HTMLElement).getByText(en.gapCell)).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText('30%')).toBeTruthy();
    expect(screen.getByText(en.showTable).tagName).toBe('SUMMARY');
  });

  it('explains the hatched band only when a week is missing', () => {
    renderChart([series('headline', [0.3, 0.3, 0.35, 0.36, 0.4])]);
    expect(screen.queryByText(en.gapLegend)).toBeNull();
    cleanup();
    renderChart([series('headline', [0.3, null, 0.35, 0.36, 0.4])], { missingWeeks: ['2027-W02'] });
    expect(screen.getByText(en.gapLegend)).toBeTruthy();
  });

  it('labels each table cell with its engine and the model change column', () => {
    renderChart([series('gemini', [0.1, 0.1, 0.2, 0.2, 0.2])], { modelChanges: [gemini] });
    const table = screen.getByRole('table', { name: en.chartLabel });
    for (const row of within(table).getAllByRole('row').slice(1)) {
      const labels = Array.from(row.querySelectorAll('td')).map((cell) =>
        cell.getAttribute('data-label'),
      );
      expect(labels).toEqual(['Gemini', en.tableChange]);
    }
  });

  it('adds the model change to the table', () => {
    renderChart([series('gemini', [0.1, 0.1, 0.2, 0.2, 0.2])], { modelChanges: [gemini] });
    const table = screen.getByRole('table', { name: en.chartLabel });
    expect(within(table).getByText('Gemini: gemini-3.8-flash')).toBeTruthy();
  });

  it('shows a dash with a hidden label in a week without a model change', () => {
    renderChart([series('gemini', [0.1, 0.1, 0.2, 0.2, 0.2])], { modelChanges: [gemini] });
    const table = screen.getByRole('table', { name: en.chartLabel });
    expect(within(table).getAllByText(en.noModelChange).length).toBeGreaterThan(0);
  });

  it('draws nothing when there are no weeks at all', () => {
    const { container } = renderChart([]);
    expect(container.firstChild).toBeNull();
  });
});
