export const englishReportCopy = {
  windowTitle: 'Report dashboard',
  loadingTitle: 'Report dashboard',
  emptyTitle: 'No report open',
  emptyBody: 'Pick one of your reports to read its score, its findings and what to fix first.',
  emptyAction: 'Go to reports',
  errorTitle: 'This report could not be opened',
  retry: 'Try again',
  // "Unified site signal" named nothing the product sells: the reader had no
  // way to tell it from a metric on the page below it. This is what the
  // screen is, in the words the rest of the product already uses — "audit"
  // from the coverage page and the plans, "report" from the reports list.
  // "Site", not "Website": a workspace surface never says Website (see
  // workspace-i18n.test.tsx), and "Site" is the label directly beneath
  // this heading.
  signalHeading: 'Site audit report',
  // The header says what an owner asks first: which site, which plan,
  // when. The ids support needs moved to the fold at the bottom.
  headerLabel: 'About this report',
  siteAddress: 'Site',
  plan: 'Plan',
  checkedOn: 'Checked on',
  technicalHeading: 'Report details',
  technicalLead: 'For support: quote these if you write to us about this report.',
  reportId: 'Report ID',
  rulesetVersion: 'Ruleset version',
  configurationVersion: 'Configuration version',
  egressLocation: 'Checked from',
  egressLocationUnrecorded: 'Not recorded',
  // The Free report's result panel, where a paid report has its score dial.
  // A dash in a dial read as a broken report; this says what was done.
  freeStatusLabel: 'Free check result',
  freeStatusChecked: (count: number) =>
    `${count} ${count === 1 ? 'thing' : 'things'} checked on your homepage`,
  freeStatusProblems: (count: number) =>
    count === 0
      ? 'No problems found'
      : `${count} ${count === 1 ? 'problem' : 'problems'} found`,
  freeStatusUnread: 'Your homepage could not be read',
  helpHeading: 'How to read this report',
  helpScoreTerm: 'Score',
  helpScoreBody:
    'A 0–100 rating for each area and for the site overall. Higher is better; a dash (—) means there was not enough public data to score it.',
  helpCoverageTerm: 'Checks done',
  helpCoverageBody:
    'How many of that area’s checks FluxRadar was able to complete. It is not a share of your site: how much of the site was read is its own figure, further down.',
  helpFindingsTerm: 'Findings',
  helpFindingsBody:
    'Specific issues we detected, each with the evidence behind it. Open the findings list below to review them and see recommended fixes.',
  noScore: 'No score',
  // A section that ran and reported real observations, but has nothing a
  // 0–100 number could honestly measure. AI SEO / GEO is the one: its
  // checks are informational, so a score there would be invented rather
  // than measured. The observations themselves are on the section's card.
  informationalLabel: 'No separate score',
  coverageUnavailable: 'coverage unavailable',
  siteCoverageTitle: 'How much of the site was read',
  siteCoverageCaption: 'Addresses read',
  siteCoverageRead: 'We read {read} of the {found} addresses we found on your site.',
  siteCoverageComplete:
    'That is every address the crawl found, so the sections below cover the whole site.',
  // A Free report (D-236): the free check reads the homepage alone, so
  // "the whole site" would contradict its homepage-only score and upsell.
  siteCoverageCompleteFree:
    'The free check reads only the homepage, so the sections below describe the homepage, not the rest of the site.',
  siteCoveragePartial:
    'The sections below describe only the pages we read, not the whole site.',
  siteCoverageLimitedByOwner:
    'Your scan settings limit this check to {limit} pages, so the rest of the site was not read. Raise the page limit before the next check to cover more of it.',
  siteCoverageLimitedByPlan:
    'This plan covers up to {limit} pages, and your site has more. A larger plan is needed to read the rest.',
  siteCoverageRobots:
    'A further {count} addresses are disallowed by your robots.txt. We respect that, so they are not counted as missing.',
  siteCoverageUnread:
    'No page of the site could be read, so nothing below describes your site. See the scan status for what the site answered.',
  siteCoverageNoAddresses: 'The crawl found no addresses to read.',
  geoObservationsLead:
    'These are each model’s answers to this scan’s exact prompts. Each card shows the question as it was put, the answer as it came back, and — where an evaluation ran — how that answer checked out against what this scan read from your site; a discovery answer’s citations are the sources the model searched. They show what happened in this run; they do not prove what a model has memorized or will answer later.',
  geoVisibilityHeading: 'Visibility by engine',
  geoVisibilityLead:
    'One card per AI engine that answered at least one question. Once a signal — how often it mentioned your brand, or how often it cited your domain — was measured in at least {min} answers, it counts toward a score out of 100: with both signals measured enough, {brandWeight}% brand plus {domainWeight}% domain; with only one measured enough, the score is built from that signal alone. Each share divides by the answers in which that signal could be measured at all — a question that already named your brand or your domain proves nothing, so it counts neither way. This score is informational only — a snapshot of this run, never part of your overall score.',
  geoVisibilityScoreLabel: 'Visibility score',
  geoVisibilityScoreBasisBrandOnly:
    'Based on brand mentions only; the domain was measurable in {domain} answer(s).',
  geoVisibilityScoreBasisDomainOnly:
    'Based on domain citations only; the brand was measurable in {brand} answer(s).',
  geoVisibilityNotEnoughAnswers:
    'No score for this scan: measured answers for the brand — {brand}, for the domain — {domain}. Needs at least {min} measured answers in one of them.',
  geoVisibilityNotMeasurable:
    'No score — nothing measurable here: this run’s questions already named what the answers would have been checked for.',
  geoVisibilityBrandShare:
    'Brand mentioned in {count} of {total} measurable answers ({percent}%)',
  geoVisibilityDomainShare:
    'Domain cited in {count} of {total} measurable answers ({percent}%)',
  geoVisibilityBrandNotMeasurable:
    'Brand mentions: not measurable in this run — every question named your brand, or your profile has no brand name beyond its domain.',
  geoVisibilityDomainNotMeasurable:
    'Domain citations: not measurable in this run — every question already spelled out your domain.',
  geoVisibilityBrandShareHeader: 'Brand mentioned',
  geoVisibilityDomainShareHeader: 'Domain cited',
  geoVisibilityNotMeasurableShort: 'Not measurable',
  geoVisibilityCitedInsteadHeading: 'Who got cited instead',
  geoVisibilityCitedInsteadNote:
    'Only your own hostname and its subdomains are left out of this list. Another domain you own — a CDN, a docs site, a landing page on a separate name — is still listed here, because from the answer alone it is another site.',
  geoVisibilityCitedInsteadNone:
    'No other site was cited in an answer that did not cite yours.',
  geoVisibilityCitedInsteadEntry: '{hostname} — {count} answer(s)',
  geoShareOfVoiceHeading: 'Share of voice',
  geoShareOfVoiceHeader: 'Share of voice',
  geoShareOfVoiceNone:
    'Add competitor names to your site profile to include them in your next scan — matched locally, on this account, and never sent to any AI provider. A competitor list applies to scans launched after it is saved, not to this report.',
  geoShareOfVoiceNoneLink: 'Add competitors',
  /** T7-fix F4: the print table's short cell for the same "not configured" state. */
  geoShareOfVoiceNoneShort: '—',
  geoShareOfVoicePrintCaption:
    '"—" means no competitors were configured when this scan launched; add them on the site profile for your next scan.',
  geoShareOfVoiceBrandRow: 'Your brand: {percent}% of mentions',
  geoShareOfVoiceBrandNotMeasured: 'Your brand: not measurable in this run',
  geoShareOfVoiceCompetitorRow: '{name}: {percent}%',
  geoShareOfVoiceCompetitorNotMeasured: '{name}: not measurable in this run',
  /**
   * T7-fix3 L2: reconciles this row's brandShare with the brand-mention
   * signal shown above it in the card, which counts a brand named only
   * inside a competitor's name (e.g. "Bolt" inside "Bolt Food") as a
   * mention. Share of voice does not, so the two numbers can diverge —
   * shown only when they actually do.
   */
  geoShareOfVoiceOwnNameOnlyNote:
    "Share of voice counts your brand only where it is named on its own, not inside a competitor's name ({count} answer(s) named it only as part of a competitor's name).",
  geoVisibilityUnavailable:
    'This summary is available for scans run after September 28, 2026; this scan predates it.',
  geoMentionContextLabel: 'Where your brand came up',
  geoAwarenessQuestion: 'Direct awareness question',
  geoClosedBookQuestion: 'Direct question, asked closed-book',
  geoDiscoveryQuestion: 'Domain discovery question',
  geoProviderOpenai: 'ChatGPT · OpenAI',
  geoProviderAnthropic: 'Claude · Anthropic',
  geoProviderGoogle: 'Gemini · Google',
  geoProviderPerplexity: 'Perplexity',
  geoProviderUnknown: 'Provider not recorded',
  geoEvaluationHeading: 'Checked against this site’s evidence',
  geoEvaluationSummary: 'Evaluated {count} of {total} answers against evidence from this scan.',
  geoEvaluationNotRun: 'This answer was not evaluated in this scan.',
  geoEvaluationUnavailable:
    'The evaluation could not run for this answer, so it stays unverified. The answer above is shown as the model gave it.',
  geoEvaluationInsufficient:
    'This scan read too little of your site — no profile detail and no readable page — to check this answer against anything.',
  geoEvaluationTruncated:
    'The evidence did not fit one evaluation request, so no verdict was produced rather than one based on part of it.',
  geoEvaluationNoClaims:
    'This answer carried no description of your business to check against your site’s evidence.',
  geoEvaluationNotMentioned:
    'This answer did not mention your business, so there was nothing about it to check. It is one answer to one question, and says nothing about what the model knows.',
  geoEvaluationNothingCheckable:
    'The answer made no statement about this business that could be checked against the evidence.',
  geoEvaluationScope:
    'This covers only the claims listed above, checked against what this scan read from your site. It is not a check of everything the answer said, and evidence that says nothing about a claim neither supports nor disproves it.',
  geoVerdictNoDescription: 'No description given',
  geoVerdictNotMentioned: 'Your business was not mentioned',
  geoVerdictMatches: 'Checked claims supported by your site’s evidence',
  geoVerdictPartial: 'Partly supported — some checked claims unverified',
  geoVerdictContradicts: 'Contradicted by your site’s evidence',
  geoVerdictUnverified: 'Not verifiable from your site’s evidence',
  geoClaimMatched: 'Supported',
  geoClaimContradicted: 'Contradicted',
  geoClaimUnverified: 'Unverified',
  geoClaimAnswerQuote: 'From the answer',
  geoClaimSource: 'Your site’s evidence',
  geoSourceProfile: 'Profile field you saved — your own claim, not verified by us',
  geoSourcePage: 'Text read from your public page',
  geoSourceStructuredData: 'Structured data declared on your page, not verified by us',
  geoSourceUnknown: 'Evidence recorded by this scan',
  geoSourceMissing: 'source not stored with this report',
  geoProvider: 'Provider/model',
  geoGroupBrandCount: 'Brand mentioned in {count} of {total} answers',
  geoGroupDomainCount: 'Official domain referenced in {count} of {total}',
  geoAnswerLabel: 'Model answer',
  geoMentionSignals: 'Mention signals',
  geoBrandMentioned: 'Brand mentioned',
  geoBrandNotMentioned: 'Brand not mentioned',
  geoDomainMentioned: 'Official domain referenced',
  geoDomainNotMentioned: 'Official domain not referenced',
  geoBrandNamedInQuestion: 'Brand awareness — not measured (named in the question)',
  geoDomainNamedInQuestion: 'Official domain — not measured (named in the question)',
  geoBrandIsHostname: 'Brand awareness — not measurable (this site’s brand name is its domain)',
  geoCitations: 'Provider citations',
  geoUnavailable: 'The model did not return a usable answer for this question.',
  issuesCta:
    'The Issue Center lists every finding with its evidence and a recommended fix, so you can decide what to work on first.',
  openIssues: 'Open Issue Center',
  exportComplete: 'Export is included with Complete scans.',
  // A plan with no tariff score weights. The scoring engine answers
  // `insufficient_data` with a weighted coverage of 0 for it — the same
  // verdict a paid scan gets when it could not read the site — so a Free
  // report used to say "Insufficient data · coverage 0%" next to an SEO
  // section that had completed every one of its checks. These say the honest
  // thing instead: the check ran, and this plan carries no score. Since D-236
  // they serve only Free reports stored before Free was scored.
  unscoredLabel: 'Not scored on this plan',
  unscoredChecks: '{completed}/{applicable} checks completed',
  unscoredChecksNone: 'homepage could not be read',
  unscoredLead: 'Each finding below carries the evidence behind it.',
  unscoredScoreBody:
    'A 0–100 rating is part of the Basic and Complete scans. The {plan} check reports findings only, so this report says what it checked and what it found rather than showing a number nothing measured.',
  // What the plan did and did not look at. A section a plan never runs sends
  // no module row, so its absence is invisible on the cards above — an owner
  // reading a Free report cannot tell "we found nothing wrong with your
  // security" from "we never looked". Folded shut by default: it answers a
  // question, it is not the report.
  scopeSummary: 'What the {plan} check covered',
  scopeLead:
    'Every audit section below either ran in this report or belongs to a plan this check is not on.',
  scopeIncludedTerm: 'Ran in this report',
  scopeLockedTerm: 'Only on paid plans',
  scopeLockedNone: 'This plan runs every audit section FluxRadar offers.',
  scopeLockedArchived: 'This plan is no longer offered. The report shows the sections it ran.',
  scopeUnlock: 'Included in {plan}',
  scopeChecks: '{completed} of {applicable} checks',
  // ── The score area ────────────────────────────────────────────────────
  //
  // The dial used to be written in literals: "Score", "coverage" and the
  // scoring-model identifier `score-v1` stayed English in a Ukrainian
  // report, and `score-v1` named a version nothing on the screen explains.
  // The number keeps its own line; the word under it is the word this
  // report already uses for it, in the reader's language.
  scoreValueLabel: 'Score {score}',
  insufficientData: 'Insufficient data',
  verdictNormal: 'Completed',
  verdictProvisional: 'Provisional',
  verdictUnavailable: 'Unavailable',
  // Not "we checked 98% of the site": this is module coverage — checks
  // completed over checks applicable — and reading it as a share of the
  // site is the exact mistake the "How much of the site was read" panel
  // below exists to stop. It says checks, because that is what it counts.
  coverageValue: '{percent}% of the checks were done',
  moduleCoverageLabel: '{module} coverage',
  // ── Why a section says what it says ───────────────────────────────────
  //
  // Every module row carries a machine reason (`status_reason`) that the
  // report never showed, so "Unavailable" and "Waiting" were the whole
  // explanation an owner got for a section that had a specific, actionable
  // cause. One sentence per reason, written for the person who has to act.
  reasonLabel: 'Why',
  moduleReason: {
    noApplicableTargets:
      'Nothing on the pages FluxRadar read matched the checks in this section, so there was nothing to measure.',
    targetsUnreachable:
      'None of the pages FluxRadar tried to read responded, so this section could not be measured at all.',
    targetsPartiallyUnreachable:
      'Some of the pages FluxRadar tried to read did not respond, so this section covers only the part of your site it could reach.',
    noDeterministicOracle:
      'FluxRadar has no public, evidence-based check for this area yet, so nothing was measured and no score is claimed. The section is listed so you can see it was not silently skipped.',
    platformFailure:
      'The audit itself failed while this section was running. Run the check again; if it fails a second time, contact support.',
    scanCancelled:
      'You cancelled this audit before the section finished, so it was stopped where it stood. Nothing is wrong with your site here — the sections that did finish are still reported in full.',
    performanceNotConfigured:
      'Performance is measured by an external service, and this FluxRadar deployment has none configured. Nothing was measured here and the rest of the report is unaffected.',
    performanceScoreUnavailable:
      'The performance service answered but returned no overall performance score, so this section reports what it did measure and leaves the score empty.',
    performanceSamplesIncomplete:
      'Some of the measurement runs did not finish, so this section covers the pages and devices that were measured rather than all of the ones it set out to measure. Everything shown was measured for real.',
    performanceProviderUnavailable:
      'The external performance service did not answer. Nothing was measured for this section — run the check again to try once more.',
    aiConsentMissing:
      'The AI visibility questions were not asked because this scan has no recorded AI-processing notice for the provider. New paid audits record it automatically after showing the disclosure before launch.',
    // The Free preview whose box the owner unticked at launch (D-236): a
    // choice, not a fault; the report can still add the answer later.
    aiFreeConsentNotGiven:
      'No AI question was asked: the AI answer was not included when this free check was started, so nothing was sent to any AI service.',
    aiFreePreviewAllowlisted:
      'No AI question was asked: this site is on the operator’s list for repeated free checks, and those never include the AI answer. Nothing was sent to any AI service.',
    aiFreePreviewAlreadyRequested:
      'No AI question was asked on this run: an earlier run of this check already reached the AI step, and the AI answer is never requested twice for one free check. Nothing was sent on this run.',
    aiFreePreviewDailyLimit:
      'No AI question was asked: the daily limit of free AI answers had been reached when this check ran, so nothing was sent to any AI service, and the AI answer will not be added to this check later. Your homepage check and its score are complete and unaffected.',
    aiFreePreviewProviderUnavailable:
      'The AI service did not answer this time, so this free check has no AI answer. Your homepage check and its score are complete and unaffected; nothing here needs action from you.',
    // The late Free answer failed after its AI step had begun: it is asked
    // at most once, so the paid "run the check again" advice would mislead.
    aiFreePreviewPlatformFailure:
      'The AI step of this free check had started when FluxRadar hit a problem on its side, so there is no AI answer. The AI answer is asked at most once per free check, so it is not asked again. Your homepage check and its score are complete and unaffected.',
    aiRedactionBlocked:
      'FluxRadar stopped the request itself: before anything goes to an AI service it strips out passwords, keys and other private values, and that step did not finish. Nothing was sent.',
    aiQuotaExceeded:
      'This plan’s allowance of AI questions was already used by this scan, so the remaining questions were not asked.',
    aiProviderUnavailable:
      'The AI provider is not configured for this deployment, or it did not answer, so no AI visibility questions were asked.',
    aiProviderContract:
      'The AI service sent back an answer FluxRadar could not accept — it did not come in the form FluxRadar stores, so it was thrown away rather than shown to you as a result.',
    aiEmptyQuestionLibrary:
      'No AI visibility questions were prepared for this scan, so there was nothing to ask.',
    uxAiConsentMissing:
      'The static UX checks ran, but the AI-assisted UX review was not run because this scan has no recorded AI-processing notice for the provider. New Complete audits record it automatically after the pre-launch disclosure.',
    uxAiRedactionBlocked:
      'The static UX checks ran, but the AI-assisted UX review was stopped because FluxRadar could not finish removing secrets from the request.',
    uxAiQuotaExceeded:
      'The static UX checks ran, but this plan’s AI allowance was already used by the other AI questions in this scan.',
    uxAiProviderUnavailable:
      'The static UX checks ran, but the AI-assisted UX provider is not configured or did not answer.',
    uxAiProviderContract:
      'The checks FluxRadar makes itself ran. The AI review answered, but not in the form FluxRadar accepts, so that answer was thrown away rather than shown to you as a result.',
    uxAiScanCancelled:
      'The static UX checks ran and are reported in full; the AI-assisted UX review was stopped when you cancelled the audit.',
    uxAiUnsupportedClaims:
      'The static UX checks ran and are reported in full. The AI-assisted UX review answered, but none of the points it made were supported by the evidence FluxRadar collected — for example claims about visual appearance, or visitor confusion inferred from how many elements a page has. Those points were discarded rather than shown as facts, so this section carries no AI findings.',
    aiPartial:
      '{unavailable} of {total} AI questions could not be asked, so this section covers only the ones that were. Each cause is named below.',
    aiCancelled:
      'You cancelled the audit while the AI questions were running: {answered} of {total} were answered, and those answers are reported here. The rest were never asked.',
    // The owner used to read the raw clause this replaces —
    // "AnswerEvaluationUnavailable: 1 of 12 (ProviderContract)".
    aiEvaluationUnavailable:
      'The AI assistants answered, but {unavailable} of {total} answers could not be checked against this audit’s own evidence, so those carry no verdict. Each cause is named below.',
    aiQueryGenerationUnavailable:
      'The neutral discovery questions for this scan could not be generated, so this section asked only its fixed brand questions. The cause is named below.',
    aiQueryGenerationInvalidResponse:
      'The questions that do not name your brand could not be written for this check: the AI service answered in a form FluxRadar does not accept, so the section asked only its standard questions about your name.',
    analyticsNotConnected:
      'Google is not connected for this workspace, so no Search Console or Analytics data could be read. Connect Google on the Integrations screen.',
    analyticsPropertyNotSelected:
      'Google is connected, but this profile is not linked to a Search Console property or a GA4 property yet. Link one on the Integrations screen.',
    analyticsNeedsReconnect:
      'Google access has expired or was revoked. Reconnect Google on the Integrations screen and run the check again.',
    analyticsAccessDenied:
      'The connected Google account cannot read the linked property. Grant it access in Google, or link a property this account can read.',
    analyticsNoData:
      'Google is connected and readable, but it reports no data for this site in the period this scan covers.',
    analyticsProviderUnavailable:
      'Google did not answer while this report was being built. The rest of the report is unaffected — run the check again to retry the Google data.',
    // Deliberately quotes the machine reason rather than inventing a
    // sentence for it: a reason this build has never seen is a fact about
    // the scan, and paraphrasing it would be guessing.
    unknown: 'The audit recorded this reason: {reason}',
  },
  // ── Whose problem it is, and whether you must do anything ─────────────
  //
  // The reason above says what happened; it does not say whose it is. A
  // "Checked with limits" chip beside a score of 100, explained by an AI
  // service answering in the wrong form, left the owner unable to tell
  // whether their site was broken or whether they were meant to act. One
  // sentence per answer, chosen per reason code (`module-status.ts`).
  moduleResponsibility: {
    ours: 'This one is on our side, not your site — there is nothing for you to do about it.',
    oursRetry:
      'This one is on our side, or at a service we use — not your site. Nothing for you to fix: running the check again is what can change it.',
    // Deliberately claims no side. A measurement can be missing because the
    // service we use dropped it or because the page it tried to read did
    // not answer, and saying "nothing for you to do" would be a promise we
    // cannot keep for a page that is in fact unreachable.
    eitherSide:
      'We cannot say whose this is: a measurement goes missing either at the service we use or because the page it tried to read did not answer it. Running the check again is what tells the two apart.',
    byPlan:
      'This is the limit of the plan this check ran on, working as sold — not a fault on your site or ours.',
    yours:
      'This one is yours to act on: do what the line above says, then run the check again.',
    yourChoice:
      'This happened because you stopped the check, not because anything is wrong with your site.',
    theSite:
      'This is about what your site gave us when we read it, which is what this report is for.',
    nothingToMeasure:
      'Nothing is wrong here, on your side or ours: there was simply nothing for this part to measure.',
    notYet:
      'Nothing is wrong with your site: we do not measure this area yet, and we claim no score for it.',
  },
  // Section metadata that was English prose rather than a standard's name.
  metaAiReadiness: 'How ready these pages are for AI assistants',
  metaAiStructured: '{structured} of {checked} pages carry extra details a machine can read',
  metaPrivacy: 'Public technical consent signals',
  metaAnalytics: 'Google Search Console · Analytics 4 · read-only',
  metaSideScore: 'Separate score, not part of the overall score',
  // Was "JSON-LD · Open Graph · Twitter Cards": three file formats, under a
  // section heading, to an owner who had never heard of any of them. The
  // formats themselves belong to whoever does the work, and the finding
  // that names one carries them in its technical details.
  metaSeo: 'Hidden page details for search results and for link previews',
  metaUx: 'Read from the page itself, plus a review written by AI',
  // ── The Google panel ──────────────────────────────────────────────────
  google: {
    panelTitle: 'Google data',
    sourceNote: 'Source: Google Search Console and Google Analytics 4 · read-only · period',
    lastFetched: 'last fetched',
    searchConsoleHeading: 'Search Console',
    analyticsHeading: 'Analytics 4',
    metricsLabel: 'Google metrics',
    clicks: 'Clicks',
    impressions: 'Impressions',
    ctr: 'CTR',
    averagePosition: 'Average position',
    position: 'Position',
    topQueries: 'Top queries',
    topPages: 'Top pages',
    query: 'Query',
    page: 'Page',
    users: 'Users',
    sessions: 'Sessions',
    pageViews: 'Page views',
    events: 'Events',
    keyEvents: 'Key events',
    property: 'Property {id}',
    stateConnected: 'Data received',
    stateNotConnected: 'Google not connected',
    stateNoPropertySelected: 'No property linked',
    stateNeedsReconnect: 'Reconnect required',
    stateNoAccess: 'No access to this property',
    stateNoData: 'No data for this period',
    stateRequestFailed: 'Google data unavailable',
    // The API sends an English sentence with every state. Reading it back
    // to a Ukrainian owner was the one place the Google panel fell out of
    // their language, so the sentence is written here, per state, and the
    // wire detail is used only for a state this build does not know.
    detailConnected: 'Google returned data for this period.',
    detailNotConnected: 'Google is not connected for this workspace.',
    detailNoPropertySelected: 'No Google property is linked to this profile yet.',
    detailNeedsReconnect:
      'Google access has expired or was revoked. Reconnect Google to continue.',
    detailNoAccess: 'This Google account cannot read the selected property.',
    detailNoData: 'Google has no data for this site in the selected period.',
    detailRequestFailed:
      'Google did not respond in time. The rest of the report is unaffected.',
  },
  // ── The Bing panel ────────────────────────────────────────────────────
  //
  // Its own panel, not a second column of the Google one: a separate grant
  // over a separate index. Every sentence is written here rather than taken
  // from the API, which sends English.
  bing: {
    panelTitle: 'Bing data',
    sourceNote: 'Source: Bing Webmaster Tools · read-only · period',
    lastFetched: 'last fetched',
    metricsLabel: 'Bing metrics',
    clicks: 'Clicks',
    impressions: 'Impressions',
    ctr: 'CTR',
    daysReported: 'Days reported',
    previousPeriod: 'Previous period: {clicks} clicks · {impressions} impressions',
    topQueries: 'Top Bing queries',
    query: 'Query',
    bingPosition: 'Bing average position',
    positionNote:
      'Bing states its own average position over its own index. It is not comparable with the position Search Console reports, so the two are never differenced.',
    trafficUnavailable:
      'Bing did not return daily clicks and impressions for this period, so no totals are shown. They are left blank rather than shown as zero.',
    queriesUnavailable:
      'Bing did not return the query list for this period. The totals above are unaffected.',
    findingsHeading: 'What the Bing data shows',
    findingsNote:
      'Notes, not scored findings: Bing coverage is informational in this release and takes no part in any score.',
    severityAttention: 'Worth checking',
    severityInfo: 'Note',
    stateConnected: 'Data received',
    stateNotConnected: 'Bing not connected',
    stateNoSiteSelected: 'No Bing site linked',
    stateNeedsReconnect: 'Reconnect required',
    stateNoAccess: 'No access to this site',
    stateNoData: 'No data for this period',
    stateNotVerified: 'Site not verified in Bing',
    stateRequestFailed: 'Bing data unavailable',
    detailConnected: 'Bing returned data for this period.',
    detailNotConnected: 'Bing Webmaster Tools is not connected for this workspace.',
    detailNoSiteSelected:
      'No Bing site is linked to this profile yet. Choose one in Integrations to include Bing data.',
    detailNeedsReconnect:
      'Bing access has expired or was revoked. Reconnect Bing Webmaster Tools to continue.',
    detailNoAccess: 'This Bing account cannot read the selected site.',
    detailNoData: 'Bing has no data for this site in the selected period.',
    detailNotVerified: 'Bing has not verified ownership of this site yet.',
    detailRequestFailed:
      'Bing did not answer, or answered with data FluxRadar could not read. The rest of the report is unaffected.',
  },
  // ── What a section checked ────────────────────────────────────────────
  //
  // Opened from a section's card. The card says how the section ended; this
  // says what was looked at to get there, from what the audit recorded.
  checks: {
    show: 'Show checks',
    hide: 'Hide checks',
    heading: '{module} · checks performed',
    ruleLead:
      'Every automated check this section ran on the pages FluxRadar read, and what each one found. The Issue Center has the evidence behind each finding.',
    apiLead:
      'The API endpoints this scan was configured to check, read with GET or HEAD and no credentials.',
    apiAnswered: 'Answered {status} · expected {expected} · {timing} ms',
    apiNoResponse: 'No response was recorded ({reason}).',
    renderUsed:
      'Pages were read in a browser after their own scripts ran ({engine}) · rendered: {rendered} · not rendered: {unrendered}.',
    renderUnavailable:
      'JavaScript rendering was requested but unavailable ({reason}), so these checks read the HTML the server sent. Markup that only appears after the page’s scripts run was not evaluated.',
    renderReasonUnknown: 'no reason recorded',
    renderIncomplete:
      'On {incomplete} of them the page asked for resources this scan could not load ({reasons}), so what those scripts would have added was not evaluated.',
    resultPassed: 'Passed',
    resultIssues: 'Issues found',
    resultNoted: 'Noted',
    /** A target of this section that produced no answer — it lowered the coverage. */
    resultNotChecked: 'Not checked',
    resultNotApplicable: 'Not applicable',
    resultPartial: 'Partial',
    resultMissing: 'Missing',
    detailPassedPages: 'No issues · pages checked: {applicable}',
    detailIssuesPages: 'Pages with issues: {affected} of {applicable}',
    detailNotedPages: 'Pages with this observation: {affected} of {applicable}',
    detailPassed: 'No issues found',
    detailIssues: 'An issue was found',
    detailNoted: 'An observation was recorded',
    detailNotApplicable: 'Nothing on the pages read matched this check',
    // Checks whose "not applicable" has a reason of its own, because
    // "nothing on the pages read" would name the wrong one: the three
    // internal-linking checks each need the whole link graph of the crawl,
    // the three duplicate checks need a second page to compare against, and
    // the Analytics ones read Google data rather than pages.
    notApplicableReasons: {
      'SEO-TECH-015': 'No readable robots.txt was available',
      'SEO-TECH-015:no-robots': 'No readable robots.txt was available',
      'SEC-PASSIVE-001': 'No TLS certificate snapshot was available',
      'SEC-PASSIVE-001:no-tls': 'No TLS certificate snapshot was available',
      'SEC-PASSIVE-007': 'No mail DNS snapshot was available',
      'SEC-PASSIVE-007:no-mail-dns': 'No mail DNS snapshot was available',
      'SEO-ONPAGE-007': 'No successful HTML page was read',
      'SEO-TECH-016': 'No successful HTML page was read',
      'A11Y-012': 'No successful HTML page was read',
      'CONTENT-011': 'No successful HTML page was read',
      // Keyed by rule id, and by `ruleId:reason` where the rule named why it
      // had nothing to judge. The bare rule id stays as what a report
      // recorded before rules said so, and names every possibility rather
      // than picking one.
      'SEO-TECH-009':
        'No sitemap was read, the sitemap listed no page this check could judge, or the crawl did not finish reading the pages it set out to read',
      'SEO-TECH-009:link-graph-gap':
        'The crawl did not finish reading the pages it set out to read — a page it never opened could hold the missing link',
      'SEO-TECH-009:no-sitemap':
        'No XML sitemap was read, so there was no list of the pages the site itself calls its own',
      'SEO-TECH-009:no-candidates':
        'The sitemap listed no page this check could judge: only the entry page, pages that did not load, or addresses that redirect elsewhere',
      'SEO-TECH-010':
        'No page was read, or the crawl did not finish reading the pages it set out to read, so the number of link hops to a page cannot be counted',
      'SEO-TECH-010:link-graph-gap':
        'The crawl did not finish reading the pages it set out to read, so the number of link hops to a page cannot be counted',
      'SEO-TECH-011':
        'No page was left to judge, or the crawl did not finish reading the pages it set out to read, so the inbound links of a page cannot be counted',
      'SEO-TECH-011:link-graph-gap':
        'The crawl did not finish reading the pages it set out to read, so the inbound links of a page cannot be counted',
      'SEO-TECH-011:no-candidates':
        'The crawl read no page besides the entry page, so there were no inbound links to count',
      // The three duplicate checks compare one page against the others the
      // crawl read. With a single page there is nothing to compare it with,
      // and "no duplicates found" would pass off missing data as a result.
      'SEO-ONPAGE-004':
        'The crawl read fewer than two pages, so there was no second title to compare this one with',
      'SEO-ONPAGE-004:no-candidates':
        'The crawl read only one page, so there was no second title to compare it with',
      'SEO-ONPAGE-006':
        'The crawl read fewer than two pages, so there was no second description to compare this one with',
      'SEO-ONPAGE-006:no-candidates':
        'The crawl read only one page, so there was no second description to compare it with',
      'CONTENT-001':
        'The crawl read fewer than two pages, so there was no second page to compare this text with',
      'CONTENT-001:no-candidates':
        'The crawl read only one page, so there was no second page to compare its text with',
      // Readability needs a declared language its text actually matches,
      // and enough prose to measure — seven distinct reasons a page can
      // fall outside it, from the crawl's most common one among its pages.
      // These sentences lead with "the most common reason", never "most
      // crawled pages" (L10, T9 third review): aggregateNotApplicableReason
      // (content-005.ts) picks a plurality among pages that can each fail
      // for a different one of the seven, and with four or more candidate
      // pages the winner need not be a majority — "most pages did X" can
      // be false of a plurality winner in a way "the most common reason
      // was X" cannot.
      'CONTENT-005':
        'No crawled page had a declared language, a matching script, and enough prose for this check to measure',
      'CONTENT-005:no-candidates':
        'No crawled page had enough visible text to measure — the same 200-character minimum the empty-page check uses',
      'CONTENT-005:no-declared-language':
        'The most common reason across crawled pages with enough text: no declared language in their <html lang> attribute',
      'CONTENT-005:unsupported-language':
        'The most common reason across crawled pages with enough text: a declared language other than English or Ukrainian in their <html lang> attribute',
      'CONTENT-005:script-mismatch':
        'The most common reason across crawled pages with enough text: English or Ukrainian declared, but visible text written mostly in the other supported language’s script — the declared language and the text disagree',
      'CONTENT-005:unsupported-script':
        'The most common reason across crawled pages with enough text: English or Ukrainian declared, but visible text written mostly in neither script — the declared language does not match what the page shows',
      'CONTENT-005:mixed-script':
        'The most common reason across crawled pages with enough text: English or Ukrainian declared, and that script the largest, but not by enough to trust the label — the mix of scripts was too even',
      'CONTENT-005:too-little-prose':
        'The most common reason across crawled pages with enough text: not enough sentences and words of running prose to measure, even though their visible text passed the length check',
      'ANALYTICS-SC-001': 'Too little search traffic in the previous 28 days to call a trend',
      'ANALYTICS-SC-002': 'No page had enough first-page impressions to judge its clicks',
      'ANALYTICS-SC-004':
        'No indexable crawled page inside the property, or its page list was too long to compare',
      'ANALYTICS-SC-005': 'Too few search impressions to judge',
      'ANALYTICS-GA-001':
        'No sessions in the period, or GA4 does not report key events for this property',
      'ANALYTICS-GA-002':
        'No crawled page has the tag in its HTML; it may load from a script, which a static read cannot see',
      'ANALYTICS-LINK-001': 'No page had search impressions in the period',
    },
    titles: {
      'SEO-TECH-015': 'Search engines blocked by robots.txt',
      'SEO-TECH-016': 'Broken stylesheet, script or font',
      'SEO-ONPAGE-007': 'Page is not configured for mobile screens',
      'SEC-PASSIVE-001': 'TLS certificate is invalid or expires soon',
      'SEC-PASSIVE-007': 'SPF or DMARC protection is missing or unsafe',
      'A11Y-012': 'Page prevents visitors from zooming in',
      'CONTENT-011': 'Placeholder text is still published',
      // The Free checks (FREE_CHECK_RULE_IDS), which a Free report names on its SEO card.
      'SEO-ONPAGE-001': 'Page title',
      'SEO-ONPAGE-002': 'Page description for search (meta description)',
      'SEO-ONPAGE-003': 'Heading structure (H1–H6)',
      'SEO-TECH-008': 'Whether search engines may list the page (noindex)',
      'SEO-SOCIAL-001': 'Link preview for social networks (Open Graph)',
      'SEO-SOCIAL-002': 'Social icon does not lead to your profile',
      'SEO-ONPAGE-005': 'Image alt text',
      'A11Y-001': 'Text contrast',
      'A11Y-002': 'Image alt text',
      'A11Y-003': 'Page language and heading structure',
      'A11Y-004': 'Form field labels',
      'A11Y-005': 'Keyboard access',
      'A11Y-006': 'Visible focus',
      'A11Y-007': 'ARIA integrity',
      'A11Y-008': 'Names of links and buttons',
      'A11Y-009': 'Form error messages',
      'A11Y-010': 'Landmarks, frame titles and captions',
      'A11Y-011': 'Audit transparency',
      'UX-CONV-STATIC-001': 'Main heading on the entry page',
      'UX-CONV-STATIC-002': 'A link or button to act on from the entry page',
      'UX-CONV-STATIC-003': 'Submit button in forms',
      'UX-CONV-AI-001': 'Clear value proposition · AI review',
      'UX-CONV-AI-002': 'Clear primary action · AI review',
      'UX-CONV-AI-003': 'Conversion friction and trust · AI review',
      'ANALYTICS-SC-001': 'Organic search trend',
      'ANALYTICS-SC-002': 'First-page results nobody clicks',
      'ANALYTICS-SC-003': 'Queries close to the top results',
      'ANALYTICS-SC-004': 'Crawled pages Google never showed',
      'ANALYTICS-SC-005': 'Search impressions that bring no clicks',
      'ANALYTICS-GA-001': 'Key events recorded in GA4',
      'ANALYTICS-GA-002': 'Google tag on every page',
      'ANALYTICS-LINK-001': 'Findings on the pages with the most search impressions',
    },
    geoSearchHeading: 'AI search and answers',
    geoTrainingHeading: 'Model training',
    geoTrainingNote:
      'Blocking training does not affect appearance in AI search. Robots policies do not prove actual access; some user-requested fetchers may ignore robots.txt.',
    geoCrawlersHeading: 'AI crawler access · robots.txt',
    geoCrawlersLead:
      'What robots.txt lets each AI crawler read. This is the site’s own policy, not proof that a provider has indexed or cited it.',
    geoRobotsUnavailable:
      'robots.txt was not found or could not be read, so FluxRadar cannot say which AI crawlers the site allows.',
    crawlerAllowed: 'Allowed',
    crawlerBlocked: 'Blocked',
    crawlerUnknown: 'Unknown',
    geoPagesHeading: 'Page readiness for AI answers',
    geoPagesNone: 'No page could be read, so page readiness was not checked.',
    geoPagesContent: 'Readable text content with headings',
    geoPagesStructured: 'Complete structured data (JSON-LD)',
    geoPagesSocial: 'Social preview metadata',
    geoPagesCount: 'Pages: {count} of {checked}',
    geoQuestionsHeading: 'Questions asked of the AI provider',
    geoQuestionsGenerated:
      '{count} search questions were written from your saved profile context and asked alongside the direct questions about your brand.',
    geoQuestionsNoContext:
      'No profile context was saved, so only the direct questions about your brand were asked. Add the business topic, region and audience to the profile to include search questions next time.',
    geoQuestionsGenerationFailed:
      'The search questions could not be written for this scan, so only the direct questions about your brand were asked.',
    geoQuestionsNone:
      'No questions were asked of the AI provider in this scan. The card explains why.',
    perfLead:
      'Measurements from Google’s performance services. Each Core Web Vital is rated against Google’s published thresholds; page weight has no such threshold and is shown as measured.',
    perfLabHeading: 'Lab test · PageSpeed Insights',
    perfStrategyDesktop: 'desktop',
    perfStrategyMobile: 'mobile',
    perfFieldHeading: 'Real visitors · Chrome UX Report, 75th percentile',
    perfLcp: 'Largest Contentful Paint (LCP)',
    perfInp: 'Interaction to Next Paint (INP)',
    perfCls: 'Cumulative Layout Shift (CLS)',
    perfTtfb: 'Server response time (TTFB)',
    // Total Blocking Time is the lab proxy for responsiveness. It is not INP
    // and is never presented as one: Lighthouse cannot measure INP at all.
    perfTbt: 'Total Blocking Time (TBT, lab proxy)',
    perfWeight: 'Total page weight',
    // Only a report written before the bounded audit carries this one, and
    // it measured the HTML document alone — not the page.
    perfHtmlWeight: 'HTML document size',
    perfRequests: 'Requests per page load',
    // ── The bounded audit ─────────────────────────────────────────────
    //
    // The lead is chosen from what the audit actually did, not from what the
    // full audit does: a deployment without a PageSpeed API key measures one
    // page, on one device, once, and the section must not open by describing
    // medians of repeated runs on two devices above a row that reads
    // "1 of 1 runs usable".
    perfAuditLeadRepeated:
      'Each page below was measured {devices}, more than once. The figure shown is the median of those runs; where the runs disagreed widely, the row says so.',
    perfAuditLeadSingle:
      'Each page below was measured {devices}, once. Each figure is that single run — there is no median and no spread to state.',
    perfAuditDevicesBoth: 'on both emulated devices',
    perfAuditDevicesOne: 'on one emulated device ({device})',
    perfAuditDevicesUnstated: 'on the devices this audit recorded',
    // Shown instead of perfAuditLeadSingle/Repeated when every selected page
    // failed to produce a usable PageSpeed run: a deployment-wide outage, not
    // a page-by-page gap. The devices/median language above would otherwise
    // describe measurements that were never taken.
    perfAuditOutageLead:
      'PageSpeed Insights did not return a usable measurement for any of the {count} selected pages in this scan; field data from CrUX is shown where available.',
    perfProvider: 'Lab measurements by Lighthouse {version} via PageSpeed Insights',
    perfProviderUnknown: 'Lab measurements by PageSpeed Insights (version not reported)',
    perfBudget: '{used} of {cap} provider requests used',
    perfBudgetCapped:
      'the request budget was reached, so some runs were not taken; the pages below are what was measured',
    perfPrimaryPage: 'headline page',
    perfRuns: '{usable} of {requested} runs usable',
    perfDeviceUnmeasured:
      'None of the {requested} runs produced a measurement for this device, so nothing is shown for it.',
    // ── Page templates (T5) ─────────────────────────────────────────────
    //
    // The audit samples one representative page per template rather than a
    // fixed three URLs, so the lead states how many templates the crawl
    // found and how many of them this audit actually measured.
    // Both strings are phrased label-first, count-last — like perfRuns above
    // — so neither has to grammatically agree with a count that is most
    // often exactly 1 (the "/" template always represents one page).
    perfTemplatesSummary:
      'Page templates found on this site: {templatesFound} · measured below: {templatesAudited}',
    perfTemplateRepresents: 'crawled pages like it: {count}',
    perfRegressionsHeading: 'Compared with the previous scan',
    perfNoRegressions: 'Nothing measured here got materially worse since the previous scan.',
    // Shown instead of perfNoRegressions when a template was skipped from the
    // comparison (a changed representative, a dropped seat, or an unmeasured
    // page this scan): "nothing got worse" would otherwise read as a claim
    // about pages that were never actually compared this scan.
    perfNoRegressionsQualified:
      'Nothing that could be compared got materially worse since the previous scan.',
    perfNotCompared:
      'Not compared with the previous scan: {reason}. A figure from a different measurement setup would look like a change in your site.',
    perfTemplateNotComparableLabel: 'Not compared',
    perfTemplateNotComparable:
      'Not compared: the representative page for this template changed since the previous scan (was {previous}, now {current}).',
    perfTemplateDroppedLabel: 'Not measured this scan',
    perfTemplateDropped:
      'Not measured this scan: this page template was audited in the previous scan (as {previous}), but did not get one of this scan’s seats.',
    perfUnmeasuredLabel: 'Not measured this scan',
    perfUnmeasuredReasonNoUsableSamples:
      'Not measured this scan: none of the PageSpeed runs for this page produced a usable result.',
    perfUnmeasuredReasonUnknown: 'Not measured this scan: no usable measurement was produced.',
    // The reason itself, from the code the audit stored. The English sentence
    // stored beside it is the fallback for a report written before the code
    // existed, and for a code this build does not know.
    perfIncomparableAuditVersion:
      'the previous scan was measured by {previous}, this one by {current}',
    perfIncomparableVersionUnrecorded:
      'one of the two scans did not record a single Lighthouse version',
    perfIncomparableMajorChanged:
      'Lighthouse {previous} measured the previous scan and Lighthouse {current} this one',
    perfRegressed: 'Worse',
    perfUnstable: 'unstable: the runs differed by {spread} of the median',
    perfBudgetNote: 'FluxRadar budget, not a published standard',
    perfFieldNotConfigured:
      'Real-visitor data was not requested for this scan, so Interaction to Next Paint could not be measured.',
    perfFieldNoData:
      'The Chrome UX Report has no record for this site, which means too few Chrome visitors to report on.',
    perfFieldFailed:
      'The Chrome UX Report did not answer. The lab measurements above are unaffected.',
    perfInpUnavailable:
      'Interaction to Next Paint needs real visitors and was not measured. A lab run never produces it, so no figure above stands in for it.',
    perfGood: 'Good',
    perfNeedsImprovement: 'Needs improvement',
    perfPoor: 'Poor',
    perfMeasured: 'Measured',
    perfNoData: 'No data',
    perfThresholds: '{value} · good ≤ {good}, poor > {poor}',
    perfNoDataDetail: 'The service did not report this measurement for the site.',
    unitMs: '{value} ms',
    unitSeconds: '{value} s',
    unitKb: '{value} KB',
    unitMb: '{value} MB',
    uxSignalsHeading: 'What the page HTML shows',
    uxSignalsLead:
      'Signals read from the static HTML of the pages analysed. They are not verdicts: a page without a form is not a problem by itself.',
    uxSignalHeadings: 'Pages with headings',
    uxSignalActions: 'Pages with links or buttons',
    uxSignalForms: 'Pages with forms',
    uxSignalContact: 'Pages with a contact or booking path',
    uxSignalCount: '{count} / {checked}',
    uxAiHeading: 'AI review of the pages',
    uxAiRan:
      '{provider} · {model} reviewed the pages against the saved profile context. Findings: {findings}. They are in the Issue Center.',
    uxAiNotRan:
      'The AI review did not run in this scan, so only the static checks were made. The card explains why.',
    uxAiDropped:
      'Discarded: {dropped}. Points the review made that the evidence FluxRadar collected does not support — for example claims about visual appearance, or visitor confusion inferred from how many elements a page has — are not shown.',
    analyticsLead:
      'Checks run on the connected Search Console and Google Analytics 4 data, next to the pages FluxRadar read. They make up this section’s own score, which is not part of the overall score. The Issue Center has the evidence behind each finding.',
    analyticsNotRan:
      'Checks that need a Google service this scan got no data from did not run. The card explains why.',
    analyticsTrendHeading: 'Organic search · last 28 days against the 28 before',
    analyticsTrendClicks: 'Clicks: {previous} → {current} ({change})',
    analyticsTrendImpressions: 'Impressions: {previous} → {current} ({change})',
    analyticsTrendNone:
      'Too little search traffic in the previous 28 days to call a trend in either direction.',
    analyticsNearHeading: 'Queries close to the top results',
    analyticsNearLead:
      'Searches where Google shows the site at positions 8 to 20 — the bottom of the first results page or the second. A clearer title, a section that answers the query or a few internal links are often enough to climb.',
    analyticsNearNone: 'No query with enough impressions sits at positions 8 to 20.',
    analyticsTopPagesHeading: 'Pages with the most search impressions',
    analyticsTopPagesLead:
      'The findings the rest of this report raised on each of them, with the checks that found them — search the Issue Center by a check’s id to open them. Fixing these first reaches the most visitors.',
    analyticsFindingsColumn: 'Findings',
    analyticsSeverityColumn: 'Most severe',
  },
  // ── Compared with the previous scan ───────────────────────────────────
  //
  // The report could say what one scan found; it could not say what changed
  // since the last one, and a customer who has just spent a week on fixes is
  // asking exactly that. Every sentence here is written so that "nothing is
  // shown" is never mistaken for "nothing changed": a comparison the product
  // cannot stand behind names the reason instead of printing a number.
  comparison: {
    heading: 'Compared with the previous scan',
    since: 'Against the {plan} report of {date}.',
    openPrevious: 'Open the previous report',
    unavailable:
      'The comparison with your previous scan could not be loaded. Everything above is this scan’s own result.',
    firstReport:
      'This is the first {plan} report for this site. Run the next one after your fixes, and this panel will show exactly what changed.',
    notComparableHeading: 'Not compared, and why',
    reason: {
      'no-previous-scan':
        'There is no earlier finished scan of this plan for this site, so there is nothing to compare with yet.',
      'previous-plan-differs':
        'This site has earlier reports, but none on this plan. Two plans check different sections, so a finding missing from the other plan’s report is not a fix — comparing them would call work "done" that was never checked.',
      // Not "we chose a different baseline": the previous scan is still the
      // one this report's Resolved statuses were written against. What the
      // reversed payment takes away is the right to read it — and every
      // number a comparison would show is read out of it.
      'previous-not-readable':
        'The previous report of this plan is no longer available — the payment behind it was reversed — so there is nothing in it left to compare this scan with.',
      'previous-not-usable':
        'The previous scan of this plan produced no usable result, so there is nothing in it to compare against.',
      'scope-changed':
        'The two scans were not asked for the same pages, so a difference between them is a difference in the question, not in your site.',
      'current-crawl-truncated':
        'This scan stopped at its page limit, so the pages it never reached would show up as pages you removed. Raise the limit — or keep it the same as last time — and the next report can compare.',
      'previous-crawl-truncated':
        'The previous scan stopped at its page limit, so part of your site was never read in it. What is missing there was not fixed; it was never checked.',
      'current-stopped-early':
        'This scan did not finish every section — it was cancelled or a section failed — so it is a partial reading of the site rather than a picture to compare.',
      'previous-stopped-early':
        'The previous scan did not finish every section, so it is a partial reading of the site and a difference against it would not mean what it looks like.',
      'crawl-not-recorded':
        'One of these two scans did not record what its crawl read, so there is no way to tell whether it covered the whole site. A comparison would be a guess.',
    },
    scopeChangedHeading: 'What changed in the settings',
    scopeField: {
      entryUrl: 'Starting address',
      maxPages: 'Page limit',
      maxDepth: 'Click depth',
      includeSubdomains: 'Subdomains',
      urlPatterns: 'Include patterns',
      excludePatterns: 'Exclude patterns',
      seedUrls: 'Extra starting pages',
      queryPolicy: 'Query strings',
      renderJs: 'JavaScript rendering',
      respectRobots: 'robots.txt rules',
      userAgent: 'Device',
      egressLocation: 'Crawl location',
    },
    scopeChangedRow: '{field}: {previous} → {current}',
    // D-228 again, and the same sentence the older "since last scan" block
    // prints: the crawl location is part of the scope fingerprint, so two
    // countries land here as a changed setting — and the difference the reader
    // is looking at may be the network rather than their site.
    scopeEgressNote:
      'A site can answer visitors from different countries differently — language, redirects, consent banners, blocks — so part of the difference between these two reports may come from where each check ran rather than from your site.',
    // A setting that was never given a value reads differently per field:
    // "whole plan" is true of a missing page ceiling and nonsense for a
    // missing crawl location, which is how "Crawl location: whole plan → ua"
    // reached the screen.
    //
    // The crawl location is the same null the report header already names —
    // `egressLocationUnrecorded` — and it is not "the default location": the
    // earliest scans left from a server in Germany and nothing recorded which
    // (D-228). Two screens of one report must not read that null two ways.
    scopeUnset: {
      maxPages: 'the plan’s own limit',
      maxDepth: 'no limit',
      egressLocation: 'Not recorded',
    },
    scopeNotSet: 'not set',
    scopeNone: 'none',
    scopeOn: 'on',
    scopeOff: 'off',
    scoresHeading: 'Scores',
    overall: 'Overall score',
    scoreMove: '{previous} → {current}',
    scoreUp: 'up {delta}',
    scoreDown: 'down {delta}',
    scoreSame: 'unchanged',
    scoreNone: 'no score',
    moduleReason: {
      'module-absent-previously': 'ran for the first time in this scan',
      'module-absent-now': 'did not run in this scan',
      'module-not-scored-previously': 'had no score in the previous scan',
      'module-not-scored-now': 'has no score in this scan',
    },
    pagesHeading: 'Pages',
    pagesAdded: 'Appeared',
    pagesRemoved: 'Gone',
    pagesKept: 'In both',
    pagesTotals: '{current} pages read now, {previous} last time.',
    pagesIdentity: {
      'canonical-document':
        'Pages are compared by the address your site says each document lives at, so two addresses of one page count once.',
      'crawl-address':
        'Pages are compared by the address each one was read under. This scan established no document identity, so a page that changed which of its two addresses is linked may appear on both lists.',
    },
    pagesReason: {
      'page-evidence-missing':
        'The list of addresses one of these scans read is no longer stored — it is kept for the two most recent reports of a plan — so the findings below are compared and the pages are not.',
      'page-evidence-unreadable':
        'The record of what one of these scans read could not be decoded, so no page list is claimed. The findings below are compared from the findings themselves.',
      'page-evidence-empty':
        'One of these scans recorded no page-level check at all, so there is no page list to compare.',
      'page-identity-mismatch':
        'Only one of these two scans could work out which address each document really lives at, so the two page lists are named differently. Comparing them would report your redirects as pages that came and went.',
      'scans-not-comparable': 'The pages are not compared, for the reason given above.',
    },
    showPages: 'Show addresses',
    hidePages: 'Hide addresses',
    sampleNote: 'First {shown} of {total}, in alphabetical order.',
    issuesHeading: 'Findings',
    issuesNew: 'New',
    issuesResolved: 'Resolved',
    issuesReopened: 'Reopened',
    issuesStillOpen: 'Still open',
    issuesSettled: 'Settled by you',
    issuesFirstChecked: 'Checked for the first time',
    reopenedNote:
      'Reopened findings are counted among the ones that were not in the previous report: each of them was closed by an earlier report of this plan and is back.',
    resolvedNote:
      'A finding counts as resolved only where this scan checked the same thing again and no longer found it. Anything this scan could not re-check stays open.',
    // "Settled" is the whole of the contract's definition, not the common
    // half of it: a finding present in both reports also lands here when a
    // LATER scan has already closed it, and a sentence that named only the
    // owner's two decisions left that count unexplained.
    settledNote:
      'Settled means you marked it ignored or a false positive, or a later scan has already closed it — either way it is held apart from the problems still waiting for you.',
    firstCheckedNote:
      'These were found by checks that ran for the first time in this scan, so they are not counted as new: they are not problems you introduced, they are problems nobody had looked for yet. {rules}',
    firstCheckedRules: 'New checks: {list}.',
    // Said out loud rather than left as a zero. The record of which checks
    // ran is kept for the two most recent reports of a plan, so every older
    // report is in this state — and "0 checked for the first time" reads as
    // "no check was added since", which is the opposite claim.
    coverageUnknownNote:
      'Which checks ran in the previous scan is no longer recorded, so findings of checks added since may appear here as new.',
    noLongerCheckedNote:
      'Some checks did not run in this scan: {list}. Whatever they found last time is absent for that reason and is not counted as resolved.',
    showFindings: 'Show findings',
    hideFindings: 'Hide findings',
    newList: 'New in this report',
    firstCheckedList: 'Checked for the first time',
    resolvedList: 'Resolved since the previous report',
    bySeverityHeading: 'By severity',
    byModuleHeading: 'By section',
    columnSeverity: 'Severity',
    columnModule: 'Section',
    columnFindings: 'Findings',
  },
} as const;
