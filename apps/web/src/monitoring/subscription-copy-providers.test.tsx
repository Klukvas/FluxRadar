// The notice at checkout names every AI service the checkout stores consent to.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { Language } from '../i18n';
import { PlanPicker } from './SubscriptionPlanPicker';
import { subscriptionCopy } from './subscription-copy';
import { NOTICE_PROVIDERS } from './subscription-copy-providers';
import { offers, terms } from './subscription-test-support';

const AI_TYPES = resolve(process.cwd(), '../../packages/ai/src/types.ts');

/** The provider list of `@fluxradar/ai`, which the web app does not depend on. */
function providersOfTheAiPackage(): string[] {
  const declared = /AI_PROVIDER_NAMES = \[([^\]]*)\]/.exec(readFileSync(AI_TYPES, 'utf8'))?.[1];
  return [...(declared ?? '').matchAll(/'([a-z]+)'/g)].map((match) => match[1]!);
}

function chooseAPlan(language: Language) {
  const copy = subscriptionCopy[language];
  render(
    <PlanPicker
      copy={copy}
      language={language}
      offers={offers}
      offersFailed={false}
      onRetryOffers={() => {}}
      terms={terms}
      busy={false}
      resubscribe={false}
      feedback={{ problem: null, outcome: null, onDismissProblem: () => {} }}
      onSubscribe={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: `Pro: ${copy.choosePlan}` }));
}

afterEach(cleanup);

describe('the AI processing notice at checkout', () => {
  it('lists the services the checkout stores consent to, and no other', () => {
    expect([...NOTICE_PROVIDERS].sort()).toEqual(providersOfTheAiPackage().sort());
  });

  // The monthly audit asks Claude and ChatGPT only, so only their answers are checked.
  it.each(['en', 'uk', 'ru'] as const)('claims the audit check for those two (%s)', (language) => {
    const siteData = subscriptionCopy[language].aiNoticeSiteData;

    expect(siteData).toMatch(/Claude (and|і|и) ChatGPT/);
    expect(siteData).not.toMatch(/Gemini|Perplexity/);
  });

  it.each([
    ['en', 'without web search', '/privacy', 'questions about your business and market'],
    ['uk', 'без вебпошуку', '/uk/privacy', 'запитання про ваш бізнес і ринок'],
    ['ru', 'без веб-поиска', '/ru/privacy', 'вопросы о вашем бизнесе и рынке'],
  ] as const)('names all four next to the button (%s)', (language, noSearch, privacy, what) => {
    chooseAPlan(language);
    const copy = subscriptionCopy[language];

    const notice = screen.getByText(what, { exact: false });
    for (const name of ['OpenAI (ChatGPT)', 'Perplexity', 'Anthropic (Claude)']) {
      expect(notice.textContent).toContain(name);
    }
    expect(notice.textContent).toContain(`Google (Gemini, ${noSearch})`);
    expect(notice.textContent).toContain(copy.aiNoticeSiteData);
    expect(notice.closest('form')).toBe(
      screen.getByRole('button', { name: copy.subscribe }).closest('form'),
    );
    const link = screen.getByRole('link', {
      name: `${copy.aiPrivacyLink} (${copy.aiPrivacyNewTab})`,
    });
    expect(link.getAttribute('href')).toBe(privacy);
    // A new tab keeps the chosen plan and the tick; only screen readers are told in words.
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.querySelector('.sr-only')?.textContent).toContain(copy.aiPrivacyNewTab);
  });
});
