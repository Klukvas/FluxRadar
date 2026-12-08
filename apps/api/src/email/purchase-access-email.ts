import { renderEmailLayout } from './email-layout.ts';
import { emailText } from './mailer.ts';
import type { RenderedEmail } from './verification-email.ts';

/** `link` already carries the `sign_in_token` query parameter. */
export function renderPurchaseAccessEmail(domain: string, link: string): RenderedEmail {
  const safeDomain = emailText(domain);
  return {
    subject: `Your FluxRadar report for ${domain}`,
    html: renderEmailLayout({
      title: `Your FluxRadar report for ${safeDomain}`,
      preheader: `Thanks for your purchase. Your report for ${safeDomain} is on its way.`,
      heading: 'Your report is on its way',
      introText: `Thanks for your purchase. We are checking ${safeDomain} now; the report is usually ready within a few minutes. The link below opens it and signs you in — no password needed.`,
      ctaLabel: 'Open your report',
      ctaUrl: link,
      expiryNote:
        'This link works once and expires in 24 hours. After that, sign in on fluxradar.net with this email address and we will send you a new one.',
      ignoreNote:
        "Didn't buy a FluxRadar report? Someone may have typed your address by mistake, and you can safely ignore this email.",
    }),
    text: `Thanks for your purchase. Your FluxRadar report for ${domain} is on its way.\nOpen it (this also signs you in): ${link}\nThe link works once and expires in 24 hours.`,
  };
}
