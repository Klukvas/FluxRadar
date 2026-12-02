// Which homepage builder social widgets count as the business's own.
//
// The page body is not interpreted: no headings, no phrases. Only a builder's
// standard social widget (Tilda, Elementor, WordPress, Wix) counts there, and
// only when the widgets agree with each other and with the site chrome: one
// set of profiles, shown once or repeated, never two accounts on one network.

import { profileKey } from './profile-key.js';
import type { PageAnchor } from './site-pages.js';

function keyOf(anchor: PageAnchor): string {
  return anchor.link.type === 'social' ? profileKey(anchor.link.network, anchor.href) : '';
}

function isProfile(anchor: PageAnchor): boolean {
  return anchor.link.type === 'social' && anchor.link.kind === 'profile';
}

/** Each network's distinct profile keys among the links. */
export function profilesByNetwork(
  anchors: readonly PageAnchor[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const profiles = new Map<string, Set<string>>();
  for (const anchor of anchors) {
    if (anchor.link.type !== 'social') continue;
    const network = anchor.link.network;
    profiles.set(network, (profiles.get(network) ?? new Set()).add(keyOf(anchor)));
  }
  return profiles;
}

/** Networks that two distinct profiles share among the links: a team, or a manager beside the company. */
export function networksLinkedTwice(anchors: readonly PageAnchor[]): ReadonlySet<string> {
  return new Set(
    [...profilesByNetwork(anchors)].filter(([, keys]) => keys.size > 1).map(([network]) => network),
  );
}

/** A widget link on a network the chrome already links to a different profile. */
function contradictsChrome(
  anchor: PageAnchor,
  chrome: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  if (anchor.link.type !== 'social' || !isProfile(anchor)) return false;
  const known = chrome.get(anchor.link.network);
  return known !== undefined && !known.has(keyOf(anchor));
}

/**
 * The homepage widgets that count, by widget id. A widget whose profile
 * contradicts the chrome's on its network is out. The rest count together
 * only when no network has two profiles among them and every widget's
 * profiles are among the largest widget's (the same row in a menu block and a
 * footer block); otherwise none does. A widget holding only a link page
 * counts with them.
 */
export function trustedWidgets(
  widgetLinks: readonly PageAnchor[],
  chrome: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlySet<number> {
  const widgetOf = (anchor: PageAnchor): number => anchor.widget ?? -1;
  const contradicting = new Set(
    widgetLinks.filter((anchor) => contradictsChrome(anchor, chrome)).map(widgetOf),
  );
  const candidates = widgetLinks.filter((anchor) => !contradicting.has(widgetOf(anchor)));
  const profiles = candidates.filter(isProfile);
  if (networksLinkedTwice(profiles).size > 0) return new Set();
  const sets = new Map<number, Set<string>>();
  for (const anchor of profiles) {
    const id = widgetOf(anchor);
    sets.set(id, (sets.get(id) ?? new Set()).add(keyOf(anchor)));
  }
  const all = [...sets.values()];
  const largest = all.reduce<Set<string>>(
    (biggest, set) => (set.size > biggest.size ? set : biggest),
    new Set(),
  );
  const agree = all.every((set) => [...set].every((key) => largest.has(key)));
  return agree ? new Set(candidates.map(widgetOf)) : new Set();
}
