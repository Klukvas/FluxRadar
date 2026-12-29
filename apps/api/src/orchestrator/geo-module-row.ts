// Строка ScanModule для «AI SEO / GEO» — чистая функция над итогом модуля.
//
// Модуль informational-only (D-109): ни одно GEO-правило не штрафует score,
// поэтому «100 − 0» — не измерение, а константа. Раньше Completed/Partial
// получали ровно её, и успешный HTTP-ответ провайдера сам по себе давал Basic
// 40% общего балла (Complete — 15%) вне зависимости от того, упомянул ли
// ответ бренд или домен вообще. Это неправда, которую отчёт продавал как
// оценку видимости.
//
// Строка больше не несёт score (null во всех ветках). Вместо выдуманного
// числа она несёт наблюдения: сколько вопросов задано, сколько получило
// ответ, и в скольких ответах реально встретились бренд и домен — отдельно
// для прямых brand-awareness-вопросов (они называют бренд сами) и для
// нейтральных discovery-вопросов (они бренд не подсказывают, поэтому
// упоминание там значит совсем другое). Складывать эти две величины в один
// балл нечем: у нас нет ни весов, ни базы сравнения, а выдумать их — значит
// повторить ту же ошибку.
//
// Влияние на общий score (§15): модуль остаётся eligible по coverage, но без
// числового score выпадает из взвешенного среднего (overall-score.ts считает
// только модули с числовым score). Basic при отработавшем GEO сохраняет
// weighted coverage 1.0 и вердикт normal, а общий балл становится баллом SEO.

import type {
  GeoAnswerEvaluation,
  GeoEvidenceSnapshot,
  GeoMentionSignals,
  GeoModuleResult,
  GeoVisibilityPurpose,
} from '@fluxradar/ai';
import {
  computeGeoAnswerPositions,
  computeGeoFactDigest,
  computeGeoMentionContexts,
  computeGeoToneDigest,
  computeGeoVisibilitySummaries,
  GEO_VISIBILITY_BRAND_WEIGHT,
  GEO_VISIBILITY_DOMAIN_WEIGHT,
  GEO_VISIBILITY_MIN_MEASURED_FOR_SIGNAL,
  geoVisibilityPurposeOf,
  isMeasured,
  summarizeGeoPositions,
} from '@fluxradar/ai';
import type {
  AiRequestOutcome,
  GeoAnswerPosition,
  GeoPositionInput,
  GeoToneVerdict,
} from '@fluxradar/ai';
import { computeCoverage } from '@fluxradar/scoring';
import type { assessAiCrawlerReadiness } from '@fluxradar/rules';

import { redactEvidence } from './ai-evidence.ts';
import { GEO_PROVIDER_DISPLAY_NAMES } from './geo.ts';
import type { FreeGeoSkipReason } from './free-geo.ts';
import type { GeoQuestionGenerationResult } from './geo.ts';
import type { GeoScope } from './module-plan.ts';
import type { ModuleRowData } from './module-row.ts';

/**
 * Почему у строки GEO нет score.
 *
 * §15/§16 запрещают обычному Completed-модулю нести status_reason, поэтому
 * причина едет в metadata (как когда-то NotScoredOnFreePlan у Free до D-236).
 */
export const GEO_SCORING_REASON = 'InformationalOnly';

/**
 * How a question was asked, as the report must label it.
 *
 * A row written before the closed-book release says `awareness`: those
 * questions named the brand and spelled out the domain with web search on, and
 * calling them closed-book now would relabel history into a check that never
 * ran.
 *
 * The label and the rule that derives it come from `@fluxradar/ai`, which the
 * visibility summary also reads: two copies of "what kind of question is this"
 * could drift apart and put one answer in two different buckets of the same
 * report.
 */
type QuestionPurpose = GeoVisibilityPurpose;

/** Наблюдения одного типа вопросов; все поля — счётчики реальных исходов. */
interface PurposeObservations {
  /** Сколько вопросов этого типа было задано провайдеру. */
  readonly asked: number;
  /** Сколько из них вернули ответ, прошедший контракт §5. */
  readonly answered: number;
  /** Для скольких ответов хоть один из сигналов был измерим. */
  readonly evaluated: number;
  /** Сколько ответов вообще могли что-то сказать о бренде (вопрос его не называл). */
  readonly brandMeasured: number;
  /** То же для домена. */
  readonly domainMeasured: number;
  readonly brandMentioned: number;
  readonly domainMentioned: number;
}

