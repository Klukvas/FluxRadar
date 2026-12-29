// Local FluxRadar API runs on 3310 because 3000 is occupied by another local service.
// Deployments should always provide VITE_API_URL explicitly.
const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3310';

export interface ApiResult<T> {
  readonly success: boolean;
  readonly data: T | null;
  readonly error: { readonly code: string; readonly message: string } | null;
  readonly meta?: PageMeta;
}

/**
 * Paging information the API returns alongside a list.
 *
 * `hasNext` is optional on purpose: it is the newest field of the envelope and a
 * deployment that predates it still answers with `total`/`page`/`limit` only.
 * Read it through `hasMorePages` rather than directly, so a missing field falls
 * back to the arithmetic the older shape already supported.
 */
export interface PageMeta {
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly hasNext?: boolean;
}

/** A list response with the paging information the envelope carried for it. */
export interface PagedResult<T> {
  readonly data: T;
  readonly meta: PageMeta | null;
}

/** Whether another page follows the one described by `meta`. */
export function hasMorePages(meta: PageMeta | null): boolean {
  if (meta === null) return false;
  if (typeof meta.hasNext === 'boolean') return meta.hasNext;
  return meta.page * meta.limit < meta.total;
}

/** The offset the next page starts at, for a client that pages with offsets. */
export function nextPageOffset(meta: PageMeta | null): number {
  return meta === null ? 0 : meta.page * meta.limit;
}

const TECHNICAL_ERROR =
  /^(request failed|failed to fetch|networkerror|typeerror|fetch error|http\s*\d+)/i;

/**
 * A failed API call, carrying the envelope's machine-readable code.
 *
 * It is an `Error` with the same user-facing `message` every caller already
 * renders, so nothing that catches it has to change. The `code` exists for the
 * few screens that must say something of their own about a specific failure —
 * "this profile already exists" reads very differently from the generic
 * sentence — without matching on server prose. `code` is null when the failure
 * never reached the API (network) or the response carried no envelope.
 */
export class ApiRequestError extends Error {
  readonly code: string | null;
  readonly status: number;

  constructor(message: string, options: { code: string | null; status: number }) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = options.code;
    this.status = options.status;
  }
}

/**
 * Whether a failure never reached the API: the fetch itself rejected (status 0)
 * instead of the server answering with a refusal. Screens that must say
 * something different about a dead connection vs a server problem branch on
 * this.
 */
export function isNetworkError(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 0;
}

/**
 * The connection status the fetch layer observed, for the global offline
 * banner. A `true` signal means a request never reached the API; a `false`
 * signal means a request completed a network round-trip, which is the honest
 * recovery observation. `navigator.onLine` is only a hint — these signals are
 * what actually happened. Nothing here queues or retries anything.
 */
const networkStatusListeners = new Set<(offline: boolean) => void>();

export function subscribeNetworkStatus(listener: (offline: boolean) => void): () => void {
  networkStatusListeners.add(listener);
  return () => {
    networkStatusListeners.delete(listener);
  };
}

export function reportNetworkStatus(offline: boolean): void {
  for (const listener of networkStatusListeners) listener(offline);
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return (await apiRequestWithMeta<T>(path, init)).data;
}

/**
 * A binary download from the API, as a Blob.
 *
 * `apiRequest` speaks JSON (and CSV); a PDF is bytes, and putting it through a
 * string would corrupt it. A refusal still arrives as the usual JSON envelope, so
 * the failure path is parsed exactly as everywhere else and the caller can act on
 * the code — `PDF_TOO_LARGE` gets its own sentence rather than a generic error.
 */
export async function apiDownload(
  path: string,
): Promise<{ readonly blob: Blob; readonly filename: string | null }> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, { credentials: 'include' });
  } catch {
    reportNetworkStatus(true);
    throw new ApiRequestError('FluxRadar is temporarily unavailable. Try again in a moment.', {
      code: null,
      status: 0,
    });
  }
  reportNetworkStatus(false);
  if (!response.ok) {
    let envelope: ApiResult<unknown> | null = null;
    try {
      envelope = (await response.json()) as ApiResult<unknown>;
    } catch {
      // Non-JSON refusal: the status decides the sentence below.
    }
    const backendMessage = envelope?.error?.message;
    throw new ApiRequestError(
      backendMessage !== undefined && !TECHNICAL_ERROR.test(backendMessage)
        ? backendMessage
        : friendlyStatusMessage(response.status),
      { code: envelope?.error?.code ?? null, status: response.status },
    );
  }
  return { blob: await response.blob(), filename: filenameFrom(response) };
}

/** The filename the server asked for, when it stated one in Content-Disposition. */
function filenameFrom(response: Response): string | null {
  const header = response.headers.get('content-disposition');
  const match = header === null ? null : /filename="([^"]+)"/.exec(header);
  return match?.[1] ?? null;
}

/**
 * A fresh per-draft idempotency key for the paid checkout launch.
 *
 * 16 random bytes as 32 lowercase hex characters. `crypto.randomUUID()` is NOT
 * used: it is undefined on insecure origins (e.g. `http://192.168.x.x:5173`),
 * while `crypto.getRandomValues` exists in every secure context and in Node's
 * webcrypto under tests. The key is minted once per form draft and reused
 * across retries of that draft, so the server can replay the stored checkout
 * instead of opening a second payable session.
 */
