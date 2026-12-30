import { describe, expect, it } from 'vitest';

import {
  PROFILE_SUGGESTION_LIMIT_ENV,
  readProfileSuggestionLimits,
} from './suggestion-limits-config.ts';

const VARIABLES = Object.values(PROFILE_SUGGESTION_LIMIT_ENV);

describe('daily ceilings of AI profile suggestions', () => {
  it('uses the defaults when nothing is set, or a variable is left empty', () => {
    const defaults = { account: 20, ip: 40, product: 200 };

    expect(readProfileSuggestionLimits({})).toEqual(defaults);
    expect(readProfileSuggestionLimits({ [PROFILE_SUGGESTION_LIMIT_ENV.ip]: '  ' })).toEqual(
      defaults,
    );
  });

  it('takes each ceiling from its own variable, zero included', () => {
    expect(
      readProfileSuggestionLimits({
        [PROFILE_SUGGESTION_LIMIT_ENV.account]: '5',
        [PROFILE_SUGGESTION_LIMIT_ENV.ip]: '100000',
        [PROFILE_SUGGESTION_LIMIT_ENV.product]: '0',
      }),
    ).toEqual({ account: 5, ip: 100_000, product: 0 });
  });

  it.each(VARIABLES)('refuses a value it cannot read in %s, naming it', (name) => {
    const unreadable = ['-1', '1.5', 'abc', '1e9', '100001'];
    const notPlainDecimal = ['0x10', '0b11', '0o7', '1e3', ' 5', '5 ', '+5'];
    for (const value of [...unreadable, ...notPlainDecimal]) {
      expect(() => readProfileSuggestionLimits({ [name]: value })).toThrow(name);
    }
  });
});