const EMPTY_OBSERVATIONS: PurposeObservations = {
  asked: 0,
  answered: 0,
  evaluated: 0,
  brandMeasured: 0,
  domainMeasured: 0,
  brandMentioned: 0,
  domainMentioned: 0,
};

/**
 * Упоминания бренда/домена в одном ответе.
 *
 * Сигналы приходят из той же функции, которой пользуются правила
 * (`geoMentionSignals`), а не выводятся из отсутствия finding-а: вопрос,
 * который сам назвал бренд или домен, findings не порождает, и «нет finding-а
 * значит упомянуто» красило такой ответ зелёным на каждом скане. Теперь
 * сигнал прямо говорит, было ли измерение вообще (`named-in-question`,
 * `brand-is-hostname`). null — правила по прогону вердикта не выносили.
 */
function mentionSignals(geo: GeoModuleResult, aiRequestKey: string): GeoMentionSignals | null {
  return geo.mentions.get(aiRequestKey) ?? null;
}

function addOutcome(
  totals: PurposeObservations,
  signals: GeoMentionSignals | null,
  answered: boolean,
): PurposeObservations {
  const counted = signals !== null && answered;
  // Неизмеримый сигнал не идёт ни в числитель, ни в знаменатель: «не
  // измерено» — это не «не упомянуто».
  const brandMeasured = counted && isMeasured(signals.brand);
  const domainMeasured = counted && isMeasured(signals.domain);
  return {
    asked: totals.asked + 1,
    answered: totals.answered + (answered ? 1 : 0),
    evaluated: totals.evaluated + (brandMeasured || domainMeasured ? 1 : 0),
    brandMeasured: totals.brandMeasured + (brandMeasured ? 1 : 0),
    domainMeasured: totals.domainMeasured + (domainMeasured ? 1 : 0),
    brandMentioned:
      totals.brandMentioned + (brandMeasured && signals.brand === 'mentioned' ? 1 : 0),
    domainMentioned:
      totals.domainMentioned + (domainMeasured && signals.domain === 'mentioned' ? 1 : 0),
  };
}

/** Что прогон реально наблюдал, раздельно по типу вопроса. */
export function geoObservations(
  geo: GeoModuleResult,
): Readonly<Record<QuestionPurpose, PurposeObservations>> {
  return geo.outcomes.reduce<Record<QuestionPurpose, PurposeObservations>>(
    (totals, outcome) => {
      const purpose = geoVisibilityPurposeOf(outcome.request.promptVersion);
      const answered = outcome.kind === 'response';
      const signals = answered ? mentionSignals(geo, outcome.aiRequestKey) : null;
      return { ...totals, [purpose]: addOutcome(totals[purpose], signals, answered) };
    },
    {
      'closed-book': EMPTY_OBSERVATIONS,
      awareness: EMPTY_OBSERVATIONS,
      discovery: EMPTY_OBSERVATIONS,
    },
  );
}

/**
 * The tone fields of a stored verdict — present only when the evaluator was
 * asked about tone. Their absence is what tells a reader of the row that the
 * tone was not judged in this scan, so they are never written as a default.
 */
function toneRecord(tone: GeoToneVerdict): Record<string, unknown> {
  if (!tone.judged) return {};
  return {
    tone: tone.tone === null ? null : redactEvidence(tone.tone),
    toneAdjusted: tone.adjusted,
  };
}

/** One answer's verdict, or the honest reason it has none. */
function evaluationRecord(
  evaluation: GeoAnswerEvaluation | undefined,
): Record<string, unknown> | null {
  if (evaluation === undefined) return null;
  return {
    status: evaluation.status,
    reason: evaluation.reason,
    detail: evaluation.detail === null ? null : redactEvidence(evaluation.detail),
    purpose: evaluation.purpose,
    promptVersion: evaluation.promptVersion,
    // The judge's own request key, kept so a stored verdict can be traced back
    // to the exact provider exchange that produced it.
    aiRequestKey: evaluation.aiRequestKey,
    provider: evaluation.provider,
    modelId: evaluation.modelId,
    usage: evaluation.usage,
    ...(evaluation.payload === null
      ? {}
      : {
          overall: evaluation.payload.overall,
          overallAdjusted: evaluation.payload.overallAdjusted,
          answerDescribesSubject: evaluation.payload.answerDescribesSubject,
          claims: redactEvidence(evaluation.payload.claims),
          ...toneRecord(evaluation.payload.tone),
        }),
  };
}

