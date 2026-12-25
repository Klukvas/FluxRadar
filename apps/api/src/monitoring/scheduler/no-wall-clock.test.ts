// D-C10: time-dependent modules take `now`. This guard fails the day one of the
// scheduling, queue or budget modules reads the wall clock by itself.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const MONITORING = new URL('../', import.meta.url);

const GUARDED = [
  'queue/',
  'scheduler/',
  'costs/budget.ts',
  'costs/owner-alert.ts',
  'runs/',
  'metrics/',
  'sources/',
  'dashboard/',
  'health/',
  'alerts/',
  'telegram/',
  'actions/',
  'drafts/',
  'monthly/',
  'reports/',
];

function sourceFiles(entry: string): string[] {
  const path = fileURLToPath(new URL(entry, MONITORING));
  if (!entry.endsWith('/')) return [path];
  return readdirSync(path, { withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith('.ts') && !file.name.includes('.test.'))
    .map((file) => `${path}${file.name}`);
}

const WALL_CLOCK = [/\bDate\.now\s*\(/, /\bnew Date\s*\(\s*\)/, /\bperformance\.now\s*\(/];

describe('modules that decide by time', () => {
  it('never read the wall clock directly', () => {
    const offenders = GUARDED.flatMap(sourceFiles).filter((file) => {
      const code = readFileSync(file, 'utf8')
        .replace(/\/\/.*$/gm, '')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      return WALL_CLOCK.some((pattern) => pattern.test(code));
    });
    expect(offenders).toEqual([]);
  });

  it('guards the files it names', () => {
    expect(GUARDED.flatMap(sourceFiles).length).toBeGreaterThan(15);
  });
});
