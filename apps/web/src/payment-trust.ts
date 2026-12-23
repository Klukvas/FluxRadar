import type { Language } from './i18n';
import { TARIFF_PRICES_USD } from './tariff-prices';

// Display only. Review against the dated NBU reference before updating.
export const UAH_REFERENCE = {
  source: 'https://bank.gov.ua/',
  date: '2026-12-23',
  reviewed: '2026-12-22',
  perUsd: 45.1318,
} as const;

export function approximateUah(language: Language, plan: keyof typeof TARIFF_PRICES_USD) {
  if (language === 'en') return null;
  const amount = Math.round((TARIFF_PRICES_USD[plan] * UAH_REFERENCE.perUsd) / 10) * 10;
  const grouped = String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return (language === 'uk' ? 'орієнтовно ' : 'ориентировочно ') + '≈' + grouped + ' грн';
}

export const paymentTrustCopy = {
  en: 'One-time payment via Creem. Cards, Apple Pay or Google Pay where available. Your report is usually ready in a few minutes. Large sites take longer.',
  uk: 'Разова оплата через Creem. Картка, Apple Pay або Google Pay за наявності. Звіт зазвичай готовий за кілька хвилин. Великі сайти перевіряємо довше.',
  ru: 'Разовая оплата через Creem. Карта, Apple Pay или Google Pay при наличии. Отчёт обычно готов за несколько минут. Проверка больших сайтов занимает больше времени.',
};