/**
 * The evidence every answer of this scan was judged against, with its provenance.
 *
 * The snapshot arrives already redacted — the module sanitises it once, before
 * any judge reads it, so that the text sent, the text quotes are checked
 * against and the text stored here are one string. `redactEvidence` runs over
 * it anyway: it is idempotent, and this is the boundary where every other piece
 * of stored scan material is sanitised.
 */
function evidenceRecord(evidence: GeoEvidenceSnapshot | null): Record<string, unknown> | null {
  if (evidence === null) return null;
  return {
    sufficiency: evidence.sufficiency,
    limits: evidence.limits,
    sources: redactEvidence(evidence.sources),
  };
}

/** How many answers were sent to the judge, and how many came back with a verdict. */
interface EvaluationTally {
  readonly attempted: number;
  readonly completed: number;
}

function evaluationTally(geo: GeoModuleResult): EvaluationTally {
  const evaluations = [...geo.answerEvaluations.values()];
  return {
    attempted: evaluations.length,
    completed: evaluations.filter((evaluation) => evaluation.status === 'Completed').length,
  };
}

const QUESTION_METHOD_BASE =
  'AI-generated neutral discovery questions asked of each provider with its own web ' +
  'search enabled';
const QUESTION_METHOD_CLOSED_BOOK =
  'closed-book questions about the business asked without search or tools';

/**
 * Providers whose discovery questions run without search. Only Gemini: the Gemini
 * API Additional Terms bar storing or analysing Grounded Results, so grounding is
 * never switched on for it (see `buildGeoRequests`).
 */
function providersWithoutDiscoverySearch(askedProviders: readonly string[]): readonly string[] {
  return askedProviders.includes('google') ? ['google'] : [];
}

/** The method names Gemini's exception only when this scan actually asked Gemini. */
function questionMethod(askedProviders: readonly string[]): string {
  const withoutSearch = providersWithoutDiscoverySearch(askedProviders);
  const geminiClause =
    withoutSearch.length > 0
      ? ', except Gemini, which answers them without search so its discovery answers carry ' +
        'no sources (Google Search grounding results may not be stored or analysed under ' +
        'the Gemini API terms)'
      : '';
  return `${QUESTION_METHOD_BASE}${geminiClause}, plus ${QUESTION_METHOD_CLOSED_BOOK}`;
}

/** The Free preview's method (D-236): one question, one provider, no search. */
const FREE_PREVIEW_QUESTION_METHOD =
  'Free preview: one closed-book question about the business asked of Anthropic without ' +
  'search or tools; no discovery questions and no other provider';

/**
 * What this scan did with its answers after they came back, in the row's own words.
 *
 * The evaluation is not part of every scan: it runs only when the notice the
 * scan was bought under disclosed that the site's own evidence is sent for
 * judging, and even then a scan cancelled before the first verdict ends with
 * evidence and nothing judged. A constant "each answer evaluated separately"
 * described a check that never ran for those scans, which is exactly the claim
 * the metadata must not make.
 */
function evaluationMethod(
  tally: EvaluationTally,
  evidence: GeoEvidenceSnapshot | null,
  scope: GeoScope,
  askedProviders: readonly string[],
): string {
  const method =
    scope === 'free-preview' ? FREE_PREVIEW_QUESTION_METHOD : questionMethod(askedProviders);
  if (evidence === null) {
    return `${method}; no answer was evaluated, because this scan sent no site evidence for judging`;
  }
  if (tally.completed === 0) {
    return tally.attempted === 0
      ? `${method}; no answer reached evaluation against this scan’s own evidence`
      : `${method}; none of the ${tally.attempted} evaluations against this scan’s own evidence completed`;
  }
  return (
    `${method}; ${tally.completed} of ${tally.attempted} answers evaluated separately ` +
    'against this scan’s own evidence'
  );
}

const OBSERVATION_INTERPRETATION =
  'Prompt-specific observations; a discovery citation is a source the model used, and a ' +
  'mention does not prove remembered knowledge.';

/** How to read the row; the verdict sentence appears only when there is a verdict. */
function evaluationInterpretation(
  tally: EvaluationTally,
  evidence: GeoEvidenceSnapshot | null,
): string {
  return evidence !== null && tally.completed > 0
    ? `${OBSERVATION_INTERPRETATION} An evaluation states only what this scan’s evidence supports.`
    : OBSERVATION_INTERPRETATION;
}

