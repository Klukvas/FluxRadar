import { renderEmailLayout } from './email-layout.ts';
import { emailText } from './mailer.ts';
import type { RenderedEmail } from './verification-email.ts';

type Language = 'en' | 'uk' | 'ru';

export interface RenewalReminderDetails {
  readonly planName: string;
  readonly renewalDate: Date;
  readonly amountCents: number;
  /** Where the customer manages or cancels the subscription. */
  readonly manageUrl: string;
  readonly language: Language;
}

const copy: Record<
  Language,
  {
    readonly subject: string;
    readonly intro: string;
    readonly cta: string;
    readonly note: string;
    readonly ignore: string;
  }
> = {
  en: {
    subject: 'Your FluxRadar yearly plan renews on {date}',
    intro:
      'Your {plan} yearly plan renews automatically on {date} and {price} (USD) will be charged to the card on file. If you do not want to renew, cancel before that day and you keep access until the plan ends.',
    cta: 'Manage subscription',
    note: 'You can cancel any time on the subscription page. Prices are in USD; your bank may show a different currency.',
    ignore: 'Nothing to do if you want to keep your plan.',
  },
  uk: {
    subject: 'Ваш річний план FluxRadar поновиться {date}',
    intro:
      'Річний план {plan} автоматично поновиться {date}: з картки буде списано {price} (USD). Якщо поновлення не потрібне, скасуйте підписку до цього дня, і доступ збережеться до кінця оплаченого періоду.',
    cta: 'Керувати підпискою',
    note: 'Скасувати можна будь-коли на сторінці підписки. Ціни в USD; банк може показати іншу валюту.',
    ignore: 'Якщо хочете залишити план, нічого робити не потрібно.',
  },
  ru: {
    subject: 'Ваш годовой план FluxRadar продлится {date}',
    intro:
      'Годовой план {plan} автоматически продлится {date}: с карты будет списано {price} (USD). Если продление не нужно, отмените подписку до этого дня, и доступ сохранится до конца оплаченного периода.',
    cta: 'Управлять подпиской',
    note: 'Отменить можно в любой момент на странице подписки. Цены в USD; банк может показать другую валюту.',
    ignore: 'Если хотите оставить план, делать ничего не нужно.',
  },
};

const LOCALES: Record<Language, string> = { en: 'en-US', uk: 'uk-UA', ru: 'ru-RU' };

function formatDate(date: Date, language: Language): string {
  return new Intl.DateTimeFormat(LOCALES[language], {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function renderSubscriptionRenewalReminderEmail(
  details: RenewalReminderDetails,
): RenderedEmail {
  const text = copy[details.language];
  const date = formatDate(details.renewalDate, details.language);
  const fill = (template: string) =>
    template
      .replace('{date}', () => date)
      .replace('{plan}', () => details.planName)
      .replace('{price}', () => formatPrice(details.amountCents));
  const subject = fill(text.subject);
  const intro = fill(text.intro);
  return {
    subject,
    text: `${intro}\n${details.manageUrl}\n${text.note}`,
    html: renderEmailLayout({
      language: details.language,
      title: emailText(subject),
      preheader: emailText(intro),
      heading: emailText(subject),
      introText: emailText(intro),
      ctaLabel: text.cta,
      ctaUrl: details.manageUrl,
      expiryNote: emailText(text.note),
      ignoreNote: emailText(text.ignore),
    }),
  };
}
