// The AI processing notice of a subscription checkout. Every form that leads to the payment
// page shows it next to its button: the server records the consent for each checkout kind.

import type { Language } from '../i18n';
import { publicPagePath } from '../public-page-routing';
import type { SubscriptionCopy } from './subscription-copy';
import { NOTICE_PROVIDERS } from './subscription-copy-providers';

/** What continuing to payment sends to which AI service, next to the button that does it. */
export function AiProcessingNotice(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
}) {
  const { copy, language } = props;
  const services = new Intl.ListFormat(language).format(
    NOTICE_PROVIDERS.map((provider) => copy.aiServiceNames[provider]),
  );
  return (
    <p className="subscription-ai-notice">
      {copy.aiNoticeQuestions(services)} {copy.aiNoticeSiteData}{' '}
      <a href={publicPagePath('privacy', language)} target="_blank" rel="noopener noreferrer">
        {copy.aiPrivacyLink}
        <span className="sr-only"> ({copy.aiPrivacyNewTab})</span>
      </a>
    </p>
  );
}
