// The weekly trend of the share of answers that name the site, one line per
// engine. Three things are decided here on purpose:
//   - a week with no finished check is a GAP (the line breaks, a hatched band marks
//     the week), never a point at 0%;
//   - lines differ by dash pattern and marker shape as well as by colour, and the
//     same figures follow as a table, so nothing depends on seeing colour;
//   - an engine's model change is a marked week with a sentence under the chart,
//     because the numbers on either side may not be comparable.

import { useEffect, useId, useRef, useState } from 'react';

import type { Language } from '../i18n';
import {
  formatPeriodDay,
  formatShare,
  isoWeekStart,
  type EngineOrHeadline,
  type EngineTrendView,
  type ModelChangeView,
} from './dashboard-api';
import { periodText, type DashboardCopy } from './dashboard-copy';

const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 260;
const HEIGHT = 210;
const MARGIN = { top: 18, right: 26, bottom: 28, left: 40 };
const GRID_LEVELS = [0, 0.25, 0.5, 0.75, 1];
const TICK_MIN_SPACING = 64;

type MarkerShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'cross';

interface SeriesStyle {
  readonly color: string;
  readonly dash: string | null;
  readonly marker: MarkerShape;
  readonly strokeWidth: number;
}

const SERIES_STYLES: Readonly<Record<EngineOrHeadline, SeriesStyle>> = {
  headline: { color: '#111111', dash: null, marker: 'circle', strokeWidth: 3 },
  chatgpt: { color: '#333399', dash: '7 4', marker: 'square', strokeWidth: 2 },
  perplexity: { color: '#1a6b2f', dash: '2 4', marker: 'triangle', strokeWidth: 2 },
  gemini: { color: '#8a5b00', dash: '10 3 2 3', marker: 'diamond', strokeWidth: 2 },
  claude: { color: '#9b1c12', dash: '4 4', marker: 'cross', strokeWidth: 2 },
};

