// The weekly digest email. It prints `DigestContent` (metrics, the customer's own question texts
// and links into the app) in the account's language and time zone. Never answer text, entity
// names or cited URLs (D-C13, D-C63): the content it is handed holds none.

import type {
  DigestActionContent,
  DigestContent,
  DigestHeadline,
  DigestSiteContent,
  TrendDirection,
} from '../monitoring/alerts/digest-content.ts';
import { SITES_PATH } from '../monitoring/alerts/notification-links.ts';
import { renderEmailLayout } from './email-layout.ts';
import {
  describeAlert,
  emailLink,
  formatDateInZone,
  plainText,
  unsubscribeHeaders,
  type EmailLanguage,
  type NotificationEmailLinks,
  type RenderedNotificationEmail,
} from './monitoring-alert-email.ts';
import { emailText } from './mailer.ts';

export interface DigestEmailInput {
  readonly language: EmailLanguage;
  readonly timeZone: string;
  readonly content: DigestContent;
  /** `siteUrl` is the first site's page; the others are in the content. */
  readonly links: NotificationEmailLinks;
}

interface DigestCopy {
  readonly subject: (week: string) => string;
  readonly heading: string;
  readonly intro: (weekLabel: string, range: string) => string;
  readonly cta: string;
  readonly settingsLabel: string;
  readonly unsubscribeLabel: string;
  readonly openSiteLabel: string;
  readonly openSiteListLabel: string;
  readonly notEnoughData: string;
  readonly visibility: (
    percent: number,
    engines: string,
    answers: number,
    window: string,
  ) => string;
  readonly change: (deltaPp: number) => string;
  readonly direction: Record<TrendDirection, string>;
  readonly best: string;
  readonly bestLine: (text: string, percent: number, mentioned: number, answered: number) => string;
  readonly gained: (count: number) => string;
  readonly lost: (count: number) => string;
  readonly noMention: (count: number) => string;
  readonly alerts: string;
  readonly heldBack: string;
  readonly moreAlerts: (count: number) => string;
  readonly actions: string;
  readonly isNew: string;
  readonly openSince: (date: string) => string;
}

