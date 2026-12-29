import { describe, expect, it } from 'vitest';

import { EGRESS_LOCATIONS } from '../integrations/crawl-egress-locations.ts';
import { egressLocationName } from './monitoring-alert-email-location.ts';

// The web words the alerts panel from its own table; loaded by path so the API build never
// compiles web code.
const WEB_NAMES_URL = new URL(
  '../../../web/src/monitoring/egress-location-names.ts',
  import.meta.url,
);
const LANGUAGES = ['en', 'uk', 'ru'] as const;

describe('the egress location names', () => {
  it('cover every registered location, the same in emails and on the web', async () => {
    const web = (await import(/* @vite-ignore */ WEB_NAMES_URL.href)) as {
      readonly EGRESS_LOCATION_NAMES: Record<string, Record<string, string>>;
    };
    const recorded = [
      ...EGRESS_LOCATIONS.map((location) => location.label.en),
      'FluxRadar server',
      'local fixture',
    ];
    expect(Object.keys(web.EGRESS_LOCATION_NAMES).sort()).toEqual([...recorded].sort());
    for (const label of recorded) {
      for (const language of LANGUAGES) {
        expect(egressLocationName(label, language)).toBe(
          web.EGRESS_LOCATION_NAMES[label]?.[language],
        );
      }
    }
  });

  it('gives every registered location a Russian name of its own', () => {
    for (const { label } of EGRESS_LOCATIONS) {
      expect(egressLocationName(label.en, 'ru')).not.toBe(label.en);
    }
  });
});
