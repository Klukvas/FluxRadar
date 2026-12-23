# Owner queue

Items that need the owner; each has a recommendation; work continues with the default meanwhile.

## 1. Ship the Gemini fix ahead of the subscription (recommended: yes)

One-time scans that opted in to Gemini asked its discovery questions with Google Search grounding. The Gemini API Additional Terms forbid caching, analysing or learning from Grounded Results and showing them to anyone but the requester (FACTS.md, section B; Vertex AI has the same clause). Commit `1a9d7b40` on this branch turns search off for Gemini only and makes the report method text say so. It is self-contained: `git cherry-pick 1a9d7b40` onto `main` releases it before the subscription.

Follow-up copy (DRAFT, package 9): the privacy policy (`apps/web/src/legal/PrivacyPolicy.tsx` ~755, ~833), the consent notice (`apps/web/src/i18n.ts` ~912), `faq-copy.ts` ~208 and `checks-copy.*.ts` ~158 say discovery questions run with each provider's web search. True for the default Claude + ChatGPT scan, not for the opt-in Gemini.