/** Why some answers have no verdict — named, never rounded away. */
function evaluationStatusReason(geo: GeoModuleResult): string | null {
  const reasons = [...geo.answerEvaluations.values()]
    .filter((evaluation) => evaluation.status === 'Unavailable')
    .map((evaluation) => evaluation.reason ?? 'Unavailable');
  if (reasons.length === 0) return null;
  return (
    `AnswerEvaluationUnavailable: ${reasons.length} of ${geo.answerEvaluations.size} ` +
    `(${[...new Set(reasons)].join(', ')})`
  );
}

function statusReasonParts(
  geo: GeoModuleResult,
  generation: GeoQuestionGenerationResult,
): readonly string[] {
  return [
    geo.statusReason,
    generation.status === 'Unavailable' || generation.status === 'InvalidResponse'
      ? `QueryGeneration${generation.status}: ${generation.statusReason ?? 'unknown reason'}`
      : null,
    evaluationStatusReason(geo),
  ].filter((reason): reason is string => reason !== null);
}

function queryGenerationMetadata(
  generation: GeoQuestionGenerationResult,
): Readonly<Record<string, unknown>> {
  return {
    status: generation.status,
    statusReason: generation.statusReason,
    promptVersion: generation.outcome?.request.promptVersion ?? null,
    generatedQuestions: redactEvidence(generation.questions),
    ...(generation.outcome?.kind === 'response'
      ? { aiRequestKey: generation.outcome.aiRequestKey, usage: generation.outcome.response.usage }
      : generation.outcome?.kind === 'unavailable'
        ? { reason: generation.outcome.reason }
        : {}),
  };
}

/**
 * The per-engine visibility summary (T6), keyed for `metadataJson`.
 *
 * Computed once here, at scan time, from the same outcomes and mention
 * signals the rules and the observations above already read — never
 * recomputed later. The provider label comes from `GEO_PROVIDER_DISPLAY_NAMES`
 * (geo.ts) so the report never carries two names for the same assistant.
 */
function visibilitySummaryRecord(
  geo: GeoModuleResult,
  siteDomain: string,
  brand: string,
  competitors: readonly string[],
): Record<string, unknown> {
  const summaries = computeGeoVisibilitySummaries({
    outcomes: geo.outcomes,
    mentions: geo.mentions,
    siteDomain,
    brand,
    competitors,
  });
  return {
    minMeasuredForScore: GEO_VISIBILITY_MIN_MEASURED_FOR_SIGNAL,
    weightBrand: GEO_VISIBILITY_BRAND_WEIGHT,
    weightDomain: GEO_VISIBILITY_DOMAIN_WEIGHT,
    providers: summaries.map((summary) => ({
      ...summary,
      label: GEO_PROVIDER_DISPLAY_NAMES[summary.provider],
    })),
  };
}

/**
 * "What AI says about your business", keyed for `metadataJson`: where the
 * answers differ from the site, the tone they describe it in, and where the
 * brand sits in discovery answers. Computed once here, at scan time, from the
 * validated verdicts and the snapshot they were judged against — never
 * recomputed while a report is read.
 */
function answerDigestRecord(
  geo: GeoModuleResult,
  positions: ReadonlyMap<string, GeoAnswerPosition>,
  positionInput: GeoPositionInput,
): unknown {
  const digestInput = {
    outcomes: geo.outcomes,
    answerEvaluations: geo.answerEvaluations,
    evidence: geo.evaluatedEvidence,
  };
  return redactEvidence({
    facts: computeGeoFactDigest(digestInput),
    tone: computeGeoToneDigest(digestInput),
    position: summarizeGeoPositions(positionInput, positions),
  });
}

/** What each answer carries besides its verdict, computed once per row. */
interface AnswerExtras {
  /** The sentence around the first brand mention, per answer that has one. */
  readonly mentionContexts: ReadonlyMap<string, string>;
  /** Where the brand sits in each discovery answer that names it — a metric only. */
  readonly positions: ReadonlyMap<string, GeoAnswerPosition>;
  readonly positionInput: GeoPositionInput;
}

function answerExtras(
  geo: GeoModuleResult,
  brand: string,
  competitors: readonly string[],
): AnswerExtras {
  // Competitors are matched locally against the stored answers only.
  const positionInput = { outcomes: geo.outcomes, mentions: geo.mentions, brand, competitors };
  return {
    mentionContexts: computeGeoMentionContexts({
      outcomes: geo.outcomes,
      mentions: geo.mentions,
      brand,
    }),
    positions: computeGeoAnswerPositions(positionInput),
    positionInput,
  };
}

