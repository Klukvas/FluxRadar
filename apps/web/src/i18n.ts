import { hasPrivateEntry, publicPageRoute } from './public-page-routing';
import { englishReportCopy } from './i18n.en.report';
import { russianInterfaceCopy } from './i18n.ru';
import { russianIssuesCopy } from './i18n.ru.issues';
import { russianReportCopy } from './i18n.ru.report';
import { countForm } from './plural-forms';
import { botCopyEn, botCopyUk } from './bot-copy';
import { checksCopyEn, checksCopyUk } from './checks-copy';
import { preferencesAllowed } from './browser-consent';
import { resolveBrowserLanguage } from './browser-language';
import { faqCopyEn, faqCopyUk } from './faq-copy';
import { BASIC_PRICE_USD, COMPLETE_PRICE_USD, PLAN_PRICE, type PricedPlan } from './tariff-prices';
import { tourStepCopy } from './tour-steps';

export type Language = 'en' | 'uk' | 'ru';

/**
 * The interface languages, in the order the switcher lists them.
 *
 * Russian is an interface language only: the report screen and the Issue
 * Center are Russian chrome, but the report they frame — a finding's words,
 * the printed page, the PDF and every email — stays Ukrainian, because that is
 * the language the API writes a finding in. `report-language.ts` is where that
 * boundary sits.
 */
export const LANGUAGES: readonly Language[] = ['en', 'uk', 'ru'];

/** Whether a value read from storage, a URL or an answer names an interface language. */
export function isLanguage(value: unknown): value is Language {
  return (LANGUAGES as readonly unknown[]).includes(value);
}

/** The BCP 47 tag each interface language formats numbers and dates with. */
export const INTL_LOCALES: Readonly<Record<Language, string>> = {
  en: 'en-US',
  uk: 'uk-UA',
  ru: 'ru-RU',
};

export const LANGUAGE_STORAGE_KEY = 'fluxradar.language';

export const languageOptions: readonly { value: Language; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'uk', label: 'Українська' },
  { value: 'ru', label: 'Русский' },
];

export const LANGUAGE_QUERY_PARAM = 'lang';

/** The stored choice, or the browser's language when nothing usable is stored or storage is declined. */
export function readStoredLanguage(): Language {
  return readStoredChoice() ?? resolveBrowserLanguage();
}

