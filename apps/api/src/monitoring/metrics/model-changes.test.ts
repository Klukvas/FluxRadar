import { describe, expect, it } from 'vitest';

import { detectModelChanges, type RunModels } from './model-changes.ts';

function run(
  periodKey: string,
  day: number,
  modelIds: RunModels['modelIds'],
  month = 0,
  year = 2027,
  cadence: RunModels['cadence'] = 'weekly',
): RunModels {
  return { cadence, periodKey, scheduledFor: new Date(Date.UTC(year, month, day)), modelIds };
}

describe('detectModelChanges', () => {
  it('marks the run in which an engine starts answering with another model', () => {
    const changes = detectModelChanges([
      run('2027-W01', 5, { gemini: 'gemini-3.7-flash', chatgpt: 'gpt-6-luna' }),
      run('2027-W02', 12, { gemini: 'gemini-3.7-flash', chatgpt: 'gpt-6-luna' }),
      run('2027-W03', 19, { gemini: 'gemini-3.8-flash', chatgpt: 'gpt-6-luna' }),
    ]);
    expect(changes).toEqual([
      {
        engine: 'gemini',
        periodKey: '2027-W03',
        fromModelId: 'gemini-3.7-flash',
        toModelId: 'gemini-3.8-flash',
      },
    ]);
  });

  it('never marks the first run of an engine', () => {
    expect(detectModelChanges([run('2027-W01', 5, { chatgpt: 'gpt-6-luna' })])).toEqual([]);
  });

  it('puts runs in time order whatever order they come in, across the year end', () => {
    const changes = detectModelChanges([
      run('2027-W01', 5, { perplexity: 'perplexity/sonar-pro' }),
      run('2026-W53', 29, { perplexity: 'perplexity/sonar' }, 11, 2026),
    ]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      engine: 'perplexity',
      periodKey: '2027-W01',
      fromModelId: 'perplexity/sonar',
      toModelId: 'perplexity/sonar-pro',
    });
  });

  it('compares an engine only with its own earlier runs, so a run that skips it is no change', () => {
    const changes = detectModelChanges([
      run('2027-W01', 5, { claude: 'claude-sonnet-5' }),
      run('2027-W02', 12, { chatgpt: 'gpt-6-luna' }),
      run('2027-W03', 19, { claude: 'claude-sonnet-5' }),
    ]);
    expect(changes).toEqual([]);
  });

  it('marks each engine separately when two change together', () => {
    const changes = detectModelChanges([
      run('2027-W01', 5, { chatgpt: 'a', gemini: 'x' }),
      run('2027-W02', 12, { chatgpt: 'b', gemini: 'y' }),
    ]);
    expect(changes.map((change) => change.engine)).toEqual(['chatgpt', 'gemini']);
  });

  it('compares weekly runs with weekly runs and monthly runs with monthly runs', () => {
    const changes = detectModelChanges([
      run('2027-W01', 4, { chatgpt: 'model-x' }),
      run('2027-01', 6, { chatgpt: 'model-y' }, 0, 2027, 'monthly'),
      run('2027-W02', 11, { chatgpt: 'model-y' }),
      run('2027-02', 8, { chatgpt: 'model-y' }, 1, 2027, 'monthly'),
      run('2027-03', 8, { chatgpt: 'model-z' }, 2, 2027, 'monthly'),
    ]);
    expect(changes).toEqual([
      { engine: 'chatgpt', periodKey: '2027-W02', fromModelId: 'model-x', toModelId: 'model-y' },
      { engine: 'chatgpt', periodKey: '2027-03', fromModelId: 'model-y', toModelId: 'model-z' },
    ]);
  });
});
