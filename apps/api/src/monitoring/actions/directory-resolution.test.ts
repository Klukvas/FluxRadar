import { describe, expect, it } from 'vitest';

import type { SourceDirectory } from './derive.ts';
import { directoryResolution } from './service.ts';
import type { LoadedSources } from './sources.ts';

const FINISHED = new Date('2027-01-25T09:00:00Z');

function contextWith(presence: SourceDirectory['presence'] | null): {
  loaded: Pick<LoadedSources, 'sources' | 'answersRun'>;
} {
  const directories: SourceDirectory[] =
    presence === null
      ? []
      : [
          {
            key: 'yelp',
            name: 'Yelp',
            domain: 'yelp.com',
            origin: 'catalog',
            presence,
            citations: 2,
          },
        ];
  return {
    loaded: {
      sources: {
        findings: [],
        readableRun: null,
        keyPageChanges: [],
        grantScan: null,
        hasAnswers: true,
        directories,
        questions: [],
        questionWindow: new Map(),
      },
      answersRun: { id: 'run-1', finishedAt: FINISHED },
    },
  };
}

describe('what resolves a directory item', () => {
  const row = { sourceRef: 'yelp' };

  it('resolves it when the answers now cite the business there, at that run', () => {
    expect(directoryResolution(row, contextWith('found-in-answers'))).toEqual({
      kind: 'resolve',
      at: FINISHED,
      evidenceRunId: 'run-1',
    });
  });

  it('leaves it open when the site only links to the directory: that proves nothing about the answers', () => {
    expect(directoryResolution(row, contextWith('linked-from-site'))).toBeNull();
  });

  it('leaves it open while the business is still not seen there, and retires it when the directory is gone', () => {
    expect(directoryResolution(row, contextWith('not-found-in-answers'))).toBeNull();
    expect(directoryResolution(row, contextWith(null))).toEqual({ kind: 'retire' });
  });
});
