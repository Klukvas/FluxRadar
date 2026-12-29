// The alert email: one per site per health run, listing every new alert of that run.
//
// It carries the domain, the alert kinds as text, their metrics, dates in the account's
// time zone and links into the app. Never answer text, entity names or cited URLs
// (D-C13, D-C63): the only strings that come from outside are the domain and the
// crawler names of a robots finding, and both are cleaned before they are printed.

import { AI_CRAWLER_USER_AGENTS } from '@fluxradar/rules';

import { renderEmailLayout } from './email-layout.ts';
import { EMAIL_COLOR } from './email-brand.ts';
import { emailText } from './mailer.ts';
import { egressLocationName } from './monitoring-alert-email-location.ts';
import type { RenderedEmail } from './verification-email.ts';

export type EmailLanguage = 'en' | 'uk' | 'ru';

export interface AlertEmailItem {
  readonly kind: string;
  readonly metric: readonly { readonly name: string; readonly value: number | string }[];
  /** A problem that was fixed once and came back. */
  readonly returned: boolean;
}

/** Every link the email carries, built by the caller from the frontend origin. */
export interface NotificationEmailLinks {
  /** The site in the app. */
  readonly siteUrl: string;
  readonly settingsUrl: string;
  /** The web page `/unsubscribe?token&kind`, shown in the body. */
  readonly unsubscribePageUrl: string;
  /** The API URL for the `List-Unsubscribe` header. */
  readonly unsubscribeApiUrl: string;
}

export interface AlertEmailInput {
  readonly language: EmailLanguage;
  readonly domain: string;
  /** When the alerts opened: the date shown is this day in `timeZone`. */
  readonly openedAt: Date;
  readonly timeZone: string;
  readonly alerts: readonly AlertEmailItem[];
  readonly links: NotificationEmailLinks;
}

export interface RenderedNotificationEmail extends RenderedEmail {
  readonly headers: Readonly<Record<string, string>>;
}

const LOCALES: Record<EmailLanguage, string> = { en: 'en-US', uk: 'uk-UA', ru: 'ru-RU' };
const MAX_AGENTS_SHOWN = 6;
const KNOWN_CRAWLERS = new Map(
  AI_CRAWLER_USER_AGENTS.map(({ userAgent }) => [userAgent.toLowerCase(), userAgent]),
);
const MAX_DOMAIN_LENGTH = 100;

