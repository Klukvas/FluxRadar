// The weekly digest as one Telegram message: the short form of the digest email, built from the
// same `DigestContent`, so both channels report the same numbers.
//
// It is narrower than the email on purpose. As in an alert message, the domain is the only string
// that comes from outside and there is one link, into the app (D-C63): no question texts, action
// titles or entity names. Plain text, no `parse_mode`.

import type { PrismaClient } from '@prisma/client';
import type { NotificationLanguage } from '@fluxradar/contracts';

import { formatDateInZone, plainText } from '../../email/monitoring-alert-email.ts';
import {
  buildDigestContent,
  type DigestContent,
  type DigestSiteContent,
} from '../alerts/digest-content.ts';
import { loadDigestSource } from '../alerts/digest-data.ts';
import { appUrl, sitePageUrl } from '../alerts/notification-links.ts';
import type { NotificationSettings } from '../alerts/settings.ts';

/** More sites than this are summed up as "and N more": the message has to stay readable. */
export const MAX_SITES_IN_DIGEST = 10;
const MAX_DOMAIN_LENGTH = 100;
const SITES_PATH = '/monitoring';

interface DigestMessageCopy {
  readonly heading: string;
  readonly week: (from: string, to: string) => string;
  readonly visibility: (percent: number) => string;
  readonly change: (deltaPp: number) => string;
  readonly notEnoughData: string;
  readonly gained: (count: number) => string;
  readonly lost: (count: number) => string;
  readonly noMention: (count: number) => string;
  readonly openAlerts: (count: number) => string;
  readonly moreSites: (count: number) => string;
  readonly open: string;
  readonly footer: string;
}

const signed = (value: number): string => `${value > 0 ? '+' : ''}${value}`;

const COPY: Record<NotificationLanguage, DigestMessageCopy> = {
  en: {
    heading: 'FluxRadar: your weekly digest',
    week: (from, to) => `${from} – ${to}`,
    visibility: (percent) => `Mentioned in ${percent}% of answers.`,
    change: (deltaPp) => `${signed(deltaPp)} percentage points against the previous week.`,
    notEnoughData: 'Not enough data yet to show a visibility share.',
    gained: (count) => `Questions that gained a mention: ${count}`,
    lost: (count) => `Questions that lost a mention: ${count}`,
    noMention: (count) => `Questions with no mention: ${count}`,
    openAlerts: (count) => `Open alerts: ${count}`,
    moreSites: (count) => `…and ${count} more sites in FluxRadar.`,
    open: 'Open the details in FluxRadar:',
    footer: 'Send /stop to turn off Telegram messages.',
  },
  uk: {
    heading: 'FluxRadar: ваш щотижневий дайджест',
    week: (from, to) => `${from} – ${to}`,
    visibility: (percent) => `Згадки у ${percent}% відповідей.`,
    change: (deltaPp) => `${signed(deltaPp)} в. п. порівняно з попереднім тижнем.`,
    notEnoughData: 'Поки замало даних, щоб показати частку видимості.',
    gained: (count) => `Запитань, де з’явилася згадка: ${count}`,
    lost: (count) => `Запитань, де згадка зникла: ${count}`,
    noMention: (count) => `Запитань без згадок: ${count}`,
    openAlerts: (count) => `Відкриті сповіщення: ${count}`,
    moreSites: (count) => `…і ще сайтів у FluxRadar: ${count}.`,
    open: 'Подробиці у FluxRadar:',
    footer: 'Надішліть /stop, щоб вимкнути повідомлення в Telegram.',
  },
  ru: {
    heading: 'FluxRadar: ваш еженедельный дайджест',
    week: (from, to) => `${from} – ${to}`,
    visibility: (percent) => `Упоминания в ${percent}% ответов.`,
    change: (deltaPp) => `${signed(deltaPp)} п. п. по сравнению с прошлой неделей.`,
    notEnoughData: 'Пока мало данных, чтобы показать долю видимости.',
    gained: (count) => `Вопросов, где появилось упоминание: ${count}`,
    lost: (count) => `Вопросов, где упоминание пропало: ${count}`,
    noMention: (count) => `Вопросов без упоминаний: ${count}`,
    openAlerts: (count) => `Открытые уведомления: ${count}`,
    moreSites: (count) => `…и ещё сайтов в FluxRadar: ${count}.`,
    open: 'Подробности в FluxRadar:',
    footer: 'Отправьте /stop, чтобы выключить сообщения в Telegram.',
  },
};

/** The host alone: a scheme would turn the domain line into a second link. */
function hostOf(domain: string): string {
  return plainText(domain.replace(/^https?:\/\//i, '').replace(/\/+$/, ''), MAX_DOMAIN_LENGTH);
}

function siteLines(site: DigestSiteContent, copy: DigestMessageCopy): string[] {
  const { headline } = site;
  const openAlerts = site.alerts.length + site.alertsNotListed;
  return [
    hostOf(site.domain),
    ...(headline.kind === 'measured'
      ? [
          copy.visibility(headline.sharePercent),
          ...(headline.deltaPp === null ? [] : [copy.change(headline.deltaPp)]),
        ]
      : [copy.notEnoughData]),
    ...(site.gained.count > 0 ? [copy.gained(site.gained.count)] : []),
    ...(site.lost.count > 0 ? [copy.lost(site.lost.count)] : []),
    ...(site.noMentionCount > 0 ? [copy.noMention(site.noMentionCount)] : []),
    ...(openAlerts > 0 ? [copy.openAlerts(openAlerts)] : []),
    '',
  ];
}

export function renderDigestMessage(
  language: NotificationLanguage,
  content: DigestContent,
  link: string,
): string {
  const copy = COPY[language];
  const shown = content.sites.slice(0, MAX_SITES_IN_DIGEST);
  const hidden = content.sites.length - shown.length;
  const lines = [
    copy.heading,
    copy.week(
      formatDateInZone(content.weekStart, language, 'UTC'),
      formatDateInZone(content.weekLastDay, language, 'UTC'),
    ),
    '',
    ...shown.flatMap((site) => siteLines(site, copy)),
    ...(hidden > 0 ? [copy.moreSites(hidden), ''] : []),
    copy.open,
    link,
    '',
    copy.footer,
  ];
  return lines.join('\n');
}

export interface DigestMessageInput {
  readonly accountId: string;
  /** The ISO week the digest reports, `2027-W01`. */
  readonly week: string;
  readonly settings: NotificationSettings;
  readonly frontendOrigin: string;
  readonly graceDays: number;
}

/** The message of one account's digest, or null when the week has nothing to say. */
export async function prepareDigestMessage(
  prisma: PrismaClient,
  input: DigestMessageInput,
): Promise<string | null> {
  const { frontendOrigin, graceDays } = input;
  const source = await loadDigestSource(
    { prisma, graceDays, frontendOrigin },
    // No actions: the message does not print them, and reading them would refresh the list twice.
    { accountId: input.accountId, week: input.week, settings: input.settings, actions: [] },
  );
  if (source === null) return null;
  const content = buildDigestContent(source);
  const [first, ...others] = content.sites;
  const link =
    first !== undefined && others.length === 0
      ? sitePageUrl(frontendOrigin, first.siteId)
      : appUrl(frontendOrigin, SITES_PATH);
  if (link === null) throw new Error('the sites path is not an app path');
  return renderDigestMessage(input.settings.notificationLanguage, content, link);
}
