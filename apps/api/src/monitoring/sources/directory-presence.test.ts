import type { LocalDirectoryView } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { mergeSiteLinks } from './directory-presence.ts';

const DOC: LocalDirectoryView = {
  key: 'doc-ua',
  name: 'Doc.ua',
  domain: 'doc.ua',
  origin: 'catalog',
  presence: 'found-in-answers',
  evidenceUrl: 'https://doc.ua/clinic/smile',
};
const FACEBOOK: LocalDirectoryView = {
  key: 'facebook',
  name: 'Facebook',
  domain: 'facebook.com',
  origin: 'catalog',
  presence: 'not-found-in-answers',
  evidenceUrl: null,
};
const HELSI: LocalDirectoryView = {
  key: 'helsi',
  name: 'Helsi',
  domain: 'helsi.me',
  origin: 'catalog',
  presence: 'not-found-in-answers',
  evidenceUrl: null,
};

describe('mergeSiteLinks (D-C45)', () => {
  it('answers win; a link alone makes linked-from-site; siteLinkUrl is set either way', () => {
    const merged = mergeSiteLinks(
      [DOC, FACEBOOK, HELSI],
      [
        { directoryKey: 'doc-ua', url: 'https://doc.ua/clinic/smile-kyiv' },
        { directoryKey: 'facebook', url: 'https://www.facebook.com/smile' },
      ],
    );
    expect(merged).toEqual([
      { ...DOC, siteLinkUrl: 'https://doc.ua/clinic/smile-kyiv' },
      { ...FACEBOOK, presence: 'linked-from-site', siteLinkUrl: 'https://www.facebook.com/smile' },
      HELSI,
    ]);
  });

  it('ignores a link to a directory the view does not list, and one that is not http(s)', () => {
    expect(
      mergeSiteLinks(
        [HELSI],
        [
          { directoryKey: 'yelp', url: 'https://www.yelp.com/biz/smile' },
          { directoryKey: 'helsi', url: 'javascript:alert(1)' },
        ],
      ),
    ).toEqual([HELSI]);
  });

  it('never changes the views it was given', () => {
    const views = [FACEBOOK];
    mergeSiteLinks(views, [{ directoryKey: 'facebook', url: 'https://facebook.com/smile' }]);
    expect(views).toEqual([FACEBOOK]);
    expect(FACEBOOK.presence).toBe('not-found-in-answers');
  });
});
