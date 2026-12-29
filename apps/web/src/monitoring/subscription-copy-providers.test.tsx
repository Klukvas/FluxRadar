// The notice at checkout names every AI service the checkout stores consent to, on each
// form that leads to the payment page.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { Language } from '../i18n';
import { ExtraSites } from './SubscriptionExtraSites';
import { PlanPicker } from './SubscriptionPlanPicker';
import { subscriptionCopy } from './subscription-copy';
import { NOTICE_PROVIDERS } from './subscription-copy-providers';
import { details, offers, terms } from './subscription-test-support';

const AI_TYPES = resolve(process.cwd(), '../../packages/ai/src/types.ts');

/** The provider list of `@fluxradar/ai`, which the web app does not depend on. */
function providersOfTheAiPackage(): string[] {
  const declared = /AI_PROVIDER_NAMES = \[([^\]]*)\]/.exec(readFileSync(AI_TYPES, 'utf8'))?.[1];
  return [...(declared ?? '').matchAll(/'([a-z]+)'/g)].map((match) => match[1]!);
}

// What the customer agrees to, sentence by sentence, so that a dropped clause fails here. An
// edit of this wording is a new notice version (packages/ai monitoring-consent.ts).
const NOTICE_SENTENCES: Readonly<Record<Language, readonly string[]>> = {
  en: [
    'By continuing to payment, you instruct FluxRadar to send questions about your business and market to these AI services: OpenAI (ChatGPT), Perplexity, Google (Gemini, without web search), and Anthropic (Claude).',
    'OpenAI also receives details from your business profile and the titles and addresses of your pages, to suggest questions and write drafts.',
    "It also receives every assistant's answer, to list the businesses and sites it names.",
    'For the monthly audit, Anthropic also receives your profile and text from your public pages, and checks the Claude and ChatGPT answers against them, including the tone in which they describe your business.',
  ],
  uk: [
    'Переходячи до оплати, ви доручаєте FluxRadar надсилати запитання про ваш бізнес і ринок цим ШІ-сервісам: OpenAI (ChatGPT), Perplexity, Google (Gemini, без вебпошуку) і Anthropic (Claude).',
    'OpenAI також отримує дані з профілю вашого бізнесу, назви й адреси ваших сторінок, щоб пропонувати запитання й писати чернетки.',
    'Також він отримує відповіді всіх асистентів, щоб виписати названі в них компанії та сайти.',
    'Для щомісячного аудиту Anthropic також отримує ваш профіль і текст ваших публічних сторінок і перевіряє за ними відповіді Claude і ChatGPT, зокрема тон, яким вони описують ваш бізнес.',
  ],
  ru: [
    'Переходя к оплате, вы поручаете FluxRadar отправлять вопросы о вашем бизнесе и рынке этим ИИ-сервисам: OpenAI (ChatGPT), Perplexity, Google (Gemini, без веб-поиска) и Anthropic (Claude).',
    'OpenAI также получает данные из профиля вашего бизнеса, названия и адреса ваших страниц, чтобы предлагать вопросы и писать черновики.',
    'Также он получает ответы всех ассистентов, чтобы выписать названные в них компании и сайты.',
    'Для ежемесячного аудита Anthropic также получает ваш профиль и текст ваших публичных страниц и проверяет по ним ответы Claude и ChatGPT, в том числе тон, которым они описывают ваш бизнес.',
  ],
};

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

/** The first purchase of extra sites: an active Agency plan with no add-on yet. */
function openExtraSitesPurchase(language: Language) {
  render(
    <ExtraSites
      copy={subscriptionCopy[language]}
      language={language}
      details={details({ tier: 'Agency' })}
      offers={offers}
      busy={false}
      feedback={{ problem: null, outcome: null, onDismissProblem: () => {} }}
      actions={{
        changePlan: () => {},
        setExtraSites: () => {},
        buyExtraSites: () => {},
        continuePayment: () => {},
        recheck: () => {},
        abandonCheckout: () => {},
        cancel: () => {},
        resume: () => {},
        refund: () => {},
        openPortal: () => {},
      }}
    />,
  );
}

const CHECKOUTS = [
  { checkout: 'plan', open: chooseAPlan, button: 'subscribe' },
  { checkout: 'extra sites', open: openExtraSitesPurchase, button: 'extraSitesBuy' },
] as const;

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

  describe.each(CHECKOUTS)('on the $checkout checkout', ({ open, button }) => {
    it.each([
      ['en', '/privacy', 'Privacy policy', 'opens in a new tab'],
      ['uk', '/uk/privacy', 'Політика приватності', 'відкриється в новій вкладці'],
      ['ru', '/ru/privacy', 'Политика приватности', 'откроется в новой вкладке'],
    ] as const)(
      'says the whole notice next to the button (%s)',
      (language, privacy, label, tab) => {
        open(language);
        const copy = subscriptionCopy[language];
        const linkText = `${label} (${tab})`;

        const link = screen.getByRole('link', { name: linkText });
        const notice = link.closest('p')!;
        expect(notice.textContent).toBe([...NOTICE_SENTENCES[language], linkText].join(' '));
        expect(notice.closest('form')).toBe(
          screen.getByRole('button', { name: copy[button] }).closest('form'),
        );
        expect(link.getAttribute('href')).toBe(privacy);
        // A new tab keeps the chosen plan and the tick; only screen readers are told in words.
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toBe('noopener noreferrer');
        expect(link.querySelector('.sr-only')?.textContent).toContain(tab);
      },
    );

    it('puts the notice before the button', () => {
      open('en');
      const notice = screen.getByRole('link', { name: /Privacy policy/ }).closest('p')!;
      const buy = screen.getByRole('button', { name: subscriptionCopy.en[button] });

      expect(notice.compareDocumentPosition(buy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });
});
