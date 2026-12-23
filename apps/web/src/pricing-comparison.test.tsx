import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PricingCards, PricingNotes } from './Pricing';
import { copy, type Language } from './i18n';
import { PLAN_CAPABILITIES, PLAN_MODULES } from './plan-modules';
import { BASIC_PRICE_USD, COMPLETE_PRICE_USD } from './tariff-prices';

afterEach(cleanup);

describe('pricing cards and notes', () => {
  it.each<Language>(['en', 'uk', 'ru'])('shows two paid plans and one set of notes in %s', (language) => {
    const t = copy[language].pricing;
    render(
      <>
        <PricingCards language={language} onChoose={vi.fn()} />
        <PricingNotes language={language} onFreeCheck={vi.fn()} />
      </>,
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    for (const [plan, price, limit, days, label] of [
      ['Basic', BASIC_PRICE_USD, /5[ ,]000/, '30', t.chooseBasic],
      ['Complete', COMPLETE_PRICE_USD, /50[ ,]000/, '365', t.chooseComplete],
    ] as const) {
      const card = screen.getByRole('heading', { name: plan }).closest('article')!;
      expect(within(card).getByText(price)).toBeVisible();
      const limits = card.querySelector('.home__plan-limits');
      expect(limits).toHaveTextContent(limit);
      expect(limits).toHaveTextContent(days);
      expect(within(card).getByRole('button', { name: label })).toBeEnabled();
      expect(within(card).queryByText(t.recommended) !== null).toBe(plan === 'Basic');
    }
    expect(screen.getByText(t.paidSummary)).toBeVisible();
    expect(screen.getByText(t.freeNote)).toBeVisible();
    expect(screen.getByText(/Creem/)).toBeVisible();
  });

  const PLAIN_MODULE_NAMES: Readonly<Record<string, { en: string; uk: string; ru: string }>> = {
    Security: { en: 'security', uk: 'безпека', ru: 'безопасность' },
    Performance: { en: 'speed', uk: 'швидкість', ru: 'скорость' },
    Accessibility: {
      en: 'ease of use for people with disabilities',
      uk: 'зручність для людей з інвалідністю',
      ru: 'удобство для людей с инвалидностью',
    },
    Reliability: { en: 'reliability', uk: 'стабільність роботи', ru: 'стабильность работы' },
    'Content Quality': { en: 'text quality', uk: 'якість текстів', ru: 'качество текстов' },
    Privacy: { en: 'privacy', uk: 'приватність', ru: 'приватность' },
    // The module reads the entry page's heading, the path to the main action,
    // form submission, and how clear the offer and the main action are.
    'UX/Conversion': {
      en: 'whether visitors understand what to do next',
      uk: 'чи зрозуміло відвідувачу, що робити далі',
      ru: 'понятно ли посетителю, что делать дальше',
    },
    // Its rules read Google Analytics / Search Console data, so the plain name
    // has to say the owner connects it.
    Analytics: {
      en: 'visitor statistics (if you connect google)',
      uk: 'статистика відвідувань (якщо підключите google)',
      ru: 'статистика посещений (если подключите google)',
    },
  };

  it.each<Language>(['en', 'uk', 'ru'])(
    'names every module Basic does not run, in plain words, in %s',
    (language) => {
      const beyondBasic = PLAN_MODULES.Complete.filter(
        (module) => !PLAN_MODULES.Basic.includes(module),
      );
      const cards = copy[language].pricing.cards;

      expect(beyondBasic).toHaveLength(8);
      for (const module of beyondBasic) {
        const plain = PLAIN_MODULE_NAMES[module]?.[language];
        if (plain === undefined) throw new Error(`${module} has no plain ${language} name`);
        expect(cards.complete.checks.join(' ').toLowerCase()).toContain(plain);
        expect(cards.basic.checks.join(' ').toLowerCase()).not.toContain(plain);
      }
    },
  );

  // The retired Website Audit package has no card, column or answer.
  it.each<Language>(['en', 'uk'])('offers no Website Audit anywhere in %s', (language) => {
    const pricing = copy[language].pricing;
    expect(Object.keys(pricing.cards)).toEqual(['basic', 'complete']);
    expect(JSON.stringify(pricing)).not.toMatch(/Website Audit/);
  });

  it('promises scan history, export and the Action Plan only where the tariff carries them', () => {
    expect(PLAN_CAPABILITIES.Basic).toEqual({
      export: false,
      actionPlan: true,
      issueHistory: false,
      whiteLabel: false,
    });
    expect(PLAN_CAPABILITIES.Complete).toEqual({
      export: true,
      actionPlan: true,
      issueHistory: true,
      whiteLabel: true,
    });

    for (const [language, history, file, action] of [
      ['en', /scan history/i, /export to a file/i, /AI action plan/i],
      ['uk', /історі\S+ перевірок/i, /вивантаже\S+ у файл/i, /план\S* дій від ШІ/i],
      ['ru', /истори\S+ проверок/i, /выгрузка в файл/i, /план действий от ИИ/i],
    ] as const) {
      const cards = copy[language].pricing.cards;
      for (const promise of [history, file, action]) {
        expect(cards.complete.checks.join(' ')).toMatch(promise);
      }
      expect(cards.basic.checks.join(' ')).toMatch(action);
      expect(cards.basic.checks.join(' ')).not.toMatch(/history|export|історі|вивантаж|експорт|истори|выгруз|экспорт/i);
    }
  });

  it('keeps the links and the notes the section closed with', () => {
    render(<PricingNotes language="en" />);
    const pricing = copy.en.pricing;
    expect(screen.getByRole('link', { name: pricing.coverageLink })).toHaveAttribute(
      'href',
      '/checks',
    );
    expect(screen.getByRole('link', { name: pricing.faqLink })).toHaveAttribute('href', '/faq');
    expect(screen.getByText(pricing.startInWorkspace)).toBeInTheDocument();
    expect(screen.getByText(pricing.freeNote)).toBeInTheDocument();
  });
});
