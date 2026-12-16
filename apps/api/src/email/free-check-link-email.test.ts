import { expect, it } from 'vitest';
import { renderFreeCheckLinkEmail } from './free-check-link-email.ts';

it.each([
  ['en', 'Start free check'],
  ['uk', 'Почати перевірку'],
  ['ru', 'Начать проверку'],
] as const)('renders the one-use link in %s', (language, cta) => {
  const site = 'https://shop.example.com';
  const link = 'https://app.example.com/?sign_in_token=123&lang=' + language;
  const email = renderFreeCheckLinkEmail(link, site, language);
  expect(email.html).toContain(cta);
  expect(email.html).toContain(link.replace('&', '&amp;'));
  expect(email.html).toContain(`lang="${language}"`);
  expect(email.text).toContain(link);
  expect(email.text).toContain(site);
  expect(email.text).toContain('24');
});
