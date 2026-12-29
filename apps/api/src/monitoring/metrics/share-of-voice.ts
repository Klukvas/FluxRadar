// Share of voice: how often the answers name the brand compared with every other
// business they name, and who they recommend instead.
//
// It is computed over the same answers as the headline (ChatGPT and Perplexity in
// the rolling window). A business named twice in one answer counts once for that
// answer, and the brand's own name is never one of its competitors even if the
// extraction listed it.

import type { CompetitorView, MonitoringEngine, ShareOfVoiceView } from '@fluxradar/contracts';

import {
  HEADLINE_ENGINES,
  foldName,
  hostOf,
  isAnswered,
  roundShare,
  weekRange,
  weeklyResultsIn,
  type SettledResult,
} from './visibility-metrics.ts';
import type { StoredCompetitor } from '../runs/answer-json.ts';

export const RECOMMENDED_INSTEAD_LIMIT = 10;

/** How the brand is named and where it lives, to keep it out of its own competitor list. */
export interface OwnIdentity {
  readonly names: readonly string[];
  readonly host: string;
}

function isOwnBusiness(
  competitor: StoredCompetitor,
  own: OwnIdentity,
  foldedOwn: Set<string>,
): boolean {
  if (foldedOwn.has(foldName(competitor.name))) return true;
  return competitor.domain !== null && hostOf(competitor.domain) === own.host;
}

interface Tally {
  name: string;
  answers: number;
  tracked: boolean;
}

export function buildShareOfVoice(input: {
  readonly results: readonly SettledResult[];
  readonly weeks: readonly string[];
  readonly own: OwnIdentity;
  readonly engines?: readonly MonitoringEngine[];
}): ShareOfVoiceView {
  const engines = input.engines ?? HEADLINE_ENGINES;
  const answered = weeklyResultsIn(input.results, engines, input.weeks).filter(isAnswered);
  const foldedOwn = new Set(input.own.names.map(foldName).filter((name) => name !== ''));
  const tallies = new Map<string, Tally>();
  let brandMentions = 0;
  let competitorMentions = 0;
  for (const result of answered) {
    if (result.mentioned === true) brandMentions += 1;
    const seen = new Set<string>();
    for (const competitor of result.competitors) {
      const key = foldName(competitor.name);
      if (key === '' || isOwnBusiness(competitor, input.own, foldedOwn)) continue;
      const tally = tallies.get(key) ?? { name: competitor.name, answers: 0, tracked: false };
      tally.tracked = tally.tracked || competitor.source === 'tracked';
      tallies.set(key, tally);
      // The same business listed twice in one answer is one mention of it.
      if (seen.has(key)) continue;
      seen.add(key);
      competitorMentions += 1;
      tally.answers += 1;
    }
  }
  const totalMentions = brandMentions + competitorMentions;
  const recommendedInstead: CompetitorView[] = [...tallies.entries()]
    .sort(([keyA, a], [keyB, b]) => b.answers - a.answers || keyA.localeCompare(keyB))
    .slice(0, RECOMMENDED_INSTEAD_LIMIT)
    .map(([, tally]) => ({ name: tally.name, answers: tally.answers, tracked: tally.tracked }));
  return {
    share: totalMentions === 0 ? null : roundShare(brandMentions / totalMentions),
    brandMentions,
    totalMentions,
    recommendedInstead,
    engines: [...engines],
    window: weekRange(input.weeks),
  };
}