/** One asked question as the row stores it: the ledger entry, and for an answer its signals. */
function requestRecord(
  geo: GeoModuleResult,
  extras: AnswerExtras,
  outcome: AiRequestOutcome,
): Record<string, unknown> {
  const key = outcome.kind === 'response' ? outcome.aiRequestKey : null;
  const mentionContext = key === null ? undefined : extras.mentionContexts.get(key);
  const position = key === null ? undefined : extras.positions.get(key);
  return {
    purpose: geoVisibilityPurposeOf(outcome.request.promptVersion),
    promptVersion: outcome.request.promptVersion,
    // On the ledger entry as well as on the response row, so an
    // unavailable observation can still say which provider was asked.
    provider: outcome.request.provider,
    sequence: outcome.request.sequence,
    status: outcome.kind,
    question: redactEvidence(outcome.request.question),
    ...(outcome.kind === 'response'
      ? {
          aiRequestKey: outcome.aiRequestKey,
          usage: outcome.response.usage,
          mentions: mentionSignals(geo, outcome.aiRequestKey),
          evaluation: evaluationRecord(geo.answerEvaluations.get(outcome.aiRequestKey)),
          ...(position === undefined ? {} : { position }),
          // The sentence around the first brand mention, a quote only —
          // absent when the brand was not mentioned (computeGeoMentionContexts).
          ...(mentionContext === undefined
            ? {}
            : { mentionContext: redactEvidence(mentionContext) }),
        }
      : { reason: outcome.reason }),
  };
}

/** Строка ScanModule для GEO; побочных эффектов нет — запись делает вызывающий. */
export function geoModuleRow(
  geo: GeoModuleResult,
  generation: GeoQuestionGenerationResult,
  aiCrawlerReadiness: ReturnType<typeof assessAiCrawlerReadiness>,
  evidence: GeoEvidenceSnapshot | null,
  /**
   * The site's hostname and the profile's brand name, both required.
   *
   * They were optional once, and the empty default quietly disabled the
   * own-domain exclusion in "cited instead" — our own subdomains could rank as
   * competitors — with no call site to reveal it. The single real caller
   * (`run-attempt.ts`) always has both, so the builder now demands them.
   */
  siteDomain: string,
  brand: string,
  /** Up to 5 competitor names (T7); matched locally, never sent to a provider. */
  competitors: readonly string[] = [],
  scope: GeoScope = 'full',
): ModuleRowData {
  const reasonParts = statusReasonParts(geo, generation);
  const askedProviders = [...new Set(geo.outcomes.map((outcome) => outcome.request.provider))];
  // Each answer's evaluation is a check of its own: a judge that could not run
  // has to lower coverage, not disappear behind a Completed module.
  const tally = evaluationTally(geo);
  const coverage = computeCoverage({
    // Знаменатель — все вопросы библиотеки, а не только заданные: прерванный
    // отменой прогон обязан показать, что часть проверок не выполнялась, иначе
    // две заданные из пяти выглядели бы как полное покрытие (§15/§575).
    applicableChecks: geo.requested + generation.applicableChecks + tally.attempted,
    completedApplicableChecks:
      geo.responses.length + generation.completedApplicableChecks + tally.completed,
    ...(reasonParts.length > 0 ? { statusReason: reasonParts.join('; ') } : {}),
  });
  const extras = answerExtras(geo, brand, competitors);
  return {
    runtimeStatus: coverage.status,
    statusReason: coverage.statusReason,
    coverage: coverage.coverage,
    // Informational-only (D-109): штрафующих правил нет, измеренного балла
    // тоже нет — см. шапку файла.
    score: null,
    applicableChecks: coverage.applicableChecks,
    completedApplicableChecks: coverage.completedApplicableChecks,
    usableOutput: geo.responses.length > 0,
    metadataJson: JSON.stringify({
      standard: 'AI crawler readiness',
      scoring: GEO_SCORING_REASON,
      ...(scope === 'free-preview' ? { freePreview: true } : {}),
      // The language the questions were asked in (W1), recorded here rather than
      // in the prompt version, whose `-closed-book` suffix names the purpose.
      ...(geo.language !== undefined ? { language: geo.language } : {}),
      automation: aiCrawlerReadiness.automation,
      providerTokenRequired: aiCrawlerReadiness.providerTokenRequired,
      robots: aiCrawlerReadiness.robots,
      pages: aiCrawlerReadiness.pages,
      limitations: aiCrawlerReadiness.limitations,
      providerVisibility: {
        status: coverage.status,
        statusReason: coverage.statusReason,
        requiresConsent: true,
        providers: askedProviders,
        // Per purpose, because it is no longer one answer for the module: a
        // discovery question needs a searching assistant, a direct one is
        // answered from memory or not at all.
        webSearch: {
          discovery: scope === 'full',
          closedBook: false,
          // Providers asked in this scan whose discovery questions ran without search.
          discoveryWithoutSearch: providersWithoutDiscoverySearch(askedProviders),
        },
        method: evaluationMethod(tally, evidence, scope, askedProviders),
        interpretation: evaluationInterpretation(tally, evidence),
        observations: geoObservations(geo),
        evidence: evidenceRecord(evidence),
        queryGeneration: queryGenerationMetadata(generation),
        // T6: per-engine score, shares and "who got cited instead" — computed
        // once here from the same outcomes/mentions above, never re-derived.
        visibilitySummary: visibilitySummaryRecord(geo, siteDomain, brand, competitors),
        answerDigest: answerDigestRecord(geo, extras.positions, extras.positionInput),
        requests: geo.outcomes.map((outcome) => requestRecord(geo, extras, outcome)),
      },
    }),
  };
}