const DIGEST_COPY: Record<EmailLanguage, DigestCopy> = {
  en: {
    subject: (week) => `FluxRadar weekly digest, ${week}`,
    heading: 'Your weekly AI visibility digest',
    intro: (weekLabel, range) => `Week ${weekLabel} (${range}).`,
    cta: 'Open FluxRadar',
    settingsLabel: 'Notification settings',
    unsubscribeLabel: 'Unsubscribe from the weekly digest',
    openSiteLabel: 'Open this site in FluxRadar',
    openSiteListLabel: 'Open your sites in FluxRadar',
    notEnoughData: 'Not enough data yet to show a visibility share.',
    visibility: (percent, engines, answers, window) =>
      `Mentioned in ${percent}% of answers (${engines}; ${answers} answers; weeks ${window}).`,
    change: (deltaPp) =>
      `${deltaPp > 0 ? '+' : ''}${deltaPp} percentage points against the previous week.`,
    direction: {
      up: 'Trend: up.',
      down: 'Trend: down.',
      stable: 'Trend: stable.',
      'not-enough-data': 'Trend: not enough data yet.',
    },
    best: 'Best questions',
    bestLine: (text, percent, mentioned, answered) =>
      `${text}: ${percent}% (${mentioned} of ${answered} answers)`,
    gained: (count) => `Gained a mention this week (${count})`,
    lost: (count) => `Lost a mention this week (${count})`,
    noMention: (count) => `Questions with no mention: ${count}`,
    alerts: 'Open alerts',
    heldBack: 'not emailed because the daily alert limit was reached',
    moreAlerts: (count) => `and ${count} more in the app`,
    actions: 'What to do first',
    isNew: 'new',
    openSince: (date) => `open since ${date}`,
  },
  uk: {
    subject: (week) => `Щотижневий дайджест FluxRadar, ${week}`,
    heading: 'Ваш щотижневий дайджест видимості в ШІ',
    intro: (weekLabel, range) => `Тиждень ${weekLabel} (${range}).`,
    cta: 'Відкрити FluxRadar',
    settingsLabel: 'Налаштування сповіщень',
    unsubscribeLabel: 'Відписатися від щотижневого дайджесту',
    openSiteLabel: 'Відкрити цей сайт у FluxRadar',
    openSiteListLabel: 'Відкрити ваші сайти у FluxRadar',
    notEnoughData: 'Поки замало даних, щоб показати частку видимості.',
    visibility: (percent, engines, answers, window) =>
      `Згадки у ${percent}% відповідей (${engines}; відповідей: ${answers}; тижні ${window}).`,
    change: (deltaPp) => `${deltaPp > 0 ? '+' : ''}${deltaPp} в. п. порівняно з попереднім тижнем.`,
    direction: {
      up: 'Тренд: зростання.',
      down: 'Тренд: зниження.',
      stable: 'Тренд: стабільно.',
      'not-enough-data': 'Тренд: поки замало даних.',
    },
    best: 'Найкращі запитання',
    bestLine: (text, percent, mentioned, answered) =>
      `${text}: ${percent}% (${mentioned} з ${answered} відповідей)`,
    gained: (count) => `З’явилася згадка цього тижня (${count})`,
    lost: (count) => `Згадка зникла цього тижня (${count})`,
    noMention: (count) => `Запитань без згадок: ${count}`,
    alerts: 'Відкриті попередження',
    heldBack: 'не надіслано листом через денний ліміт попереджень',
    moreAlerts: (count) => `і ще ${count} у застосунку`,
    actions: 'Що зробити спочатку',
    isNew: 'нове',
    openSince: (date) => `відкрито з ${date}`,
  },
  ru: {
    subject: (week) => `Еженедельный дайджест FluxRadar, ${week}`,
    heading: 'Ваш еженедельный дайджест видимости в ИИ',
    intro: (weekLabel, range) => `Неделя ${weekLabel} (${range}).`,
    cta: 'Открыть FluxRadar',
    settingsLabel: 'Настройки уведомлений',
    unsubscribeLabel: 'Отписаться от еженедельного дайджеста',
    openSiteLabel: 'Открыть этот сайт в FluxRadar',
    openSiteListLabel: 'Открыть ваши сайты в FluxRadar',
    notEnoughData: 'Пока мало данных, чтобы показать долю видимости.',
    visibility: (percent, engines, answers, window) =>
      `Упоминания в ${percent}% ответов (${engines}; ответов: ${answers}; недели ${window}).`,
    change: (deltaPp) =>
      `${deltaPp > 0 ? '+' : ''}${deltaPp} п. п. по сравнению с прошлой неделей.`,
    direction: {
      up: 'Тренд: рост.',
      down: 'Тренд: снижение.',
      stable: 'Тренд: стабильно.',
      'not-enough-data': 'Тренд: пока мало данных.',
    },
    best: 'Лучшие вопросы',
    bestLine: (text, percent, mentioned, answered) =>
      `${text}: ${percent}% (${mentioned} из ${answered} ответов)`,
    gained: (count) => `Появилось упоминание на этой неделе (${count})`,
    lost: (count) => `Упоминание пропало на этой неделе (${count})`,
    noMention: (count) => `Вопросов без упоминаний: ${count}`,
    alerts: 'Открытые предупреждения',
    heldBack: 'не отправлено письмом из-за дневного лимита предупреждений',
    moreAlerts: (count) => `и ещё ${count} в приложении`,
    actions: 'Что сделать в первую очередь',
    isNew: 'новое',
    openSince: (date) => `открыто с ${date}`,
  },
};

/** One printable line: a bold title, a plain line, a bullet, or a label above bullets. */
interface DigestLine {
  readonly kind: 'site' | 'plain' | 'bullet' | 'label' | 'link';
  readonly text: string;
  readonly url?: string;
}

function headlineLines(headline: DigestHeadline, copy: DigestCopy): readonly DigestLine[] {
  if (headline.kind === 'not-enough-data') return [{ kind: 'plain', text: copy.notEnoughData }];
  const lines: DigestLine[] = [
    {
      kind: 'plain',
      text: copy.visibility(
        headline.sharePercent,
        headline.engines.join(', '),
        headline.answered,
        `${headline.fromWeek} – ${headline.toWeek}`,
      ),
    },
  ];
  if (headline.deltaPp !== null) {
    lines.push({ kind: 'plain', text: copy.change(headline.deltaPp) });
  }
  lines.push({ kind: 'plain', text: copy.direction[headline.direction] });
  return lines;
}

function changeLines(label: string, change: DigestSiteContent['gained']): readonly DigestLine[] {
  if (change.count === 0) return [];
  return [
    { kind: 'label', text: label },
    ...change.texts.map((text): DigestLine => ({ kind: 'bullet', text })),
  ];
}

