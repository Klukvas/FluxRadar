import { renderEmailLayout } from './email-layout.ts';
import { emailText } from './mailer.ts';

const copy = {
  en: [
    'Your free homepage check',
    'You asked FluxRadar for a free check of {site}. Open the link to start it.',
    'Start free check',
    'This link works once and expires in 24 hours.',
    'If you did not request this check, ignore this email.',
  ],
  uk: [
    'Безкоштовна перевірка головної сторінки',
    'Ви попросили FluxRadar безкоштовно перевірити {site}. Відкрийте посилання, щоб почати.',
    'Почати перевірку',
    'Посилання одноразове й діє 24 години.',
    'Якщо ви не просили перевірку, проігноруйте цей лист.',
  ],
  ru: [
    'Бесплатная проверка главной страницы',
    'Вы попросили FluxRadar бесплатно проверить {site}. Откройте ссылку, чтобы начать.',
    'Начать проверку',
    'Ссылка одноразовая и действует 24 часа.',
    'Если вы не запрашивали проверку, проигнорируйте это письмо.',
  ],
} as const;

export function renderFreeCheckLinkEmail(link: string, site: string, language: keyof typeof copy) {
  const [subject, intro, ctaLabel, expiryNote, ignoreNote] = copy[language];
  const description = intro.replace('{site}', () => site);
  return {
    subject,
    text: `${description}\n${link}\n${expiryNote}\n${ignoreNote}`,
    html: renderEmailLayout({
      language,
      title: subject,
      preheader: expiryNote,
      heading: subject,
      introText: emailText(description),
      ctaLabel,
      ctaUrl: link,
      expiryNote,
      ignoreNote,
    }),
  };
}