/** The crawler-readiness facts a skipped Free row carries, as they are stored. */
export type FreePreviewReadinessFacts = Readonly<
  Record<'automation' | 'providerTokenRequired' | 'robots' | 'pages' | 'limitations', unknown>
>;

/**
 * The readiness facts a stored GEO row already carries. The late Free preview
 * (late-free-preview.ts) rebuilds a skipped row from them when it must not, or
 * cannot, read the homepage again. They were written by this file.
 */
export function storedReadinessFacts(
  metadata: Readonly<Record<string, unknown>>,
): FreePreviewReadinessFacts {
  return {
    automation: metadata.automation ?? null,
    providerTokenRequired: metadata.providerTokenRequired ?? null,
    robots: metadata.robots ?? null,
    pages: metadata.pages ?? null,
    limitations: metadata.limitations ?? null,
  };
}

/**
 * The GEO row of a Free preview that asked nothing (D-236): Not applicable,
 * zero checks, the reason named. No request was built, so the row carries the
 * crawler-readiness facts the crawl already had and an empty request list.
 */
export function freePreviewSkippedRow(
  reason: FreeGeoSkipReason,
  aiCrawlerReadiness: ReturnType<typeof assessAiCrawlerReadiness>,
): ModuleRowData {
  return freePreviewSkippedRowWith(reason, aiCrawlerReadiness);
}

/** The same row from readiness facts already in hand, fresh or stored. */
export function freePreviewSkippedRowWith(
  reason: FreeGeoSkipReason,
  aiCrawlerReadiness: FreePreviewReadinessFacts,
): ModuleRowData {
  const coverage = computeCoverage({
    applicableChecks: 0,
    completedApplicableChecks: 0,
    statusReason: reason,
  });
  return {
    runtimeStatus: coverage.status,
    statusReason: coverage.statusReason,
    coverage: coverage.coverage,
    score: null,
    applicableChecks: coverage.applicableChecks,
    completedApplicableChecks: coverage.completedApplicableChecks,
    usableOutput: false,
    metadataJson: JSON.stringify({
      standard: 'AI crawler readiness',
      scoring: GEO_SCORING_REASON,
      freePreview: true,
      // The sticky proof (free-geo.ts): only a run that refused because the AI
      // step was already reached carries it; the other skips sent nothing.
      ...(reason === 'FreePreviewAlreadyRequested' ? { previewRequested: true } : {}),
      automation: aiCrawlerReadiness.automation,
      providerTokenRequired: aiCrawlerReadiness.providerTokenRequired,
      robots: aiCrawlerReadiness.robots,
      pages: aiCrawlerReadiness.pages,
      limitations: aiCrawlerReadiness.limitations,
      providerVisibility: {
        status: coverage.status,
        statusReason: coverage.statusReason,
        requiresConsent: true,
        providers: [],
        method: FREE_PREVIEW_QUESTION_METHOD,
        requests: [],
      },
    }),
  };
}