export function mintIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The same request as `apiRequest`, keeping the envelope's `meta` instead of
 * dropping it. Only list screens that page need it; everything else stays on
 * `apiRequest` and is unaffected by this existing.
 */
export async function apiRequestWithMeta<T>(
  path: string,
  init: RequestInit = {},
): Promise<PagedResult<T>> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: 'include',
      ...init,
      // The caller's headers extend the default Content-Type rather than
      // replacing it (a bare `...init` after this object used to drop the
      // Content-Type the moment a caller passed any headers at all).
      headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
  } catch {
    reportNetworkStatus(true);
    throw new ApiRequestError('FluxRadar is temporarily unavailable. Try again in a moment.', {
      code: null,
      status: 0,
    });
  }
  reportNetworkStatus(false);
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('text/csv') && response.ok) {
    return { data: (await response.text()) as T, meta: null };
  }
  let envelope: ApiResult<T> | null = null;
  try {
    envelope = (await response.json()) as ApiResult<T>;
  } catch {
    // Non-JSON responses are converted into a safe product message below.
  }
  if (!response.ok || envelope?.success !== true) {
    const backendMessage = envelope?.error?.message;
    const message =
      backendMessage && !TECHNICAL_ERROR.test(backendMessage)
        ? backendMessage
        : friendlyStatusMessage(response.status);
    throw new ApiRequestError(message, {
      code: envelope?.error?.code ?? null,
      status: response.status,
    });
  }
  return { data: envelope.data as T, meta: envelope.meta ?? null };
}

function friendlyStatusMessage(status: number): string {
  if (status === 401) return 'Your session has expired. Sign in again to continue.';
  if (status === 403) return 'This action is not available for the current plan or account.';
  if (status === 404) return 'FluxRadar could not find the requested item.';
  if (status === 409) return 'This action conflicts with the current scan state.';
  if (status === 429) return 'Too many attempts. Try again later.';
  if (status >= 500) return 'FluxRadar is temporarily unavailable. Try again in a moment.';
  return 'FluxRadar could not complete this request. Try again.';
}

export interface Account {
  readonly accountId: string;
  readonly email: string;
  readonly internalFreeAccess?: boolean;
  readonly emailVerified?: boolean;
  /** Whether this account's one free check has been used. */
  readonly freeCheckUsed?: boolean;
  /** Present only immediately after registration; later reads stay non-enumerating. */
  readonly emailVerification?: { readonly status: 'sent' | 'not-configured' | 'provider-error' };
  readonly onboarding?: { readonly status: 'pending' | 'completed' | 'skipped' };
}

export interface SiteProfile {
  readonly id: string;
  readonly name: string;
  readonly domain: string;
  readonly industry?: string | null;
  readonly region?: string | null;
  readonly language?: string | null;
  readonly businessDescription?: string | null;
  readonly offerings?: string | null;
  readonly targetLanguages?: string | null;
  readonly targetAudience?: string | null;
  /** Up to 5 competitor brand names (T7); matched locally, never sent to an AI provider. */
  readonly competitors?: readonly string[] | null;
  readonly scanConfig?: ProfileScanConfig | null;
  readonly scanConfigVersion?: number;
}

/** One public endpoint the Reliability section checks. GET/HEAD only. */
export interface ApiCheckConfig {
  readonly method: 'GET' | 'HEAD';
  readonly url: string;
  readonly expectedStatus?: readonly number[];
}

/** A plan that exists today: it can be priced, bought and scanned. */
export type CurrentPlan = 'Free' | 'Basic' | 'Complete';

/**
 * A plan a stored row may carry that is no longer a tariff — the retired
 * Website Audit, or `Legacy` for any string the API does not know. Mirrors
 * `LEGACY_PLANS` in `packages/contracts/src/stored-plan.ts`. Read-only: a
 * report of one renders, but nothing offers, prices or launches it.
 */
export type LegacyPlan = 'WebsiteAudit' | 'Legacy';

export interface ProfileScanConfig {
  readonly plan: CurrentPlan;
  readonly scope: {
    readonly includeSubdomains: boolean;
    readonly maxPages?: number;
    readonly maxDepth?: number;
    readonly urlPatterns?: readonly string[];
    readonly excludePatterns?: readonly string[];
    readonly seedUrls?: readonly string[];
    readonly renderJs?: boolean;
    readonly apiChecks?: readonly ApiCheckConfig[];
    readonly queryPolicy: 'include' | 'ignore';
    readonly respectRobots: boolean;
    readonly robotsOverrideConfirmed: boolean;
    readonly userAgent: 'desktop' | 'mobile';
    /** The owner's preferred egress location id; absent means "the default". */
    readonly egressLocation?: string;
  };
}

/**
 * A place a crawl can leave from. Mirrors `EgressLocationView` in
 * apps/api/src/integrations/crawl-egress-locations.ts: `label` and the rest are
 * null for an id the API no longer knows, which is still printed as its code.
 */
export interface EgressLocation {
  readonly id: string;
  readonly countryCode: string | null;
  readonly city: string | null;
  readonly label: { readonly en: string; readonly uk: string } | null;
}

/** What the launch screen may offer, as `GET /scans/launch-config` answers it. */
export interface EgressLaunchConfig {
  /** `direct`: this deployment has no egress location, and nothing to choose. */
  readonly mode: 'direct' | 'proxy';
  /** Configured and answering right now; nothing else is offered. */
  readonly locations: readonly EgressLocation[];
  readonly defaultLocationId: string | null;
}

