import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { CompleteCheckCatalog } from './CompleteCheckCatalog';
import { FreeCoverageStrip } from './FreeCoverageStrip';
import { FreeScore } from './FreeScore';
import type { Dashboard, ScanModule } from './api';
import { freeCoverageCopy, uncheckedCatalogItemCount } from './free-coverage';
import { FREE_CHECK_COUNT } from './free-score-copy';

afterEach(cleanup);

const seo = {
  module: 'SEO',
  status: 'Completed',
  statusReason: null,
  coverage: 1,
  score: 40,
  scoreMax: 40,
  applicableChecks: FREE_CHECK_COUNT,
  completedApplicableChecks: FREE_CHECK_COUNT,
  usableOutput: true,
  metadata: {},
} as unknown as ScanModule;

function overall(scoreMax?: number): Dashboard['overall'] {
  return {
    verdict: 'normal',
    score: 40,
    ...(scoreMax === undefined ? {} : { scoreMax }),
    weightedCoverage: 1,
    moduleWeights: [],
  } as unknown as Dashboard['overall'];
}

function lockedItemsShown(modules: readonly ScanModule[]): number {
  const { container } = render(<CompleteCheckCatalog modules={modules} language="en" />);
  const shown = container.querySelectorAll('[data-locked-rule], [data-locked-capability]').length;
  cleanup();
  return shown;
}

describe('uncheckedCatalogItemCount', () => {
  it('equals the number of items the locked catalogue lists', () => {
    expect(lockedItemsShown([seo])).toBeGreaterThan(0);
    expect(uncheckedCatalogItemCount([seo])).toBe(lockedItemsShown([seo]));
  });

  it('leaves out a catalogue check the report recorded, as the list does', () => {
    const recorded = {
      ...seo,
      metadata: { checks: [{ ruleId: 'SEO-TECH-002' }] },
    } as unknown as ScanModule;
    expect(uncheckedCatalogItemCount([recorded])).toBe(uncheckedCatalogItemCount([seo]) - 1);
    expect(uncheckedCatalogItemCount([recorded])).toBe(lockedItemsShown([recorded]));
  });
});

describe('free coverage copy', () => {
  it.each([
    [1, 'пункт', 'пункт'],
    [3, 'пункти', 'пункта'],
    [5, 'пунктів', 'пунктов'],
    [21, 'пункт', 'пункт'],
    [91, 'пункт', 'пункт'],
  ])('uses the right plural form for %i', (total, uk, ru) => {
    expect(freeCoverageCopy.uk.line(total, 0, 0)).toContain(`${total} ${uk}.`);
    expect(freeCoverageCopy.ru.line(total, 0, 0)).toContain(`${total} ${ru}.`);
  });

  it('states the counts in each language', () => {
    expect(freeCoverageCopy.en.line(120, 6, 114)).toBe(
      'Full audit: 120 items. Checked here: 6. The other 114 were not checked — that does not mean anything failed.',
    );
    expect(freeCoverageCopy.uk.barLabel(6, 120)).toBe('Перевірено 6 з 120');
    expect(freeCoverageCopy.ru.barLabel(6, 120)).toBe('Проверено 6 из 120');
  });
});

describe('FreeCoverageStrip', () => {
  it('draws a labelled bar sized by checked over total', () => {
    const { container, getByRole } = render(
      <FreeCoverageStrip checked={6} total={120} language="en" />,
    );
    expect(container.querySelector('[data-free-coverage]')).not.toBeNull();
    expect(getByRole('img')).toHaveAttribute('aria-label', 'Checked 6 of 120 items');
    expect(container.querySelector<HTMLElement>('.free-coverage__checked')?.style.width).toBe('5%');
  });

  it('renders nothing when everything was checked', () => {
    const { container } = render(<FreeCoverageStrip checked={10} total={10} language="en" />);
    expect(container.firstChild).toBeNull();
  });
});

describe('FreeScore coverage strip', () => {
  it('shows on the Free scale only', () => {
    const free = render(<FreeScore overall={overall(40)} modules={[seo]} language="en" />);
    expect(free.container.querySelector('[data-free-coverage]')).not.toBeNull();
    free.unmount();
    for (const scoreMax of [100, undefined]) {
      const other = render(<FreeScore overall={overall(scoreMax)} modules={[seo]} language="en" />);
      expect(other.container.querySelector('[data-free-coverage]')).toBeNull();
      other.unmount();
    }
  });
});
