// @vitest-environment node
//
// The prerendered /checks page describes what exists without monitoring. Its methodology
// is drawn in the browser, and only once the server says monitoring is on.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { methodNoteCopy } from './monitoring/method-note-copy';
import { monitoringMethodologyCopy } from './monitoring-methodology-copy';
import { paymentTrustCopy } from './payment-trust';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';
import { staticPublicFiles } from './static-public-render';

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const files = staticPublicFiles(template);

/** Every sentence of the block, as the copy states it. */
function methodStrings(language: 'en' | 'uk' | 'ru'): readonly string[] {
  const copy = monitoringMethodologyCopy[language];
  const points = [copy.asking, copy.reading, copy.acting, copy.data].flatMap(
    (group) => group.points,
  );
  return [
    copy.heading,
    copy.evidence,
    copy.claudeTerm,
    methodNoteCopy[language].statement,
    copy.unmeasured.body,
    ...points.map((point) => point.body),
  ];
}

describe.each(['en', 'uk', 'ru'] as const)('the prerendered /checks page in %s', (language) => {
  it('carries none of the monitoring methodology', () => {
    const fileName = `${publicPagePath('checks', language).slice(1)}/index.html`;
    const html = files.find((file) => file.fileName === fileName)?.html ?? '';
    expect(html).toContain('id="methodology"');
    expect(html).not.toContain('monitoring-method');
    for (const text of methodStrings(language)) {
      expect(html).not.toContain(text);
    }
  });
});

// The wording for a page that also sells the subscription is swapped in after load only.
describe.each(['en', 'uk', 'ru'] as const)('the prerendered /pricing page in %s', (language) => {
  it('keeps the one-time payment line, heading and title', () => {
    const fileName = `${publicPagePath('pricing', language).slice(1)}/index.html`;
    const html = files.find((file) => file.fileName === fileName)?.html ?? '';
    const page = pricingPageCopy[language];
    expect(html).toContain(paymentTrustCopy[language]);
    expect(html).not.toContain(page.reportsPaymentTrust);
    expect(html).not.toContain(page.monitoringTitle);
    expect(html).not.toContain(page.monitoringDocumentTitle);
    expect(html).not.toContain(page.monitoringDescription);
  });
});