function useElementWidth(ref: { readonly current: HTMLElement | null }): number {
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const measure = () => {
      const measured = element.getBoundingClientRect().width;
      if (measured > 0) setWidth(Math.max(MIN_WIDTH, Math.round(measured)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function Marker(props: {
  readonly shape: MarkerShape;
  readonly x: number;
  readonly y: number;
  readonly color: string;
}) {
  const { shape, x, y, color } = props;
  const size = 4.5;
  const common = { fill: color, stroke: '#fff', strokeWidth: 1 };
  switch (shape) {
    case 'square':
      return <rect x={x - size} y={y - size} width={size * 2} height={size * 2} {...common} />;
    case 'triangle':
      return (
        <polygon
          points={`${x},${y - size - 1} ${x + size + 1},${y + size} ${x - size - 1},${y + size}`}
          {...common}
        />
      );
    case 'diamond':
      return (
        <polygon
          points={`${x},${y - size - 1} ${x + size + 1},${y} ${x},${y + size + 1} ${x - size - 1},${y}`}
          {...common}
        />
      );
    case 'cross':
      return (
        <path
          d={`M${x - size},${y - size} L${x + size},${y + size} M${x - size},${y + size} L${x + size},${y - size}`}
          stroke={color}
          strokeWidth={2.5}
          fill="none"
        />
      );
    default:
      return <circle cx={x} cy={y} r={size} {...common} />;
  }
}

/** The weeks on the axis, oldest first: every week any series or the gap list names. */
export function axisWeeks(
  trend: readonly EngineTrendView[],
  missingWeeks: readonly string[],
): readonly string[] {
  const keys = new Set<string>(missingWeeks);
  for (const series of trend) for (const point of series.points) keys.add(point.periodKey);
  return [...keys].sort();
}

/** Runs of consecutive weeks that have a value: a gap ends a run. */
function runsOf(
  weeks: readonly string[],
  shareOf: (week: string) => number | null,
): readonly (readonly string[])[] {
  const runs: string[][] = [];
  let current: string[] = [];
  for (const week of weeks) {
    if (shareOf(week) === null) {
      if (current.length > 0) runs.push(current);
      current = [];
    } else {
      current.push(week);
    }
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

function LegendSwatch(props: { readonly style: SeriesStyle }) {
  const { style } = props;
  return (
    <svg width="34" height="14" viewBox="0 0 34 14" aria-hidden="true" focusable="false">
      <line
        x1="1"
        y1="7"
        x2="33"
        y2="7"
        stroke={style.color}
        strokeWidth={style.strokeWidth}
        strokeDasharray={style.dash ?? undefined}
      />
      <Marker shape={style.marker} x={17} y={7} color={style.color} />
    </svg>
  );
}

function TrendTable(props: {
  readonly weeks: readonly string[];
  readonly trend: readonly EngineTrendView[];
  readonly modelChanges: readonly ModelChangeView[];
  readonly copy: DashboardCopy;
  readonly language: Language;
}) {
  const { weeks, trend, modelChanges, copy, language } = props;
  const hasChanges = modelChanges.length > 0;
  return (
    <details className="trend-table">
      <summary>{copy.showTable}</summary>
      <div className="table-wrap">
        <table className="data-table">
          <caption className="sr-only">{copy.chartLabel}</caption>
          <thead>
            <tr>
              <th scope="col">{copy.tableWeek}</th>
              {trend.map((series) => (
                <th key={series.engine} scope="col">
                  {copy.engineNames[series.engine]}
                </th>
              ))}
              {hasChanges ? <th scope="col">{copy.tableChange}</th> : null}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week}>
                <th scope="row">{periodText(copy, language, week)}</th>
                {trend.map((series) => {
                  const share =
                    series.points.find((point) => point.periodKey === week)?.share ?? null;
                  return (
                    <td key={series.engine} data-label={copy.engineNames[series.engine]}>
                      {share === null ? (
                        <span className="muted">{copy.gapCell}</span>
                      ) : (
                        formatShare(share)
                      )}
                    </td>
                  );
                })}
                {hasChanges ? (
                  <td data-label={copy.tableChange}>{changeText(copy, modelChanges, week)}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function changeText(copy: DashboardCopy, modelChanges: readonly ModelChangeView[], week: string) {
  const text = modelChanges
    .filter((change) => change.periodKey === week)
    .map((change) => `${copy.engineNames[change.engine]}: ${change.toModelId}`)
    .join('; ');
  if (text !== '') return text;
  return (
    <>
      <span aria-hidden="true" className="muted">
        {'\u2014'}
      </span>
      <span className="sr-only">{copy.noModelChange}</span>
    </>
  );
}

export function VisibilityTrendChart(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly trend: readonly EngineTrendView[];
  readonly missingWeeks: readonly string[];
  readonly modelChanges: readonly ModelChangeView[];
}) {
  const { language, copy, trend, missingWeeks, modelChanges } = props;
  const frameRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(frameRef);
  const hatchId = useId();
  const titleId = useId();
  const descId = useId();
  const weeks = axisWeeks(trend, missingWeeks);
  if (weeks.length === 0) return null;

  const plotWidth = width - MARGIN.left - MARGIN.right;
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const columnWidth = weeks.length > 1 ? plotWidth / (weeks.length - 1) : plotWidth;
  const xOf = (index: number) =>
    MARGIN.left + (weeks.length > 1 ? index * columnWidth : plotWidth / 2);
  const yOf = (share: number) => MARGIN.top + (1 - share) * plotHeight;
  const tickStep = Math.max(1, Math.ceil(TICK_MIN_SPACING / Math.max(columnWidth, 1)));
  const isGapWeek = (week: string) =>
    missingWeeks.includes(week) ||
    trend.every(
      (series) => (series.points.find((p) => p.periodKey === week)?.share ?? null) === null,
    );

  return (
    <div className="trend">
      <ul className="trend__legend">
        {trend.map((series) => (
          <li key={series.engine}>
            <LegendSwatch style={SERIES_STYLES[series.engine]} />
            <span>{copy.engineNames[series.engine]}</span>
          </li>
        ))}
      </ul>
      <div ref={frameRef} className="trend__frame">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-labelledby={titleId}
          aria-describedby={descId}
        >
          <title id={titleId}>{copy.chartLabel}</title>
          <desc id={descId}>{copy.chartSummary(weeks.length, weeks.filter(isGapWeek).length)}</desc>
          <defs>
            <pattern
              id={hatchId}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="6" stroke="#888888" strokeWidth="2" />
            </pattern>
          </defs>
          <g aria-hidden="true">
            {GRID_LEVELS.map((level) => (
              <g key={level}>
                <line
                  x1={MARGIN.left}
                  x2={width - MARGIN.right}
                  y1={yOf(level)}
                  y2={yOf(level)}
                  stroke="#cccccc"
                  strokeWidth="1"
                />
                <text
                  x={MARGIN.left - 6}
                  y={yOf(level) + 4}
                  textAnchor="end"
                  className="trend__axis"
                >
                  {formatShare(level)}
                </text>
              </g>
            ))}
            {weeks.map((week, index) =>
              isGapWeek(week) ? (
                <rect
                  key={`gap-${week}`}
                  data-gap={week}
                  x={xOf(index) - Math.min(columnWidth, plotWidth) / 2}
                  y={MARGIN.top}
                  width={Math.min(columnWidth, plotWidth)}
                  height={plotHeight}
                  fill={`url(#${hatchId})`}
                  opacity="0.55"
                />
              ) : null,
            )}
            {weeks.map((week, index) => {
              const start = isoWeekStart(week);
              const isTick = index % tickStep === 0 || index === weeks.length - 1;
              return isTick && start !== null ? (
                <text
                  key={`tick-${week}`}
                  x={xOf(index)}
                  y={HEIGHT - 8}
                  textAnchor="middle"
                  className="trend__axis"
                >
                  {formatPeriodDay(start, language, false)}
                </text>
              ) : null;
            })}
            {modelChanges.map((change, index) => {
              // The number is the change's place in the list under the chart.
              if (!weeks.includes(change.periodKey)) return null;
              const x = xOf(weeks.indexOf(change.periodKey));
              return (
                <g key={`${change.engine}-${change.periodKey}`} data-model-change={change.engine}>
                  <line
                    x1={x}
                    x2={x}
                    y1={MARGIN.top - 4}
                    y2={MARGIN.top + plotHeight}
                    stroke="#111111"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <circle cx={x} cy={MARGIN.top - 8} r="7" fill="#111111" />
                  <text x={x} y={MARGIN.top - 4.5} textAnchor="middle" className="trend__mark">
                    {index + 1}
                  </text>
                </g>
              );
            })}
            {trend.map((series) => {
              const style = SERIES_STYLES[series.engine];
              const shareOf = (week: string) =>
                series.points.find((point) => point.periodKey === week)?.share ?? null;
              return (
                <g key={series.engine} data-series={series.engine}>
                  {runsOf(weeks, shareOf).map((run) =>
                    run.length > 1 ? (
                      <polyline
                        key={run[0]}
                        fill="none"
                        stroke={style.color}
                        strokeWidth={style.strokeWidth}
                        strokeDasharray={style.dash ?? undefined}
                        points={run
                          .map((week) => `${xOf(weeks.indexOf(week))},${yOf(shareOf(week) ?? 0)}`)
                          .join(' ')}
                      />
                    ) : null,
                  )}
                  {weeks.map((week, index) => {
                    const share = shareOf(week);
                    return share === null ? null : (
                      <Marker
                        key={week}
                        shape={style.marker}
                        x={xOf(index)}
                        y={yOf(share)}
                        color={style.color}
                      />
                    );
                  })}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      {weeks.some(isGapWeek) ? <p className="trend__note muted">{copy.gapLegend}</p> : null}
      {modelChanges.length > 0 ? (
        <div className="trend__changes">
          <h4 className="trend__changes-title">{copy.modelChangesTitle}</h4>
          <ol>
            {modelChanges.map((change) => (
              <li key={`${change.engine}-${change.periodKey}`}>
                {copy.modelChangeLine(
                  copy.engineNames[change.engine],
                  change.fromModelId,
                  change.toModelId,
                  periodText(copy, language, change.periodKey),
                )}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <TrendTable
        weeks={weeks}
        trend={trend}
        modelChanges={modelChanges}
        copy={copy}
        language={language}
      />
    </div>
  );
}
