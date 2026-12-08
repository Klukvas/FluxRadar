import { describe, expect, it } from 'vitest';

import { renderPurchaseAccessEmail } from './purchase-access-email.ts';

const LINK = 'https://fluxradar.net/scans/scan_1?sign_in_token=abc';

describe('purchase access email', () => {
  it('names the site and carries the sign-in link in both parts', () => {
    const email = renderPurchaseAccessEmail('shop.example.com', LINK);

    expect(email.subject).toBe('Your FluxRadar report for shop.example.com');
    expect(email.text).toContain(LINK);
    expect(email.html).toContain(LINK.replace('&', '&amp;'));
    expect(email.html).toContain('24 hours');
  });

  // The domain is the buyer's own input: it must never become markup.
  it('escapes the site name in the HTML', () => {
    const email = renderPurchaseAccessEmail('<img src=x onerror=alert(1)>', LINK);

    expect(email.html).not.toContain('<img src=x');
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});
