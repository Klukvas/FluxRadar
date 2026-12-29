# INT-11 and INT-12: design review and live QA on the merged result

Commit `c1c9f15f` (branch feat/monitoring-subscription). Verdict: PASS. One cosmetic finding, below.

## Harness

APFS clone of the worktree, packages and web built there. Own tmpfs Postgres 17 container, all migrations,
`scripts/monitoring-qa-seed.ts --set all` (synthetic accounts; the onboarding tour closed in that database).
API from source on loopback with `MONITORING_PROVIDERS=fake` and fake product ids; every non-loopback
connection blocked (the only attempts were the two exchange-rate reads, so no local-currency line is shown).
Built `dist` behind a small static server with the file rules of `deploy/nginx.conf` (not its redirects or
headers). Headless Chromium at 1280x800 and 375x812. No checkout was submitted; no payment provider was called.

## Results

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | /faq, /uk/faq, /ru/faq with `MONITORING_ENABLED=false`: one-time answer, no monitoring wording, one FAQPage JSON-LD matching the text (raw HTML and DOM) | PASS | faq-off-{en,uk,ru}-{1280,375}.jpg |
| 2 | Same with monitoring on and purchasable offers: monitoring answer pointing to "Payment terms" on the Pricing page; one FAQPage script matching every answer, also after switching en → uk → ru → en and after Pricing → Back; /pricing answer unchanged and its "Payment terms" heading exists | PASS | faq-on-*.jpg, pricing-on-*.jpg |
| 3 | Extra-sites first purchase (Agency): notice before the button in en/uk/ru; link opens /privacy, /uk/privacy, /ru/privacy in a new tab without an opener; no console errors; no horizontal overflow | PASS | extra-{en,uk,ru}-{1280,375}.jpg, extra-en-1280-focus-link.jpg |
| 4 | Plan checkout notice against a build with the two components as before INT-12: identical form markup and byte-identical screenshots in all six language and width cases | PASS | plan-*.jpg |

Keyboard order in the extra-sites form: quantity, consent checkbox, privacy link, "Continue to payment"
(skipped while consent is off, as the button is disabled).

## Finding

Low, cosmetic. The extra-sites form keeps default paragraph margins, so every gap in it is 25px against 12px in
the plan checkout form (the form is 420px tall at 1280, 342px with the fix below). Spacing was consistent within the form,
and the notice is readable. Fix: give the form in `SubscriptionExtraSites.tsx` (`BuyFirstUnits`) the class
`stack subscription-extra-buy`, and in `apps/web/src/styles/monitoring-subscription.css` use

```css
.subscription-terms p,
.subscription-extra-buy p {
  margin: 0;
}
```

Tried in the page: all gaps 12px (extra-proposed-css-en-{1280,375}.jpg). The source was not changed.

## Seen on the way

- The first HTML of /faq always carries the one-time answer ("No. ...") in text and JSON-LD; the monitoring
  answer replaces it after the offers load. Readers that do not run scripts see only the one-time answer.
- Public pages log `401 /auth/me` in the console for a signed-out visitor.
