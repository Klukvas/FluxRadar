// What the bot says, in en/uk/ru. Every message is plain text: it is sent without `parse_mode`,
// so nothing in it is read as markup.
//
// An alert message carries the domain, the alert kinds and metrics as words, the date and one
// link into the app. The domain is the only string that comes from outside, and it is cleaned
// first. No answer text, entity names or cited URLs (D-C13, D-C63). The alert sentences are the
// alert email's own, so both channels say the same thing.

import type { NotificationLanguage } from '@fluxradar/contracts';

import {
  describeAlert,
  endingSentence,
  formatDateInZone,
  plainText,
  type AlertEmailItem,
} from '../../email/monitoring-alert-email.ts';

/** More alerts than this in one run are summed up as "and N more". */
export const MAX_ALERTS_IN_MESSAGE = 10;
const MAX_DOMAIN_LENGTH = 100;

export interface AlertMessageInput {
  readonly language: NotificationLanguage;
  readonly domain: string;
  readonly openedAt: Date;
  readonly timeZone: string;
  readonly alerts: readonly AlertEmailItem[];
  /** The site in the app: the one link the message carries. */
  readonly siteUrl: string;
}

interface MessageCopy {
  readonly heading: (domain: string) => string;
  readonly intro: (date: string) => string;
  readonly more: (count: number) => string;
  readonly open: string;
  readonly footer: string;
  readonly linked: string;
  readonly invalidCode: string;
  readonly stopped: string;
  readonly notLinked: string;
}

const COPY: Record<NotificationLanguage, MessageCopy> = {
  en: {
    heading: (domain) => `FluxRadar: new alerts for ${domain}`,
    intro: (date) => `${endingSentence(date)} Our weekly health check found:`,
    more: (count) => `…and ${count} more.`,
    open: 'Open your site in FluxRadar:',
    footer: 'Send /stop to turn off Telegram messages.',
    linked:
      'FluxRadar: this chat is connected. Alerts and a weekly digest about your sites will come here. Send /stop to disconnect.',
    invalidCode:
      'This code is not valid or has expired. Create a new one in FluxRadar notification settings.',
    stopped:
      'Telegram messages are off for this chat. You can connect again in FluxRadar notification settings.',
    notLinked: 'This chat is not connected to FluxRadar.',
  },
  uk: {
    heading: (domain) => `FluxRadar: нові попередження для ${domain}`,
    intro: (date) => `${endingSentence(date)} Наша щотижнева перевірка знайшла:`,
    more: (count) => `…і ще ${count}.`,
    open: 'Відкрити сайт у FluxRadar:',
    footer: 'Надішліть /stop, щоб вимкнути повідомлення в Telegram.',
    linked:
      'FluxRadar: цей чат підключено. Сюди надходитимуть попередження та щотижневий дайджест про ваші сайти. Надішліть /stop, щоб відключити.',
    invalidCode:
      'Цей код недійсний або строк його дії минув. Створіть новий у налаштуваннях сповіщень FluxRadar.',
    stopped:
      'Повідомлення в Telegram для цього чату вимкнено. Підключити знову можна в налаштуваннях сповіщень FluxRadar.',
    notLinked: 'Цей чат не підключено до FluxRadar.',
  },
  ru: {
    heading: (domain) => `FluxRadar: новые предупреждения для ${domain}`,
    intro: (date) => `${endingSentence(date)} Наша еженедельная проверка нашла:`,
    more: (count) => `…и ещё ${count}.`,
    open: 'Открыть сайт в FluxRadar:',
    footer: 'Отправьте /stop, чтобы выключить сообщения в Telegram.',
    linked:
      'FluxRadar: этот чат подключён. Сюда будут приходить предупреждения и еженедельный дайджест о ваших сайтах. Отправьте /stop, чтобы отключить.',
    invalidCode:
      'Этот код недействителен или срок его действия истёк. Создайте новый в настройках уведомлений FluxRadar.',
    stopped:
      'Сообщения в Telegram для этого чата выключены. Подключить снова можно в настройках уведомлений FluxRadar.',
    notLinked: 'Этот чат не подключён к FluxRadar.',
  },
};

/** The last line of every notification, alerts and digest alike. */
export const stopFooter = (language: NotificationLanguage): string => COPY[language].footer;

/** The one message of a health run: every alert of the run that may be sent. */
export function renderAlertMessage(input: AlertMessageInput): string {
  const copy = COPY[input.language];
  const domain = plainText(input.domain, MAX_DOMAIN_LENGTH);
  const shown = input.alerts.slice(0, MAX_ALERTS_IN_MESSAGE);
  const hidden = input.alerts.length - shown.length;
  const lines = [
    copy.heading(domain),
    copy.intro(formatDateInZone(input.openedAt, input.language, input.timeZone)),
    ...shown.map((alert) => `• ${describeAlert(alert, input.language)}`),
    ...(hidden > 0 ? [copy.more(hidden)] : []),
    '',
    copy.open,
    input.siteUrl,
    '',
    copy.footer,
  ];
  return lines.join('\n');
}

export type BotReply = 'linked' | 'invalid-code' | 'stopped' | 'not-linked';

export function renderBotReply(reply: BotReply, language: NotificationLanguage): string {
  const copy = COPY[language];
  switch (reply) {
    case 'linked':
      return copy.linked;
    case 'invalid-code':
      return copy.invalidCode;
    case 'stopped':
      return copy.stopped;
    case 'not-linked':
      return copy.notLinked;
  }
}

/** A chat's `language_code` (an IETF tag such as `uk` or `ru-RU`) as one we write in. */
export function languageOfCode(languageCode: string | undefined): NotificationLanguage {
  const primary = (languageCode ?? '').toLowerCase().split('-')[0];
  return primary === 'uk' || primary === 'ru' ? primary : 'en';
}