function readStoredChoice(): Language | null {
  try {
    if (!preferencesAllowed()) {
      window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
      return null;
    }
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isLanguage(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** `?lang=uk` / `?lang=ru` / `?lang=en` on the current URL, or null when it is absent or unknown. */
export function readLanguageParam(search: string = window.location.search): Language | null {
  try {
    const params = new URLSearchParams(search);
    const value =
      params.getAll(LANGUAGE_QUERY_PARAM).length === 1 ? params.get(LANGUAGE_QUERY_PARAM) : null;
    return isLanguage(value) ? value : null;
  } catch {
    return null;
  }
}

/** The Ukrainian home address that Instagram bios and other Ukrainian links point at. */
export const UKRAINIAN_HOME_PATH = '/uk';

/** The Russian home address, the same shape as the Ukrainian one. */
export const RUSSIAN_HOME_PATH = '/ru';

/** The locale a `/uk` or `/ru` home address names, for links that carry a token. */
const LOCALE_HOME_PATHS: Readonly<Record<string, Language>> = {
  [UKRAINIAN_HOME_PATH]: 'uk',
  [RUSSIAN_HOME_PATH]: 'ru',
};

/** The explicit locale of a known public path; null for workspace and unknown paths. */
export function readLanguagePath(pathname: string = window.location.pathname): Language | null {
  return publicPageRoute(pathname)?.language ?? null;
}

/**
 * The language a session opens in.
 *
 * A canonical public path wins over query aliases and stored preferences, so
 * the first client render agrees with the document returned for that URL.
 * Workspace language queries and the stored preference remain fallbacks on
 * non-public paths. Token and legacy hash entries retain query → localized home
 * path → stored preference, without treating the public English root as a default.
 * Preferences are written only with storage consent.
 */
export function readInitialLanguage(): Language {
  const isPrivate =
    hasPrivateEntry(window.location.search) ||
    ['#styleguide', '#integrations'].includes(window.location.hash);
  const localizedHomePath = LOCALE_HOME_PATHS[window.location.pathname.replace(/\/+$/, '')] ?? null;
  const requested = isPrivate
    ? (readLanguageParam() ?? localizedHomePath)
    : (readLanguagePath() ?? readLanguageParam());
  if (requested === null) return readStoredLanguage();
  storeLanguage(requested);
  return requested;
}

export function storeLanguage(language: Language): void {
  try {
    if (!preferencesAllowed()) {
      window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // A blocked storage context should not prevent the shell from working.
  }
}

/**
 * Fills `{name}` placeholders in a localized string.
 *
 * Sentences that carry a number or a domain differ in word order between the
 * locales, so the value has to sit inside the translated sentence rather than be
 * concatenated around it. An unknown placeholder is left as written, which makes
 * a missing value visible in review instead of silently rendering "undefined".
 */
export function fillCopy(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}

/**
 * Whether a Ukrainian numeral takes the singular form of the noun after it:
 * counts ending in 1 do, except the teens — «21 сторінки», but «11 сторінок».
 *
 * Only the number; the case comes from the sentence the noun stands in, and
 * `findings-copy.ts` keeps the locative, genitive and accusative forms it needs.
 */
export function takesUkSingular(count: number): boolean {
  return Math.abs(count) % 10 === 1 && Math.abs(count) % 100 !== 11;
}

/**
 * The three Ukrainian forms after a numeral — «1 річ», «2 речі», «5 речей» —
 * with the teens taking the many form however they end («11 речей»).
 */
export function ukCountForm(count: number, one: string, few: string, many: string): string {
  return countForm(count, one, few, many);
}

/** Accusative of «проблема», as the object of «знайшла»/«знайдено»: «1 проблему», «2 проблеми», «5 проблем». */
export const ukProblemsAccusative = (count: number): string =>
  ukCountForm(count, 'проблему', 'проблеми', 'проблем');

/** Genitive, after «з» or «до»: «з 21 сторінки», «до 5 000 сторінок». */
export const ukPagesOf = (count: number): string =>
  takesUkSingular(count) ? 'сторінки' : 'сторінок';

/**
 * Accusative, as the direct object of a verb: «копіює 1 сторінку», «2
 * сторінки», «5 сторінок».
 *
 * Three forms, not two: 2–4 take «сторінки» where 5 and up take «сторінок»,
 * and the teens are the exception to both — 11–14 are «сторінок» however they
 * end, while 21 is «сторінку» again.
 */
export const ukPagesAccusative = (count: number): string =>
  ukCountForm(count, 'сторінку', 'сторінки', 'сторінок');

/** «річ» after a numeral, as the subject of «перевірено»: «1 річ», «2 речі», «5 речей». */
const ukThings = (count: number): string => ukCountForm(count, 'річ', 'речі', 'речей');

/**
 * The two languages the whole product speaks, the report document included.
 *
 * The Russian interface is assembled from these below: it takes the Ukrainian
 * `report` and `issues` sections as they are, because an audit report stays
 * Ukrainian for a Russian reader (see `report-language.ts`).
 */
const BILINGUAL = {
  en: {
    nav: {
      home: 'Home',
      profiles: 'My sites',
      scan: 'Scan',
      reports: 'Reports',
      integrations: 'Integrations',
      faq: 'FAQ',
      blog: 'Blog',
      language: 'Language',
      navigateGroup: 'Navigate',
      systemGroup: 'System',
      descriptions: {
        profiles: 'Your saved sites and their check history.',
        scan: 'Set up and start a new audit.',
        reports: 'Completed and in-progress audit results.',
        integrations: 'Optional data connections. The public-site scan works without them.',
        faq: 'Plain answers about every check and the limits of a report.',
      },
    },
    legal: {
      kicker: 'FLUXLAB / PUBLIC DOCUMENT',
      meta: ['FLUXRADAR.NET', 'REV. 2026.09', 'READ BEFORE CONNECTING'],
      back: '← Back to FluxRadar',
      contents: 'DOCUMENT MAP',
      contentsLabel: 'Document sections',
      languageNotice:
        'This English text is an informational translation. The Ukrainian version is the legally controlling version.',
      footerBrand: 'FLUXRADAR / BY FLUXLAB',
      questions: 'Questions:',
      privacy: {
        title: 'Privacy policy',
        crossLink: 'Privacy policy →',
        lede: 'A plain-language record of what FluxRadar collects, why it uses it and how connected Google data is handled.',
        sections: [
          { id: 'privacy-controller', label: 'Controller' },
          { id: 'privacy-data', label: 'Data we handle' },
          { id: 'privacy-google', label: 'Google user data' },
          { id: 'privacy-security', label: 'Protecting Google data' },
          { id: 'privacy-use', label: 'How we use data' },
          { id: 'privacy-providers', label: 'Providers & transfers' },
          { id: 'privacy-retention', label: 'Storage & deletion' },
          { id: 'privacy-cookies', label: 'Cookies & browser storage' },
          { id: 'privacy-rights', label: 'Your rights' },
        ],
      },
      terms: {
        title: 'Terms of service',
        crossLink: 'Terms of service →',
        lede: 'The operating terms for using FluxRadar to review public websites and purchase one-time audit reports.',
        sections: [
          { id: 'terms-operator', label: 'Operator' },
          { id: 'terms-service', label: 'The service' },
          { id: 'terms-account', label: 'Accounts' },
          { id: 'terms-paid', label: 'Purchases & refunds' },
          { id: 'terms-use', label: 'Acceptable use' },
          { id: 'terms-results', label: 'Reports & limitations' },
          { id: 'terms-rights', label: 'Intellectual property' },
          { id: 'terms-liability', label: 'Liability' },
          { id: 'terms-law', label: 'Law & contact' },
        ],
      },
      cookies: {
        title: 'Cookie policy',
        crossLink: 'Cookie policy →',
        lede: 'The exact cookies and browser storage FluxRadar uses, their purpose, duration and controls.',
        sections: [
          { id: 'cookies-controller', label: 'Operator & scope' },
          { id: 'cookies-categories', label: 'Categories' },
          { id: 'cookies-inventory', label: 'Storage inventory' },
          { id: 'cookies-analytics', label: 'Google Analytics' },
          { id: 'cookies-providers', label: 'Creem checkout' },
          { id: 'cookies-controls', label: 'Your controls' },
        ],
      },
    },
    seo: {
      home: {
        title: 'FluxRadar | Website audit: SEO, AI, security and accessibility',
        description:
          'FluxRadar audits the SEO, AI readiness, security, accessibility and performance of any public website. Two one-time reports, no subscription.',
      },
      faq: {
        title: 'FAQ — what every FluxRadar check means | FluxRadar',
        description:
          'Plain answers about every FluxRadar check: SEO, AI crawlers, security, accessibility, performance, privacy and the limits of a public audit.',
      },
      checks: {
        title: 'Audit coverage — every check FluxRadar runs | FluxRadar',
        description:
          'The full list of what FluxRadar inspects on a public website, the standards each module follows, how findings are evidenced and what FluxRadar will not certify.',
      },
      privacy: {
        title: 'Privacy policy | FluxRadar',
        description:
          'What FluxRadar collects, why it uses it, how connected Google data is handled, and how long anything is kept.',
      },
      terms: {
        title: 'Terms of service | FluxRadar',
        description:
          'The operating terms for using FluxRadar to review public websites and buy one-time audit reports.',
      },
      cookies: {
        title: 'Cookie policy | FluxRadar',
        description:
          'The cookies and browser storage FluxRadar uses, why they are needed, how long they remain and how to control them.',
      },
      bot: {
        title: 'FluxRadarBot — the FluxRadar crawler | FluxRadar',
        description:
          'What FluxRadarBot is, the address it crawls from, the user agent it sends, that it obeys robots.txt, and the Cloudflare rule to allow it through.',
      },
      pricing: {
        title: 'Pricing: one-time website audit, Basic and Complete | FluxRadar',
        description:
          'Compare Basic and Complete website audits. See the price, checks, crawl limits and report access included with each one-time purchase.',
      },
      about: {
        title: 'About FluxRadar | Operator and support',
        description:
          'Learn who operates FluxRadar, find registration details and contact support about a website audit, report or payment.',
      },
      geoAudit: {
        title: 'AI visibility audit: does ChatGPT see your site? | FluxRadar',
        description:
          'See whether ChatGPT and Claude mention your brand or cite your site. Explore crawler access, page readiness and the evidence included in your audit.',
      },
      exampleReport: {
        title: 'Example report — what you get, on a made-up salon site | FluxRadar',
        description:
          'A complete FluxRadar report on a made-up salon site: the score, how much of the site was read, what to fix first and six findings in plain words.',
      },
      workspaceTitle: 'Workspace — FluxRadar',
    },
    workspace: {
      intro: 'Check your site and fix what keeps customers from finding you.',
      sites: 'My sites',
      // The sites list is where an owner lands; the Google connection lives two
      // tabs away. Each line names the one step actually outstanding, and the
      // reminder says nothing at all once there is none — see
      // `GoogleConnectionReminder`.
      googleReminderTitle: 'Your own Google data',
      googleReminderConnect:
        'Connect Google Search Console and Analytics 4 to add your own indexing and traffic data to every report. FluxRadar only reads them, and audits run without them.',
      googleReminderConnectAction: 'Connect Google data',
      googleReminderReconnect:
        'The Google connection stopped working, so reports are running without your Search Console and Analytics data. Reconnecting takes one click.',
      googleReminderReconnectAction: 'Reconnect Google data',
      // Number-free on purpose: the list is formatted separately, so one site
      // and five read the same sentence in both locales.
      googleReminderChooseProperty:
        'Google is connected, but not every site reads a property yet — without one, a report leaves your Search Console and Analytics data out. No property yet: {sites}.',
      googleReminderChoose: 'Choose properties',
      noSites: 'No sites yet',
      sitesLoadFailed:
        'Your sites could not be loaded. They are still saved; check the connection and try again.',
      sitesRefreshFailed:
        'Your sites could not be refreshed. This list may be out of date; try again.',
      sitesRetry: 'Try again',
      noSitesHelp:
        'Add your first site to begin. Enter its homepage address (like mysalon.com) and FluxRadar saves it, ready to check whenever you are.',
      addSite: 'Add a site',
      addSiteHelp:
        'Add your site’s address. We read only public pages, with no passwords and no access to your site. Saving starts nothing and charges nothing.',
      displayName: 'Display name',
      displayNamePlaceholder: 'My salon',
      siteAddressLabel: 'Site address',
      siteAddressPlaceholder: 'mysalon.com',
      siteAddressHint: 'Enter the address of your homepage, for example mysalon.com.',
      suggestProfile: 'Fill from site',
      suggestProfileHelp:
        'We use public homepage details only. Review and add to them before saving.',
      suggestingProfile: 'Reading public homepage…',
      targetLanguagesLegacy:
        'Previously saved languages: {languages}. They are kept until you remove them.',
      targetLanguagesRemoveLegacy: 'Remove previously saved languages',
      suggestedProfile: 'Suggested from the public homepage. Review and edit before saving.',
      // Named rather than left blank: an owner who is not told which fields the
      // public metadata did not identify reads an incomplete form as a broken one.
      suggestedProfileMissing:
        'We could not identify {fields} in the homepage’s public metadata, so those stay empty — fill them in yourself.',
      // Short noun phrases, not the field labels: several labels are questions,
      // and "nothing about who is it for?" does not read as a sentence.
      suggestionFieldNames: {
        businessType: 'the business or site type',
        businessDescription: 'what the site is about',
        offerings: 'its services or products',
        operatingRegion: 'the region it serves',
        targetLanguages: 'its target languages',
        targetAudience: 'who it is for',
      },
      suggestProfileUnavailable:
        'Could not read public details from this site. You can still save it manually.',
      suggestProfileSourceLanguage:
        'AI context suggestions are unavailable, so source-language public details are shown. Review and edit them before saving.',
      suggestProfileAiAccountLimit:
        'You’ve used today’s AI suggestions for this account, so public details are shown in the site’s own language. Review them before saving. You can try again later; the daily limit resets every day.',
      suggestProfileAiPaused:
        'AI suggestions are paused for today, so public details are shown in the site’s own language. Review them before saving.',
      // The form reads the address it was given on its own, so it says so while
      // it happens: an owner who did not press anything is owed an explanation
      // for fields filling themselves, and a screen reader is owed the same.
      autofillChecking: 'Checking whether we can read this site, then filling in what it states…',
      autofillFilled:
        'Filled in what this site’s homepage states. Review it in the section below before saving.',
      autofillNothing:
        'This site’s homepage states nothing we could reuse, so the details below are yours to fill in.',
      // {reason} is the site's own verdict, in the same words the pre-purchase
      // check uses: the refusal that stops this read would also stop the audit.
      autofillBlocked:
        'We could not read this site, so nothing was filled in. {reason} You can still save the site and describe it yourself.',
      siteAddressError:
        'That does not look like a site address. Enter your domain, like mysalon.com.',
      businessType: 'Business or site type',
      businessTypePlaceholder: 'Dental clinic, recruiting platform, online store',
      businessTypeHint: 'The short category a customer would use to describe this site.',
      businessDescription: 'What is this site about?',
      businessDescriptionPlaceholder: 'A private dental clinic helping families in Kyiv…',
      businessDescriptionHint:
        'Describe the main purpose and value of the site in one or two sentences.',
      offerings: 'Services or products',
      offeringsPlaceholder: 'Dental implants, cleanings, emergency appointments',
      offeringsHint:
        'List the services or products people may search for, separated by commas or lines.',
      operatingRegion: 'Where does it operate?',
      operatingRegionPlaceholder: 'Kyiv and Kyiv region, Ukraine',
      operatingRegionHint: 'Add the city, region or country that matters for discovery.',
      targetLanguages: 'Target languages',
      targetLanguagesPlaceholder: 'Choose languages',
      targetLanguagesHint: 'Languages in which potential customers may search for this site.',
      /** How many languages the closed dropdown says are chosen, before naming them. */
      targetLanguagesChosen: '{count} chosen',
      targetAudience: 'Who is it for?',
      targetAudiencePlaceholder: 'Adults and families looking for a dentist in Kyiv',
      targetAudienceHint: 'Describe the people or organizations you want to reach.',
      competitors: 'Competitors',
      competitorsPlaceholder: 'Acme Dental, Bright Smile Clinic',
      competitorsHint:
        'Up to 5 names, separated by commas. Matched against stored AI answers on this account’s servers only — never sent to an AI provider.',
      competitorsErrorTooMany: 'List up to 5 competitors.',
      competitorsErrorTooShort: 'Each name needs at least 2 characters.',
      competitorsErrorTooLong: 'Each name can be at most 64 characters.',
      competitorsErrorDuplicate: 'Remove the repeated name: "{name}".',
      competitorsErrorOwnBrand:
        'A competitor cannot repeat this site’s own name or domain: "{name}".',
      saveProfile: 'Save site',
      updateProfile: 'Save changes',
      editProfile: 'Edit site',
      cancelEdit: 'Cancel editing',
      cancelAdd: 'Cancel',
      deleteProfileAction: 'Delete',
      deleteProfileHeading: 'Delete this site',
      deleteProfileHelp:
        'Deleting removes the site together with its audit history: every scan and report, exported files, AI answers and the purchase records of this site. It cannot be undone, and it is not possible while a scan is running, a checkout can still be paid or a refund is still being processed.',
      deleteProfileConfirmLabel: 'Type {domain} to confirm',
      deleteProfileButton: 'Delete site',
      deletingProfile: 'Deleting…',
      deleteProfileCancel: 'Cancel',
      deleteProfileActiveScan:
        'This site has a scan in progress. Wait for it to finish or cancel it, then delete the site.',
      deleteProfileOpenCheckout:
        'A checkout for this site can still be paid. Complete it or let it expire, then try again.',
      deleteProfileOpenRefund:
        'A refund for this site is still being processed. The site can be deleted once it is complete.',
      deleteProfileFailed: 'The site could not be deleted. Try again in a moment.',
      saving: 'Saving…',
      newScan: 'Check this site',
      inspect: 'Reports',
      notes: 'Operator notes',
      guide: 'Open setup guide',
      logOut: 'Log out',
      booting: 'Boot sequence',
    },
    siteStatus: {
      title: 'Site status',
      errorTitle: 'Site status could not be loaded',
      retry: 'Try again',
      emptyNoSites: 'No sites yet. Add one below and its first check appears here.',
      emptyNoChecks: 'No checks yet. Run the free homepage check and its result appears here.',
      coverageLink: 'See what a report covers',
      lastSite: 'Last checked',
      lastResult: 'Result',
      lastPlan: 'Plan',
      startedLabel: 'Started',
      finishedLabel: 'Finished',
      unknownTime: 'No time recorded',
      totalChecks: 'Reports listed',
      sitesSaved: 'Sites saved',
      googleLabel: 'Google data',
      googleNotLinked: 'Not connected (optional)',
      googleNoProperty: 'No property chosen (optional)',
      googleUnknown: 'Could not be read',
      googleSearchConsole: 'Search Console',
      googleAnalytics: 'Analytics',
    },
    domainOwnership: {
      title: 'Domain ownership (optional)',
      optionalNote:
        'FluxRadar audits public pages, so nothing here is required: your checks, plans and prices are the same with or without a proof. Confirming ownership simply records that this account controls the site.',
      site: 'Site',
      status: 'Status',
      statusPending: 'Waiting for the record',
      statusVerified: 'Confirmed',
      statusFailed: 'Not found yet',
      labelMethod: 'Proof method',
      methodDns: 'DNS TXT record',
      methodFile: 'File at a well-known path',
      methodMeta: 'Meta tag on the homepage',
      instruction: 'What to publish',
      value: 'Value',
      tokenExpires: 'Token valid until',
      tokenExpired: 'This token has expired. Issue a new one and publish it again.',
      verifiedAt: 'Confirmed on',
      lastCheck: 'Last check',
      lastCheckFailed: 'Did not find the record ({reason}).',
      stale: 'This proof was confirmed a while ago. Check it again to keep the record current.',
      start: 'Get a verification token',
      verify: 'Check now',
      reissue: 'Issue a new token',
      working: 'Working…',
      unknown: 'Not recorded',
    },
    home: {
      signIn: 'Sign in',
      createAccount: 'Create account',
      openWorkspace: 'Open workspace',
      openingWorkspace: 'Opening your workspace…',
      startPublicSite: 'Start a free homepage check',
      pricingTitle: 'Two one-time reports. No subscription.',
      pricingLead:
        'Pay once for one check of one website, and the report stays yours. Nothing renews, there is no monthly quota, and everything in the package is already in the price.',
      hero: {
        title: 'Does ChatGPT recommend your business or your competitors?',
        lede: 'Find out what stops customers from finding you on Google and in AI answers. Get a list of fixes, starting with the most important.',
        formLabel: 'Your website address',
        formPlaceholder: 'e.g. mysalon.com',
        submit: 'Check my site for free',
        scope: 'Free includes six homepage checks. Basic includes the full AI visibility audit.',
        linkNote: 'Get a link to start the check with just your email. No card needed. No password required.',
        note: 'Paid audits are optional: Basic {price} or Complete {completePrice}, each a one-time payment.',
        trust: ['No passwords or site access', 'No subscription', 'Report in English or Ukrainian'],
        pricingLink: 'Prices and what the report includes',
        example: {
          title: 'Example report',
          site: 'bloom-nails.example',
          meta: 'Nail salon · 12 pages checked · 6 problems found',
          findings: [
            {
              priority: 'first',
              chip: 'FIX FIRST',
              problem:
                '3 links lead to a page that no longer exists — visitors never reach the booking form.',
              action: 'What to do: fix the links or remove them.',
            },
            {
              priority: 'worth',
              chip: 'WORTH FIXING',
              problem:
                '4 pages have no meta description. Google may use page content for the text under the link.',
              action: 'What to do: write 1–2 sentences in your site builder’s “Description” field.',
            },
            {
              priority: 'worth',
              chip: 'WORTH FIXING',
              problem:
                '12 photos need alt text to help search engines and people using screen readers understand them.',
              action: 'What to do: add a short description in the “alt text” field.',
            },
          ],
          disclaimer: 'A made-up site — your report will look like this.',
          link: 'Full example',
        },
      },
      capabilities: {
        eyebrow: 'WHAT THE REPORT SHOWS',
        title: 'Three questions the report answers.',
        lead: 'How Google, AI assistants and your own visitors see your website.',
        seo: {
          index: 'A / SEARCH',
          title: 'Can people find you on Google?',
          body: 'What Google shows for each page (its name and short description), whether a page is hidden from search, broken links, pages that repeat each other, and whether the hidden description of your business that Google reads is in order.',
          // The count is matched verbatim by apps/api/src/export/check-count-parity.test.ts.
          foot: '28 checks for Google search',
        },
        ai: {
          index: 'B / AI ASSISTANTS',
          title: 'Do AI assistants like ChatGPT know about you?',
          body: 'Whether your site lets AI assistants read its pages. In Basic and Complete we also ask two AI assistants about your business and show whether their answers mention you, and two more if you choose.',
          foot: 'We tell you before you pay which AI assistants we ask',
        },
        integrity: {
          index: 'C / THE SITE ITSELF',
          title: 'Is the site itself in good shape?',
          body: 'Site security (against the public OWASP security standard), loading speed, ease of use for people with disabilities (the WCAG accessibility standard), whether pages open reliably, text quality and visitor privacy. If something could not be checked, the report says so.',
          foot: 'If we could not check something, we say so.',
        },
      },
      // The numbers in these sentences are placeholders filled from the
      // example report's own fixture (`example-home-preview.ts`), and the
      // lines are in the order the full example lists them. Both halves used
      // to state their own counts about one made-up salon and disagreed.
      example: {
        eyebrow: 'WHAT A REPORT LOOKS LIKE',
        title: 'Findings in plain words, with what to do.',
        lead: '{shown} of the {problems} problems in the full example report, shown the way the report shows them: what is wrong, and what to change. The site and the numbers below are made up.',
        badge: 'Example, not your site',
        windowLabel: 'Example report for a made-up website',
        site: 'bloom-nails.example',
        // Count-neutral on purpose, in both languages. It read "{problems}
        // things to fix", filled with six — which claimed the made-up site has
        // six things to fix (it would have more: see `findingsLead` in
        // `example-report-copy.ts`) — and its Ukrainian half read «{problems}
        // речі», which is the form a numeral ending in 1 takes. «6 речі» agreed
        // with nothing. Both counts are labelled rather than counted nouns now, so
        // no number this line is filled with can disagree with the words in it.
        // The label says whose six they are: "Problems shown: 6" sat over a
        // list that draws three, under a lead that says "3 of the 6".
        summary: 'Problems in the full example: {problems} · pages checked: {pages}',
        whereLabel: 'Where',
        actionLabel: 'What to do',
        /** The two urgency words a three-line extract needs, by severity. */
        severityFixFirst: 'Fix first',
        severityWorthFixing: 'Worth fixing',
        // The whole thing, for a visitor these three findings have interested
        // rather than satisfied: a finished report they can read before paying.
        fullLink: 'Open the full example report',
        // The count lives on the "Where" line only; the titles carry none. A
        // title with "{count}" in it agreed with today's fixture number and no
        // other: Ukrainian «{count} посилання ведуть» is right for 3 and wrong
        // for 5, «{count} зображень» right for 12 and wrong for 2 to 4.
        findings: [
          {
            where: '{count} links',
            title:
              'Links on your site lead to a page that no longer exists, so visitors hit a dead end instead of your booking form.',
            action:
              'Point each link at the right page or remove it. The report lists every page and the broken link on it.',
          },
          {
            where: '{count} pages',
            title:
              'Some pages have no meta description. Google may use page content for the text under your link, even when a description is provided.',
            action:
              'Write one or two sentences for each page saying what you offer and where. Your site builder has a “Description” or “SEO” field for it.',
          },
          {
            where: '{count} pictures',
            title:
              'Some meaningful pictures have no alt text. A short description helps search engines understand the picture and makes it accessible to people using screen readers.',
            action:
              'Add a short description to each picture that carries meaning, such as “Pink gel manicure with gold tips”; one that is only decoration gets an empty description. Site builders usually call this field “alt text”.',
          },
        ],
      },
      coverageEntry: {
        eyebrow: 'EXACTLY WHAT WE CHECK',
        title: 'The full list of checks is public.',
        // A plain list; a standard's name only follows its plain phrase in
        // parentheses, and the technical list lives on /checks. The first item
        // carries the SEO check count that
        // apps/api/src/export/check-count-parity.test.ts matches.
        items: [
          '28 checks for Google search',
          'Whether AI assistants like ChatGPT may read your site',
          'Site security (against the public OWASP security standard)',
          'Ease of use for people with disabilities (the WCAG accessibility standard)',
          'Loading speed and whether pages open reliably',
          'Cookie consent and visitor privacy',
        ],
        body: 'We look only at what your site shows any visitor, so we need no passwords. The technical list of every check has a page of its own.',
      },
      workflow: {
        eyebrow: 'HOW IT WORKS',
        title: 'From your web address to a list of what to fix.',
        lead: 'You do not give us access to your site builder, analytics or code. We start with what anyone on the web can see.',
        step1Title: 'Enter your website',
        step1Body: 'Enter your website and open the link we email you to start the free homepage check. No card or password needed.',
        step2Title: 'We check it',
        step2Body: 'FluxRadar opens the pages anyone can see and notes where each problem is.',
        step3Title: 'Fix what matters',
        // Every plan's report offers the copyable task per problem
        // (FindingExplainer); export and history are plan-bound, so this step
        // promises neither.
        step3Body:
          'Read each problem in plain words: what is wrong, what to change and what to do first. Copy the ready-made task and send it to whoever looks after your site.',
      },
      pricingEyebrow: 'PAY PER CHECK',
      lastCall: {
        eyebrow: 'WHERE TO START',
        titleLine1: 'Start with the site',
        titleEm: 'you already have.',
        cta: 'Check my homepage for free',
      },
      footer: {
        brand: 'FLUXRADAR / BY FLUXLAB',
        coverageLink: 'Audit coverage',
        exampleLink: 'Example report',
        privacyLink: 'Privacy policy',
        termsLink: 'Terms of service',
        refundLink: 'Refund policy',
        fieldNotes: 'Field notes',
        crawlerLink: 'Our crawler',
      },
    },
    tour: {
      label: 'WORKSPACE TOUR',
      close: 'Close setup guide',
      next: 'Next',
      back: 'Back',
      skip: 'Skip',
      finish: 'Finish',
      step: (current: number, total: number) => `Step ${current} of ${total}`,
      steps: tourStepCopy({
        'workspace-tabs': {
          title: 'Your workspace tabs',
          body: 'The bar at the top is the whole workspace. My sites holds the public sites you saved, Scan starts an audit of one of them, and Reports keeps the finished results. Integrations is optional context — a public audit works without it, and FAQ answers what each check covers.',
        },
        'profile-domain': {
          title: 'Add your first site',
          body: 'Enter the homepage address of a site anyone can open, like mysalon.com. FluxRadar reads only public pages — it never needs a CMS password or source-code access.',
        },
        'save-profile': {
          title: 'Save the site',
          body: 'The name is filled in from the address you entered, and you can rename it to anything you recognise. Saving only keeps the site in your list: it does not start a scan and it does not charge you.',
        },
        integrations: {
          title: 'Integrations are optional',
          body: 'The Integrations tab connects accounts you already own, such as Google Search Console or Analytics. Nothing there is required: every audit reads public pages only and works with no connection at all. Connecting one just adds the data that account holds — search performance, traffic — next to the results FluxRadar measures itself.',
        },
        'run-scan': {
          title: 'Start a scan when you are ready',
          body: 'To audit a saved site, open Scan from this bar (or Check this site next to the site), pick Basic or Complete, review the crawl scope and press start. Nothing runs until you press it — this tour never starts a scan for you.',
        },
      }),
    },
    faq: faqCopyEn,
    checks: checksCopyEn,
    bot: botCopyEn,
    pricing: {
      publicOnly: 'Only pages anyone can open. No passwords to your site needed.',
      checksTitle: 'What it checks',
      recommended: 'RECOMMENDED START',
      chooseBasic: 'Start with Basic',
      chooseComplete: 'Start with Complete',
      startInWorkspace: 'Basic needs your site and email. No separate registration or password required. For Complete, sign in and choose your site. The check starts after payment.',
      freeNote: 'Free runs six checks on your homepage. We check the page name Google shows, its description, its headings, whether Google may show the page, its link preview for social networks, and image alt text. The homepage score is out of 40. Paid audits score the pages checked out of 100. Once per account and once per site.',
      coverageLink: 'See every check →',
      faqLink: 'Read the FAQ →',
      // Beside the two links the pricing block already ends on: somebody
      // choosing between two packages is choosing between two reports, and
      // this is the one place they can read one before paying.
      exampleLink: 'See a finished example report →',
      // Each card's `description` is its one plain line on who it is for; the
      // plan names stay product names. `checks` is the short list under it.
      // Module names follow the plain phrases in pricing-comparison.test.tsx,
      // which checks them against the tariff table. The first Basic item opens
      // with the SEO check count, matched verbatim by
      // apps/api/src/export/check-count-parity.test.ts: leave that clause alone.
      cards: {
        basic: {
          eyebrow: 'BASIC / WHY PEOPLE DO NOT FIND ME',
          title: 'Basic',
          price: BASIC_PRICE_USD,
          description: 'Why people do not find you on Google or in AI assistants.',
          checks: [
            '28 checks for Google search on public pages: page names and descriptions, headings, picture descriptions, broken links and redirects, pages that repeat each other, pages hidden from search, the site map and your business details for Google',
            'Whether AI assistants like ChatGPT may read your pages',
            'Whether two AI assistants mention you in their answers (two more if you choose)',
            'An AI action plan: what to fix first, with steps your developer can follow',
          ],
          limits: 'One check of one website · up to 5,000 pages · results kept for 30 days.',
        },
        complete: {
          eyebrow: 'COMPLETE / THE FULL CHECK',
          title: 'Complete',
          price: COMPLETE_PRICE_USD,
          description:
            'Everything together: Google, AI assistants and the site itself, in one report.',
          checks: [
            'Everything in Basic',
            'Security (against the public OWASP security standard) and privacy, with cookie consent',
            'Speed, reliability and text quality',
            'Ease of use for people with disabilities (the WCAG accessibility standard)',
            'Whether visitors understand what to do next, and visitor statistics (if you connect Google)',
            'Scan history, export to a file and the AI action plan',
          ],
          limits: 'One check of one website · up to 50,000 pages · results kept for 365 days.',
        },
      },
      paidSummary: '28 checks for Google search plus AI visibility and a step-by-step action plan in both paid reports.',
    },
    newScan: {
      windowTitle: 'New scan',
      prefillNote: 'Loaded this site’s scan settings.',
      freeScopeTitle: 'What the free check does',
      freeScopeNote:
        'The free check reads your homepage and nothing else: the page title, the heading structure, the meta description, whether search engines are allowed to index it, the link preview for social networks (Open Graph/Twitter) and image alt text.',
      freeScopeLocked:
        'Page limits, subdomains, path patterns, URL parameters and the full AI visibility check belong to the paid plans. Free can include one optional AI answer about your business.',
      freeScopePages: 'Pages read',
      freeScopePagesValue: 'Homepage only',
      freeScopeRobots: 'robots.txt',
      freeScopeRobotsValue: 'Always respected',
      labelSubdomains: 'Include subdomains (where allowed)',
      labelUserAgent: 'User agent',
      userAgentDesktop: 'Desktop',
      userAgentMobile: 'Mobile',
      labelEgressLocation: 'Country the check runs from',
      hintEgressLocation:
        'A site can answer visitors from different countries differently — language, redirects, consent banners, blocks. The crawler reads it from this country. We pick it from the site’s domain and your browser; change it if your customers are elsewhere.',
      egressPerformanceNote:
        'Speed is measured by Google PageSpeed Insights from Google’s own network, so the country you choose does not change the Performance section.',
      egressNone:
        'No check location is answering right now, so a scan cannot start. Try again in a few minutes.',
      egressLoadFailed:
        'The list of countries could not be loaded. The check will run from the default location.',
      egressUnavailableError:
        'The network this check leaves from is not answering right now. Nothing was charged — try again in a few minutes.',
      egressUnknownError:
        'That country is no longer offered. Choose one from the list and try again.',
      freeCheckUsedError:
        'This account has already used its free check. To audit this site, choose Basic or Complete.',
      freeCheckDomainUsedError:
        'This site has already had its free check — each site gets one. Yours is still unused and works on another site; to audit this one, choose Basic or Complete.',
      blockedByEgress: 'A scan cannot start while no check location is answering.',
      labelMaxPages: 'Maximum pages',
      maxPagesError: 'Enter a whole number of pages, 1 or more, or leave it empty.',
      labelMaxDepth: 'Maximum crawl depth',
      maxDepthError:
        'Enter a whole crawl depth, 0 or more and no more than 100, or leave it empty.',
      planPageLimit: (pages: number) => `Up to ${pages.toLocaleString()} pages — plan limit`,
      ownerPageLimit: (pages: string) => `Up to ${pages} pages — your limit`,
      labelIncludePatterns: 'Include path patterns (comma separated)',
      labelExcludePatterns: 'Exclude path patterns (comma separated)',
      labelQueryPolicy: 'URL query parameters',
      queryIgnore: 'Ignore parameters',
      queryInclude: 'Include parameters',
      labelSeedUrls: 'Start URLs (one per line)',
      seedUrlsHint:
        'Pages to check even if nothing links to them. They still follow this scan’s scope, robots.txt rule and page limit.',
      seedUrlsError: 'Each line must be a full address starting with http:// or https://.',
      labelApiChecks: 'API endpoints to check (one per line)',
      apiChecksHint:
        'Read-only: GET or HEAD, no headers and no body. Add the statuses you expect after the address — “GET https://example.com/api/health 200,204”.',
      apiChecksError:
        'Each line must be an optional GET or HEAD, a full https address, and optionally the expected statuses.',
      labelRenderJs: 'Read pages after their JavaScript has run',
      renderInfoTitle: 'JavaScript rendering',
      renderInfoMode: 'On by default',
      // The chip said "On by default" beside an empty box, and "Safe default"
      // beside a robots.txt rule the saved settings had switched off: the box
      // and the badge next to it said opposite things. The badge now reports
      // the state in front of the reader and names the default in the same
      // breath, so neither fact is lost.
      renderInfoModeOff: 'Normally on — switched off here',
      renderInfoBody:
        'Off, FluxRadar reads the HTML the server sends. On, it opens each page in a headless browser and reads the DOM once the page’s own scripts have run — which is what a single-page app needs. All browser traffic goes through the same public-address guard as the crawl: GET and HEAD only, no cookies, no downloads and no sockets. If the deployment has no browser runtime the report says so; it never presents the static HTML as a rendered page.',
      advancedTitle: 'Advanced crawl rules',
      labelRespectRobots: 'Respect robots.txt',
      robotsInfoTitle: 'How robots.txt affects this scan',
      robotsInfoMode: 'Safe default',
      robotsInfoModeOff: 'Safe default is on — switched off here',
      robotsInfoBody:
        'Before crawling, FluxRadar reads the site’s public robots.txt. When “Respect robots.txt” is on, pages disallowed for crawlers are skipped. Turn it off only when you are authorized to inspect those paths; the tick beside the Run button records that choice for one scan.',
      labelAiConsent:
        'Anthropic and OpenAI answer the included AI checks; only Anthropic also receives public-page evidence',
      aiConsentTitle: 'AI processing included in this audit',
      aiConsentOptional: 'Included',
      // One sentence for the reader the paragraph below was never written for.
      // It adds to the disclosure and replaces none of it — and it counts the
      // recipients the way the paragraph does: this plan's notice names two
      // providers, so a summary saying "an AI helper" would have the buyer
      // agree to one.
      aiConsentSummary:
        'In short: this report includes two AI services — Anthropic and OpenAI. Both answer questions about how your site is found; only Anthropic also reads the public pages of your site and the details you saved about it. Your password, your card details and your Google or Bing access are never sent to either.',
      aiConsentBody:
        'By starting this paid audit, you instruct FluxRadar to use Anthropic (Claude) and OpenAI (ChatGPT) for its included AI checks. Anthropic first receives neutralized industry, offering, region, audience and language settings to generate discovery questions without your brand or domain; both providers answer those discovery questions with their own web search enabled. Separate direct questions name the brand or domain, go to both providers and are asked closed-book, without browsing or tools. Each answer is then checked by Anthropic, in its own request, against a bounded snapshot of this audit’s evidence: the profile fields you saved and text from the public pages that were crawled. In that same request Anthropic also judges the tone in which the answer describes your business. On Complete, UX review can include the same saved context and bounded public-page evidence and goes to Anthropic only. AI can be wrong, omit a mention or be temporarily unavailable. Do not enter confidential, sensitive or unlawfully obtained personal data. Account, payment and Google/Bing access tokens are never sent.',
      aiConsentNote: 'Anthropic and OpenAI are included. What is sent:',
      aiConsentOptInTitle: 'Optional: ask Gemini and Perplexity too',
      aiConsentOptInMode: 'Off by default',
      aiConsentOptInBody:
        'You can also ask Google (Gemini) and Perplexity the same visibility questions. They are off by default and receive nothing at all unless you select them here: the choice is stored with this scan and applies only to it. If you select one, it receives the visibility questions and nothing else — no page evidence, no account or payment data, and no Google or Bing access tokens. Its answers are then checked by Anthropic, in the separate request described above.',
      // Keyed by provider name: the form renders the offered recipients from
      // the declared list, so a new one needs a label here and nothing else.
      aiConsentOptIn: {
        google: 'Also ask Google (Gemini)',
        perplexity: 'Also ask Perplexity',
      },
      // Its own callout, not a sentence added to the notice above: that body is
      // the versioned pre-purchase notice (core-ai-processing-notice-v6), and
      // the plan is not part of the AI work the price runs. It is consented to
      // at its own button (action-plan-notice-v1, D-232); this says so before
      // payment, on every plan that includes the plan.
      aiConsentEyebrow: 'AI SEO / GEO · UX',
      aiConsentOptInEyebrow: 'AI SEO / GEO · OPTIONAL',
      actionPlanInfoEyebrow: 'AI ACTION PLAN · ON REQUEST',
      performanceInfoEyebrow: 'PERFORMANCE · GOOGLE',
      actionPlanInfoTitle: 'AI Action Plan: only when you ask',
      actionPlanInfoMode: 'On request',
      actionPlanInfoBody:
        'Basic and Complete reports can also write an AI Action Plan: an ordered list of fixes with a short overview you can forward to a client. Nothing is sent for it when you pay or while the scan runs. Only when you press its button in the report does FluxRadar send Anthropic (Claude) the site’s domain, each section’s status, score and coverage, and, for each rule with open findings, its id and title, its section, the highest open severity, the number of open findings, up to three page addresses without query strings or fragments, and the rule’s recommendations as the report shows them. Evidence excerpts, screenshots, traces and anything from the Analytics section are never sent. Pressing the button is your consent.',
      actionPlanNote: 'Nothing is sent until you ask for the plan in the report. What is sent:',
      aiConsentPrivacy: 'Privacy policy',
      aiConsentTerms: 'Terms of service',
      performanceInfoTitle: 'External performance measurement',
      performanceInfoMode: 'No sign-in or site script',
      performanceInfoBody:
        'Complete sends the public page URL to Google PageSpeed Insights for a point-in-time Lighthouse lab test and requests available CrUX field data for that URL or origin. You do not connect a Google account or install anything on the tested site. Google can return no field data or fail to answer; in that case the report shows the limitation instead of inventing a score.',
      noProfile: 'Select a site',
      creating: 'Creating…',
      runFree: 'Run free check',
      runInternal: 'Run internal scan',
      runPaid: (plan: PricedPlan) => `Pay ${PLAN_PRICE[plan]} and start`,
      paidUnavailable:
        'Paid scans will be available when checkout is enabled. Free scan is available now. Any saved paid configuration is preserved; this Free run does not replace it.',
      paidChecking: 'Checking whether paid reports can be bought here…',
      openingCheckout: 'Opening checkout…',
      purchaseTermsLabel: 'Purchase terms',
      purchaseTermsPrefix: (plan: PricedPlan) =>
        `By selecting “Pay ${PLAN_PRICE[plan]} and start”, you agree to the`,
      purchaseTermsJoin: 'and acknowledge the',
      purchaseTermsMerchant: 'Creem handles payment as merchant of record.',
      configurationTitle: 'Site settings',
      configurationSaved: 'Saved · version {version}',
      configurationUnsaved: 'Unsaved changes',
      configurationUnsavedBody:
        'You changed the settings after the last save. Save them to reuse this configuration. Starting the check will save these settings as a new version and run exactly what is shown below.',
      // Said when the saved settings include permission to ignore robots.txt:
      // the form never reuses that permission (scan-scope.ts), so the form and
      // the saved version differ in one place the owner did not touch. Without
      // this they were told they had "changed" something they had not.
      configurationRobotsNotReused:
        'One saved setting is never reused: the permission to read pages robots.txt asks crawlers to skip. Confirm it again beside the Run button, or switch robots.txt back on — nothing else about these settings has changed.',
      configurationNew: 'New configuration',
      configurationNewBody: 'They will be saved for this site before the check starts.',
      configurationLoading: 'Configuration is loading…',
      aiContextTitle: 'What this site offers',
      aiContextHelp:
        'Used to ask AI models neutral questions about your topic — questions that never name your brand or domain, so a mention in the answer means the model knows you rather than that we told it.',
      aiContextMissing:
        'Without these, the AI visibility section can only ask questions that name your brand — and an answer repeating a name we supplied measures nothing. Fill them in to get neutral questions about your topic. They are saved with the site.',
      launchSummaryDepth: 'Maximum depth',
      launchSummarySubdomains: 'Subdomains',
      launchSummaryRobots: 'robots.txt',
      launchSummaryQueries: 'URL parameters',
      launchSummaryUserAgent: 'User agent',
      launchSummaryAi: 'AI visibility',
      launchSummaryPerformance: 'Performance provider',
      launchSummaryPerformanceValue: 'Google PageSpeed / CrUX · no sign-in',
      launchSummaryEgress: 'Checked from',
      launchSummaryEnabled: 'Enabled',
      launchSummaryDisabled: 'Off',
      launchSummaryIncluded: 'Included',
      launchSummaryIgnored: 'Ignored',
      launchSummaryRespected: 'Respected',
      launchSummaryOverridden: 'Ignored — you confirmed it',
    },
    reachability: {
      check: 'Check the site',
      again: 'Check again',
      checking: 'Asking your site…',
      unchecked: 'Not checked yet.',
      failed: 'The check could not be run. Try again in a moment.',
      answeredWith: 'Your site answered with HTTP {status}.',
      signals: 'Sent by: {signals}',
      states: {
        reachable: {
          label: 'The site opens for our crawler',
          body: 'Your site answered and let our crawler read a page. The audit can run.',
        },
        accessDenied: {
          label: 'Blocked',
          body: 'Something in front of your site refused our crawler — usually a WAF or bot protection. Allow FluxRadarBot and the address it comes from, then check again. Our crawler page has the rule to paste.',
        },
        blockedByRobots: {
          label: 'Disallowed by robots.txt',
          body: 'Your robots.txt tells FluxRadarBot not to read the site, and we obey it. Allow it there, then check again.',
        },
        unreachable: {
          label: 'No answer',
          body: 'We could not reach your site at all — the name did not resolve, the connection failed, or it timed out. Check that the address is right and the site is up.',
        },
        badResponse: {
          label: 'No readable page',
          body: 'Your site answered, but not with a page we could read. Open the address in a browser and check what it returns.',
        },
        expired: {
          label: 'Out of date',
          body: 'This check is more than fifteen minutes old. Run it again before paying.',
        },
        unknown: {
          label: 'Unclear',
          body: 'The check did not come back with a state we recognise. Run it again.',
        },
      },
    },
    reports: {
      windowTitle: 'Reports',
      heading: 'Your audit reports',
      lead: 'Your checks, newest first. Open one to read its score, its findings and what to fix.',
      profileHeading: 'Reports for {name}',
      profileLead: 'Your checks of {domain}, newest first.',
      showAll: 'Show all reports',
      refresh: 'Refresh',
      emptyTitle: 'No reports yet',
      emptyBody:
        'A report appears here as soon as you check one of your profiles. The free homepage check is a good place to start.',
      emptyProfileTitle: 'No reports for this profile yet',
      emptyProfileBody:
        'Nothing has been checked for this profile yet. Start a check and its report will appear here.',
      emptyAction: 'Check a profile',
      errorTitle: 'Your reports could not be loaded',
      retry: 'Try again',
      showMore: 'Show older reports',
      loadingMore: 'Loading…',
      showingCount: 'Showing {shown} of {total}.',
      openReport: 'Open report',
      followProgress: 'Follow progress',
      viewDetails: 'View details',
      startedAt: 'Started {time}',
      finishedAt: 'Finished {time}',
      planLabel: 'Plan',
      statusLabel: 'Result',
      profileLabel: 'Profile',
      configurationVersion: 'Configuration version',
    },
    scanProgress: {
      windowTitle: 'Scan progress',
      noScanTitle: 'No check selected',
      connectionLost:
        'Connection lost. The check keeps running on our side; this page will catch up as soon as it reconnects.',
      noScanBody: 'Open one of your reports, or start a new check of a saved profile.',
      noScanAction: 'Go to reports',
      panelTitle: 'Checking your site',
      reviewing: 'We’re reviewing {domain} for you.',
      progressLabel: 'Audit progress',
      ready: 'Your report is ready.',
      finishedAt: 'Finished {time}.',
      finishedUnknown: 'The scan has finished processing.',
      // The gap between the last section finishing and the report being
      // ready to open. Written inline in the component until now, so it was
      // the one line on the progress window no copy test could see.
      finalizing: 'Putting your report together…',
      stageQueued: 'Your check is in the queue and will start shortly.',
      stageReading: 'Reading the pages of your site',
      stageChecking: 'Now checking: {area}',
      stageCheckingBetween: 'Checking the pages we’ve read',
      pagesRead: (count: number, shown: string) =>
        `${shown} ${count === 1 ? 'page' : 'pages'} read so far`,
      // Rough on purpose: there is no time limit on a scan to quote, and a
      // number here would read as a promise.
      typicalDuration: 'This usually takes a few minutes. Large sites take longer.',
      runningLong:
        'This check is taking longer than usual. It is still in progress, so you can close this page and come back later.',
      closePage: 'You can close this page; the scan continues.',
      // Nothing emails the owner when a scan ends (the API sends only sign-up
      // and password emails), so the report list is the one place to point at.
      whereReport: 'When it is ready, you will find the report in Reports.',
      scopeHomepage: 'This check reads your homepage only.',
      scopePlanLimit: (count: number, shown: string) =>
        `Plan limit: up to ${shown} ${count === 1 ? 'page' : 'pages'}.`,
      scopeOwnerLimit: (count: number, shown: string) =>
        `The limit you set: up to ${shown} ${count === 1 ? 'page' : 'pages'}.`,
      // The section being checked, as the object of "Now checking:". Plain
      // names written for this line (they differ from the example report's
      // section titles on purpose); the developer names stay in the list below.
      moduleAreas: {
        SEO: 'being found in search',
        'AI SEO / GEO': 'whether AI assistants mention you',
        Security: 'basic security settings',
        Performance: 'how fast pages load',
        Accessibility: 'whether everyone can use the site',
        Reliability: 'whether pages work at all',
        'Content Quality': 'how your text reads',
        Privacy: 'what data the site asks visitors for',
        'UX/Conversion': 'whether visitors can easily reach you',
        Analytics: 'your visitor statistics',
      },
      sectionsTitle: 'What we’re checking',
      sectionsPreparing: 'The list of checks appears once your check starts.',
      sectionsLabel: 'Audit sections',
      openReport: 'Open report',
      cancel: 'Cancel scan',
      cancelling: 'Cancelling…',
      statusPartial: 'Your report is partially ready.',
      statusFailed: 'The scan could not finish.',
      statusCancelled: 'The scan was cancelled.',
      statusFinished: 'The scan has finished.',
      sectionChecking: 'Checking…',
      sectionPartial: 'Checked with limits',
      sectionChecked: 'Checked',
      sectionUnavailable: 'Not available',
      sectionWaiting: 'Waiting',
      moduleUnavailable: 'Unavailable',
      moduleInsufficient: 'Insufficient data',
      moduleCompleted: 'Completed',
      // A section the product deliberately does not run. It is a terminal fact,
      // not a queue position, and calling it "Waiting" on a finished scan was
      // the report promising work that was never going to happen.
      sectionNotApplicable: 'Not applicable',
    },
    report: englishReportCopy,
    issues: {
      windowTitle: 'Issue Center',
      noScan: 'no scan',
      heading: 'Findings and evidence',
      filterLabel: 'Filter',
      filterPlaceholder: 'rule, module, URL',
      severityLegendTerm: 'Severity',
      // The four levels and their meanings are not written out here: the legend
      // is built from `findingsCopy.severityMeaning`, the same words the open
      // finding puts beside its own chip, so the two cannot drift apart.
      severityLegendBody: 'says how soon to act.',
      emptyFiltered: 'No issues match this filter',
      emptyFilteredBody:
        'Try another rule, module or URL — or clear the filters and look at everything.',
      clearFilters: 'Clear filters',
      emptyAll: 'No findings in this report',
      emptyAllBody: 'FluxRadar detected nothing worth reporting on the pages it could read.',
      columnSeverity: 'Severity',
      columnRule: 'Rule',
      columnTarget: 'Target',
      columnStatus: 'Status',
      columnAction: 'Action',
      // What the open row shows: the plain explanation, or the evidence and
      // recommendation for a rule that has none.
      details: 'Explanation and evidence',
      hideDetails: 'Hide explanation',
      evidence: 'Evidence',
      noExcerpt: 'No excerpt available',
      recommendation: 'Recommendation',
      // ── Inside "Technical details for your developer" ─────────────────────
      //
      // "Impact 14/59 targets · score -0.24", "Confidence 100%" and "Rule
      // SEO-TECH-011" were three labels an owner could not read: a "target" is
      // not a word they have, the score is on a scale nothing names, and "Rule"
      // sounded like something they had broken. Each now says what it is.
      impact: 'Pages affected',
      // The noun agrees with the count it follows: a rule checked on one page
      // read "1 of the 1 pages checked for this".
      impactValue: (affected: number, applicable: number) =>
        `${affected} of the ${applicable} ${applicable === 1 ? 'page' : 'pages'} checked for this`,
      /** The same for a rule that reports per cookie, per link or per remark. */
      impactTargets: 'Places affected',
      impactTargetsValue: (affected: number, applicable: number) =>
        `${affected} of the ${applicable} ${applicable === 1 ? 'place' : 'places'} checked for this`,
      scoreEffect: 'Effect on the score',
      scoreEffectValue: 'Lowers this section’s score by {delta}',
      scoreEffectNone: 'Does not change the score',
      confidence: 'How sure this finding is',
      ruleIdLabel: 'Check code, for support',
      /**
       * The rule's own title, inside the technical fold. Not `columnRule`
       * ("Rule"): that word reads as something the owner broke, which is the
       * reason the plain name replaced it on the row above.
       */
      ruleNameLabel: 'What the check is called',
    },
    integrations: {
      windowTitle: 'FluxRadar — Integrations',
      loadingTitle: 'Integrations',
      heading: 'Connected data sources',
      lead: 'Optional connections are managed here. Public-site checks continue to work without them.',
      refresh: 'Refresh',
      connectedNotice:
        'Google is connected. Choose which properties each profile reports on below.',
      errorNotice: 'The integration could not be connected.',
      readyToConnect: 'Ready to connect',
      connect: 'Connect',
      connecting: 'Opening…',
      disconnect: 'Disconnect',
      disconnecting: 'Disconnecting…',
      disconnectTitle: (label: string) => `Disconnect ${label}?`,
      disconnectBody: (label: string) =>
        `${label} data will leave your reports until you connect it again. Reconnecting is free and uses the same authorization.`,
      keepConnection: 'Keep connection',
      serverConfigured: 'Server configured',
      serverLimited: 'Limited mode',
      serverMissing: 'Needs server config',
      whyConnect: {
        google:
          'This connection puts what your own Google account already records — the searches people used to find you, and the visits each page received — beside the audit results. FluxRadar only reads that data; it changes nothing in Google and nothing on your pages.',
        bing: 'This connection shows how the same pages do in Bing search: the searches they appeared for and the clicks they got. It is read-only as well, so nothing in your Bing account is changed.',
      },
      // ── The Bing site picker ──────────────────────────────────────────────
      bing: {
        title: 'Bing site',
        readOnly:
          'FluxRadar only reads Bing Webmaster Tools — it never writes to your Bing property. Bing is a separate search engine from Google: its clicks, impressions and average position are its own measurements and are reported beside Google’s, never merged with them.',
        notConnected:
          'Connect Bing Webmaster Tools above to choose which Bing site each profile reports on.',
        profileLabel: 'Profile',
        siteLabel: 'Bing site',
        notLinked: 'Not linked',
        unverifiedSuffix: 'not verified in Bing',
        loading: 'Loading Bing sites…',
        save: 'Save selection',
        saving: 'Saving…',
        refresh: 'Refresh list',
        saved: 'Saved. The next scan of this profile will include this Bing data.',
        cleared: 'Bing site unlinked. Reports will not include Bing data.',
        noBinding:
          'No Bing site is linked to this profile yet, so reports will show Bing data as not configured.',
        unverifiedWarning:
          'Bing had not verified {site} when it was chosen. Bing reports little or no data for an unverified site — finish verification in Bing Webmaster Tools.',
        // Stated, never refused: a subdomain or another verified host is a valid
        // property to report on. What would not be valid is showing its figures
        // under this profile's domain without saying whose they are.
        hostMismatch:
          'This profile is {domain}, and {site} is a different host. That is allowed — a subdomain or another verified property can be the right choice — but the Bing figures in its reports will describe {site}.',
        discoveryReconnect:
          'Bing access has expired or was revoked. Reconnect Bing above, then refresh the list.',
        discoveryMissingScope:
          'The Bing connection does not include read access. Reconnect Bing above and allow it.',
        discoveryDenied:
          'Bing refused to list the sites this account can read, so there is nothing to choose yet. Refresh the list; if it is refused again, reconnect Bing above.',
        discoveryEmpty:
          'This Bing account has no sites in Bing Webmaster Tools. Add the site there first.',
        discoveryFailed: 'Bing did not answer in time. Refresh the list to try again.',
        saveFailed: 'The selection could not be saved. Try again in a moment.',
        emptyTitle: 'No profile to link yet',
        emptyBody:
          'Bing is connected, but Bing data is linked per profile. Create a profile first, then choose its Bing site here.',
        emptyAction: 'Add profile',
      },
      google: {
        title: 'Google properties',
        readOnly:
          'FluxRadar only reads these properties — it never writes to Search Console or Analytics. They are two separate data sources: Search Console reports how the site performs in search, Analytics reports the traffic it receives.',
        notConnected:
          'Connect Google above to choose which Search Console property and which Analytics property each profile reports on.',
        profileLabel: 'Profile',
        searchConsoleLabel: 'Search Console property',
        analyticsLabel: 'Analytics property',
        notLinked: 'Not linked',
        loading: 'Loading Google properties…',
        save: 'Save selection',
        saving: 'Saving…',
        refresh: 'Refresh list',
        savedLinked: 'Saved. The next scan of this profile will include this Google data.',
        savedUnlinked: 'Google properties unlinked. Reports will not include Google data.',
        noBinding:
          'No property is linked to this profile yet, so reports will show Google data as not configured.',
        serviceSearchConsole: 'Search Console',
        serviceAnalytics: 'Google Analytics',
        discoveryReconnect:
          'Google access has expired or was revoked. Reconnect Google above, then refresh the list.',
        discoveryMissingScope:
          'The Google connection does not include read access to {service}. Reconnect Google above and allow it.',
        discoveryDenied:
          'Google refused to list this account’s {service} properties, so there is nothing to choose yet. Refresh the list; if it is refused again, reconnect Google above.',
        discoveryEmptySearchConsole: 'This Google account has no verified Search Console property.',
        discoveryEmptyAnalytics: 'This Google account has no Google Analytics 4 property.',
        discoveryFailed: 'Google did not answer in time. Refresh the list to try again.',
        loadFailed: 'Google properties could not be loaded. Refresh the list to try again.',
        saveFailed: 'The selection could not be saved. Try again in a moment.',
        emptyTitle: 'No profile to link yet',
        emptyBody:
          'Google is connected, but Google data is linked per profile. Create a profile first — manually, or from one of the Search Console properties this Google account can read.',
        emptyAction: 'Add profile',
        createHeading: 'Create profile from Search Console',
        createBody:
          'Each property below becomes a profile at its own site address and is linked to that Search Console property straight away. The connection stays read-only.',
        create: 'Create profile',
        creating: 'Creating…',
        createdLinked: 'Profile {name} was created and linked to {property}.',
        createdUnlinked:
          'Profile {name} was created, but the Search Console property could not be linked to it. Choose the property in the list below.',
        createInsecure:
          'This property is verified over http://. FluxRadar audits https sites only, so add the profile manually using its https address.',
        createUnsupported:
          'This property cannot be turned into a site address FluxRadar is able to audit. Add the profile manually instead.',
        createDuplicate:
          'A profile for this site address already exists. Select it above instead of creating another one.',
        createFailed:
          'The profile could not be created from this property. Try again, or add it manually.',
        noProperties:
          'This Google account has no Search Console property FluxRadar can read, so there is nothing to create a profile from yet.',
        analyticsOnlyNote:
          'An Analytics property on its own does not create a profile: it carries no site address to audit. Add the profile manually, then link its Analytics property here.',
        domainsHeading: 'Search Console domains',
        domainsBody:
          'Every domain this Google account can read, and the FluxRadar profile it feeds. Link a domain to the profile at the same address, or create a profile for it.',
        domainLinked: 'Linked · {profiles}',
        domainMatching: 'Profile {profile} matches this domain but is not linked yet',
        domainOccupied: 'Profile {profile} is at this address and already reads another domain',
        domainUnlinked: 'No profile at this address yet',
        domainConfigure: 'Configure',
        domainConfigureProfile: 'Configure {profile}',
        domainLink: 'Link',
        domainLinking: 'Linking…',
        domainLinkedMessage: 'Domain {property} is linked to profile {name}.',
        domainsUnavailable:
          'The domains already linked to profiles could not be loaded. Refresh the list to try again.',
        createdListFailed:
          'Profile {name} was created, but the profile list could not be reloaded. Reload the page to see it.',
      },
      policyTitle: 'Current policy',
      policyBody:
        'The Google connection is read-only. FluxRadar requests no CMS credentials and never changes a client site. Public-site scans continue to work without this connection.',
    },
    checkout: {
      windowTitle: 'Payment — confirming',
      panelTitle: 'FluxRadar / checkout',
      stillWaiting:
        'The payment has not been confirmed yet. It can take a few minutes; this page updates as soon as the provider confirms.',
      rejected:
        'The payment provider reported a problem with this checkout, so no scan was created. No charge grants a scan until it is confirmed.',
      rejectedExpired:
        'This checkout expired before a payment was confirmed. Nothing was charged for it — start a new checkout when you are ready.',
      rejectedProviderUnavailable:
        'The payment provider could not open this checkout, so no payment was taken. Try again in a moment.',
      rejectedPaymentNotVerified:
        'A payment could not be matched to this checkout, so no scan was created. If you were charged, contact support and quote the checkout reference below.',
      noScanUntilConfirmed:
        'The scan starts only after the provider confirms the payment on our server — closing this window does not cancel it.',
      openCheckoutLink: 'Open the checkout page',
      checkoutPaused:
        'This payment is still open. Continue the checkout to finish it, or wait here if you have already paid.',
      redirectOpening: 'Taking you to the secure Creem checkout…',
      redirectReturned:
        'Thanks — if you completed the payment, FluxRadar is waiting for Creem to confirm it. This usually takes a few seconds.',
      checkAgain: 'Check payment status',
      close: 'Close',
      pollFailed: 'FluxRadar could not read the payment status. Try again in a moment.',
      notFound:
        'FluxRadar has no checkout with this reference for your account, so there is nothing to confirm here. If you did pay, contact support with the link you came back on.',
      // "Test mode" is the provider's word, not a word a salon owner has. Say
      // what it means for the person reading: nothing leaves their card, and
      // the check still runs.
      testMode:
        'Payments here are still being set up, so nothing is taken from your card and no money changes hands. The check itself runs normally.',
      unavailable:
        'Paid checkout is not configured for this environment yet. The free homepage check is available now.',
      unavailableTemporary:
        'Paid checkout is temporarily unavailable. The free homepage check is available now.',
    },
  },
  uk: {
    nav: {
      home: 'Головна',
      profiles: 'Мої сайти',
      scan: 'Перевірка',
      reports: 'Звіти',
      integrations: 'Інтеграції',
      faq: 'FAQ',
      blog: 'Блог',
      language: 'Мова',
      navigateGroup: 'Навігація',
      systemGroup: 'Система',
      descriptions: {
        profiles: 'Ваші збережені сайти та історія їхніх перевірок.',
        scan: 'Налаштуйте та запустіть нову перевірку.',
        reports: 'Готові та поточні результати перевірок.',
        integrations: 'Необовʼязкові підключення даних. Публічна перевірка працює без них.',
        faq: 'Прості відповіді про кожну перевірку та межі звіту.',
      },
    },
    legal: {
      kicker: 'FLUXLAB / ПУБЛІЧНИЙ ДОКУМЕНТ',
      meta: ['FLUXRADAR.NET', 'РЕД. 2026.09', 'ПРОЧИТАЙТЕ ПЕРЕД ПІДКЛЮЧЕННЯМ'],
      back: '← Назад до FluxRadar',
      contents: 'МАПА ДОКУМЕНТА',
      contentsLabel: 'Розділи документа',
      languageNotice:
        'Це юридично пріоритетна українська версія. Англійський переклад надається лише для зручності.',
      footerBrand: 'FLUXRADAR / ВІД FLUXLAB',
      questions: 'Питання:',
      privacy: {
        title: 'Політика приватності',
        crossLink: 'Політика приватності →',
        lede: 'Простими словами про те, які дані збирає FluxRadar, навіщо їх використовує і як обробляються підключені дані Google.',
        sections: [
          { id: 'privacy-controller', label: 'Контролер' },
          { id: 'privacy-data', label: 'Які дані ми обробляємо' },
          { id: 'privacy-google', label: 'Дані користувача Google' },
          { id: 'privacy-security', label: 'Захист даних Google' },
          { id: 'privacy-use', label: 'Як ми використовуємо дані' },
          { id: 'privacy-providers', label: 'Провайдери та передачі' },
          { id: 'privacy-retention', label: 'Зберігання та видалення' },
          { id: 'privacy-cookies', label: 'Cookies і сховище браузера' },
          { id: 'privacy-rights', label: 'Ваші права' },
        ],
      },
      terms: {
        title: 'Умови користування',
        crossLink: 'Умови користування →',
        lede: 'Умови користування FluxRadar для перевірки публічних сайтів і купівлі разових звітів аудиту.',
        sections: [
          { id: 'terms-operator', label: 'Оператор' },
          { id: 'terms-service', label: 'Сервіс' },
          { id: 'terms-account', label: 'Акаунти' },
          { id: 'terms-paid', label: 'Покупки та повернення' },
          { id: 'terms-use', label: 'Прийнятне використання' },
          { id: 'terms-results', label: 'Звіти та обмеження' },
          { id: 'terms-rights', label: 'Інтелектуальні права' },
          { id: 'terms-liability', label: 'Відповідальність' },
          { id: 'terms-law', label: 'Право та контакти' },
        ],
      },
      cookies: {
        title: 'Політика cookies',
        crossLink: 'Політика cookies →',
        lede: 'Точний перелік cookies і browser storage FluxRadar, їх мета, строки та способи керування.',
        sections: [
          { id: 'cookies-controller', label: 'Оператор і сфера дії' },
          { id: 'cookies-categories', label: 'Категорії' },
          { id: 'cookies-inventory', label: 'Реєстр storage' },
          { id: 'cookies-analytics', label: 'Google Analytics' },
          { id: 'cookies-providers', label: 'Checkout Creem' },
          { id: 'cookies-controls', label: 'Ваші налаштування' },
        ],
      },
    },
    seo: {
      home: {
        title: 'FluxRadar | Аудит сайту: SEO, AI, безпека та доступність',
        description:
          'FluxRadar перевіряє SEO, готовність до AI, безпеку, доступність і продуктивність будь-якого публічного сайту. Два разові звіти, без підписки.',
      },
      faq: {
        title: 'Часті питання — що означає кожна перевірка FluxRadar | FluxRadar',
        description:
          'Прості відповіді про кожну перевірку FluxRadar: SEO, AI-краулери, безпека, доступність, продуктивність, приватність і межі публічного аудиту.',
      },
      checks: {
        title: 'Обсяг аудиту — усі перевірки FluxRadar | FluxRadar',
        description:
          'Повний перелік того, що FluxRadar перевіряє на публічному сайті: стандарти кожного модуля, докази знахідок і те, чого FluxRadar не сертифікує.',
      },
      privacy: {
        title: 'Політика приватності | FluxRadar',
        description:
          'Які дані збирає FluxRadar, навіщо їх використовує, як обробляються підключені дані Google і скільки все це зберігається.',
      },
      terms: {
        title: 'Умови користування | FluxRadar',
        description:
          'Умови користування FluxRadar для перевірки публічних сайтів і купівлі разових звітів аудиту.',
      },
      cookies: {
        title: 'Політика cookies | FluxRadar',
        description:
          'Які cookies і browser storage використовує FluxRadar, навіщо вони потрібні, скільки зберігаються та як ними керувати.',
      },
      pricing: {
        title: 'Ціни на аудит сайту: Basic і Complete | FluxRadar',
        description:
          'Порівняйте вартість разового аудиту сайту в тарифах Basic і Complete. Дізнайтеся, які перевірки входять у ціну і скільки часу доступний звіт.',
      },
      about: {
        title: 'Про FluxRadar | Надавач послуг і підтримка',
        description:
          'Дізнайтеся, хто надає послуги FluxRadar, перегляньте реєстраційні дані та зверніться до підтримки щодо аудиту, звіту чи оплати.',
      },
      geoAudit: {
        title: 'GEO-аудит сайту: чи бачить ChatGPT ваш сайт | FluxRadar',
        description:
          'Дізнайтеся, чи згадують ChatGPT і Claude вашу компанію, які джерела наводять і чи можуть пошукові роботи прочитати сторінки сайту.',
      },
      exampleReport: {
        title: 'Приклад звіту: що ви отримаєте від аудиту | FluxRadar',
        description:
          'Повний звіт FluxRadar для вигаданого сайту салону: бал, яку частину сайту прочитано, що виправляти першим і шість знахідок простими словами.',
      },
      bot: {
        title: 'FluxRadarBot — краулер FluxRadar | FluxRadar',
        description:
          'Що таке FluxRadarBot, з якої адреси він приходить, який user agent надсилає, що він поважає robots.txt, і правило Cloudflare, щоб його пропустити.',
      },
      workspaceTitle: 'Робочий простір — FluxRadar',
    },
    workspace: {
      intro: 'Перевіряйте сайт і виправляйте те, що заважає клієнтам вас знайти.',
      sites: 'Мої сайти',
      googleReminderTitle: 'Ваші власні дані Google',
      googleReminderConnect:
        'Підключіть Google Search Console та Analytics 4, щоб додати до кожного звіту власні дані про індексацію й трафік. FluxRadar лише читає їх, і аудит працює й без них.',
      googleReminderConnectAction: 'Підключити дані Google',
      googleReminderReconnect:
        'Підключення Google перестало працювати, тому звіти формуються без ваших даних Search Console та Analytics. Повторне підключення — один клік.',
      googleReminderReconnectAction: 'Підключити Google знову',
      googleReminderChooseProperty:
        'Google підключено, але не кожен сайт читає property — без нього звіт не містить ваших даних Search Console та Analytics. Ще без property: {sites}.',
      googleReminderChoose: 'Обрати property',
      noSites: 'Сайтів ще немає',
      sitesLoadFailed:
        'Не вдалося завантажити ваші сайти. Вони збережені, перевірте з’єднання і спробуйте ще раз.',
      sitesRefreshFailed:
        'Не вдалося оновити ваші сайти. Цей список може бути застарілим, спробуйте ще раз.',
      sitesRetry: 'Спробувати ще раз',
      noSitesHelp:
        'Додайте перший сайт, щоб почати. Введіть адресу головної сторінки (наприклад, mysalon.com.ua), і FluxRadar збереже сайт, щоб ви перевірили його, коли будете готові.',
      addSite: 'Додати сайт',
      addSiteHelp:
        'Додайте адресу сайту. Ми читаємо лише публічні сторінки, без паролів і доступу до сайту. Збереження нічого не запускає і не списує гроші.',
      displayName: 'Назва',
      displayNamePlaceholder: 'Мій салон',
      siteAddressLabel: 'Адреса сайту',
      siteAddressPlaceholder: 'mysalon.com.ua',
      siteAddressHint: 'Введіть адресу головної сторінки, наприклад mysalon.com.ua.',
      suggestProfile: 'Заповнити за сайтом',
      suggestProfileHelp:
        'Використаємо лише публічні дані головної сторінки. Перевірте й доповніть їх перед збереженням.',
      suggestingProfile: 'Читаємо публічну головну сторінку…',
      targetLanguagesLegacy:
        'Раніше збережені мови: {languages}. Вони збережуться, доки ви не видалите їх.',
      targetLanguagesRemoveLegacy: 'Видалити раніше збережені мови',
      suggestedProfile:
        'Запропоновано з публічної головної сторінки. Перевірте й відредагуйте перед збереженням.',
      suggestedProfileMissing:
        'У публічних метаданих головної сторінки не вдалося визначити {fields}, тому ці поля залишаються порожніми — заповніть їх самі.',
      suggestionFieldNames: {
        businessType: 'тип бізнесу або сайту',
        businessDescription: 'про що цей сайт',
        offerings: 'послуги або товари',
        operatingRegion: 'регіон, який він обслуговує',
        targetLanguages: 'цільові мови',
        targetAudience: 'для кого він',
      },
      suggestProfileUnavailable:
        'Не вдалося прочитати публічні дані цього сайту. Його все одно можна зберегти вручну.',
      suggestProfileSourceLanguage:
        'AI-підказки контексту недоступні, тому показано публічні дані мовою джерела. Перевірте й відредагуйте їх перед збереженням.',
      suggestProfileAiAccountLimit:
        'AI-підказки для цього акаунта на сьогодні вичерпано, тому публічні дані показано мовою сайту. Перевірте їх перед збереженням. Можна спробувати ще раз пізніше: денний ліміт оновлюється щодня.',
      suggestProfileAiPaused:
        'AI-підказки на сьогодні призупинено, тому публічні дані показано мовою сайту. Перевірте їх перед збереженням.',
      autofillChecking:
        'Перевіряємо, чи можемо прочитати цей сайт, і заповнюємо те, що він вказує…',
      autofillFilled:
        'Заповнили те, що вказує головна сторінка цього сайту. Перевірте це в розділі нижче перед збереженням.',
      autofillNothing:
        'Головна сторінка цього сайту не вказує нічого, що можна було б використати, тому поля нижче заповніть самі.',
      autofillBlocked:
        'Ми не змогли прочитати цей сайт, тому нічого не заповнили. {reason} Сайт усе одно можна зберегти й описати самостійно.',
      siteAddressError: 'Це не схоже на адресу сайту. Введіть домен, наприклад mysalon.com.ua.',
      businessType: 'Тип бізнесу або сайту',
      businessTypePlaceholder: 'Стоматологія, рекрутингова платформа, інтернет-магазин',
      businessTypeHint: 'Коротка категорія, якою клієнт описав би цей сайт.',
      businessDescription: 'Про що цей сайт?',
      businessDescriptionPlaceholder: 'Приватна стоматологія, яка допомагає сім’ям у Києві…',
      businessDescriptionHint: 'Опишіть головну мету та користь сайту одним-двома реченнями.',
      offerings: 'Послуги або товари',
      offeringsPlaceholder: 'Імплантація, чистка зубів, термінові прийоми',
      offeringsHint:
        'Перелічіть послуги або товари, які люди можуть шукати через кому чи з нового рядка.',
      operatingRegion: 'Де працює сайт?',
      operatingRegionPlaceholder: 'Київ і Київська область, Україна',
      operatingRegionHint: 'Додайте місто, регіон або країну, важливі для пошуку.',
      targetLanguages: 'Цільові мови',
      targetLanguagesPlaceholder: 'Оберіть мови',
      targetLanguagesHint: 'Мови, якими потенційні клієнти можуть шукати цей сайт.',
      targetLanguagesChosen: 'Обрано {count}',
      targetAudience: 'Для кого цей сайт?',
      targetAudiencePlaceholder: 'Дорослі та сім’ї, які шукають стоматолога в Києві',
      targetAudienceHint: 'Опишіть людей або організації, яких ви хочете залучити.',
      competitors: 'Конкуренти',
      competitorsPlaceholder: 'Acme Dental, Bright Smile Clinic',
      competitorsHint:
        'До 5 назв через кому. Звіряються зі збереженими відповідями AI лише на серверах цього акаунта — і ніколи не надсилаються AI-провайдеру.',
      competitorsErrorTooMany: 'Вкажіть не більше 5 конкурентів.',
      competitorsErrorTooShort: 'Кожна назва має містити щонайменше 2 символи.',
      competitorsErrorTooLong: 'Кожна назва може містити щонайбільше 64 символи.',
      competitorsErrorDuplicate: 'Приберіть повторювану назву: «{name}».',
      competitorsErrorOwnBrand:
        'Конкурент не може повторювати назву чи домен цього сайту: «{name}».',
      saveProfile: 'Зберегти сайт',
      updateProfile: 'Зберегти зміни',
      editProfile: 'Змінити сайт',
      cancelEdit: 'Скасувати редагування',
      cancelAdd: 'Скасувати',
      deleteProfileAction: 'Видалити',
      deleteProfileHeading: 'Видалити цей сайт',
      deleteProfileHelp:
        'Видалення прибирає сайт разом з історією аудитів: усі перевірки та звіти, експортовані файли, відповіді AI та записи про покупки цього сайту. Це не можна скасувати, і це неможливо, поки триває перевірка, оплату ще можна завершити або ще обробляється повернення коштів.',
      deleteProfileConfirmLabel: 'Введіть {domain}, щоб підтвердити',
      deleteProfileButton: 'Видалити сайт',
      deletingProfile: 'Видалення…',
      deleteProfileCancel: 'Скасувати',
      deleteProfileActiveScan:
        'Для цього сайту триває перевірка. Дочекайтеся її завершення або скасуйте її, а потім видаліть сайт.',
      deleteProfileOpenCheckout:
        'Оплату для цього сайту ще можна завершити. Завершіть її або дочекайтеся, поки вона стане недійсною, і спробуйте знову.',
      deleteProfileOpenRefund:
        'Повернення коштів за цей сайт ще обробляється. Сайт можна буде видалити, щойно повернення буде завершено.',
      deleteProfileFailed: 'Не вдалося видалити сайт. Спробуйте ще раз трохи згодом.',
      saving: 'Збереження…',
      newScan: 'Перевірити сайт',
      inspect: 'Звіти',
      notes: 'Нотатки оператора',
      guide: 'Відкрити інструкцію',
      logOut: 'Вийти',
      booting: 'Завантаження',
    },
    siteStatus: {
      title: 'Стан сайтів',
      errorTitle: 'Не вдалося завантажити стан сайтів',
      retry: 'Спробувати ще раз',
      emptyNoSites: 'Сайтів ще немає. Додайте сайт нижче — і його перша перевірка з’явиться тут.',
      emptyNoChecks:
        'Перевірок ще немає. Запустіть безкоштовну перевірку головної — і результат з’явиться тут.',
      coverageLink: 'Подивитись, що охоплює звіт',
      lastSite: 'Остання перевірка',
      lastResult: 'Результат',
      lastPlan: 'Тариф',
      startedLabel: 'Розпочато',
      finishedLabel: 'Завершено',
      unknownTime: 'Час не записано',
      totalChecks: 'Звітів у списку',
      sitesSaved: 'Збережено сайтів',
      googleLabel: 'Дані Google',
      googleNotLinked: 'Не підключено (необов’язково)',
      googleNoProperty: 'Ресурс не обрано (необов’язково)',
      googleUnknown: 'Не вдалося прочитати',
      googleSearchConsole: 'Search Console',
      googleAnalytics: 'Analytics',
    },
    domainOwnership: {
      title: 'Підтвердження домену (необов’язково)',
      optionalNote:
        'FluxRadar перевіряє публічні сторінки, тож нічого з цього не є обов’язковим: перевірки, тарифи й ціни однакові з підтвердженням і без нього. Підтвердження лише фіксує, що цей акаунт контролює сайт.',
      site: 'Сайт',
      status: 'Стан',
      statusPending: 'Чекаємо на запис',
      statusVerified: 'Підтверджено',
      statusFailed: 'Поки не знайдено',
      labelMethod: 'Спосіб підтвердження',
      methodDns: 'DNS TXT-запис',
      methodFile: 'Файл за відомим шляхом',
      methodMeta: 'Meta-тег на головній сторінці',
      instruction: 'Що опублікувати',
      value: 'Значення',
      tokenExpires: 'Токен дійсний до',
      tokenExpired: 'Термін дії токена минув. Отримайте новий і опублікуйте його знову.',
      verifiedAt: 'Підтверджено',
      lastCheck: 'Остання перевірка',
      lastCheckFailed: 'Запис не знайдено ({reason}).',
      stale: 'Це підтвердження зроблено давно. Перевірте ще раз, щоб запис лишався актуальним.',
      start: 'Отримати токен підтвердження',
      verify: 'Перевірити зараз',
      reissue: 'Випустити новий токен',
      working: 'Виконуємо…',
      unknown: 'Не зафіксовано',
    },
    home: {
      signIn: 'Увійти',
      createAccount: 'Створити акаунт',
      openWorkspace: 'Відкрити робочий простір',
      openingWorkspace: 'Відкриваємо ваш робочий простір…',
      startPublicSite: 'Почати безкоштовну перевірку головної сторінки',
      pricingTitle: 'Два разові звіти. Без підписки.',
      pricingLead:
        'Ви платите один раз за одну перевірку одного сайту, і звіт залишається у вас. Нічого не поновлюється, щомісячних платежів немає, а все, що входить у пакет, уже є в ціні.',
      hero: {
        title: 'Кого радить ChatGPT — вас чи конкурентів?',
        lede: 'Дізнайтеся, що заважає клієнтам знайти вас у Google та у відповідях ШІ. Отримайте список виправлень за пріоритетом.',
        formLabel: 'Адреса вашого сайту',
        formPlaceholder: 'наприклад, mysalon.com.ua',
        submit: 'Перевірити сайт безкоштовно',
        scope: 'Free охоплює шість перевірок головної сторінки. Повна перевірка видимості у відповідях ШІ входить у Basic.',
        linkNote: 'Щоб отримати посилання для початку перевірки, потрібен лише email. Картка не потрібна, пароль також.',
        note: 'Платні аудити за бажанням: Basic {price} або Complete {completePrice}, кожен з разовою оплатою.',
        trust: ['Без паролів і доступу до сайту', 'Без підписки', 'Звіт українською'],
        pricingLink: 'Ціни та що входить у звіт',
        example: {
          title: 'Приклад звіту',
          site: 'bloom-nails.example',
          meta: 'Салон манікюру · перевірено 12 сторінок · знайдено 6 проблем',
          findings: [
            {
              priority: 'first',
              chip: 'ВИПРАВИТИ ПЕРШИМ',
              problem:
                '3 посилання ведуть на сторінку, якої вже немає — клієнт не доходить до форми запису.',
              action: 'Що зробити: виправити посилання або прибрати їх.',
            },
            {
              priority: 'worth',
              chip: 'ВАРТО ВИПРАВИТИ',
              problem:
                '4 сторінки без метаопису. Google може взяти текст під посиланням зі вмісту сторінки.',
              action: 'Що зробити: дописати 1–2 речення в полі «Опис» конструктора.',
            },
            {
              priority: 'worth',
              chip: 'ВАРТО ВИПРАВИТИ',
              problem:
                '12 фото потребують текстового опису: він допомагає пошуковикам і людям із програмами читання екрана зрозуміти зображення.',
              action: 'Що зробити: додати короткий опис у полі «alt-текст».',
            },
          ],
          disclaimer: 'Сайт вигаданий — так виглядатиме ваш звіт.',
          link: 'Весь приклад',
        },
      },
      capabilities: {
        eyebrow: 'ЩО ПОКАЖЕ ЗВІТ',
        title: 'Три питання, на які відповідає звіт.',
        lead: 'Як ваш сайт бачать Google, ШІ-помічники і ваші відвідувачі.',
        seo: {
          index: 'A / ПОШУК',
          title: 'Чи знаходять вас у Google?',
          body: 'Що Google показує про кожну сторінку (назву й короткий опис), чи не закрита сторінка від пошуку, чи немає битих посилань і сторінок, що повторюють одна одну, і чи в порядку прихований опис вашого бізнесу, який читає Google.',
          // The count is matched verbatim by apps/api/src/export/check-count-parity.test.ts.
          foot: '28 перевірок для пошуку Google',
        },
        ai: {
          index: 'B / ШІ-ПОМІЧНИКИ',
          title: 'Чи знають про вас ШІ-помічники на кшталт ChatGPT?',
          body: 'Чи дозволяє ваш сайт ШІ-помічникам читати його сторінки. У Basic і Complete ми ще запитуємо про ваш бізнес двох ШІ-помічників і показуємо, чи згадують вони вас у своїх відповідях, а за вашим бажанням ще двох.',
          foot: 'Перед оплатою кажемо, яких ШІ-помічників запитуємо',
        },
        integrity: {
          index: 'C / САМ САЙТ',
          title: 'Чи все гаразд із самим сайтом?',
          body: 'Безпека сайту (за відкритим стандартом безпеки OWASP), швидкість, зручність для людей з інвалідністю (стандарт доступності WCAG), стабільність роботи сторінок, якість текстів і приватність відвідувачів. Якщо щось перевірити не вдалося, звіт так і скаже.',
          foot: 'Чого не змогли перевірити, так і пишемо',
        },
      },
      example: {
        eyebrow: 'ЯК ВИГЛЯДАЄ ЗВІТ',
        title: 'Знахідки простими словами — і що з ними робити.',
        lead: '{shown} з {problems} проблем із повного прикладу звіту, показані так, як їх показує звіт: що не так і що змінити. Сайт і цифри нижче вигадані.',
        badge: 'Приклад, не ваш сайт',
        windowLabel: 'Приклад звіту для вигаданого сайту',
        site: 'bloom-nails.example',
        summary: 'Проблем у повному прикладі: {problems} · перевірено сторінок: {pages}',
        whereLabel: 'Де',
        actionLabel: 'Що зробити',
        severityFixFirst: 'Виправити першим',
        severityWorthFixing: 'Варто виправити',
        fullLink: 'Відкрити повний приклад звіту',
        // "Where" is a noun in the nominative and the number after a dash: it
        // stands behind «Де:», so a second colon read «Де: посилань: 3», and
        // the nominative agrees with no numeral, so any count fits.
        findings: [
          {
            where: 'посилання — {count}',
            title:
              'Посилання на сайті ведуть на сторінку, якої вже немає, тож відвідувач опиняється в глухому куті замість форми запису.',
            action:
              'Спрямуйте кожне посилання на правильну сторінку або приберіть його. У звіті є список сторінок і битих посилань на них.',
          },
          {
            where: 'сторінки — {count}',
            title:
              'Деякі сторінки не мають метаопису. Google може взяти текст під посиланням зі вмісту сторінки, навіть коли опис є.',
            action:
              'Напишіть для кожної сторінки одне-два речення про те, що ви пропонуєте і де. У конструкторі сайту для цього є поле «Опис» або «SEO».',
          },
          {
            where: 'зображення — {count}',
            title:
              'Деякі змістовні зображення не мають текстового опису. Короткий опис допомагає пошуковикам зрозуміти зображення та робить його доступним для людей із програмами читання екрана.',
            action:
              'Додайте короткий опис до кожного змістовного зображення, наприклад «Рожевий гель-манікюр із золотими кінчиками»; те, що є лише оздобою, отримує порожній опис. У конструкторах це поле зазвичай називається «alt-текст».',
          },
        ],
      },
      coverageEntry: {
        eyebrow: 'ЩО САМЕ МИ ПЕРЕВІРЯЄМО',
        title: 'Повний список перевірок у відкритому доступі.',
        // Перший пункт містить кількість SEO-перевірок, яку звіряє
        // apps/api/src/export/check-count-parity.test.ts.
        items: [
          '28 перевірок для пошуку Google',
          'Чи можуть ШІ-помічники на кшталт ChatGPT читати ваш сайт',
          'Безпека сайту (за відкритим стандартом безпеки OWASP)',
          'Зручність для людей з інвалідністю (стандарт доступності WCAG)',
          'Швидкість завантаження і стабільність роботи сторінок',
          'Згода на cookie і приватність відвідувачів',
        ],
        body: 'Ми дивимося лише на те, що ваш сайт показує будь-якому відвідувачу, тому паролі не потрібні. Технічний список усіх перевірок винесено на окрему сторінку.',
      },
      workflow: {
        eyebrow: 'ЯК ЦЕ ПРАЦЮЄ',
        title: 'Від адреси сайту до списку, що треба виправити.',
        lead: 'Доступ до вашого конструктора сайту, аналітики чи коду не потрібен. Ми починаємо з того, що бачить будь-хто в інтернеті.',
        step1Title: 'Введіть адресу сайту',
        step1Body: 'Введіть адресу сайту й відкрийте посилання з листа, щоб почати безкоштовну перевірку головної сторінки. Картка й пароль не потрібні.',
        step2Title: 'Ми перевіряємо',
        step2Body:
          'FluxRadar відкриває сторінки, які бачить кожен, і записує, де саме знайдено кожну проблему.',
        step3Title: 'Виправте головне',
        step3Body:
          'Про кожну проблему написано простими словами: що не так, що змінити і з чого почати. Скопіюйте готове завдання й надішліть тому, хто веде ваш сайт.',
      },
      pricingEyebrow: 'ОПЛАТА ЗА ПЕРЕВІРКУ',
      lastCall: {
        eyebrow: 'З ЧОГО ПОЧАТИ',
        titleLine1: 'Почніть із сайту,',
        titleEm: 'який у вас уже є.',
        cta: 'Перевірити головну безкоштовно',
      },
      footer: {
        brand: 'FLUXRADAR / ВІД FLUXLAB',
        coverageLink: 'Покриття аудиту',
        exampleLink: 'Приклад звіту',
        privacyLink: 'Політика приватності',
        termsLink: 'Умови використання',
        refundLink: 'Політика повернень',
        fieldNotes: 'Нотатки з практики',
        crawlerLink: 'Наш краулер',
      },
    },
    tour: {
      label: 'ОГЛЯД РОБОЧОГО ПРОСТОРУ',
      close: 'Закрити інструкцію',
      next: 'Далі',
      back: 'Назад',
      skip: 'Пропустити',
      finish: 'Завершити',
      step: (current: number, total: number) => `Крок ${current} з ${total}`,
      steps: tourStepCopy({
        'workspace-tabs': {
          title: 'Вкладки робочого простору',
          body: 'Верхня панель — це весь робочий простір. «Мої сайти» — це публічні сайти, які ви зберегли, «Перевірка» запускає аудит одного з них, «Звіти» містять готові результати. «Інтеграції» — необовʼязковий контекст: публічний аудит працює й без них, а FAQ пояснює, що саме входить у кожну перевірку.',
        },
        'profile-domain': {
          title: 'Додайте перший сайт',
          body: 'Введіть адресу головної сторінки, яку може відкрити будь-хто, наприклад mysalon.com.ua. FluxRadar читає лише публічні сторінки — пароль до CMS або доступ до коду не потрібні.',
        },
        'save-profile': {
          title: 'Збережіть сайт',
          body: 'Назва підставляється з введеної адреси, і ви можете змінити її на будь-яку зрозумілу вам. Збереження лише додає сайт до вашого списку: перевірка не запускається й оплата не стягується.',
        },
        integrations: {
          title: 'Інтеграції — необовʼязкові',
          body: 'Вкладка «Інтеграції» підключає акаунти, які у вас уже є, наприклад Google Search Console чи Analytics. Нічого з цього не обовʼязкове: аудит читає лише публічні сторінки й працює взагалі без підключень. Підключення лише додає дані, які має той акаунт — пошукову ефективність, трафік — поруч із тим, що FluxRadar вимірює сам.',
        },
        'run-scan': {
          title: 'Запустіть перевірку, коли будете готові',
          body: 'Щоб перевірити збережений сайт, відкрийте «Перевірку» на цій панелі (або «Перевірити сайт» біля сайту), оберіть Basic або Complete, перегляньте область обходу та натисніть запуск. Нічого не почнеться, доки ви не натиснете — цей огляд не запускає перевірку за вас.',
        },
      }),
    },
    faq: faqCopyUk,
    checks: checksCopyUk,
    bot: botCopyUk,
    pricing: {
      publicOnly: 'Лише сторінки, відкриті для всіх. Паролі від сайту не потрібні.',
      checksTitle: 'Що перевіряє',
      recommended: 'РАДИМО ПОЧАТИ З ЦЬОГО',
      chooseBasic: 'Почати з Basic',
      chooseComplete: 'Почати з Complete',
      startInWorkspace: 'Для Basic потрібні адреса сайту й email. Окрема реєстрація та пароль не потрібні. Для Complete увійдіть і виберіть сайт. Перевірка почнеться після оплати.',
      freeNote: 'Free охоплює шість перевірок головної сторінки. До них входять назва, яку показує Google, опис сторінки, підзаголовки, чи дозволено Google показувати сторінку, превʼю посилання для соцмереж і alt-текст зображень. Оцінка головної сторінки з 40 балів, у платних звітах оцінка перевірених сторінок зі 100. Один раз на акаунт і на сайт.',
      coverageLink: 'Переглянути всі перевірки →',
      faqLink: 'Читати FAQ →',
      exampleLink: 'Подивитися готовий приклад звіту →',
      cards: {
        basic: {
          eyebrow: 'BASIC / ЧОМУ МЕНЕ НЕ ЗНАХОДЯТЬ',
          title: 'Basic',
          price: BASIC_PRICE_USD,
          description: 'Чому вас не знаходять у Google і у відповідях ШІ-помічників.',
          checks: [
            '28 перевірок для пошуку Google на відкритих сторінках: назви й описи сторінок, підзаголовки, описи зображень, биті посилання й переадресації, сторінки, що повторюють одна одну, сторінки, закриті від пошуку, мапа сайту і дані про ваш бізнес для Google',
            'Чи дозволяє ваш сайт ШІ-помічникам на кшталт ChatGPT читати його сторінки',
            'Чи згадують вас у відповідях двох ШІ-помічників (ще двох можна додати за вибором)',
            'План дій від ШІ: що виправити першим, з кроками, які може виконати ваш розробник',
          ],
          limits:
            'Одна перевірка одного сайту · до 5 000 сторінок · результати зберігаються 30 днів.',
        },
        complete: {
          eyebrow: 'COMPLETE / ПОВНА ПЕРЕВІРКА',
          title: 'Complete',
          price: COMPLETE_PRICE_USD,
          description: 'Усе разом: Google, ШІ-помічники і сам сайт в одному звіті.',
          checks: [
            'Усе, що є в Basic',
            'Безпека (за відкритим стандартом безпеки OWASP) і приватність, зокрема згода на cookie',
            'Швидкість, стабільність роботи і якість текстів',
            'Зручність для людей з інвалідністю (стандарт доступності WCAG)',
            'Чи зрозуміло відвідувачу, що робити далі, і статистика відвідувань (якщо підключите Google)',
            'Історія перевірок, вивантаження у файл і план дій від ШІ',
          ],
          limits:
            'Одна перевірка одного сайту · до 50 000 сторінок · результати зберігаються 365 днів.',
        },
      },
      paidSummary: '28 перевірок для пошуку Google, видимість у відповідях ШІ та покроковий план дій в обох платних звітах.',
    },
    newScan: {
      windowTitle: 'Нова перевірка',
      prefillNote: 'Завантажено налаштування перевірки для цього сайту.',
      freeScopeTitle: 'Що робить безкоштовна перевірка',
      freeScopeNote:
        'Безкоштовна перевірка читає лише головну сторінку: заголовок сторінки, структуру заголовків, meta description, чи дозволено пошуковим системам індексувати сторінку, превʼю посилання для соцмереж (Open Graph/Twitter) і alt-текст зображень.',
      freeScopeLocked:
        'Ліміти сторінок, піддомени, шаблони шляхів, параметри URL і повна перевірка AI-видимості належать до платних тарифів. Free може містити одну необовʼязкову відповідь ШІ про ваш бізнес.',
      freeScopePages: 'Прочитано сторінок',
      freeScopePagesValue: 'Лише головна',
      freeScopeRobots: 'robots.txt',
      freeScopeRobotsValue: 'Завжди дотримуємось',
      labelSubdomains: 'Включати піддомени (де дозволено)',
      labelUserAgent: 'Агент користувача',
      userAgentDesktop: 'Десктоп',
      userAgentMobile: 'Мобільний',
      labelEgressLocation: 'Країна, з якої йде перевірка',
      hintEgressLocation:
        'Сайт може по-різному відповідати відвідувачам з різних країн — мова, редиректи, банери згоди, блокування. Краулер читатиме сайт із цієї країни. Ми підбираємо її за доменом сайту й вашим браузером; змініть, якщо ваші клієнти в іншій країні.',
      egressPerformanceNote:
        'Швидкість вимірює Google PageSpeed Insights зі своєї мережі, тому вибір країни на розділ «Швидкодія» не впливає.',
      egressNone:
        'Зараз жодна точка перевірки не відповідає, тому запустити перевірку не можна. Спробуйте за кілька хвилин.',
      egressLoadFailed:
        'Не вдалося завантажити список країн. Перевірка піде з точки за замовчуванням.',
      egressUnavailableError:
        'Мережа, з якої йде перевірка, зараз не відповідає. Нічого не списано — спробуйте за кілька хвилин.',
      egressUnknownError:
        'Цієї країни більше немає у списку. Оберіть країну зі списку й спробуйте ще раз.',
      freeCheckUsedError:
        'Цей акаунт уже використав безкоштовну перевірку. Щоб перевірити цей сайт, оберіть Basic або Complete.',
      freeCheckDomainUsedError:
        'Цей сайт уже мав безкоштовну перевірку — кожен сайт отримує одну. Ваша ще не використана й підійде для іншого сайту; щоб перевірити цей, оберіть Basic або Complete.',
      blockedByEgress: 'Перевірку не можна запустити, поки жодна точка перевірки не відповідає.',
      labelMaxPages: 'Максимум сторінок',
      maxPagesError: 'Введіть ціле число сторінок — 1 або більше, або залиште поле порожнім.',
      labelMaxDepth: 'Максимальна глибина обходу',
      maxDepthError:
        'Введіть цілу глибину обходу — 0 або більше, але не більше 100, або залиште поле порожнім.',
      planPageLimit: (pages: number) => `До ${pages.toLocaleString()} сторінок — ліміт тарифу`,
      ownerPageLimit: (pages: string) => `До ${pages} сторінок — ваш ліміт`,
      labelIncludePatterns: 'Шаблони шляхів для включення (через кому)',
      labelExcludePatterns: 'Шаблони шляхів для виключення (через кому)',
      labelQueryPolicy: 'Параметри URL-запиту',
      queryIgnore: 'Ігнорувати параметри',
      queryInclude: 'Включати параметри',
      labelSeedUrls: 'Початкові URL (по одному в рядку)',
      seedUrlsHint:
        'Сторінки, які треба перевірити, навіть якщо на них немає посилань. Вони так само підпадають під область перевірки, правило robots.txt і ліміт сторінок.',
      seedUrlsError: 'Кожен рядок має бути повною адресою, що починається з http:// або https://.',
      labelApiChecks: 'API-ендпойнти для перевірки (по одному в рядку)',
      apiChecksHint:
        'Лише читання: GET або HEAD, без заголовків і без тіла запиту. Очікувані статуси вкажіть після адреси — «GET https://example.com/api/health 200,204».',
      apiChecksError:
        'Кожен рядок — необов’язковий GET або HEAD, повна https-адреса і, за бажанням, очікувані статуси.',
      labelRenderJs: 'Читати сторінки після виконання JavaScript',
      renderInfoTitle: 'Рендеринг JavaScript',
      renderInfoMode: 'Увімкнено за замовчуванням',
      renderInfoModeOff: 'Зазвичай увімкнено — тут вимкнено',
      renderInfoBody:
        'Вимкнено — FluxRadar читає HTML, який віддає сервер. Увімкнено — відкриває кожну сторінку в headless-браузері й читає DOM після виконання її власних скриптів; саме це потрібно SPA. Увесь трафік браузера проходить через той самий захист публічних адрес, що й обхід: тільки GET і HEAD, без cookies, без завантажень і без сокетів. Якщо в цьому середовищі немає браузерного runtime, звіт про це скаже і не видасть статичний HTML за відрендерену сторінку.',
      advancedTitle: 'Додаткові правила обходу',
      labelRespectRobots: 'Дотримуватись robots.txt',
      robotsInfoTitle: 'Як robots.txt впливає на перевірку',
      robotsInfoMode: 'Безпечний режим',
      robotsInfoModeOff: 'Безпечний режим увімкнено за замовчуванням — тут вимкнено',
      robotsInfoBody:
        'Перед обходом FluxRadar читає публічний robots.txt сайту. Якщо «Дотримуватись robots.txt» увімкнено, сторінки, заборонені для сканерів, пропускаються. Вимикайте цю опцію лише якщо маєте право перевіряти такі шляхи: позначка біля кнопки запуску фіксує цей вибір для однієї перевірки.',
      labelAiConsent:
        'Anthropic і OpenAI відповідають на включені AI-перевірки; докази з публічних сторінок отримує лише Anthropic',
      aiConsentTitle: 'AI-обробка включена в цей аудит',
      aiConsentOptional: 'Включено',
      aiConsentSummary:
        'Коротко: у цей звіт входять два AI-сервіси — Anthropic і OpenAI. Обидва відповідають на запитання про те, як знаходять ваш сайт; і лише Anthropic додатково читає публічні сторінки вашого сайту й ті дані про нього, які ви зберегли. Ваш пароль, дані картки та доступ до Google чи Bing не надсилають жодному з них.',
      aiConsentBody:
        'Запускаючи цей платний аудит, ви доручаєте FluxRadar використати Anthropic (Claude) і OpenAI (ChatGPT) для включених AI-перевірок. Anthropic спочатку отримує нейтралізовані налаштування галузі, пропозицій, регіону, аудиторії та мов, щоб створити discovery-запитання без вашого бренду чи домену; на ці discovery-запитання обидва провайдери відповідають із увімкненим власним вебпошуком. Окремі прямі запитання містять бренд або домен, ідуть до обох провайдерів і ставляться «із закритою книгою» — без пошуку в мережі та без інструментів. Потім кожну відповідь Anthropic окремим запитом звіряє з обмеженим набором доказів цього аудиту: полями профілю, які ви зберегли, і текстом публічних сторінок, які було обійдено. У тому самому запиті Anthropic також оцінює, яким тоном відповідь описує ваш бізнес. У Complete UX-аналіз може включати той самий збережений контекст та обмежені докази з публічних сторінок і йде лише до Anthropic. AI може помилитися, пропустити згадку або бути тимчасово недоступним. Не вводьте конфіденційні, чутливі чи незаконно отримані персональні дані. Дані акаунта, оплати та Google/Bing tokens ніколи не передаються.',
      aiConsentNote: 'Увімкнено Anthropic і OpenAI. Що надсилається:',
      aiConsentOptInTitle: 'Необовʼязково: запитати також Gemini і Perplexity',
      aiConsentOptInMode: 'Вимкнено за замовчуванням',
      aiConsentOptInBody:
        'Ви можете поставити ті самі запитання про видимість Google (Gemini) і Perplexity. Вони вимкнені за замовчуванням і не отримують нічого, доки ви не оберете їх тут: вибір зберігається разом із цим скануванням і діє лише для нього. Якщо ви оберете провайдера, він отримає лише запитання про видимість і нічого більше — без доказів зі сторінок, без даних акаунта чи оплати та без ваших Google- або Bing-tokens. Його відповіді потім перевіряє Anthropic окремим запитом, описаним вище.',
      aiConsentOptIn: {
        google: 'Запитати також Google (Gemini)',
        perplexity: 'Запитати також Perplexity',
      },
      aiConsentEyebrow: 'AI SEO / GEO · UX',
      aiConsentOptInEyebrow: 'AI SEO / GEO · НЕОБОВʼЯЗКОВО',
      actionPlanInfoEyebrow: 'AI-ПЛАН ДІЙ · ЗА ЗАПИТОМ',
      performanceInfoEyebrow: 'ШВИДКІСТЬ · GOOGLE',
      actionPlanInfoTitle: 'AI-план дій: лише на ваш запит',
      actionPlanInfoMode: 'За запитом',
      actionPlanInfoBody:
        'У звітах Basic і Complete можна також скласти AI-план дій: упорядкований список правок із коротким оглядом, який можна переслати клієнту. Під час оплати й поки триває перевірка для нього нічого не надсилається. Лише коли ви натиснете кнопку цього плану у звіті, FluxRadar надішле до Anthropic (Claude) домен сайту, статус, оцінку й покриття кожного розділу, а для кожного правила з відкритими знахідками: ідентифікатор і назву, розділ, найвищу відкриту серйозність, кількість відкритих знахідок, до трьох адрес сторінок без параметрів запиту й фрагментів і рекомендації правила так, як їх показує звіт. Уривки доказів, знімки екрана, трасування й будь-що з розділу «Аналітика» ніколи не надсилаються. Натискання кнопки означає вашу згоду.',
      actionPlanNote: 'Поки ви не попросите план у звіті, нічого не надсилається. Що надсилається:',
      aiConsentPrivacy: 'Політика приватності',
      aiConsentTerms: 'Умови користування',
      performanceInfoTitle: 'Зовнішнє вимірювання швидкодії',
      performanceInfoMode: 'Без входу й скрипту на сайті',
      performanceInfoBody:
        'Complete надсилає публічну URL-адресу Google PageSpeed Insights для разового лабораторного тесту Lighthouse та запитує доступні польові дані CrUX для цієї адреси або джерела. Не потрібно підключати Google-акаунт чи встановлювати щось на сайті. Google може не мати польових даних або не відповісти; тоді звіт покаже обмеження, а не вигадану оцінку.',
      noProfile: 'Виберіть сайт',
      creating: 'Створення…',
      runFree: 'Запустити безкоштовну перевірку',
      runInternal: 'Запустити внутрішню перевірку',
      runPaid: (plan: PricedPlan) => `Оплатити ${PLAN_PRICE[plan]} і запустити`,
      paidUnavailable:
        'Платні перевірки будуть доступні після підключення оплати. Безкоштовна перевірка доступна зараз. Збережену платну конфігурацію не буде змінено: цей безкоштовний запуск її не замінює.',
      paidChecking: 'Перевіряємо, чи можна тут купити платні звіти…',
      openingCheckout: 'Відкриваємо оплату…',
      purchaseTermsLabel: 'Умови придбання',
      purchaseTermsPrefix: (plan: PricedPlan) =>
        `Натискаючи «Оплатити ${PLAN_PRICE[plan]} і запустити», ви погоджуєтеся з`,
      purchaseTermsJoin: 'і підтверджуєте, що ознайомилися з',
      purchaseTermsMerchant: 'Creem обробляє оплату як merchant of record.',
      configurationTitle: 'Налаштування сайту',
      configurationSaved: 'Збережено · версія {version}',
      configurationUnsaved: 'Є незбережені зміни',
      configurationUnsavedBody:
        'Ви змінили налаштування після останнього збереження. Збережіть їх, щоб повторно використовувати цю конфігурацію. Запуск перевірки збереже ці налаштування як нову версію й виконає саме те, що показано нижче.',
      configurationRobotsNotReused:
        'Одне збережене налаштування ніколи не переноситься — дозвіл читати сторінки, які robots.txt просить пропускати. Підтвердьте його ще раз біля кнопки запуску або знову увімкніть robots.txt: більше в цих налаштуваннях нічого не змінилося.',
      configurationNew: 'Нова конфігурація',
      configurationNewBody: 'Їх буде збережено для цього сайту перед запуском перевірки.',
      configurationLoading: 'Завантажуємо конфігурацію…',
      aiContextTitle: 'Що пропонує цей сайт',
      aiContextHelp:
        'Використовується, щоб ставити AI-моделям нейтральні питання про вашу тему — питання, які не називають ні бренд, ні домен, тож згадка у відповіді означає, що модель вас знає, а не що ми їй підказали.',
      aiContextMissing:
        'Без цього розділ AI-видимості зможе ставити лише питання, які називають ваш бренд, — а відповідь, що повторює підказане нами імʼя, нічого не вимірює. Заповніть поля, щоб отримати нейтральні питання про вашу тему. Вони зберігаються разом із сайтом.',
      launchSummaryDepth: 'Максимальна глибина',
      launchSummarySubdomains: 'Піддомени',
      launchSummaryRobots: 'robots.txt',
      launchSummaryQueries: 'Параметри URL',
      launchSummaryUserAgent: 'Агент користувача',
      launchSummaryAi: 'Видимість в AI',
      launchSummaryPerformance: 'Провайдер швидкодії',
      launchSummaryPerformanceValue: 'Google PageSpeed / CrUX · без входу',
      launchSummaryEgress: 'Країна перевірки',
      launchSummaryEnabled: 'Увімкнено',
      launchSummaryDisabled: 'Вимкнено',
      launchSummaryIncluded: 'Включено',
      launchSummaryIgnored: 'Ігноруються',
      launchSummaryRespected: 'Дотримуємось',
      launchSummaryOverridden: 'Ігнорується — ви підтвердили',
    },
    reachability: {
      check: 'Перевірити сайт',
      again: 'Перевірити ще раз',
      checking: 'Запитуємо ваш сайт…',
      unchecked: 'Ще не перевірено.',
      failed: 'Перевірку виконати не вдалося. Спробуйте за хвилину.',
      answeredWith: 'Ваш сайт відповів кодом HTTP {status}.',
      signals: 'Надіслано: {signals}',
      states: {
        reachable: {
          label: 'Сайт відкривається для нашого краулера',
          body: 'Ваш сайт відповів і дозволив нашому краулеру прочитати сторінку. Аудит можна запускати.',
        },
        accessDenied: {
          label: 'Заблоковано',
          body: 'Щось перед вашим сайтом відмовило нашому краулеру — зазвичай це WAF або захист від ботів. Дозвольте FluxRadarBot і адресу, з якої він приходить, і перевірте ще раз. Готове правило є на сторінці нашого краулера.',
        },
        blockedByRobots: {
          label: 'Заборонено robots.txt',
          body: 'Ваш robots.txt забороняє FluxRadarBot читати сайт, і ми це поважаємо. Дозвольте його там і перевірте ще раз.',
        },
        unreachable: {
          label: 'Немає відповіді',
          body: 'Ми взагалі не змогли достукатися до вашого сайту — імʼя не розвʼязалось, зʼєднання не встановилось або вичерпався час. Перевірте, чи правильна адреса і чи працює сайт.',
        },
        badResponse: {
          label: 'Немає читабельної сторінки',
          body: 'Ваш сайт відповів, але не сторінкою, яку ми змогли прочитати. Відкрийте адресу в браузері й подивіться, що вона повертає.',
        },
        expired: {
          label: 'Застаріла перевірка',
          body: 'Цій перевірці більше пʼятнадцяти хвилин. Виконайте її ще раз перед оплатою.',
        },
        unknown: {
          label: 'Незрозуміло',
          body: 'Перевірка повернула стан, якого ми не розпізнаємо. Виконайте її ще раз.',
        },
      },
    },
    reports: {
      windowTitle: 'Звіти',
      heading: 'Ваші звіти перевірок',
      lead: 'Ваші перевірки, найновіші вгорі. Відкрийте звіт, щоб побачити оцінку, знахідки та що виправити.',
      profileHeading: 'Звіти для {name}',
      profileLead: 'Ваші перевірки сайту {domain}, найновіші вгорі.',
      showAll: 'Показати всі звіти',
      refresh: 'Оновити',
      emptyTitle: 'Звітів ще немає',
      emptyBody:
        'Звіт зʼявиться тут одразу після першої перевірки профілю. Почніть із безкоштовної перевірки головної сторінки.',
      emptyProfileTitle: 'Для цього профілю звітів ще немає',
      emptyProfileBody:
        'Цей профіль ще не перевіряли. Запустіть перевірку — і її звіт зʼявиться тут.',
      emptyAction: 'Перевірити профіль',
      errorTitle: 'Не вдалося завантажити ваші звіти',
      retry: 'Спробувати ще раз',
      showMore: 'Показати давніші звіти',
      loadingMore: 'Завантаження…',
      showingCount: 'Показано {shown} з {total}.',
      openReport: 'Відкрити звіт',
      followProgress: 'Стежити за перебігом',
      viewDetails: 'Переглянути деталі',
      startedAt: 'Початок: {time}',
      finishedAt: 'Завершено: {time}',
      planLabel: 'Тариф',
      statusLabel: 'Результат',
      profileLabel: 'Профіль',
      configurationVersion: 'Версія конфігурації',
    },
    scanProgress: {
      windowTitle: 'Перебіг перевірки',
      noScanTitle: 'Перевірку не вибрано',
      connectionLost:
        'Зв’язок втрачено. Перевірка триває на нашому боці; сторінка оновиться, щойно з’єднання відновиться.',
      noScanBody:
        'Відкрийте один зі своїх звітів або запустіть нову перевірку збереженого профілю.',
      noScanAction: 'Перейти до звітів',
      panelTitle: 'Перевіряємо ваш сайт',
      reviewing: 'Ми переглядаємо {domain} для вас.',
      progressLabel: 'Перебіг аудиту',
      ready: 'Ваш звіт готовий.',
      finishedAt: 'Завершено: {time}.',
      finishedUnknown: 'Перевірку завершено.',
      finalizing: 'Збираємо ваш звіт…',
      stageQueued: 'Ваша перевірка в черзі. Скоро почнемо.',
      stageReading: 'Читаємо сторінки вашого сайту',
      stageChecking: 'Зараз перевіряємо: {area}',
      stageCheckingBetween: 'Перевіряємо прочитані сторінки',
      pagesRead: (count: number, shown: string) => `Прочитано ${shown} ${ukPagesAccusative(count)}`,
      typicalDuration: 'Зазвичай це триває кілька хвилин. Великі сайти перевіряємо довше.',
      runningLong:
        'Ця перевірка триває довше, ніж зазвичай. Вона ще не завершилася, тож можна закрити сторінку й повернутися пізніше.',
      closePage: 'Цю сторінку можна закрити: перевірка триватиме далі.',
      whereReport: 'Коли звіт буде готовий, ви знайдете його в розділі «Звіти».',
      scopeHomepage: 'Ця перевірка читає лише головну сторінку.',
      scopePlanLimit: (count: number, shown: string) =>
        `Ліміт тарифу: до ${shown} ${ukPagesOf(count)}.`,
      scopeOwnerLimit: (count: number, shown: string) =>
        `Ліміт, який ви встановили: до ${shown} ${ukPagesOf(count)}.`,
      moduleAreas: {
        SEO: 'чи вас знаходять у пошуку',
        'AI SEO / GEO': 'чи вас згадують ШІ-помічники',
        Security: 'базові налаштування безпеки',
        Performance: 'як швидко відкриваються сторінки',
        Accessibility: 'чи всі можуть користуватися сайтом',
        Reliability: 'чи сторінки взагалі працюють',
        'Content Quality': 'як читається ваш текст',
        Privacy: 'які дані сайт просить у відвідувачів',
        'UX/Conversion': 'чи легко відвідувачу зв’язатися з вами',
        Analytics: 'ваша статистика відвідувань',
      },
      sectionsTitle: 'Що ми перевіряємо',
      sectionsPreparing: 'Список з’явиться, щойно почнеться перевірка.',
      sectionsLabel: 'Розділи аудиту',
      openReport: 'Відкрити звіт',
      cancel: 'Скасувати перевірку',
      cancelling: 'Скасовуємо…',
      statusPartial: 'Ваш звіт готовий частково.',
      statusFailed: 'Перевірку не вдалося завершити.',
      statusCancelled: 'Перевірку скасовано.',
      statusFinished: 'Перевірку завершено.',
      sectionChecking: 'Перевіряємо…',
      sectionPartial: 'Перевірено з обмеженнями',
      sectionChecked: 'Перевірено',
      sectionUnavailable: 'Недоступно',
      sectionWaiting: 'Очікує',
      moduleUnavailable: 'Недоступно',
      moduleInsufficient: 'Недостатньо даних',
      moduleCompleted: 'Завершено',
      sectionNotApplicable: 'Не застосовується',
    },
    report: {
      windowTitle: 'Панель звіту',
      loadingTitle: 'Панель звіту',
      emptyTitle: 'Звіт не відкрито',
      emptyBody:
        'Виберіть один зі своїх звітів, щоб побачити оцінку, знахідки та що виправити першим.',
      emptyAction: 'Перейти до звітів',
      errorTitle: 'Не вдалося відкрити цей звіт',
      retry: 'Спробувати ще раз',
      signalHeading: 'Звіт аудиту сайту',
      headerLabel: 'Про цей звіт',
      siteAddress: 'Сайт',
      plan: 'Тариф',
      checkedOn: 'Дата перевірки',
      technicalHeading: 'Технічні дані звіту',
      technicalLead: 'Для підтримки: назвіть ці дані, якщо пишете нам про цей звіт.',
      reportId: 'Ідентифікатор звіту',
      rulesetVersion: 'Версія правил',
      configurationVersion: 'Версія конфігурації',
      egressLocation: 'Країна перевірки',
      egressLocationUnrecorded: 'Не зафіксовано',
      freeStatusLabel: 'Результат перевірки Free',
      freeStatusChecked: (count: number) => `Перевірено ${count} ${ukThings(count)} на головній`,
      freeStatusProblems: (count: number) =>
        count === 0 ? 'Проблем не знайдено' : `Знайдено ${count} ${ukProblemsAccusative(count)}`,
      freeStatusUnread: 'Не вдалося прочитати вашу головну сторінку',
      helpHeading: 'Як читати цей звіт',
      helpScoreTerm: 'Оцінка',
      helpScoreBody:
        'Оцінка від 0 до 100 для кожної області та для сайту загалом. Більше — краще; риска (—) означає, що публічних даних для оцінки забракло.',
      helpCoverageTerm: 'Виконано перевірок',
      helpCoverageBody:
        'Скільки перевірок цього розділу FluxRadar зміг завершити. Це не частка вашого сайту: скільки сайту прочитано — окрема цифра, нижче.',
      helpFindingsTerm: 'Знахідки',
      helpFindingsBody:
        'Конкретні проблеми, які ми виявили, кожна з доказом. Відкрийте список знахідок нижче, щоб переглянути їх і побачити рекомендовані виправлення.',
      noScore: 'Без оцінки',
      informationalLabel: 'Без окремого бала',
      coverageUnavailable: 'покриття недоступне',
      siteCoverageTitle: 'Яку частину сайту прочитано',
      siteCoverageCaption: 'Прочитано адрес',
      siteCoverageRead: 'Ми прочитали {read} з {found} адрес, які знайшли на вашому сайті.',
      siteCoverageComplete:
        'Це всі адреси, які знайшов обхід, тож розділи нижче охоплюють увесь сайт.',
      siteCoverageCompleteFree:
        'Безкоштовна перевірка читає лише головну сторінку, тож розділи нижче описують головну, а не решту сайту.',
      siteCoveragePartial: 'Розділи нижче описують лише прочитані сторінки, а не весь сайт.',
      siteCoverageLimitedByOwner:
        'Ваші налаштування перевірки обмежують її {limit} сторінками, тому решту сайту не прочитано. Підніміть ліміт сторінок перед наступною перевіркою, щоб охопити більше.',
      siteCoverageLimitedByPlan:
        'Цей тариф охоплює до {limit} сторінок, а на вашому сайті їх більше. Щоб прочитати решту, потрібен більший тариф.',
      siteCoverageRobots:
        'Ще {count} адрес заборонено вашим robots.txt. Ми це поважаємо, тож вони не рахуються як пропущені.',
      siteCoverageUnread:
        'Жодної сторінки сайту прочитати не вдалося, тому ніщо нижче не описує ваш сайт. Що саме відповів сайт — дивіться у стані перевірки.',
      siteCoverageNoAddresses: 'Обхід не знайшов жодної адреси для читання.',
      geoObservationsLead:
        'Це відповіді кожної моделі на конкретні запити цієї перевірки. Кожна картка показує поставлене питання, отриману відповідь і — якщо оцінювання виконувалося — як цю відповідь звірили з тим, що ця перевірка прочитала на вашому сайті; посилання під пошуковим питанням — це джерела, якими модель скористалася. Вони показують, що сталося саме цього разу; вони не доводять, що модель це запамʼятала або відповість так само пізніше.',
      geoVisibilityHeading: 'Видимість за системами',
      geoVisibilityLead:
        'Одна картка на кожну AI-систему, яка відповіла хоча б на одне питання. Щойно якийсь сигнал — як часто система згадувала ваш бренд або як часто вона посилалася на ваш домен — вдалося зміряти щонайменше у {min} відповідях, він зараховується в оцінку від 0 до 100: якщо зміряні достатньо обидва сигнали — це {brandWeight}% бренд плюс {domainWeight}% домен, а якщо достатньо зміряний лише один — оцінка складається лише з нього. Кожна частка ділиться на відповіді, де цей сигнал взагалі можна було зміряти: питання, яке само назвало ваш бренд або домен, нічого не доводить, тому воно не рахується ні в плюс, ні в мінус. Ця оцінка лише інформаційна — знімок цього прогону, вона ніколи не входить у загальну оцінку.',
      geoVisibilityScoreLabel: 'Оцінка видимості',
      geoVisibilityScoreBasisBrandOnly:
        'На основі лише згадок бренду; зміряних відповідей для домену: {domain}.',
      geoVisibilityScoreBasisDomainOnly:
        'На основі лише цитувань домену; зміряних відповідей для бренду: {brand}.',
      geoVisibilityNotEnoughAnswers:
        'Оцінки для цього сканування немає: зміряних відповідей для бренду — {brand}, для домену — {domain}; потрібно щонайменше {min} хоча б для одного з них.',
      geoVisibilityNotMeasurable:
        'Оцінки немає — міряти нічого: питання цього прогону вже називали те, що перевірялося б у відповідях.',
      geoVisibilityBrandShare: 'Бренд згадано у {count} з {total} зміряних відповідей ({percent}%)',
      geoVisibilityDomainShare:
        'Домен процитовано у {count} з {total} зміряних відповідей ({percent}%)',
      geoVisibilityBrandNotMeasurable:
        'Згадки бренду: у цьому прогоні неможливо зміряти — кожне питання називало ваш бренд, або у профілі немає назви бренду, окрім домену.',
      geoVisibilityDomainNotMeasurable:
        'Посилання на домен: у цьому прогоні неможливо зміряти — кожне питання вже містило ваш домен.',
      geoVisibilityBrandShareHeader: 'Згадано бренд',
      geoVisibilityDomainShareHeader: 'Процитовано домен',
      geoVisibilityNotMeasurableShort: 'Не зміряно',
      geoVisibilityCitedInsteadHeading: 'Кого зацитували замість вас',
      geoVisibilityCitedInsteadNote:
        'З цього списку виключено лише ваш власний хост і його піддомени. Інший домен, що теж належить вам — CDN, сайт документації, лендінг на окремому імені — залишається у списку, бо з самої відповіді це інший сайт.',
      geoVisibilityCitedInsteadNone:
        'У відповідях, де не було посилання на ваш сайт, не цитувався жоден інший сайт.',
      geoVisibilityCitedInsteadEntry: '{hostname} — {count} відп.',
      geoShareOfVoiceHeading: 'Частка голосу',
      geoShareOfVoiceHeader: 'Частка голосу',
      geoShareOfVoiceNone:
        'Додайте назви конкурентів до профілю сайту, щоб врахувати їх у наступному скануванні — звірка відбувається локально, на вашому акаунті, і ніколи не надсилається жодному AI-провайдеру. Список конкурентів застосовується до сканувань, запущених після збереження, а не до цього звіту.',
      geoShareOfVoiceNoneLink: 'Додати конкурентів',
      geoShareOfVoiceNoneShort: '—',
      geoShareOfVoicePrintCaption:
        '«—» означає, що на момент запуску цього сканування конкурентів не було налаштовано; додайте їх у профілі сайту для наступного сканування.',
      geoShareOfVoiceBrandRow: 'Ваш бренд: {percent}% згадок',
      geoShareOfVoiceBrandNotMeasured: 'Ваш бренд: у цьому прогоні неможливо зміряти',
      geoShareOfVoiceCompetitorRow: '{name}: {percent}%',
      geoShareOfVoiceCompetitorNotMeasured: '{name}: у цьому прогоні неможливо зміряти',
      geoShareOfVoiceOwnNameOnlyNote:
        'Частка голосу враховує ваш бренд лише там, де його названо окремо, а не всередині назви конкурента (у {count} відповіді(ях) його названо лише як частину назви конкурента).',
      geoVisibilityUnavailable:
        'Цей підсумок доступний для сканувань, виконаних після 28 вересня 2026 року; це сканування було раніше.',
      geoMentionContextLabel: 'Де згадано ваш бренд',
      geoAwarenessQuestion: 'Пряме питання про впізнаваність',
      geoClosedBookQuestion: 'Пряме питання «із закритою книгою»',
      geoDiscoveryQuestion: 'Пошукове питання про послугу',
      geoProviderOpenai: 'ChatGPT · OpenAI',
      geoProviderAnthropic: 'Claude · Anthropic',
      geoProviderGoogle: 'Gemini · Google',
      geoProviderPerplexity: 'Perplexity',
      geoProviderUnknown: 'Постачальника не зафіксовано',
      geoEvaluationHeading: 'Звірено з доказами з вашого сайту',
      geoEvaluationSummary: 'Оцінено {count} із {total} відповідей за доказами цієї перевірки.',
      geoEvaluationNotRun: 'Цю відповідь не оцінювали в межах цієї перевірки.',
      geoEvaluationUnavailable:
        'Оцінку для цієї відповіді виконати не вдалося, тому вона лишається непідтвердженою. Відповідь вище показано так, як її дала модель.',
      geoEvaluationInsufficient:
        'Ця перевірка прочитала замало з вашого сайту — ні даних профілю, ні придатної сторінки, — щоб було з чим звіряти цю відповідь.',
      geoEvaluationTruncated:
        'Докази не вмістилися в один запит на оцінку, тому висновку не робили — краще жодного, ніж висновок за частиною доказів.',
      geoEvaluationNoClaims:
        'У цій відповіді немає опису вашого бізнесу, який можна було б звірити з доказами вашого сайту.',
      geoEvaluationNotMentioned:
        'Ця відповідь не згадала ваш бізнес, тож звіряти не було чого. Це одна відповідь на одне питання, і вона нічого не говорить про те, що модель знає.',
      geoEvaluationNothingCheckable:
        'У відповіді немає тверджень про цей бізнес, які можна було б звірити з доказами.',
      geoEvaluationScope:
        'Це стосується лише перелічених вище тверджень, звірених із тим, що ця перевірка прочитала на вашому сайті. Це не перевірка всього, що сказала модель, а доказ, який про твердження мовчить, його не підтверджує і не спростовує.',
      geoVerdictNoDescription: 'Опису не надано',
      geoVerdictNotMentioned: 'Ваш бізнес не згадано',
      geoVerdictMatches: 'Перевірені твердження підтверджено доказами вашого сайту',
      geoVerdictPartial: 'Частково підтверджено — частину тверджень не підтверджено',
      geoVerdictContradicts: 'Суперечить доказам вашого сайту',
      geoVerdictUnverified: 'Не перевіряється за доказами вашого сайту',
      geoClaimMatched: 'Підтверджено',
      geoClaimContradicted: 'Суперечить',
      geoClaimUnverified: 'Не підтверджено',
      geoClaimAnswerQuote: 'З відповіді',
      geoClaimSource: 'Доказ із вашого сайту',
      geoSourceProfile:
        'Поле профілю, яке ви зберегли, — ваше власне твердження, нами не перевірене',
      geoSourcePage: 'Текст, прочитаний з вашої публічної сторінки',
      geoSourceStructuredData:
        'Структуровані дані, оголошені на вашій сторінці, нами не перевірені',
      geoSourceUnknown: 'Доказ, записаний цією перевіркою',
      geoSourceMissing: 'джерело не збережено з цим звітом',
      geoProvider: 'Постачальник/модель',
      geoGroupBrandCount: 'Бренд згадано у {count} з {total} відповідей',
      geoGroupDomainCount: 'Офіційний домен наведено у {count} з {total}',
      geoAnswerLabel: 'Відповідь моделі',
      geoMentionSignals: 'Ознаки згадки',
      geoBrandMentioned: 'Бренд згадано',
      geoBrandNotMentioned: 'Бренд не згадано',
      geoDomainMentioned: 'Офіційний домен наведено',
      geoDomainNotMentioned: 'Офіційний домен не наведено',
      geoBrandNamedInQuestion: 'Впізнаваність бренду — не вимірюється (назване в питанні)',
      geoDomainNamedInQuestion: 'Офіційний домен — не вимірюється (назване в питанні)',
      geoBrandIsHostname:
        'Впізнаваність бренду — не вимірюється (назва бренду цього сайту збігається з доменом)',
      geoCitations: 'Посилання від постачальника',
      geoUnavailable: 'Модель не повернула придатної відповіді на це питання.',
      issuesCta:
        'Центр проблем показує кожну знахідку з доказом і рекомендованим виправленням, щоб ви вирішили, з чого почати.',
      openIssues: 'Відкрити Центр проблем',
      exportComplete: 'Експорт входить у тариф Complete.',
      unscoredLabel: 'Цей тариф не оцінюється',
      unscoredChecks: 'виконано перевірок: {completed}/{applicable}',
      unscoredChecksNone: 'не вдалося прочитати головну сторінку',
      unscoredLead: 'Кожна знахідка нижче має свій доказ.',
      unscoredScoreBody:
        'Оцінка 0–100 доступна в тарифах Basic і Complete. Перевірка {plan} показує лише знахідки, тому звіт каже, що перевірено і що знайдено, а не показує число, якого ніхто не вимірював.',
      scopeSummary: 'Що охопила перевірка {plan}',
      scopeLead:
        'Кожен розділ аудиту нижче або виконувався в цьому звіті, або він належить до тарифу, за яким цю перевірку не запускали.',
      scopeIncludedTerm: 'Виконувалося в цьому звіті',
      scopeLockedTerm: 'Лише в платних тарифах',
      scopeLockedNone: 'Цей тариф виконує всі розділи аудиту, які пропонує FluxRadar.',
      scopeLockedArchived:
        'Цей тариф більше не пропонується. Звіт показує розділи, які він перевірив.',
      scopeUnlock: 'Входить у тариф {plan}',
      scopeChecks: 'перевірок: {completed} з {applicable}',
      scoreValueLabel: 'Оцінка {score}',
      insufficientData: 'Недостатньо даних',
      verdictNormal: 'Завершено',
      verdictProvisional: 'Попередня',
      verdictUnavailable: 'Недоступно',
      coverageValue: 'виконано {percent}% перевірок',
      moduleCoverageLabel: 'покриття розділу «{module}»',
      reasonLabel: 'Чому',
      moduleReason: {
        noApplicableTargets:
          'На сторінках, які FluxRadar прочитав, немає нічого, що підпадає під перевірки цього розділу, тому вимірювати не було чого.',
        targetsUnreachable:
          'Жодна зі сторінок, які FluxRadar намагався прочитати, не відповіла, тому цей розділ не вдалося виміряти зовсім.',
        targetsPartiallyUnreachable:
          'Частина сторінок, які FluxRadar намагався прочитати, не відповіла, тому цей розділ охоплює лише ту частину сайту, до якої вдалося дістатися.',
        noDeterministicOracle:
          'У FluxRadar поки немає публічної перевірки з доказами для цієї області, тому нічого не вимірювалося і жодної оцінки не заявлено. Розділ показано, щоб було видно: його не пропустили мовчки.',
        platformFailure:
          'Сам аудит зупинився з помилкою, поки виконувався цей розділ. Запустіть перевірку ще раз; якщо помилка повториться — зверніться до підтримки.',
        scanCancelled:
          'Ви скасували цей аудит до того, як розділ завершився, тому його зупинено на тому місці, де він був. Із вашим сайтом тут нічого не сталося — розділи, що встигли завершитися, показані повністю.',
        performanceNotConfigured:
          'Швидкодію вимірює зовнішній сервіс, а в цьому розгортанні FluxRadar його не налаштовано. Тут нічого не виміряно, на решту звіту це не впливає.',
        performanceScoreUnavailable:
          'Сервіс швидкодії відповів, але не повернув загальної оцінки, тому розділ показує виміряні дані й лишає оцінку порожньою.',
        performanceSamplesIncomplete:
          'Частина вимірювальних запусків не завершилася, тому цей розділ охоплює ті сторінки та пристрої, які вдалося виміряти, а не всі заплановані. Усе показане виміряно насправді.',
        performanceProviderUnavailable:
          'Зовнішній сервіс швидкодії не відповів. Для цього розділу нічого не виміряно — запустіть перевірку ще раз, щоб спробувати знову.',
        aiConsentMissing:
          'Питання про видимість в AI не ставилися, бо для цієї перевірки немає запису про повідомлення щодо AI-обробки цим провайдером. Нові платні аудити записують його автоматично після показу дисклеймера перед запуском.',
        aiFreeConsentNotGiven:
          'Питання ШІ не ставилося: запускаючи цю безкоштовну перевірку, відповідь ШІ не додали, тож жоден ШІ-сервіс нічого не отримав.',
        aiFreePreviewAllowlisted:
          'Питання ШІ не ставилося: цей сайт у списку оператора для повторних безкоштовних перевірок, а вони ніколи не містять відповіді ШІ. Жоден ШІ-сервіс нічого не отримав.',
        aiFreePreviewAlreadyRequested:
          'Цього разу питання ШІ не ставилося: попередній запуск цієї перевірки вже дійшов до кроку ШІ, а для однієї безкоштовної перевірки відповідь ШІ двічі не запитують. Цього разу нічого не надсилалося.',
        aiFreePreviewDailyLimit:
          'Питання ШІ не ставилося: під час цієї перевірки денний ліміт безкоштовних відповідей ШІ було вичерпано, тож жоден ШІ-сервіс нічого не отримав, і пізніше відповідь ШІ до цієї перевірки не додадуть. Перевірка головної сторінки та її оцінка повні й не змінилися.',
        aiFreePreviewProviderUnavailable:
          'ШІ-сервіс цього разу не відповів, тож у цій безкоштовній перевірці немає відповіді ШІ. Перевірка головної сторінки та її оцінка повні й не змінилися; від вас нічого не потрібно.',
        aiFreePreviewPlatformFailure:
          'Крок ШІ цієї безкоштовної перевірки вже почався, коли на боці FluxRadar стався збій, тож відповіді ШІ немає. Для однієї безкоштовної перевірки відповідь ШІ запитують щонайбільше один раз, тож повторно її не запитуватимуть. Перевірка головної сторінки та її оцінка повні й не змінилися.',
        aiRedactionBlocked:
          'FluxRadar сама зупинила запит: перед надсиланням до AI-сервісу вона вилучає паролі, ключі та інші приватні значення, і цей крок не завершився. Нічого не надіслано.',
        aiQuotaExceeded:
          'Ліміт AI-запитів цього тарифу вже вичерпано цією перевіркою, тому решту питань не поставлено.',
        aiProviderUnavailable:
          'Постачальника AI не налаштовано в цьому розгортанні або він не відповів, тому питань про видимість в AI не ставили.',
        aiProviderContract:
          'AI-сервіс надіслав відповідь, яку FluxRadar не змогла прийняти: вона надійшла не в тому вигляді, який FluxRadar зберігає, тому її відкинуто, а не показано вам як результат.',
        aiEmptyQuestionLibrary:
          'Для цієї перевірки не підготовлено жодного питання про видимість в AI, тому й ставити не було чого.',
        uxAiConsentMissing:
          'Статичні UX-перевірки виконано, але AI-аналіз UX не запускався, бо для цієї перевірки немає запису про повідомлення щодо AI-обробки цим провайдером. Нові аудити Complete записують його автоматично після дисклеймера перед запуском.',
        uxAiRedactionBlocked:
          'Статичні UX-перевірки виконано, але AI-аналіз UX зупинено, бо FluxRadar не зміг завершити вилучення секретів із запиту.',
        uxAiQuotaExceeded:
          'Статичні UX-перевірки виконано, але ліміт AI-запитів цього тарифу вже використали інші питання цієї перевірки.',
        uxAiProviderUnavailable:
          'Статичні UX-перевірки виконано, але AI-провайдер UX не налаштовано або він не відповів.',
        uxAiProviderContract:
          'Перевірки, які FluxRadar робить сама, виконано. AI-аналіз відповів, але не в тому вигляді, який FluxRadar приймає, тому ту відповідь відкинуто, а не показано вам як результат.',
        uxAiScanCancelled:
          'Статичні UX-перевірки виконано й показані повністю; AI-аналіз UX зупинено, коли ви скасували аудит.',
        uxAiUnsupportedClaims:
          'Статичні UX-перевірки виконано й показані повністю. AI-аналіз UX відповів, але жодне з його тверджень не підтверджується доказами, які зібрав FluxRadar, — наприклад, твердження про візуальний вигляд або про плутанину у відвідувача, виведену з кількості елементів на сторінці. Такі твердження відхилено, а не показано як факти, тому AI-знахідок у цьому розділі немає.',
        aiPartial:
          'Не вдалося поставити {unavailable} з {total} AI-питань, тому розділ охоплює лише ті, які було поставлено. Кожну причину названо нижче.',
        aiCancelled:
          'Ви скасували аудит, поки виконувалися AI-питання: відповіді отримано на {answered} з {total}, і саме вони показані тут. Решту питань не ставили.',
        aiEvaluationUnavailable:
          'AI-асистенти відповіли, але {unavailable} з {total} відповідей не вдалося перевірити за доказами цього аудиту, тож для них немає висновку. Кожну причину названо нижче.',
        aiQueryGenerationUnavailable:
          'Нейтральні питання для пошуку згадок цієї перевірки не вдалося згенерувати, тому розділ поставив лише свої сталі питання про бренд. Причину названо нижче.',
        aiQueryGenerationInvalidResponse:
          'Питання, які не називають ваш бренд, не вдалося скласти для цієї перевірки: AI-сервіс відповів у вигляді, який FluxRadar не приймає, тому розділ поставив лише свої звичні питання про вашу назву.',
        analyticsNotConnected:
          'Google не підключено для цього робочого простору, тому дані Search Console та Analytics прочитати не вдалося. Підключіть Google на екрані інтеграцій.',
        analyticsPropertyNotSelected:
          'Google підключено, але цей профіль ще не звʼязано з ресурсом Search Console чи ресурсом GA4. Звʼяжіть його на екрані інтеграцій.',
        analyticsNeedsReconnect:
          'Доступ до Google минув або його відкликано. Підключіть Google заново на екрані інтеграцій і запустіть перевірку ще раз.',
        analyticsAccessDenied:
          'Підключений акаунт Google не може читати звʼязаний ресурс. Надайте йому доступ у Google або звʼяжіть ресурс, який цей акаунт читає.',
        analyticsNoData:
          'Google підключено й доступно, але він не має даних про цей сайт за період, який охоплює ця перевірка.',
        analyticsProviderUnavailable:
          'Google не відповів під час формування цього звіту. На решту звіту це не впливає — запустіть перевірку ще раз, щоб отримати дані Google.',
        unknown: 'Аудит записав таку причину: {reason}',
      },
      moduleResponsibility: {
        ours: 'Це на нашому боці, а не з вашим сайтом — вам тут робити нічого не потрібно.',
        oursRetry:
          'Це на нашому боці або в сервісі, яким ми користуємося, — не з вашим сайтом. Вам нічого виправляти: змінити це може лише повторний запуск перевірки.',
        eitherSide:
          'Ми не можемо сказати, чиє це: вимірювання зникає або в сервісі, яким ми користуємося, або через те, що сторінка, яку він намагався прочитати, йому не відповіла. Відрізнити одне від іншого можна, лише запустивши перевірку ще раз.',
        byPlan:
          'Це обмеження тарифу, на якому виконувалася перевірка, і воно працює так, як продано, — це не помилка ні на вашому боці, ні на нашому.',
        yours:
          'Ось тут треба ваша дія: зробіть те, про що сказано в рядку вище, і запустіть перевірку ще раз.',
        yourChoice:
          'Так сталося тому, що ви зупинили перевірку, а не тому, що з вашим сайтом щось не так.',
        theSite:
          'Це про те, що ваш сайт віддав нам, коли ми його читали, — саме для цього й існує звіт.',
        nothingToMeasure:
          'Тут нічого не зламано — ні у вас, ні в нас: просто не було чого вимірювати в цій частині.',
        notYet:
          'З вашим сайтом усе гаразд: ми поки не вимірюємо цю область і не заявляємо для неї жодної оцінки.',
      },
      metaAiReadiness: 'Наскільки ці сторінки готові для AI-асистентів',
      metaAiStructured: '{structured} з {checked} сторінок мають додаткові дані, які читає машина',
      metaPrivacy: 'Публічні технічні сигнали згоди',
      metaAnalytics: 'Google Search Console · Analytics 4 · лише читання',
      metaSideScore: 'Окрема оцінка, не входить до загальної',
      metaSeo: 'Приховані дані сторінки для результатів пошуку й для перегляду посилань',
      metaUx: 'Прочитано із самої сторінки, плюс аналіз, який написав AI',
      google: {
        panelTitle: 'Дані Google',
        sourceNote: 'Джерело: Google Search Console і Google Analytics 4 · лише читання · період',
        lastFetched: 'останнє отримання',
        searchConsoleHeading: 'Search Console',
        analyticsHeading: 'Analytics 4',
        metricsLabel: 'Показники Google',
        clicks: 'Кліки',
        impressions: 'Покази',
        ctr: 'CTR',
        averagePosition: 'Середня позиція',
        position: 'Позиція',
        topQueries: 'Топ запитів',
        topPages: 'Топ сторінок',
        query: 'Запит',
        page: 'Сторінка',
        users: 'Користувачі',
        sessions: 'Сеанси',
        pageViews: 'Перегляди сторінок',
        events: 'Події',
        keyEvents: 'Ключові події',
        property: 'Ресурс {id}',
        stateConnected: 'Дані отримано',
        stateNotConnected: 'Google не підключено',
        stateNoPropertySelected: 'Ресурс не звʼязано',
        stateNeedsReconnect: 'Потрібне повторне підключення',
        stateNoAccess: 'Немає доступу до цього ресурсу',
        stateNoData: 'Немає даних за цей період',
        stateRequestFailed: 'Дані Google недоступні',
        detailConnected: 'Google повернув дані за цей період.',
        detailNotConnected: 'Google не підключено для цього робочого простору.',
        detailNoPropertySelected: 'Із цим профілем ще не звʼязано жодного ресурсу Google.',
        detailNeedsReconnect:
          'Доступ до Google минув або його відкликано. Підключіть Google заново, щоб продовжити.',
        detailNoAccess: 'Цей акаунт Google не може читати вибраний ресурс.',
        detailNoData: 'Google не має даних про цей сайт за вибраний період.',
        detailRequestFailed: 'Google не відповів вчасно. На решту звіту це не впливає.',
      },
      // ── Панель Bing ───────────────────────────────────────────────────────
      bing: {
        panelTitle: 'Дані Bing',
        sourceNote: 'Джерело: Bing Webmaster Tools · лише читання · період',
        lastFetched: 'останнє отримання',
        metricsLabel: 'Показники Bing',
        clicks: 'Кліки',
        impressions: 'Показів',
        ctr: 'CTR',
        daysReported: 'Днів у даних',
        previousPeriod: 'Попередній період: {clicks} кліків · {impressions} показів',
        topQueries: 'Головні запити Bing',
        query: 'Запит',
        bingPosition: 'Середня позиція Bing',
        positionNote:
          'Bing подає власну середню позицію за власним індексом. Вона не порівнянна з позицією Search Console, тому різницю між ними не обчислюють.',
        trafficUnavailable:
          'Bing не повернув щоденні кліки та покази за цей період, тому підсумків немає. Їх залишено порожніми, а не нульовими.',
        queriesUnavailable:
          'Bing не повернув список запитів за цей період. Підсумки вище це не змінює.',
        findingsHeading: 'Що показують дані Bing',
        findingsNote:
          'Це нотатки, а не оцінені знахідки: покриття Bing у цьому випуску інформаційне й не впливає на жодну оцінку.',
        severityAttention: 'Варто перевірити',
        severityInfo: 'Нотатка',
        stateConnected: 'Дані отримано',
        stateNotConnected: 'Bing не підключено',
        stateNoSiteSelected: 'Сайт Bing не привʼязано',
        stateNeedsReconnect: 'Потрібне перепідключення',
        stateNoAccess: 'Немає доступу до цього сайту',
        stateNoData: 'Немає даних за цей період',
        stateNotVerified: 'Сайт не підтверджено в Bing',
        stateRequestFailed: 'Дані Bing недоступні',
        detailConnected: 'Bing повернув дані за цей період.',
        detailNotConnected: 'Bing Webmaster Tools не підключено для цього робочого простору.',
        detailNoSiteSelected:
          'До цього профілю ще не привʼязано сайт Bing. Виберіть його в «Інтеграціях», щоб додати дані Bing.',
        detailNeedsReconnect:
          'Доступ до Bing закінчився або його відкликано. Перепідключіть Bing Webmaster Tools.',
        detailNoAccess: 'Цей акаунт Bing не може читати вибраний сайт.',
        detailNoData: 'Bing не має даних для цього сайту за вибраний період.',
        detailNotVerified: 'Bing ще не підтвердив право власності на цей сайт.',
        detailRequestFailed:
          'Bing не відповів або відповів даними, які FluxRadar не зміг прочитати. Решту звіту це не змінює.',
      },
      checks: {
        show: 'Показати перевірки',
        hide: 'Сховати перевірки',
        heading: '{module} · виконані перевірки',
        ruleLead:
          'Усі автоматичні перевірки цього розділу на сторінках, які прочитав FluxRadar, і що знайшла кожна з них. Докази до кожної знахідки — у Центрі проблем.',
        apiLead:
          'API-ендпойнти, налаштовані для цієї перевірки: читаються через GET або HEAD, без облікових даних.',
        apiAnswered: 'Відповідь {status} · очікувалось {expected} · {timing} мс',
        apiNoResponse: 'Відповіді не зафіксовано ({reason}).',
        renderUsed:
          'Сторінки прочитано в браузері після виконання їхніх скриптів ({engine}) · відрендерено: {rendered} · не відрендерено: {unrendered}.',
        renderUnavailable:
          'Рендеринг JavaScript запитували, але він був недоступний ({reason}), тож ці перевірки читали HTML від сервера. Розмітку, що з’являється лише після скриптів сторінки, не оцінювали.',
        renderReasonUnknown: 'причину не зафіксовано',
        renderIncomplete:
          'На {incomplete} із них сторінка запитувала ресурси, які ця перевірка не змогла завантажити ({reasons}), тож те, що додали б ці скрипти, не оцінювали.',
        resultPassed: 'Пройдено',
        resultIssues: 'Є проблеми',
        resultNoted: 'Зафіксовано',
        resultNotChecked: 'Не перевірено',
        resultNotApplicable: 'Не застосовується',
        resultPartial: 'Частково',
        resultMissing: 'Відсутнє',
        detailPassedPages: 'Без проблем · перевірено сторінок: {applicable}',
        detailIssuesPages: 'Сторінок із проблемами: {affected} з {applicable}',
        detailNotedPages: 'Сторінок із цим спостереженням: {affected} з {applicable}',
        detailPassed: 'Проблем не знайдено',
        detailIssues: 'Знайдено проблему',
        detailNoted: 'Спостереження зафіксовано',
        detailNotApplicable: 'На прочитаних сторінках немає нічого, що підпадає під цю перевірку',
        notApplicableReasons: {
          'SEO-TECH-015': 'Не вдалося прочитати robots.txt',
          'SEO-TECH-015:no-robots': 'Не вдалося прочитати robots.txt',
          'SEC-PASSIVE-001': 'Немає знімка TLS-сертифіката',
          'SEC-PASSIVE-001:no-tls': 'Немає знімка TLS-сертифіката',
          'SEC-PASSIVE-007': 'Немає знімка поштових DNS-записів',
          'SEC-PASSIVE-007:no-mail-dns': 'Немає знімка поштових DNS-записів',
          'SEO-ONPAGE-007': 'Не прочитано жодної успішної HTML-сторінки',
          'SEO-TECH-016': 'Не прочитано жодної успішної HTML-сторінки',
          'A11Y-012': 'Не прочитано жодної успішної HTML-сторінки',
          'CONTENT-011': 'Не прочитано жодної успішної HTML-сторінки',
          'SEO-TECH-009':
            'Sitemap не прочитано, у sitemap немає жодної сторінки, яку ця перевірка може судити, або обхід не дочитав сторінки, які збирався прочитати',
          'SEO-TECH-009:link-graph-gap':
            'Обхід не дочитав сторінки, які збирався прочитати, — потрібне посилання могло лежати на сторінці, якої він не відкрив',
          'SEO-TECH-009:no-sitemap':
            'XML-sitemap не прочитано, тож не було переліку сторінок, які сайт називає своїми',
          'SEO-TECH-009:no-candidates':
            'У sitemap немає жодної сторінки, яку ця перевірка може судити: лише вхідна сторінка, сторінки, що не завантажилися, або адреси, які ведуть редиректом',
          'SEO-TECH-010':
            'Жодної сторінки не прочитано, або обхід не дочитав сторінки, які збирався прочитати, тому кількість переходів до сторінки порахувати не можна',
          'SEO-TECH-010:link-graph-gap':
            'Обхід не дочитав сторінки, які збирався прочитати, тому кількість переходів до сторінки порахувати не можна',
          'SEO-TECH-011':
            'Не лишилося сторінки, яку можна судити, або обхід не дочитав сторінки, які збирався прочитати, тому вхідні посилання сторінки порахувати не можна',
          'SEO-TECH-011:link-graph-gap':
            'Обхід не дочитав сторінки, які збирався прочитати, тому вхідні посилання сторінки порахувати не можна',
          'SEO-TECH-011:no-candidates':
            'Окрім вхідної сторінки, обхід не прочитав жодної сторінки, тому вхідних посилань рахувати нема де',
          'SEO-ONPAGE-004':
            'Обхід прочитав менше ніж дві сторінки, тому порівняти цей заголовок не було з чим',
          'SEO-ONPAGE-004:no-candidates':
            'Обхід прочитав лише одну сторінку, тому порівняти її заголовок не було з чим',
          'SEO-ONPAGE-006':
            'Обхід прочитав менше ніж дві сторінки, тому порівняти цей опис не було з чим',
          'SEO-ONPAGE-006:no-candidates':
            'Обхід прочитав лише одну сторінку, тому порівняти її опис не було з чим',
          'CONTENT-001':
            'Обхід прочитав менше ніж дві сторінки, тому порівняти цей текст не було з чим',
          'CONTENT-001:no-candidates':
            'Обхід прочитав лише одну сторінку, тому порівняти її текст не було з чим',
          'CONTENT-005':
            'Жодна прочитана сторінка не мала оголошеної мови, відповідного їй алфавіту й достатньо прози, щоб ця перевірка могла її виміряти',
          'CONTENT-005:no-candidates':
            'Жодна прочитана сторінка не мала достатньо видимого тексту для виміру — той самий мінімум у 200 символів, що й у перевірки на порожні сторінки',
          'CONTENT-005:no-declared-language':
            'Найпоширеніша причина серед прочитаних сторінок з достатньою кількістю тексту: не оголосили мову в атрибуті <html lang>',
          'CONTENT-005:unsupported-language':
            'Найпоширеніша причина серед прочитаних сторінок з достатньою кількістю тексту: оголосили в <html lang> мову, відмінну від англійської чи української',
          'CONTENT-005:script-mismatch':
            'Найпоширеніша причина серед прочитаних сторінок з достатньою кількістю тексту: оголосили англійську чи українську, але їхній видимий текст написано переважно алфавітом іншої підтримуваної мови — оголошена мова не відповідає тексту',
          'CONTENT-005:unsupported-script':
            'Найпоширеніша причина серед прочитаних сторінок з достатньою кількістю тексту: оголосили англійську чи українську, але їхній видимий текст написано переважно не тим і не іншим алфавітом — оголошена мова не відповідає тому, що показує сторінка',
          'CONTENT-005:mixed-script':
            'Найпоширеніша причина серед прочитаних сторінок з достатньою кількістю тексту: оголосили англійську чи українську, і цей алфавіт переважав, але недостатньо, щоб довіряти позначці — суміш алфавітів була занадто рівною',
          'CONTENT-005:too-little-prose':
            'Найпоширеніша причина серед прочитаних сторінок з достатньою кількістю тексту: не мали достатньо речень і слів суцільної прози для виміру, хоча за довжиною видимого тексту пройшли',
          'ANALYTICS-SC-001':
            'За попередні 28 днів пошукового трафіку замало, щоб говорити про динаміку',
          'ANALYTICS-SC-002':
            'Жодна сторінка не мала достатньо показів на першій сторінці, щоб оцінити кліки',
          'ANALYTICS-SC-004':
            'Немає індексованих сторінок у межах ресурсу або його список сторінок задовгий для порівняння',
          'ANALYTICS-SC-005': 'Замало показів у пошуку, щоб оцінити',
          'ANALYTICS-GA-001':
            'За період не було сесій або GA4 не повідомляє ключові події для цього ресурсу',
          'ANALYTICS-GA-002':
            'Жодна сторінка не містить тегу в HTML; він може завантажуватися скриптом, чого статичне читання не бачить',
          'ANALYTICS-LINK-001': 'За період жодна сторінка не мала показів у пошуку',
        },
        titles: {
          'SEO-TECH-015': 'Пошуковики заблоковані в robots.txt',
          'SEO-TECH-016': 'Биті таблиця стилів, скрипт або шрифт',
          'SEO-ONPAGE-007': 'Сторінка не налаштована для мобільних екранів',
          'SEC-PASSIVE-001': 'TLS-сертифікат недійсний або скоро спливає',
          'SEC-PASSIVE-007': 'Захист SPF або DMARC відсутній чи небезпечний',
          'A11Y-012': 'Сторінка забороняє відвідувачам збільшувати вміст',
          'CONTENT-011': 'На сторінці залишився текст-заглушка',
          'SEO-ONPAGE-001': 'Заголовок сторінки (title)',
          'SEO-ONPAGE-002': 'Опис сторінки для пошуку (meta description)',
          'SEO-ONPAGE-003': 'Структура заголовків (H1–H6)',
          'SEO-TECH-008': 'Чи може пошуковик показувати сторінку (noindex)',
          'SEO-SOCIAL-001': 'Превʼю посилання для соцмереж (Open Graph)',
          'SEO-SOCIAL-002': 'Іконка соцмережі не веде на ваш профіль',
          'SEO-ONPAGE-005': 'Alt-текст зображень',
          'A11Y-001': 'Контраст тексту',
          'A11Y-002': 'Альтернативний текст зображень',
          'A11Y-003': 'Мова сторінки та структура заголовків',
          'A11Y-004': 'Підписи полів форм',
          'A11Y-005': 'Доступ із клавіатури',
          'A11Y-006': 'Видимий фокус',
          'A11Y-007': 'Коректність ARIA',
          'A11Y-008': 'Назви посилань і кнопок',
          'A11Y-009': 'Повідомлення про помилки у формах',
          'A11Y-010': 'Орієнтири, назви фреймів і субтитри',
          'A11Y-011': 'Прозорість аудиту',
          'UX-CONV-STATIC-001': 'Головний заголовок на вхідній сторінці',
          'UX-CONV-STATIC-002': 'Посилання або кнопка для дії на вхідній сторінці',
          'UX-CONV-STATIC-003': 'Кнопка надсилання у формах',
          'UX-CONV-AI-001': 'Зрозуміла ціннісна пропозиція · AI-розбір',
          'UX-CONV-AI-002': 'Зрозуміла головна дія · AI-розбір',
          'UX-CONV-AI-003': 'Перешкоди до конверсії та довіра · AI-розбір',
          'ANALYTICS-SC-001': 'Динаміка органічного пошуку',
          'ANALYTICS-SC-002': 'Результати на першій сторінці без кліків',
          'ANALYTICS-SC-003': 'Запити, близькі до топу пошуку',
          'ANALYTICS-SC-004': 'Сторінки, яких Google не показував',
          'ANALYTICS-SC-005': 'Покази в пошуку без жодного кліку',
          'ANALYTICS-GA-001': 'Ключові події в GA4',
          'ANALYTICS-GA-002': 'Тег Google на кожній сторінці',
          'ANALYTICS-LINK-001': 'Знахідки на сторінках із найбільшою кількістю показів',
        },
        geoSearchHeading: 'AI-пошук і відповіді',
        geoTrainingHeading: 'Навчання моделей',
        geoTrainingNote:
          'Блокування навчання не впливає на появу в AI-пошуку. Політика robots не доводить фактичний доступ; деякі запити користувачів можуть ігнорувати robots.txt.',
        geoCrawlersHeading: 'Доступ AI-роботів · robots.txt',
        geoCrawlersLead:
          'Що robots.txt дозволяє читати кожному AI-роботу. Це політика самого сайту, а не доказ того, що постачальник його проіндексував чи цитує.',
        geoRobotsUnavailable:
          'robots.txt не знайдено або не вдалося прочитати, тож FluxRadar не може сказати, яким AI-роботам сайт дозволяє доступ.',
        crawlerAllowed: 'Дозволено',
        crawlerBlocked: 'Заблоковано',
        crawlerUnknown: 'Невідомо',
        geoPagesHeading: 'Готовність сторінок до AI-відповідей',
        geoPagesNone:
          'Жодну сторінку не вдалося прочитати, тому готовність сторінок не перевірялася.',
        geoPagesContent: 'Читабельний текст із заголовками',
        geoPagesStructured: 'Повні структуровані дані (JSON-LD)',
        geoPagesSocial: 'Метадані для прев’ю в соцмережах',
        geoPagesCount: 'Сторінок: {count} з {checked}',
        geoQuestionsHeading: 'Питання до постачальника AI',
        geoQuestionsGenerated:
          'Пошукових питань, складених із контексту профілю: {count}. Їх поставлено разом із прямими питаннями про ваш бренд.',
        geoQuestionsNoContext:
          'Контекст профілю не збережено, тому поставлено лише прямі питання про ваш бренд. Додайте в профіль тематику бізнесу, регіон і аудиторію, щоб наступного разу додати пошукові питання.',
        geoQuestionsGenerationFailed:
          'Для цієї перевірки не вдалося скласти пошукові питання, тому поставлено лише прямі питання про ваш бренд.',
        geoQuestionsNone:
          'У цій перевірці постачальнику AI не поставили жодного питання. Причину пояснено на картці.',
        perfLead:
          'Вимірювання сервісів продуктивності Google. Кожен показник Core Web Vitals оцінено за опублікованими порогами Google; для ваги сторінки такого порогу немає, тож її показано як виміряну.',
        perfLabHeading: 'Лабораторний тест · PageSpeed Insights',
        perfStrategyDesktop: 'десктоп',
        perfStrategyMobile: 'мобільний',
        perfFieldHeading: 'Реальні відвідувачі · Chrome UX Report, 75-й перцентиль',
        perfLcp: 'Відмальовування найбільшого елемента (LCP)',
        perfInp: 'Затримка реакції на дію (INP)',
        perfCls: 'Зсув макета (CLS)',
        perfTtfb: 'Час відповіді сервера (TTFB)',
        perfTbt: 'Загальний час блокування (TBT, лабораторний замінник)',
        perfWeight: 'Загальна вага сторінки',
        perfHtmlWeight: 'Розмір HTML-документа',
        perfRequests: 'Запитів на завантаження сторінки',
        perfAuditLeadRepeated:
          'Кожну сторінку нижче виміряно {devices}, кілька разів. Показано медіану цих запусків; якщо запуски сильно розійшлися, рядок про це повідомляє.',
        perfAuditLeadSingle:
          'Кожну сторінку нижче виміряно {devices}, один раз. Кожне значення — це той один запуск: медіани й розкиду тут немає.',
        perfAuditDevicesBoth: 'на двох емульованих пристроях',
        perfAuditDevicesOne: 'на одному емульованому пристрої ({device})',
        perfAuditDevicesUnstated: 'на пристроях, які записав цей аудит',
        perfAuditOutageLead:
          'PageSpeed Insights не повернув придатного вимірювання для жодної з {count} обраних сторінок цього сканування; дані поля CrUX показано там, де вони є.',
        perfProvider: 'Лабораторні вимірювання: Lighthouse {version} через PageSpeed Insights',
        perfProviderUnknown: 'Лабораторні вимірювання: PageSpeed Insights (версію не повідомлено)',
        perfBudget: 'Використано {used} з {cap} запитів до постачальника',
        perfBudgetCapped:
          'ліміт запитів досягнуто, тому частину запусків не виконано; нижче — те, що виміряно',
        perfPrimaryPage: 'основна сторінка',
        perfRuns: 'придатних запусків: {usable} з {requested}',
        perfDeviceUnmeasured:
          'Жоден із {requested} запусків не дав вимірювання для цього пристрою, тому для нього нічого не показано.',
        perfTemplatesSummary:
          'Знайдено шаблонів сторінок на цьому сайті: {templatesFound} · виміряно нижче: {templatesAudited}',
        perfTemplateRepresents: 'сканованих сторінок такого типу: {count}',
        perfRegressionsHeading: 'Порівняння з попереднім скануванням',
        perfNoRegressions: 'Ніщо з виміряного не стало суттєво гіршим із попереднього сканування.',
        perfNoRegressionsQualified:
          'Ніщо з того, що можна було порівняти, не стало суттєво гіршим із попереднього сканування.',
        perfNotCompared:
          'Порівняння з попереднім скануванням немає: {reason}. Значення з іншого середовища вимірювання виглядало б як зміна вашого сайту.',
        perfTemplateNotComparableLabel: 'Не порівняно',
        perfTemplateNotComparable:
          'Не порівняно: представницьку сторінку цього шаблону змінено з часу попереднього сканування (була {previous}, стала {current}).',
        perfTemplateDroppedLabel: 'Не виміряно цього разу',
        perfTemplateDropped:
          'Не виміряно цього разу: цей шаблон сторінки аудитувався в попередньому скануванні (як {previous}), але не отримав місця в цьому.',
        perfUnmeasuredLabel: 'Не виміряно цього разу',
        perfUnmeasuredReasonNoUsableSamples:
          'Не виміряно цього разу: жоден із запусків PageSpeed для цієї сторінки не дав придатного результату.',
        perfUnmeasuredReasonUnknown: 'Не виміряно цього разу: придатного вимірювання не отримано.',
        perfIncomparableAuditVersion:
          'попереднє сканування виміряно версією {previous}, а це — версією {current}',
        perfIncomparableVersionUnrecorded:
          'в одному з двох сканувань не записано єдиної версії Lighthouse',
        perfIncomparableMajorChanged:
          'попереднє сканування виміряв Lighthouse {previous}, а це — Lighthouse {current}',
        perfRegressed: 'Гірше',
        perfUnstable: 'нестабільно: запуски розійшлися на {spread} від медіани',
        perfBudgetNote: 'бюджет FluxRadar, а не опублікований стандарт',
        perfFieldNotConfigured:
          'Дані реальних відвідувачів для цього сканування не запитували, тому INP не виміряно.',
        perfFieldNoData:
          'Chrome UX Report не має запису для цього сайту — відвідувачів Chrome занадто мало для звіту.',
        perfFieldFailed: 'Chrome UX Report не відповів. Лабораторні вимірювання вище це не змінює.',
        perfInpUnavailable:
          'INP потребує реальних відвідувачів і не був виміряний. Лабораторний запуск його не дає, тому жодне значення вище його не замінює.',
        perfGood: 'Добре',
        perfNeedsImprovement: 'Варто покращити',
        perfPoor: 'Погано',
        perfMeasured: 'Виміряно',
        perfNoData: 'Немає даних',
        perfThresholds: '{value} · добре ≤ {good}, погано > {poor}',
        perfNoDataDetail: 'Сервіс не повідомив цей показник для сайту.',
        unitMs: '{value} мс',
        unitSeconds: '{value} с',
        unitKb: '{value} КБ',
        unitMb: '{value} МБ',
        uxSignalsHeading: 'Що показує HTML сторінок',
        uxSignalsLead:
          'Сигнали зі статичного HTML проаналізованих сторінок. Це не оцінки: сторінка без форми сама по собі не є проблемою.',
        uxSignalHeadings: 'Сторінки із заголовками',
        uxSignalActions: 'Сторінки з посиланнями або кнопками',
        uxSignalForms: 'Сторінки з формами',
        uxSignalContact: 'Сторінки зі шляхом до контакту чи запису',
        // A slash, not "з": the result column is uppercase monospace, where
        // "З" between two numbers reads as the digit 3.
        uxSignalCount: '{count} / {checked}',
        uxAiHeading: 'AI-розбір сторінок',
        uxAiRan:
          '{provider} · {model} розібрав сторінки з урахуванням контексту профілю. Знахідок: {findings}. Вони в Центрі проблем.',
        uxAiNotRan:
          'AI-розбір у цій перевірці не виконувався, тож зроблено лише статичні перевірки. Причину пояснено на картці.',
        uxAiDropped:
          'Відхилено: {dropped}. Твердження розбору, які не підтверджуються зібраними доказами, — наприклад, про візуальний вигляд або про плутанину у відвідувача, виведену з кількості елементів на сторінці, — не показуємо.',
        analyticsLead:
          'Перевірки на даних підключених Search Console і Google Analytics 4 поряд зі сторінками, які прочитав FluxRadar. З них складається власна оцінка цього розділу, яка не входить до загальної. Докази до кожної знахідки — у Центрі проблем.',
        analyticsNotRan:
          'Перевірки, яким потрібен сервіс Google без даних у цій перевірці, не виконувалися. Причину пояснено на картці.',
        analyticsTrendHeading: 'Органічний пошук · останні 28 днів проти попередніх 28',
        analyticsTrendClicks: 'Кліки: {previous} → {current} ({change})',
        analyticsTrendImpressions: 'Покази: {previous} → {current} ({change})',
        analyticsTrendNone:
          'За попередні 28 днів пошукового трафіку замало, щоб говорити про динаміку.',
        analyticsNearHeading: 'Запити, близькі до топу пошуку',
        analyticsNearLead:
          'Пошукові запити, за якими Google показує сайт на позиціях 8–20 — унизу першої сторінки результатів або на другій. Часто достатньо чіткішого заголовка, розділу, що відповідає на запит, або кількох внутрішніх посилань, щоб піднятися вище.',
        analyticsNearNone:
          'Жоден запит із достатньою кількістю показів не стоїть на позиціях 8–20.',
        analyticsTopPagesHeading: 'Сторінки з найбільшою кількістю показів у пошуку',
        analyticsTopPagesLead:
          'Знахідки решти цього звіту на кожній із них і перевірки, що їх знайшли, — знайдіть перевірку в Центрі проблем за її id. Виправлення саме тут дістанеться найбільшій кількості відвідувачів.',
        analyticsFindingsColumn: 'Знахідки',
        analyticsSeverityColumn: 'Найсерйозніша',
      },
      comparison: {
        heading: 'Порівняння з попередньою перевіркою',
        // The date ends in «р.», so the sentence does not add a second stop.
        since: 'Проти звіту {plan} від {date}',
        openPrevious: 'Відкрити попередній звіт',
        unavailable:
          'Порівняння з попередньою перевіркою не завантажилося. Усе вище — власний результат цієї перевірки.',
        firstReport:
          'Це перший звіт {plan} для цього сайту. Запустіть наступну перевірку після виправлень — і ця панель покаже, що саме змінилося.',
        notComparableHeading: 'Не порівнюємо, і чому',
        reason: {
          'no-previous-scan':
            'Для цього сайту немає жодної завершеної перевірки цього тарифу раніше, тож порівнювати поки що ні з чим.',
          'previous-plan-differs':
            'Для цього сайту є попередні звіти, але жодного на цьому тарифі. Різні тарифи перевіряють різні розділи, тож відсутність знахідки у звіті іншого тарифу — це не виправлення: таке порівняння назвало б зробленим те, що ніхто не перевіряв.',
          'previous-not-readable':
            'Попередній звіт цього тарифу більше недоступний — платіж за нього повернули, — тож порівнювати цю перевірку вже ні з чим.',
          'previous-not-usable':
            'Попередня перевірка цього тарифу не дала придатного результату, тож у ній немає з чим порівнювати.',
          'scope-changed':
            'Дві перевірки отримали різні завдання щодо сторінок, тож різниця між ними — це різниця в питанні, а не у вашому сайті.',
          'current-crawl-truncated':
            'Ця перевірка зупинилася на своєму лімiті сторінок, тож сторінки, до яких вона не дійшла, виглядали б як видалені вами. Підніміть ліміт — або залиште таким, як минулого разу, — і наступний звіт зможе порівняти.',
          'previous-crawl-truncated':
            'Попередня перевірка зупинилася на своєму лімiті сторінок, тож частину сайту в ній так і не прочитали. Те, чого там немає, не виправлено — його не перевіряли.',
          'current-stopped-early':
            'Ця перевірка завершила не всі розділи — її скасували або розділ не вдався, — тож це часткове прочитання сайту, а не картина для порівняння.',
          'previous-stopped-early':
            'Попередня перевірка завершила не всі розділи, тож це часткове прочитання сайту, і різниця проти неї означала б не те, на що схожа.',
          'crawl-not-recorded':
            'Одна з цих двох перевірок не записала, що саме прочитав обхід, тож неможливо сказати, чи охопив він весь сайт. Порівняння було б припущенням.',
        },
        scopeChangedHeading: 'Що змінилося в налаштуваннях',
        scopeField: {
          entryUrl: 'Початкова адреса',
          maxPages: 'Ліміт сторінок',
          maxDepth: 'Глибина переходів',
          includeSubdomains: 'Субдомени',
          urlPatterns: 'Шаблони включення',
          excludePatterns: 'Шаблони виключення',
          seedUrls: 'Додаткові початкові сторінки',
          queryPolicy: 'Параметри в адресі',
          renderJs: 'Виконання JavaScript',
          respectRobots: 'Правила robots.txt',
          userAgent: 'Пристрій',
          egressLocation: 'Локація обходу',
        },
        scopeChangedRow: '{field}: {previous} → {current}',
        scopeEgressNote:
          'Сайт може по-різному відповідати відвідувачам з різних країн — мова, редиректи, банери згоди, блокування, — тож частина різниці між цими двома звітами може бути пов’язана з тим, звідки йшла кожна перевірка, а не з вашим сайтом.',
        scopeUnset: {
          maxPages: 'власний ліміт тарифу',
          maxDepth: 'без обмеження',
          egressLocation: 'Не зафіксовано',
        },
        scopeNotSet: 'не задано',
        scopeNone: 'немає',
        scopeOn: 'увімкнено',
        scopeOff: 'вимкнено',
        scoresHeading: 'Оцінки',
        overall: 'Загальна оцінка',
        scoreMove: '{previous} → {current}',
        scoreUp: 'вище на {delta}',
        scoreDown: 'нижче на {delta}',
        scoreSame: 'без змін',
        scoreNone: 'без оцінки',
        moduleReason: {
          'module-absent-previously': 'уперше виконано в цій перевірці',
          'module-absent-now': 'у цій перевірці не виконувався',
          'module-not-scored-previously': 'у попередній перевірці був без оцінки',
          'module-not-scored-now': 'у цій перевірці без оцінки',
        },
        pagesHeading: 'Сторінки',
        pagesAdded: 'З’явилися',
        pagesRemoved: 'Зникли',
        pagesKept: 'В обох',
        pagesTotals: 'Зараз прочитано {current} сторінок, минулого разу — {previous}.',
        pagesIdentity: {
          'canonical-document':
            'Сторінки порівнюються за адресою, на якій, за словами вашого сайту, живе документ, тож дві адреси однієї сторінки рахуються один раз.',
          'crawl-address':
            'Сторінки порівнюються за адресою, під якою кожну прочитали. Ця перевірка не встановила тожсамість документів, тож сторінка, у якої змінилася лише форма посилання, може потрапити в обидва списки.',
        },
        pagesReason: {
          'page-evidence-missing':
            'Список адрес, які прочитала одна з цих перевірок, більше не зберігається — його тримають для двох останніх звітів тарифу, — тож знахідки нижче порівняно, а сторінки ні.',
          'page-evidence-unreadable':
            'Запис про те, що прочитала одна з цих перевірок, не вдалося розібрати, тож жодного списку сторінок ми не стверджуємо. Знахідки нижче порівняно за самими знахідками.',
          'page-evidence-empty':
            'Одна з цих перевірок не записала жодної перевірки рівня сторінки, тож списку сторінок для порівняння немає.',
          'page-identity-mismatch':
            'Лише одна з цих двох перевірок змогла з’ясувати, за якою адресою насправді живе кожен документ, тож два списки сторінок названі по-різному. Порівняння показало б ваші перенаправлення як сторінки, що з’явилися та зникли.',
          'scans-not-comparable': 'Сторінки не порівнюються — причина вище.',
        },
        showPages: 'Показати адреси',
        hidePages: 'Сховати адреси',
        sampleNote: 'Перші {shown} із {total}, за алфавітом.',
        issuesHeading: 'Знахідки',
        issuesNew: 'Нові',
        issuesResolved: 'Виправлені',
        issuesReopened: 'Повернулися',
        issuesStillOpen: 'Досі відкриті',
        issuesSettled: 'Закриті вами',
        issuesFirstChecked: 'Перевірено вперше',
        reopenedNote:
          'Знахідки, що повернулися, враховані серед тих, яких не було в попередньому звіті: кожну з них закрив попередній звіт цього тарифу, і вона з’явилася знову.',
        resolvedNote:
          'Знахідка вважається виправленою лише там, де ця перевірка подивилася на те саме знову і більше цього не знайшла. Усе, що перевірити не вдалося, залишається відкритим.',
        settledNote:
          'Закриті — це позначені вами як проігноровані чи хибні спрацювання або вже закриті пізнішою перевіркою; так чи інак, вони відділені від проблем, які ще чекають на вас.',
        firstCheckedNote:
          'Їх знайшли перевірки, які виконалися вперше саме в цьому скані, тож вони не враховані як нові: це не проблеми, які ви створили, а проблеми, яких досі ніхто не шукав. {rules}',
        firstCheckedRules: 'Нові перевірки: {list}.',
        coverageUnknownNote:
          'Які саме перевірки виконувалися в попередньому скані, більше не зафіксовано, тож знахідки перевірок, доданих відтоді, можуть тут виглядати як нові.',
        noLongerCheckedNote:
          'Деякі перевірки в цьому скані не виконувалися: {list}. Те, що вони знайшли минулого разу, відсутнє саме тому і не враховане як виправлене.',
        showFindings: 'Показати знахідки',
        hideFindings: 'Сховати знахідки',
        newList: 'Нове в цьому звіті',
        firstCheckedList: 'Перевірено вперше',
        resolvedList: 'Виправлено з попереднього звіту',
        bySeverityHeading: 'За критичністю',
        byModuleHeading: 'За розділом',
        columnSeverity: 'Критичність',
        columnModule: 'Розділ',
        columnFindings: 'Знахідки',
      },
    },
    issues: {
      windowTitle: 'Центр проблем',
      noScan: 'без перевірки',
      heading: 'Знахідки та докази',
      filterLabel: 'Фільтр',
      filterPlaceholder: 'правило, модуль, URL',
      severityLegendTerm: 'Критичність',
      severityLegendBody: 'показує, коли братися за проблему.',
      emptyFiltered: 'Жодна знахідка не відповідає фільтру',
      emptyFilteredBody:
        'Спробуйте інше правило, модуль або URL — або скиньте фільтри й перегляньте все.',
      clearFilters: 'Скинути фільтри',
      emptyAll: 'У цьому звіті немає знахідок',
      emptyAllBody: 'FluxRadar не виявив нічого вартого уваги на сторінках, які зміг прочитати.',
      columnSeverity: 'Критичність',
      columnRule: 'Правило',
      columnTarget: 'Сторінка',
      columnStatus: 'Статус',
      columnAction: 'Дія',
      details: 'Пояснення й доказ',
      hideDetails: 'Сховати пояснення',
      evidence: 'Доказ',
      noExcerpt: 'Фрагмент недоступний',
      recommendation: 'Рекомендація',
      impact: 'Сторінок торкається',
      // Both the noun and the participle after «з» follow the numeral: «з 1
      // сторінки, перевіреної на це», «з 2 сторінок, перевірених на це».
      impactValue: (affected: number, applicable: number) =>
        takesUkSingular(applicable)
          ? `${affected} з ${applicable} сторінки, перевіреної на це`
          : `${affected} з ${applicable} сторінок, перевірених на це`,
      impactTargets: 'Місць торкається',
      impactTargetsValue: (affected: number, applicable: number) =>
        takesUkSingular(applicable)
          ? `${affected} з ${applicable} місця, перевіреного на це`
          : `${affected} з ${applicable} місць, перевірених на це`,
      scoreEffect: 'Вплив на оцінку',
      scoreEffectValue: 'Знижує оцінку цього розділу на {delta}',
      scoreEffectNone: 'Не змінює оцінку',
      confidence: 'Наскільки ми впевнені в знахідці',
      ruleIdLabel: 'Код перевірки, для підтримки',
      ruleNameLabel: 'Як називається ця перевірка',
    },
    integrations: {
      windowTitle: 'FluxRadar — Інтеграції',
      loadingTitle: 'Інтеграції',
      heading: 'Підключені джерела даних',
      lead: 'Тут керують необовʼязковими підключеннями. Перевірки публічного сайту працюють і без них.',
      refresh: 'Оновити',
      connectedNotice:
        'Google підключено. Нижче виберіть, за якими ресурсами звітує кожен профіль.',
      errorNotice: 'Не вдалося підключити інтеграцію.',
      readyToConnect: 'Готово до підключення',
      connect: 'Підключити',
      connecting: 'Відкриваємо…',
      disconnect: 'Відключити',
      disconnecting: 'Відключаємо…',
      disconnectTitle: (label: string) => `Відключити ${label}?`,
      disconnectBody: (label: string) =>
        `Дані ${label} зникнуть зі звітів, доки ви не підключите їх знову. Повторне підключення безкоштовне й використовує ту саму авторизацію.`,
      keepConnection: 'Залишити підключення',
      serverConfigured: 'Налаштовано на сервері',
      serverLimited: 'Обмежений режим',
      serverMissing: 'Потрібне налаштування сервера',
      whyConnect: {
        google:
          'Це підключення показує поруч із результатами перевірки те, що вже фіксує ваш акаунт Google: за якими запитами вас знаходять і скільки відвідувань отримала кожна сторінка. FluxRadar лише читає ці дані — він нічого не змінює ні в Google, ні на ваших сторінках.',
        bing: 'Це підключення показує, як ті самі сторінки працюють у пошуку Bing: за якими запитами їх показували і скільки кліків вони отримали. Тут теж лише читання, тож у вашому акаунті Bing нічого не змінюється.',
      },
      // ── Вибір сайту Bing ──────────────────────────────────────────────────
      bing: {
        title: 'Сайт Bing',
        readOnly:
          'FluxRadar лише читає Bing Webmaster Tools і нічого не змінює у вашій властивості Bing. Bing — окрема пошукова система: його кліки, покази та середня позиція є власними вимірюваннями й показані поряд із даними Google, а не разом із ними.',
        notConnected:
          'Підключіть Bing Webmaster Tools вище, щоб вибрати, який сайт Bing використовує кожен профіль.',
        profileLabel: 'Профіль',
        siteLabel: 'Сайт Bing',
        notLinked: 'Не привʼязано',
        unverifiedSuffix: 'не підтверджено в Bing',
        loading: 'Завантаження сайтів Bing…',
        save: 'Зберегти вибір',
        saving: 'Збереження…',
        refresh: 'Оновити список',
        saved: 'Збережено. Наступне сканування цього профілю включить дані Bing.',
        cleared: 'Сайт Bing відʼєднано. Звіти не включатимуть дані Bing.',
        noBinding:
          'До цього профілю ще не привʼязано сайт Bing, тому у звітах дані Bing позначені як не налаштовані.',
        unverifiedWarning:
          'Коли {site} вибирали, Bing ще не підтвердив право власності. Для непідтвердженого сайту Bing майже не дає даних — завершіть підтвердження в Bing Webmaster Tools.',
        hostMismatch:
          'Цей профіль — {domain}, а {site} є іншим хостом. Так можна: піддомен або інший підтверджений ресурс цілком може бути правильним вибором, — але дані Bing у звітах описуватимуть саме {site}.',
        discoveryReconnect:
          'Доступ до Bing минув або його відкликано. Перепідключіть Bing вище та оновіть список.',
        discoveryMissingScope:
          'Підключення Bing не містить доступу на читання. Перепідключіть Bing вище й дозвольте його.',
        discoveryDenied:
          'Bing відмовився показати сайти цього акаунта, тому вибирати поки нічого. Оновіть список; якщо відмова повториться — перепідключіть Bing вище.',
        discoveryEmpty:
          'У цьому акаунті Bing немає сайтів у Bing Webmaster Tools. Спершу додайте сайт там.',
        discoveryFailed: 'Bing не відповів вчасно. Оновіть список, щоб спробувати ще раз.',
        saveFailed: 'Не вдалося зберегти вибір. Спробуйте ще раз за мить.',
        emptyTitle: 'Ще немає профілю для привʼязки',
        emptyBody:
          'Bing підключено, але дані Bing привʼязуються до профілю. Спершу створіть профіль, а потім виберіть тут його сайт Bing.',
        emptyAction: 'Додати профіль',
      },
      google: {
        title: 'Ресурси Google',
        readOnly:
          'FluxRadar лише читає ці ресурси — він ніколи не записує дані в Search Console чи Analytics. Це два різні джерела даних: Search Console показує, як сайт працює в пошуку, Analytics — який трафік він отримує.',
        notConnected:
          'Підключіть Google вище, щоб обрати, який ресурс Search Console і який ресурс Analytics використовує кожен профіль.',
        profileLabel: 'Профіль',
        searchConsoleLabel: 'Ресурс Search Console',
        analyticsLabel: 'Ресурс Analytics',
        notLinked: 'Не звʼязано',
        loading: 'Завантажуємо ресурси Google…',
        save: 'Зберегти вибір',
        saving: 'Збереження…',
        refresh: 'Оновити список',
        savedLinked: 'Збережено. Наступна перевірка цього профілю включатиме ці дані Google.',
        savedUnlinked: 'Ресурси Google відʼєднано. Звіти не міститимуть даних Google.',
        noBinding:
          'З цим профілем ще не звʼязано жодного ресурсу, тому у звітах дані Google будуть позначені як не налаштовані.',
        serviceSearchConsole: 'Search Console',
        serviceAnalytics: 'Google Analytics',
        discoveryReconnect:
          'Доступ до Google завершився або його відкликано. Перепідключіть Google вище й оновіть список.',
        discoveryMissingScope:
          'Підключення Google не дає доступу на читання до {service}. Перепідключіть Google вище й надайте цей доступ.',
        discoveryDenied:
          'Google відмовився показати ресурси {service} цього акаунта, тож обрати поки немає з чого. Оновіть список; якщо відмова повториться, перепідключіть Google вище.',
        discoveryEmptySearchConsole:
          'У цього акаунта Google немає підтвердженого ресурсу Search Console.',
        discoveryEmptyAnalytics: 'У цього акаунта Google немає ресурсу Google Analytics 4.',
        discoveryFailed: 'Google не відповів вчасно. Оновіть список, щоб спробувати ще раз.',
        loadFailed: 'Не вдалося завантажити ресурси Google. Оновіть список, щоб спробувати ще раз.',
        saveFailed: 'Не вдалося зберегти вибір. Спробуйте за мить ще раз.',
        emptyTitle: 'Ще немає профілю для звʼязку',
        emptyBody:
          'Google підключено, але дані Google звʼязуються з окремим профілем. Спершу створіть профіль — вручну або з одного з ресурсів Search Console, які доступні цьому акаунту Google.',
        emptyAction: 'Додати профіль',
        createHeading: 'Створити профіль із Search Console',
        createBody:
          'Кожен ресурс нижче стає профілем зі своєю адресою сайту й одразу звʼязується з цим ресурсом Search Console. Підключення лишається лише для читання.',
        create: 'Створити профіль',
        creating: 'Створення…',
        createdLinked: 'Профіль {name} створено та звʼязано з {property}.',
        createdUnlinked:
          'Профіль {name} створено, але звʼязати з ним ресурс Search Console не вдалося. Оберіть ресурс у списку нижче.',
        createInsecure:
          'Цей ресурс підтверджено через http://. FluxRadar перевіряє лише https-сайти, тому додайте профіль вручну з його https-адресою.',
        createUnsupported:
          'Із цього ресурсу не вдається отримати адресу сайту, яку FluxRadar може перевірити. Додайте профіль вручну.',
        createDuplicate:
          'Профіль для цієї адреси сайту вже існує. Оберіть його вище замість створення ще одного.',
        createFailed:
          'Не вдалося створити профіль із цього ресурсу. Спробуйте ще раз або додайте його вручну.',
        noProperties:
          'У цього акаунта Google немає ресурсів Search Console, доступних FluxRadar, тому створювати профіль поки що немає з чого.',
        analyticsOnlyNote:
          'Ресурс Analytics сам собою не створює профіль: у ньому немає адреси сайту для перевірки. Додайте профіль вручну, а потім звʼяжіть із ним ресурс Analytics тут.',
        domainsHeading: 'Домени Search Console',
        domainsBody:
          'Усі домени, доступні цьому акаунту Google, і профіль FluxRadar, якому кожен із них передає дані. Звʼяжіть домен із профілем за тією ж адресою або створіть для нього профіль.',
        domainLinked: 'Звʼязано · {profiles}',
        domainMatching: 'Профіль {profile} підходить до цього домену, але ще не звʼязаний',
        domainOccupied: 'Профіль {profile} має цю адресу, але вже читає інший домен',
        domainUnlinked: 'За цією адресою ще немає профілю',
        domainConfigure: 'Налаштувати',
        domainConfigureProfile: 'Налаштувати {profile}',
        domainLink: 'Звʼязати',
        domainLinking: 'Звʼязуємо…',
        domainLinkedMessage: 'Домен {property} звʼязано з профілем {name}.',
        domainsUnavailable:
          'Не вдалося завантажити, які домени вже звʼязано з профілями. Оновіть список, щоб спробувати ще раз.',
        createdListFailed:
          'Профіль {name} створено, але список профілів не вдалося оновити. Перезавантажте сторінку, щоб його побачити.',
      },
      policyTitle: 'Поточна політика',
      policyBody:
        'Підключення Google працює лише на читання. FluxRadar не запитує доступів до CMS і ніколи не змінює сайт клієнта. Перевірки публічного сайту працюють без цього підключення.',
    },
    checkout: {
      windowTitle: 'Оплата — підтвердження',
      panelTitle: 'FluxRadar / оплата',
      stillWaiting:
        'Оплату ще не підтверджено. Це може зайняти кілька хвилин; сторінка оновиться, щойно провайдер підтвердить платіж.',
      rejected:
        'Платіжний провайдер повідомив про проблему з цим checkout, тому перевірку не створено. Без підтвердження оплата не відкриває сканування.',
      rejectedExpired:
        'Термін цього checkout минув до підтвердження оплати. Кошти за нього не списано — просто розпочніть нову оплату.',
      rejectedProviderUnavailable:
        'Платіжний провайдер не зміг відкрити цей checkout, тому оплату не проведено. Спробуйте ще раз за хвилину.',
      rejectedPaymentNotVerified:
        'Платіж не вдалося зіставити з цим checkout, тому перевірку не створено. Якщо кошти списано, зверніться до підтримки та вкажіть номер checkout нижче.',
      noScanUntilConfirmed:
        'Перевірка стартує лише після підтвердження оплати на нашому сервері — закриття цього вікна її не скасовує.',
      openCheckoutLink: 'Відкрити сторінку оплати',
      checkoutPaused:
        'Ця оплата ще активна. Продовжіть checkout, щоб завершити її, або зачекайте тут, якщо вже оплатили.',
      redirectOpening: 'Переходимо до захищеного checkout Creem…',
      redirectReturned:
        'Дякуємо — якщо ви завершили оплату, FluxRadar очікує її підтвердження від Creem. Зазвичай це займає кілька секунд.',
      checkAgain: 'Перевірити статус оплати',
      close: 'Закрити',
      pollFailed: 'FluxRadar не зміг прочитати статус оплати. Спробуйте за мить.',
      notFound:
        'FluxRadar не має checkout з таким номером для вашого акаунта, тому підтверджувати тут нічого. Якщо ви оплатили, зверніться до підтримки та надішліть посилання, за яким повернулися.',
      testMode:
        'Оплату тут ще налаштовують, тому з вашої картки нічого не спишуть і грошей ніхто не візьме. Сама перевірка працює як завжди.',
      unavailable:
        'Платний checkout ще не налаштовано для цього середовища. Безкоштовна перевірка головної сторінки доступна зараз.',
      unavailableTemporary:
        'Платний checkout тимчасово недоступний. Безкоштовна перевірка головної сторінки доступна зараз.',
    },
  },
} as const;

/**
 * The report screen's Russian chrome, around the report's Ukrainian words.
 *
 * `checks.titles` and `checks.notApplicableReasons` are not chrome: one names
 * every rule, the other says why a named rule had nothing to look at, and both
 * are the vocabulary the API's finding sentences are written against. They are
 * taken from the Ukrainian branch by reference, so a reader never gets a rule
 * named twice in two languages. `report-language.ts` states the boundary.
 */
const RU_REPORT = {
  ...russianReportCopy,
  checks: {
    ...russianReportCopy.checks,
    titles: BILINGUAL.uk.report.checks.titles,
    notApplicableReasons: BILINGUAL.uk.report.checks.notApplicableReasons,
  },
} as const satisfies Record<keyof (typeof BILINGUAL)['uk']['report'], unknown>;

/**
 * The Russian interface.
 *
 * The Russian sections themselves live in `i18n.ru.ts` and, for the report
 * screen and the Issue Center, in `i18n.ru.report.ts` and `i18n.ru.issues.ts`;
 * only this merge stays here, where `BILINGUAL` is.
 */
const RU = {
  ...russianInterfaceCopy,
  report: RU_REPORT,
  issues: russianIssuesCopy,
} as const satisfies Record<keyof (typeof BILINGUAL)['en'], unknown>;

export const copy = { ...BILINGUAL, ru: RU } as const;

export type Copy = (typeof copy)[Language];
