// @fluxradar/rules — rule engine + модули SEO (T-08) и passive-модули
// Security/Reliability/Accessibility/Content Quality/Privacy (T-09).
// Правила читают SiteContext (результат crawl T-07), движок собирает
// Issue-кандидаты с fingerprint-v1 (T-03) и coverage-счётчики для scoring
// (T-04); severity и метаданные правил живут в реестре contracts (T-02).

export type {
  ApiCheck,
  ApiCheckMethod,
  ApiCheckSnapshot,
  ApiRule,
  NotApplicableReason,
  PageRule,
  Rule,
  RuleEvaluation,
  RuleFinding,
  RuleVariant,
  SiteContext,
  SiteRule,
  SiteRuleResult,
} from './engine/types.js';
export {
  API_CHECK_METHODS,
  RULE_VARIANT_V1,
  hasHttpResponse,
  isSuccessfulHtmlPage,
} from './engine/types.js';
export { truncateExcerpt } from './engine/evidence.js';
export {
  FINDING_LANGUAGES,
  FINDING_MESSAGES,
  MODULE_MESSAGE_CATALOGS,
  findingMessage,
  placeholdersOf,
  renderFindingMessage,
} from './messages/index.js';
export type {
  FindingLanguage,
  FindingMessageCatalog,
  FindingMessageCode,
  FindingMessageRef,
  FindingMessages,
} from './messages/index.js';
export { RULE_TITLES, ruleTitle } from './rule-titles.js';
export type { RuleTitle } from './rule-titles.js';
export { IMG_ALT_EVIDENCE_CATEGORY, evidenceGroupId } from './engine/evidence-group.js';
export { apiFinding, pageFinding, siteFinding } from './engine/finding.js';
export { requireDescriptor } from './engine/descriptor.js';
export { createSiteContext, normalizedOrigin } from './engine/site-context.js';
export type { SiteContextInput } from './engine/site-context.js';
export { runModuleRules } from './engine/run-module.js';
export type { IssueCandidate, ModuleRunResult } from './engine/run-module.js';
export { implementedModules, rulesForModule } from './registry.js';
export { SEO_RULES } from './seo/index.js';
export { SECURITY_RULES } from './security/index.js';
export { RELIABILITY_RULES } from './reliability/index.js';
export { ACCESSIBILITY_RULES } from './accessibility/index.js';
export { CONTENT_RULES } from './content/index.js';
export { PRIVACY_RULES } from './privacy/index.js';
export { hasCompleteJsonLd, jsonLdBlocks, validJsonLdObjects } from './seo/structured-data.js';
export { hasSocialPreview } from './seo/social-preview.js';
export { businessSignalsOf } from './shared/business-signals/index.js';
export type {
  BlogFact,
  BusinessSignals,
  ContactChannel,
  ContactChannelItem,
  Fact,
  HoursItem,
  MessengerItem,
  MessengerName,
  NotCheckedReason,
  SocialHubItem,
  SocialNetwork,
  SocialProfileItem,
} from './shared/business-signals/index.js';
export { analyzeUxStatic } from './ux/index.js';
export { analyticsPageFacts } from './analytics/page-facts.js';
export type { AnalyticsPageFact } from './analytics/page-facts.js';
export type { UxPageEvidence, UxStaticEvidence, UxStaticFinding } from './ux/index.js';
export { AI_CRAWLER_USER_AGENTS, assessAiCrawlerReadiness } from './ai-readiness.js';
export type {
  AiCrawlerAgentCheck,
  AiCrawlerAgentStatus,
  AiCrawlerReadinessReport,
  AiReadinessPageCheck,
} from './ai-readiness.js';
export { CANONICAL_PAGE_RULE_IDS, PAGE_RULE_IDS } from './page-census.js';

export type { MailDnsSnapshot } from './engine/types.js';