export interface LaunchConfig {
  readonly egress: EgressLaunchConfig;
}

export interface ScanModule {
  readonly module: string;
  readonly status: string;
  readonly statusReason: string | null;
  readonly coverage: number | null;
  readonly score: number | null;
  /** The denominator `score` is printed over: 40 for a Free SEO score, else 100 (D-237). */
  readonly scoreMax?: number;
  readonly applicableChecks: number | null;
  readonly completedApplicableChecks: number | null;
  readonly usableOutput: boolean;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/**
 * The last answer a site gave about whether it will let the crawler read it.
 *
 * `canPurchase` is the API's own verdict — fresh enough and `reachable` — and
 * is re-derived on the server when a checkout opens. Nothing the browser does
 * with this field can widen what may be bought.
 */
export interface SiteReachability {
  readonly state:
    'reachable' | 'access-denied' | 'blocked-by-robots' | 'unreachable' | 'bad-response' | null;
  readonly startStatus?: number | null;
  readonly searchEnginesBlocked?: boolean;
  readonly blockedSearchEngines?: readonly ('Google' | 'Bing')[];
  readonly accessControlSignals?: readonly string[];
  readonly checkedAt: string | null;
  readonly expired?: boolean;
  readonly canPurchase: boolean;
}

/** Mirrors `MentionSignal` in @fluxradar/ai. */
export type MentionSignal =
  'mentioned' | 'not-mentioned' | 'named-in-question' | 'brand-is-hostname';

/** Mirrors `crawlSummarySchema` in @fluxradar/contracts. */
export interface CrawlSummary {
  readonly searchEnginesBlocked?: boolean;
  readonly blockedSearchEngines?: readonly ('Google' | 'Bing')[];
  readonly reach:
    'reachable' | 'access-denied' | 'blocked-by-robots' | 'unreachable' | 'bad-response';
  readonly startStatus: number | null;
  readonly accessControlSignals: readonly string[];
  readonly pagesRead: number;
  readonly pagesFetched: number;
  readonly urlsDiscovered: number;
  readonly urlsOverLimit: number;
  readonly urlsBlockedByRobots: number;
  readonly limitedBy: 'owner' | 'plan' | null;
  readonly maxPages: number;
  /** Absent when the site has no sitemap and on scans from before it was recorded. */
  readonly sitemap?: {
    readonly urls: number;
    readonly unread: number;
    readonly capped: boolean;
  };
}

export interface Scan {
  readonly id: string;
  readonly profileId: string;
  readonly plan: CurrentPlan | LegacyPlan;
  readonly domain: string;
  readonly status: string;
  /** False while post-scan report finalization is still running. */
  readonly reportReady?: boolean;
  readonly statusReason: string | null;
  readonly scope: {
    readonly includeSubdomains: boolean;
    readonly maxPages?: number;
    readonly maxDepth?: number;
    readonly urlPatterns?: readonly string[];
    readonly excludePatterns?: readonly string[];
    readonly seedUrls?: readonly string[];
    readonly renderJs?: boolean;
    readonly apiChecks?: readonly ApiCheckConfig[];
    readonly queryPolicy?: 'include' | 'ignore';
    readonly respectRobots?: boolean;
    readonly robotsOverrideConfirmed?: boolean;
    readonly userAgent?: 'desktop' | 'mobile';
    readonly egressLocation?: string;
  };
  /**
   * Where the crawl left from. Null — and absent from an older API — when the
   * scan predates the choice: its location was never recorded, and the report
   * says so rather than assuming one.
   */
  readonly egressLocation?: EgressLocation | null;
  /**
   * How much of the site the crawl read, in addresses rather than in checks.
   * Null when a scan predates the record — the report then shows no coverage
   * line at all, rather than a number nobody measured.
   */
  readonly crawlSummary?: CrawlSummary | null;
  readonly profileConfigVersion?: number;
  readonly rulesetVersion: string;
  readonly progress: {
    readonly completedModules: number;
    readonly totalModules: number;
    /** URLs read so far and known to the crawl; absent from an older API. */
    readonly scannedUrls?: number;
    readonly discoveredUrls?: number;
  };
  /**
   * Retries already used. A Partial scan may retry one unfinished section once
   * (`moduleRetryCount < 1` on the server); absent from an older API.
   */
  readonly retry?: { readonly platform: number; readonly module: number };
  /**
   * The assistant requests a subscription's monthly scan was limited to (D-C66); null for a
   * one-time scan, absent from an older API. The report says so wherever it names the plan.
   */
  readonly grantRequestLimit?: number | null;
  /**
   * Whether the printed report may carry the account's brand: the server's decision, the same one
   * its PDF applies. Sent with the dashboard only; without it the print stays unbranded.
   */
  readonly whiteLabel?: boolean;
  /**
   * True for a subscription's monthly scan, which never gets an Action Plan. Sent with the
   * dashboard only; absent from an older API.
   */
  readonly monthlyScan?: boolean;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly createdAt: string;
  readonly modules: readonly ScanModule[];
}

/** Older API responses had no flag and their terminal reports remain readable. */
export function isReportReady(scan: Pick<Scan, 'reportReady'>): boolean {
  return scan.reportReady !== false;
}

/** The optional proof that this account controls a site, as the API reports it. */
export interface DomainVerification {
  readonly method: 'dns-txt' | 'file' | 'meta';
  readonly status: 'pending' | 'verified' | 'failed';
  readonly domain: string;
  readonly token: string;
  readonly record: string;
  readonly instruction: string;
  readonly issuedAt: string;
  readonly tokenExpiresAt: string;
  readonly tokenExpired: boolean;
  readonly verifiedAt: string | null;
  readonly lastCheckedAt: string | null;
  readonly lastFailureReason: string | null;
  readonly attempts: number;
  readonly stale?: boolean;
}

/** Whether a finished scan can still retry one unfinished section. */
export function canRetrySection(scan: Pick<Scan, 'status' | 'retry'>): boolean {
  return scan.status === 'Partial' && (scan.retry?.module ?? 0) < 1;
}

export interface Issue {
  readonly id: string;
  readonly scanId: string;
  readonly ruleId: string;
  readonly module: string;
  readonly fingerprint: string;
  readonly severity: string;
  readonly category: string;
  readonly status: string;
  readonly targetUrl: string;
  readonly evidenceType: string;
  readonly evidenceRef: string;
  readonly evidenceExcerpt: string | null;
  readonly recommendation: string;
  /**
   * The evidence and recommendation in each report language, rendered by the API
   * from the finding's message codes. Null for a finding stored before codes
   * existed, or written by AI, and absent from an older API: show the stored text.
   */
  readonly localized?: Readonly<
    Record<
      'en' | 'uk',
      { readonly evidenceExcerpt: string | null; readonly recommendation: string | null }
    >
  > | null;
  readonly confidence: number;
  readonly affectedTargets: number;
  readonly applicableTargets: number;
  readonly rulePenalty: number;
  readonly scoreDelta: number;
  readonly observedAt: string;
}

/** One problem in a report: every finding of one rule, as `/issues/summary` folds them. */
export interface IssueRuleGroup {
  readonly ruleId: string;
  readonly module: string;
  readonly severity: string;
  readonly issues: number;
  /** Findings of this rule still asking for work: New, Acknowledged or Reopened. */
  readonly openIssues: number;
  /**
   * The rule's first open findings (at most three), so a row can name the page
   * and what was found there. Absent from an older API and from the example
   * report; read through `readIssueSamples`, never directly.
   */
  readonly samples?: readonly IssueSample[];
}

/** A message the rule recorded: its catalogue code and the values it was filled with. */
export interface FindingMessageRef {
  readonly code: string;
  readonly params: Readonly<Record<string, string | number>>;
}

/** One open finding of a problem, as the summary carries it. */
export interface IssueSample {
  readonly targetUrl: string;
  readonly messages: {
    readonly evidence: FindingMessageRef;
    readonly recommendation: FindingMessageRef;
  } | null;
  /** The recorded evidence, rendered in each report language. */
  readonly evidence: Readonly<Record<string, string | null>> | null;
}

export interface IssueSummary {
  readonly total: number;
  readonly open: number;
  readonly bySeverity: Readonly<Record<string, number>>;
  /** Most urgent first; within a severity, the rule with the most open findings first. */
  readonly groups: readonly IssueRuleGroup[];
}

export interface ChangedRule {
  readonly ruleId: string;
  readonly module: string;
  readonly severity: string;
  readonly count: number;
}

/** What a report changed against the previous finished scan of the same profile and plan. */
export interface ScanChanges {
  readonly previous: {
    readonly id: string;
    readonly plan: string;
    readonly completedAt: string | null;
    readonly egressLocation?: EgressLocation | null;
  } | null;
  readonly egressLocation?: EgressLocation | null;
  /**
   * Whether both crawls left from the same place. `different`: the numbers
   * below are differences between two countries, not fixes. `unrecorded`: at
   * least one scan predates the choice. Absent from an older API.
   */
  readonly egressComparison?: 'same' | 'different' | 'unrecorded' | null;
  readonly introduced: number;
  readonly fixed: number;
  readonly persisting: number;
  readonly introducedByRule: readonly ChangedRule[];
  readonly fixedByRule: readonly ChangedRule[];
}

/** One purchase on the account screen. `amount` is what the card was charged. */
export interface Purchase {
  readonly id: string;
  readonly plan: CurrentPlan | LegacyPlan;
  readonly status: string;
  readonly amount: number;
  readonly currency: string;
  readonly createdAt: string;
  readonly domain: string;
  readonly profileName: string;
  readonly entitlementExpiresAt: string | null;
  readonly scanId: string | null;
  readonly scanStatus: string | null;
}

/** Mirrors `GeoClaimVerdict` in @fluxradar/ai. */
export type GeoClaimVerdict = 'matched' | 'contradicted' | 'unverified';

/** Mirrors `GeoEvaluationVerdict` in @fluxradar/ai. */
export type GeoEvaluationVerdict =
  | 'no-description'
  | 'matches-evidence'
  | 'partially-supported'
  | 'contradicts-evidence'
  | 'unverified';

export interface GeoEvaluatedClaim {
  readonly claim: string;
  readonly verdict: GeoClaimVerdict;
  /** Verified by the API to occur in the answer. */
  readonly answerQuote: string;
  /** An id in `Dashboard.geoEvidence`; null for a claim that cites nothing. */
  readonly sourceId: string | null;
  readonly sourceQuote: string | null;
}

/**
 * What a separate evaluator made of one answer, against this scan's evidence.
 *
 * Null when no verdict was recorded for the answer at all — a scan from before
 * evaluations existed, or a current one where no judge ran for that answer.
 * Which of the two it was cannot be told from here, so the report says only
 * that the answer was not evaluated. An evaluation that ran and failed is not
 * null: it is `Unavailable` with a reason. Neither is a pass.
 */
export interface GeoEvaluation {
  readonly status: 'Completed' | 'Unavailable';
  readonly reason: string | null;
  readonly overall: GeoEvaluationVerdict | null;
  readonly answerDescribesSubject: boolean | null;
  readonly claims: readonly GeoEvaluatedClaim[];
  readonly provider: string | null;
  readonly modelId: string | null;
  /**
   * Whether the evaluator was asked about tone. Absent on responses from older
   * API versions and false for a verdict written without the question — both
   * read as "not evaluated in this scan", never as a neutral tone.
   */
  readonly toneEvaluated?: boolean;
  /** Verified by the API: the quote occurs in the answer. Null when there is no tone to show. */
  readonly tone?: GeoAnswerTone | null;
  /** The evaluator offered a tone that did not survive validation. */
  readonly toneAdjusted?: boolean;
}

/** Mirrors `GeoToneLabel` in @fluxradar/ai. */
export const GEO_TONE_LABELS = ['positive', 'neutral', 'negative', 'mixed'] as const;
export type GeoToneLabel = (typeof GEO_TONE_LABELS)[number];

export interface GeoAnswerTone {
  readonly label: GeoToneLabel;
  readonly quote: string;
}

/** Mirrors `GeoProsePosition` in @fluxradar/ai. */
export const GEO_PROSE_POSITIONS = ['first-sentence', 'early', 'late'] as const;
export type GeoProsePosition = (typeof GEO_PROSE_POSITIONS)[number];

/** Mirrors `GeoAnswerPosition` in @fluxradar/ai: where the brand sits in one discovery answer. */
export type GeoAnswerPosition =
  | {
      readonly kind: 'list';
      readonly rank: number;
      readonly listSize: number;
      readonly competitorsBefore: number;
    }
  | {
      readonly kind: 'prose';
      readonly bucket: GeoProsePosition;
      readonly competitorsBefore: number;
    };

export interface GeoEvidenceSource {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly url: string | null;
  readonly excerpt: string;
  readonly provenance: string;
}

export interface GeoEvidence {
  readonly sufficiency: string;
  readonly limits: readonly string[];
  readonly sources: readonly GeoEvidenceSource[];
}

/**
 * Why the question was asked — and therefore what an answer not describing the
 * subject means. `awareness` only ever appears on a scan that ran before the
 * direct questions became closed-book; it is never rewritten into
 * `closed-book`.
 */
export type GeoObservationPurpose = 'closed-book' | 'awareness' | 'discovery';

export interface GeoObservation {
  readonly purpose: GeoObservationPurpose;
  readonly question: string;
  readonly status: 'answered' | 'unavailable';
  readonly reason: string | null;
  readonly provider: string | null;
  readonly modelId: string | null;
  readonly answer: string | null;
  readonly citations: readonly string[];
  /**
   * What this answer showed about brand and domain visibility.
   *
   * Not booleans. An awareness question names the brand by construction, and
   * the question used to spell the domain out too, so "no finding for this
   * answer" — which is what these fields used to be — meant both badges were
   * green on every scan ever run. `named-in-question` and `brand-is-hostname`
   * are the two ways a signal can have no meaning, and both must read as "not
   * measured" rather than as a pass.
   */
  readonly mentions: {
    readonly brand: MentionSignal;
    readonly domain: MentionSignal;
  } | null;
  /** Absent on responses created by older API versions; null when none ran. */
  readonly evaluation?: GeoEvaluation | null;
  /**
   * The sentence around the first brand mention in this answer — a quote, not
   * a classification. Absent on an answer that never mentioned the brand, and
   * on every response recorded before this field existed.
   */
  readonly mentionContext?: string | null;
  /**
   * Where the brand sits in this answer: only on a discovery answer that names
   * it, and only on responses recorded after the field existed.
   */
  readonly position?: GeoAnswerPosition | null;
}

/** Mirrors `GeoVisibilityPurpose` in @fluxradar/contracts. */
export const GEO_VISIBILITY_PURPOSES = ['closed-book', 'awareness', 'discovery'] as const;
export type GeoVisibilityPurpose = (typeof GEO_VISIBILITY_PURPOSES)[number];

export interface GeoPurposeVisibilityCounts {
  readonly asked: number;
  readonly answered: number;
  /** Answers in which the signal was measurable at all — the share's denominator. */
  readonly brandMeasured: number;
  readonly domainMeasured: number;
  readonly brandMentioned: number;
  readonly domainMentioned: number;
}

/** Mirrors `GeoScoreUnavailableReason` in @fluxradar/contracts. */
export const GEO_SCORE_UNAVAILABLE_REASONS = ['not-measurable', 'not-enough-measured'] as const;
export type GeoScoreUnavailableReason = (typeof GEO_SCORE_UNAVAILABLE_REASONS)[number];

/** Mirrors `GeoScoreBasis` in @fluxradar/contracts. */
export const GEO_SCORE_BASES = ['brand-and-domain', 'brand-only', 'domain-only'] as const;
export type GeoScoreBasis = (typeof GEO_SCORE_BASES)[number];

export interface GeoCitedInsteadEntry {
  readonly hostname: string;
  readonly answerCount: number;
}

/** One competitor's row in a provider's share of voice (T7). */
export interface GeoCompetitorVisibility {
  readonly name: string;
  readonly mentionedCount: number;
  /** null exactly when `GeoShareOfVoice.brandShare` is — they share a denominator. */
  readonly share: number | null;
}

/**
 * Share of voice for one provider (T7): the brand's mentions against each
 * configured competitor's, over the answers where the brand signal was
 * itself measurable. Absent from `GeoProviderVisibility` on a scan that
 * predates this field or had no competitors configured — never an empty list.
 */
export interface GeoShareOfVoice {
  readonly denominator: number;
  readonly brandMentionsInScope: number;
  readonly brandShare: number | null;
  /** Share desc, then name asc. */
  readonly competitors: readonly GeoCompetitorVisibility[];
}

/** One engine's visibility summary (T6) — counts, shares, and a score, or none. */
export interface GeoProviderVisibility {
  readonly provider: string;
  readonly label: string;
  readonly questionsAsked: number;
  readonly questionsAnswered: number;
  readonly questionsUnavailable: number;
  /** Answers in which the brand signal was measurable; the share divides by this. */
  readonly brandMeasuredCount: number;
  readonly brandMentionedCount: number;
  /** null when nothing about the brand was measurable in any answer. */
  readonly brandMentionedShare: number | null;
  readonly domainMeasuredCount: number;
  readonly domainCitedCount: number;
  /** null when nothing about the domain was measurable in any answer. */
  readonly domainCitedShare: number | null;
  /** null unless at least one signal reached `minMeasuredForScore` measured answers. */
  readonly visibilityScore: number | null;
  /** Why there is no score; null exactly when `visibilityScore` is a number. */
  readonly scoreUnavailableReason: GeoScoreUnavailableReason | null;
  /** Which signal(s) the score counts; null exactly when `visibilityScore` is null. */
  readonly scoreBasis: GeoScoreBasis | null;
  readonly byPurpose: Readonly<Record<GeoVisibilityPurpose, GeoPurposeVisibilityCounts>>;
  readonly citedInstead: readonly GeoCitedInsteadEntry[];
  /** null on a scan that predates T7 or has no competitors configured. */
  readonly shareOfVoice: GeoShareOfVoice | null;
}

/**
 * Per-engine visibility summary of a scan, or null.
 *
 * Null both when the scan predates this field and when the stored record no
 * longer parses; the report shows the same honest "not available" sentence
 * either way and never recomputes it from the raw answers.
 */
export interface GeoVisibilitySummary {
  readonly minMeasuredForScore: number;
  readonly weightBrand: number;
  readonly weightDomain: number;
  readonly providers: readonly GeoProviderVisibility[];
}

export interface Dashboard {
  readonly scan: Scan;
  readonly overall: {
    readonly verdict: string;
    readonly score: number | null;
    /** The denominator `score` is printed over: 40 for Free, else 100 (D-237). */
    readonly scoreMax?: number;
    readonly weightedCoverage: number;
    readonly moduleWeights: readonly {
      module: string;
      tariffWeight: number;
      effectiveWeight: number;
    }[];
  };
  readonly modules: readonly ScanModule[];
  /** Absent on responses created by older API versions and empty without GEO. */
  readonly geoObservations?: readonly GeoObservation[];
  /** What the answers were judged against; absent when the scan recorded none. */
  readonly geoEvidence?: GeoEvidence | null;
  /** Absent on responses created by older API versions; null when the scan has none. */
  readonly geoVisibilitySummary?: GeoVisibilitySummary | null;
}

export interface ExportPayload {
  readonly scanId: string;
  readonly records: readonly Record<string, unknown>[];
}

export interface IntegrationStatus {
  readonly provider: string;
  readonly label: string;
  readonly kind: 'user' | 'platform';
  readonly status: 'connected' | 'available' | 'not_configured' | 'needs_reconnect' | 'limited';
  readonly services: readonly string[];
  readonly canConnect: boolean;
  readonly lastCheckedAt: string | null;
  readonly lastError: string | null;
}

/** Mirrors the API's GoogleDataState; every value has its own explanation in the UI. */
export type GoogleDataState =
  | 'connected'
  | 'not_connected'
  | 'no_property_selected'
  | 'needs_reconnect'
  | 'no_access'
  | 'no_data'
  | 'request_failed';

export interface GoogleDiscoverySection<T> {
  readonly state: GoogleDataState;
  /** English, for API clients; the panel explains `state` and `reason` in its own words. */
  readonly detail: string;
  /** `missing_scope` when the grant never included the service; absent from older API versions. */
  readonly reason?: 'missing_scope' | null;
  readonly items: readonly T[];
}

export interface GoogleDiscovery {
  readonly connection: { readonly state: GoogleDataState; readonly detail: string };
  readonly searchConsole: GoogleDiscoverySection<{
    readonly siteUrl: string;
    readonly permissionLevel: string;
  }>;
  readonly analytics: GoogleDiscoverySection<{
    readonly propertyId: string;
    readonly displayName: string;
    readonly accountName: string;
  }>;
}

export interface GoogleBinding {
  readonly siteProfileId: string;
  readonly searchConsoleSiteUrl: string | null;
  readonly ga4PropertyId: string | null;
  readonly ga4PropertyName: string | null;
  readonly updatedAt: string;
}

export interface GoogleServiceResult<T> {
  readonly state: GoogleDataState;
  readonly detail: string;
  readonly data: T | null;
}

export interface SearchConsoleRow {
  readonly key: string;
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  readonly position: number;
}

export interface GoogleDataSnapshot {
  readonly source: 'google';
  readonly readOnly: boolean;
  readonly fetchedAt: string;
  readonly dateRange: { readonly startDate: string; readonly endDate: string };
  readonly searchConsole: GoogleServiceResult<{
    readonly siteUrl: string;
    readonly totals: {
      readonly clicks: number;
      readonly impressions: number;
      readonly ctr: number;
      readonly position: number;
    };
    readonly topQueries: readonly SearchConsoleRow[];
    readonly topPages: readonly SearchConsoleRow[];
  }>;
  readonly analytics: GoogleServiceResult<{
    readonly propertyId: string;
    readonly propertyName: string | null;
    readonly users: number;
    readonly sessions: number;
    readonly pageViews: number;
    readonly events: number;
    readonly keyEvents: number | null;
  }>;
}

// ── Bing Webmaster Tools ────────────────────────────────────────────────────
//
// A separate grant over a separate search engine, so it has its own types rather
// than reusing Google's: a report has to be able to say "Bing has no site
// selected" while Search Console has one, and the two must never be read as one
// number. Bing's average position is its own measurement over its own index and
// is deliberately not comparable with Search Console's.

/** The same vocabulary as the Google states, so one panel can explain both. */
export type BingDataState = GoogleDataState | 'not_verified';

export interface BingSite {
  /** The site exactly as Bing stated it; Bing matches on this string. */
  readonly siteUrl: string;
  readonly isVerified: boolean;
}

export interface BingDiscovery {
  readonly connection: { readonly state: BingDataState; readonly detail: string };
  readonly sites: {
    readonly state: BingDataState;
    readonly detail: string;
    readonly reason?: 'missing_scope' | null;
    readonly items: readonly BingSite[];
  };
}

export interface BingBinding {
  readonly siteProfileId: string;
  readonly siteUrl: string | null;
  readonly verifiedAtSelection: boolean;
  readonly updatedAt: string;
}

export interface BingQueryRow {
  readonly query: string;
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  /** Bing's own measurement. Never averaged with Search Console's position. */
  readonly avgImpressionPosition: number | null;
  readonly avgClickPosition: number | null;
  readonly date: string | null;
}

/**
 * One query's totals over the report period.
 *
 * Bing states one row per query per day; the API adds up the days inside the
 * period, so a query appears once here however many days it had traffic on.
 */
export interface BingQueryTotal {
  readonly query: string;
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  readonly avgImpressionPosition: number | null;
  readonly avgClickPosition: number | null;
  /** Days of the period this query appeared on. */
  readonly days: number;
}

export interface BingTotals {
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  /** Days Bing actually reported, which can be fewer than the period. */
  readonly days: number;
}

export interface BingSiteSummary {
  readonly siteUrl: string;
  /** Null when the traffic read failed: zeroes would read as "no clicks". */
  readonly totals: BingTotals | null;
  readonly previousTotals: BingTotals | null;
  /** Null when the query read failed; empty when Bing reported no queries. */
  readonly topQueries: readonly BingQueryTotal[] | null;
  readonly dailyTraffic: readonly {
    readonly date: string;
    readonly clicks: number;
    readonly impressions: number;
  }[];
  readonly unavailableReads: readonly ('traffic' | 'queries')[];
}

export interface BingFinding {
  readonly code: string;
  readonly severity: 'info' | 'attention';
  /** The API's own English sentence: the fallback, never what is shown by default. */
  readonly summary: string;
  readonly recommendation: string;
  /**
   * The numbers the sentence was derived from. `bing-findings-copy.ts` rebuilds
   * the sentence from these in the reader's language, so they are what the
   * report actually reads. Optional: a report stored before they existed has
   * only the English sentence above.
   */
  readonly evidence?: Readonly<Record<string, number | string | null>>;
}

export interface BingDataSnapshot {
  readonly source: 'bing';
  readonly readOnly: boolean;
  readonly fetchedAt: string;
  readonly dateRange: { readonly startDate: string; readonly endDate: string };
  readonly webmaster: {
    readonly state: BingDataState;
    readonly detail: string;
    readonly data: BingSiteSummary | null;
  };
}

/** What the Analytics section stores under `bing`: the snapshot and its findings. */
export interface BingSection {
  readonly snapshot: BingDataSnapshot;
  readonly findings: readonly BingFinding[];
}

/**
 * Why paid checkout is off, as a closed set of codes. The server deliberately
 * never names the configuration behind it — the sentence the buyer reads is
 * written here, from the code.
 */
export type CheckoutUnavailableReason = 'not_configured' | 'misconfigured';

/** Whether paid checkout is switched on for this deployment, from the server. */
export interface CheckoutConfig {
  readonly provider: string;
  readonly available: boolean;
  readonly mode: 'test' | 'live' | null;
  readonly unavailableReason: CheckoutUnavailableReason | null;
  readonly plans: readonly {
    readonly plan: string;
    readonly priceUsd: number;
    readonly currency: string;
    /**
     * Whether this deployment can open a checkout for this plan. A plan whose
     * product does not exist at the provider is listed and unavailable rather
     * than missing, so the form can say so instead of quietly dropping it.
     * Absent on a server that predates the field — read as available, which is
     * what it meant before plans could differ.
     */
    readonly available?: boolean;
  }[];
  /**
   * The optional AI recipients this deployment can actually send to, by name.
   * Absent from an older server, which reads as "none": the form then offers no
   * optional recipient rather than one the scan would fail on.
   */
  readonly optInAiProviders?: readonly string[];
}

/** What the server hands back when a checkout starts: never an entitlement. */
export interface CheckoutSession {
  readonly reference: string;
  readonly sessionId: string;
  readonly checkoutUrl: string;
  readonly plan: string;
  readonly amount: number;
  readonly currency: string;
  readonly mode: 'test' | 'live';
  readonly expiresAt: string | null;
}

/**
 * Why a rejected checkout produced no scan. A closed set of codes, never the
 * server's internal reason: the sentence the buyer reads is written here.
 */
export type CheckoutReasonCode =
  'checkout_expired' | 'provider_unavailable' | 'payment_not_verified';

/** Polled after checkout; scanId appears only once the provider webhook lands. */
export interface CheckoutStatus {
  readonly reference: string;
  readonly plan: string;
  readonly status: string;
  readonly reasonCode: CheckoutReasonCode | null;
  readonly scanId: string | null;
  readonly purchaseId: string | null;
  readonly expiresAt: string | null;
}

/** One Action of a written Action Plan, with its live counts (D-232). */
export interface ActionPlanAction {
  readonly title: string;
  readonly why: string;
  readonly steps: readonly string[];
  readonly effort: string;
  readonly ruleIds: readonly string[];
  readonly openIssues: number;
  readonly totalIssues: number;
  readonly settled: boolean;
}

export interface ActionPlanReach {
  readonly share: number;
  readonly addressedOpenIssues: number;
  readonly totalOpenIssues: number;
  readonly rules: number;
}

export interface ActionPlanContent {
  readonly language: string;
  readonly overview: string;
  readonly actions: readonly ActionPlanAction[];
  readonly reach: ActionPlanReach | null;
  /** Modules that did not complete; the plan may be incomplete because of them. */
  readonly caveats: readonly string[];
  readonly generatedAt: string;
  readonly modelId: string;
  readonly noticeVersion: string;
}

/** Everything the report needs to draw the Action Plan block in any state. */
export interface ActionPlanState {
  readonly scanId: string;
  readonly languages: readonly string[];
  readonly running: { readonly language: string | null; readonly startedAt: string | null } | null;
  readonly lastFailure: { readonly code: string | null; readonly language: string } | null;
  readonly remaining: { readonly successes: number; readonly attempts: number };
  readonly windowEndsAt: string | null;
  readonly plan: ActionPlanContent | null;
}

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

export function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

export function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isActionPlanAction(value: unknown): value is ActionPlanAction {
  if (!isRecord(value)) return false;
  return (
    typeof value.title === 'string' &&
    typeof value.why === 'string' &&
    isStringArray(value.steps) &&
    typeof value.effort === 'string' &&
    isStringArray(value.ruleIds) &&
    typeof value.openIssues === 'number' &&
    typeof value.totalIssues === 'number' &&
    typeof value.settled === 'boolean'
  );
}

function isActionPlanReach(value: unknown): value is ActionPlanReach {
  if (!isRecord(value)) return false;
  return (
    typeof value.share === 'number' &&
    typeof value.addressedOpenIssues === 'number' &&
    typeof value.totalOpenIssues === 'number' &&
    typeof value.rules === 'number'
  );
}

function isActionPlanContent(value: unknown): value is ActionPlanContent {
  if (!isRecord(value)) return false;
  return (
    typeof value.language === 'string' &&
    typeof value.overview === 'string' &&
    Array.isArray(value.actions) &&
    value.actions.every(isActionPlanAction) &&
    (value.reach === null || isActionPlanReach(value.reach)) &&
    isStringArray(value.caveats) &&
    typeof value.generatedAt === 'string' &&
    typeof value.modelId === 'string' &&
    typeof value.noticeVersion === 'string'
  );
}

/**
 * Whether a response really is the Action Plan state.
 *
 * The report tests answer any `/scans/...` path with a scan or dashboard
 * object, and so can a stale deployment. A mismatch means "unavailable" and the
 * block renders nothing — never an idle button that would spend a generation.
 *
 * The plan itself is checked down to each Action, not just at the top level.
 * A plan is a document written by a model and stored for months: a record from
 * an older release whose `steps` is a string, or whose `reach` lost a field, is
 * exactly what the report must survive. Half-validating it would move the crash
 * from here into the renderer, where it takes the whole report down with it.
 */
export function isActionPlanState(value: unknown): value is ActionPlanState {
  if (!isRecord(value)) return false;
  if (
    typeof value.scanId !== 'string' ||
    !isStringArray(value.languages) ||
    !isNullableString(value.windowEndsAt)
  ) {
    return false;
  }
  if (
    !isRecord(value.remaining) ||
    typeof value.remaining.successes !== 'number' ||
    typeof value.remaining.attempts !== 'number'
  ) {
    return false;
  }
  if (
    value.running !== null &&
    (!isRecord(value.running) ||
      !isNullableString(value.running.language) ||
      !isNullableString(value.running.startedAt))
  ) {
    return false;
  }
  if (
    value.lastFailure !== null &&
    (!isRecord(value.lastFailure) ||
      !isNullableString(value.lastFailure.code) ||
      typeof value.lastFailure.language !== 'string')
  ) {
    return false;
  }
  return value.plan === null || isActionPlanContent(value.plan);
}
