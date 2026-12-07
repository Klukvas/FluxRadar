import { renderEmailLayout } from './email-layout.ts';
import type { RenderedEmail } from './verification-email.ts';

/** `link` already carries the `sign_in_token` query parameter. */
export function renderSignInLinkEmail(link: string): RenderedEmail {
  return {
    subject: 'Your FluxRadar sign-in link',
    html: renderEmailLayout({
      title: 'Your FluxRadar sign-in link',
      preheader: 'Sign in to FluxRadar. This link expires in 1 hour and works once.',
      heading: 'Sign in to FluxRadar',
      introText: 'Use the link below to sign in to your FluxRadar account. No password is needed.',
      ctaLabel: 'Sign in',
      ctaUrl: link,
      expiryNote: 'This link expires in one hour and works once.',
      ignoreNote:
        "Didn't ask to sign in? You can safely ignore this email — nobody can sign in without this link.",
    }),
    text: `Sign in to FluxRadar: ${link}\nThe link expires in one hour and works once.`,
  };
}