function siteLines(
  site: DigestSiteContent,
  input: DigestEmailInput,
  copy: DigestCopy,
): DigestLine[] {
  const { language, timeZone } = input;
  const lines: DigestLine[] = [
    { kind: 'site', text: site.domain },
    ...headlineLines(site.headline, copy),
  ];
  if (site.best.length > 0) {
    lines.push({ kind: 'label', text: copy.best });
    for (const line of site.best) {
      lines.push({
        kind: 'bullet',
        text: copy.bestLine(line.text, line.sharePercent, line.mentioned, line.answered),
      });
    }
  }
  lines.push(...changeLines(copy.gained(site.gained.count), site.gained));
  lines.push(...changeLines(copy.lost(site.lost.count), site.lost));
  if (site.noMentionCount > 0)
    lines.push({ kind: 'plain', text: copy.noMention(site.noMentionCount) });
  if (site.alerts.length > 0) {
    lines.push({ kind: 'label', text: copy.alerts });
    for (const alert of site.alerts) {
      const opened = formatDateInZone(alert.openedAt, language, timeZone);
      const held = alert.heldBack ? ` (${copy.heldBack})` : '';
      lines.push({ kind: 'bullet', text: `${opened}: ${describeAlert(alert, language)}${held}` });
    }
    if (site.alertsNotListed > 0) {
      lines.push({ kind: 'plain', text: copy.moreAlerts(site.alertsNotListed) });
    }
  }
  lines.push({ kind: 'link', text: copy.openSiteLabel, url: site.siteUrl });
  return lines;
}

function actionLine(
  action: DigestActionContent,
  input: DigestEmailInput,
  copy: DigestCopy,
): string {
  const mark = action.isNewOrChanged
    ? copy.isNew
    : action.openSince === null
      ? null
      : copy.openSince(formatDateInZone(action.openSince, input.language, input.timeZone));
  return mark === null ? action.title : `${action.title} (${mark})`;
}

function digestLines(input: DigestEmailInput, copy: DigestCopy): DigestLine[] {
  const lines = input.content.sites.flatMap((site) => siteLines(site, input, copy));
  if (input.content.actions.length > 0) {
    lines.push({ kind: 'site', text: copy.actions });
    for (const action of input.content.actions) {
      lines.push({ kind: 'bullet', text: actionLine(action, input, copy) });
      if (action.url !== null) {
        // A folded line of several sites links to the list of them, and says so.
        const label = action.url.endsWith(SITES_PATH) ? copy.openSiteListLabel : copy.openSiteLabel;
        lines.push({ kind: 'link', text: label, url: action.url });
      }
    }
  }
  return lines;
}

function textOf(lines: readonly DigestLine[]): string {
  return lines
    .map((line) => {
      switch (line.kind) {
        case 'site':
          return `\n${line.text}`;
        case 'bullet':
          return `- ${line.text}`;
        case 'link':
          return `${line.text}: ${line.url ?? ''}`;
        case 'label':
          return `${line.text}:`;
        default:
          return line.text;
      }
    })
    .join('\n');
}

function htmlOf(lines: readonly DigestLine[]): string {
  return lines
    .map((line) => {
      switch (line.kind) {
        case 'site':
          return `<br><strong>${emailText(line.text)}</strong>`;
        case 'bullet':
          return `&bull; ${emailText(line.text)}`;
        case 'link':
          return emailLink(line.url ?? '', line.text);
        case 'label':
          return `<em>${emailText(line.text)}:</em>`;
        default:
          return emailText(line.text);
      }
    })
    .join('<br>');
}

export function renderMonitoringDigestEmail(input: DigestEmailInput): RenderedNotificationEmail {
  const copy = DIGEST_COPY[input.language];
  const { content, links } = input;
  const range = `${formatDateInZone(content.weekStart, input.language, 'UTC')} – ${formatDateInZone(content.weekLastDay, input.language, 'UTC')}`;
  const intro = copy.intro(content.week, range);
  const lines = digestLines(input, copy);
  const subject = copy.subject(content.week);
  const text = [
    copy.heading,
    '',
    intro,
    textOf(lines),
    '',
    `${copy.settingsLabel}: ${links.settingsUrl}`,
    `${copy.unsubscribeLabel}: ${links.unsubscribePageUrl}`,
  ].join('\n');
  return {
    subject,
    text,
    html: renderEmailLayout({
      language: input.language,
      title: emailText(subject),
      preheader: emailText(plainText(intro, 120)),
      heading: emailText(copy.heading),
      introText: `${emailText(intro)}<br>${htmlOf(lines)}`,
      ctaLabel: emailText(copy.cta),
      ctaUrl: links.siteUrl,
      expiryNote: emailLink(links.settingsUrl, copy.settingsLabel),
      ignoreNote: emailLink(links.unsubscribePageUrl, copy.unsubscribeLabel),
    }),
    headers: unsubscribeHeaders(links.unsubscribeApiUrl),
  };
}