/** A date in the account's zone; a zone this runtime does not know falls back to UTC. */
export function formatDateInZone(date: Date, language: EmailLanguage, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  };
  try {
    return new Intl.DateTimeFormat(LOCALES[language], { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat(LOCALES[language], { ...options, timeZone: 'UTC' }).format(date);
  }
}

/** A date as the end of a sentence: the uk and ru forms already end with a period ("р.", "г."). */
export function endingSentence(date: string): string {
  return date.endsWith('.') ? date : `${date}.`;
}

// The point of the pattern is to match control characters. The two joiners (U+200C, U+200D)
// stay: an emoji made of several, and some scripts, need them.
const CONTROL_AND_BIDI_CHARACTERS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Text that came from outside, made safe to print on one line: control and bidi
 * characters are dropped, runs of white space collapse, and the length is capped. It is
 * counted and cut in code points, so a cut never leaves half a character.
 */
export function plainText(value: string, maxLength: number): string {
  const cleaned = value.replace(CONTROL_AND_BIDI_CHARACTERS, ' ');
  const collapsed = cleaned.replace(/\s+/g, ' ').trim();
  const characters = Array.from(collapsed);
  return characters.length > maxLength
    ? `${characters.slice(0, maxLength - 1).join('')}…`
    : collapsed;
}

function metricValue(item: AlertEmailItem, name: string): number | string | null {
  return item.metric.find((entry) => entry.name === name)?.value ?? null;
}

function metricNumber(item: AlertEmailItem, name: string): number | null {
  const value = metricValue(item, name);
  const number = typeof value === 'string' ? Number(value) : value;
  return number !== null && Number.isFinite(number) ? Math.round(number) : null;
}

/**
 * The names of the AI crawlers a robots.txt blocks, from the list the check itself uses: any
 * other word in the metric is dropped, so data cannot put a name or a URL into the email.
 */
function agentNames(item: AlertEmailItem): string {
  const tokens = String(metricValue(item, 'agents') ?? '').split(/[\s,;]+/);
  const known = tokens.flatMap((token) => KNOWN_CRAWLERS.get(token.toLowerCase()) ?? []);
  return [...new Set(known)].slice(0, MAX_AGENTS_SHOWN).join(', ');
}

interface KindCopy {
  readonly unavailable: (status: number | null) => string;
  readonly blocked: (status: number | null) => string;
  readonly robots: (agents: string) => string;
  readonly expiring: (days: number | null) => string;
  readonly invalid: string;
  readonly ttfb: (ttfb: number | null, median: number | null, from: string | null) => string;
  readonly structuredData: string;
  readonly fallback: string;
  readonly returned: string;
}

const KIND_COPY: Record<EmailLanguage, KindCopy> = {
  en: {
    unavailable: (status) =>
      status === null
        ? 'Your site did not answer our weekly check.'
        : `Your site was unavailable to our weekly check (HTTP ${status}).`,
    blocked: (status) =>
      `Our weekly check was blocked${status === null ? '' : ` (HTTP ${status})`}. Visitors may be fine, but assistant crawlers may be blocked too.`,
    robots: (agents) =>
      `Your robots.txt blocks assistant crawlers${agents === '' ? '' : `: ${agents}`}.`,
    expiring: (days) =>
      days === null
        ? 'The TLS certificate of your site expires soon.'
        : `The TLS certificate of your site expires in ${days} days.`,
    invalid: 'The TLS certificate of your site is not valid.',
    ttfb: (ttfb, median, from) =>
      `The home page response time rose${ttfb === null ? '' : ` to ${ttfb} ms`}${median === null ? '' : ` (median of recent checks: ${median} ms)`}, measured weekly${from === null ? '' : ` from ${from}`}.`,
    structuredData: 'A page that had structured data (JSON-LD) no longer has it.',
    fallback: 'Our weekly check found a problem on your site.',
    returned: 'This problem was fixed before and came back.',
  },
  uk: {
    unavailable: (status) =>
      status === null
        ? 'Ваш сайт не відповів на нашу щотижневу перевірку.'
        : `Ваш сайт був недоступний для нашої щотижневої перевірки (HTTP ${status}).`,
    blocked: (status) =>
      `Нашу щотижневу перевірку заблоковано${status === null ? '' : ` (HTTP ${status})`}. Відвідувачі можуть заходити без проблем, але краулери асистентів теж можуть бути заблоковані.`,
    robots: (agents) =>
      `Ваш robots.txt блокує краулери асистентів${agents === '' ? '' : `: ${agents}`}.`,
    expiring: (days) =>
      days === null
        ? 'TLS-сертифікат вашого сайту невдовзі спливе.'
        : `TLS-сертифікат вашого сайту спливає через ${days} дн.`,
    invalid: 'TLS-сертифікат вашого сайту недійсний.',
    ttfb: (ttfb, median, from) =>
      `Час відповіді головної сторінки зріс${ttfb === null ? '' : ` до ${ttfb} мс`}${median === null ? '' : ` (медіана останніх перевірок: ${median} мс)`}, вимірюється щотижня${from === null ? '' : ` (точка вимірювання: ${from})`}.`,
    structuredData: 'Сторінка, яка мала структуровані дані (JSON-LD), більше їх не має.',
    fallback: 'Наша щотижнева перевірка знайшла проблему на вашому сайті.',
    returned: 'Цю проблему вже виправляли, і вона повернулася.',
  },
  ru: {
    unavailable: (status) =>
      status === null
        ? 'Ваш сайт не ответил на нашу еженедельную проверку.'
        : `Ваш сайт был недоступен для нашей еженедельной проверки (HTTP ${status}).`,
    blocked: (status) =>
      `Нашу еженедельную проверку заблокировали${status === null ? '' : ` (HTTP ${status})`}. Посетители могут заходить без проблем, но краулеры ассистентов тоже могут быть заблокированы.`,
    robots: (agents) =>
      `Ваш robots.txt блокирует краулеры ассистентов${agents === '' ? '' : `: ${agents}`}.`,
    expiring: (days) =>
      days === null
        ? 'TLS-сертификат вашего сайта скоро истечёт.'
        : `TLS-сертификат вашего сайта истекает через ${days} дн.`,
    invalid: 'TLS-сертификат вашего сайта недействителен.',
    ttfb: (ttfb, median, from) =>
      `Время ответа главной страницы выросло${ttfb === null ? '' : ` до ${ttfb} мс`}${median === null ? '' : ` (медиана последних проверок: ${median} мс)`}, измеряется еженедельно${from === null ? '' : ` (точка измерения: ${from})`}.`,
    structuredData:
      'Страница, у которой были структурированные данные (JSON-LD), больше их не имеет.',
    fallback: 'Наша еженедельная проверка нашла проблему на вашем сайте.',
    returned: 'Эту проблему уже исправляли, и она вернулась.',
  },
};

/** One alert as a sentence in the account's language: kind, metric, and "came back". */
export function describeAlert(item: AlertEmailItem, language: EmailLanguage): string {
  const copy = KIND_COPY[language];
  let sentence: string;
  switch (item.kind) {
    case 'site-unavailable':
      sentence = copy.unavailable(metricNumber(item, 'httpStatus'));
      break;
    case 'checker-blocked':
      sentence = copy.blocked(metricNumber(item, 'httpStatus'));
      break;
    case 'robots-blocks-ai':
      sentence = copy.robots(agentNames(item));
      break;
    case 'certificate-expiring':
      sentence = copy.expiring(metricNumber(item, 'daysLeft'));
      break;
    case 'certificate-invalid':
      sentence = copy.invalid;
      break;
    case 'ttfb-regressed':
      sentence = copy.ttfb(
        metricNumber(item, 'ttfbMs'),
        metricNumber(item, 'medianMs'),
        egressLocationName(metricValue(item, 'egressLocation'), language),
      );
      break;
    case 'structured-data-missing':
      sentence = copy.structuredData;
      break;
    default:
      sentence = copy.fallback;
  }
  return item.returned ? `${sentence} ${copy.returned}` : sentence;
}

interface AlertCopy {
  readonly subject: (domain: string) => string;
  readonly heading: string;
  readonly intro: (domain: string, date: string) => string;
  readonly cta: string;
  readonly settingsLabel: string;
  readonly unsubscribeLabel: string;
  readonly openLabel: string;
}

const ALERT_COPY: Record<EmailLanguage, AlertCopy> = {
  en: {
    subject: (domain) => `FluxRadar: new alerts for ${domain}`,
    heading: 'New alerts for your site',
    intro: (domain, date) => `${domain}, ${endingSentence(date)} Our weekly health check found:`,
    cta: 'Open your site in FluxRadar',
    settingsLabel: 'Notification settings',
    unsubscribeLabel: 'Unsubscribe from alert emails',
    openLabel: 'Open your site in FluxRadar',
  },
  uk: {
    subject: (domain) => `FluxRadar: нові попередження для ${domain}`,
    heading: 'Нові попередження про ваш сайт',
    intro: (domain, date) => `${domain}, ${endingSentence(date)} Наша щотижнева перевірка знайшла:`,
    cta: 'Відкрити сайт у FluxRadar',
    settingsLabel: 'Налаштування сповіщень',
    unsubscribeLabel: 'Відписатися від листів-попереджень',
    openLabel: 'Відкрити сайт у FluxRadar',
  },
  ru: {
    subject: (domain) => `FluxRadar: новые предупреждения для ${domain}`,
    heading: 'Новые предупреждения о вашем сайте',
    intro: (domain, date) => `${domain}, ${endingSentence(date)} Наша еженедельная проверка нашла:`,
    cta: 'Открыть сайт в FluxRadar',
    settingsLabel: 'Настройки уведомлений',
    unsubscribeLabel: 'Отписаться от писем-предупреждений',
    openLabel: 'Открыть сайт в FluxRadar',
  },
};

/** The RFC 8058 pair: a mail client shows a one-click unsubscribe button from these. */
export function unsubscribeHeaders(unsubscribeApiUrl: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${unsubscribeApiUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

export function emailLink(url: string, label: string): string {
  return `<a href="${emailText(url)}" style="color:${EMAIL_COLOR.linkInk};">${emailText(label)}</a>`;
}

export function renderMonitoringAlertEmail(input: AlertEmailInput): RenderedNotificationEmail {
  const copy = ALERT_COPY[input.language];
  const domain = plainText(input.domain, MAX_DOMAIN_LENGTH);
  const date = formatDateInZone(input.openedAt, input.language, input.timeZone);
  const intro = copy.intro(domain, date);
  const lines = input.alerts.map((alert) => describeAlert(alert, input.language));
  const subject = copy.subject(domain);
  const { links } = input;
  const text = [
    copy.heading,
    '',
    intro,
    ...lines.map((line) => `- ${line}`),
    '',
    `${copy.openLabel}: ${links.siteUrl}`,
    '',
    `${copy.settingsLabel}: ${links.settingsUrl}`,
    `${copy.unsubscribeLabel}: ${links.unsubscribePageUrl}`,
  ].join('\n');
  const listHtml = lines.map((line) => `&bull; ${emailText(line)}`).join('<br>');
  return {
    subject,
    text,
    html: renderEmailLayout({
      language: input.language,
      title: emailText(subject),
      preheader: emailText(lines[0] ?? copy.heading),
      heading: emailText(copy.heading),
      introText: `${emailText(intro)}<br><br>${listHtml}`,
      ctaLabel: emailText(copy.cta),
      ctaUrl: links.siteUrl,
      expiryNote: emailLink(links.settingsUrl, copy.settingsLabel),
      ignoreNote: emailLink(links.unsubscribePageUrl, copy.unsubscribeLabel),
    }),
    headers: unsubscribeHeaders(links.unsubscribeApiUrl),
  };
}
