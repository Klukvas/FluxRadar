import { apiRequest } from './api';
import { trackFreeCheckRequested } from './funnel-analytics';
import type { Language } from './i18n';
import { plausibleGoal } from './plausible';
import { normalizeSiteAddress } from './site-address-input';

/** Count the site where it is first submitted, before any email delivery attempt. */
export function submitFreeCheckSite(
  address: string,
  signedIn: boolean,
  requestedOrigin: string | null = null,
) {
  const parsed = normalizeSiteAddress(address);
  if (parsed.ok && parsed.origin !== requestedOrigin) trackFreeCheckRequested(signedIn);
  return parsed;
}

export async function requestFreeCheckLink(email: string, site: string, language: Language) {
  await apiRequest('/auth/free-check-link', {
    method: 'POST',
    body: JSON.stringify({ email, site, language }),
  });
  plausibleGoal('free_check_link_sent');
}

export const freeCheckLinkCopy = {
  en: {
    send: 'Email me the free check',
    inbox: 'Check your inbox',
    pricing: 'Email me a free check link',
    sending: 'Sending…',
    expired: 'This link has expired or was already used. Send yourself a new one below.',
    lead: "We'll email you a link. Open it to start the check. No password needed.",
    instruction: 'We sent a link to {email}. Open it within 24 hours. No email? Check Spam.',
    resend: 'Resend link',
    change: 'Change email',
    site: 'Website address',
    invalid: 'Enter a valid website address.',
    close: 'Close',
    failed: 'Could not request the link. Please try again later.',
    claimed:
      'This site has already used its free check. Basic checks up to 5,000 public pages for a one-time payment. No separate registration or password required.',
  },
  uk: {
    send: 'Надіслати посилання на перевірку',
    inbox: 'Перевірте пошту',
    pricing: 'Надіслати посилання на безкоштовну перевірку',
    sending: 'Надсилаємо…',
    expired: 'Посилання вже не діє або ним уже скористалися. Надішліть собі нове нижче.',
    lead: 'Ми надішлемо посилання на пошту. Відкрийте його, щоб почати перевірку. Пароль не потрібен.',
    instruction:
      'Ми надіслали посилання на {email}. Відкрийте його протягом 24 годин. Немає листа? Перегляньте «Спам».',
    resend: 'Надіслати ще раз',
    change: 'Змінити адресу пошти',
    site: 'Адреса сайту',
    invalid: 'Введіть коректну адресу сайту.',
    close: 'Закрити',
    failed: 'Не вдалося надіслати запит. Спробуйте пізніше.',
    claimed:
      'Цей сайт уже пройшов безкоштовну перевірку. Basic перевіряє до 5 000 відкритих сторінок за разову оплату. Окрема реєстрація та пароль не потрібні.',
  },
  ru: {
    send: 'Получить ссылку на проверку',
    inbox: 'Проверьте почту',
    pricing: 'Прислать ссылку на бесплатную проверку',
    sending: 'Отправляем…',
    expired: 'Ссылка уже не действует или ею уже воспользовались. Отправьте себе новую ниже.',
    lead: 'Мы пришлём ссылку на почту. Откройте её, чтобы начать проверку. Пароль не нужен.',
    instruction:
      'Мы отправили ссылку на {email}. Откройте её в течение 24 часов. Письма нет? Загляните в «Спам».',
    resend: 'Отправить ещё раз',
    change: 'Изменить почту',
    site: 'Адрес сайта',
    invalid: 'Введите корректный адрес сайта.',
    close: 'Закрыть',
    failed: 'Не удалось отправить запрос. Попробуйте позже.',
    claimed:
      'Этот сайт уже прошёл бесплатную проверку. Basic проверяет до 5 000 открытых страниц за разовую оплату. Отдельная регистрация и пароль не нужны.',
  },
};
